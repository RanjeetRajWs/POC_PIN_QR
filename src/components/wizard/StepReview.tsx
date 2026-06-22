"use client";

import type { ProjectTree } from "@/lib/types";

/** Step 3 — review what the drawing analysis produced before generating codes. */
export default function StepReview({
  tree,
  onBack,
  onNext,
}: {
  tree: ProjectTree;
  onBack: () => void;
  onNext: () => void;
}) {
  const totals = tree.blocks.reduce(
    (acc, b) => {
      acc.floors += b.floors.length;
      for (const f of b.floors) {
        acc.flats += f.flats.length;
        for (const fl of f.flats) acc.rooms += fl.rooms.length;
      }
      return acc;
    },
    { floors: 0, flats: 0, rooms: 0 }
  );

  return (
    <div className="wizard-step">
      <h3 className="wizard-step-title">3 · Floors &amp; flats detected</h3>
      <p className="muted small" style={{ marginTop: 0 }}>
        Auto-extracted from each block&apos;s drawing. Pages with no flats (roof / parking / site
        plans) are kept as floors with no units.
      </p>

      <div className="review-totals">
        <span className="badge">{tree.blocks.length} block(s)</span>
        <span className="badge">{totals.floors} floors</span>
        <span className="badge pins">{totals.flats} flats</span>
        <span className="badge">{totals.rooms} rooms</span>
      </div>

      {tree.blocks.length === 0 && (
        <div className="card muted">No blocks were created.</div>
      )}

      {tree.blocks.map((b) => (
        <div className="review-block" key={b.id}>
          <div className="review-block-head">
            🏢 {b.label} <span className="muted small">({b.floors.length} floors)</span>
          </div>
          {b.floors.map((f) => (
            <div className="review-floor" key={f.id}>
              <div className="review-floor-head">
                <strong>{f.label || `Floor ${f.floor_no}`}</strong>
                <span className="muted small">
                  {f.flats.length ? `${f.flats.length} flats` : "no flats"}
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
      ))}

      <div className="wizard-actions">
        <button className="btn ghost" onClick={onBack}>
          ← Back
        </button>
        <button className="btn" onClick={onNext}>
          Next: select sections →
        </button>
      </div>
    </div>
  );
}
