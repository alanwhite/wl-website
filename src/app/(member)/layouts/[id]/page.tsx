import { auth } from "@/lib/auth";
import { redirect, notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import {
  canAccessProjectArtifact,
  canEditLayoutPlan,
  canManageLayouts,
  getLayoutManagerRoles,
  getSiteInfo,
} from "@/lib/config";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Pencil } from "lucide-react";
import { LayoutEditor } from "@/components/layouts/layout-editor";
import { emptyLayoutPlanData, type LayoutPlanData } from "@/types/layout-plan";

export const dynamic = "force-dynamic";

export default async function LayoutPlanPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session?.user || session.user.status !== "APPROVED") redirect("/login");

  const { id } = await params;

  const [plan, managerRoles, siteInfo] = await Promise.all([
    prisma.layoutPlan.findUnique({
      where: { id },
      include: {
        project: { select: { name: true, slug: true, targetRoleSlugs: true, targetMinTierLevel: true } },
      },
    }),
    getLayoutManagerRoles(),
    getSiteInfo(),
  ]);

  if (!plan) notFound();

  const isManager = canManageLayouts(session.user, managerRoles);
  if (!isManager && !canAccessProjectArtifact(session.user, plan, plan.project)) {
    redirect("/layouts");
  }
  const canEdit = isManager || canEditLayoutPlan(session.user, plan);

  const raw = plan.data as Record<string, unknown>;
  const data: LayoutPlanData =
    raw && typeof raw === "object" && Array.isArray(raw.palette)
      ? (raw as unknown as LayoutPlanData)
      : emptyLayoutPlanData();

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <nav className="text-sm text-muted-foreground">
            {plan.project ? (
              <Link href={`/projects/${plan.project.slug}`} className="hover:text-foreground">
                {plan.project.name}
              </Link>
            ) : (
              <Link href="/layouts" className="hover:text-foreground">
                Layout Plans
              </Link>
            )}
          </nav>
          <h1 className="flex items-center gap-2 text-2xl font-bold">
            {plan.title}
            {!canEdit && <Badge variant="secondary">View only</Badge>}
          </h1>
          {plan.description && <p className="mt-1 text-muted-foreground">{plan.description}</p>}
        </div>
        {isManager && (
          <Button asChild variant="outline" size="sm">
            <Link href={`/layouts/${plan.id}/settings`}>
              <Pencil className="mr-1 h-3.5 w-3.5" />
              Settings
            </Link>
          </Button>
        )}
      </div>

      <LayoutEditor
        planId={plan.id}
        title={plan.title}
        initialData={data}
        initialVersion={plan.version}
        initialMapImagePath={plan.mapImagePath}
        readOnly={!canEdit}
        siteName={siteInfo.name}
      />
    </div>
  );
}
