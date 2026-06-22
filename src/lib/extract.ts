"use client";

// ---------------------------------------------------------------------------
// Drawing analysis for the setup wizard. Turns a block's multi-page PDF into a
// Floor → Flat → Room tree using the positioned PDF text layer. Best-effort and
// admin-reviewable: confirmed feasible against the repo's real CAD drawings
// (Flat NN, Bedroom/Living/Dining/Kitchen/Bathroom/HWC labels + m² areas).
//
// Coordinate handling mirrors pdfmeta.ts: every text item is mapped through the
// page viewport (applying rotation/box offset) into normalised RENDERED-image
// space (0..1, top-down) — the same space the admin sees the raster in.
// ---------------------------------------------------------------------------

import type { PDFDocumentProxy } from "pdfjs-dist";
import type { ExtractedFloor, ExtractedFlat, ExtractedRoom } from "./types";

interface TextItem {
  str: string;
  x: number; // 0..1 left → right
  y: number; // 0..1 top → bottom (image space)
}

const FLOOR_WORDS: Record<string, number> = {
  basement: -1,
  "lower ground": -1,
  "lower-ground": -1,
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
  eleventh: 11,
  twelfth: 12,
};

// Ordinal numerals → floor index ("2nd Floor", "Level 03"). Ground = 0.
// Conservative: the ordinal SUFFIX (st/nd/rd/th) or the word "level" is required
// so a scale ("Floor 1:500") or a stray dimension is never read as a floor.
const ORDINAL = /\b(\d{1,2})(?:st|nd|rd|th)\s+floor\b/i;
const LEVEL = /\blevel\s*0*(\d{1,2})\b/i;

// Unit / area / flat tokens — kept permissive so spelling + spacing variants on
// real CAD sheets ("2B3P", "2 B 3 P", "44.44 m²", "44.44m2", "44 sqm") all read.
const UNIT_TYPE = /\b\d+\s*B\s*\d+\s*P\b/i; // "2B 3P"
// "44.44 m²" / "44 m2" / "44 sqm". No trailing \b — "²" is not a word char, so a
// boundary after it never matches; a negative lookahead instead guards "m2" from
// swallowing dimension codes like "m200".
const AREA = /\b\d+(?:\.\d+)?\s*(?:m²|sqm|sq\.?\s?m|m2)(?![0-9a-z])/i;
// Flat/apartment/unit/plot anchor at the start of a label token.
const FLAT_ANCHOR = /^(?:flat|apartment|apt|unit|plot|dwelling)\.?\s*([0-9]{1,3}[a-z]?)\b/i;

// Room labels as they appear on residential plans. Combined labels like
// "Living/Dinning/Kitchen" are common; spelling on these drawings varies.
const ROOM_RE =
  /\b(bed\s?room|bedroom|bed\b|living|dining|dinning|kitchen|lkd|kld|bathroom|shower|wc|en[-\s]?suite|ensuite|hall(?:way)?|landing|store|storage|hwc|cylinder|lounge|utility|study|cloak|dressing|balcony|terrace|wardrobe)\b/i;

// Words that never appear inside a clean room label but DO appear in the notes /
// title-block prose that happens to contain a room keyword (e.g. the disclaimer
// "...EFFECT LAYOUT AND KITCHEN DESIGN GRID SETTING OUT..."). Used to reject such
// fragments so they are not mistaken for rooms.
const ROOM_STOP =
  /\b(and|or|the|to|of|for|with|design|setting|layout|grid|works?|notes?|provide|all|must|shall|prior|plan|schedule|total|wall|door|window|min|max|fire|access|datum|point|protection)\b/i;

/** Read a page's text items in normalised image space (0..1, top-down). */
async function readItems(doc: PDFDocumentProxy, pageNo: number): Promise<TextItem[]> {
  const page = await doc.getPage(pageNo);
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  return tc.items
    .map((it: any) => {
      const [vx, vy] = vp.convertToViewportPoint(it.transform?.[4] ?? 0, it.transform?.[5] ?? 0);
      return { str: (it.str ?? "").trim(), x: vx / vp.width, y: vy / vp.height };
    })
    .filter((i: TextItem) => i.str.length > 0);
}

const dist2 = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

