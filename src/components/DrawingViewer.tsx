"use client";

import { useEffect, useRef, useState } from "react";
import type { PdfLayer } from "@/lib/pdf";
import type { PDFDocumentProxy } from "pdfjs-dist";
import LayersPanel from "@/components/LayersPanel";
import Icon from "@/components/Icon";

export interface ViewerDrawing {
  file_url: string;
  file_type: "pdf" | "image";
  page_no: number;
  label: string;
}

export interface ViewerHighlight {
  id?: string;
  x_norm: number;
  y_norm: number;
  label: string;
  sublabel?: string; // second line, e.g. "2B 3P · 62 m²"
  variant?: "flat" | "room" | "pin";
  selected?: boolean;
  // Explicit highlight box (normalised 0..1) — e.g. the flat's footprint from
  // the bounding box of its rooms. Falls back to a fixed box around the point.
  region?: { x0: number; y0: number; x1: number; y1: number };
  // True footprint polygon (normalised 0..1) traced from the CAD wall layers.
  // Takes precedence over `region`/the fixed box when present.
  polygon?: { x: number; y: number }[];
  // Explicit colour for the marker (e.g. a markup pin: yellow/red/blue). When
  // set it overrides the variant colour.
  color?: string;
}

// Optional click-to-place mode (used by the markup creation flow). When active,
// a tap on the drawing returns normalised coords — constrained to `region` /
// `polygon` when provided so a pin can be limited to one room/flat's area.
export interface PlacementConfig {
  active: boolean;
  color: string;
  point: { x: number; y: number } | null;
  onPlace: (x: number, y: number) => void;
  region?: { x0: number; y0: number; x1: number; y1: number };
  polygon?: { x: number; y: number }[];
}

/**
 * Generic, read-only drawing viewer: renders a PDF page / image with pinch /
 * wheel / drag zoom + pan (re-rasterising PDFs sharper as you zoom) and an
 * optional set of highlighted markers. Powers the scan view, the Pins page, and
 * (via PublicDrawing) the legacy pin view.
 */
