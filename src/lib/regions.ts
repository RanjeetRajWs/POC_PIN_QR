// Geometry helpers for approximating a flat's / room's footprint when the exact
// wall-traced polygon (floorRegions.ts) isn't available. The key idea: bound a
// unit to its *Voronoi cell* among the other units on the floor, so a region can
// never spill across the midline into a neighbouring flat/room. This fixes the
// "you can pin a snag in the next flat" problem the bbox fallback caused.

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export interface Anchor {
  id: string;
  x_norm: number;
  y_norm: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** A clamped square box of half-size `r` around a point. */
export function boxAround(x: number, y: number, r: number): Box {
  return { x0: clamp01(x - r), y0: clamp01(y - r), x1: clamp01(x + r), y1: clamp01(y + r) };
}

/** Padded bounding box of a set of points (undefined when fewer than 2). */
export function bboxOf(points: { x: number; y: number }[], padX = 0.03, padY = 0.035): Box | undefined {
  if (points.length < 2) return undefined;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return {
    x0: clamp01(Math.min(...xs) - padX),
    y0: clamp01(Math.min(...ys) - padY),
    x1: clamp01(Math.max(...xs) + padX),
    y1: clamp01(Math.max(...ys) + padY),
  };
}

/**
 * Clip `box` to the Voronoi cell of `center` among `others`: for each other
 * anchor, push the box edge in to the perpendicular-bisector midline (axis-
 * aligned, using the dominant axis). `keepPad` guarantees the centre stays inside
 * even when a neighbour sits almost on top of it.
 */
export function clipByMidlines(
  box: Box,
  center: { x: number; y: number },
  others: { x: number; y: number }[],
  keepPad = 0.014
): Box {
  let { x0, y0, x1, y1 } = box;
  for (const o of others) {
    const dx = o.x - center.x;
    const dy = o.y - center.y;
    if (dx === 0 && dy === 0) continue;
    if (Math.abs(dx) >= Math.abs(dy)) {
      const mx = (center.x + o.x) / 2;
      if (dx > 0) x1 = Math.min(x1, mx);
      else x0 = Math.max(x0, mx);
    } else {
      const my = (center.y + o.y) / 2;
      if (dy > 0) y1 = Math.min(y1, my);
      else y0 = Math.max(y0, my);
    }
  }
  // Never let the clip collapse past the unit's own point.
  x0 = Math.min(x0, center.x - keepPad);
  x1 = Math.max(x1, center.x + keepPad);
  y0 = Math.min(y0, center.y - keepPad);
  y1 = Math.max(y1, center.y + keepPad);
  return { x0: clamp01(x0), y0: clamp01(y0), x1: clamp01(x1), y1: clamp01(y1) };
}

/**
 * A flat's approximate footprint: bbox of the flat's own points, clipped to its
 * Voronoi cell among every other flat anchor on the floor (so it can't overlap a
 * neighbouring flat).
 */
export function flatCell(
  flat: { x_norm: number; y_norm: number; rooms: { x_norm: number; y_norm: number }[] },
  otherFlatAnchors: { x_norm: number; y_norm: number }[]
): Box {
  const pts = [{ x: flat.x_norm, y: flat.y_norm }, ...flat.rooms.map((r) => ({ x: r.x_norm, y: r.y_norm }))];
  const base = bboxOf(pts) ?? boxAround(flat.x_norm, flat.y_norm, 0.1);
  return clipByMidlines(
    base,
    { x: flat.x_norm, y: flat.y_norm },
    otherFlatAnchors.map((a) => ({ x: a.x_norm, y: a.y_norm }))
  );
}

/**
 * A room's tight cell: a small box around the room, clipped to its Voronoi cell
 * among EVERY other room on the floor (siblings + neighbouring flats' rooms), so
 * a room markup can't be pinned in the next room — or the next flat.
 */
export function roomCellFloor(
  room: { x_norm: number; y_norm: number },
  otherRoomAnchors: { x_norm: number; y_norm: number }[],
  base?: Box
): Box {
  const start = base ?? boxAround(room.x_norm, room.y_norm, 0.12);
  return clipByMidlines(
    start,
    { x: room.x_norm, y: room.y_norm },
    otherRoomAnchors.map((a) => ({ x: a.x_norm, y: a.y_norm }))
  );
}
