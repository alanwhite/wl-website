"use server";

import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import { logAudit } from "@/lib/audit";
import {
  getLayoutManagerRoles,
  canManageLayouts,
  canEditLayoutPlan,
  canAccessProject,
} from "@/lib/config";
import { assertProjectContributor } from "@/lib/project-access";
import { saveFile, deleteFile } from "@/lib/upload";
import { emptyLayoutPlanData, type LayoutPlanData } from "@/types/layout-plan";
import type { Prisma } from "@prisma/client";

const MAX_DATA_BYTES = 1_000_000; // plan JSON without the photo should be a few KB
const MAX_REVISIONS = 50;

async function requireApprovedMember() {
  const session = await auth();
  if (!session?.user || session.user.status !== "APPROVED" || (session.user.tierLevel ?? 0) <= 0) {
    throw new Error("Unauthorized");
  }
  return session.user;
}

async function requireLayoutManager() {
  const user = await requireApprovedMember();
  const managerRoles = await getLayoutManagerRoles();
  if (!canManageLayouts(user, managerRoles)) {
    throw new Error("Unauthorized: requires layout manager role");
  }
  return user;
}

/** Editors must pass the project gate (if linked) AND either be a layout
 *  manager or pass the plan's editor gate. */
async function requirePlanEditor(planId: string) {
  const user = await requireApprovedMember();
  const plan = await prisma.layoutPlan.findUnique({
    where: { id: planId },
    include: { project: { select: { targetRoleSlugs: true, targetMinTierLevel: true } } },
  });
  if (!plan) throw new Error("Layout plan not found");
  if (plan.project && !canAccessProject(user, plan.project)) {
    throw new Error("You don't have access to this layout plan");
  }
  const managerRoles = await getLayoutManagerRoles();
  if (!canManageLayouts(user, managerRoles) && !canEditLayoutPlan(user, plan)) {
    throw new Error("You don't have permission to edit this layout plan");
  }
  return { user, plan };
}

function parseGateFields(formData: FormData) {
  const targetRoleSlugs = (formData.getAll("targetRoleSlugs") as string[]).filter(Boolean);
  const targetMinTierLevelRaw = formData.get("targetMinTierLevel") as string;
  const targetMinTierLevel = targetMinTierLevelRaw ? parseInt(targetMinTierLevelRaw, 10) : null;
  const editorRoleSlugs = (formData.getAll("editorRoleSlugs") as string[]).filter(Boolean);
  const editorMinTierLevelRaw = formData.get("editorMinTierLevel") as string;
  const editorMinTierLevel = editorMinTierLevelRaw ? parseInt(editorMinTierLevelRaw, 10) : null;
  return {
    targetRoleSlugs,
    targetMinTierLevel: targetMinTierLevel && !isNaN(targetMinTierLevel) ? targetMinTierLevel : null,
    editorRoleSlugs,
    editorMinTierLevel: editorMinTierLevel && !isNaN(editorMinTierLevel) ? editorMinTierLevel : null,
  };
}

export async function createLayoutPlan(formData: FormData) {
  const user = await requireLayoutManager();

  const title = (formData.get("title") as string)?.trim();
  const description = (formData.get("description") as string)?.trim() || null;
  const projectId = (formData.get("projectId") as string) || null;
  if (!title) throw new Error("Title is required");

  const project = await assertProjectContributor(user, projectId);
  const gates = parseGateFields(formData);

  const plan = await prisma.layoutPlan.create({
    data: {
      title,
      description,
      projectId: project?.id ?? null,
      data: emptyLayoutPlanData() as unknown as Prisma.InputJsonValue,
      ...gates,
      createdBy: user.id,
    },
  });

  await logAudit({
    userId: user.id,
    userName: user.name ?? "Manager",
    action: "layout.create",
    targetType: "LayoutPlan",
    targetId: plan.id,
    details: { title, projectId: project?.id ?? null },
  });

  revalidatePath("/layouts");
  return plan.id;
}

export async function updateLayoutPlanMeta(id: string, formData: FormData) {
  const user = await requireLayoutManager();

  const title = (formData.get("title") as string)?.trim();
  const description = (formData.get("description") as string)?.trim() || null;
  if (!title) throw new Error("Title is required");

  // Project select absent from the form = leave the link unchanged
  const projectIdRaw = formData.get("projectId");
  let projectUpdate: { projectId: string | null } | undefined;
  if (projectIdRaw !== null) {
    const project = await assertProjectContributor(user, (projectIdRaw as string) || null);
    projectUpdate = { projectId: project?.id ?? null };
  }

  await prisma.layoutPlan.update({
    where: { id },
    data: {
      title,
      description,
      ...parseGateFields(formData),
      ...(projectUpdate ?? {}),
    },
  });

  await logAudit({
    userId: user.id,
    userName: user.name ?? "Manager",
    action: "layout.update",
    targetType: "LayoutPlan",
    targetId: id,
    details: { title },
  });

  revalidatePath("/layouts");
  revalidatePath(`/layouts/${id}`);
}

export async function deleteLayoutPlan(id: string) {
  const user = await requireLayoutManager();

  const plan = await prisma.layoutPlan.delete({ where: { id } });
  if (plan.mapImagePath) {
    await deleteFile(plan.mapImagePath).catch(() => {});
  }

  await logAudit({
    userId: user.id,
    userName: user.name ?? "Manager",
    action: "layout.delete",
    targetType: "LayoutPlan",
    targetId: id,
    details: { title: plan.title },
  });

  revalidatePath("/layouts");
}

