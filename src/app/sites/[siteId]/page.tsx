"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { api } from "@/lib/api";
import type { ProjectTree, Barcode, BarcodeTargetType, Drawing } from "@/lib/types";
import { DOC_GROUPS, DOC_GROUP_ORDER, groupForCategory, type DocGroup } from "@/lib/documents";
import Icon from "@/components/Icon";

interface BarcodeWithPng extends Barcode {
  pngDataUrl: string;
}

type View = "documents" | "floors" | "flats" | "rooms" | "barcodes";
type EntityType = "floor" | "flat" | "room";

interface EditField {
  key: string;
  label: string;
  type?: "text" | "number" | "date";
  value: string;
}
interface EditState {
  type: EntityType;
  id: string;
  title: string;
  fields: EditField[];
}

const SECTION_ORDER: BarcodeTargetType[] = ["site", "floor", "flat"];
const SECTION_TITLE: Record<BarcodeTargetType, string> = {
  site: "Building",
  block: "Blocks",
  floor: "Floors",
  flat: "Flats",
  room: "Rooms",
};
const API_PATH: Record<EntityType, string> = {
  floor: "floors",
  flat: "flats",
  room: "rooms",
};

export default function SiteDetail() {
  const { siteId } = useParams<{ siteId: string }>();
  const [tree, setTree] = useState<ProjectTree | null>(null);
  const [barcodes, setBarcodes] = useState<BarcodeWithPng[]>([]);
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [err, setErr] = useState("");
  const [view, setView] = useState<View>("documents");
  const [edit, setEdit] = useState<EditState | null>(null);
  const [editBuilding, setEditBuilding] = useState(false);

  const load = useCallback(async () => {
    const [t, b, d] = await Promise.all([
      api<ProjectTree>(`/api/projects/${siteId}/tree`),
      api<{ barcodes: BarcodeWithPng[] }>(`/api/barcodes?siteId=${siteId}`),
      api<Drawing[]>(`/api/drawings?siteId=${siteId}`),
    ]);
    setTree(t);
    setBarcodes(b.barcodes);
    setDrawings(d);
  }, [siteId]);

  useEffect(() => {
    load().catch((e) => setErr((e as Error).message));
  }, [load]);

  async function del(type: EntityType, id: string, name: string) {
    const childWarning =
      type === "floor" ? " and its flats and rooms" : type === "flat" ? " and its rooms" : "";
    if (!confirm(`Delete "${name}"${childWarning}? Their barcodes are removed too.`)) return;
    try {
      await api(`/api/${API_PATH[type]}/${id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      alert((e as Error).message);
    }
  }

  // Flattened views (with parent context) for the drill-down tables.
  const flat = useMemo(() => {
    if (!tree) return { floors: [], flats: [], rooms: [] };
    const floors = tree.blocks.flatMap((b) =>
      b.floors.map((f) => ({
        floor: f.label || `Floor ${f.floor_no}`,
        floor_no: f.floor_no,
        flats: f.flats.length,
        id: f.id,
      }))
    );
    const flats = tree.blocks.flatMap((b) =>
      b.floors.flatMap((f) =>
        f.flats.map((fl) => ({
          floor: f.label || `Floor ${f.floor_no}`,
          id: fl.id,
          label: fl.label,
          flat_no: fl.flat_no,
          unit_type: fl.unit_type,
          area: fl.area,
          rooms: fl.rooms.length,
        }))
      )
    );
    const rooms = tree.blocks.flatMap((b) =>
      b.floors.flatMap((f) =>
        f.flats.flatMap((fl) =>
          fl.rooms.map((r) => ({ floor: f.label || `Floor ${f.floor_no}`, flat: fl.label, id: r.id, name: r.name, area: r.area }))
        )
      )
    );
    return { floors, flats, rooms };
  }, [tree]);

  if (err) {
    return (
      <>
        <div className="topbar">
          <div className="brand">
            <Link href="/" style={{ color: "var(--muted)" }}>← Buildings</Link>
          </div>
        </div>
        <div className="container">
          <div className="banner">{err}</div>
        </div>
      </>
    );
  }
  if (!tree) return <div className="spinner">Loading building…</div>;

  const totals = {
    documents: drawings.length,
    floors: flat.floors.length,
    flats: flat.flats.length,
    rooms: flat.rooms.length,
    barcodes: barcodes.length,
  };
  const metrics: { view: View; label: string; n: number; accent?: boolean }[] = [
    { view: "documents", label: "documents", n: totals.documents, accent: true },
    { view: "floors", label: "floors", n: totals.floors },
    { view: "flats", label: "flats", n: totals.flats },
    { view: "rooms", label: "rooms", n: totals.rooms },
    { view: "barcodes", label: "barcodes", n: totals.barcodes },
  ];
  const grouped = SECTION_ORDER.map((type) => ({
    type,
    items: barcodes.filter((b) => b.target_type === type),
  })).filter((g) => g.items.length > 0);

  return (
    <>
      <div className="topbar">
        <div className="brand">
          <Link href="/" style={{ color: "var(--muted)" }}>← Buildings</Link>
          <span style={{ margin: "0 8px" }}>/</span>
          {tree.site.site_name}
        </div>
        <Link href="/setup" className="btn ghost sm">
          + New setup
        </Link>
      </div>

      <div className="container" style={{ maxWidth: 1100 }}>
        <div className="card" style={{ marginBottom: 18 }}>
          <div className="row no-print" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
            <h2 style={{ margin: "0 0 12px" }}>{tree.site.site_name}</h2>
            <button className="btn ghost sm" onClick={() => setEditBuilding(true)}>
              <Icon name="edit" size={15} /> Edit building
            </button>
          </div>
          <div className="row">
            <div>
              <label>Address</label>
              <div>{tree.site.address || <span className="muted">—</span>}</div>
            </div>
            <div>
              <label>Construction start date</label>
              <div>{tree.site.construction_start_date || <span className="muted">—</span>}</div>
            </div>
          </div>
          <div className="metric-row">
            {metrics.map((m) => (
              <button
                key={m.view}
                className={`metric-chip ${view === m.view ? "active" : ""} ${m.accent ? "accent" : ""}`}
                onClick={() => setView(m.view)}
              >
                <strong>{m.n}</strong> {m.label}
              </button>
            ))}
          </div>
          <p className="small muted" style={{ margin: "10px 0 0" }}>Click a metric to view its data.</p>
        </div>

        {/* ---- Documents (the building's filing system) ---- */}
        {view === "documents" && (
          <DocumentsLibrary siteId={siteId} drawings={drawings} onChanged={load} />
        )}

        {/* ---- Floors table ---- */}
        {view === "floors" && (
          <DataTable
            headers={["Floor", "Flats"]}
            empty="No floors."
            rows={flat.floors.map((f) => ({
              cells: [f.floor, String(f.flats)],
              onEdit: () =>
                setEdit({
                  type: "floor",
                  id: f.id,
                  title: "Edit floor",
                  fields: [
                    { key: "label", label: "Floor label", value: f.floor },
                    { key: "floor_no", label: "Floor number", type: "number", value: String(f.floor_no) },
                  ],
                }),
              onDelete: () => del("floor", f.id, f.floor),
            }))}
          />
        )}

        {/* ---- Flats table ---- */}
        {view === "flats" && (
          <DataTable
            headers={["Flat", "Floor", "Type", "Rooms"]}
            empty="No flats."
            rows={flat.flats.map((f) => ({
              cells: [f.label, f.floor, f.unit_type || "—", String(f.rooms)],
              onEdit: () =>
                setEdit({
                  type: "flat",
                  id: f.id,
                  title: "Edit flat",
                  fields: [
                    { key: "label", label: "Flat name", value: f.label },
                    { key: "unit_type", label: "Unit type", value: f.unit_type || "" },
                    { key: "area", label: "Area", value: f.area || "" },
                  ],
                }),
              onDelete: () => del("flat", f.id, f.label),
            }))}
          />
        )}

        {/* ---- Rooms table ---- */}
        {view === "rooms" && (
          <DataTable
            headers={["Room", "Flat", "Floor", "Area"]}
            empty="No rooms."
            rows={flat.rooms.map((r) => ({
              cells: [r.name, r.flat, r.floor, r.area || "—"],
              onEdit: () =>
                setEdit({
                  type: "room",
                  id: r.id,
                  title: "Edit room",
                  fields: [
                    { key: "name", label: "Room name", value: r.name },
                    { key: "area", label: "Area", value: r.area || "" },
                  ],
                }),
              onDelete: () => del("room", r.id, r.name),
            }))}
          />
        )}

        {/* ---- Barcodes ---- */}
        {view === "barcodes" &&
          (barcodes.length === 0 ? (
            <div className="card muted">
              No barcodes generated yet. <Link href="/setup">Run setup</Link> and pick flats to generate.
            </div>
          ) : (
            <div className="barcode-sections">
              {grouped.map((g) => (
                <div key={g.type} className="barcode-section">
                  <h4 className="barcode-section-title">
                    {SECTION_TITLE[g.type]} <span className="muted small">({g.items.length})</span>
                  </h4>
                  <div className="barcode-grid">
                    {g.items.map((b) => (
                      <div className="barcode-card" key={b.id}>
                        <img src={b.pngDataUrl} alt={b.label} />
                        <div className="barcode-label">{b.label}</div>
                        <a className="btn ghost sm no-print" href={b.pngDataUrl} download={`barcode-${b.label.replace(/[^\w-]+/g, "_")}.png`}>
                          <Icon name="download" size={14} /> PNG
                        </a>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ))}
      </div>

      {edit && (
        <EditModal
          state={edit}
          onClose={() => setEdit(null)}
          onSaved={async (values) => {
            await api(`/api/${API_PATH[edit.type]}/${edit.id}`, { method: "PATCH", body: JSON.stringify(values) });
            setEdit(null);
            await load();
          }}
        />
      )}

      {editBuilding && (
        <EditModal
          state={{
            type: "floor", // unused for the building case (saved directly below)
            id: tree.site.id,
            title: "Edit building",
            fields: [
              { key: "site_name", label: "Building name", value: tree.site.site_name },
              { key: "address", label: "Address", value: tree.site.address ?? "" },
              { key: "construction_start_date", label: "Construction start date", type: "date", value: tree.site.construction_start_date ?? "" },
            ],
          }}
          onClose={() => setEditBuilding(false)}
          onSaved={async (values) => {
            await api(`/api/sites/${siteId}`, { method: "PATCH", body: JSON.stringify(values) });
            setEditBuilding(false);
            await load();
          }}
        />
      )}
    </>
  );
}

/* --------------------------- Documents library ---------------------------- */

const todayISO = () => new Date().toISOString().slice(0, 10);

function DocumentsLibrary({ siteId, drawings, onChanged }: { siteId: string; drawings: Drawing[]; onChanged: () => Promise<void> }) {
  const [adding, setAdding] = useState(false);

  async function patch(id: string, body: Record<string, unknown>) {
    await api(`/api/drawings/${id}`, { method: "PATCH", body: JSON.stringify(body) });
    await onChanged();
  }
  async function remove(d: Drawing) {
    if (!confirm(`Delete document "${d.label}"?`)) return;
    await api(`/api/drawings/${d.id}`, { method: "DELETE" });
    await onChanged();
  }

  // Bucket drawings: Existing, Proposed, then Uncategorised.
  const buckets: { key: DocGroup | "none"; label: string; items: Drawing[] }[] = [
    ...DOC_GROUP_ORDER.map((g) => ({ key: g, label: DOC_GROUPS[g].label, items: drawings.filter((d) => d.doc_group === g) })),
    { key: "none" as const, label: "Uncategorised", items: drawings.filter((d) => !d.doc_group) },
  ];

  return (
    <>
      <div className="row no-print" style={{ justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
        <p className="muted small" style={{ margin: 0 }}>
          The building&apos;s filing system. Rename, categorise, set expiry dates, or mark drawings superseded.
        </p>
        <button className="btn sm" onClick={() => setAdding(true)}><Icon name="plus" size={15} /> Add document</button>
      </div>

      {drawings.length === 0 ? (
        <div className="card muted">No documents yet. Add the building&apos;s drawings here, or upload them in the setup wizard.</div>
      ) : (
        buckets
          .filter((b) => b.items.length > 0)
          .map((b) => (
            <div className="doc-group" key={b.key}>
              <div className="doc-group-head">{b.label} <span className="muted small">({b.items.length})</span></div>
              {b.items.map((d) => (
                <DocRow key={d.id} d={d} onPatch={patch} onRemove={remove} />
              ))}
            </div>
          ))
      )}

      {adding && <AddDocumentModal siteId={siteId} onClose={() => setAdding(false)} onAdded={async () => { setAdding(false); await onChanged(); }} />}
    </>
  );
}

function DocRow({ d, onPatch, onRemove }: { d: Drawing; onPatch: (id: string, body: Record<string, unknown>) => Promise<void>; onRemove: (d: Drawing) => void }) {
  const [name, setName] = useState(d.label);
  const expired = !!d.expiry_date && d.expiry_date < todayISO();

  return (
    <div className={`doc-row ${d.superseded ? "superseded" : ""}`}>
      <span className="doc-file-icon"><Icon name={d.file_type === "pdf" ? "document" : "image"} size={18} /></span>

      <input
        className="doc-name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => name.trim() && name !== d.label && onPatch(d.id, { label: name.trim() })}
        title="Rename document"
      />

      <select
        className="doc-category"
        value={d.doc_category ?? ""}
        onChange={(e) => {
          const cat = e.target.value || null;
          onPatch(d.id, { doc_category: cat, doc_group: groupForCategory(cat) });
        }}
        title="Category"
      >
        <option value="">Uncategorised</option>
        {DOC_GROUP_ORDER.map((g) => (
          <optgroup key={g} label={DOC_GROUPS[g].label}>
            {DOC_GROUPS[g].categories.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </optgroup>
        ))}
      </select>

      <label className="doc-expiry" title="Expiry date">
        <span className="doc-expiry-label">Expires</span>
        <input
          type="date"
          value={d.expiry_date ?? ""}
          onChange={(e) => onPatch(d.id, { expiry_date: e.target.value || null })}
        />
      </label>

      {expired && <span className="badge danger">Expired</span>}
      {d.superseded && <span className="badge">Superseded</span>}

      <span className="doc-actions">
        <a className="btn ghost sm" href={d.file_url} target="_blank" rel="noreferrer" title="Open file"><Icon name="external" size={15} /></a>
        <button
          className="btn ghost sm"
          onClick={() => onPatch(d.id, { superseded: d.superseded ? 0 : 1 })}
          title={d.superseded ? "Mark current" : "Mark superseded / old"}
        >
          {d.superseded ? "Restore" : "Supersede"}
        </button>
        <button className="btn danger sm" onClick={() => onRemove(d)} title="Delete"><Icon name="trash" size={15} /></button>
      </span>
    </div>
  );
}

function AddDocumentModal({ siteId, onClose, onAdded }: { siteId: string; onClose: () => void; onAdded: () => Promise<void> }) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  async function save() {
    if (!file) return;
    setSaving(true);
    setErr("");
    try {
      const fd = new FormData();
      fd.append("site_id", siteId);
      fd.append("label", (name.trim() || file.name));
      fd.append("floor_no", "0");
      fd.append("file", file);
      if (category) {
        fd.append("doc_category", category);
        fd.append("doc_group", groupForCategory(category) ?? "");
      }
      await api("/api/drawings", { method: "POST", body: fd });
      await onAdded();
    } catch (e) {
      setErr((e as Error).message);
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Add document</h3>
        <label className="block-add-file" style={{ display: "inline-flex", marginBottom: 12 }}>
          <input
            type="file"
            accept="application/pdf,image/png,image/jpeg,image/webp"
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setFile(f);
              if (f && !name) setName(f.name);
            }}
          />
          {file ? <><Icon name="document" size={15} /> {file.name}</> : <><Icon name="plus" size={15} /> Choose file</>}
        </label>
        <div className="field">
          <label>Name</label>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. RCP — Level 2" />
        </div>
        <div className="field">
          <label>Category</label>
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Uncategorised</option>
            {DOC_GROUP_ORDER.map((g) => (
              <optgroup key={g} label={DOC_GROUPS[g].label}>
                {DOC_GROUPS[g].categories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        {err && <div className="banner" style={{ marginBottom: 12 }}>{err}</div>}
        <div className="wizard-actions" style={{ marginTop: 8, paddingTop: 14 }}>
          <button className="btn ghost" onClick={onClose} disabled={saving}>Cancel</button>
          <button className="btn" onClick={save} disabled={!file || saving}>
            {saving ? "Uploading…" : "Add document"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------- Tables ----------------------------------- */

interface DataRow {
  cells: string[];
  onEdit: () => void;
  onDelete: () => void;
}

function DataTable({ headers, rows, empty }: { headers: string[]; rows: DataRow[]; empty: string }) {
  if (rows.length === 0) return <div className="card muted">{empty}</div>;
  return (
    <div className="data-table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h}>{h}</th>
            ))}
            <th style={{ textAlign: "right" }}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.cells.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
              <td>
                <span className="row-actions" style={{ justifyContent: "flex-end" }}>
                  <button className="btn ghost sm" onClick={r.onEdit} title="Edit">
                    <Icon name="edit" size={15} />
                  </button>
                  <button className="btn danger sm" onClick={r.onDelete} title="Delete">
                    <Icon name="trash" size={15} />
                  </button>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EditModal({
  state,
  onClose,
  onSaved,
}: {
  state: EditState;
  onClose: () => void;
  onSaved: (values: Record<string, string>) => Promise<void>;
}) {
  const [form, setForm] = useState<Record<string, string>>(
    Object.fromEntries(state.fields.map((f) => [f.key, f.value]))
  );
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  async function save() {
    setSaving(true);
    setErr("");
    try {
      await onSaved(form);
    } catch (e) {
      setErr((e as Error).message);
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>{state.title}</h3>
        {state.fields.map((f) => (
          <div className="field" key={f.key}>
            <label>{f.label}</label>
            <input
              type={f.type === "number" ? "number" : f.type === "date" ? "date" : "text"}
              value={form[f.key] ?? ""}
              onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
              autoFocus={f === state.fields[0]}
            />
          </div>
        ))}
        {err && <div className="banner" style={{ marginBottom: 12 }}>{err}</div>}
        <div className="wizard-actions" style={{ marginTop: 8, paddingTop: 14 }}>
          <button className="btn ghost" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button className="btn" onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
