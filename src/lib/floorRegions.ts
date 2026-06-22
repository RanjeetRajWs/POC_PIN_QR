"use client";

// ---------------------------------------------------------------------------
// Derive a flat's / room's true footprint polygon from the CAD wall layers.
//   • flat  → flood-fill bounded by PARTY + external/structural walls
//   • room  → flood-fill bounded by PARTY + STUD walls
// Render only those layers, grid them (reusing floorplan.ts), seal door gaps,
// label connected free-space components, map each unit's label point to its
// component, then trace the component outline into a normalised polygon.
// Best-effort: returns null for a unit when the region looks wrong (leaked /
// merged / off a wall) so the caller can fall back to a bounding box.
// ---------------------------------------------------------------------------

import { renderPdfPageFiltered, extractWallMap } from "./floorplan";

export interface Pt {
  x: number;
  y: number;
}
export interface RegionSeed {
  id: string;
  x_norm: number;
  y_norm: number;
}
export type RegionMode = "flat" | "room";

const COLS = 240; // grid resolution
const SEAL = 3; // wall dilation (cells) to close ~door-width gaps
const MAX_FRAC = 0.35; // a region bigger than this fraction of the floor = leaked

// Boundary layers for a flat's footprint: party / main / external / structural
// walls. "external" must be qualified by "wall" so construction guides such as
// "000-EXTERNAL SETTING OUT" are not mistaken for a wall and leaked into the
// flood-fill. Room footprints additionally use stud walls + partitions.
const FLAT_WALLS = /party\s*wall|external\s*wall|structural|main\s*wall|\bcore\b/i;
const ROOM_EXTRA = /stud\s*wall|partition/i;
// Never treat setting-out / centreline / dimension guides as walls — they offset
// from the real wall and fragment the region.
const REGION_EXCLUDE = /set(?:ting)?\s*out|centre[\s-]?line|center[\s-]?line|\bcl\b|\bdim\b|hatch|fill/i;
const layerFilter = (mode: RegionMode) => (name: string) => {
  if (REGION_EXCLUDE.test(name)) return false;
  return FLAT_WALLS.test(name) || (mode === "room" && ROOM_EXTRA.test(name));
};

interface Grid {
  cols: number;
  rows: number;
  labels: Int32Array; // component id per free cell, -1 for wall
  sizes: number[]; // cell count per component
  total: number;
}

const gridCache = new Map<string, Promise<Grid | null>>();

/** Grow wall cells by `r` cells (4-connectivity) to seal doorway gaps. */
function dilate(cells: Uint8Array, cols: number, rows: number, r: number): Uint8Array {
  let cur = cells;
  for (let pass = 0; pass < r; pass++) {
    const nxt = new Uint8Array(cur.length);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        if (cur[i]) {
          nxt[i] = 1;
          continue;
        }
        if (
          (x > 0 && cur[i - 1]) ||
          (x < cols - 1 && cur[i + 1]) ||
          (y > 0 && cur[i - cols]) ||
          (y < rows - 1 && cur[i + cols])
        ) {
          nxt[i] = 1;
        }
      }
    }
    cur = nxt;
  }
  return cur;
}

async function computeGrid(
  drawing: { file_url: string; file_type: "pdf" | "image"; page_no: number },
  mode: RegionMode
): Promise<Grid | null> {
  if (drawing.file_type !== "pdf") return null;
  let canvas: HTMLCanvasElement;
  let usedLayers: boolean;
  try {
    ({ canvas, usedLayers } = await renderPdfPageFiltered(drawing, 1500, layerFilter(mode)));
  } catch {
    return null;
  }
  if (!usedLayers) return null; // the wall layers aren't in this PDF

  const wm = extractWallMap(canvas, COLS, { lineArt: true, denoise: false });
  const { cols, rows } = wm;
  const walls = dilate(wm.cells, cols, rows, SEAL);

  const labels = new Int32Array(cols * rows).fill(-1);
  const sizes: number[] = [];
  const stack: number[] = [];
  let next = 0;
  for (let i = 0; i < labels.length; i++) {
    if (walls[i] || labels[i] !== -1) continue;
    let size = 0;
    stack.length = 0;
    stack.push(i);
    labels[i] = next;
    while (stack.length) {
      const c = stack.pop()!;
      size++;
      const r = (c / cols) | 0;
      const x = c % cols;
      if (x > 0 && !walls[c - 1] && labels[c - 1] === -1) (labels[c - 1] = next), stack.push(c - 1);
      if (x < cols - 1 && !walls[c + 1] && labels[c + 1] === -1) (labels[c + 1] = next), stack.push(c + 1);
      if (r > 0 && !walls[c - cols] && labels[c - cols] === -1) (labels[c - cols] = next), stack.push(c - cols);
      if (r < rows - 1 && !walls[c + cols] && labels[c + cols] === -1) (labels[c + cols] = next), stack.push(c + cols);
    }
    sizes.push(size);
    next++;
  }
  return { cols, rows, labels, sizes, total: cols * rows };
}

