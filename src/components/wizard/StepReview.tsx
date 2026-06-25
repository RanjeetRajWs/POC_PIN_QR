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
  const floors = tree.blocks.flatMap((b) => b.floors);
  const totals = floors.reduce(
    (acc, f) => {
      acc.flats += f.flats.length;
      for (const fl of f.flats) acc.rooms += fl.rooms.length;
      return acc;
    },
    { flats: 0, rooms: 0 }
  );

  return (
    <div className="wizard-step">
      <h3 className="wizard-step-title">3 · Floors &amp; flats detected</h3>
      <p className="muted small" style={{ marginTop: 0 }}>
        Auto-extracted from the building&apos;s drawings. Flats are numbered 1…{totals.flats} across
        the building. Pages with no flats (roof / parking / site plans) are kept as floors with no
        units.
      </p>

      <div className="review-totals">
        <span className="badge">{floors.length} floors</span>
        <span className="badge pins">{totals.flats} flats</span>
        <span className="badge">{totals.rooms} rooms</span>
      </div>

      {floors.length === 0 && (
        <div className="card muted">No floors were detected.</div>
      )}

      <div className="review-block">
        {floors.map((f) => (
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