export type SaveLayoutResult =
  | { ok: true; version: number }
  | {
      ok: false;
      conflict: {
        currentVersion: number;
        savedByName: string | null;
        savedAt: string | null;
      };
    };

/**
 * Optimistic-concurrency save: the client presents the version it loaded.
 * If someone else saved meanwhile, no write happens and the caller gets the
 * conflicting save's details to offer "reload or overwrite". Every successful
 * save snapshots a revision row (the photo lives outside `data`, so these
 * stay small) and trims history beyond MAX_REVISIONS.
 */
export async function saveLayoutPlanData(
  id: string,
  data: LayoutPlanData,
  baseVersion: number,
): Promise<SaveLayoutResult> {
  const { user } = await requirePlanEditor(id);

  if (!data || typeof data !== "object") throw new Error("Invalid plan data");
  if (JSON.stringify(data).length > MAX_DATA_BYTES) {
    throw new Error("Plan data too large — the map photo should be uploaded, not embedded");
  }

  return prisma.$transaction(async (tx) => {
    const current = await tx.layoutPlan.findUnique({
      where: { id },
      select: { version: true, updatedAt: true },
    });
    if (!current) throw new Error("Layout plan not found");

    if (current.version !== baseVersion) {
      const lastRevision = await tx.layoutPlanRevision.findFirst({
        where: { layoutPlanId: id, version: current.version },
        select: { savedByName: true, createdAt: true },
      });
      return {
        ok: false as const,
        conflict: {
          currentVersion: current.version,
          savedByName: lastRevision?.savedByName ?? null,
          savedAt: (lastRevision?.createdAt ?? current.updatedAt).toISOString(),
        },
      };
    }

    const newVersion = current.version + 1;
    await tx.layoutPlan.update({
      where: { id },
      data: {
        data: data as unknown as Prisma.InputJsonValue,
        version: newVersion,
        updatedBy: user.id,
      },
    });
    await tx.layoutPlanRevision.create({
      data: {
        layoutPlanId: id,
        version: newVersion,
        data: data as unknown as Prisma.InputJsonValue,
        savedBy: user.id,
        savedByName: user.name ?? null,
      },
    });

    // Trim old history
    const stale = await tx.layoutPlanRevision.findMany({
      where: { layoutPlanId: id },
      orderBy: { version: "desc" },
      skip: MAX_REVISIONS,
      select: { id: true },
    });
    if (stale.length > 0) {
      await tx.layoutPlanRevision.deleteMany({ where: { id: { in: stale.map((r) => r.id) } } });
    }

    return { ok: true as const, version: newVersion };
  });
}

/** Latest data + version, e.g. to reload after a save conflict. */
export async function fetchLayoutPlanData(id: string) {
  const user = await requireApprovedMember();
  const plan = await prisma.layoutPlan.findUnique({
    where: { id },
    include: { project: { select: { targetRoleSlugs: true, targetMinTierLevel: true } } },
  });
  if (!plan) throw new Error("Layout plan not found");
  if (plan.project && !canAccessProject(user, plan.project)) {
    throw new Error("You don't have access to this layout plan");
  }
  return {
    data: plan.data as unknown as LayoutPlanData,
    version: plan.version,
    mapImagePath: plan.mapImagePath,
  };
}

export async function uploadLayoutMapImage(id: string, formData: FormData): Promise<string> {
  const { plan } = await requirePlanEditor(id);

  const file = formData.get("image") as File | null;
  if (!file || file.size === 0) throw new Error("No file provided");

  const url = await saveFile(file, "layouts");
  if (plan.mapImagePath) {
    await deleteFile(plan.mapImagePath).catch(() => {});
  }
  await prisma.layoutPlan.update({ where: { id }, data: { mapImagePath: url } });

  revalidatePath(`/layouts/${id}`);
  return url;
}

export async function listLayoutPlanRevisions(id: string) {
  await requirePlanEditor(id);
  return prisma.layoutPlanRevision.findMany({
    where: { layoutPlanId: id },
    orderBy: { version: "desc" },
    take: 20,
    select: { id: true, version: true, savedByName: true, createdAt: true },
  });
}

/** Restore an old revision by saving its data as a NEW version (the history
 *  itself is never rewritten). */
export async function restoreLayoutPlanRevision(planId: string, revisionId: string) {
  const { user } = await requirePlanEditor(planId);

  const revision = await prisma.layoutPlanRevision.findUnique({ where: { id: revisionId } });
  if (!revision || revision.layoutPlanId !== planId) throw new Error("Revision not found");

  const result = await prisma.$transaction(async (tx) => {
    const current = await tx.layoutPlan.findUnique({ where: { id: planId }, select: { version: true } });
    if (!current) throw new Error("Layout plan not found");
    const newVersion = current.version + 1;
    await tx.layoutPlan.update({
      where: { id: planId },
      data: { data: revision.data as Prisma.InputJsonValue, version: newVersion, updatedBy: user.id },
    });
    await tx.layoutPlanRevision.create({
      data: {
        layoutPlanId: planId,
        version: newVersion,
        data: revision.data as Prisma.InputJsonValue,
        savedBy: user.id,
        savedByName: user.name ?? null,
      },
    });
    return newVersion;
  });

  await logAudit({
    userId: user.id,
    userName: user.name ?? "Unknown",
    action: "layout.revision.restore",
    targetType: "LayoutPlan",
    targetId: planId,
    details: { restoredVersion: revision.version, newVersion: result },
  });

  revalidatePath(`/layouts/${planId}`);
  return result;
}