/** Nearest token matching `re` to a point, within `maxR` (normalised). */
function nearestMatch(items: TextItem[], at: TextItem, re: RegExp, maxR: number): string | null {
  let best: string | null = null;
  let bestD = maxR * maxR;
  for (const it of items) {
    const m = it.str.match(re);
    if (!m) continue;
    const d = dist2(it, at);
    if (d < bestD) {
      bestD = d;
      best = m[0].replace(/\s+/g, " ").trim();
    }
  }
  return best;
}

interface FlatAnchor {
  num: string; // raw label number, e.g. "04"
  key: string; // numeric merge key, e.g. "4"
  item: TextItem;
  inTable: boolean; // sits in a schedule-table column, not on the plan
}

/**
 * Detect schedule-/area-table flat anchors: a vertical column of many "Flat NN"
 * labels at near-constant x (the "Flat No | Unit Type | Area" table). Those rows
 * give clean unit-type/area data but their coordinates are NOT plan positions and
 * must not absorb room labels — so we flag them and keep using the plan anchors
 * for geometry. Returns the set of anchor indices that belong to a table column.
 */
function detectTableAnchors(anchors: FlatAnchor[]): Set<number> {
  const table = new Set<number>();
  const byX = anchors.map((a, i) => ({ x: a.item.x, y: a.item.y, i })).sort((p, q) => p.x - q.x);
  let i = 0;
  while (i < byX.length) {
    let j = i;
    // Greedily grow a column while x stays within a tight band of the first item.
    while (j + 1 < byX.length && byX[j + 1].x - byX[i].x <= 0.022) j++;
    const group = byX.slice(i, j + 1);
    if (group.length >= 6) {
      const ys = group.map((g) => g.y).sort((a, b) => a - b);
      const span = ys[ys.length - 1] - ys[0];
      // ≥6 flat labels stacked in a dead-straight vertical line spanning a real
      // height = a schedule table/legend, never a plan layout.
      if (span >= 0.06) for (const g of group) table.add(g.i);
    }
    i = j + 1;
  }
  return table;
}

/**
 * Analyse a single page into a floor record. `confident` is true when the floor
 * number was read from the page title (authoritative); the caller sequences the
 * rest. `floorNo` may be null when no number could be resolved.
 */
