"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { MARKUP_META } from "@/lib/markups";
import type { Markup, MarkupType } from "@/lib/types";
import DrawingViewer, { type ViewerDrawing } from "@/components/DrawingViewer";

function pointInPoly(x: number, y: number, poly: { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export interface MarkupContext {
  site_id: string;
  floor_id: string | null;
  block_label: string | null;
  floor_label: string | null;
  scope_type: "floor" | "flat" | "room" | null;
  scope_id: string | null;
  scope_label: string | null;
  flat_label?: string | null;
  // When the pin must be limited to a flat/room: a bbox fallback (always set for
  // a unit so placement is never unconstrained) + the unit's label point so the
  // modal can trace its exact wall footprint on open.
  region?: { x0: number; y0: number; x1: number; y1: number };
  polygon?: { x: number; y: number }[];
  scope_point?: { x: number; y: number } | null;
}

/**
 * Creation modal for a markup (RFI / Snag / Handover). RFIs additionally carry a
 * "Question"; Snags & Handover do not. The pin is placed by clicking the drawing
 * and is constrained to the scoped flat/room footprint when one is supplied.
 */
export default function MarkupModal({
  type,
  drawing,
  context,
  onClose,
  onCreated,
}: {
  type: MarkupType;
  drawing: ViewerDrawing;
  context: MarkupContext;
  onClose: () => void;
  onCreated: (m: Markup) => void;
}) {
  const meta = MARKUP_META[type];
  const [heading, setHeading] = useState("");
  const [question, setQuestion] = useState("");
  const [description, setDescription] = useState("");
  const [image, setImage] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  // Exact wall footprint of the scoped flat/room. Seeded with whatever the caller
  // passed, then refined by tracing it here so the constraint is accurate even if
  // the caller's polygon wasn't ready yet (the grid is cached → this is cheap).
  const seedPoly = context.polygon && context.polygon.length > 2 ? context.polygon : null;
  const [autoPoly, setAutoPoly] = useState<{ x: number; y: number }[] | null>(seedPoly);
  const polygon = autoPoly && autoPoly.length > 2 ? autoPoly : undefined;
  const scoped = context.scope_type === "flat" || context.scope_type === "room";

  useEffect(() => {
    if (!image) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(image);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);

  // Trace the scoped unit's footprint polygon on open (skipped if already given).
  useEffect(() => {
    if (autoPoly || !scoped || !context.scope_point || drawing.file_type !== "pdf") return;
    let cancelled = false;
    (async () => {
      try {
        const { extractFloorRegions } = await import("@/lib/floorRegions");
        const res = await extractFloorRegions(
          { file_url: drawing.file_url, file_type: drawing.file_type, page_no: drawing.page_no },
          [{ id: "scope", x_norm: context.scope_point!.x, y_norm: context.scope_point!.y }],
          context.scope_type === "room" ? "room" : "flat"
        );
        const poly = res.get("scope");
        if (!cancelled && poly && poly.length > 2) setAutoPoly(poly);
      } catch {
        /* keep the bbox fallback */
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A unit scope is ALWAYS constrained (polygon when traced, else the bbox).
  const constrained = scoped && !!(polygon || context.region);

  // If the traced footprint is tighter than the bbox, drop an already-placed pin
  // that now falls outside it so the user re-places inside the real area.
  useEffect(() => {
    if (point && polygon && !pointInPoly(point.x, point.y, polygon)) setPoint(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [polygon]);

  async function submit() {
    setErr("");
    if (!heading.trim()) return setErr("Heading is required.");
    if (!point) return setErr("Click on the drawing to place the pin.");
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("type", type);
      fd.append("site_id", context.site_id);
      if (context.floor_id) fd.append("floor_id", context.floor_id);
      if (context.block_label) fd.append("block_label", context.block_label);
      if (context.floor_label) fd.append("floor_label", context.floor_label);
      if (context.scope_type) fd.append("scope_type", context.scope_type);
      if (context.scope_id) fd.append("scope_id", context.scope_id);
      if (context.scope_label) fd.append("scope_label", context.scope_label);
      if (context.flat_label) fd.append("flat_label", context.flat_label);
      fd.append("heading", heading.trim());
      if (meta.hasQuestion && question.trim()) fd.append("question", question.trim());
      if (description.trim()) fd.append("description", description.trim());
      fd.append("x_norm", String(point.x));
      fd.append("y_norm", String(point.y));
      if (image) fd.append("image", image);
      const created = await api<Markup>("/api/markups", { method: "POST", body: fd });
      onCreated(created);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal markup-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="markup-modal-head">
          <strong>
            <span style={{ color: meta.color }}>{meta.icon}</span> New {meta.singular}
          </strong>
          <button className="btn ghost sm" onClick={onClose}>Close</button>
        </div>

        <div className="markup-modal-body">
          {/* Form */}
          <div className="markup-form">
            <div className="field">
              <label>Heading *</label>
              <input value={heading} onChange={(e) => setHeading(e.target.value)} placeholder="Short title" autoFocus />
            </div>

            {meta.hasQuestion && (
              <div className="field">
                <label>Question</label>
                <textarea rows={2} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="What needs clarifying?" />
              </div>
            )}

            <div className="field">
              <label>Description</label>
              <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Details…" />
            </div>

            <div className="field">
              <label>Photo</label>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                capture="environment"
                style={{ display: "none" }}
                onChange={(e) => setImage(e.target.files?.[0] ?? null)}
              />
              {preview ? (
                <div className="markup-photo">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={preview} alt="preview" />
                  <button className="btn ghost sm" onClick={() => { setImage(null); if (fileRef.current) fileRef.current.value = ""; }}>
                    Remove
                  </button>
                </div>
              ) : (
                <button className="btn secondary" onClick={() => fileRef.current?.click()}>
                  📷 Take / add photo
                </button>
              )}
            </div>

            <p className="small muted" style={{ marginTop: 4 }}>
              {constrained
                ? `📍 Pin limited to ${context.scope_label ?? "the selected area"} — tap inside the highlighted region.`
                : `📍 Tap anywhere on ${context.floor_label ?? "the drawing"} to place the pin.`}
              {point ? " ✓ placed." : ""}
            </p>

            {err && <div className="banner" style={{ margin: "10px 0" }}>{err}</div>}

            <div className="markup-form-actions">
              <button className="btn ghost" onClick={onClose} disabled={busy}>Cancel</button>
              <button className="btn" onClick={submit} disabled={busy || !heading.trim() || !point} style={{ background: meta.color, borderColor: meta.color }}>
                {busy ? "Saving…" : `Create ${meta.singular}`}
              </button>
            </div>
          </div>

          {/* Drawing + pin placement */}
          <div className="markup-canvas">
            <DrawingViewer
              drawing={drawing}
              showLayerToggle={false}
              placement={{
                active: true,
                color: meta.color,
                point,
                onPlace: (x, y) => setPoint({ x, y }),
                region: scoped ? context.region : undefined,
                polygon,
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
