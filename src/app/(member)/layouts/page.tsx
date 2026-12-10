import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import {
  canAccessProjectArtifact,
  canEditLayoutPlan,
  canManageLayouts,
  getLayoutManagerRoles,
} from "@/lib/config";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Map, ChevronRight, Plus } from "lucide-react";
import { format } from "date-fns";

export const dynamic = "force-dynamic";

export default async function LayoutsPage() {
  const session = await auth();
  if (!session?.user || session.user.status !== "APPROVED") redirect("/login");

  const managerRoles = await getLayoutManagerRoles();
  const isManager = canManageLayouts(session.user, managerRoles);

  const plans = await prisma.layoutPlan.findMany({
    orderBy: { updatedAt: "desc" },
    include: {
      project: { select: { name: true, targetRoleSlugs: true, targetMinTierLevel: true } },
    },
  });

  const accessible = isManager
    ? plans
    : plans.filter((p) => canAccessProjectArtifact(session.user, p, p.project));

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Layout Plans</h1>
        {isManager && (
          <Button asChild size="sm">
            <Link href="/layouts/new">
              <Plus className="mr-1 h-4 w-4" />
              New Layout Plan
            </Link>
          </Button>
        )}
      </div>

      {accessible.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground">
            No layout plans yet
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {accessible.map((plan) => {
            const canEdit = isManager || canEditLayoutPlan(session.user, plan);
            return (
              <Link key={plan.id} href={`/layouts/${plan.id}`} className="block">
                <Card className="transition-colors hover:bg-muted/50">
                  <CardContent className="py-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <Map className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <h3 className="font-semibold">{plan.title}</h3>
                          {plan.project && (
                            <Badge variant="outline" className="text-xs">{plan.project.name}</Badge>
                          )}
                          {canEdit ? (
                            <Badge className="text-xs">Can edit</Badge>
                          ) : (
                            <Badge variant="secondary" className="text-xs">View only</Badge>
                          )}
                        </div>
                        {plan.description && (
                          <p className="mt-1 text-sm text-muted-foreground line-clamp-2">{plan.description}</p>
                        )}
                        <p className="mt-1 text-xs text-muted-foreground">
                          Updated {format(plan.updatedAt, "d MMM yyyy, HH:mm")} · version {plan.version}
                        </p>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 self-center text-muted-foreground" />
                    </div>
                  </CardContent>
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
