import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getLayoutManagerRoles, canManageLayouts } from "@/lib/config";
import { getContributableProjects } from "@/lib/project-access";
import { LayoutPlanMetaForm } from "@/components/layouts/layout-plan-meta-form";

export const dynamic = "force-dynamic";

export default async function NewLayoutPlanPage({
  searchParams,
}: {
  searchParams: Promise<{ projectId?: string }>;
}) {
  const session = await auth();
  if (!session?.user || session.user.status !== "APPROVED") redirect("/login");

  const managerRoles = await getLayoutManagerRoles();
  if (!canManageLayouts(session.user, managerRoles)) redirect("/layouts");

  const { projectId } = await searchParams;

  const [roles, tiers, projects] = await Promise.all([
    prisma.role.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, slug: true } }),
    prisma.membershipTier.findMany({ where: { isSystem: false }, orderBy: { level: "asc" }, select: { id: true, name: true, level: true } }),
    getContributableProjects(session.user),
  ]);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold">New Layout Plan</h1>
      <LayoutPlanMetaForm roles={roles} tiers={tiers} projects={projects} defaultProjectId={projectId} />
    </div>
  );
}
