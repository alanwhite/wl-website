-- Collaborative layout planner (stall plans, seating plans, safety maps).
-- Drawing state lives in "data" (item palette, placed items, traced features,
-- scale); the map photo is a separate uploaded file. "version" provides
-- optimistic concurrency for collaborative editing, and every save snapshots
-- a revision row so accidental rearrangements can be rolled back.
CREATE TABLE "LayoutPlan" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "data" JSONB NOT NULL DEFAULT '{}',
    "mapImagePath" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "projectId" TEXT,
    "targetRoleSlugs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "targetMinTierLevel" INTEGER,
    "editorRoleSlugs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "editorMinTierLevel" INTEGER,
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LayoutPlan_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "LayoutPlan_projectId_idx" ON "LayoutPlan"("projectId");

ALTER TABLE "LayoutPlan" ADD CONSTRAINT "LayoutPlan_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LayoutPlan" ADD CONSTRAINT "LayoutPlan_createdBy_fkey"
  FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "LayoutPlanRevision" (
    "id" TEXT NOT NULL,
    "layoutPlanId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "data" JSONB NOT NULL,
    "savedBy" TEXT,
    "savedByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LayoutPlanRevision_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "LayoutPlanRevision_layoutPlanId_version_idx" ON "LayoutPlanRevision"("layoutPlanId", "version");

ALTER TABLE "LayoutPlanRevision" ADD CONSTRAINT "LayoutPlanRevision_layoutPlanId_fkey"
  FOREIGN KEY ("layoutPlanId") REFERENCES "LayoutPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
