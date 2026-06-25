"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import type { Site, ProjectTree, Barcode, BarcodeTargetType } from "@/lib/types";
import { flattenTree, patchTreePos, PIN_COLOR, type TreeNode } from "@/components/wizard/StepSelect";
import PinPlacementModal from "@/components/PinPlacementModal";
import PinPreviewModal, { buildPreview } from "@/components/PinPreviewModal";
import type { ViewerDrawing, ViewerHighlight } from "@/components/DrawingViewer";
import BarcodeGallery, { type BarcodeWithQr } from "@/components/BarcodeGallery";
import Icon, { type IconName } from "@/components/Icon";

const TYPE_LABEL: Record<BarcodeTargetType, string> = {
  site: "site",
  block: "block",
  floor: "floor",
  flat: "flat",
  room: "room",
};
const TYPE_ICON: Record<BarcodeTargetType, IconName> = {
  site: "building",
  block: "building",
  floor: "floors",
  flat: "flat",
  room: "room",
};

export default function GeneratePage() {
  const [sites, setSites] = useState<Site[]>([]);
  const [siteId, setSiteId] = useState("");
  const [tree, setTree] = useState<ProjectTree | null>(null);
  const [barcodes, setBarcodes] = useState<BarcodeWithQr[]>([]);
  const existing = useMemo(() => new Set(barcodes.map((b) => `${b.target_type}:${b.target_id}`)), [barcodes]);
  const [view, setView] = useState<"list" | "generate">("list");
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [pinMode, setPinMode] = useState<"auto" | "manual">("auto");
  const [placing, setPlacing] = useState<TreeNode | null>(null);
  const [preview, setPreview] = useState<{ drawing: ViewerDrawing; highlights: ViewerHighlight[]; title: string } | null>(null);

  function openPreview(n: TreeNode) {
    if (!n.drawing || !tree) return;
    const p = buildPreview(tree, n.type, n.id);
    if (p) setPreview({ drawing: n.drawing, highlights: p.highlights, title: p.title });
  }

  async function savePin(node: TreeNode, x: number, y: number) {
    if (!tree) return;
    const path =
      node.type === "flat" ? `/api/flats/${node.id}` : node.type === "room" ? `/api/rooms/${node.id}` : `/api/floors/${node.id}`;
    await api(path, { method: "PATCH", body: JSON.stringify({ x_norm: x, y_norm: y }) });
    setTree(patchTreePos(tree, node.type, node.id, x, y));
    setPlacing(null);
  }

  useEffect(() => {
    api<Site[]>("/api/sites")
      .then((s) => {
        setSites(s);
        if (s[0]) setSiteId(s[0].id);
      })
      .catch((e) => setErr((e as Error).message));
  }, []);

  const load = useCallback(async (id: string) => {
    setMsg("");
    setErr("");
    const [t, b] = await Promise.all([
      api<ProjectTree>(`/api/projects/${id}/tree`),
      api<{ barcodes: BarcodeWithQr[] }>(`/api/barcodes?siteId=${id}`),
    ]);
    setTree(t);
    setBarcodes(b.barcodes);
    setSelection(new Set());
    setCollapsed(new Set(flattenTree(t).filter((n) => n.type === "floor").map((n) => n.key)));
  }, []);

  useEffect(() => {
    if (siteId) load(siteId).catch((e) => setErr((e as Error).message));
  }, [siteId, load]);

  const nodes = useMemo(() => (tree ? flattenTree(tree) : []), [tree]);

  // Keys in a node's subtree that don't yet have a barcode (what we can generate).
  const selectableOf = useCallback(
    (n: TreeNode) => [n.key, ...n.descendantKeys].filter((k) => !existing.has(k)),
    [existing]
  );
  const fullyCovered = useCallback((n: TreeNode) => selectableOf(n).length === 0, [selectableOf]);

  function toggle(n: TreeNode) {
    const sel = selectableOf(n);
    if (sel.length === 0) return; // nothing left to generate
    const next = new Set(selection);
    const allOn = sel.every((k) => next.has(k));
    for (const k of sel) (allOn ? next.delete(k) : next.add(k));
    setSelection(next);
  }
  function stateOf(n: TreeNode): "none" | "some" | "all" {
    const sel = selectableOf(n);
    const on = sel.filter((k) => selection.has(k)).length;
    if (on === 0) return "none";
    return on === sel.length ? "all" : "some";
  }
  function toggleCollapse(key: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  }
  function isVisible(n: TreeNode): boolean {
    const idx = nodes.indexOf(n);
    let depth = n.depth;
    for (let i = idx - 1; i >= 0 && depth > 0; i--) {
      const cand = nodes[i];
      if (cand.depth < depth) {
        if (collapsed.has(cand.key)) return false;
        depth = cand.depth;
      }
    }
    return true;
  }

  const allSelectableKeys = useMemo(() => nodes.map((n) => n.key).filter((k) => !existing.has(k)), [nodes, existing]);
  const codedCount = nodes.filter((n) => existing.has(n.key)).length;

  // Manual Pin: every selected pinnable section must have a pin before generating.
  const needsPin =
    pinMode === "manual"
      ? nodes.filter((n) => n.pinnable && selection.has(n.key) && (n.x_norm == null || n.y_norm == null))
      : [];
  const blocked = needsPin.length > 0;

  async function generate() {
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const payload = [...selection].map((k) => {
        const [type, id] = k.split(/:(.+)/) as [BarcodeTargetType, string];
        return { type, id };
      });
      const res = await api<{ barcodes: Barcode[] }>("/api/barcodes", {
        method: "POST",
        body: JSON.stringify({ nodes: payload }),
      });
      setMsg(`Generated ${res.barcodes.length} barcode${res.barcodes.length === 1 ? "" : "s"}.`);
      await load(siteId); // refresh → newly coded nodes become disabled
      setView("list"); // show the freshly generated barcodes
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="topbar">
        <div className="brand"><Icon name="qr" /> Barcodes</div>
        {view === "list" ? (
          <button className="btn sm" onClick={() => setView("generate")}><Icon name="plus" size={15} /> Generate Barcodes</button>
        ) : (
          <button className="btn ghost sm" onClick={() => setView("list")}>← Barcodes</button>
        )}
      </div>

      <div className="container" style={{ maxWidth: view === "list" ? 1100 : 900 }}>
        <div className="row no-print" style={{ alignItems: "flex-end", marginBottom: 14 }}>
          <div className="field" style={{ marginBottom: 0, maxWidth: 340 }}>
            <label>Building</label>
            <select value={siteId} onChange={(e) => setSiteId(e.target.value)}>
              {sites.length === 0 && <option>No buildings yet</option>}
              {sites.map((s) => (
                <option key={s.id} value={s.id}>{s.site_name}</option>
              ))}
            </select>
          </div>
        </div>

        {err && <div className="banner" style={{ marginBottom: 12 }}>{err}</div>}
        {msg && <div className="banner info" style={{ marginBottom: 12 }}>{msg}</div>}

        {view === "list" && <BarcodeGallery barcodes={barcodes} tree={tree} />}

        {view === "generate" && tree && (
          <>
            <p className="muted small" style={{ margin: "0 0 8px" }}>
              {codedCount} section{codedCount === 1 ? "" : "s"} already have a barcode (disabled). Tick the rest
              and generate.{" "}
              {pinMode === "manual"
                ? "Manual Pin is on — click Pin on each selected floor / flat / room to place its pin first."
                : "Auto Pin uses positions detected from the drawing — click Preview on a row to check them, or switch to Manual Pin."}
            </p>
            <div className="select-toolbar" style={{ marginBottom: 10 }}>
              <div className="pinmode-toggle" role="group" aria-label="Pin mode">
                <button
                  className={`pinmode-btn ${pinMode === "manual" ? "active" : ""}`}
                  onClick={() => setPinMode("manual")}
                  title="Place each section's pin manually on the plan"
                >
                  <Icon name="pin" size={15} /> Manual Pin
                </button>
                <button
                  className={`pinmode-btn ${pinMode === "auto" ? "active" : ""}`}
                  onClick={() => setPinMode("auto")}
                  title="Use the positions auto-detected from the drawing"
                >
                  <Icon name="target" size={15} /> Auto Pin
                </button>
              </div>
              <div className="select-toolbar-spacer" />
              <button className="btn secondary sm" disabled={allSelectableKeys.length === 0} onClick={() => setSelection(new Set(allSelectableKeys))}>
                <Icon name="check" size={15} /> Select all remaining
              </button>
              <button className="btn ghost sm" disabled={selection.size === 0} onClick={() => setSelection(new Set())}>
                Clear
              </button>
            </div>

            <div className="tree">
              {nodes.filter(isVisible).map((n) => {
                const coded = existing.has(n.key);
                const covered = fullyCovered(n);
                const st = stateOf(n);
                const hasChildren = n.descendantKeys.length > 0;
                const tip = covered
                  ? hasChildren
                    ? `All parts of this ${TYPE_LABEL[n.type]} already have a barcode`
                    : `This ${TYPE_LABEL[n.type]} already has a barcode`
                  : undefined;
                return (
                  <div
                    key={n.key}
                    className={`tree-row depth-${n.depth} ${st !== "none" ? "selected" : ""} ${covered ? "disabled" : ""}`}
                    title={tip}
                    onClick={() => !covered && toggle(n)}
                  >
                    <span className="tree-indent" style={{ width: n.depth * 18 }} />
                    {n.collapsible ? (
                      <button
                        className="tree-caret"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleCollapse(n.key);
                        }}
                        aria-label="Expand/collapse"
                      >
                        {collapsed.has(n.key) ? <Icon name="chevronRight" size={14} /> : <Icon name="chevronDown" size={14} />}
                      </button>
                    ) : (
                      <span className="tree-caret placeholder" />
                    )}
                    <TriCheckbox state={st} disabled={covered} onChange={() => !covered && toggle(n)} />
                    <span className="tree-icon"><Icon name={TYPE_ICON[n.type]} size={16} /></span>
                    <span className="tree-label">{n.label}</span>
                    {pinMode === "manual" && n.pinnable && selection.has(n.key) && (
                      <button
                        className={`tree-pin-btn ${n.x_norm != null && n.y_norm != null ? "pinned" : "needs"}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setPlacing(n);
                        }}
                        title="Place this section's pin on the plan"
                      >
                        <Icon name="pin" size={14} /> {n.x_norm != null && n.y_norm != null ? "Pinned" : "Pin"}
                      </button>
                    )}
                    {pinMode === "auto" && n.pinnable && selection.has(n.key) && (
                      <button
                        className="tree-pin-btn preview"
                        onClick={(e) => {
                          e.stopPropagation();
                          openPreview(n);
                        }}
                        title="See where the auto pin landed on the plan"
                      >
                        <Icon name="eye" size={14} /> Preview
                      </button>
                    )}
                    {coded && <span className="badge pins"><Icon name="check" size={12} /> coded</span>}
                    <span className="tree-type badge">{n.type}</span>
                  </div>
                );
              })}
            </div>

            {blocked && (
              <div className="banner" style={{ margin: "12px 0 0", borderColor: "rgba(234,179,8,0.5)", color: "#f1b75a" }}>
                <Icon name="pin" size={15} /> Manual Pin: {needsPin.length} selected section{needsPin.length === 1 ? "" : "s"} still need a pin —{" "}
                {needsPin.slice(0, 4).map((n) => n.label).join(", ")}
                {needsPin.length > 4 ? `, +${needsPin.length - 4} more` : ""}. Click Pin on each to place it, then generate.
              </div>
            )}

            <div className="wizard-actions">
              <span className="muted small">{selection.size} selected</span>
              <button
                className="btn"
                disabled={busy || selection.size === 0 || blocked}
                onClick={generate}
                title={blocked ? "Pin every selected section before generating barcodes" : undefined}
              >
                {busy ? "Generating…" : `Generate ${selection.size} barcode${selection.size === 1 ? "" : "s"}`}
              </button>
            </div>
          </>
        )}
      </div>

      {placing && placing.drawing && (
        <PinPlacementModal
          drawing={placing.drawing}
          title={`Pin ${placing.label}`}
          color={PIN_COLOR[placing.type] ?? "#4f8cff"}
          initialPoint={placing.x_norm != null && placing.y_norm != null ? { x: placing.x_norm, y: placing.y_norm } : null}
          onClose={() => setPlacing(null)}
          onSave={(x, y) => savePin(placing, x, y)}
        />
      )}

      {preview && (
        <PinPreviewModal
          drawing={preview.drawing}
          highlights={preview.highlights}
          title={preview.title}
          onClose={() => setPreview(null)}
        />
      )}
    </>
  );
}

function TriCheckbox({ state, disabled, onChange }: { state: "none" | "some" | "all"; disabled?: boolean; onChange: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === "some";
  }, [state]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={state === "all"}
      disabled={disabled}
      onChange={onChange}
      onClick={(e) => e.stopPropagation()}
    />
  );
}
