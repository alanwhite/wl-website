import { auth } from "@/lib/auth";
import { redirect, notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getLayoutManagerRoles, canManageLayouts } from "@/lib/config";
import { getContributableProjects } from "@/lib/project-access";
import { LayoutPlanMetaForm } from "@/components/layouts/layout-plan-meta-form";

export const dynamic = "force-dynamic";

export default async function LayoutPlanSettingsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session?.user || session.user.status !== "APPROVED") redirect("/login");

  const managerRoles = await getLayoutManagerRoles();
  if (!canManageLayouts(session.user, managerRoles)) redirect("/layouts");

  const { id } = await params;
  const [plan, roles, tiers, projects] = await Promise.all([
    prisma.layoutPlan.findUnique({ where: { id } }),
    prisma.role.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, slug: true } }),
    prisma.membershipTier.findMany({ where: { isSystem: false }, orderBy: { level: "asc" }, select: { id: true, name: true, level: true } }),
    getContributableProjects(session.user),
  ]);
  if (!plan) notFound();

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold">Layout Plan Settings</h1>
      <LayoutPlanMetaForm plan={plan} roles={roles} tiers={tiers} projects={projects} />
    </div>
  );
}
