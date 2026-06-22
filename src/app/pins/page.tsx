"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { api } from "@/lib/api";
import type { Site, SitePins, Barcode, MarkupType, MarkupWithDrawing } from "@/lib/types";
import DrawingViewer, { type ViewerHighlight } from "@/components/DrawingViewer";
import type { Pt } from "@/lib/floorRegions";
import { MARKUP_META, MARKUP_TYPES } from "@/lib/markups";
import MarkupModal from "@/components/MarkupModal";

const NavigationBoard = dynamic(() => import("@/components/NavigationBoard"), {
  ssr: false,
  loading: () => <div className="spinner">Loading map…</div>,
});

export default function PinsPage() {
  return (
    <Suspense fallback={<div className="spinner">Loading…</div>}>
      <PinsInner />
    </Suspense>
  );
}

interface PinEntry {
  key: string;
  kind: "flat" | "room";
  x_norm: number;
  y_norm: number;
  label: string;
  flatLabel: string;
  unit_type: string | null;
  area: string | null;
  roomName?: string;
  region?: { x0: number; y0: number; x1: number; y1: number };
}

// A clamped square box around a point — the always-available placement fallback
// for a unit whose exact wall footprint hasn't been traced yet.
function boxAround(x: number, y: number, r: number) {
  return { x0: Math.max(0, x - r), y0: Math.max(0, y - r), x1: Math.min(1, x + r), y1: Math.min(1, y + r) };
}

// Flat footprint ≈ padded bounding box of the flat point + its room points.
function flatRegion(fl: { x_norm: number; y_norm: number; rooms: { x_norm: number; y_norm: number }[] }) {
  const pts = [{ x: fl.x_norm, y: fl.y_norm }, ...fl.rooms.map((r) => ({ x: r.x_norm, y: r.y_norm }))];
  if (pts.length < 2) return undefined;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const padX = 0.03;
  const padY = 0.035;
  return {
    x0: Math.max(0, Math.min(...xs) - padX),
    y0: Math.max(0, Math.min(...ys) - padY),
    x1: Math.min(1, Math.max(...xs) + padX),
    y1: Math.min(1, Math.max(...ys) + padY),
  };
}

interface RoomPt {
  id: string;
  x_norm: number;
  y_norm: number;
}
/**
 * Tight constraint cell for ONE room inside its flat: start from the flat's
 * footprint, then clip by the mid-line to every sibling room (a Voronoi cell).
 * This hugs the room's own area — so a markup scoped to e.g. the kitchen can't be
 * pinned over in a bedroom — even when the exact wall polygon can't be traced.
 */
function roomCell(
  flat: { x_norm: number; y_norm: number; rooms: RoomPt[] },
  roomId: string
): { x0: number; y0: number; x1: number; y1: number } | undefined {
  const room = flat.rooms.find((r) => r.id === roomId);
  if (!room) return undefined;
  const base = flatRegion(flat) ?? boxAround(room.x_norm, room.y_norm, 0.06);
  let { x0, y0, x1, y1 } = base;
  for (const s of flat.rooms) {
    if (s.id === roomId) continue;
    const dx = s.x_norm - room.x_norm;
    const dy = s.y_norm - room.y_norm;
    if (Math.abs(dx) >= Math.abs(dy)) {
      const mx = (room.x_norm + s.x_norm) / 2;
      if (dx > 0) x1 = Math.min(x1, mx);
      else x0 = Math.max(x0, mx);
    } else {
      const my = (room.y_norm + s.y_norm) / 2;
      if (dy > 0) y1 = Math.min(y1, my);
      else y0 = Math.max(y0, my);
    }
  }
  // Keep the room's own point inside with a small margin (guards against a
  // sibling label sitting almost on top of this one collapsing the cell).
  const pad = 0.018;
  x0 = Math.min(x0, room.x_norm - pad);
  x1 = Math.max(x1, room.x_norm + pad);
  y0 = Math.min(y0, room.y_norm - pad);
  y1 = Math.max(y1, room.y_norm + pad);
  return { x0: Math.max(0, x0), y0: Math.max(0, y0), x1: Math.min(1, x1), y1: Math.min(1, y1) };
}