export async function extractFloorPlan(
  doc: PDFDocumentProxy,
  pageNo: number
): Promise<{ floorNo: number | null; floorLabel: string | null; confident: boolean; isResidential: boolean; flats: ExtractedFlat[] }> {
  let items: TextItem[];
  try {
    items = await readItems(doc, pageNo);
  } catch {
    return { floorNo: null, floorLabel: null, confident: false, isResidential: false, flats: [] };
  }

  const full = items.map((i) => i.str).join(" ").replace(/\s+/g, " ");

  // --- Floor + title --------------------------------------------------------
  const { floorNo, floorLabel, confident } = detectFloor(full);

  // --- Flats (anchors) ------------------------------------------------------
  const anchors: FlatAnchor[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    const m = it.str.match(FLAT_ANCHOR);
    if (!m) continue;
    const num = m[1];
    const key = numKey(num);
    // De-dupe repeated label fragments at near-identical positions.
    const dk = `${key}@${it.x.toFixed(2)},${it.y.toFixed(2)}`;
    if (seen.has(dk)) continue;
    seen.add(dk);
    anchors.push({ num, key, item: it, inTable: false });
  }
  const tableIdx = detectTableAnchors(anchors);
  anchors.forEach((a, i) => (a.inTable = tableIdx.has(i)));

  const isResidential = anchors.length > 0;

  // --- Rooms ----------------------------------------------------------------
  // A room is a short, label-like token matching ROOM_RE, rejecting the notes /
  // title-block prose that also contains these words (e.g. "AND KITCHEN DESIGN").
  const roomItems = items.filter((it) => looksLikeRoom(it.str));

  // Plan anchors carry geometry; collapse to one per flat number. When a number
  // has several plan instances (the real plan label plus a stray key/fire-plan
  // annotation), keep the one surrounded by its rooms — that is the true plan
  // position; a lone annotation near the title block has no rooms around it.
  const roomSupport = (a: FlatAnchor) =>
    roomItems.reduce((n, r) => n + (dist2(r, a.item) < 0.15 * 0.15 ? 1 : 0), 0);
  const planGroups = new Map<string, FlatAnchor[]>();
  for (const a of anchors) {
    if (a.inTable) continue;
    (planGroups.get(a.key) ?? planGroups.set(a.key, []).get(a.key)!).push(a);
  }
  const planByKey = new Map<string, FlatAnchor>();
  for (const [key, list] of planGroups) {
    planByKey.set(key, list.reduce((x, y) => (roomSupport(y) > roomSupport(x) ? y : x)));
  }
  // Flats that appear ONLY in the schedule table (no plan instance) still count.
  for (const a of anchors) {
    if (!planByKey.has(a.key)) planByKey.set(a.key, a);
  }

  const flats: ExtractedFlat[] = [];
  const flatByKey = new Map<string, ExtractedFlat>();
  for (const a of planByKey.values()) {
    // Harvest unit-type/area from any instance of this flat. The schedule table
    // is the authoritative source (each row pairs the flat with its TOTAL area +
    // unit type), so search its anchors first; the same-row token is the nearest
    // match. Plan-only flats (no table) fall back to the label-adjacent value.
    const sameNum = anchors
      .filter((x) => x.key === a.key)
      .sort((p, q) => Number(q.inTable) - Number(p.inTable));
    const f: ExtractedFlat = {
      flat_no: a.num,
      unit_type: firstNonNull(sameNum.map((x) => nearestMatch(items, x.item, UNIT_TYPE, 0.12))),
      area: firstNonNull(sameNum.map((x) => nearestMatch(items, x.item, AREA, 0.1))),
      x_norm: clamp01(a.item.x),
      y_norm: clamp01(a.item.y),
      rooms: [] as ExtractedRoom[],
    };
    flats.push(f);
    flatByKey.set(a.key, f);
  }

  // Assign each room to its nearest PLAN flat anchor (table anchors excluded, so
  // a flat can no longer absorb a neighbour's rooms through the dense table
  // column). A generous radius keeps real rooms; far note-fragments are dropped.
  const planAnchors = [...planByKey.values()].filter((a) => !a.inTable);
  const assignTargets = planAnchors.length ? planAnchors : [...planByKey.values()];
  for (const r of roomItems) {
    let best: FlatAnchor | null = null;
    let bestD = 0.18 * 0.18; // max assignment radius (normalised)
    for (const a of assignTargets) {
      const d = dist2(r, a.item);
      if (d < bestD) {
        bestD = d;
        best = a;
      }
    }
    if (!best) continue;
    flatByKey.get(best.key)!.rooms.push({
      name: cleanRoomName(r.str),
      area: nearestMatch(items, r, AREA, 0.06),
      x_norm: clamp01(r.x),
      y_norm: clamp01(r.y),
    });
  }

  // Drop duplicate room labels within a flat (same name + close position).
  for (const f of flats) f.rooms = dedupeRooms(f.rooms);

  // Collapse any remaining duplicate flat numbers (e.g. plan + stray annotation).
  return { floorNo, floorLabel, confident, isResidential, flats: mergeFlats(flats) };
}

/** First non-null value in a list (preserves "best" tabular harvest order). */
function firstNonNull(vals: (string | null)[]): string | null {
  for (const v of vals) if (v) return v;
  return null;
}

/** Numeric merge key for a flat number: "04" and "4" collapse to "4". */
function numKey(raw: string): string {
  const n = parseInt(raw, 10);
  return Number.isFinite(n) ? String(n) + raw.replace(/^\d+/, "") /* keep suffix letter */ : raw.toLowerCase();
}

/** Choose the nicer of two display forms for the same flat number (prefer the
 *  zero-padded two-digit form that matches the rest of the schedule). */
function betterFlatNo(a: string, b: string): string {
  if (a === b) return a;
  const score = (s: string) => (/^\d{2}$/.test(s) ? 2 : /^\d+$/.test(s) ? 1 : 0);
  return score(b) > score(a) ? b : a;
}

/** Detect floor number + label from the page's text (title-block authoritative).
 *  Handles "Proposed Second Floor Plan", "GROUND FLOOR PLAN", "2nd Floor",
 *  "Level 03", roof/mezzanine/penthouse. `confident` = a number was resolved. */
