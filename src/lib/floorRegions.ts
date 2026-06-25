"use client";

// ---------------------------------------------------------------------------
// Derive each flat's / room's TRUE footprint polygon from the CAD "A-AREA"
// layer — the closed per-room area outlines. Unlike wall layers (which have door
// openings the flood-fill leaks through), A-AREA boundaries run straight across
// doorways, so each room is a fully-enclosed cell.
//
// We read the A-AREA vector paths straight from the PDF operator list (no canvas
// raster), transform them into normalised page space, rasterise them into a grid,
// flood-fill the enclosed cells, and trace each cell's outline into a polygon.
//   • room  → the cell its label sits in.
//   • flat  → the UNION of its rooms' cells (internal dividers bridged; the party
//             walls to neighbouring flats are kept, so a flat never bleeds out).
// Returns null for a unit when no usable A-AREA layer is present, so the caller
// falls back to a bounding box.
// ---------------------------------------------------------------------------

import { OPS } from "pdfjs-dist";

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

export interface FlatGroup {
  id: string;
  x_norm?: number | null;
  y_norm?: number | null;
  rooms: { x_norm: number; y_norm: number }[];
}

type Drawing = { file_url: string; file_type: "pdf" | "image"; page_no: number };

// The CAD "A-AREA" layer outlines each FLAT (one closed cell per flat — validated
// 1:1 against the "Flat N" anchors: 17 flats → 17 distinct cells). So seeding the
// flood-fill with a flat's label point yields that flat's exact footprint polygon,
// automatically, for every flat. (Earlier this was wrongly gated off after a test
// that compared cells to ROOM areas — but the cells are per-flat, not per-room.)
const USE_AREA_LAYER = true;

const COLS = 300; // grid resolution (polygon crispness)
const SEAL = 1; // wall dilation (cells) to close sub-cell rasterisation gaps
const BRIDGE_PASSES = 4; // close internal room-divider lines when unioning a flat
const MAX_FRAC = 0.4; // a cell bigger than this fraction of the page = leaked/outside

interface Grid {
  cols: number;
  rows: number;
  labels: Int32Array; // component id per free cell, -1 for wall
  sizes: number[];
  total: number;
}

// --- affine matrix helpers (PDF user space → device, composed with the CTM) ---
const ap = (m: number[], x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];
const mul = (M: number[], m: number[]): number[] => [
  M[0] * m[0] + M[2] * m[1],
  M[1] * m[0] + M[3] * m[1],
  M[0] * m[2] + M[2] * m[3],
  M[1] * m[2] + M[3] * m[3],
  M[0] * m[4] + M[2] * m[5] + M[4],
  M[1] * m[4] + M[3] * m[5] + M[5],
];

/** Walk the page operator list, tracking the CTM + the active OCG layer, and
 *  collect every A-AREA path edge as a normalised (0..1) line segment. */
function collectAreaSegments(
  ops: { fnArray: number[]; argsArray: any[] },
  baseTransform: number[],
  idName: Record<string, string>,
  W: number,
  H: number
): number[][] {
  let M = baseTransform.slice();
  const stack: number[][] = [];
  const mc: string[] = [];
  const segs: number[][] = [];
  const norm = (x: number, y: number): [number, number] => {
    const [dx, dy] = ap(M, x, y);
    return [dx / W, dy / H];
  };
  const inArea = () => mc.length > 0 && mc[mc.length - 1] === "A-AREA";
  const fn = ops.fnArray;
  const args = ops.argsArray;
  for (let i = 0; i < fn.length; i++) {
    const op = fn[i];
    if (op === OPS.save) stack.push(M.slice());
    else if (op === OPS.restore) M = stack.pop() ?? M;
    else if (op === OPS.transform) M = mul(M, args[i]);
    else if (op === OPS.beginMarkedContentProps) {
      const a = args[i];
      mc.push(a && a[0] === "OC" && a[1] ? idName[a[1].id] ?? "?" : "(mc)");
    } else if (op === OPS.beginMarkedContent) mc.push("(mc)");
    else if (op === OPS.endMarkedContent) mc.pop();
    else if (op === OPS.constructPath && inArea()) {
      const sub: number[] = args[i][0];
      const co: number[] = args[i][1];
      let k = 0;
      let cx = 0,
        cy = 0,
        sx = 0,
        sy = 0;
      for (const s of sub) {
        if (s === OPS.moveTo) {
          cx = co[k++];
          cy = co[k++];
          sx = cx;
          sy = cy;
        } else if (s === OPS.lineTo) {
          const nx = co[k++];
          const ny = co[k++];
          const [a0, b0] = norm(cx, cy);
          const [a1, b1] = norm(nx, ny);
          segs.push([a0, b0, a1, b1]);
          cx = nx;
          cy = ny;
        } else if (s === OPS.curveTo) {
          k += 4; // skip the two control points
          const x3 = co[k++];
          const y3 = co[k++];
          const [a0, b0] = norm(cx, cy);
          const [a1, b1] = norm(x3, y3);
          segs.push([a0, b0, a1, b1]);
          cx = x3;
          cy = y3;
        } else if (s === OPS.rectangle) {
          const x = co[k++];
          const y = co[k++];
          const w = co[k++];
          const h = co[k++];
          const p = [
            [x, y],
            [x + w, y],
            [x + w, y + h],
            [x, y + h],
            [x, y],
          ];
          for (let j = 0; j < 4; j++) {
            const [a0, b0] = norm(p[j][0], p[j][1]);
            const [a1, b1] = norm(p[j + 1][0], p[j + 1][1]);
            segs.push([a0, b0, a1, b1]);
          }
        } else if (s === OPS.closePath) {
          const [a0, b0] = norm(cx, cy);
          const [a1, b1] = norm(sx, sy);
          segs.push([a0, b0, a1, b1]);
          cx = sx;
          cy = sy;
        }
      }
    }
  }
  return segs;
}

