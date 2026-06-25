"use client";

import { useMemo, useState } from "react";
import type { Barcode, BarcodeTargetType, ProjectTree } from "@/lib/types";
import Icon, { type IconName } from "@/components/Icon";

export type BarcodeWithQr = Barcode & { pngDataUrl: string };

// The full location chain a barcode points at (site → … → room), as labelled
// rows for the detail view. Only the levels above-and-including the target apply.
type Crumb = { k: string; v: string };
function resolvePath(tree: ProjectTree | null, type: BarcodeTargetType, id: string): Crumb[] {
  if (!tree) return [];
  const out: Crumb[] = [{ k: "Site", v: tree.site.site_name }];
  if (type === "site") return out;
  for (const b of tree.blocks) {
    const blockMatch = type === "block" && b.id === id;
    const inBlock = b.floors.some((f) => floorHas(f, type, id)) || blockMatch;
    if (!inBlock) continue;
    out.push({ k: "Block", v: b.label });
    if (blockMatch) return out;
    for (const f of b.floors) {
      const floorLabel = f.label || `Floor ${f.floor_no}`;
      const floorMatch = type === "floor" && f.id === id;
      if (!floorHas(f, type, id) && !floorMatch) continue;
      out.push({ k: "Floor", v: floorLabel });
      if (floorMatch) return out;
      for (const fl of f.flats) {
        const flatMatch = type === "flat" && fl.id === id;
        const roomMatch = type === "room" && fl.rooms.some((r) => r.id === id);
        if (!flatMatch && !roomMatch) continue;
        out.push({ k: "Flat", v: fl.label });
        if (flatMatch) return out;
        const room = fl.rooms.find((r) => r.id === id);
        if (room) out.push({ k: "Room", v: room.name });
        return out;
      }
    }
  }
  return out;
}
function floorHas(f: ProjectTree["blocks"][number]["floors"][number], type: BarcodeTargetType, id: string): boolean {
  if (type === "floor") return f.id === id;
  if (type === "flat") return f.flats.some((fl) => fl.id === id);
  if (type === "room") return f.flats.some((fl) => fl.rooms.some((r) => r.id === id));
  return false;
}

const TYPE_META: Record<BarcodeTargetType, { label: string; icon: IconName }> = {
  site: { label: "Site", icon: "building" },
  block: { label: "Block", icon: "building" },
  floor: { label: "Floor", icon: "floors" },
  flat: { label: "Flat", icon: "flat" },
  room: { label: "Room", icon: "room" },
};
const TYPE_ORDER: BarcodeTargetType[] = ["site", "block", "floor", "flat", "room"];

function downloadPng(b: BarcodeWithQr) {
  if (!b.pngDataUrl) return;
  const a = document.createElement("a");
  a.href = b.pngDataUrl;
  a.download = `barcode-${b.label.replace(/[^\w-]+/g, "_")}.png`;
  a.click();
}

/** Gallery of every generated barcode: searchable, filterable cards with the QR
 *  image, status, scan count and quick actions (download / copy link / open). */
