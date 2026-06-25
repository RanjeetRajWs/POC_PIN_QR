"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { api } from "@/lib/api";
import type { Site, SitePins, Barcode, MarkupType, MarkupWithDrawing } from "@/lib/types";
import DrawingViewer, { type ViewerHighlight } from "@/components/DrawingViewer";
import type { Pt } from "@/lib/floorRegions";
import { boxAround, flatCell, roomCellFloor, type Box } from "@/lib/regions";
import { MARKUP_META, MARKUP_TYPES, markupColor } from "@/lib/markups";
import MarkupModal from "@/components/MarkupModal";
import Icon from "@/components/Icon";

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

  // Each barcoded flat's footprint = its own A-AREA cell (seed = the flat's label
  // point); a manual boundary, if drawn, wins. The bbox shows until these resolve.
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
      const flatSeeds: { id: string; x_norm: number; y_norm: number }[] = [];
      for (const fl of floor.flats.filter((f) => coded.has(`flat:${f.id}`))) {
        if (fl.boundary) acc.set(`flat:${fl.id}`, fl.boundary);
        else flatSeeds.push({ id: `flat:${fl.id}`, x_norm: fl.x_norm, y_norm: fl.y_norm });
      }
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
          // Clip the flat's footprint to its Voronoi cell among the floor's flats
          // so the highlight/constraint never overlaps a neighbouring flat.
          region: flatCell(fl, floor.flats),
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
    // The accurate A-AREA polygon is the real outline; until it loads show a small
    // box at the unit's centre (never the wide bbox that spilled into the lobby).
    region: polys.get(e.key) ? undefined : boxAround(e.x_norm, e.y_norm, e.kind === "room" ? 0.03 : 0.045),
    polygon: polys.get(e.key) ?? undefined,
  }));

  const selected = entries.find((e) => e.key === selectedKey) ?? null;
  // Once a pin is selected, isolate it: show only that pin on the drawing.
  const shownHighlights = selected ? allHighlights.filter((h) => h.id === selectedKey) : allHighlights;
  const floorsWithDrawing = pins?.floors.filter((f) => f.drawing) ?? [];

  // Click a flat (here or from the Flat Folder) → zoom the drawing into it; click
  // a markup pin → zoom to that markup.
  const focusRegion = selected
    ? selected.region ?? boxAround(selected.x_norm, selected.y_norm, 0.13)
    : selectedMarkup
    ? boxAround(selectedMarkup.x_norm, selectedMarkup.y_norm, 0.13)
    : null;

  // RFI/Snag/Handover markups as coloured pins, always shown over the plan.
  const markupHighlights: ViewerHighlight[] = markups.map((m) => ({
    id: `markup:${m.id}`,
    x_norm: m.x_norm,
    y_norm: m.y_norm,
    label: m.heading,
    variant: "pin",
    color: markupColor(m.type, m.status),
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
  // to its Voronoi cell among ALL rooms on the floor (so it can't land in a
  // neighbouring room — or the next flat); a FLAT to its cell among the floor's
  // flats. The exact wall polygon (when traced) overrides this in the modal.
  const scopeRegion: Box | undefined = (() => {
    if (!floor || !selected) return undefined;
    if (selected.kind === "room" && selectedKey) {
      const roomId = selectedKey.split(/:(.+)/)[1];
      const fl = floor.flats.find((f) => f.rooms.some((r) => r.id === roomId));
      const room = fl?.rooms.find((r) => r.id === roomId);
      if (fl && room) {
        const base = flatCell(fl, floor.flats);
        return roomCellFloor(room, floor.flats.flatMap((f) => f.rooms), base);
      }
      return boxAround(selected.x_norm, selected.y_norm, 0.05);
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
        <div className="brand"><Icon name="pin" /> Pins</div>
      </div>

      <div className="container" style={{ maxWidth: 1200 }}>
        <div className="row no-print" style={{ marginBottom: 16, alignItems: "flex-end", gap: 14 }}>
          <div className="field" style={{ marginBottom: 0, maxWidth: 300 }}>
            <label>Building</label>
            <select value={siteId} onChange={(e) => { setSiteId(e.target.value); setSelectedKey(null); }}>
              {sites.length === 0 && <option>No buildings yet</option>}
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
                <option key={f.id} value={f.id}>{f.label}</option>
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
            <div className="card muted">No drawings with pins yet. Upload the building&apos;s drawings in the setup wizard.</div>
          ) : !floor?.drawing ? (
            <div className="card muted">This floor has no drawing.</div>
          ) : (
            <div className="pins-layout">
              <div className="pins-canvas">
                <DrawingViewer
                  drawing={floor.drawing}
                  highlights={viewerHighlights}
                  focus={focusRegion}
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
                      <h3 style={{ margin: 0, display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <span style={{ color: markupColor(selectedMarkup.type, selectedMarkup.status), display: "inline-flex" }}><Icon name={MARKUP_META[selectedMarkup.type].iconName} size={18} /></span>
                        {MARKUP_META[selectedMarkup.type].singular}
                      </h3>
                      <span className={`markup-status ${selectedMarkup.status}`}>{selectedMarkup.status}</span>
                    </div>
                    <p style={{ fontWeight: 600, margin: "10px 0 4px" }}>{selectedMarkup.heading}</p>
                    {(selectedMarkup.flat_label || selectedMarkup.scope_label) && (
                      <div className="small muted" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                        <Icon name="pin" size={13} /> {[selectedMarkup.flat_label, selectedMarkup.scope_type === "room" ? selectedMarkup.scope_label : null]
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
                        <button className="btn success sm" onClick={() => toggleMarkupStatus(selectedMarkup, "closed")}><Icon name="check" size={14} /> Close</button>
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
                          <li><span className="k">Building</span><span className="v">{pins.site.site_name}</span></li>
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
                        <Icon name={MARKUP_META[t].iconName} size={16} /> {MARKUP_META[t].singular}
                      </button>
                    ))}
                  </div>
                  {markups.length > 0 && (
                    <div className="small muted" style={{ marginTop: 8 }}>
                      {markups.length} markup{markups.length === 1 ? "" : "s"} on this floor — tap a coloured pin to view.
                    </div>
                  )}
                </div>

                {/* Legend: which pin colour means open vs closed, per type. */}
                <div className="markup-legend">
                  <div className="markup-legend-title">Pin colours</div>
                  {MARKUP_TYPES.map((t) => (
                    <div className="markup-legend-row" key={t}>
                      <span className="markup-legend-type">{MARKUP_META[t].singular}</span>
                      <span className="markup-legend-swatch"><i style={{ background: markupColor(t, "open") }} /> Open</span>
                      <span className="markup-legend-swatch"><i style={{ background: markupColor(t, "closed") }} /> Closed</span>
                    </div>
                  ))}
                </div>

                <div className="actions" style={{ marginTop: 12 }}>
                  <button className="btn" onClick={() => setShowNav(true)}>
                    <Icon name="compass" /> Find Way to Site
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
          flats={floor.flats}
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