function getGrid(
  drawing: { file_url: string; file_type: "pdf" | "image"; page_no: number },
  mode: RegionMode
): Promise<Grid | null> {
  const key = `${drawing.file_url}#${drawing.page_no}#${mode}`;
  let p = gridCache.get(key);
  if (!p) {
    p = computeGrid(drawing, mode);
    gridCache.set(key, p);
  }
  return p;
}

/** Seed cell may land on a (dilated) wall; search a small spiral for a free one. */
function resolveComponent(grid: Grid, x_norm: number, y_norm: number): number {
  const { cols, rows, labels } = grid;
  const cx = Math.min(cols - 1, Math.max(0, Math.round(x_norm * cols)));
  const cy = Math.min(rows - 1, Math.max(0, Math.round(y_norm * rows)));
  if (labels[cy * cols + cx] >= 0) return labels[cy * cols + cx];
  for (let rad = 1; rad <= 6; rad++) {
    for (let dy = -rad; dy <= rad; dy++) {
      for (let dx = -rad; dx <= rad; dx++) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const l = labels[ny * cols + nx];
        if (l >= 0) return l;
      }
    }
  }
  return -1;
}

/** Trace the outline of `comp` (cell edges between comp and non-comp) into a
 *  normalised, rectilinear-simplified polygon. */
function traceContour(grid: Grid, comp: number): Pt[] | null {
  const { cols, rows, labels } = grid;
  const isComp = (x: number, y: number) => x >= 0 && y >= 0 && x < cols && y < rows && labels[y * cols + x] === comp;
  // Collect boundary unit-edges as lattice-point pairs (key = y*(cols+1)+x).
  const key = (x: number, y: number) => y * (cols + 1) + x;
  const adj = new Map<number, number[]>();
  const addEdge = (ax: number, ay: number, bx: number, by: number) => {
    const a = key(ax, ay);
    const b = key(bx, by);
    (adj.get(a) ?? adj.set(a, []).get(a)!).push(b);
    (adj.get(b) ?? adj.set(b, []).get(b)!).push(a);
  };
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (labels[y * cols + x] !== comp) continue;
      if (!isComp(x, y - 1)) addEdge(x, y, x + 1, y); // top
      if (!isComp(x, y + 1)) addEdge(x, y + 1, x + 1, y + 1); // bottom
      if (!isComp(x - 1, y)) addEdge(x, y, x, y + 1); // left
      if (!isComp(x + 1, y)) addEdge(x + 1, y, x + 1, y + 1); // right
    }
  }
  if (adj.size === 0) return null;

  // Walk the longest closed loop.
  const used = new Set<string>();
  const ekey = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  let best: number[] = [];
  for (const start of adj.keys()) {
    if ((adj.get(start) ?? []).every((n) => used.has(ekey(start, n)))) continue;
    const loop: number[] = [start];
    let cur = start;
    let prev = -1;
    while (true) {
      const nbrs = adj.get(cur) ?? [];
      let nxt = -1;
      for (const n of nbrs) {
        if (n === prev) continue;
        if (used.has(ekey(cur, n))) continue;
        nxt = n;
        break;
      }
      if (nxt === -1) break;
      used.add(ekey(cur, nxt));
      prev = cur;
      cur = nxt;
      if (cur === start) break;
      loop.push(cur);
    }
    if (loop.length > best.length) best = loop;
  }
  if (best.length < 4) return null;

  // Lattice key → normalised point, dropping colinear runs (axis-aligned).
  const pts: Pt[] = best.map((k) => ({ x: (k % (cols + 1)) / cols, y: Math.floor(k / (cols + 1)) / rows }));
  const out: Pt[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[(i - 1 + pts.length) % pts.length];
    const b = pts[i];
    const c = pts[(i + 1) % pts.length];
    const colinear = (a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y);
    if (!colinear) out.push(b);
  }
  return out.length >= 4 ? out : pts;
}

/**
 * Resolve each seed to its footprint polygon (normalised 0..1). Returns a map of
 * seed id → polygon, or null where extraction is unreliable (caller uses bbox).
 */
export async function extractFloorRegions(
  drawing: { file_url: string; file_type: "pdf" | "image"; page_no: number },
  seeds: RegionSeed[],
  mode: RegionMode
): Promise<Map<string, Pt[] | null>> {
  const out = new Map<string, Pt[] | null>();
  const grid = await getGrid(drawing, mode);
  if (!grid) {
    for (const s of seeds) out.set(s.id, null);
    return out;
  }
  // Map seeds → components, detect components claimed by more than one seed.
  const comps = new Map<string, number>();
  const claims = new Map<number, number>();
  for (const s of seeds) {
    const comp = resolveComponent(grid, s.x_norm, s.y_norm);
    comps.set(s.id, comp);
    if (comp >= 0) claims.set(comp, (claims.get(comp) ?? 0) + 1);
  }
  const polyCache = new Map<number, Pt[] | null>();
  for (const s of seeds) {
    const comp = comps.get(s.id)!;
    if (comp < 0 || grid.sizes[comp] / grid.total > MAX_FRAC || (claims.get(comp) ?? 0) > 1) {
      out.set(s.id, null);
      continue;
    }
    if (!polyCache.has(comp)) polyCache.set(comp, traceContour(grid, comp));
    out.set(s.id, polyCache.get(comp)!);
  }
  return out;
}