function detectFloor(full: string): { floorNo: number | null; floorLabel: string | null; confident: boolean } {
  // 1. "[Proposed] <word> Floor Plan" — the primary CAD title.
  const titleMatch = full.match(/(?:proposed\s+)?([a-z][a-z ]*?)\s+floor\s+plan/i);
  if (titleMatch) {
    const word = titleMatch[1].replace(/\s+/g, " ").trim().toLowerCase();
    const no = resolveFloorWord(word);
    if (no !== null) {
      return { floorNo: no, floorLabel: `${titleCase(word)} Floor`, confident: true };
    }
    // An ordinal hiding in the title word, e.g. "2nd".
    const ord = word.match(/^(\d{1,2})(?:st|nd|rd|th)?$/);
    if (ord) return { floorNo: parseInt(ord[1], 10), floorLabel: `${titleCase(word)} Floor`, confident: true };
  }
  // 2. "Mezzanine" / "Penthouse" plans (named, sequence-resolved level).
  if (/\bmezzanine\b/i.test(full)) return { floorNo: null, floorLabel: "Mezzanine", confident: false };
  if (/\bpenthouse\b/i.test(full)) return { floorNo: null, floorLabel: "Penthouse", confident: false };
  // 3. "Roof Plan".
  if (/roof\s+plan/i.test(full)) return { floorNo: null, floorLabel: "Roof", confident: false };
  // 4. "2nd Floor" / "Level 03" anywhere (less specific than a plan title).
  const ord = full.match(ORDINAL);
  if (ord) {
    const n = parseInt(ord[1], 10);
    return { floorNo: n, floorLabel: `${ordinalLabel(n)} Floor`, confident: true };
  }
  const lvl = full.match(LEVEL);
  if (lvl) {
    const n = parseInt(lvl[1], 10);
    return { floorNo: n, floorLabel: `Level ${n}`, confident: true };
  }
  return { floorNo: null, floorLabel: null, confident: false };
}

function titleCase(s: string): string {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}
function ordinalLabel(n: number): string {
  const names = ["Ground", "First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth", "Ninth", "Tenth"];
  return names[n] ?? `${n}th`;
}

/** A short token is a room label if it matches ROOM_RE and is free of the
 *  prose/markup that flags a notes sentence rather than a room caption. */
function looksLikeRoom(s: string): boolean {
  if (s.length > 30 || s.length < 2) return false;
  if (!ROOM_RE.test(s)) return false;
  if (/[.:]/.test(s)) return false;
  if (ROOM_STOP.test(s)) return false;
  return true;
}

/**
 * Merge flats that share a flat number (within a floor, or across drawings of
 * the same floor): union their rooms, take the first unit_type/area found, and
 * anchor the flat at the position of the richest instance (most rooms).
 */
function mergeFlats(flats: ExtractedFlat[]): ExtractedFlat[] {
  // Track each merged flat's anchoring room-count separately, so the position is
  // taken from the genuinely richest instance (comparing against the pre-merge
  // count, not the just-unioned total).
  const byNo = new Map<string, ExtractedFlat & { _rc: number }>();
  for (const f of flats) {
    const k = numKey(f.flat_no);
    const prev = byNo.get(k);
    if (!prev) {
      byNo.set(k, { ...f, rooms: [...f.rooms], _rc: f.rooms.length });
      continue;
    }
    const curCount = f.rooms.length;
    prev.rooms = dedupeRooms([...prev.rooms, ...f.rooms]);
    prev.flat_no = betterFlatNo(prev.flat_no, f.flat_no);
    prev.unit_type = prev.unit_type ?? f.unit_type;
    prev.area = prev.area ?? f.area;
    // Anchor at whichever instance carried more rooms (its true plan position).
    if (curCount > prev._rc) {
      prev.x_norm = f.x_norm;
      prev.y_norm = f.y_norm;
      prev._rc = curCount;
    }
  }
  return [...byNo.values()]
    .map(({ _rc, ...f }) => f)
    .sort((a, b) => (parseInt(a.flat_no, 10) || 0) - (parseInt(b.flat_no, 10) || 0));
}

/**
 * Aggregate several drawings of one block into a single floor list. Uploading
 * multiple sheets (e.g. a building-regs set that labels rooms + a planning set
 * that labels more flats/areas) gives a more complete block. Floors are merged
 * by floor number; flats/rooms are unioned and de-duped; each floor keeps the
 * drawing instance with the richest plan as its viewable source.
 */
