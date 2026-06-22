"use client";

// ---------------------------------------------------------------------------
// Positional metadata extraction from a drawing's PDF text layer (spec §5.2
// "best-effort prefill"). Reads the title block (floor, site name + address)
// and the positioned flat labels, so that:
//   • uploads can auto-assign the floor number per page, and
//   • dropping a pin can prefill the nearest flat + site/floor details.
// Everything is best-effort and the admin can override.
// ---------------------------------------------------------------------------

import type { PDFDocumentProxy } from "pdfjs-dist";

export interface FlatLabel {
  label: string; // "Flat 42"
  num: string; // "42"
  unit?: string; // "1B 1P" if found nearby
  x_norm: number; // 0..1 (left→right)
  y_norm: number; // 0..1 (top→bottom)
}

export interface PageMeta {
  floorNo: number | null;
  floorLabel: string | null; // "Second Floor"
  drawingTitle: string | null; // "Proposed Second Floor Plan"
  siteName: string | null; // "Glassworks 2"
  siteLocation: string | null; // full address incl. postcode
  flats: FlatLabel[];
}

interface TextItem {
  str: string;
  x: number;
  y: number;
}

const FLOOR_WORDS: Record<string, number> = {
  basement: -1,
  "lower ground": -1,
  ground: 0,
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
};

const UK_POSTCODE = /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/;
const UNIT_TYPE = /^\d+\s*B\s*\d+\s*P$/i; // e.g. "2B 3P", "1B 1P"
// Flat/apartment/unit/plot anchor at the start of a label (mirrors extract.ts).
const FLAT_ANCHOR = /^(?:flat|apartment|apt|unit|plot|dwelling)\.?\s*([0-9]{1,3}[a-z]?)\b/i;

/** Numeric merge key so "04" and "4" collapse to one flat. */
function flatKey(raw: string): string {
  const n = parseInt(raw, 10);
  return Number.isFinite(n) ? String(n) + raw.replace(/^\d+/, "") : raw.toLowerCase();
}

/**
 * Flag flat anchors that sit in a schedule-/area-table column (≥6 "Flat NN"
 * labels stacked at a near-constant x). Those rows give clean unit-type data but
 * are NOT plan positions — keeping them would cluster every pin on the title
 * block. Returns the set of anchor indices belonging to a table column.
 */
function detectTableAnchors(anchors: { x: number; y: number }[]): Set<number> {
  const table = new Set<number>();
  const byX = anchors.map((a, i) => ({ x: a.x, y: a.y, i })).sort((p, q) => p.x - q.x);
  let i = 0;
  while (i < byX.length) {
    let j = i;
    while (j + 1 < byX.length && byX[j + 1].x - byX[i].x <= 0.022) j++;
    const group = byX.slice(i, j + 1);
    if (group.length >= 6) {
      const ys = group.map((g) => g.y).sort((a, b) => a - b);
      if (ys[ys.length - 1] - ys[0] >= 0.06) for (const g of group) table.add(g.i);
    }
    i = j + 1;
  }
  return table;
}

function floorFromLabel(label: string): number | null {
  const key = label.trim().toLowerCase();
  if (key in FLOOR_WORDS) return FLOOR_WORDS[key];
  // tolerate "lower ground" etc. embedded
  for (const w of Object.keys(FLOOR_WORDS)) {
    if (key.includes(w)) return FLOOR_WORDS[w];
  }
  return null;
}

