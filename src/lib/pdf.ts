"use client";

// Client-side PDF helpers built on pdf.js. Used to (a) split a multi-page PDF
// into per-page Drawings on upload (spec §5.1) and (b) render a page as the
// annotation/scan canvas background.
import * as pdfjs from "pdfjs-dist";

let configured = false;
function configure() {
  if (configured) return;
  // Worker is copied to /public on setup so it works offline.
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  configured = true;
}

export async function loadPdf(src: string | ArrayBuffer) {
  configure();
  const doc = await pdfjs.getDocument(src).promise;
  return doc;
}

// Cache loaded documents by URL so a multi-page file (e.g. one PDF used for
// several floors) is fetched + parsed once, not once per page.
const docCache = new Map<string, Promise<pdfjs.PDFDocumentProxy>>();

export function loadPdfCached(url: string): Promise<pdfjs.PDFDocumentProxy> {
  configure();
  let p = docCache.get(url);
  if (!p) {
    p = pdfjs.getDocument(url).promise;
    docCache.set(url, p);
  }
  return p;
}

// A toggleable CAD layer (PDF Optional Content Group). Names can repeat across
// many group ids — we dedupe by name (one checkbox per name) so a single toggle
// matches the native PDF viewer, where "A-FURNITURE" appears once.
export interface PdfLayer {
  name: string;
  ids: string[];
  visible: boolean; // the layer's default visibility in the PDF
}

/** List the PDF's CAD layers (OCGs), deduped by display name, in document
 *  order, with each layer's default visibility (so the UI starts matching the
 *  native viewer — some layers ship switched off). */
export async function getPdfLayers(doc: pdfjs.PDFDocumentProxy): Promise<PdfLayer[]> {
  try {
    const cfg = await doc.getOptionalContentConfig();
    const groups = cfg.getGroups?.();
    if (!groups) return [];
    const byName = new Map<string, { ids: string[]; visible: boolean }>();
    for (const id of Object.keys(groups)) {
      const g = (groups as any)[id];
      const name = String(g?.name ?? id).trim() || id;
      const entry = byName.get(name) ?? { ids: [], visible: false };
      entry.ids.push(id);
      // A name is "visible" if any of its underlying groups is visible.
      if (g?.visible !== false) entry.visible = true;
      byName.set(name, entry);
    }
    return [...byName].map(([name, e]) => ({ name, ids: e.ids, visible: e.visible }));
  } catch {
    return [];
  }
}

// Tuning knobs for the render path.
export interface RenderOpts {
  /** Cancel the (potentially expensive) render when superseded, e.g. on a newer
   *  zoom — frees the CPU instead of letting stale renders run to completion. */
  signal?: AbortSignal;
  /** Return a blob: object URL via async canvas.toBlob (no slow synchronous
   *  base64 encode + no 33% size inflation). Caller MUST revokeObjectURL it. */
  objectUrl?: boolean;
}

/** Encode a canvas to a URL. `objectUrl` uses async toBlob (fast, off the main
 *  thread); otherwise a data: URL. */
async function canvasToUrl(canvas: HTMLCanvasElement, objectUrl?: boolean): Promise<string> {
  if (objectUrl && typeof canvas.toBlob === "function") {
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
    if (blob) return URL.createObjectURL(blob);
  }
  return canvas.toDataURL("image/png");
}

/** Run a pdf.js render task, cancelling it if `signal` aborts. Rejects with the
 *  cancellation error so the caller can ignore superseded renders. */
async function runRender(task: pdfjs.RenderTask, signal?: AbortSignal): Promise<void> {
  if (signal) {
    if (signal.aborted) task.cancel();
    else signal.addEventListener("abort", () => task.cancel(), { once: true });
  }
  await task.promise;
}

/** Render one page to an image URL at the given target width. Pass
 *  `hiddenLayers` (a set of OCG layer NAMES) to render with those CAD layers
 *  switched off — the rest stay visible. */