/** Rasterise the A-AREA segments into a grid and flood-fill the enclosed cells. */
function rasterize(segs: number[][], aspect: number): Grid {
  const cols = COLS;
  const rows = Math.max(1, Math.round(cols / (aspect || 1.4)));
  let wall = new Uint8Array(cols * rows);
  const plot = (x: number, y: number) => {
    const cx = Math.round(x * (cols - 1));
    const cy = Math.round(y * (rows - 1));
    if (cx >= 0 && cy >= 0 && cx < cols && cy < rows) wall[cy * cols + cx] = 1;
  };
  for (const [x0, y0, x1, y1] of segs) {
    const steps = Math.max(2, Math.round(Math.hypot((x1 - x0) * cols, (y1 - y0) * rows)));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      plot(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
    }
  }
  // Seal sub-cell gaps so thin boundaries always close.
  for (let pass = 0; pass < SEAL; pass++) {
    const nx = wall.slice();
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        if (!wall[y * cols + x]) continue;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const ny = y + dy;
            const nxx = x + dx;
            if (ny >= 0 && nxx >= 0 && ny < rows && nxx < cols) nx[ny * cols + nxx] = 1;
          }
      }
    }
    wall = nx;
  }
  const labels = new Int32Array(cols * rows).fill(-1);
  const sizes: number[] = [];
  let next = 0;
  const stk: number[] = [];
  for (let i = 0; i < labels.length; i++) {
    if (wall[i] || labels[i] !== -1) continue;
    let size = 0;
    stk.length = 0;
    stk.push(i);
    labels[i] = next;
    while (stk.length) {
      const c = stk.pop()!;
      size++;
      const x = c % cols;
      const y = (c / cols) | 0;
      if (x > 0 && !wall[c - 1] && labels[c - 1] === -1) (labels[c - 1] = next), stk.push(c - 1);
      if (x < cols - 1 && !wall[c + 1] && labels[c + 1] === -1) (labels[c + 1] = next), stk.push(c + 1);
      if (y > 0 && !wall[c - cols] && labels[c - cols] === -1) (labels[c - cols] = next), stk.push(c - cols);
      if (y < rows - 1 && !wall[c + cols] && labels[c + cols] === -1) (labels[c + cols] = next), stk.push(c + cols);
    }
    sizes.push(size);
    next++;
  }
  return { cols, rows, labels, sizes, total: cols * rows };
}

const gridCache = new Map<string, Promise<Grid | null>>();

async function buildGrid(drawing: Drawing): Promise<Grid | null> {
  if (drawing.file_type !== "pdf") return null;
  try {
    const { loadPdfCached } = await import("./pdf");
    const doc = await loadPdfCached(drawing.file_url);
    const page = await doc.getPage(drawing.page_no);
    const cfg = await doc.getOptionalContentConfig();
    const groups = (cfg.getGroups?.() ?? {}) as Record<string, { name?: string }>;
    const idName: Record<string, string> = {};
    for (const id of Object.keys(groups)) idName[id] = String(groups[id]?.name ?? "").trim();
    const ops = await page.getOperatorList();
    const vp = page.getViewport({ scale: 1 });
    const segs = collectAreaSegments(ops as any, vp.transform as unknown as number[], idName, vp.width, vp.height);
    if (segs.length < 20) return null; // no usable A-AREA layer on this page
    return rasterize(segs, vp.width / vp.height);
  } catch {
    return null;
  }
}

function gridFor(drawing: Drawing): Promise<Grid | null> {
  const key = `${drawing.file_url}#${drawing.page_no}`;
  let p = gridCache.get(key);
  if (!p) {
    p = buildGrid(drawing);
    gridCache.set(key, p);
  }
  return p;
}

