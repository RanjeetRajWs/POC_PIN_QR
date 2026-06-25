"use client";

import { useEffect, useState } from "react";
import DrawingViewer, { type ViewerDrawing, type ViewerHighlight } from "@/components/DrawingViewer";
import type { ProjectTree, BarcodeTargetType } from "@/lib/types";
import Icon from "@/components/Icon";

/** Build the auto-detected pin highlights to preview for a tree node:
 *  - floor → every flat + room auto-pin on that floor,
 *  - flat  → the flat (emphasised) + its rooms,
 *  - room  → just that room.
 *  Returns null if the node can't be located. */
export function buildPreview(
  tree: ProjectTree,
  type: BarcodeTargetType,
  id: string
): { highlights: ViewerHighlight[]; title: string } | null {
  const flatHl = (fl: { id: string; label: string; x_norm: number | null; y_norm: number | null }, selected = false): ViewerHighlight[] =>
    fl.x_norm != null && fl.y_norm != null
      ? [{ id: `flat:${fl.id}`, x_norm: fl.x_norm, y_norm: fl.y_norm, label: fl.label, variant: "flat", selected }]
      : [];
  const roomHl = (r: { id: string; name: string; x_norm: number | null; y_norm: number | null }, selected = false): ViewerHighlight[] =>
    r.x_norm != null && r.y_norm != null
      ? [{ id: `room:${r.id}`, x_norm: r.x_norm, y_norm: r.y_norm, label: r.name, variant: "room", selected }]
      : [];

  for (const b of tree.blocks) {
    for (const f of b.floors) {
      const floorLabel = f.label || `Floor ${f.floor_no}`;
      if (type === "floor" && f.id === id) {
        const hl = f.flats.flatMap((fl) => [...flatHl(fl), ...fl.rooms.flatMap((r) => roomHl(r))]);
        return { highlights: hl, title: floorLabel };
      }
      for (const fl of f.flats) {
        if (type === "flat" && fl.id === id) {
          return { highlights: [...flatHl(fl, true), ...fl.rooms.flatMap((r) => roomHl(r))], title: fl.label };
        }
        for (const r of fl.rooms) {
          if (type === "room" && r.id === id) {
            return { highlights: roomHl(r, true), title: `${fl.label} · ${r.name}` };
          }
        }
      }
    }
  }
  return null;
}

/** Read-only modal showing a floor plan with its auto-detected pins, so the admin
 *  can verify the Auto Pin placement before generating barcodes. */
export default function PinPreviewModal({
  drawing,
  highlights,
  title,
  onClose,
}: {
  drawing: ViewerDrawing;
  highlights: ViewerHighlight[];
  title: string;
  onClose: () => void;
}) {
  // Replace each flat's point with its real A-AREA footprint polygon (same exact
  // outline used on the scan + pins views), so the preview matches reality.
  const [hls, setHls] = useState<ViewerHighlight[]>(highlights);
  useEffect(() => {
    setHls(highlights);
    if (drawing.file_type !== "pdf") return;
    let cancelled = false;
    (async () => {
      const { extractFloorRegions } = await import("@/lib/floorRegions");
      const flatSeeds = highlights
        .filter((h) => h.variant === "flat" && h.id)
        .map((h) => ({ id: h.id!, x_norm: h.x_norm, y_norm: h.y_norm }));
      if (!flatSeeds.length) return;
      const polys = await extractFloorRegions(drawing, flatSeeds, "flat");
      if (cancelled) return;
      setHls(highlights.map((h) => (h.id && polys.get(h.id) ? { ...h, polygon: polys.get(h.id)! } : h)));
    })();
    return () => {
      cancelled = true;
    };
  }, [drawing, highlights]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal markup-modal" onClick={(e) => e.stopPropagation()}>
        <div className="markup-modal-head">
          <strong><Icon name="eye" size={16} /> Auto pins — {title}</strong>
          <button className="btn ghost sm" onClick={onClose}>Close</button>
        </div>
        <div style={{ padding: 14 }}>
          <p className="small muted" style={{ marginTop: 0 }}>
            {highlights.length
              ? `${highlights.length} auto-detected pin${highlights.length === 1 ? "" : "s"} from the drawing. If any look wrong, switch to Manual Pin to fix them.`
              : "No auto-detected pin for this section — switch to Manual Pin to place one."}
          </p>
          <div className="markup-canvas" style={{ padding: 0, maxHeight: "62vh" }}>
            <DrawingViewer drawing={drawing} highlights={hls} showLayerToggle={false} annotateAll labelMode="always" />
          </div>
        </div>
      </div>
    </div>
  );
}
