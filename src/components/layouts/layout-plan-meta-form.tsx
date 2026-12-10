"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { createLayoutPlan, updateLayoutPlanMeta, deleteLayoutPlan } from "@/lib/actions/layout-plans";
import { ProjectSelect } from "@/components/shared/project-select";
import { toast } from "sonner";

interface LayoutPlanMetaFormProps {
  plan?: {
    id: string;
    title: string;
    description: string | null;
    projectId: string | null;
    targetRoleSlugs: string[];
    targetMinTierLevel: number | null;
    editorRoleSlugs: string[];
    editorMinTierLevel: number | null;
  };
  roles: { id: string; name: string; slug: string }[];
  tiers: { id: string; name: string; level: number }[];
  projects: { id: string; name: string }[];
  defaultProjectId?: string;
}

export function LayoutPlanMetaForm({ plan, roles, tiers, projects, defaultProjectId }: LayoutPlanMetaFormProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [targetRoleSlugs, setTargetRoleSlugs] = useState<string[]>(plan?.targetRoleSlugs ?? []);
  const [editorRoleSlugs, setEditorRoleSlugs] = useState<string[]>(plan?.editorRoleSlugs ?? []);

  async function handleSubmit(formData: FormData) {
    setLoading(true);
    for (const s of targetRoleSlugs) formData.append("targetRoleSlugs", s);
    for (const s of editorRoleSlugs) formData.append("editorRoleSlugs", s);
    try {
      if (plan) {
        await updateLayoutPlanMeta(plan.id, formData);
        toast.success("Layout plan updated");
        router.push(`/layouts/${plan.id}`);
      } else {
        const id = await createLayoutPlan(formData);
        toast.success("Layout plan created");
        router.push(`/layouts/${id}`);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to save");
      setLoading(false);
    }
  }

  async function handleDelete() {
    if (!plan) return;
    if (!confirm(`Delete "${plan.title}" and its entire history? This cannot be undone.`)) return;
    setLoading(true);
    try {
      await deleteLayoutPlan(plan.id);
      toast.success("Layout plan deleted");
      router.push("/layouts");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to delete");
      setLoading(false);
    }
  }

  function roleChecklist(
    idPrefix: string,
    checked: string[],
    setChecked: (v: string[]) => void,
  ) {
    return roles.map((role) => (
      <div key={role.id} className="flex items-center gap-2">
        <input
          type="checkbox"
          id={`${idPrefix}-${role.slug}`}
          checked={checked.includes(role.slug)}
          onChange={(e) => {
            if (e.target.checked) setChecked([...checked, role.slug]);
            else setChecked(checked.filter((s) => s !== role.slug));
          }}
          className="h-4 w-4 rounded border"
        />
        <Label htmlFor={`${idPrefix}-${role.slug}`} className="text-sm font-normal">
          {role.name}
        </Label>
      </div>
    ));
  }

  return (
    <Card>
      <CardContent className="pt-6">
        <form action={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="title">Title</Label>
            <Input id="title" name="title" defaultValue={plan?.title ?? ""} required placeholder="Gala Day stall layout" />
          </div>

          <div className="space-y-2">
            <Label htmlFor="description">Description (optional)</Label>
            <Textarea
              id="description"
              name="description"
              defaultValue={plan?.description ?? ""}
              rows={2}
              placeholder="Stall positions on the village green"
            />
          </div>

          <ProjectSelect projects={projects} defaultProjectId={plan?.projectId ?? defaultProjectId} />

          <div className="space-y-3 rounded border p-4">
            <Label className="text-base">Who can view</Label>
            <p className="text-sm text-muted-foreground">
              Leave empty to make this plan visible to all approved members.
            </p>
            {roles.length > 0 && (
              <div className="space-y-2">
                <Label className="text-sm">Require one of these roles:</Label>
                {roleChecklist("view-role", targetRoleSlugs, setTargetRoleSlugs)}
              </div>
            )}
            {tiers.length > 0 && (
              <div className="space-y-2">
                <Label htmlFor="targetMinTierLevel" className="text-sm">Minimum tier level:</Label>
                <select
                  id="targetMinTierLevel"
                  name="targetMinTierLevel"
                  defaultValue={plan?.targetMinTierLevel?.toString() ?? ""}
                  className="w-full rounded border bg-background px-3 py-2 text-sm"
                >
                  <option value="">Any tier</option>
                  {tiers.map((tier) => (
                    <option key={tier.id} value={tier.level}>
                      {tier.name} (level {tier.level})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="space-y-3 rounded border p-4">
            <Label className="text-base">Who can edit</Label>
            <p className="text-sm text-muted-foreground">
              Editors can move items and save changes. Leave empty so only admins and layout managers can edit.
            </p>
            {roles.length > 0 && (
              <div className="space-y-2">
                <Label className="text-sm">Allow editing for these roles:</Label>
                {roleChecklist("editor-role", editorRoleSlugs, setEditorRoleSlugs)}
              </div>
            )}
            {tiers.length > 0 && (
              <div className="space-y-2">
                <Label htmlFor="editorMinTierLevel" className="text-sm">Minimum tier level to edit:</Label>
                <select
                  id="editorMinTierLevel"
                  name="editorMinTierLevel"
                  defaultValue={plan?.editorMinTierLevel?.toString() ?? ""}
                  className="w-full rounded border bg-background px-3 py-2 text-sm"
                >
                  <option value="">Admins &amp; layout managers only</option>
                  {tiers.map((tier) => (
                    <option key={tier.id} value={tier.level}>
                      {tier.name} (level {tier.level})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="flex gap-2">
            <Button type="submit" disabled={loading}>
              {loading ? "Saving..." : plan ? "Save Changes" : "Create Layout Plan"}
            </Button>
            {plan && (
              <Button type="button" variant="destructive" onClick={handleDelete} disabled={loading}>
                Delete
              </Button>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
