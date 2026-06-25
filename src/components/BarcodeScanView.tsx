"use client";

import { useEffect, useState } from "react";
import type { BarcodeScan, ScanFloor, ScanFlat } from "@/lib/types";
import DrawingViewer, { type ViewerHighlight } from "@/components/DrawingViewer";
import type { Pt } from "@/lib/floorRegions";
import { flatCell } from "@/lib/regions";

// A small box at the flat's label point, shown only until the exact A-AREA
// footprint polygon loads (the polygon then overrides it). Deliberately small so
// it never bleeds into a neighbouring flat / lobby while loading.
function flatRegion(fl: ScanFlat): NonNullable<ViewerHighlight["region"]> {
  const r = 0.045;
  return { x0: Math.max(0, fl.x_norm - r), y0: Math.max(0, fl.y_norm - r), x1: Math.min(1, fl.x_norm + r), y1: Math.min(1, fl.y_norm + r) };
}

const TYPE_LABEL: Record<BarcodeScan["target_type"], string> = {
  site: "Site",
  block: "Block",
  floor: "Floor",
  flat: "Flat",
  room: "Room",
};

function flatSub(unit_type: string | null, area: string | null): string | undefined {
  return [unit_type, area].filter(Boolean).join(" · ") || undefined;
}

/** Public scan view: a synthesized annotated floor plan (base drawing + every
 *  flat/room/area/type overlaid from all uploaded PDFs), with the scanned node
 *  emphasised. site/block scans stack all floors. */
export default function BarcodeScanView({ scan }: { scan: BarcodeScan }) {
  const [showRooms, setShowRooms] = useState(scan.target_type === "room");
  const [polys, setPolys] = useState<Map<string, Pt[] | null>>(new Map());
  // Show ONE floor at a time (one PDF, not all stacked), defaulting to the floor
  // of the scanned unit so a flat opens on its own floor.
  const targetFloorIdx = Math.max(0, scan.floors.findIndex((f) => f.flats.some((fl) => fl.is_target)));
  const [floorIdx, setFloorIdx] = useState(targetFloorIdx);

  // Trace true footprint polygons from the CAD wall layers (async; the bbox
  // shows immediately and is replaced by the polygon when ready).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { extractFloorRegions } = await import("@/lib/floorRegions");
      const acc = new Map<string, Pt[] | null>();
      for (const f of scan.floors) {
        // Each flat's footprint = its own A-AREA cell (seed = the flat's label
        // point). Flats with a manual boundary are skipped (that wins).
        const flatSeeds = f.flats
          .filter((fl) => !fl.boundary)
          .map((fl) => ({ id: `flat:${fl.id}`, x_norm: fl.x_norm, y_norm: fl.y_norm }));
        if (flatSeeds.length) (await extractFloorRegions(f.drawing, flatSeeds, "flat")).forEach((v, k) => acc.set(k, v));
        if (showRooms) {
          const roomSeeds = f.flats.flatMap((fl) => fl.rooms.map((r) => ({ id: `room:${r.id}`, x_norm: r.x_norm, y_norm: r.y_norm })));
          if (roomSeeds.length) (await extractFloorRegions(f.drawing, roomSeeds, "room")).forEach((v, k) => acc.set(k, v));
        }
        if (cancelled) return;
      }
      if (!cancelled) setPolys(acc);
    })();
    return () => {
      cancelled = true;
    };
  }, [scan, showRooms]);

  // Details of the scanned node (for the summary strip).
  const targetFlat = scan.floors.flatMap((f) => f.flats).find((fl) => fl.is_target);
  const targetRoom = scan.floors.flatMap((f) => f.flats).flatMap((fl) => fl.rooms).find((r) => r.is_target);
  const targetFloor = scan.floors.find((f) => f.flats.some((fl) => fl.is_target));

  function highlightsFor(floor: ScanFloor): ViewerHighlight[] {
    const out: ViewerHighlight[] = [];
    for (const fl of floor.flats) {
      out.push({
        id: `flat:${fl.id}`,
        x_norm: fl.x_norm,
        y_norm: fl.y_norm,
        label: fl.label,
        sublabel: flatSub(fl.unit_type, fl.area),
        variant: "flat",
        selected: fl.is_target,
        region: fl.boundary || polys.get(`flat:${fl.id}`) ? undefined : flatRegion(fl),
        polygon: fl.boundary ?? polys.get(`flat:${fl.id}`) ?? undefined,
      });
      if (showRooms) {
        for (const r of fl.rooms) {
          out.push({
            id: `room:${r.id}`,
            x_norm: r.x_norm,
            y_norm: r.y_norm,
            label: r.name,
            sublabel: r.area || undefined,
            variant: "room",
            selected: r.is_target,
            polygon: polys.get(`room:${r.id}`) ?? undefined,
          });
        }
      }
    }
    return out;
  }

  // Zoom into the scanned flat when its floor is the one being shown.
  const focusRegion =
    targetFlat && floorIdx === targetFloorIdx ? flatCell(targetFlat, scan.floors[targetFloorIdx]?.flats ?? []) : null;

  return (
    <div className="barcode-scan">
      <div className="scan-head" style={{ marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>{scan.label}</h2>
        <span className="badge">{TYPE_LABEL[scan.target_type]}</span>
        <span className="muted small" style={{ marginLeft: "auto" }}>{scan.site.site_name}</span>
      </div>

      {/* Scanned-node detail strip */}
      {(targetFlat || targetRoom) && (
        <div className="scan-detail-strip">
          <span><b>Site</b> {scan.site.site_name}</span>
          {targetFloor && <span><b>Floor</b> {targetFloor.label}</span>}
          {targetFlat && <span><b>Flat</b> {targetFlat.label}</span>}
          {targetRoom && <span><b>Room</b> {targetRoom.name}</span>}
          {targetFlat?.unit_type && <span><b>Type</b> {targetFlat.unit_type}</span>}
          {(targetRoom?.area || targetFlat?.area) && <span><b>Area</b> {targetRoom?.area || targetFlat?.area}</span>}
        </div>
      )}

      <div className="scan-toolbar no-print">
        <label className="pins-toggle">
          <input type="checkbox" checked={showRooms} onChange={(e) => setShowRooms(e.target.checked)} />
          Show rooms
        </label>
        <span className="muted small">Generated plan · all units labelled, scanned {TYPE_LABEL[scan.target_type].toLowerCase()} highlighted</span>
      </div>

      {scan.floors.length === 0 ? (
        <div className="banner">No drawing is available for this {TYPE_LABEL[scan.target_type].toLowerCase()} yet.</div>
      ) : (
        <>
          {scan.floors.length > 1 && (
            <div className="scan-floor-tabs no-print">
              {scan.floors.map((f, i) => (
                <button
                  key={`${f.floor_id}-${i}`}
                  className={`scan-floor-tab ${i === floorIdx ? "active" : ""}`}
                  onClick={() => setFloorIdx(i)}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}
          <DrawingViewer
            key={floorIdx}
            drawing={scan.floors[floorIdx].drawing}
            highlights={highlightsFor(scan.floors[floorIdx])}
            annotateAll
            labelMode="always"
            focus={focusRegion}
          />
        </>
      )}
    </div>
  );
}