export function mergeFloorSets(parts: { drawingId: string | null; floors: ExtractedFloor[] }[]): ExtractedFloor[] {
  // Tag every floor with its source drawing, then group by floor number.
  const tagged: ExtractedFloor[] = parts.flatMap((p) =>
    p.floors.map((f) => ({ ...f, drawing_id: p.drawingId }))
  );
  const byFloor = new Map<number, ExtractedFloor[]>();
  for (const f of tagged) {
    const arr = byFloor.get(f.floor_no) ?? [];
    arr.push(f);
    byFloor.set(f.floor_no, arr);
  }

  const merged: ExtractedFloor[] = [];
  for (const [floorNo, group] of byFloor) {
    // Representative instance = the richest PLAN (most rooms, then most flats).
    // Its drawing is the one we display, so flat/room POSITIONS must come from it
    // — order it first so mergeFlats anchors on it (a no-room planning sheet can
    // still contribute unit-type/area, which are position-independent).
    const richness = (g: ExtractedFloor) =>
      g.flats.reduce((s, f) => s + f.rooms.length, 0) * 1000 + g.flats.length;
    const rep = group.reduce((a, b) => (richness(b) > richness(a) ? b : a));
    const ordered = [rep, ...group.filter((g) => g !== rep)];
    const flats = mergeFlats(ordered.flatMap((g) => g.flats));
    merged.push({
      floor_no: floorNo,
      label: rep.label || `Floor ${floorNo}`,
      page_no: rep.page_no,
      is_residential: group.some((g) => g.is_residential),
      flats,
      drawing_id: rep.drawing_id ?? null,
    });
  }
  return merged.sort((a, b) => a.floor_no - b.floor_no);
}

/**
 * Analyse a whole block PDF into an ordered list of floors, resolving floor
 * numbers (detected where stated, otherwise sequenced by page) and avoiding
 * collisions. One page = one floor.
 */
export async function extractBlockTree(doc: PDFDocumentProxy): Promise<ExtractedFloor[]> {
  const pages: Array<Awaited<ReturnType<typeof extractFloorPlan>> & { page_no: number }> = [];
  for (let p = 1; p <= doc.numPages; p++) {
    pages.push({ ...(await extractFloorPlan(doc, p)), page_no: p });
  }

  // Two-pass numbering so a TITLE-detected floor number is authoritative and can
  // never be stolen by an untitled page (e.g. a site/parking plan or a roof). The
  // old single greedy pass let page 1 grab slot 0, shifting every real floor and
  // corrupting the cross-set merge that groups floors by number.
  const assigned = new Map<number, number>(); // page index → floor_no
  const used = new Set<number>();
  // Pass 1: confident (title-read) floors claim their detected number; on the
  // rare collision of two confident pages, the first keeps it.
  pages.forEach((pg, i) => {
    if (pg.confident && pg.floorNo !== null && !used.has(pg.floorNo)) {
      assigned.set(i, pg.floorNo);
      used.add(pg.floorNo);
    }
  });
  // Pass 2: everything else takes its own free guess if available, else the
  // lowest free non-negative slot — in page order, so untitled sheets stack
  // above the real floors instead of colliding with them.
  let next = 0;
  pages.forEach((pg, i) => {
    if (assigned.has(i)) return;
    let n = pg.floorNo !== null && !used.has(pg.floorNo) ? pg.floorNo : -1;
    if (n < 0) {
      while (used.has(next)) next++;
      n = next;
    }
    assigned.set(i, n);
    used.add(n);
  });

  const floors: ExtractedFloor[] = pages.map((pg, i) => {
    const floorNo = assigned.get(i)!;
    return {
      floor_no: floorNo,
      label: pg.floorLabel || (pg.isResidential ? `Floor ${floorNo}` : `Drawing (page ${pg.page_no})`),
      page_no: pg.page_no,
      is_residential: pg.isResidential,
      flats: pg.flats,
    };
  });
  return floors.sort((a, b) => a.floor_no - b.floor_no);
}

function resolveFloorWord(word: string): number | null {
  if (word in FLOOR_WORDS) return FLOOR_WORDS[word];
  for (const w of Object.keys(FLOOR_WORDS)) if (word.includes(w)) return FLOOR_WORDS[w];
  return null;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function cleanRoomName(s: string): string {
  return s
    .replace(/\s+/g, " ")
    .replace(/dinning/gi, "Dining")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function dedupeRooms(rooms: ExtractedRoom[]): ExtractedRoom[] {
  const out: ExtractedRoom[] = [];
  for (const r of rooms) {
    const dup = out.some(
      (o) => o.name.toLowerCase() === r.name.toLowerCase() && Math.abs(o.x_norm - r.x_norm) < 0.02 && Math.abs(o.y_norm - r.y_norm) < 0.02
    );
    if (!dup) out.push(r);
  }
  return out;
}
