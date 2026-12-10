// Drawing state for a LayoutPlan, stored in its `data` Json column.
// The map photo is NOT embedded here (unlike the legacy .galaplan format) —
// it lives as an uploaded file referenced by LayoutPlan.mapImagePath, which
// keeps every save and revision snapshot small.

export interface LayoutPaletteEntry {
  key: string;            // stable id referenced by placed items
  name: string;           // "3 × 3 m gazebo", "5ft round table"
  w: number;              // metres (diameter for circles)
  h: number;              // metres (ignored for circles)
  shape: "rect" | "circle";
  color: string;          // CSS colour for fill/border
}

export interface LayoutItem {
  id: number;
  paletteKey: string;
  x: number;              // stage px
  y: number;
  rot: number;            // degrees
  name: string;
}

export type LayoutTraceType = "boundary" | "path" | "playpark" | "tree" | "entrance";

export interface LayoutShape {
  id: number;
  type: LayoutTraceType;
  points: { x: number; y: number }[];
}

export interface LayoutPlanData {
  formatVersion: 3;       // legacy .galaplan files are version 2
  stageW: number;
  stageH: number;
  pxPerMetre: number | null;
  scaleMetres: number;
  scaleEndpoints: { a: { x: number; y: number }; b: { x: number; y: number } } | null;
  palette: LayoutPaletteEntry[];
  items: LayoutItem[];
  shapes: LayoutShape[];
  counter: number;
  shapeCounter: number;
  hidePhoto?: boolean;
}

export const DEFAULT_PALETTE: LayoutPaletteEntry[] = [
  { key: "gazebo-3x3", name: "3 × 3 m gazebo", w: 3, h: 3, shape: "rect", color: "#2E86C1" },
  { key: "gazebo-3x6", name: "3 × 6 m gazebo", w: 6, h: 3, shape: "rect", color: "#C0392B" },
  { key: "trestle", name: "Trestle table (1.8 m)", w: 1.8, h: 0.76, shape: "rect", color: "#7D6608" },
  { key: "round-5ft", name: "5 ft round table", w: 1.5, h: 1.5, shape: "circle", color: "#1E8449" },
];

export function emptyLayoutPlanData(): LayoutPlanData {
  return {
    formatVersion: 3,
    stageW: 900,
    stageH: 560,
    pxPerMetre: null,
    scaleMetres: 10,
    scaleEndpoints: null,
    palette: DEFAULT_PALETTE,
    items: [],
    shapes: [],
    counter: 0,
    shapeCounter: 0,
  };
}

/**
 * Convert a legacy .galaplan (format version 2) payload to the current format.
 * Returns the converted data plus the embedded photo data-URL (if any), which
 * the caller should upload as the plan's map image.
 */
export function convertGalaplanV2(raw: {
  stageW?: number;
  stageH?: number;
  image?: string | null;
  pxPerMetre?: number | null;
  scaleMetres?: number;
  scaleEndpoints?: LayoutPlanData["scaleEndpoints"];
  counter?: number;
  shapeCounter?: number;
  shapes?: LayoutShape[];
  gazebos?: { id: number; x: number; y: number; rot?: number; name?: string; big?: boolean }[];
}): { data: LayoutPlanData; imageDataUrl: string | null } {
  const data: LayoutPlanData = {
    ...emptyLayoutPlanData(),
    stageW: raw.stageW ?? 900,
    stageH: raw.stageH ?? 560,
    pxPerMetre: raw.pxPerMetre ?? null,
    scaleMetres: raw.scaleMetres ?? 10,
    scaleEndpoints: raw.scaleEndpoints ?? null,
    counter: raw.counter ?? 0,
    shapeCounter: raw.shapeCounter ?? 0,
    shapes: (raw.shapes ?? []).map((s) => ({ id: s.id, type: s.type, points: s.points })),
    items: (raw.gazebos ?? []).map((g) => ({
      id: g.id,
      paletteKey: g.big ? "gazebo-3x6" : "gazebo-3x3",
      x: g.x,
      y: g.y,
      rot: g.rot ?? 0,
      name: g.name ?? "",
    })),
  };
  return { data, imageDataUrl: raw.image ?? null };
}
