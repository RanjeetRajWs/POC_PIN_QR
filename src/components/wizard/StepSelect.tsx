"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ProjectTree, BarcodeTargetType, DrawingRef } from "@/lib/types";
import { api } from "@/lib/api";
import PinPlacementModal from "@/components/PinPlacementModal";
import PinPreviewModal, { buildPreview } from "@/components/PinPreviewModal";
import type { ViewerDrawing, ViewerHighlight } from "@/components/DrawingViewer";

export interface TreeNode {
  key: string; // "type:id"
  type: BarcodeTargetType;
  id: string;
  label: string;
  depth: number;
  childKeys: string[];
  descendantKeys: string[];
  collapsible: boolean;
  // Manual-pin support: the floor plan this node sits on + its current pin.
  pinnable: boolean; // floor / flat / room (have a drawing-based position)
  drawing: DrawingRef | null;
  x_norm: number | null;
  y_norm: number | null;
}

export function nodeKey(type: BarcodeTargetType, id: string) {
  return `${type}:${id}`;
}

/** Flatten the project tree into an ordered node list (site → blocks → floors →
 *  flats → rooms) with precomputed descendant sets for whole-subtree toggling. */
export function flattenTree(tree: ProjectTree): TreeNode[] {
  const nodes: TreeNode[] = [];
  const site: TreeNode = {
    key: nodeKey("site", tree.site.id),
    type: "site",
    id: tree.site.id,
    label: tree.site.site_name,
    depth: 0,
    childKeys: [],
    descendantKeys: [],
    collapsible: true,
    pinnable: false,
    drawing: null,
    x_norm: null,
    y_norm: null,
  };
  nodes.push(site);

  for (const b of tree.blocks) {
    const block: TreeNode = {
      key: nodeKey("block", b.id),
      type: "block",
      id: b.id,
      label: b.label,
      depth: 1,
      childKeys: [],
      descendantKeys: [],
      collapsible: true,
      pinnable: false,
      drawing: null,
      x_norm: null,
      y_norm: null,
    };
    nodes.push(block);
    site.childKeys.push(block.key);

    for (const f of b.floors) {
      const floor: TreeNode = {
        key: nodeKey("floor", f.id),
        type: "floor",
        id: f.id,
        label: f.label || `Floor ${f.floor_no}`,
        depth: 2,
        childKeys: [],
        descendantKeys: [],
        collapsible: f.flats.length > 0,
        pinnable: !!f.drawing,
        drawing: f.drawing,
        x_norm: f.x_norm,
        y_norm: f.y_norm,
      };
      nodes.push(floor);
      block.childKeys.push(floor.key);

      for (const fl of f.flats) {
        const flat: TreeNode = {
          key: nodeKey("flat", fl.id),
          type: "flat",
          id: fl.id,
          label: fl.label,
          depth: 3,
          childKeys: [],
          descendantKeys: [],
          collapsible: fl.rooms.length > 0,
          pinnable: !!f.drawing,
          drawing: f.drawing,
          x_norm: fl.x_norm,
          y_norm: fl.y_norm,
        };
        nodes.push(flat);
        floor.childKeys.push(flat.key);

        for (const r of fl.rooms) {
          const room: TreeNode = {
            key: nodeKey("room", r.id),
            type: "room",
            id: r.id,
            label: r.name,
            depth: 4,
            childKeys: [],
            descendantKeys: [],
            collapsible: false,
            pinnable: !!f.drawing,
            drawing: f.drawing,
            x_norm: r.x_norm,
            y_norm: r.y_norm,
          };
          nodes.push(room);
          flat.childKeys.push(room.key);
        }
      }
    }
  }

  // Roll descendant sets up from the leaves.
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const collect = (n: TreeNode): string[] => {
    if (n.descendantKeys.length || n.childKeys.length === 0) return n.descendantKeys;
    const acc: string[] = [];
    for (const ck of n.childKeys) {
      acc.push(ck, ...collect(byKey.get(ck)!));
    }
    n.descendantKeys = acc;
    return acc;
  };
  // Compute bottom-up: rooms have none; process in reverse depth order.
  [...nodes].sort((a, b) => b.depth - a.depth).forEach(collect);
  return nodes;
}