export async function renderPageToDataUrl(
  doc: pdfjs.PDFDocumentProxy,
  pageNo: number,
  targetWidth = 1200,
  hiddenLayers?: Set<string>,
  opts: RenderOpts = {}
): Promise<{ dataUrl: string; width: number; height: number; hasText: boolean }> {
  const page = await doc.getPage(pageNo);
  const baseViewport = page.getViewport({ scale: 1 });
  const scale = targetWidth / baseViewport.width;
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext("2d")!;

  // Apply layer visibility when a set is supplied (even if empty → force every
  // layer visible, so "Show all" is deterministic). We restore the config
  // afterwards so the shared cached document stays clean for other renders
  // (thumbnails, footprint extraction) that pass no set and expect the PDF's
  // default visibility.
  let cfg: any;
  let optionalContentConfigPromise: Promise<any> | undefined;
  if (hiddenLayers) {
    try {
      cfg = await doc.getOptionalContentConfig();
      const groups = cfg.getGroups?.();
      if (groups) {
        for (const id of Object.keys(groups)) {
          const name = String((groups as any)[id]?.name ?? id).trim() || id;
          cfg.setVisibility(id, !hiddenLayers.has(name));
        }
        optionalContentConfigPromise = Promise.resolve(cfg);
      }
    } catch {
      /* no OCG support — render normally */
    }
  }

  try {
    await runRender(page.render({ canvasContext: ctx, viewport, optionalContentConfigPromise }), opts.signal);
  } finally {
    // Always restore default visibility — even if the render was cancelled — so
    // the shared cached document isn't left with layers hidden.
    if (cfg) {
      try {
        const groups = cfg.getGroups?.();
        if (groups) for (const id of Object.keys(groups)) cfg.setVisibility(id, true);
      } catch {
        /* ignore */
      }
    }
  }

  // Best-effort detection of a usable text layer (drives §5.2 prefill hint).
  let hasText = false;
  try {
    const tc = await page.getTextContent();
    hasText = tc.items.length > 3;
  } catch {
    hasText = false;
  }

  const dataUrl = await canvasToUrl(canvas, opts.objectUrl);
  return { dataUrl, width: canvas.width, height: canvas.height, hasText };
}

/** Render only a normalised sub-rect of a page at `targetWidth` px (deep-zoom).
 *  Lets the viewer stay crisp at any zoom without rasterising the whole page at
 *  huge resolution — we just render the visible window. */
export async function renderPageRegionToDataUrl(
  doc: pdfjs.PDFDocumentProxy,
  pageNo: number,
  region: { x0: number; y0: number; x1: number; y1: number },
  targetWidth = 1400,
  hiddenLayers?: Set<string>,
  opts: RenderOpts = {}
): Promise<{ dataUrl: string; width: number; height: number }> {
  const page = await doc.getPage(pageNo);
  const base = page.getViewport({ scale: 1 });
  const cropWn = Math.max(0.005, region.x1 - region.x0);
  const cropHn = Math.max(0.005, region.y1 - region.y0);
  // Cap high so the visible window stays crisp at deep zoom; the canvas-size cap
  // below bounds the actual render cost regardless.
  const scale = Math.min(200, targetWidth / (cropWn * base.width));
  const vp = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.min(4096, Math.round(cropWn * vp.width)));
  canvas.height = Math.max(1, Math.min(4096, Math.round(cropHn * vp.height)));
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  let cfg: any;
  let optionalContentConfigPromise: Promise<any> | undefined;
  if (hiddenLayers) {
    try {
      cfg = await doc.getOptionalContentConfig();
      const groups = cfg.getGroups?.();
      if (groups) {
        for (const id of Object.keys(groups)) {
          const name = String((groups as any)[id]?.name ?? id).trim() || id;
          cfg.setVisibility(id, !hiddenLayers.has(name));
        }
        optionalContentConfigPromise = Promise.resolve(cfg);
      }
    } catch {
      /* no OCG support */
    }
  }

  // Shift the page so the crop's top-left lands at the canvas origin.
  const transform = [1, 0, 0, 1, -region.x0 * vp.width, -region.y0 * vp.height];
  try {
    await runRender(page.render({ canvasContext: ctx, viewport: vp, transform, optionalContentConfigPromise }), opts.signal);
  } finally {
    if (cfg) {
      try {
        const groups = cfg.getGroups?.();
        if (groups) for (const id of Object.keys(groups)) cfg.setVisibility(id, true);
      } catch {
        /* ignore */
      }
    }
  }
  const dataUrl = await canvasToUrl(canvas, opts.objectUrl);
  return { dataUrl, width: canvas.width, height: canvas.height };
}

/** Pull a short text snippet from a page for best-effort field prefill (§5.2). */
export async function extractPageText(doc: pdfjs.PDFDocumentProxy, pageNo: number): Promise<string> {
  try {
    const page = await doc.getPage(pageNo);
    const tc = await page.getTextContent();
    return tc.items
      .map((i: any) => ("str" in i ? i.str : ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  } catch {
    return "";
  }
}
