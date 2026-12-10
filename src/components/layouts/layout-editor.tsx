"use client";

// React port of the standalone gala stall planner (gala_stall_planner.html),
// generalised: the two hardcoded gazebo buttons became a configurable item
// palette (rects and circles, so seating plans work too), and save/load files
// became server persistence with optimistic-concurrency conflict detection
// and revision history. The placement model is unchanged: a scaled background
// photo, traced site features, and named, rotatable items.

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  saveLayoutPlanData,
  fetchLayoutPlanData,
  uploadLayoutMapImage,
  listLayoutPlanRevisions,
  restoreLayoutPlanRevision,
} from "@/lib/actions/layout-plans";
import {
  convertGalaplanV2,
  type LayoutPlanData,
  type LayoutPaletteEntry,
  type LayoutTraceType,
} from "@/types/layout-plan";

const TRACE_STYLE: Record<LayoutTraceType, { stroke: string; fill: string; width: number; closed: boolean; dot?: boolean }> = {
  boundary: { stroke: "#1B4F72", fill: "rgba(39,174,96,.18)", width: 3, closed: true },
  path: { stroke: "#8895a3", fill: "none", width: 6, closed: false },
  playpark: { stroke: "#27AE60", fill: "rgba(39,174,96,.30)", width: 2, closed: true },
  tree: { stroke: "#1e8449", fill: "#27AE60", width: 2, closed: true, dot: true },
  entrance: { stroke: "#C0392B", fill: "none", width: 5, closed: false },
};
const TRACE_LABEL: Record<LayoutTraceType, string> = {
  boundary: "Boundary",
  path: "Path/road",
  playpark: "Play park",
  tree: "Tree",
  entrance: "Entrance",
};
const STAGE_W = 900;

