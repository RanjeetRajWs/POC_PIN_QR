"use client";

import type { PdfLayer } from "@/lib/pdf";

/**
 * CAD layer toggle panel — mirrors the native PDF viewer's layers sidebar.
 * Lists every Optional Content Group (deduped by name); a ticked box means the
 * layer is visible. Purely presentational: visibility state + re-rendering live
 * in the parent (admin annotation view / public scan view).
 */
export default function LayersPanel({
  layers,
  hidden,
  busy,
  onToggle,
  onAll,
}: {
  layers: PdfLayer[];
  hidden: Set<string>;
  busy?: boolean;
  onToggle: (name: string) => void;
  onAll: (show: boolean) => void;
}) {
  if (!layers.length) return null;
  const visibleCount = layers.length - layers.filter((l) => hidden.has(l.name)).length;

  return (
    <div className="layers-panel">
      <div className="layers-head">
        <strong>Layers</strong>
        <span className="muted small">
          {visibleCount}/{layers.length}
        </span>
        <span style={{ flex: 1 }} />
        <button className="btn ghost sm" disabled={busy} onClick={() => onAll(true)}>
          All
        </button>
        <button className="btn ghost sm" disabled={busy} onClick={() => onAll(false)}>
          None
        </button>
      </div>
      <div className="layers-list">
        {layers.map((l) => (
          <label key={l.name} className="layers-item" title={l.name}>
            <input
              type="checkbox"
              checked={!hidden.has(l.name)}
              disabled={busy}
              onChange={() => onToggle(l.name)}
            />
            <span>{l.name}</span>
          </label>
        ))}
      </div>
    </div>
  );
}