function TriCheckbox({
  state,
  onChange,
}: {
  state: "none" | "some" | "all";
  onChange: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === "some";
  }, [state]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={state === "all"}
      onChange={onChange}
      onClick={(e) => e.stopPropagation()}
    />
  );
}

/** Step 4 — pick exactly which sections get a barcode. Toggling a node toggles
 *  its whole subtree (block → floors/flats/rooms), matching the reference. */
// Immutably update one node's pin position inside the project tree.
export function patchTreePos(tree: ProjectTree, type: BarcodeTargetType, id: string, x: number, y: number): ProjectTree {
  return {
    ...tree,
    blocks: tree.blocks.map((b) => ({
      ...b,
      floors: b.floors.map((f) =>
        type === "floor" && f.id === id
          ? { ...f, x_norm: x, y_norm: y }
          : {
              ...f,
              flats: f.flats.map((fl) =>
                type === "flat" && fl.id === id
                  ? { ...fl, x_norm: x, y_norm: y }
                  : {
                      ...fl,
                      rooms: fl.rooms.map((r) => (type === "room" && r.id === id ? { ...r, x_norm: x, y_norm: y } : r)),
                    }
              ),
            }
      ),
    })),
  };
}

export const PIN_COLOR: Partial<Record<BarcodeTargetType, string>> = { floor: "#a855f7", flat: "#4f8cff", room: "#2bd47d" };