export default function DrawingViewer({
  drawing,
  highlights = [],
  onHighlightClick,
  labelMode = "always",
  annotateAll = false,
  showLayerToggle = true,
  maxScale = 24,
  className = "",
  placement,
  focus = null,
}: {
  drawing: ViewerDrawing;
  highlights?: ViewerHighlight[];
  onHighlightClick?: (id: string) => void;
  labelMode?: "always" | "selected"; // when many pins, only label the selected one
  annotateAll?: boolean; // outline + label EVERY highlight (synthesized plan)
  showLayerToggle?: boolean;
  maxScale?: number;
  className?: string;
  placement?: PlacementConfig;
  // Programmatically frame a normalised region (0..1) in the viewport — powers
  // "click a flat → zoom into that flat on the drawing". Re-applies when it
  // changes; null leaves the view under manual control.
  focus?: { x0: number; y0: number; x1: number; y1: number } | null;
}) {
  const MIN_SCALE = 1;
  const MAX_RENDER = 5000; // px cap for the rasterised PDF page
  const OVERSAMPLE = 1.4; // render a bit beyond fit so small zooms stay crisp
  const isPdf = drawing.file_type === "pdf";
  const [src, setSrc] = useState<string | null>(isPdf ? null : drawing.file_url);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [layers, setLayers] = useState<PdfLayer[]>([]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [showLayers, setShowLayers] = useState(false);
  const [busy, setBusy] = useState(false); // base page re-render in progress
  const [sharpBusy, setSharpBusy] = useState(false); // deep-zoom (crisp overlay) render in progress
  const [renderW, setRenderW] = useState(1600);
  // Deep-zoom: a native-resolution render of the currently-visible window,
  // shown over the (transformed) base image when zoomed so it stays crisp.
  const [sharpSrc, setSharpSrc] = useState<string | null>(null);
  const aspectRef = useRef(1.4); // base image natural aspect (w/h)
  const [aspect, setAspect] = useState(1.4); // same value as a state, to re-run the focus framing once the real image ratio is known
  const sharpTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  // Viewport pixel size — drives the crisp (non-CSS-scaled) overlay positioning.
  const [box, setBox] = useState({ w: 0, h: 0 });
  const vpRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const docRef = useRef<PDFDocumentProxy | null>(null);
  docRef.current = doc;
  const renderWRef = useRef(renderW);
  renderWRef.current = renderW;
  const pointers = useRef<Map<number, { x: number; y: number }>>(new Map());
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const pinch = useRef<{ d: number; scale: number; cx: number; cy: number } | null>(null);
  const resTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Object-URL lifecycle: rendered rasters are now blob: URLs (faster encode than
  // base64) so they must be revoked when replaced / on unmount to avoid leaks.
  const srcUrlRef = useRef<string | null>(null);
  const sharpUrlRef = useRef<string | null>(null);
  const sharpAbortRef = useRef<AbortController | null>(null);
  const revokeUrl = (u: string | null) => {
    if (u && u.startsWith("blob:")) URL.revokeObjectURL(u);
  };
  function setMainSrc(url: string | null) {
    if (srcUrlRef.current && srcUrlRef.current !== url) revokeUrl(srcUrlRef.current);
    srcUrlRef.current = url && url.startsWith("blob:") ? url : null;
    setSrc(url);
  }
  function setSharp(url: string | null) {
    if (sharpUrlRef.current && sharpUrlRef.current !== url) revokeUrl(sharpUrlRef.current);
    sharpUrlRef.current = url && url.startsWith("blob:") ? url : null;
    setSharpSrc(url);
  }
  // Revoke any outstanding blob URLs on unmount.
  useEffect(
    () => () => {
      revokeUrl(srcUrlRef.current);
      revokeUrl(sharpUrlRef.current);
    },
    []
  );

  // Load the document + its layer list once (reset when the drawing changes).
  useEffect(() => {
    if (!isPdf) {
      setMainSrc(drawing.file_url);
      return;
    }
    setMainSrc(null);
    let cancelled = false;
    (async () => {
      const { loadPdfCached, getPdfLayers } = await import("@/lib/pdf");
      const d = await loadPdfCached(drawing.file_url);
      if (cancelled) return;
      const ls = await getPdfLayers(d);
      setLayers(ls);
      setHidden(new Set(ls.filter((l) => !l.visible).map((l) => l.name)));
      setDoc(d);
    })();
    return () => {
      cancelled = true;
    };
  }, [drawing.file_url, isPdf]);

  // Keep the raster sharp: render at (viewport width × current scale × DPR),
  // oversampled a little. Driven by a ResizeObserver (covers first layout +
  // resizes) and by zoom (the view.scale effect below).
  useEffect(() => {
    const el = vpRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      setBox({ w: el.clientWidth, h: el.clientHeight });
      maybeResolution(viewRef.current.scale);
    });
    ro.observe(el);
    setBox({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Re-evaluate resolution once the PDF is loaded and whenever zoom changes.
  useEffect(() => {
    if (doc) maybeResolution(view.scale);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, view.scale]);

  // Deep-zoom: when zoomed in, render the visible window at native resolution and
  // overlay it (crisp at any zoom). Cleared during interaction; recomputed on
  // settle. Only for PDFs (images can't be re-rasterised sharper).
  useEffect(() => {
    if (!isPdf) return;
    if (sharpTimer.current) clearTimeout(sharpTimer.current);
    sharpAbortRef.current?.abort(); // cancel any in-flight region render
    if (view.scale <= 1.25) {
      setSharp(null);
      setSharpBusy(false);
      return;
    }
    setSharp(null); // show the (smooth) base while moving
    setSharpBusy(true); // the crisp overlay is pending → show the loader
    const ac = new AbortController();
    sharpAbortRef.current = ac;
    sharpTimer.current = setTimeout(async () => {
      const el = vpRef.current;
      const d = docRef.current;
      if (!el || !d) {
        setSharpBusy(false);
        return;
      }
      const W = el.clientWidth;
      const H = el.clientHeight;
      const s = view.scale;
      const imgH = W / (aspectRef.current || 1.4);
      const u0 = clamp01(-view.x / (W * s));
      const u1 = clamp01((W - view.x) / (W * s));
      const v0 = clamp01(-view.y / (imgH * s));
      const v1 = clamp01((H - view.y) / (imgH * s));
      if (u1 - u0 < 0.01 || v1 - v0 < 0.01) {
        setSharpBusy(false);
        return;
      }
      const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
      try {
        const { renderPageRegionToDataUrl } = await import("@/lib/pdf");
        const { dataUrl } = await renderPageRegionToDataUrl(
          d,
          drawing.page_no,
          { x0: u0, y0: v0, x1: u1, y1: v1 },
          Math.min(3000, Math.round(W * dpr)),
          hidden,
          { signal: ac.signal, objectUrl: true }
        );
        if (ac.signal.aborted) revokeUrl(dataUrl);
        else setSharp(dataUrl);
      } catch {
        /* cancelled or failed → keep the base raster */
      } finally {
        // Hide the loader once THIS render settles (a superseded one leaves it on
        // — the newer render owns it).
        if (!ac.signal.aborted) setSharpBusy(false);
      }
    }, 200);
    return () => {
      if (sharpTimer.current) clearTimeout(sharpTimer.current);
      ac.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, hidden, isPdf, drawing.page_no]);

  // Render / re-render the page when layers toggle or zoom resolution rises. A
  // superseded render (e.g. a newer zoom level) is cancelled so the CPU isn't
  // wasted finishing a raster that's already stale.
  useEffect(() => {
    if (!doc) return;
    const ac = new AbortController();
    (async () => {
      setBusy(true);
      try {
        const { renderPageToDataUrl } = await import("@/lib/pdf");
        const { dataUrl } = await renderPageToDataUrl(doc, drawing.page_no, renderW, hidden, {
          signal: ac.signal,
          objectUrl: true,
        });
        if (ac.signal.aborted) revokeUrl(dataUrl);
        else setMainSrc(dataUrl);
      } catch {
        /* cancelled or render error → keep the previous raster */
      } finally {
        // Clear the busy badge when THIS render settles (unless it was superseded
        // — the newer render's own run owns the badge).
        if (!ac.signal.aborted) setBusy(false);
      }
    })();
    return () => {
      ac.abort();
    };
  }, [doc, drawing.page_no, hidden, renderW]);

  const clampScale = (s: number) => Math.max(MIN_SCALE, Math.min(maxScale, s));
  function clampXY(x: number, y: number, scale: number) {
    const el = vpRef.current;
    if (!el) return { x, y };
    const W = el.clientWidth;
    const H = el.clientHeight;
    return { x: Math.min(0, Math.max(W * (1 - scale), x)), y: Math.min(0, Math.max(H * (1 - scale), y)) };
  }
  function maybeResolution(scale: number) {
    const el = vpRef.current;
    if (!docRef.current || !el || !el.clientWidth) return;
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const need = Math.min(MAX_RENDER, Math.ceil(el.clientWidth * Math.max(scale, OVERSAMPLE) * dpr));
    if (need > renderWRef.current * 1.05) {
      if (resTimer.current) clearTimeout(resTimer.current);
      resTimer.current = setTimeout(() => setRenderW(need), 150);
    }
  }
  function zoomAt(clientX: number, clientY: number, nextScale: number) {
    const el = vpRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = clientX - r.left;
    const py = clientY - r.top;
    setView((v) => {
      const s = clampScale(nextScale);
      const x = px - (px - v.x) * (s / v.scale);
      const y = py - (py - v.y) * (s / v.scale);
      const c = clampXY(x, y, s);
      return { scale: s, x: c.x, y: c.y };
    });
    maybeResolution(clampScale(nextScale));
  }

  useEffect(() => {
    const el = vpRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY > 0 ? 1 / 1.15 : 1.15;
      zoomAt(e.clientX, e.clientY, viewRef.current.scale * factor);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Programmatic focus: frame `focus` (a normalised region) in the viewport so a
  // flat the user picked is zoomed-to on the plan. Re-runs when the region, the
  // viewport size, or the loaded image aspect changes.
  const focusKey = focus
    ? `${focus.x0.toFixed(4)},${focus.y0.toFixed(4)},${focus.x1.toFixed(4)},${focus.y1.toFixed(4)}`
    : "";
  useEffect(() => {
    if (!focus) return;
    const el = vpRef.current;
    if (!el || !el.clientWidth) return;
    const W = el.clientWidth;
    const H = el.clientHeight;
    const imgH = W / (aspectRef.current || 1.4);
    const rw = Math.max(1e-3, focus.x1 - focus.x0);
    const rh = Math.max(1e-3, focus.y1 - focus.y0);
    const margin = 0.78; // leave a little breathing room around the framed flat
    const scale = clampScale(Math.min(margin / rw, (margin * H) / (rh * imgH)));
    const uc = (focus.x0 + focus.x1) / 2;
    const vc = (focus.y0 + focus.y1) / 2;
    const c = clampXY(W / 2 - scale * uc * W, H / 2 - scale * vc * imgH, scale);
    setView({ scale, x: c.x, y: c.y });
    maybeResolution(scale);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey, box.w, box.h, aspect]);

  const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

  // --- Placement (click-to-place a markup pin) -------------------------------
  const placeDown = useRef<{ x: number; y: number } | null>(null);

  // Screen point → normalised drawing coords, inverting the pan/zoom transform.
  function clientToNorm(clientX: number, clientY: number): { x: number; y: number } | null {
    const el = vpRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const W = r.width;
    const imgH = W / (aspectRef.current || 1.4);
    const v = viewRef.current;
    return {
      x: (clientX - r.left - v.x) / (v.scale * W),
      y: (clientY - r.top - v.y) / (v.scale * imgH),
    };
  }
  function pointInPolygon(x: number, y: number, poly: { x: number; y: number }[]): boolean {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function placeAllowed(x: number, y: number): boolean {
    if (x < 0 || x > 1 || y < 0 || y > 1) return false;
    if (placement?.polygon && placement.polygon.length > 2) return pointInPolygon(x, y, placement.polygon);
    if (placement?.region) {
      const g = placement.region;
      return x >= g.x0 && x <= g.x1 && y >= g.y0 && y <= g.y1;
    }
    return true;
  }
  function tryPlace(clientX: number, clientY: number) {
    if (!placement?.active) return;
    const n = clientToNorm(clientX, clientY);
    if (!n || !placeAllowed(n.x, n.y)) return; // ignore taps outside the allowed area
    placement.onPlace(clamp01(n.x), clamp01(n.y));
  }

  function onPointerDown(e: React.PointerEvent) {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    if (placement?.active) placeDown.current = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { d: dist(a, b), scale: viewRef.current.scale, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      drag.current = null;
    } else if (viewRef.current.scale > 1) {
      drag.current = { x: e.clientX, y: e.clientY, ox: viewRef.current.x, oy: viewRef.current.y };
      setDragging(true);
    }
  }
  function onPointerMove(e: React.PointerEvent) {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size >= 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const nd = dist(a, b);
      if (nd > 0) zoomAt(pinch.current.cx, pinch.current.cy, pinch.current.scale * (nd / pinch.current.d));
      return;
    }
    if (drag.current) {
      const d = drag.current;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      setView((v) => {
        const c = clampXY(d.ox + dx, d.oy + dy, v.scale);
        return { ...v, x: c.x, y: c.y };
      });
    }
  }
  function onPointerUp(e: React.PointerEvent) {
    // A tap (no meaningful drag) in placement mode drops the pin.
    if (placement?.active && placeDown.current) {
      if (dist({ x: e.clientX, y: e.clientY }, placeDown.current) < 6) tryPlace(e.clientX, e.clientY);
      placeDown.current = null;
    }
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (pointers.current.size === 0) {
      drag.current = null;
      setDragging(false);
    }
  }
  function zoomButton(mult: number) {
    const el = vpRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    zoomAt(r.left + r.width / 2, r.top + r.height / 2, viewRef.current.scale * mult);
  }
  function resetView() {
    setView({ scale: 1, x: 0, y: 0 });
  }
  function toggleLayer(name: string) {
    setHidden((prev) => {
      const next = new Set(prev);
      next.has(name) ? next.delete(name) : next.add(name);
      return next;
    });
  }
  function setAllLayers(show: boolean) {
    setHidden(show ? new Set() : new Set(layers.map((l) => l.name)));
  }

  return (
    <div
      ref={vpRef}
      className={`pd-viewport ${className}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      style={{ cursor: placement?.active ? "crosshair" : view.scale > 1 ? (dragging ? "grabbing" : "grab") : "default" }}
    >
      {/* Deep-zoom sharp overlay: native-res render of the visible window, shown
          under the (transparent) base image + pins so it stays crisp when zoomed. */}
      {src && sharpSrc && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={sharpSrc}
          alt=""
          draggable={false}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "fill", zIndex: 0 }}
        />
      )}
      {src ? (
        <>
          <div
            className="pd-stage"
            style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`, transformOrigin: "0 0", position: "relative", zIndex: 1 }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              alt={drawing.label}
              draggable={false}
              onLoad={(e) => {
                const im = e.currentTarget;
                if (im.naturalWidth && im.naturalHeight) {
                  aspectRef.current = im.naturalWidth / im.naturalHeight;
                  setAspect(aspectRef.current);
                }
                const el = vpRef.current;
                if (el) setBox({ w: el.clientWidth, h: el.clientHeight });
              }}
              style={{ width: "100%", display: "block", opacity: sharpSrc ? 0 : 1 }}
            />
          </div>

          {/* Overlays (regions, footprint polygons, pins, labels, placement) live
              OUTSIDE the CSS-scaled stage and are positioned in SCREEN PIXELS, so
              they always paint at native resolution. Drawing them inside the
              `scale()`-transformed stage made the browser rasterise them at base
              size then upscale — i.e. blur — while the image stayed crisp via its
              own re-render. */}
          {(() => {
            const W = box.w;
            if (!W) return null;
            const imgH = W / (aspectRef.current || 1.4);
            const px = (u: number, v: number) => ({ x: view.x + view.scale * u * W, y: view.y + view.scale * v * imgH });
            const polyHi = highlights.filter((h) => h.polygon && h.polygon.length > 2);
            const placePoly = !!(placement?.active && placement.polygon && placement.polygon.length > 2);
            return (
              <div className="pd-overlay" style={{ position: "absolute", inset: 0, overflow: "hidden", pointerEvents: "none", zIndex: 2 }}>
                {(polyHi.length > 0 || placePoly) && (
                  <svg width={W} height={box.h} style={{ position: "absolute", left: 0, top: 0, overflow: "hidden" }}>
                    {polyHi.map((h, i) => (
                      <polygon
                        key={h.id ?? `poly-${i}`}
                        className={`hl-poly ${h.variant === "room" ? "room" : "flat"} ${h.selected ? "target" : ""}`}
                        points={h.polygon!.map((p) => { const q = px(p.x, p.y); return `${q.x},${q.y}`; }).join(" ")}
                      />
                    ))}
                    {placePoly && (
                      <polygon
                        points={placement!.polygon!.map((p) => { const q = px(p.x, p.y); return `${q.x},${q.y}`; }).join(" ")}
                        style={{ fill: `${placement!.color}22`, stroke: placement!.color, strokeWidth: 2, strokeDasharray: "6 4" }}
                      />
                    )}
                  </svg>
                )}

                {highlights.map((h, i) => {
                  const target = !!h.selected; // the scanned/selected node
                  const annotated = annotateAll || target || highlights.length === 1;
                  const showLabel = annotated || labelMode === "always";
                  const interactive = !!(onHighlightClick && h.id);
                  const PinTag: any = interactive ? "button" : "div";
                  const fb = h.variant === "room" ? 0.07 : 0.1;
                  const reg = h.region ?? { x0: h.x_norm - fb / 2, y0: h.y_norm - fb / 2, x1: h.x_norm + fb / 2, y1: h.y_norm + fb / 2 };
                  const hasPoly = !!(h.polygon && h.polygon.length > 2);
                  const a = px(reg.x0, reg.y0);
                  const b = px(reg.x1, reg.y1);
                  const p = px(h.x_norm, h.y_norm);
                  return (
                    <div key={h.id ?? i}>
                      {annotated && !hasPoly && (
                        <div
                          className={`hl-region ${h.variant === "room" ? "room" : "flat"} ${target ? "target" : ""}`}
                          style={{ position: "absolute", left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y, borderWidth: target ? 2.5 : 1.5 }}
                        />
                      )}
                      <div style={{ position: "absolute", left: p.x, top: p.y }}>
                        <div className="hl-anchor" style={{ transform: "translate(-50%, -50%)" }}>
                          <PinTag
                            className={`pin-dot ${h.variant === "room" ? "room" : "flat"} ${target || highlights.length === 1 ? "prominent" : ""} ${interactive ? "clickable" : ""}`}
                            title={h.sublabel ? `${h.label} — ${h.sublabel}` : h.label}
                            style={{ pointerEvents: interactive ? "auto" : undefined, ...(h.color ? { background: h.color, boxShadow: `0 0 0 3px ${h.color}33` } : {}) }}
                            {...(interactive
                              ? {
                                  onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
                                  onClick: (e: React.MouseEvent) => {
                                    e.stopPropagation();
                                    onHighlightClick!(h.id!);
                                  },
                                }
                              : {})}
                          />
                          {showLabel && (
                            <div
                              className={`hl-label ${target ? "target" : ""}`}
                              style={h.color ? { background: h.color, color: "#0b0f14", borderColor: h.color } : undefined}
                            >
                              {h.label}
                              {h.sublabel && <span className="hl-sub">{h.sublabel}</span>}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}

                {/* Placement mode: allowed-area outline + draft pin (screen-space). */}
                {placement?.active && placement.region && !placePoly && (() => {
                  const a = px(placement.region.x0, placement.region.y0);
                  const b = px(placement.region.x1, placement.region.y1);
                  return (
                    <div style={{ position: "absolute", left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y, border: `2px dashed ${placement.color}`, background: `${placement.color}14` }} />
                  );
                })()}
                {placement?.active && placement.point && (() => {
                  const q = px(placement.point.x, placement.point.y);
                  return (
                    <div style={{ position: "absolute", left: q.x, top: q.y }}>
                      <div className="hl-anchor" style={{ transform: "translate(-50%, -50%)" }}>
                        <div className="pin-dot prominent" style={{ background: placement.color, boxShadow: `0 0 0 4px ${placement.color}44` }} />
                      </div>
                    </div>
                  );
                })()}
              </div>
            );
          })()}
        </>
      ) : (
        <div className="spinner">{isPdf ? "Loading drawing… large PDFs can take a few seconds" : "Loading image…"}</div>
      )}

      {/* Re-render badge: shown while the base raster (layer toggle / resolution)
          OR the deep-zoom crisp overlay is being prepared, so zooming a big PDF
          shows a loader instead of looking frozen / blurry with no feedback. */}
      {src && (busy || sharpBusy) && (
        <div className="pd-busy no-print">
          <span className="pd-busy-spin" /> {sharpBusy ? "Sharpening…" : "Rendering…"}
        </div>
      )}

      {src && (
        <div className="pd-zoom" onPointerDown={(e) => e.stopPropagation()}>
          <button className="btn secondary sm" onClick={() => zoomButton(1.3)} aria-label="Zoom in"><Icon name="plus" size={16} /></button>
          <button className="btn secondary sm" onClick={() => zoomButton(1 / 1.3)} aria-label="Zoom out"><Icon name="minus" size={16} /></button>
          <button
            className="btn ghost sm"
            onClick={resetView}
            disabled={view.scale === 1 && view.x === 0 && view.y === 0}
            aria-label="Reset zoom"
          >
            <Icon name="refresh" size={16} />
          </button>
        </div>
      )}

      {showLayerToggle && layers.length > 0 && (
        <div onPointerDown={(e) => e.stopPropagation()}>
          <button
            className="btn secondary sm no-print"
            style={{ position: "absolute", top: 10, right: 10, zIndex: 6, display: "inline-flex", alignItems: "center", gap: 6 }}
            onClick={() => setShowLayers((v) => !v)}
          >
            <Icon name="layers" size={15} /> Layers{busy ? " …" : ""}
          </button>
          {showLayers && (
            <div className="layers-float" style={{ top: 46 }}>
              <LayersPanel layers={layers} hidden={hidden} busy={busy} onToggle={toggleLayer} onAll={setAllLayers} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
