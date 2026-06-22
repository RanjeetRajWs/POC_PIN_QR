"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { api } from "@/lib/api";
import type { ProjectTree, Barcode, BarcodeTargetType } from "@/lib/types";

interface BarcodeWithPng extends Barcode {
  pngDataUrl: string;
}

type View = "blocks" | "floors" | "flats" | "rooms" | "barcodes";
type EntityType = "block" | "floor" | "flat" | "room";

interface EditField {
  key: string;
  label: string;
  type?: "text" | "number";
  value: string;
}
interface EditState {
  type: EntityType;
  id: string;
  title: string;
  fields: EditField[];
}

const SECTION_ORDER: BarcodeTargetType[] = ["site", "block", "floor", "flat", "room"];
const SECTION_TITLE: Record<BarcodeTargetType, string> = {
  site: "Site",
  block: "Blocks",
  floor: "Floors",
  flat: "Flats",
  room: "Rooms",
};
const API_PATH: Record<EntityType, string> = {
  block: "blocks",
  floor: "floors",
  flat: "flats",
  room: "rooms",
};

export default function SiteDetail() {
  const { siteId } = useParams<{ siteId: string }>();
  const [tree, setTree] = useState<ProjectTree | null>(null);
  const [barcodes, setBarcodes] = useState<BarcodeWithPng[]>([]);
  const [err, setErr] = useState("");
  const [view, setView] = useState<View>("blocks");
  const [edit, setEdit] = useState<EditState | null>(null);

  const load = useCallback(async () => {
    const [t, b] = await Promise.all([
      api<ProjectTree>(`/api/projects/${siteId}/tree`),
      api<{ barcodes: BarcodeWithPng[] }>(`/api/barcodes?siteId=${siteId}`),
    ]);
    setTree(t);
    setBarcodes(b.barcodes);
  }, [siteId]);

  useEffect(() => {
    load().catch((e) => setErr((e as Error).message));
  }, [load]);

  async function del(type: EntityType, id: string, name: string) {
    const childWarning =
      type === "block" ? " and all its floors, flats and rooms" : type === "floor" ? " and its flats and rooms" : type === "flat" ? " and its rooms" : "";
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
        block: b.label,
        floor: f.label || `Floor ${f.floor_no}`,
        floor_no: f.floor_no,
        flats: f.flats.length,
        id: f.id,
      }))
    );
    const flats = tree.blocks.flatMap((b) =>
      b.floors.flatMap((f) =>
        f.flats.map((fl) => ({
          block: b.label,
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
          fl.rooms.map((r) => ({ block: b.label, floor: f.label || `Floor ${f.floor_no}`, flat: fl.label, id: r.id, name: r.name, area: r.area }))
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
            <Link href="/" style={{ color: "var(--muted)" }}>← Sites</Link>
          </div>
        </div>
        <div className="container">
          <div className="banner">{err}</div>
        </div>
      </>
    );
  }
  if (!tree) return <div className="spinner">Loading site…</div>;

  const totals = {
    blocks: tree.blocks.length,
    floors: flat.floors.length,
    flats: flat.flats.length,
    rooms: flat.rooms.length,
    barcodes: barcodes.length,
  };
  const metrics: { view: View; label: string; n: number; accent?: boolean }[] = [
    { view: "blocks", label: "block(s)", n: totals.blocks },
    { view: "floors", label: "floors", n: totals.floors },
    { view: "flats", label: "flats", n: totals.flats, accent: true },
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
          <Link href="/" style={{ color: "var(--muted)" }}>← Sites</Link>
          <span style={{ margin: "0 8px" }}>/</span>
          {tree.site.site_name}
        </div>
        <Link href="/setup" className="btn ghost sm">
          + New setup
        </Link>
      </div>

      <div className="container" style={{ maxWidth: 1100 }}>
        <div className="card" style={{ marginBottom: 18 }}>
          <h2 style={{ margin: "0 0 12px" }}>{tree.site.site_name}</h2>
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

        {/* ---- Blocks (full tree) ---- */}
        {view === "blocks" &&
          (tree.blocks.length === 0 ? (
            <div className="card muted">No blocks yet. Run the setup wizard to add buildings.</div>
          ) : (
            tree.blocks.map((b) => (
              <div className="review-block" key={b.id}>
                <div className="review-block-head">
                  <span>
                    🏢 {b.label} <span className="muted small">({b.floors.length} floors)</span>
                  </span>
                  <span className="row-actions">
                    <button
                      className="btn ghost sm"
                      onClick={() =>
                        setEdit({ type: "block", id: b.id, title: "Edit block", fields: [{ key: "label", label: "Block name", value: b.label }] })
                      }
                    >
                      ✏️ Edit
                    </button>
                    <button className="btn danger sm" onClick={() => del("block", b.id, b.label)}>
                      Delete
                    </button>
                  </span>
                </div>
                {b.floors.map((f) => (
                  <div className="review-floor" key={f.id}>
                    <div className="review-floor-head">
                      <strong>{f.label || `Floor ${f.floor_no}`}</strong>
                      <span className="row-actions">
                        <span className="muted small">{f.flats.length ? `${f.flats.length} flats` : "no flats"}</span>
                        <button
                          className="btn ghost sm"
                          onClick={() =>
                            setEdit({
                              type: "floor",
                              id: f.id,
                              title: "Edit floor",
                              fields: [
                                { key: "label", label: "Floor label", value: f.label || "" },
                                { key: "floor_no", label: "Floor number", type: "number", value: String(f.floor_no) },
                              ],
                            })
                          }
                        >
                          ✏️
                        </button>
                        <button className="btn danger sm" onClick={() => del("floor", f.id, f.label || `Floor ${f.floor_no}`)}>
                          🗑
                        </button>
                      </span>
                    </div>
                    {f.flats.length > 0 && (
                      <div className="review-flats">
                        {f.flats.map((fl) => (
                          <div className="review-flat" key={fl.id} title={fl.rooms.map((r) => r.name).join(", ")}>
                            <span className="review-flat-id">{fl.label}</span>
                            {fl.unit_type && <span className="badge">{fl.unit_type}</span>}
                            <span className="muted small">{fl.rooms.length} rooms</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ))
          ))}

        {/* ---- Floors table ---- */}
        {view === "floors" && (
          <DataTable
            headers={["Block", "Floor", "Flats"]}
            empty="No floors."
            rows={flat.floors.map((f) => ({
              cells: [f.block, f.floor, String(f.flats)],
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
            headers={["Flat", "Block", "Floor", "Type", "Rooms"]}
            empty="No flats."
            rows={flat.flats.map((f) => ({
              cells: [f.label, f.block, f.floor, f.unit_type || "—", String(f.rooms)],
              onEdit: () =>
                setEdit({
                  type: "flat",
                  id: f.id,
                  title: "Edit flat",
                  fields: [
                    { key: "label", label: "Flat ID", value: f.label },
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
            headers={["Room", "Flat", "Floor", "Block", "Area"]}
            empty="No rooms."
            rows={flat.rooms.map((r) => ({
              cells: [r.name, r.flat, r.floor, r.block, r.area || "—"],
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
              No barcodes generated yet. <Link href="/setup">Run setup</Link> and pick sections to generate.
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
                          ⬇ PNG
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
    </>
  );
}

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
                  <button className="btn ghost sm" onClick={r.onEdit}>
                    ✏️
                  </button>
                  <button className="btn danger sm" onClick={r.onDelete}>
                    🗑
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
              type={f.type === "number" ? "number" : "text"}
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