export default function StepSelect({
  tree,
  setTree,
  selection,
  setSelection,
  onBack,
  onNext,
}: {
  tree: ProjectTree;
  setTree: (t: ProjectTree) => void;
  selection: Set<string>;
  setSelection: (s: Set<string>) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const nodes = useMemo(() => flattenTree(tree), [tree]);
  const [pinMode, setPinMode] = useState<"auto" | "manual">("auto");
  const [placing, setPlacing] = useState<TreeNode | null>(null);
  const [preview, setPreview] = useState<{ drawing: ViewerDrawing; highlights: ViewerHighlight[]; title: string } | null>(null);

  function openPreview(n: TreeNode) {
    if (!n.drawing) return;
    const p = buildPreview(tree, n.type, n.id);
    if (p) setPreview({ drawing: n.drawing, highlights: p.highlights, title: p.title });
  }

  // Refresh the tree from the server on mount ONLY when it looks stale (no floor
  // carries a `drawing` ref — i.e. it was fetched before that field existed), so
  // `pinnable` works and the per-row Pin button appears. A fresh tree is left
  // alone to avoid clobbering an in-progress pin.
  useEffect(() => {
    const fresh = tree.blocks.some((b) => b.floors.some((f) => f.drawing));
    if (fresh) return;
    let cancelled = false;
    api<ProjectTree>(`/api/projects/${tree.site.id}/tree`)
      .then((t) => { if (!cancelled) setTree(t); })
      .catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function savePin(node: TreeNode, x: number, y: number) {
    const path =
      node.type === "flat" ? `/api/flats/${node.id}` : node.type === "room" ? `/api/rooms/${node.id}` : `/api/floors/${node.id}`;
    await api(path, { method: "PATCH", body: JSON.stringify({ x_norm: x, y_norm: y }) });
    setTree(patchTreePos(tree, node.type, node.id, x, y));
    setPlacing(null);
  }
  const byKey = useMemo(() => new Map(nodes.map((n) => [n.key, n])), [nodes]);
  const [collapsed, setCollapsed] = useState<Set<string>>(
    // Default: collapse floors (and below) so big projects stay scannable.
    () => new Set(nodes.filter((n) => n.type === "floor").map((n) => n.key))
  );

  const allKeys = useMemo(() => nodes.map((n) => n.key), [nodes]);

  function toggleNode(n: TreeNode) {
    const next = new Set(selection);
    const subtree = [n.key, ...n.descendantKeys];
    const fullySelected = subtree.every((k) => next.has(k));
    for (const k of subtree) (fullySelected ? next.delete(k) : next.add(k));
    setSelection(next);
  }

  function nodeState(n: TreeNode): "none" | "some" | "all" {
    const subtree = [n.key, ...n.descendantKeys];
    const sel = subtree.filter((k) => selection.has(k)).length;
    if (sel === 0) return "none";
    return sel === subtree.length ? "all" : "some";
  }

  function toggleCollapse(key: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  }

  // A node is visible if none of its ancestors are collapsed.
  function isVisible(n: TreeNode): boolean {
    // Walk ancestors via depth: find the nearest preceding node at each lower depth.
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

  const selectedCount = selection.size;
  // In Manual Pin mode, every SELECTED pinnable section must have a pin position
  // before barcodes can be generated. Floors start unpinned; flats/rooms carry an
  // auto-detected position (shown as "Pinned") that counts.
  const needsPin =
    pinMode === "manual"
      ? nodes.filter((n) => n.pinnable && selection.has(n.key) && (n.x_norm == null || n.y_norm == null))
      : [];
  const blocked = needsPin.length > 0;
  const typeIcon: Record<BarcodeTargetType, string> = {
    site: "🏗️",
    block: "🏢",
    floor: "▦",
    flat: "🚪",
    room: "•",
  };

  return (
    <div className="wizard-step">
      <h3 className="wizard-step-title" style={{ margin: "0 0 10px" }}>
        4 · Select the sections to barcode
      </h3>
      <div className="select-toolbar">
        <div className="pinmode-toggle" role="group" aria-label="Pin mode">
          <button
            className={`pinmode-btn ${pinMode === "manual" ? "active" : ""}`}
            onClick={() => setPinMode("manual")}
            title="Place each section's pin manually on the plan"
          >
            📍 Manual Pin
          </button>
          <button
            className={`pinmode-btn ${pinMode === "auto" ? "active" : ""}`}
            onClick={() => setPinMode("auto")}
            title="Use the positions auto-detected from the drawing"
          >
            ⚲ Auto Pin
          </button>
        </div>
        <div className="select-toolbar-spacer" />
        <button className="btn secondary sm" onClick={() => setSelection(new Set(allKeys))}>
          ✓ Select all
        </button>
        <button className="btn ghost sm" onClick={() => setSelection(new Set())}>
          Clear selection
        </button>
      </div>
      <p className="muted small" style={{ marginTop: 0 }}>
        Tick any section. Ticking a block/floor/flat selects everything inside it. Each ticked
        section gets its own barcode.{" "}
        {pinMode === "manual"
          ? "Manual Pin is on — click 📍 Pin on a floor / flat / room to place its pin on the plan."
          : "Auto Pin uses positions detected from the drawing — click 👁 Preview on a row to check them, or switch to 📍 Manual Pin to place a pin yourself."}
      </p>

      <div className="tree">
        {nodes.filter(isVisible).map((n) => {
          const state = nodeState(n);
          return (
            <div
              key={n.key}
              className={`tree-row depth-${n.depth} ${state !== "none" ? "selected" : ""}`}
              onClick={() => toggleNode(n)}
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
                  {collapsed.has(n.key) ? "▸" : "▾"}
                </button>
              ) : (
                <span className="tree-caret placeholder" />
              )}
              <TriCheckbox state={state} onChange={() => toggleNode(n)} />
              <span className="tree-icon">{typeIcon[n.type]}</span>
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
                  📍 {n.x_norm != null && n.y_norm != null ? "Pinned" : "Pin"}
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
                  👁 Preview
                </button>
              )}
              <span className="tree-type badge">{n.type}</span>
            </div>
          );
        })}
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

      {blocked && (
        <div className="banner" style={{ margin: "14px 0 0", borderColor: "rgba(234,179,8,0.5)", color: "#f1b75a" }}>
          📍 Manual Pin: {needsPin.length} selected section{needsPin.length === 1 ? "" : "s"} still need a pin —{" "}
          {needsPin.slice(0, 4).map((n) => n.label).join(", ")}
          {needsPin.length > 4 ? `, +${needsPin.length - 4} more` : ""}. Click 📍 Pin on each to place it, then continue.
        </div>
      )}

      <div className="wizard-actions">
        <button className="btn ghost" onClick={onBack}>
          ← Back
        </button>
        <button
          className="btn"
          disabled={selectedCount === 0 || blocked}
          onClick={onNext}
          title={blocked ? "Pin every selected section before generating barcodes" : undefined}
        >
          Next: generate {selectedCount} barcode{selectedCount === 1 ? "" : "s"} →
        </button>
      </div>
    </div>
  );
}
