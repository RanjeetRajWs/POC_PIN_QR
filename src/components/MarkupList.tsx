"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { MARKUP_META, markupColor } from "@/lib/markups";
import type { MarkupType, MarkupStatus, MarkupWithDrawing } from "@/lib/types";
import DrawingViewer from "@/components/DrawingViewer";
import Icon from "@/components/Icon";

/** A sidebar section listing all markups of one type, with filters + detail. */
export default function MarkupList({ type }: { type: MarkupType }) {
  const meta = MARKUP_META[type];
  const [items, setItems] = useState<MarkupWithDrawing[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [siteFilter, setSiteFilter] = useState("");
  const [floorFilter, setFloorFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | MarkupStatus>("all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<MarkupWithDrawing | null>(null);

  async function load() {
    setLoading(true);
    try {
      setItems(await api<MarkupWithDrawing[]>(`/api/markups?type=${type}`));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type]);

  const sites = useMemo(() => {
    const m = new Map<string, string>();
    for (const it of items) m.set(it.site_id, it.site_name ?? "Site");
    return [...m].map(([id, name]) => ({ id, name }));
  }, [items]);
  const floors = useMemo(() => {
    const s = new Set<string>();
    for (const it of items) if ((!siteFilter || it.site_id === siteFilter) && it.floor_label) s.add(it.floor_label);
    return [...s];
  }, [items, siteFilter]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter(
      (it) =>
        (!siteFilter || it.site_id === siteFilter) &&
        (!floorFilter || it.floor_label === floorFilter) &&
        (statusFilter === "all" || it.status === statusFilter) &&
        (!q || it.heading.toLowerCase().includes(q) || (it.description ?? "").toLowerCase().includes(q))
    );
  }, [items, siteFilter, floorFilter, statusFilter, search]);

  async function setStatus(m: MarkupWithDrawing, status: MarkupStatus) {
    const updated = await api<MarkupWithDrawing>(`/api/markups/${m.id}`, { method: "PATCH", body: JSON.stringify({ status }) });
    setItems((prev) => prev.map((x) => (x.id === m.id ? { ...x, status: updated.status } : x)));
    setSelected((prev) => (prev && prev.id === m.id ? { ...prev, status: updated.status } : prev));
  }
  async function remove(m: MarkupWithDrawing) {
    if (!confirm("Delete this item?")) return;
    await api(`/api/markups/${m.id}`, { method: "DELETE" });
    setItems((prev) => prev.filter((x) => x.id !== m.id));
    setSelected(null);
  }

  return (
    <>
      <div className="topbar">
        <div className="brand">
          <span style={{ color: meta.color, display: "inline-flex" }}><Icon name={meta.iconName} /></span> {meta.label}
        </div>
      </div>

      <div className="container" style={{ maxWidth: 1100 }}>
        <div className="row no-print" style={{ marginBottom: 16, alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
          <div className="field" style={{ marginBottom: 0, maxWidth: 220 }}>
            <label>Site</label>
            <select value={siteFilter} onChange={(e) => { setSiteFilter(e.target.value); setFloorFilter(""); }}>
              <option value="">All sites</option>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div className="field" style={{ marginBottom: 0, maxWidth: 220 }}>
            <label>Floor</label>
            <select value={floorFilter} onChange={(e) => setFloorFilter(e.target.value)}>
              <option value="">All floors</option>
              {floors.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
          </div>
          <div className="field" style={{ marginBottom: 0, maxWidth: 160 }}>
            <label>Status</label>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as "all" | MarkupStatus)}>
              <option value="all">All</option>
              <option value="open">Open</option>
              <option value="closed">Closed</option>
            </select>
          </div>
          <div className="field" style={{ marginBottom: 0, flex: 1, minWidth: 160 }}>
            <label>Search</label>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Heading or description…" />
          </div>
        </div>

        {err && <div className="banner" style={{ marginBottom: 16 }}>{err}</div>}
        {loading ? (
          <div className="spinner">Loading…</div>
        ) : filtered.length === 0 ? (
          <div className="card muted">
            No {meta.label.toLowerCase()} {items.length ? "match the filters" : "yet"}. Create them from the{" "}
            <strong>Pins</strong> section by opening a floor and clicking <strong>{meta.singular}</strong>.
          </div>
        ) : (
          <div className="markup-grid">
            {filtered.map((m) => (
              <button key={m.id} className="markup-card" onClick={() => setSelected(m)}>
                <span className="markup-card-bar" style={{ background: markupColor(m.type, m.status) }} />
                <div className="markup-card-body">
                  <div className="markup-card-head">
                    <strong>{m.heading}</strong>
                    <span className={`markup-status ${m.status}`}>{m.status}</span>
                  </div>
                  <div className="small muted">
                    {[m.site_name, m.block_label, m.floor_label, m.flat_label, m.scope_type === "room" ? m.scope_label : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                  {m.description && <p className="markup-card-desc">{m.description}</p>}
                </div>
                {m.image_url && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className="markup-card-thumb" src={m.image_url} alt="" />
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {selected && (
        <div className="modal-backdrop" onClick={() => setSelected(null)}>
          <div className="modal markup-modal" onClick={(e) => e.stopPropagation()}>
            <div className="markup-modal-head">
              <strong style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <span style={{ color: markupColor(selected.type, selected.status), display: "inline-flex" }}><Icon name={meta.iconName} size={18} /></span> {selected.heading}
                <span className={`markup-status ${selected.status}`} style={{ marginLeft: 10 }}>{selected.status}</span>
              </strong>
              <button className="btn ghost sm" onClick={() => setSelected(null)}>Close</button>
            </div>
            <div className="markup-modal-body">
              <div className="markup-form">
                <ul className="detail-list">
                  <li><span className="k">Site</span><span className="v">{selected.site_name}</span></li>
                  {selected.block_label && <li><span className="k">Block</span><span className="v">{selected.block_label}</span></li>}
                  {selected.floor_label && <li><span className="k">Floor</span><span className="v">{selected.floor_label}</span></li>}
                  {(selected.flat_label || selected.scope_type === "flat") && (
                    <li><span className="k">Flat</span><span className="v">{selected.flat_label || selected.scope_label}</span></li>
                  )}
                  {selected.scope_type === "room" && selected.scope_label && (
                    <li><span className="k">Room</span><span className="v">{selected.scope_label}</span></li>
                  )}
                  <li><span className="k">Created</span><span className="v">{new Date(selected.created_at).toLocaleString()}</span></li>
                </ul>
                {selected.question && (
                  <div style={{ marginTop: 12 }}>
                    <div className="small muted">Question</div>
                    <p style={{ margin: "4px 0 0" }}>{selected.question}</p>
                  </div>
                )}
                {selected.description && (
                  <div style={{ marginTop: 12 }}>
                    <div className="small muted">Description</div>
                    <p style={{ margin: "4px 0 0" }}>{selected.description}</p>
                  </div>
                )}
                {selected.image_url && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={selected.image_url} alt="" style={{ width: "100%", borderRadius: 8, marginTop: 12, border: "1px solid var(--border)" }} />
                )}

                <div className="markup-form-actions" style={{ flexWrap: "wrap" }}>
                  {selected.status === "open" ? (
                    <button className="btn success" onClick={() => setStatus(selected, "closed")}><Icon name="check" size={15} /> Mark closed</button>
                  ) : (
                    <button className="btn secondary" onClick={() => setStatus(selected, "open")}>Reopen</button>
                  )}
                  {selected.floor_id && (
                    <Link className="btn ghost" href={`/pins?site=${selected.site_id}&floor=${selected.floor_id}`}>
                      <Icon name="pin" size={15} /> View in Pins
                    </Link>
                  )}
                  <button className="btn ghost" onClick={() => remove(selected)} style={{ color: "#ef4444" }}>Delete</button>
                </div>
              </div>

              {selected.drawing && (
                <div className="markup-canvas">
                  <DrawingViewer
                    drawing={selected.drawing}
                    showLayerToggle={false}
                    highlights={[{ x_norm: selected.x_norm, y_norm: selected.y_norm, label: selected.heading, color: markupColor(selected.type, selected.status) }]}
                    focus={{
                      x0: Math.max(0, selected.x_norm - 0.14),
                      y0: Math.max(0, selected.y_norm - 0.14),
                      x1: Math.min(1, selected.x_norm + 0.14),
                      y1: Math.min(1, selected.y_norm + 0.14),
                    }}
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