/** Seed cell may land on a (dilated) boundary; spiral out for a free cell. */
function resolveComponent(grid: Grid, x_norm: number, y_norm: number): number {
  const { cols, rows, labels } = grid;
  const cx = Math.min(cols - 1, Math.max(0, Math.round(x_norm * cols)));
  const cy = Math.min(rows - 1, Math.max(0, Math.round(y_norm * rows)));
  if (labels[cy * cols + cx] >= 0) return labels[cy * cols + cx];
  for (let rad = 1; rad <= 8; rad++) {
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

/** Trace the outline of the cells where `inSet(x,y)` is true into a normalised,
 *  rectilinear-simplified polygon (longest closed loop). */
function traceMask(cols: number, rows: number, inSet: (x: number, y: number) => boolean): Pt[] | null {
  const isIn = (x: number, y: number) => x >= 0 && y >= 0 && x < cols && y < rows && inSet(x, y);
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
      if (!isIn(x, y)) continue;
      if (!isIn(x, y - 1)) addEdge(x, y, x + 1, y);
      if (!isIn(x, y + 1)) addEdge(x, y + 1, x + 1, y + 1);
      if (!isIn(x - 1, y)) addEdge(x, y, x, y + 1);
      if (!isIn(x + 1, y)) addEdge(x + 1, y, x + 1, y + 1);
    }
  }
  if (adj.size === 0) return null;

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
 * Resolve each seed to the polygon of the A-AREA cell it sits in (rooms). Returns
 * a map of seed id → polygon, or null where extraction is unreliable.
 */
export async function extractFloorRegions(
  drawing: Drawing,
  seeds: RegionSeed[],
  _mode: RegionMode
): Promise<Map<string, Pt[] | null>> {
  const out = new Map<string, Pt[] | null>();
  const grid = USE_AREA_LAYER ? await gridFor(drawing) : null;
  if (!grid) {
    for (const s of seeds) out.set(s.id, null);
    return out;
  }
  const polyCache = new Map<number, Pt[] | null>();
  for (const s of seeds) {
    const comp = resolveComponent(grid, s.x_norm, s.y_norm);
    if (comp < 0 || grid.sizes[comp] / grid.total > MAX_FRAC) {
      out.set(s.id, null);
      continue;
    }
    if (!polyCache.has(comp)) {
      polyCache.set(comp, traceMask(grid.cols, grid.rows, (x, y) => grid.labels[y * grid.cols + x] === comp));
    }
    out.set(s.id, polyCache.get(comp)!);
  }
  return out;
}

/**
 * Resolve each flat to the polygon of the UNION of its rooms' A-AREA cells. The
 * thin dividers BETWEEN the flat's own rooms are bridged (so the outline is the
 * whole flat), while walls to neighbouring flats / corridors are kept (so the
 * flat never bleeds into the lobby, stairs, or the next flat).
 */
export async function extractFlatRegions(drawing: Drawing, flats: FlatGroup[]): Promise<Map<string, Pt[] | null>> {
  const out = new Map<string, Pt[] | null>();
  const grid = USE_AREA_LAYER ? await gridFor(drawing) : null;
  if (!grid) {
    for (const f of flats) out.set(f.id, null);
    return out;
  }
  const { cols, rows, labels } = grid;
  for (const f of flats) {
    const seeds =
      f.rooms.length > 0
        ? f.rooms
        : f.x_norm != null && f.y_norm != null
        ? [{ x_norm: f.x_norm, y_norm: f.y_norm }]
        : [];
    const comps = new Set<number>();
    for (const r of seeds) {
      const c = resolveComponent(grid, r.x_norm, r.y_norm);
      if (c >= 0 && grid.sizes[c] / grid.total <= MAX_FRAC) comps.add(c);
    }
    if (comps.size === 0) {
      out.set(f.id, null);
      continue;
    }
    let mask = new Uint8Array(cols * rows);
    for (let i = 0; i < mask.length; i++) if (comps.has(labels[i])) mask[i] = 1;
    // Bridge wall cells that sit between two of THIS flat's cells (internal
    // dividers); never bridge a wall with a flat cell on only one side.
    for (let pass = 0; pass < BRIDGE_PASSES; pass++) {
      const nx = mask.slice();
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = y * cols + x;
          if (mask[i] || labels[i] >= 0) continue; // only bridge wall cells
          const L = x > 0 && mask[i - 1];
          const R = x < cols - 1 && mask[i + 1];
          const U = y > 0 && mask[i - cols];
          const D = y < rows - 1 && mask[i + cols];
          if ((L && R) || (U && D)) nx[i] = 1;
        }
      }
      mask = nx;
    }
    out.set(f.id, traceMask(cols, rows, (x, y) => mask[y * cols + x] === 1));
  }
  return out;
}