function hexToRgba(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

interface Revision {
  id: string;
  version: number;
  savedByName: string | null;
  createdAt: Date | string;
}

interface LayoutEditorProps {
  planId: string;
  title: string;
  initialData: LayoutPlanData;
  initialVersion: number;
  initialMapImagePath: string | null;
  readOnly: boolean;
  siteName?: string;
}

export function LayoutEditor({
  planId,
  title,
  initialData,
  initialVersion,
  initialMapImagePath,
  readOnly,
  siteName,
}: LayoutEditorProps) {
  const [data, setData] = useState<LayoutPlanData>(initialData);
  const [version, setVersion] = useState(initialVersion);
  const [mapUrl, setMapUrl] = useState(initialMapImagePath);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState(
    initialMapImagePath
      ? data.pxPerMetre
        ? "Ready. Drag items to position them."
        : "Set the scale: click “Set scale”, then two points a known distance apart."
      : "Load a map image, then set the scale.",
  );
  const [statusWarn, setStatusWarn] = useState(false);
  const [mode, setMode] = useState<"none" | "scale" | "trace">("none");
  const [traceType, setTraceType] = useState<LayoutTraceType>("boundary");
  const [scalePts, setScalePts] = useState<{ x: number; y: number }[]>([]);
  const [currentShape, setCurrentShape] = useState<{ type: LayoutTraceType; points: { x: number; y: number }[] } | null>(null);
  const [selectedItem, setSelectedItem] = useState<number | null>(null);
  const [selectedShape, setSelectedShape] = useState<number | null>(null);
  const [showPalette, setShowPalette] = useState(false);
  const [revisions, setRevisions] = useState<Revision[] | null>(null);
  const [busy, setBusy] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const imgInputRef = useRef<HTMLInputElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<{ id: number; sx: number; sy: number; ox: number; oy: number } | null>(null);

  const ppm = data.pxPerMetre;
  const markDirty = useCallback(() => setDirty(true), []);

  function setInfo(msg: string, warn = false) {
    setStatus(msg);
    setStatusWarn(warn);
  }

  // ---- unsaved changes guard ----
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  // ---- map image ----
  async function handleImageChosen(file: File) {
    setBusy(true);
    try {
      const fd = new FormData();
      fd.set("image", file);
      const url = await uploadLayoutMapImage(planId, fd);
      await applyImage(url);
      setInfo("Map loaded. Now click “Set scale” and mark a known distance.");
      markDirty();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to upload image");
    } finally {
      setBusy(false);
    }
  }

  function applyImage(url: string): Promise<void> {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const h = Math.round(STAGE_W * (img.height / img.width));
        setData((d) => ({ ...d, stageW: STAGE_W, stageH: h }));
        setMapUrl(url);
        resolve();
      };
      img.onerror = () => {
        setMapUrl(url);
        resolve();
      };
      img.src = url;
    });
  }

  // ---- stage clicks: scale + trace ----
  function stageClick(e: React.MouseEvent) {
    if (readOnly) return;
    const r = stageRef.current!.getBoundingClientRect();
    const x = Math.round(e.clientX - r.left);
    const y = Math.round(e.clientY - r.top);

    if (mode === "trace") {
      const style = TRACE_STYLE[traceType];
      const shape = currentShape ?? { type: traceType, points: [] };
      const next = { ...shape, type: shape.points.length ? shape.type : traceType, points: [...shape.points, { x, y }] };
      if (style.dot) {
        // trees are a single point
        finishShapeWith({ ...next, type: traceType, points: [{ x, y }] });
      } else {
        setCurrentShape(next);
      }
      return;
    }

    if (mode !== "scale") return;
    const pts = [...scalePts, { x, y }];
    if (pts.length < 2) {
      setScalePts(pts);
      return;
    }
    const [a, b] = pts;
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const metres = data.scaleMetres || 10;
    setData((d) => ({ ...d, pxPerMetre: dist / metres, scaleEndpoints: { a, b } }));
    setScalePts([]);
    setMode("none");
    setInfo(`Scale set: ${(dist / metres).toFixed(1)} px/m. Add items from the palette.`);
    markDirty();
  }

  // ---- tracing ----
  function finishShapeWith(shape: { type: LayoutTraceType; points: { x: number; y: number }[] }) {
    const need = TRACE_STYLE[shape.type].dot ? 1 : 2;
    if (shape.points.length < need) return;
    setData((d) => ({
      ...d,
      shapeCounter: d.shapeCounter + 1,
      shapes: [...d.shapes, { id: d.shapeCounter + 1, type: shape.type, points: shape.points }],
    }));
    setCurrentShape(null);
    setInfo(`${TRACE_LABEL[shape.type]} added. Keep tracing, or press Trace to stop.`);
    markDirty();
  }

  function setTraceMode(on: boolean) {
    if (on) {
      setMode("trace");
      setInfo("TRACE MODE: click to drop points. Finish shape when done.");
    } else {
      if (currentShape) finishShapeWith(currentShape);
      setCurrentShape(null);
      setMode("none");
      setInfo("Trace mode off.");
    }
  }

  // ---- items ----
  function addItem(p: LayoutPaletteEntry) {
    if (!ppm) {
      setInfo("Set the scale first so items size correctly.", true);
      return;
    }
    setData((d) => ({
      ...d,
      counter: d.counter + 1,
      items: [...d.items, { id: d.counter + 1, paletteKey: p.key, x: 30, y: 30, rot: 0, name: "" }],
    }));
    setSelectedItem(data.counter + 1);
    markDirty();
  }

  function removeItem(id: number) {
    setData((d) => ({ ...d, items: d.items.filter((i) => i.id !== id) }));
    if (selectedItem === id) setSelectedItem(null);
    markDirty();
  }

  function rotateSelected(delta: number) {
    if (selectedItem == null) return;
    setData((d) => ({
      ...d,
      items: d.items.map((i) =>
        i.id === selectedItem ? { ...i, rot: (((i.rot || 0) + delta) % 360 + 360) % 360 } : i,
      ),
    }));
    markDirty();
  }

  function setRotation(deg: number) {
    if (selectedItem == null || isNaN(deg)) return;
    setData((d) => ({
      ...d,
      items: d.items.map((i) => (i.id === selectedItem ? { ...i, rot: ((deg % 360) + 360) % 360 } : i)),
    }));
    markDirty();
  }

  // ---- drag ----
  useEffect(() => {
    if (readOnly) return;
    function move(e: PointerEvent) {
      const drag = dragRef.current;
      if (!drag) return;
      setData((d) => ({
        ...d,
        items: d.items.map((i) =>
          i.id === drag.id
            ? { ...i, x: Math.max(0, drag.ox + (e.clientX - drag.sx)), y: Math.max(0, drag.oy + (e.clientY - drag.sy)) }
            : i,
        ),
      }));
    }
    function up() {
      if (dragRef.current) {
        dragRef.current = null;
        markDirty();
      }
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [readOnly, markDirty]);

  // ---- keyboard ----
  useEffect(() => {
    if (readOnly) return;
    function onKey(e: KeyboardEvent) {
      if (document.activeElement && ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) return;
      if ((e.key === "Delete" || e.key === "Backspace") && selectedItem != null) removeItem(selectedItem);
      if (e.key === "r" && selectedItem != null) rotateSelected(90);
      if ((e.key === "[" || e.key === ",") && selectedItem != null) rotateSelected(-15);
      if ((e.key === "]" || e.key === ".") && selectedItem != null) rotateSelected(15);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly, selectedItem]);

  // ---- save / conflict ----
  async function save(baseVersion = version) {
    setSaving(true);
    try {
      const result = await saveLayoutPlanData(planId, data, baseVersion);
      if (result.ok) {
        setVersion(result.version);
        setDirty(false);
        setInfo(`Saved (version ${result.version}).`);
        toast.success("Layout saved");
      } else {
        const { currentVersion, savedByName, savedAt } = result.conflict;
        const when = savedAt ? new Date(savedAt).toLocaleString() : "recently";
        const overwrite = window.confirm(
          `${savedByName ?? "Someone"} saved a newer version (${currentVersion}) at ${when}.\n\n` +
            "OK = overwrite their changes with yours.\nCancel = discard yours and load the latest.",
        );
        if (overwrite) {
          await save(currentVersion);
        } else {
          await reloadLatest();
        }
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  async function reloadLatest() {
    const latest = await fetchLayoutPlanData(planId);
    setData(latest.data);
    setVersion(latest.version);
    setMapUrl(latest.mapImagePath);
    setDirty(false);
    setSelectedItem(null);
    setSelectedShape(null);
    setInfo(`Loaded latest version (${latest.version}).`);
  }

  // ---- revisions ----
  async function toggleRevisions() {
    if (revisions) {
      setRevisions(null);
      return;
    }
    try {
      setRevisions(await listLayoutPlanRevisions(planId));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to load history");
    }
  }

  async function restore(rev: Revision) {
    if (!window.confirm(`Restore version ${rev.version}? The current layout is kept in history.`)) return;
    setBusy(true);
    try {
      await restoreLayoutPlanRevision(planId, rev.id);
      await reloadLatest();
      setRevisions(null);
      toast.success(`Restored version ${rev.version}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to restore");
    } finally {
      setBusy(false);
    }
  }

  // ---- .galaplan import ----
  async function handleImport(file: File) {
    setBusy(true);
    try {
      const parsed = JSON.parse(await file.text());
      const { data: converted, imageDataUrl } = convertGalaplanV2(parsed);
      // keep the current palette if the user already customised it
      setData((d) => ({ ...converted, palette: d.palette.length ? d.palette : converted.palette }));
      setSelectedItem(null);
      setSelectedShape(null);
      markDirty();
      if (imageDataUrl) {
        const blob = await (await fetch(imageDataUrl)).blob();
        const imgFile = new File([blob], "map.png", { type: blob.type || "image/png" });
        const fd = new FormData();
        fd.set("image", imgFile);
        const url = await uploadLayoutMapImage(planId, fd);
        await applyImage(url);
      }
      setInfo("Project imported. Review the layout, then Save.");
      toast.success("Imported — remember to save");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That file could not be read as a saved project");
    } finally {
      setBusy(false);
    }
  }

  // ---- palette management ----
  function updatePaletteEntry(key: string, patch: Partial<LayoutPaletteEntry>) {
    setData((d) => ({
      ...d,
      palette: d.palette.map((p) => (p.key === key ? { ...p, ...patch } : p)),
    }));
    markDirty();
  }

  function addPaletteEntry() {
    const key = `item-${Date.now().toString(36)}-${data.palette.length}`;
    setData((d) => ({
      ...d,
      palette: [...d.palette, { key, name: "New item", w: 2, h: 1, shape: "rect", color: "#2E86C1" }],
    }));
    markDirty();
  }

  function removePaletteEntry(key: string) {
    if (data.items.some((i) => i.paletteKey === key)) {
      toast.error("Items of this type are still placed — remove them first");
      return;
    }
    setData((d) => ({ ...d, palette: d.palette.filter((p) => p.key !== key) }));
    markDirty();
  }

  const paletteByKey = Object.fromEntries(data.palette.map((p) => [p.key, p]));
  const selected = data.items.find((i) => i.id === selectedItem) ?? null;
  const hidePhoto = data.hidePhoto ?? false;

  return (
    <div className="layout-editor">
      {/* Toolbar */}
      {!readOnly && (
        <div className="le-toolbar flex flex-wrap items-center gap-2 rounded-md border bg-card p-2 text-sm">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => imgInputRef.current?.click()}>
            📷 {mapUrl ? "Replace map" : "Load map image"}
          </Button>
          <input
            ref={imgInputRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleImageChosen(f);
              e.target.value = "";
            }}
          />

          <span className="h-6 w-px bg-border" />

          <Button
            variant={mode === "scale" ? "default" : "outline"}
            size="sm"
            onClick={() => {
              setScalePts([]);
              if (mode === "scale") {
                setMode("none");
              } else {
                setMode("scale");
                setInfo("SCALE MODE: click two points a known distance apart on the map.");
              }
            }}
          >
            📏 Set scale
          </Button>
          <span className="text-xs text-muted-foreground">=</span>
          <input
            type="number"
            min={1}
            step={0.5}
            value={data.scaleMetres}
            onChange={(e) => {
              setData((d) => ({ ...d, scaleMetres: parseFloat(e.target.value) || 10 }));
              markDirty();
            }}
            className="w-16 rounded border bg-background px-2 py-1"
          />
          <span className="text-xs text-muted-foreground">m</span>

          <span className="h-6 w-px bg-border" />

          <Button variant={mode === "trace" ? "default" : "outline"} size="sm" onClick={() => setTraceMode(mode !== "trace")}>
            ✏️ Trace
          </Button>
          <select
            value={traceType}
            onChange={(e) => setTraceType(e.target.value as LayoutTraceType)}
            className="rounded border bg-background px-2 py-1"
          >
            {(Object.keys(TRACE_LABEL) as LayoutTraceType[]).map((t) => (
              <option key={t} value={t}>{TRACE_LABEL[t]}</option>
            ))}
          </select>
          <Button variant="outline" size="sm" disabled={!currentShape} onClick={() => currentShape && finishShapeWith(currentShape)}>
            ✓ Finish shape
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!currentShape?.points.length}
            onClick={() => {
              if (!currentShape) return;
              const pts = currentShape.points.slice(0, -1);
              setCurrentShape(pts.length ? { ...currentShape, points: pts } : null);
            }}
          >
            ↶ Undo point
          </Button>

          <span className="h-6 w-px bg-border" />

          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setData((d) => ({ ...d, hidePhoto: !hidePhoto }));
              markDirty();
            }}
          >
            🖼 {hidePhoto ? "Show photo" : "Hide photo"}
          </Button>

          <span className="h-6 w-px bg-border" />

          {/* Rotation */}
          <Button variant="outline" size="sm" disabled={!selected} onClick={() => rotateSelected(-15)}>⟲ 15°</Button>
          <input
            type="number"
            min={0}
            max={359}
            value={selected ? Math.round(selected.rot || 0) : ""}
            onChange={(e) => setRotation(parseFloat(e.target.value))}
            disabled={!selected}
            className="w-16 rounded border bg-background px-2 py-1"
            title="Angle in degrees"
          />
          <Button variant="outline" size="sm" disabled={!selected} onClick={() => rotateSelected(15)}>15° ⟳</Button>
          <Button variant="outline" size="sm" disabled={!selected} onClick={() => rotateSelected(90)}>⟳ 90°</Button>
          <Button
            variant="outline"
            size="sm"
            className="text-destructive"
            disabled={selectedItem == null && selectedShape == null}
            onClick={() => {
              if (selectedItem != null) removeItem(selectedItem);
              else if (selectedShape != null) {
                setData((d) => ({ ...d, shapes: d.shapes.filter((s) => s.id !== selectedShape) }));
                setSelectedShape(null);
                markDirty();
              }
            }}
          >
            Delete
          </Button>

          <span className="h-6 w-px bg-border" />

          <Button size="sm" disabled={saving || !dirty} onClick={() => save()}>
            {saving ? "Saving…" : dirty ? "💾 Save" : "Saved"}
          </Button>
          <Button variant="outline" size="sm" onClick={toggleRevisions}>🕘 History</Button>
          <Button variant="outline" size="sm" onClick={() => importInputRef.current?.click()} disabled={busy}>
            📂 Import .galaplan
          </Button>
          <input
            ref={importInputRef}
            type="file"
            accept=".galaplan,application/json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleImport(f);
              e.target.value = "";
            }}
          />
          <Button variant="outline" size="sm" onClick={() => { setSelectedItem(null); setTimeout(() => window.print(), 50); }}>
            🖨 Print / PDF
          </Button>
        </div>
      )}

      {readOnly && (
        <div className="le-toolbar flex items-center gap-2 rounded-md border bg-card p-2 text-sm">
          <span className="text-muted-foreground">View only</span>
          <Button variant="outline" size="sm" onClick={() => window.print()}>🖨 Print / PDF</Button>
        </div>
      )}

      {/* Revision history */}
      {revisions && (
        <div className="mt-2 rounded-md border bg-card p-3 text-sm">
          <p className="mb-2 font-semibold">History (latest 20)</p>
          {revisions.length === 0 && <p className="text-muted-foreground">No saves yet.</p>}
          <ul className="space-y-1">
            {revisions.map((r) => (
              <li key={r.id} className="flex items-center gap-3">
                <span className="w-12 font-mono">v{r.version}</span>
                <span className="flex-1 text-muted-foreground">
                  {r.savedByName ?? "Unknown"} · {new Date(r.createdAt).toLocaleString()}
                </span>
                {r.version !== version && (
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => restore(r)}>
                    Restore
                  </Button>
                )}
                {r.version === version && <span className="text-xs text-muted-foreground">current</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-3 flex flex-col gap-4 lg:flex-row lg:items-start">
        {/* Stage */}
        <div className="le-stage-wrap min-w-0 flex-1 overflow-auto">
          <div className="le-print-title hidden text-center">
            <h1 className="text-xl font-bold">{title}</h1>
            {siteName && <p className="text-sm text-muted-foreground">{siteName}</p>}
          </div>
          <div
            ref={stageRef}
            onClick={stageClick}
            className="le-stage relative overflow-hidden rounded border"
            style={{
              width: data.stageW,
              height: data.stageH,
              background: "#dfe6ec",
              backgroundImage:
                "linear-gradient(#0000000a 1px,transparent 1px),linear-gradient(90deg,#0000000a 1px,transparent 1px)",
              backgroundSize: "24px 24px",
              cursor: mode !== "none" ? "crosshair" : "default",
            }}
          >
            {mapUrl && !hidePhoto && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={mapUrl}
                alt="Site map"
                className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover"
                draggable={false}
              />
            )}

            {/* Trace layer */}
            <svg
              viewBox={`0 0 ${data.stageW} ${data.stageH}`}
              className="pointer-events-none absolute inset-0 h-full w-full"
            >
              {[...data.shapes, ...(currentShape ? [{ id: -1, ...currentShape }] : [])].map((s) => {
                const st = TRACE_STYLE[s.type];
                const isSel = s.id === selectedShape || s.id === -1;
                if (st.dot) {
                  const p = s.points[0];
                  if (!p) return null;
                  const rad = ppm ? Math.max(4, 2 * ppm) : 8;
                  return (
                    <circle key={s.id} cx={p.x} cy={p.y} r={rad} fill={st.fill} stroke={st.stroke}
                      strokeWidth={st.width} strokeDasharray={isSel ? "4 3" : undefined} />
                  );
                }
                if (s.points.length < (s.id === -1 ? 1 : 2)) return null;
                const pts = s.points.map((p) => `${p.x},${p.y}`).join(" ");
                const closed = st.closed && s.id !== -1;
                const El = closed ? "polygon" : "polyline";
                return (
                  <g key={s.id}>
                    <El
                      points={pts}
                      fill={closed ? st.fill : "none"}
                      stroke={st.stroke}
                      strokeWidth={st.width}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      strokeDasharray={isSel ? "6 4" : undefined}
                    />
                    {s.id === -1 &&
                      s.points.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={4} fill={st.stroke} />)}
                  </g>
                );
              })}
            </svg>

            {/* Scale visual */}
            {data.scaleEndpoints && (
              <svg viewBox={`0 0 ${data.stageW} ${data.stageH}`} className="pointer-events-none absolute inset-0 h-full w-full">
                <line
                  x1={data.scaleEndpoints.a.x} y1={data.scaleEndpoints.a.y}
                  x2={data.scaleEndpoints.b.x} y2={data.scaleEndpoints.b.y}
                  stroke="#C0392B" strokeWidth={3}
                />
                <circle cx={data.scaleEndpoints.a.x} cy={data.scaleEndpoints.a.y} r={6} fill="#C0392B" />
                <circle cx={data.scaleEndpoints.b.x} cy={data.scaleEndpoints.b.y} r={6} fill="#C0392B" />
              </svg>
            )}
            {scalePts.map((p, i) => (
              <div key={i} className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ left: p.x, top: p.y, background: "#C0392B" }} />
            ))}

            {/* Items */}
            {ppm &&
              data.items.map((item) => {
                const p = paletteByKey[item.paletteKey];
                if (!p) return null;
                const w = p.w * ppm;
                const h = (p.shape === "circle" ? p.w : p.h) * ppm;
                const isSel = item.id === selectedItem;
                return (
                  <div
                    key={item.id}
                    onPointerDown={(e) => {
                      if (readOnly) return;
                      e.preventDefault();
                      setSelectedItem(item.id);
                      setSelectedShape(null);
                      dragRef.current = { id: item.id, sx: e.clientX, sy: e.clientY, ox: item.x, oy: item.y };
                    }}
                    className="absolute flex items-center justify-center font-bold"
                    style={{
                      left: item.x,
                      top: item.y,
                      width: w,
                      height: h,
                      border: `2px solid ${p.color}`,
                      background: hexToRgba(p.color, 0.28),
                      color: p.color,
                      borderRadius: p.shape === "circle" ? "50%" : 3,
                      transformOrigin: "center center",
                      transform: `rotate(${item.rot || 0}deg)`,
                      cursor: readOnly ? "default" : "move",
                      outline: isSel ? "3px solid #f1c40f" : undefined,
                      outlineOffset: 1,
                      zIndex: isSel ? 5 : undefined,
                      touchAction: "none",
                      fontSize: 15,
                    }}
                  >
                    <span style={{ transform: `rotate(${-(item.rot || 0)}deg)`, textShadow: "0 1px 2px #fff", pointerEvents: "none" }}>
                      {item.id}
                    </span>
                  </div>
                );
              })}
          </div>
          <p className={`mt-2 text-sm ${statusWarn ? "text-destructive" : "text-muted-foreground"}`}>{status}</p>
        </div>

        {/* Sidebar */}
        <aside className="le-aside w-full shrink-0 space-y-5 lg:w-80">
          {!readOnly && (
            <div>
              <div className="mb-1 flex items-center justify-between">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Palette</h2>
                <button className="text-xs text-primary underline" onClick={() => setShowPalette((v) => !v)}>
                  {showPalette ? "Done" : "Edit"}
                </button>
              </div>
              <div className="space-y-1">
                {data.palette.map((p) => (
                  <div key={p.key} className="flex items-center gap-2 text-sm">
                    {showPalette ? (
                      <>
                        <input
                          value={p.name}
                          onChange={(e) => updatePaletteEntry(p.key, { name: e.target.value })}
                          className="min-w-0 flex-1 rounded border bg-background px-2 py-1 text-xs"
                        />
                        <input
                          type="number" step={0.1} min={0.1} value={p.w} title={p.shape === "circle" ? "Diameter (m)" : "Width (m)"}
                          onChange={(e) => updatePaletteEntry(p.key, { w: parseFloat(e.target.value) || p.w })}
                          className="w-14 rounded border bg-background px-1 py-1 text-xs"
                        />
                        {p.shape === "rect" && (
                          <input
                            type="number" step={0.1} min={0.1} value={p.h} title="Depth (m)"
                            onChange={(e) => updatePaletteEntry(p.key, { h: parseFloat(e.target.value) || p.h })}
                            className="w-14 rounded border bg-background px-1 py-1 text-xs"
                          />
                        )}
                        <select
                          value={p.shape}
                          onChange={(e) => updatePaletteEntry(p.key, { shape: e.target.value as "rect" | "circle" })}
                          className="rounded border bg-background px-1 py-1 text-xs"
                        >
                          <option value="rect">▭</option>
                          <option value="circle">◯</option>
                        </select>
                        <input
                          type="color" value={p.color}
                          onChange={(e) => updatePaletteEntry(p.key, { color: e.target.value })}
                          className="h-6 w-7 cursor-pointer rounded border"
                        />
                        <button className="text-muted-foreground hover:text-destructive" title="Remove type" onClick={() => removePaletteEntry(p.key)}>
                          ×
                        </button>
                      </>
                    ) : (
                      <>
                        <span
                          className="inline-block h-4 w-4 shrink-0 border-2"
                          style={{ borderColor: p.color, background: hexToRgba(p.color, 0.28), borderRadius: p.shape === "circle" ? "50%" : 2 }}
                        />
                        <span className="min-w-0 flex-1 truncate">{p.name}</span>
                        <span className="text-xs text-muted-foreground">
                          {p.shape === "circle" ? `⌀${p.w}m` : `${p.w}×${p.h}m`}
                        </span>
                        <Button variant="outline" size="sm" className="h-6 px-2 text-xs" onClick={() => addItem(p)}>
                          + Add
                        </Button>
                      </>
                    )}
                  </div>
                ))}
                {showPalette && (
                  <Button variant="outline" size="sm" className="mt-1 h-6 px-2 text-xs" onClick={addPaletteEntry}>
                    + New item type
                  </Button>
                )}
              </div>
            </div>
          )}

          <div>
            <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Item list</h2>
            <ul className="le-itemlist space-y-1">
              {data.items.length === 0 && <li className="text-sm text-muted-foreground">Nothing placed yet.</li>}
              {data.items.map((item) => {
                const p = paletteByKey[item.paletteKey];
                return (
                  <li key={item.id} className="flex items-center gap-2 border-b border-border/50 pb-1 text-sm">
                    <span
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                      style={{ background: p?.color ?? "#888" }}
                    >
                      {item.id}
                    </span>
                    <input
                      value={item.name}
                      placeholder={p?.name ?? "Item"}
                      disabled={readOnly}
                      onFocus={() => setSelectedItem(item.id)}
                      onChange={(e) => {
                        setData((d) => ({
                          ...d,
                          items: d.items.map((i) => (i.id === item.id ? { ...i, name: e.target.value } : i)),
                        }));
                        markDirty();
                      }}
                      className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 py-0.5 focus:border-border focus:bg-background"
                    />
                    <span className="text-[10px] text-muted-foreground">
                      {p ? (p.shape === "circle" ? `⌀${p.w}m` : `${p.w}×${p.h}m`) : "?"}
                    </span>
                    {!readOnly && (
                      <button className="le-x text-muted-foreground hover:text-destructive" title="Remove" onClick={() => removeItem(item.id)}>
                        ×
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>

          <div>
            <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Traced features</h2>
            <ul className="space-y-1">
              {data.shapes.length === 0 && <li className="text-sm text-muted-foreground">Nothing traced yet.</li>}
              {data.shapes.map((s) => (
                <li key={s.id} className="flex items-center gap-2 text-sm">
                  <span className="inline-block h-3 w-3 shrink-0 rounded-full" style={{ background: TRACE_STYLE[s.type].stroke }} />
                  <button
                    className={`flex-1 text-left ${s.id === selectedShape ? "font-semibold" : ""}`}
                    onClick={() => {
                      setSelectedShape(s.id === selectedShape ? null : s.id);
                      setSelectedItem(null);
                    }}
                  >
                    {TRACE_LABEL[s.type]}
                  </button>
                  {!readOnly && (
                    <button
                      className="le-x text-muted-foreground hover:text-destructive"
                      title="Remove"
                      onClick={() => {
                        setData((d) => ({ ...d, shapes: d.shapes.filter((v) => v.id !== s.id) }));
                        if (selectedShape === s.id) setSelectedShape(null);
                        markDirty();
                      }}
                    >
                      ×
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>

          {!readOnly && (
            <p className="text-xs text-muted-foreground">
              Drag items to position. Click one to select, then rotate or delete (keys: r = 90°, [ ] = ±15°,
              Delete = remove). Changes are kept in history — use 🕘 to restore an earlier version.
            </p>
          )}
        </aside>
      </div>

      {/* Print styles: clean single-page output like the original tool */}
      <style>{`
        @media print {
          @page { size: A4 portrait; margin: 12mm; }
          body * { visibility: hidden; }
          .layout-editor, .layout-editor * { visibility: visible; }
          .layout-editor { position: absolute; left: 0; top: 0; width: 100%; }
          .le-toolbar, .le-x, .le-aside button, .le-aside input[type="color"] { display: none !important; }
          .le-print-title { display: block !important; margin-bottom: 10px; }
          .le-stage { page-break-inside: avoid; border: 1px solid #999 !important; background-image: none !important; }
          .le-aside { width: 100% !important; margin-top: 14px; }
          .le-itemlist input { border: none !important; }
        }
      `}</style>
    </div>
  );
}
