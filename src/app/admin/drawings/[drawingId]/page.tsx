"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useParams } from "next/navigation";
import { api } from "@/lib/api";
import type { Drawing, Pin, QrCode } from "@/lib/types";
import type { PageMeta } from "@/lib/pdfmeta";
import { nearestFlat } from "@/lib/pdfmeta";
import type { PdfLayer } from "@/lib/pdf";
import type { PDFDocumentProxy } from "pdfjs-dist";
import LayersPanel from "@/components/LayersPanel";

// react-konva touches the DOM/canvas — never SSR it.
const AnnotationCanvas = dynamic(() => import("@/components/AnnotationCanvas"), {
  ssr: false,
  loading: () => <div className="spinner">Loading canvas…</div>,
});

export default function AnnotationPage() {
  const { drawingId } = useParams<{ drawingId: string }>();
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  const [pins, setPins] = useState<Pin[]>([]);
  const [bgImage, setBgImage] = useState<HTMLImageElement | null>(null);
  const [pageMeta, setPageMeta] = useState<PageMeta | null>(null);
  const [placeMode, setPlaceMode] = useState(false);
  const [selected, setSelected] = useState<Pin | null>(null);
  const [loading, setLoading] = useState(true);
  // CAD layer toggles (PDF only). `hiddenLayers` holds the OCG names switched off.
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [layers, setLayers] = useState<PdfLayer[]>([]);
  const [hiddenLayers, setHiddenLayers] = useState<Set<string>>(new Set());
  const [layerBusy, setLayerBusy] = useState(false);
  // Raster width for the PDF background; raised on zoom so the plan stays sharp.
  const [bgResolution, setBgResolution] = useState(1600);

  const loadPins = useCallback(async () => {
    const data = await api<{ drawing: Drawing; pins: Pin[] }>(`/api/drawings/${drawingId}`);
    setDrawing(data.drawing);
    setPins(data.pins);
    return data.drawing;
  }, [drawingId]);

  useEffect(() => {
    (async () => {
      const d = await loadPins();
      // Resolve the background image (raster the PDF page if needed).
      if (d.file_type === "image") {
        const img = new window.Image();
        img.crossOrigin = "anonymous";
        img.onload = () => setBgImage(img);
        img.src = d.file_url;
        setLoading(false);
      } else {
        const { loadPdfCached, getPdfLayers } = await import("@/lib/pdf");
        const { extractPageMeta } = await import("@/lib/pdfmeta");
        const doc = await loadPdfCached(d.file_url);
        const ls = await getPdfLayers(doc);
        setLayers(ls);
        // Start matching the PDF's own layer visibility (some ship switched off).
        setHiddenLayers(new Set(ls.filter((l) => !l.visible).map((l) => l.name)));
        setPageMeta(await extractPageMeta(doc, d.page_no));
        setPdfDoc(doc); // the render effect below paints the background
      }
    })();
  }, [loadPins]);

  // Render (and re-render) the PDF page background whenever layer visibility
  // changes, so toggling a CAD layer updates the drawing in place.
  const pageNo = drawing?.page_no;
  useEffect(() => {
    if (!pdfDoc || pageNo === undefined) return;
    let cancelled = false;
    (async () => {
      setLayerBusy(true);
      const { renderPageToDataUrl } = await import("@/lib/pdf");
      const { dataUrl } = await renderPageToDataUrl(pdfDoc, pageNo, bgResolution, hiddenLayers);
      if (cancelled) return;
      const img = new window.Image();
      img.onload = () => {
        if (cancelled) return;
        setBgImage(img);
        setLoading(false);
        setLayerBusy(false);
      };
      img.src = dataUrl;
    })();
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, pageNo, hiddenLayers, bgResolution]);

  function toggleLayer(name: string) {
    setHiddenLayers((prev) => {
      const next = new Set(prev);
      next.has(name) ? next.delete(name) : next.add(name);
      return next;
    });
  }
  function setAllLayers(show: boolean) {
    setHiddenLayers(show ? new Set() : new Set(layers.map((l) => l.name)));
  }

  async function addPin(x: number, y: number) {
    const pin = await api<Pin>("/api/pins", {
      method: "POST",
      body: JSON.stringify({ drawing_id: drawingId, x_norm: x, y_norm: y }),
    });
    setPlaceMode(false);
    await loadPins();
    setSelected(pin);
  }

  async function movePin(id: string, x: number, y: number) {
    await api(`/api/pins/${id}`, { method: "PATCH", body: JSON.stringify({ x_norm: x, y_norm: y }) });
    loadPins();
  }

  async function selectPin(id: string) {
    const p = pins.find((p) => p.id === id) ?? null;
    setSelected(p);
  }

  return (
    <>
      <div className="topbar">
        <div className="brand">
          {drawing && (
            <Link href={`/admin/sites/${drawing.site_id}`} style={{ color: "var(--muted)" }}>
              ← Library
            </Link>
          )}
          <span style={{ margin: "0 10px" }}>/</span>
          {drawing?.label ?? "…"}
        </div>
        <button
          className={`btn ${placeMode ? "success" : "secondary"}`}
          onClick={() => setPlaceMode((v) => !v)}
        >
          {placeMode ? "● Click drawing to place pin" : "📍 Place pin"}
        </button>
      </div>

      <div className="container" style={{ maxWidth: 1280 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 320px", gap: 20, alignItems: "start" }}>
          <div>
            <div className="banner info" style={{ marginBottom: 12 }}>
              Scroll to <strong>zoom</strong>, drag to <strong>pan</strong>. Toggle{" "}
              <strong>Place pin</strong> then click the drawing to drop a pin. Pins are stored in
              normalised coordinates so they stay accurate at any zoom (spec §5.2 / §6).
            </div>
            {loading ? (
              <div className="spinner">Loading drawing…</div>
            ) : (
              <AnnotationCanvas
                bgImage={bgImage}
                pins={pins}
                placeMode={placeMode}
                selectedPinId={selected?.id ?? null}
                onAddPin={addPin}
                onSelectPin={selectPin}
                onMovePin={movePin}
                resetKey={`${drawingId}#${drawing?.page_no ?? ""}`}
                onRequestResolution={(px) =>
                  setBgResolution((prev) => Math.min(4000, Math.max(prev, px)))
                }
              />
            )}
          </div>

          <div>
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Pins ({pins.length})</h3>
              {pins.length === 0 ? (
                <p className="muted small">No pins yet. Use “Place pin” and click the drawing.</p>
              ) : (
                <ol style={{ paddingLeft: 18, margin: 0 }}>
                  {pins.map((p) => (
                    <li
                      key={p.id}
                      style={{ padding: "6px 0", cursor: "pointer" }}
                      onClick={() => setSelected(p)}
                    >
                      <span style={{ color: selected?.id === p.id ? "var(--accent-2)" : "var(--text)" }}>
                        {p.room_name || <span className="muted">Unnamed location</span>}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </div>

            {layers.length > 0 && (
              <div style={{ marginTop: 16 }}>
                <LayersPanel
                  layers={layers}
                  hidden={hiddenLayers}
                  busy={layerBusy}
                  onToggle={toggleLayer}
                  onAll={setAllLayers}
                />
                <p className="small muted" style={{ marginTop: 8 }}>
                  Toggle the drawing&apos;s CAD layers (from the PDF) on or off — e.g. hide furniture
                  or dimensions to read the structure.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      {selected && (
        <PinModal
          pin={selected}
          meta={pageMeta}
          drawingFloor={drawing?.floor_no ?? null}
          onClose={() => setSelected(null)}
          onSaved={async () => {
            await loadPins();
          }}
          onDeleted={async () => {
            setSelected(null);
            await loadPins();
          }}
        />
      )}
    </>
  );
}

const FIELDS: { key: keyof Pin; label: string; placeholder: string }[] = [
  { key: "site_location", label: "Site_Location *", placeholder: "Address / area" },
  { key: "site_name", label: "Site_Name *", placeholder: "Riverside Wharf" },
  { key: "floor_no", label: "Floor_No *", placeholder: "1" },
  { key: "flat_no", label: "Flat_No *", placeholder: "12B" },
  { key: "room_name", label: "Room_Name *", placeholder: "Master bedroom" },
];

function PinModal({
  pin,
  meta,
  drawingFloor,
  onClose,
  onSaved,
  onDeleted,
}: {
  pin: Pin;
  meta: PageMeta | null;
  drawingFloor: number | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onDeleted: () => Promise<void>;
}) {
  const [form, setForm] = useState<Record<string, string>>({
    site_location: pin.site_location ?? "",
    site_name: pin.site_name ?? "",
    floor_no: pin.floor_no ?? "",
    flat_no: pin.flat_no ?? "",
    room_name: pin.room_name ?? "",
  });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [qr, setQr] = useState<{ qr: QrCode; pngDataUrl: string; svg: string } | null>(null);
  const [qrBusy, setQrBusy] = useState(false);
  const [autoNote, setAutoNote] = useState<string>("");

  // Compute best-effort prefill values from the PDF text layer + the pin's
  // position (nearest flat label). Pure, so it can run on mount and on demand.
  function computePrefill(): { values: Record<string, string>; note: string } {
    const values: Record<string, string> = {};
    if (meta?.siteName) values.site_name = meta.siteName;
    if (meta?.siteLocation) values.site_location = meta.siteLocation;
    const floor = meta?.floorNo ?? drawingFloor;
    if (floor !== null && floor !== undefined) values.floor_no = String(floor);
    let note = "";
    if (meta?.flats?.length) {
      const f = nearestFlat(meta.flats, pin.x_norm, pin.y_norm);
      if (f) {
        values.flat_no = f.num;
        if (f.unit && !pin.room_name) values.room_name = f.unit;
        note = `Nearest label on the plan: ${f.label}${f.unit ? ` (${f.unit})` : ""}.`;
      }
    }
    return { values, note };
  }

  // Auto-prefill empty fields from the drawing on open (spec §5.2). Only fills
  // blanks so it never overwrites values the admin has already entered.
  useEffect(() => {
    const { values, note } = computePrefill();
    setForm((f) => {
      const next = { ...f };
      for (const k of Object.keys(values)) {
        if (!next[k]?.trim()) next[k] = values[k];
      }
      return next;
    });
    if (note) setAutoNote(note);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin.id, meta]);

  // If a QR already exists for this pin, load it so the admin sees it.
  useEffect(() => {
    (async () => {
      const detail = await api<Pin & { qr?: QrCode }>(`/api/pins/${pin.id}`);
      if (detail.qr) {
        try {
          const fresh = await api<{ qr: QrCode; pngDataUrl: string; svg: string }>(
            `/api/pins/${pin.id}/qr`,
            { method: "POST" }
          );
          setQr(fresh);
        } catch {
          /* incomplete fields — ignore until saved */
        }
      }
    })();
  }, [pin.id]);

  const complete = FIELDS.every((f) => form[f.key]?.trim());

  async function save() {
    setSaving(true);
    setErr("");
    try {
      await api(`/api/pins/${pin.id}`, { method: "PATCH", body: JSON.stringify(form) });
      await onSaved();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function generateQr() {
    setQrBusy(true);
    setErr("");
    try {
      // Persist latest field values first so the QR reflects them.
      await api(`/api/pins/${pin.id}`, { method: "PATCH", body: JSON.stringify(form) });
      await onSaved();
      const res = await api<{ qr: QrCode; pngDataUrl: string; svg: string }>(
        `/api/pins/${pin.id}/qr`,
        { method: "POST" }
      );
      setQr(res);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setQrBusy(false);
    }
  }

  function prefill() {
    // Re-apply best-effort §5.2 prefill, overwriting fields with detected values
    // (the admin asked for it explicitly via the button).
    const { values, note } = computePrefill();
    setForm((f) => ({ ...f, ...values }));
    setAutoNote(note || "No matching details found in the drawing’s text layer.");
  }

  function downloadDataUrl(dataUrl: string, filename: string) {
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = filename;
    a.click();
  }

  function downloadSvg(svg: string, filename: string) {
    const blob = new Blob([svg], { type: "image/svg+xml" });
    downloadDataUrl(URL.createObjectURL(blob), filename);
  }

  async function del() {
    if (!confirm("Delete this pin (and its QR)?")) return;
    await api(`/api/pins/${pin.id}`, { method: "DELETE" });
    await onDeleted();
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Location details</h3>

        {meta && (meta.flats.length > 0 || meta.siteName || meta.floorNo !== null) && (
          <>
            <button className="btn ghost sm" style={{ marginBottom: 8 }} onClick={prefill}>
              ✨ Prefill from drawing
            </button>
            {autoNote && (
              <p className="small muted" style={{ marginTop: 0, marginBottom: 12 }}>
                {autoNote}
              </p>
            )}
          </>
        )}

        {FIELDS.map((f) => (
          <div className="field" key={f.key}>
            <label>{f.label}</label>
            <input
              value={form[f.key] ?? ""}
              placeholder={f.placeholder}
              onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
            />
          </div>
        ))}

        {!complete && (
          <p className="small muted">
            All five fields are required before a QR can be issued (spec §5.2).
          </p>
        )}
        {err && <div className="banner" style={{ marginBottom: 12 }}>{err}</div>}

        <div className="row" style={{ marginBottom: 14 }}>
          <button className="btn secondary" onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save details"}
          </button>
          <button className="btn success" onClick={generateQr} disabled={!complete || qrBusy}>
            {qrBusy ? "Generating…" : qr ? "Regenerate QR" : "Generate QR"}
          </button>
        </div>

        {qr && (
          <div className="card" style={{ textAlign: "center" }}>
            <img
              src={qr.pngDataUrl}
              alt="QR code"
              style={{ width: 180, height: 180, background: "#fff", borderRadius: 8, padding: 6 }}
            />
            <div className="small muted" style={{ wordBreak: "break-all", margin: "8px 0" }}>
              <a href={qr.qr.target_url ?? "#"} target="_blank" rel="noreferrer">
                {qr.qr.target_url}
              </a>
            </div>
            <div className="small muted">Scans: {qr.qr.scan_count}</div>
            <div className="row" style={{ marginTop: 10 }}>
              <button
                className="btn secondary sm"
                onClick={() => downloadDataUrl(qr.pngDataUrl, `qr-${pin.id}.png`)}
              >
                ⬇ PNG
              </button>
              <button
                className="btn secondary sm"
                onClick={() => downloadSvg(qr.svg, `qr-${pin.id}.svg`)}
              >
                ⬇ SVG
              </button>
            </div>
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 16 }}>
          <button className="btn danger sm" onClick={del}>
            Delete pin
          </button>
          <button className="btn ghost sm" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
