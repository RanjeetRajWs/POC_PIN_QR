"use client";

import { useState } from "react";
import DrawingViewer, { type ViewerDrawing } from "@/components/DrawingViewer";
import Icon from "@/components/Icon";

/** Lightweight modal to manually place/move a section's pin on its floor plan.
 *  Used by the wizard's "Manual Pin" mode. Free placement (no area constraint —
 *  the user is defining where the section's barcode pin sits). */
export default function PinPlacementModal({
  drawing,
  title,
  color,
  initialPoint,
  onClose,
  onSave,
}: {
  drawing: ViewerDrawing;
  title: string;
  color: string;
  initialPoint: { x: number; y: number } | null;
  onClose: () => void;
  onSave: (x: number, y: number) => Promise<void> | void;
}) {
  const [point, setPoint] = useState<{ x: number; y: number } | null>(initialPoint);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function save() {
    if (!point) {
      setErr("Tap on the plan to place the pin.");
      return;
    }
    setBusy(true);
    setErr("");
    try {
      await onSave(point.x, point.y);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal markup-modal" onClick={(e) => e.stopPropagation()}>
        <div className="markup-modal-head">
          <strong><span style={{ color }}><Icon name="pin" size={16} /></span> {title}</strong>
          <button className="btn ghost sm" onClick={onClose}>Close</button>
        </div>
        <div style={{ padding: 14 }}>
          <p className="small muted" style={{ marginTop: 0 }}>
            Tap on the plan to place the pin.{point ? " Placed — drag-zoom to fine-tune, then Save." : ""}
          </p>
          {err && <div className="banner" style={{ margin: "10px 0" }}>{err}</div>}
          <div className="markup-canvas" style={{ padding: 0, maxHeight: "60vh" }}>
            <DrawingViewer
              drawing={drawing}
              showLayerToggle={false}
              placement={{ active: true, color, point, onPlace: (x, y) => setPoint({ x, y }) }}
            />
          </div>
          <div className="markup-form-actions" style={{ marginTop: 14 }}>
            <button className="btn ghost" onClick={onClose} disabled={busy}>Cancel</button>
            <button
              className="btn"
              onClick={save}
              disabled={busy || !point}
              style={{ background: color, borderColor: color }}
            >
              {busy ? "Saving…" : "Save pin"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