function PinsInner() {
  const sp = useSearchParams();
  const paramSite = sp.get("site");
  const paramFloor = sp.get("floor");
  const paramSel = sp.get("sel"); // "flat:ID" | "room:ID"

  const [sites, setSites] = useState<Site[]>([]);
  const [siteId, setSiteId] = useState<string>(paramSite || "");
  const [pins, setPins] = useState<SitePins | null>(null);
  const [coded, setCoded] = useState<Set<string>>(new Set()); // nodes that have a barcode
  const [floorId, setFloorId] = useState<string>("");
  const [selectedKey, setSelectedKey] = useState<string | null>(paramSel);
  const [showRooms, setShowRooms] = useState<boolean>(true);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [showNav, setShowNav] = useState(false);
  const [markups, setMarkups] = useState<MarkupWithDrawing[]>([]);
  const [createType, setCreateType] = useState<MarkupType | null>(null);
  const [selectedMarkup, setSelectedMarkup] = useState<MarkupWithDrawing | null>(null);

  useEffect(() => {
    api<Site[]>("/api/sites")
      .then((s) => {
        setSites(s);
        if (!siteId && s[0]) setSiteId(s[0].id);
      })
      .catch((e) => setErr((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!siteId) return;
    setLoading(true);
    setPins(null);
    Promise.all([
      api<SitePins>(`/api/projects/${siteId}/pins`),
      api<{ barcodes: Barcode[] }>(`/api/barcodes?siteId=${siteId}`),
    ])
      .then(([p, b]) => {
        const cset = new Set(b.barcodes.map((x) => `${x.target_type}:${x.target_id}`));
        setPins(p);
        setCoded(cset);
        const withDrawing = p.floors.filter((f) => f.drawing);
        const hasCoded = (f: SitePins["floors"][number]) =>
          f.flats.some((fl) => cset.has(`flat:${fl.id}`) || fl.rooms.some((r) => cset.has(`room:${r.id}`)));
        // Choose the floor: explicit param → floor containing the selected pin →
        // first floor that actually has barcoded pins → first floor with a drawing.
        const chosen =
          (paramFloor && withDrawing.find((f) => f.id === paramFloor)?.id) ||
          (paramSel && floorContaining(p, paramSel)) ||
          withDrawing.find(hasCoded)?.id ||
          withDrawing[0]?.id ||
          "";
        setFloorId(chosen);
      })
      .catch((e) => setErr((e as Error).message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteId]);

  const floor = pins?.floors.find((f) => f.id === floorId) ?? null;
  const [polys, setPolys] = useState<Map<string, Pt[] | null>>(new Map());

  // Load the RFIs / Snags / Handover markups dropped on this floor.
  useEffect(() => {
    setSelectedMarkup(null);
    if (!siteId || !floorId) {
      setMarkups([]);
      return;
    }
    let cancelled = false;
    api<MarkupWithDrawing[]>(`/api/markups?siteId=${siteId}&floorId=${floorId}`)
      .then((m) => { if (!cancelled) setMarkups(m); })
      .catch(() => { if (!cancelled) setMarkups([]); });
    return () => { cancelled = true; };
  }, [siteId, floorId]);

  // Trace true footprint polygons (flat = party walls, room = + stud walls) for
  // the current floor's barcoded units; bbox shows until these resolve.
  useEffect(() => {
    if (!floor?.drawing) {
      setPolys(new Map());
      return;
    }
    const drawing = floor.drawing;
    let cancelled = false;
    (async () => {
      const { extractFloorRegions } = await import("@/lib/floorRegions");
      const acc = new Map<string, Pt[] | null>();
      const flatSeeds = floor.flats
        .filter((fl) => coded.has(`flat:${fl.id}`))
        .map((fl) => ({ id: `flat:${fl.id}`, x_norm: fl.x_norm, y_norm: fl.y_norm }));
      if (flatSeeds.length) (await extractFloorRegions(drawing, flatSeeds, "flat")).forEach((v, k) => acc.set(k, v));
      if (showRooms) {
        const roomSeeds = floor.flats.flatMap((fl) =>
          fl.rooms.filter((r) => coded.has(`room:${r.id}`)).map((r) => ({ id: `room:${r.id}`, x_norm: r.x_norm, y_norm: r.y_norm }))
        );
        if (roomSeeds.length) (await extractFloorRegions(drawing, roomSeeds, "room")).forEach((v, k) => acc.set(k, v));
      }
      if (!cancelled) setPolys(acc);
    })();
    return () => {
      cancelled = true;
    };
  }, [floor, showRooms, coded]);

  // Only pins that actually have a barcode generated are shown.
  const entries: PinEntry[] = useMemo(() => {
    if (!floor) return [];
    const out: PinEntry[] = [];
    for (const fl of floor.flats) {
      if (coded.has(`flat:${fl.id}`)) {
        out.push({
          key: `flat:${fl.id}`,
          kind: "flat",
          x_norm: fl.x_norm,
          y_norm: fl.y_norm,
          label: fl.label,
          flatLabel: fl.label,
          unit_type: fl.unit_type,
          area: fl.area,
          region: flatRegion(fl),
        });
      }
      if (showRooms) {
        for (const r of fl.rooms) {
          if (!coded.has(`room:${r.id}`)) continue;
          out.push({
            key: `room:${r.id}`,
            kind: "room",
            x_norm: r.x_norm,
            y_norm: r.y_norm,
            label: r.name,
            flatLabel: fl.label,
            unit_type: fl.unit_type,
            area: fl.area,
            roomName: r.name,
          });
        }
      }
    }
    return out;
  }, [floor, showRooms, coded]);

  const allHighlights: ViewerHighlight[] = entries.map((e) => ({
    id: e.key,
    x_norm: e.x_norm,
    y_norm: e.y_norm,
    label: e.label,
    variant: e.kind,
    selected: e.key === selectedKey,
    region: e.region,
    polygon: polys.get(e.key) ?? undefined,
  }));

  const selected = entries.find((e) => e.key === selectedKey) ?? null;
  // Once a pin is selected, isolate it: show only that pin on the drawing.
  const shownHighlights = selected ? allHighlights.filter((h) => h.id === selectedKey) : allHighlights;
  const floorsWithDrawing = pins?.floors.filter((f) => f.drawing) ?? [];

  // RFI/Snag/Handover markups as coloured pins, always shown over the plan.
  const markupHighlights: ViewerHighlight[] = markups.map((m) => ({
    id: `markup:${m.id}`,
    x_norm: m.x_norm,
    y_norm: m.y_norm,
    label: m.heading,
    variant: "pin",
    color: MARKUP_META[m.type].color,
    selected: selectedMarkup?.id === m.id,
  }));
  // A manually-placed floor pin (set in the wizard's Manual Pin mode), shown as a
  // distinct purple "floor location" marker.
  const floorPin: ViewerHighlight[] =
    floor && floor.x_norm != null && floor.y_norm != null
      ? [{ x_norm: floor.x_norm, y_norm: floor.y_norm, label: `${floor.label} · location`, variant: "pin", color: "#a855f7" }]
      : [];
  const viewerHighlights = [...shownHighlights, ...markupHighlights, ...floorPin];

  // Tight bbox the pin is limited to when a unit is selected. A ROOM is bounded
  // to its own cell within the flat (so a kitchen markup can't land in a bedroom);
  // a FLAT to its whole footprint. The exact wall polygon (when traced) overrides
  // this in the modal.
  const scopeRegion = (() => {
    if (!floor || !selected) return undefined;
    if (selected.kind === "room" && selectedKey) {
      const roomId = selectedKey.split(/:(.+)/)[1];
      const fl = floor.flats.find((f) => f.rooms.some((r) => r.id === roomId));
      if (fl) return roomCell(fl, roomId) ?? boxAround(selected.x_norm, selected.y_norm, 0.05);
    }
    return selected.region ?? boxAround(selected.x_norm, selected.y_norm, 0.11);
  })();

  // Scope new markups to the selected flat/room (so the pin is limited to that
  // area), else to the whole floor.
  const createContext = floor && pins
    ? {
        site_id: pins.site.id,
        floor_id: floor.id,
        block_label: floor.block_label,
        floor_label: floor.label,
        scope_type: (selected ? selected.kind : "floor") as "floor" | "flat" | "room",
        scope_id: selected && selectedKey ? selectedKey.split(/:(.+)/)[1] : floor.id,
        scope_label: selected ? selected.label : floor.label,
        flat_label: selected ? selected.flatLabel : null,
        scope_point: selected ? { x: selected.x_norm, y: selected.y_norm } : null,
        // Always supply a bbox for a selected unit so the pin is constrained even
        // before the modal traces the exact wall footprint.
        region: scopeRegion,
        polygon: selected && selectedKey ? polys.get(selectedKey) ?? undefined : undefined,
      }
    : null;

  async function toggleMarkupStatus(m: MarkupWithDrawing, status: "open" | "closed") {
    try {
      await api(`/api/markups/${m.id}`, { method: "PATCH", body: JSON.stringify({ status }) });
      setMarkups((prev) => prev.map((x) => (x.id === m.id ? { ...x, status } : x)));
      setSelectedMarkup((prev) => (prev && prev.id === m.id ? { ...prev, status } : prev));
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  async function deleteMarkupItem(m: MarkupWithDrawing) {
    if (!confirm("Delete this item?")) return;
    try {
      await api(`/api/markups/${m.id}`, { method: "DELETE" });
      setMarkups((prev) => prev.filter((x) => x.id !== m.id));
      setSelectedMarkup(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  return (
    <>
      <div className="topbar">
        <div className="brand">📌 Pins</div>
      </div>

      <div className="container" style={{ maxWidth: 1200 }}>
        <div className="row no-print" style={{ marginBottom: 16, alignItems: "flex-end", gap: 14 }}>
          <div className="field" style={{ marginBottom: 0, maxWidth: 300 }}>
            <label>Site / project</label>
            <select value={siteId} onChange={(e) => { setSiteId(e.target.value); setSelectedKey(null); }}>
              {sites.length === 0 && <option>No sites yet</option>}
              {sites.map((s) => (
                <option key={s.id} value={s.id}>{s.site_name}</option>
              ))}
            </select>
          </div>
          <div className="field" style={{ marginBottom: 0, maxWidth: 320 }}>
            <label>Floor</label>
            <select value={floorId} onChange={(e) => { setFloorId(e.target.value); setSelectedKey(null); }}>
              {floorsWithDrawing.length === 0 && <option>No drawings</option>}
              {floorsWithDrawing.map((f) => (
                <option key={f.id} value={f.id}>{f.block_label} · {f.label}</option>
              ))}
            </select>
          </div>
          <label className="pins-toggle">
            <input type="checkbox" checked={showRooms} onChange={(e) => setShowRooms(e.target.checked)} />
            Show rooms
          </label>
        </div>

        {err && <div className="banner" style={{ marginBottom: 16 }}>{err}</div>}
        {loading && <div className="spinner">Loading drawings…</div>}

        {!loading && pins && (
          floorsWithDrawing.length === 0 ? (
            <div className="card muted">No drawings with pins yet. Upload block drawings in the setup wizard.</div>
          ) : !floor?.drawing ? (
            <div className="card muted">This floor has no drawing.</div>
          ) : (
            <div className="pins-layout">
              <div className="pins-canvas">
                <DrawingViewer
                  drawing={floor.drawing}
                  highlights={viewerHighlights}
                  onHighlightClick={(id) => {
                    if (id.startsWith("markup:")) {
                      setSelectedMarkup(markups.find((m) => `markup:${m.id}` === id) ?? null);
                    } else {
                      setSelectedKey((prev) => (prev === id ? null : id));
                      setSelectedMarkup(null);
                    }
                  }}
                  labelMode="selected"
                />
              </div>

              <div className="pins-side">
                {selectedMarkup ? (
                  <div className="card">
                    <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                      <h3 style={{ margin: 0 }}>
                        <span style={{ color: MARKUP_META[selectedMarkup.type].color }}>{MARKUP_META[selectedMarkup.type].icon}</span>{" "}
                        {MARKUP_META[selectedMarkup.type].singular}
                      </h3>
                      <span className={`markup-status ${selectedMarkup.status}`}>{selectedMarkup.status}</span>
                    </div>
                    <p style={{ fontWeight: 600, margin: "10px 0 4px" }}>{selectedMarkup.heading}</p>
                    {(selectedMarkup.flat_label || selectedMarkup.scope_label) && (
                      <div className="small muted">
                        📍 {[selectedMarkup.flat_label, selectedMarkup.scope_type === "room" ? selectedMarkup.scope_label : null]
                          .filter(Boolean)
                          .join(" · ") || selectedMarkup.scope_label}
                      </div>
                    )}
                    {selectedMarkup.question && (
                      <p className="small" style={{ marginTop: 8 }}><strong>Q:</strong> {selectedMarkup.question}</p>
                    )}
                    {selectedMarkup.description && <p className="small" style={{ marginTop: 8 }}>{selectedMarkup.description}</p>}
                    {selectedMarkup.image_url && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={selectedMarkup.image_url} alt="" style={{ width: "100%", borderRadius: 8, marginTop: 10, border: "1px solid var(--border)" }} />
                    )}
                    <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: "wrap" }}>
                      {selectedMarkup.status === "open" ? (
                        <button className="btn success sm" onClick={() => toggleMarkupStatus(selectedMarkup, "closed")}>✓ Close</button>
                      ) : (
                        <button className="btn secondary sm" onClick={() => toggleMarkupStatus(selectedMarkup, "open")}>Reopen</button>
                      )}
                      <button className="btn ghost sm" onClick={() => deleteMarkupItem(selectedMarkup)} style={{ color: "#ef4444" }}>Delete</button>
                      <button className="btn ghost sm" onClick={() => setSelectedMarkup(null)}>← Back</button>
                    </div>
                  </div>
                ) : (
                  <div className="card">
                    <h3 style={{ marginTop: 0 }}>Pin details</h3>
                    {selected ? (
                      <>
                        <ul className="detail-list">
                          <li><span className="k">Site</span><span className="v">{pins.site.site_name}</span></li>
                          <li><span className="k">Block</span><span className="v">{floor.block_label}</span></li>
                          <li><span className="k">Floor</span><span className="v">{floor.label}</span></li>
                          <li><span className="k">Flat</span><span className="v">{selected.flatLabel}</span></li>
                          {selected.kind === "room" && (
                            <li><span className="k">Room</span><span className="v">{selected.roomName}</span></li>
                          )}
                          {selected.unit_type && <li><span className="k">Type</span><span className="v">{selected.unit_type}</span></li>}
                          {selected.area && <li><span className="k">Area</span><span className="v">{selected.area}</span></li>}
                        </ul>
                        <button className="btn ghost sm" style={{ marginTop: 12 }} onClick={() => setSelectedKey(null)}>
                          ← Show all pins
                        </button>
                      </>
                    ) : entries.length === 0 ? (
                      <p className="muted small">
                        No barcodes generated for this floor yet. Generate some in the{" "}
                        <strong>Generate Barcodes</strong> section, then they&apos;ll appear here as pins.
                      </p>
                    ) : (
                      <p className="muted small">
                        Click a pin to see its details. Showing {entries.length} barcoded pin
                        {entries.length === 1 ? "" : "s"} on this floor.
                      </p>
                    )}
                  </div>
                )}

                {/* Create RFI / Snag / Handover, pinned on this floor (constrained
                    to the selected flat/room when one is chosen). */}
                <div className="markup-create">
                  <div className="markup-create-label">
                    {selected ? <><strong>{selected.label}</strong></> : "New item on this floor"}
                  </div>
                  <div className="markup-create-row">
                    {MARKUP_TYPES.map((t) => (
                      <button
                        key={t}
                        className="markup-create-btn"
                        style={{ color: MARKUP_META[t].color, borderColor: MARKUP_META[t].color }}
                        onClick={() => setCreateType(t)}
                      >
                        <span>{MARKUP_META[t].icon}</span> {MARKUP_META[t].singular}
                      </button>
                    ))}
                  </div>
                  {markups.length > 0 && (
                    <div className="small muted" style={{ marginTop: 8 }}>
                      {markups.length} markup{markups.length === 1 ? "" : "s"} on this floor — tap a coloured pin to view.
                    </div>
                  )}
                </div>

                <div className="actions" style={{ marginTop: 12 }}>
                  <button className="btn" onClick={() => setShowNav(true)}>
                    🧭 Find Way to Site
                  </button>
                </div>
              </div>
            </div>
          )
        )}
      </div>

      {showNav && pins && (
        <NavigationBoard
          site={{ lat: pins.site.lat, lng: pins.site.lng, address: pins.site.address, name: pins.site.site_name }}
          onClose={() => setShowNav(false)}
        />
      )}

      {createType && floor?.drawing && createContext && (
        <MarkupModal
          type={createType}
          drawing={floor.drawing}
          context={createContext}
          onClose={() => setCreateType(null)}
          onCreated={(m) => {
            setCreateType(null);
            setMarkups((prev) => [{ ...m, site_name: pins?.site.site_name ?? null, drawing: floor.drawing! }, ...prev]);
          }}
        />
      )}
    </>
  );
}

function floorContaining(pins: SitePins, sel: string): string | "" {
  const [kind, id] = sel.split(/:(.+)/) as ["flat" | "room", string];
  for (const f of pins.floors) {
    for (const fl of f.flats) {
      if (kind === "flat" && fl.id === id) return f.id;
      if (kind === "room" && fl.rooms.some((r) => r.id === id)) return f.id;
    }
  }
  return "";
}