export default function BarcodeGallery({ barcodes, tree }: { barcodes: BarcodeWithQr[]; tree: ProjectTree | null }) {
  const [typeFilter, setTypeFilter] = useState<"all" | BarcodeTargetType>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "revoked">("all");
  const [search, setSearch] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [selected, setSelected] = useState<BarcodeWithQr | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return barcodes
      .filter(
        (b) =>
          (typeFilter === "all" || b.target_type === typeFilter) &&
          (statusFilter === "all" || b.status === statusFilter) &&
          (!q || b.label.toLowerCase().includes(q))
      )
      .sort((a, b) => TYPE_ORDER.indexOf(a.target_type) - TYPE_ORDER.indexOf(b.target_type) || a.label.localeCompare(b.label));
  }, [barcodes, typeFilter, statusFilter, search]);

  const totalScans = barcodes.reduce((s, b) => s + (b.scan_count || 0), 0);

  async function copyLink(b: BarcodeWithQr) {
    if (!b.target_url) return;
    try {
      await navigator.clipboard.writeText(b.target_url);
      setCopied(b.id);
      setTimeout(() => setCopied((c) => (c === b.id ? null : c)), 1500);
    } catch {
      /* clipboard blocked */
    }
  }

  if (barcodes.length === 0) {
    return (
      <div className="card muted" style={{ textAlign: "center", padding: "32px 18px" }}>
        No barcodes generated yet for this site. Click <strong><Icon name="plus" size={14} /> Generate Barcodes</strong> to create some.
      </div>
    );
  }

  return (
    <>
      <div className="bc-toolbar no-print">
        <div className="bc-stats">
          <span className="bc-stat"><b>{barcodes.length}</b> barcode{barcodes.length === 1 ? "" : "s"}</span>
          <span className="bc-stat"><b>{totalScans}</b> total scan{totalScans === 1 ? "" : "s"}</span>
        </div>
        <div className="bc-filters">
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}>
            <option value="all">All types</option>
            {TYPE_ORDER.map((t) => <option key={t} value={t}>{TYPE_META[t].label}</option>)}
          </select>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}>
            <option value="all">All status</option>
            <option value="active">Active</option>
            <option value="revoked">Revoked</option>
          </select>
          <input placeholder="Search label…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <button className="btn secondary sm" onClick={() => window.print()}><Icon name="printer" size={15} /> Print</button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="card muted">No barcodes match the filters.</div>
      ) : (
        <div className="bc-gallery">
          {filtered.map((b) => (
            <div
              className={`bc-tile ${b.status === "revoked" ? "revoked" : ""}`}
              key={b.id}
              onClick={() => setSelected(b)}
              style={{ cursor: "pointer" }}
              title="Click to view large"
            >
              <div className="bc-tile-qr">
                {b.pngDataUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={b.pngDataUrl} alt={b.label} />
                ) : (
                  <div className="bc-tile-noqr">no link</div>
                )}
                <span className="bc-type-chip"><Icon name={TYPE_META[b.target_type].icon} size={13} /> {TYPE_META[b.target_type].label}</span>
              </div>
              <div className="bc-tile-body">
                <div className="bc-tile-label" title={b.label}>{b.label}</div>
                <div className="bc-tile-meta">
                  <span className={`markup-status ${b.status === "active" ? "open" : "closed"}`}>{b.status}</span>
                  <span className="muted small">{b.scan_count} scan{b.scan_count === 1 ? "" : "s"}</span>
                </div>
                <div className="bc-tile-actions no-print">
                  <button className="btn ghost sm" onClick={(e) => { e.stopPropagation(); downloadPng(b); }} disabled={!b.pngDataUrl} title="Download PNG"><Icon name="download" size={15} /></button>
                  <button className="btn ghost sm" onClick={(e) => { e.stopPropagation(); copyLink(b); }} disabled={!b.target_url} title="Copy scan link">
                    {copied === b.id ? <Icon name="check" size={15} /> : <Icon name="link" size={15} />}
                  </button>
                  {b.target_url && (
                    <a className="btn ghost sm" href={b.target_url} target="_blank" rel="noreferrer" title="Open scan page" onClick={(e) => e.stopPropagation()}><Icon name="external" size={15} /></a>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {selected && (
        <div className="modal-backdrop" onClick={() => setSelected(null)}>
          <div className="modal bc-modal" onClick={(e) => e.stopPropagation()}>
            <div className="bc-modal-head">
              <strong><Icon name={TYPE_META[selected.target_type].icon} size={16} /> {selected.label}</strong>
              <button className="btn ghost sm" onClick={() => setSelected(null)}>Close</button>
            </div>
            <div className="bc-modal-body">
              <div className="bc-modal-qr">
                {selected.pngDataUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={selected.pngDataUrl} alt={selected.label} />
                ) : (
                  <div className="bc-tile-noqr">No scan link for this barcode.</div>
                )}
              </div>
              <ul className="detail-list">
                {resolvePath(tree, selected.target_type, selected.target_id).map((c) => (
                  <li key={c.k}><span className="k">{c.k}</span><span className="v">{c.v}</span></li>
                ))}
                <li><span className="k">Barcode for</span><span className="v">{TYPE_META[selected.target_type].label}</span></li>
                <li><span className="k">Status</span><span className="v"><span className={`markup-status ${selected.status === "active" ? "open" : "closed"}`}>{selected.status}</span></span></li>
                <li><span className="k">Scans</span><span className="v">{selected.scan_count}</span></li>
                <li><span className="k">Created</span><span className="v">{new Date(selected.created_at).toLocaleString()}</span></li>
                {selected.target_url && (
                  <li><span className="k">Link</span><span className="v" style={{ maxWidth: 240, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{selected.target_url}</span></li>
                )}
              </ul>
              <div className="bc-modal-actions no-print">
                <button className="btn secondary" onClick={() => downloadPng(selected)} disabled={!selected.pngDataUrl}><Icon name="download" size={15} /> Download PNG</button>
                <button className="btn ghost" onClick={() => copyLink(selected)} disabled={!selected.target_url}>
                  {copied === selected.id ? <><Icon name="check" size={15} /> Copied</> : <><Icon name="link" size={15} /> Copy link</>}
                </button>
                {selected.target_url && (
                  <a className="btn ghost" href={selected.target_url} target="_blank" rel="noreferrer"><Icon name="external" size={15} /> Open scan page</a>
                )}
                <button className="btn ghost" onClick={() => window.print()}><Icon name="printer" size={15} /> Print</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