export async function extractPageMeta(
  doc: PDFDocumentProxy,
  pageNo: number
): Promise<PageMeta> {
  const empty: PageMeta = {
    floorNo: null,
    floorLabel: null,
    drawingTitle: null,
    siteName: null,
    siteLocation: null,
    flats: [],
  };
  let page;
  try {
    page = await doc.getPage(pageNo);
  } catch {
    return empty;
  }
  const vp = page.getViewport({ scale: 1 });
  // Work in normalised RENDERED-image space (0..1). Every text coordinate is
  // mapped through the page viewport with convertToViewportPoint, which applies
  // the page rotation + box offset — exactly the transform the raster the admin
  // pins on uses. These CAD sheets are rotated 270°, so the raw PDF coordinates
  // do NOT line up with the rendered drawing; only this mapping reconciles them
  // (without it, nearest-flat prefill matched the wrong unit). We store y in a
  // y-up convention (1 = top) so the downstream title-block geometry below,
  // which assumes PDF-style y-up, keeps working unchanged with W = H = 1.
  const W = 1;
  const H = 1;
  const tc = await page.getTextContent();

  const items: TextItem[] = tc.items
    .map((it: any) => {
      const [vx, vy] = vp.convertToViewportPoint(it.transform?.[4] ?? 0, it.transform?.[5] ?? 0);
      return {
        str: (it.str ?? "").trim(),
        x: vx / vp.width, // 0..1 left → right
        y: 1 - vy / vp.height, // 0..1 bottom → top (y-up)
      };
    })
    .filter((i: TextItem) => i.str.length > 0);

  const norm = (x: number, y: number) => ({ x: x / W, y: (H - y) / H });
  const full = items.map((i) => i.str).join(" ").replace(/\s+/g, " ");

  // --- Floor + drawing title ---
  let floorLabel: string | null = null;
  let drawingTitle: string | null = null;
  let floorNo: number | null = null;
  // "Proposed" is optional so "GROUND FLOOR PLAN" titles (no "Proposed") read too.
  const titleMatch = full.match(/(?:proposed\s+)?([a-z][a-z ]*?)\s+floor\s+plan/i);
  if (titleMatch) {
    floorLabel = titleMatch[1].replace(/\s+/g, " ").trim();
    const titleCased = floorLabel.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
    drawingTitle = `Proposed ${titleCased} Floor Plan`;
    floorNo = floorFromLabel(floorLabel);
  }

  // --- Site name + address (title block, located by postcode) ---
  let siteName: string | null = null;
  let siteLocation: string | null = null;
  const pcItem = items.find((i) => UK_POSTCODE.test(i.str));
  if (pcItem) {
    // The address is the run of short, label-free lines directly above (and
    // including) the postcode line, in the same column. Walk upward from the
    // postcode and stop at the first big vertical gap, label (contains ":"),
    // or long sentence — this avoids sweeping in the "Project:" label or the
    // NOTES disclaimer that sit nearby.
    const colTol = 0.04 * W;
    const column = items
      .filter((i) => Math.abs(i.x - pcItem.x) < colTol && i.y >= pcItem.y - 0.003)
      .sort((a, b) => a.y - b.y); // bottom (postcode) first, then upward

    const block: TextItem[] = [];
    let prevY: number | null = null;
    for (const it of column) {
      if (prevY !== null && it.y - prevY > 0.028 * H) break; // gap → end of block
      const s = it.str.trim();
      const looksLikeNoise = s.includes(":") || s.length > 48 || /\b(the|are|shall|works|requirements|standards|regulations|dimensions)\b/i.test(s);
      if (looksLikeNoise) {
        if (block.length === 0) continue; // skip leading noise before the block
        break;
      }
      block.push(it);
      prevY = it.y;
    }

    const lines = block
      .sort((a, b) => b.y - a.y) // top line first
      .map((i) => i.str.replace(/,\s*$/, "").trim())
      .filter(Boolean);
    const dedup = lines.filter((l, idx) => l !== lines[idx - 1]);
    if (dedup.length) {
      siteLocation = dedup.join(", ");
      siteName = dedup[0] || null;
    }
  }

  // --- Flat labels with positions ---
  const units = items.filter((i) => UNIT_TYPE.test(i.str.replace(/\s+/g, " ")));
  // Parse every flat anchor, then drop the schedule-table column so only true
  // plan positions remain. Without this, the dense table cluster pulled
  // pin-prefill onto the title block.
  const rawAnchors: { num: string; key: string; x: number; y: number }[] = [];
  const seenPos = new Set<string>();
  for (const it of items) {
    const m = it.str.match(FLAT_ANCHOR);
    if (!m) continue;
    const key = flatKey(m[1]);
    const dk = `${key}@${it.x.toFixed(2)},${it.y.toFixed(2)}`;
    if (seenPos.has(dk)) continue;
    seenPos.add(dk);
    rawAnchors.push({ num: m[1], key, x: it.x, y: it.y });
  }
  const tableIdx = detectTableAnchors(rawAnchors);
  const planAnchors = rawAnchors.filter((_, i) => !tableIdx.has(i));
  // Keep every plan anchor (nearest-flat prefill stays robust when a number has
  // a stray annotation as well as its real plan label). For numbers that appear
  // ONLY in the table, add one table instance back so the flat is still listed.
  const planKeys = new Set(planAnchors.map((a) => a.key));
  const fallback: typeof rawAnchors = [];
  const seenFb = new Set<string>();
  for (const a of rawAnchors) {
    if (planKeys.has(a.key) || seenFb.has(a.key)) continue;
    seenFb.add(a.key);
    fallback.push(a);
  }
  const finalAnchors = [...planAnchors, ...fallback];

  const flats: FlatLabel[] = [];
  for (const a of finalAnchors) {
    const n = norm(a.x, a.y);
    // nearest unit-type token to ANY instance of this flat number — the schedule
    // table row carries the clean unit type even when the plan label does not.
    const sameNum = rawAnchors.filter((r) => r.key === a.key);
    let unit: string | undefined;
    let best = Infinity;
    for (const u of units) {
      for (const r of sameNum) {
        const d = (u.x - r.x) ** 2 + (u.y - r.y) ** 2;
        if (d < best && d < (0.06 * W) ** 2 + (0.06 * H) ** 2) {
          best = d;
          unit = u.str.replace(/\s+/g, " ").toUpperCase();
        }
      }
    }
    flats.push({ label: `Flat ${a.num}`, num: a.num, unit, x_norm: n.x, y_norm: n.y });
  }

  return { floorNo, floorLabel, drawingTitle, siteName, siteLocation, flats };
}

/** Nearest flat label to a normalised pin position. */
export function nearestFlat(flats: FlatLabel[], x: number, y: number): FlatLabel | null {
  let best: FlatLabel | null = null;
  let bestD = Infinity;
  for (const f of flats) {
    const d = (f.x_norm - x) ** 2 + (f.y_norm - y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = f;
    }
  }
  return best;
}
