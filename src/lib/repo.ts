import { db, id, now, token } from "./db";
import { deleteUpload } from "./storage";
import type {
  Site,
  Drawing,
  Pin,
  QrCode,
  PublicLocation,
  Block,
  Flat,
  Room,
  Barcode,
  BarcodeTargetType,
  ProjectTree,
  BlockNode,
  FloorNode,
  ExtractedFloor,
  DrawingRef,
  ScanResult,
  ScanFloor,
  ScanFlat,
  ScanRoom,
  SitePins,
  Markup,
  MarkupWithDrawing,
  MarkupType,
  MarkupStatus,
} from "./types";

// ---------------------------------------------------------------------------
// Data-access functions. Thin, typed wrappers over the SQLite statements so
// API routes stay declarative.
// ---------------------------------------------------------------------------

/* ----------------------------- Sites ----------------------------- */

export function listSites(): Site[] {
  return db.prepare(`SELECT * FROM sites ORDER BY created_at DESC`).all() as Site[];
}

export function getSite(siteId: string): Site | undefined {
  return db.prepare(`SELECT * FROM sites WHERE id = ?`).get(siteId) as Site | undefined;
}

export function createSite(input: {
  site_name: string;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
  construction_start_date?: string | null;
}): Site {
  const site: Site = {
    id: id("site"),
    site_name: input.site_name,
    address: input.address ?? null,
    lat: input.lat ?? null,
    lng: input.lng ?? null,
    construction_start_date: input.construction_start_date ?? null,
    created_by: "demo-admin",
    created_at: now(),
  };
  db.prepare(
    `INSERT INTO sites (id, site_name, address, lat, lng, construction_start_date, created_by, created_at)
     VALUES (@id, @site_name, @address, @lat, @lng, @construction_start_date, @created_by, @created_at)`
  ).run(site);
  return site;
}

/** Update a building's editable details (rename, re-address, move pin, dates). */
export function updateSite(
  siteId: string,
  patch: Partial<Pick<Site, "site_name" | "address" | "lat" | "lng" | "construction_start_date">>
): Site | undefined {
  const cur = getSite(siteId);
  if (!cur) return undefined;
  const next: Site = {
    ...cur,
    site_name: patch.site_name?.trim() || cur.site_name,
    address: patch.address !== undefined ? patch.address : cur.address,
    lat: patch.lat !== undefined ? patch.lat : cur.lat,
    lng: patch.lng !== undefined ? patch.lng : cur.lng,
    construction_start_date:
      patch.construction_start_date !== undefined ? patch.construction_start_date : cur.construction_start_date,
  };
  db.prepare(
    `UPDATE sites SET site_name=@site_name, address=@address, lat=@lat, lng=@lng,
       construction_start_date=@construction_start_date WHERE id=@id`
  ).run(next);
  return next;
}

/* ----------------------------- Drawings ----------------------------- */

export function listDrawings(siteId: string): (Drawing & { pin_count: number })[] {
  return db
    .prepare(
      `SELECT d.*, (SELECT COUNT(*) FROM pins p WHERE p.drawing_id = d.id) AS pin_count
       FROM drawings d
       WHERE d.site_id = ?
       ORDER BY d.floor_no ASC, d.sort_order ASC, d.page_no ASC`
    )
    .all(siteId) as (Drawing & { pin_count: number })[];
}

export function getDrawing(drawingId: string): Drawing | undefined {
  return db.prepare(`SELECT * FROM drawings WHERE id = ?`).get(drawingId) as Drawing | undefined;
}

function ensureFloor(siteId: string, floorNo: number): string {
  const existing = db
    .prepare(`SELECT id FROM floors WHERE site_id = ? AND floor_no = ?`)
    .get(siteId, floorNo) as { id: string } | undefined;
  if (existing) return existing.id;
  const floorId = id("floor");
  db.prepare(
    `INSERT INTO floors (id, site_id, floor_no, label) VALUES (?, ?, ?, ?)`
  ).run(floorId, siteId, floorNo, `Floor ${floorNo}`);
  return floorId;
}

export function createDrawing(input: {
  site_id: string;
  label: string;
  floor_no: number;
  file_type: "pdf" | "image";
  file_url: string;
  page_no?: number;
  has_text_layer?: boolean;
  floor_span?: number;
  doc_group?: string | null;
  doc_category?: string | null;
}): Drawing {
  // floor_no <= 0 is the "unassigned / document-library" sentinel: such uploads
  // are not tied to a floor (the wizard builds floors separately), so we skip
  // ensureFloor to avoid leaving orphan block_id=NULL floor rows behind.
  const floorId = input.floor_no > 0 ? ensureFloor(input.site_id, input.floor_no) : null;
  const maxOrder = db
    .prepare(`SELECT COALESCE(MAX(sort_order), 0) AS m FROM drawings WHERE site_id = ?`)
    .get(input.site_id) as { m: number };
  const drawing: Drawing = {
    id: id("draw"),
    site_id: input.site_id,
    floor_id: floorId,
    label: input.label,
    floor_no: input.floor_no,
    file_type: input.file_type,
    file_url: input.file_url,
    page_no: input.page_no ?? 1,
    has_text_layer: input.has_text_layer ? 1 : 0,
    sort_order: maxOrder.m + 1,
    floor_span: Math.max(1, Math.floor(input.floor_span ?? 1)),
    doc_group: input.doc_group ?? null,
    doc_category: input.doc_category ?? null,
    superseded: 0,
    expiry_date: null,
    created_at: now(),
  };
  db.prepare(
    `INSERT INTO drawings
       (id, site_id, floor_id, label, floor_no, file_type, file_url, page_no, has_text_layer, sort_order, floor_span, doc_group, doc_category, superseded, expiry_date, created_at)
     VALUES
       (@id, @site_id, @floor_id, @label, @floor_no, @file_type, @file_url, @page_no, @has_text_layer, @sort_order, @floor_span, @doc_group, @doc_category, @superseded, @expiry_date, @created_at)`
  ).run(drawing);
  return drawing;
}

export function updateDrawing(
  drawingId: string,
  patch: Partial<Pick<Drawing, "label" | "floor_no" | "sort_order" | "floor_span" | "doc_group" | "doc_category" | "superseded" | "expiry_date">>
): Drawing | undefined {
  const d = getDrawing(drawingId);
  if (!d) return undefined;
  const next = { ...d, ...patch };
  if (patch.floor_span !== undefined) next.floor_span = Math.max(1, Math.floor(patch.floor_span));
  if (patch.floor_no !== undefined && patch.floor_no !== d.floor_no) {
    next.floor_id = patch.floor_no > 0 ? ensureFloor(d.site_id, patch.floor_no) : null;
  }
  db.prepare(
    `UPDATE drawings SET label=@label, floor_no=@floor_no, floor_id=@floor_id, sort_order=@sort_order, floor_span=@floor_span,
       doc_group=@doc_group, doc_category=@doc_category, superseded=@superseded, expiry_date=@expiry_date WHERE id=@id`
  ).run(next);
  return next;
}

/**
 * Remove the on-disk upload backing `fileUrl` only if no remaining drawing row
 * still references it. Multi-page PDFs register one Drawing per page sharing a
 * single file, so we ref-count by file_url before unlinking.
 */
function removeFileIfOrphaned(fileUrl: string): void {
  const refs = db
    .prepare(`SELECT COUNT(*) AS n FROM drawings WHERE file_url = ?`)
    .get(fileUrl) as { n: number };
  if (refs.n === 0) deleteUpload(fileUrl);
}

export function deleteDrawing(drawingId: string): void {
  const d = getDrawing(drawingId);
  db.prepare(`DELETE FROM drawings WHERE id = ?`).run(drawingId);
  if (d) removeFileIfOrphaned(d.file_url);
}

export function deleteSite(siteId: string): boolean {
  // Collect the files before the cascade removes the drawing rows, then unlink
  // any that are now unreferenced. (FK ON DELETE CASCADE clears blocks/floors/
  // flats/rooms/drawings/pins/qr_codes; uploaded files + the polymorphic
  // `barcodes` rows are not FK-linked, so sweep them explicitly here.)
  const fileUrls = (
    db.prepare(`SELECT DISTINCT file_url FROM drawings WHERE site_id = ?`).all(siteId) as {
      file_url: string;
    }[]
  ).map((r) => r.file_url);
  const orphanBarcodes = listBarcodes(siteId);
  const res = db.prepare(`DELETE FROM sites WHERE id = ?`).run(siteId);
  if (res.changes === 0) return false;
  for (const url of fileUrls) removeFileIfOrphaned(url);
  for (const b of orphanBarcodes) db.prepare(`DELETE FROM barcodes WHERE id = ?`).run(b.id);
  return true;
}

/* ----------------------------- Pins + QR ----------------------------- */

export function listPins(drawingId: string): Pin[] {
  return db
    .prepare(`SELECT * FROM pins WHERE drawing_id = ? ORDER BY created_at ASC`)
    .all(drawingId) as Pin[];
}

export function getPinWithQr(pinId: string): (Pin & { qr?: QrCode }) | undefined {
  const pin = db.prepare(`SELECT * FROM pins WHERE id = ?`).get(pinId) as Pin | undefined;
  if (!pin) return undefined;
  const qr = db.prepare(`SELECT * FROM qr_codes WHERE location_id = ?`).get(pinId) as QrCode | undefined;
  return { ...pin, qr };
}

export function createPin(input: { drawing_id: string; x_norm: number; y_norm: number }): Pin {
  const pin: Pin = {
    id: id("pin"),
    drawing_id: input.drawing_id,
    x_norm: input.x_norm,
    y_norm: input.y_norm,
    site_location: null,
    site_name: null,
    floor_no: null,
    flat_no: null,
    room_name: null,
    extra_json: null,
    created_at: now(),
  };
  db.prepare(
    `INSERT INTO pins (id, drawing_id, x_norm, y_norm, site_location, site_name, floor_no, flat_no, room_name, extra_json, created_at)
     VALUES (@id, @drawing_id, @x_norm, @y_norm, @site_location, @site_name, @floor_no, @flat_no, @room_name, @extra_json, @created_at)`
  ).run(pin);
  return pin;
}

const REQUIRED_FIELDS: (keyof Pin)[] = ["site_location", "site_name", "floor_no", "flat_no", "room_name"];

export function updatePin(
  pinId: string,
  patch: Partial<Pick<Pin, "x_norm" | "y_norm" | "site_location" | "site_name" | "floor_no" | "flat_no" | "room_name" | "extra_json">>
): (Pin & { qr?: QrCode }) | undefined {
  const existing = db.prepare(`SELECT * FROM pins WHERE id = ?`).get(pinId) as Pin | undefined;
  if (!existing) return undefined;
  const next = { ...existing, ...patch };
  db.prepare(
    `UPDATE pins SET
       x_norm=@x_norm, y_norm=@y_norm, site_location=@site_location, site_name=@site_name,
       floor_no=@floor_no, flat_no=@flat_no, room_name=@room_name, extra_json=@extra_json
     WHERE id=@id`
  ).run(next);
  return getPinWithQr(pinId);
}

export function deletePin(pinId: string): void {
  db.prepare(`DELETE FROM pins WHERE id = ?`).run(pinId);
}

export function pinIsComplete(pin: Pin): boolean {
  // Spec §5.2: the five fields are mandatory before a QR can be issued.
  return REQUIRED_FIELDS.every((f) => {
    const v = pin[f];
    return v !== null && String(v).trim() !== "";
  });
}

/**
 * Mint (or return the existing) QR code for a pin. The public token / target
 * URL are stable across regenerations — only the rendered image changes.
 */
export function mintQr(pinId: string, origin: string): QrCode {
  const existing = db.prepare(`SELECT * FROM qr_codes WHERE location_id = ?`).get(pinId) as QrCode | undefined;
  if (existing) {
    // Keep the stored target_url in sync with the current origin (POC convenience).
    const target = `${origin}/v/${existing.public_token}`;
    if (existing.target_url !== target) {
      db.prepare(`UPDATE qr_codes SET target_url = ? WHERE id = ?`).run(target, existing.id);
      existing.target_url = target;
    }
    return existing;
  }
  const tok = token();
  const qr: QrCode = {
    id: id("qr"),
    location_id: pinId,
    public_token: tok,
    target_url: `${origin}/v/${tok}`,
    status: "active",
    scan_count: 0,
    created_at: now(),
  };
  db.prepare(
    `INSERT INTO qr_codes (id, location_id, public_token, target_url, status, scan_count, created_at)
     VALUES (@id, @location_id, @public_token, @target_url, @status, @scan_count, @created_at)`
  ).run(qr);
  return qr;
}

/* ----------------------------- Public scan view ----------------------------- */

export function getPublicLocation(publicToken: string): PublicLocation | undefined {
  const qr = db.prepare(`SELECT * FROM qr_codes WHERE public_token = ?`).get(publicToken) as QrCode | undefined;
  if (!qr || qr.status !== "active") return undefined;
  const pin = db.prepare(`SELECT * FROM pins WHERE id = ?`).get(qr.location_id) as Pin | undefined;
  if (!pin) return undefined;
  const drawing = db.prepare(`SELECT * FROM drawings WHERE id = ?`).get(pin.drawing_id) as Drawing | undefined;
  if (!drawing) return undefined;
  const site = db.prepare(`SELECT * FROM sites WHERE id = ?`).get(drawing.site_id) as Site | undefined;
  if (!site) return undefined;

  return {
    token: qr.public_token,
    status: qr.status,
    scan_count: qr.scan_count,
    pin,
    drawing,
    site,
  };
}

export function incrementScan(publicToken: string): void {
  db.prepare(`UPDATE qr_codes SET scan_count = scan_count + 1 WHERE public_token = ?`).run(publicToken);
}

/* ----------------------------- Check-ins ----------------------------- */

// Scanning a building barcode lets anyone check in (site attendance).
export function createCheckIn(siteId: string, name: string | null): { id: string; created_at: string; today_count: number } {
  if (!getSite(siteId)) throw new Error("Unknown building");
  const row = { id: id("chk"), site_id: siteId, name: name?.trim() || null, created_at: now() };
  db.prepare(`INSERT INTO check_ins (id, site_id, name, created_at) VALUES (@id, @site_id, @name, @created_at)`).run(row);
  return { id: row.id, created_at: row.created_at, today_count: countCheckInsToday(siteId) };
}

/** How many check-ins this building has had today (local-ish: matches ISO date). */
export function countCheckInsToday(siteId: string): number {
  const day = now().slice(0, 10);
  const r = db
    .prepare(`SELECT COUNT(*) AS n FROM check_ins WHERE site_id = ? AND substr(created_at, 1, 10) = ?`)
    .get(siteId, day) as { n: number };
  return r.n;
}

/* ===========================================================================
   Wizard hierarchy: Site → Block → Floor → Flat → Room  +  hierarchical
   barcodes. Drawing analysis happens client-side; the extracted tree is
   persisted here in one transaction per block.
   =========================================================================== */

/* ----------------------------- Blocks ----------------------------- */

export function listBlocks(siteId: string): Block[] {
  return db
    .prepare(`SELECT * FROM blocks WHERE site_id = ? ORDER BY sort_order ASC, created_at ASC`)
    .all(siteId) as Block[];
}

export function getBlock(blockId: string): Block | undefined {
  return db.prepare(`SELECT * FROM blocks WHERE id = ?`).get(blockId) as Block | undefined;
}

export function createBlock(input: {
  site_id: string;
  name: string;
  label?: string;
  drawing_id?: string | null;
}): Block {
  const maxOrder = db
    .prepare(`SELECT COALESCE(MAX(sort_order), 0) AS m FROM blocks WHERE site_id = ?`)
    .get(input.site_id) as { m: number };
  const block: Block = {
    id: id("block"),
    site_id: input.site_id,
    name: input.name,
    label: input.label?.trim() || `Block ${input.name}`,
    sort_order: maxOrder.m + 1,
    drawing_id: input.drawing_id ?? null,
    created_at: now(),
  };
  db.prepare(
    `INSERT INTO blocks (id, site_id, name, label, sort_order, drawing_id, created_at)
     VALUES (@id, @site_id, @name, @label, @sort_order, @drawing_id, @created_at)`
  ).run(block);
  return block;
}

/**
 * Persist a block's analysed drawing as Floor → Flat → Room rows in one
 * transaction. Each block gets its own floor rows (floors are unique per block).
 * Flat labels follow the screenshot convention "<BlockName>-<floor><nn>".
 */
export function bulkCreateBlockTree(
  blockId: string,
  drawingId: string | null,
  floors: ExtractedFloor[]
): { floors: number; flats: number; rooms: number } {
  const block = getBlock(blockId);
  if (!block) throw new Error("Block not found");

  const counts = { floors: 0, flats: 0, rooms: 0 };
  // Flats are numbered sequentially across the whole building — "Flat 1", "Flat 2",
  // … up to however many there are (client: drop the block-letter "A-101" scheme).
  let flatSeq = 0;
  const tx = db.transaction(() => {
    // Replace any previously-extracted floors for this block (idempotent re-runs).
    db.prepare(`DELETE FROM floors WHERE block_id = ?`).run(blockId);

    for (const f of floors) {
      const floorId = id("floor");
      db.prepare(
        `INSERT INTO floors (id, site_id, block_id, floor_no, label, drawing_id, page_no)
         VALUES (@id, @site_id, @block_id, @floor_no, @label, @drawing_id, @page_no)`
      ).run({
        id: floorId,
        site_id: block.site_id,
        block_id: blockId,
        floor_no: f.floor_no,
        label: f.label,
        drawing_id: f.drawing_id ?? drawingId, // per-floor source when merged
        page_no: f.page_no,
      });
      counts.floors++;

      f.flats.forEach((flat, fi) => {
        flatSeq++;
        const flatId = id("flat");
        const flatLabel = `Flat ${flatSeq}`;
        db.prepare(
          `INSERT INTO flats (id, floor_id, flat_no, label, unit_type, area, x_norm, y_norm, sort_order, created_at)
           VALUES (@id, @floor_id, @flat_no, @label, @unit_type, @area, @x_norm, @y_norm, @sort_order, @created_at)`
        ).run({
          id: flatId,
          floor_id: floorId,
          flat_no: String(flatSeq),
          label: flatLabel,
          unit_type: flat.unit_type ?? null,
          area: flat.area ?? null,
          x_norm: flat.x_norm,
          y_norm: flat.y_norm,
          sort_order: fi,
          created_at: now(),
        });
        counts.flats++;

        flat.rooms.forEach((room, ri) => {
          db.prepare(
            `INSERT INTO rooms (id, flat_id, name, area, x_norm, y_norm, sort_order, created_at)
             VALUES (@id, @flat_id, @name, @area, @x_norm, @y_norm, @sort_order, @created_at)`
          ).run({
            id: id("room"),
            flat_id: flatId,
            name: room.name,
            area: room.area ?? null,
            x_norm: room.x_norm,
            y_norm: room.y_norm,
            sort_order: ri,
            created_at: now(),
          });
          counts.rooms++;
        });
      });
    }
  });
  tx();
  return counts;
}

/* ----------------------------- Project tree ----------------------------- */

export function getProjectTree(siteId: string): ProjectTree | undefined {
  const site = getSite(siteId);
  if (!site) return undefined;

  const blocks = listBlocks(siteId);
  const allFloors = db
    .prepare(`SELECT * FROM floors WHERE site_id = ? ORDER BY floor_no ASC`)
    .all(siteId) as Array<FloorNode & { site_id: string }>;
  const flats = db
    .prepare(
      `SELECT fl.* FROM flats fl JOIN floors f ON f.id = fl.floor_id WHERE f.site_id = ?
       ORDER BY fl.sort_order ASC`
    )
    .all(siteId) as Flat[];
  const rooms = db
    .prepare(
      `SELECT r.* FROM rooms r JOIN flats fl ON fl.id = r.flat_id JOIN floors f ON f.id = fl.floor_id
       WHERE f.site_id = ? ORDER BY r.sort_order ASC`
    )
    .all(siteId) as Room[];

  const roomsByFlat = new Map<string, Room[]>();
  for (const r of rooms) (roomsByFlat.get(r.flat_id) ?? roomsByFlat.set(r.flat_id, []).get(r.flat_id)!).push(r);
  const flatsByFloor = new Map<string, Flat[]>();
  for (const fl of flats) (flatsByFloor.get(fl.floor_id) ?? flatsByFloor.set(fl.floor_id, []).get(fl.floor_id)!).push(fl);
  const floorsByBlock = new Map<string | null, typeof allFloors>();
  for (const f of allFloors)
    (floorsByBlock.get(f.block_id) ?? floorsByBlock.set(f.block_id, []).get(f.block_id)!).push(f);

  const buildFloor = (f: (typeof allFloors)[number]): FloorNode => ({
    id: f.id,
    block_id: f.block_id,
    floor_no: f.floor_no,
    label: f.label,
    drawing_id: f.drawing_id,
    page_no: f.page_no,
    x_norm: f.x_norm ?? null,
    y_norm: f.y_norm ?? null,
    drawing: floorDrawingRef(f),
    flats: (flatsByFloor.get(f.id) ?? []).map((fl) => ({
      ...fl,
      rooms: roomsByFlat.get(fl.id) ?? [],
    })),
  });

  const blockNodes: BlockNode[] = blocks.map((b) => ({
    ...b,
    floors: (floorsByBlock.get(b.id) ?? []).map(buildFloor),
  }));

  return { site, blocks: blockNodes };
}

/* ----------------------------- Barcodes ----------------------------- */

/** Resolve a node's printable label (used when minting its barcode). */
function nodeLabel(type: BarcodeTargetType, targetId: string): string | undefined {
  switch (type) {
    case "site": {
      const s = getSite(targetId);
      return s?.site_name;
    }
    case "block": {
      const b = getBlock(targetId);
      return b?.label;
    }
    case "floor": {
      const f = db.prepare(`SELECT * FROM floors WHERE id = ?`).get(targetId) as
        | { label: string | null; floor_no: number }
        | undefined;
      return f ? f.label || `Floor ${f.floor_no}` : undefined;
    }
    case "flat": {
      const fl = db.prepare(`SELECT label FROM flats WHERE id = ?`).get(targetId) as
        | { label: string }
        | undefined;
      return fl?.label;
    }
    case "room": {
      const r = db
        .prepare(`SELECT r.name, fl.label AS flat FROM rooms r JOIN flats fl ON fl.id = r.flat_id WHERE r.id = ?`)
        .get(targetId) as { name: string; flat: string } | undefined;
      return r ? `${r.flat} · ${r.name}` : undefined;
    }
  }
}

/** Mint (or return the existing) barcode for a tree node; keeps target_url fresh. */
export function mintBarcode(type: BarcodeTargetType, targetId: string, origin: string): Barcode {
  const existing = db
    .prepare(`SELECT * FROM barcodes WHERE target_type = ? AND target_id = ?`)
    .get(type, targetId) as Barcode | undefined;
  if (existing) {
    const target = `${origin}/v/${existing.public_token}`;
    if (existing.target_url !== target) {
      db.prepare(`UPDATE barcodes SET target_url = ? WHERE id = ?`).run(target, existing.id);
      existing.target_url = target;
    }
    return existing;
  }
  const label = nodeLabel(type, targetId);
  if (label === undefined) throw new Error(`Unknown ${type} node: ${targetId}`);
  const tok = token();
  const bc: Barcode = {
    id: id("bc"),
    target_type: type,
    target_id: targetId,
    label,
    public_token: tok,
    target_url: `${origin}/v/${tok}`,
    status: "active",
    scan_count: 0,
    created_at: now(),
  };
  db.prepare(
    `INSERT INTO barcodes (id, target_type, target_id, label, public_token, target_url, status, scan_count, created_at)
     VALUES (@id, @target_type, @target_id, @label, @public_token, @target_url, @status, @scan_count, @created_at)`
  ).run(bc);
  return bc;
}

export function listBarcodes(siteId: string): Barcode[] {
  // Barcodes for any node belonging to this site (resolved per type).
  const all = db.prepare(`SELECT * FROM barcodes`).all() as Barcode[];
  return all.filter((b) => barcodeBelongsToSite(b, siteId));
}

function barcodeBelongsToSite(b: Barcode, siteId: string): boolean {
  switch (b.target_type) {
    case "site":
      return b.target_id === siteId;
    case "block":
      return getBlock(b.target_id)?.site_id === siteId;
    case "floor":
      return (
        (db.prepare(`SELECT site_id FROM floors WHERE id = ?`).get(b.target_id) as { site_id: string } | undefined)
          ?.site_id === siteId
      );
    case "flat":
      return (
        (db
          .prepare(`SELECT f.site_id AS s FROM flats fl JOIN floors f ON f.id = fl.floor_id WHERE fl.id = ?`)
          .get(b.target_id) as { s: string } | undefined)?.s === siteId
      );
    case "room":
      return (
        (db
          .prepare(
            `SELECT f.site_id AS s FROM rooms r JOIN flats fl ON fl.id = r.flat_id JOIN floors f ON f.id = fl.floor_id WHERE r.id = ?`
          )
          .get(b.target_id) as { s: string } | undefined)?.s === siteId
      );
  }
}

/** Delete barcodes whose target node no longer exists (run after structural
 *  deletes, which cascade child rows but leave the unlinked `barcodes` table). */
export function pruneOrphanBarcodes(): number {
  const all = db.prepare(`SELECT id, target_type, target_id FROM barcodes`).all() as {
    id: string;
    target_type: BarcodeTargetType;
    target_id: string;
  }[];
  let removed = 0;
  for (const b of all) {
    if (nodeLabel(b.target_type, b.target_id) === undefined) {
      db.prepare(`DELETE FROM barcodes WHERE id = ?`).run(b.id);
      removed++;
    }
  }
  return removed;
}

/* ----------------------------- Edit / delete nodes ----------------------------- */

export function updateBlock(blockId: string, patch: { name?: string; label?: string }): Block | undefined {
  const b = getBlock(blockId);
  if (!b) return undefined;
  const next = {
    ...b,
    name: patch.name?.trim() || b.name,
    label: patch.label?.trim() || b.label,
  };
  db.prepare(`UPDATE blocks SET name=@name, label=@label WHERE id=@id`).run(next);
  return next;
}

export function deleteBlock(blockId: string): boolean {
  const res = db.prepare(`DELETE FROM blocks WHERE id = ?`).run(blockId);
  if (res.changes === 0) return false;
  pruneOrphanBarcodes();
  return true;
}

export function updateFloor(
  floorId: string,
  patch: { label?: string; floor_no?: number; x_norm?: number; y_norm?: number }
): boolean {
  const f = db.prepare(`SELECT * FROM floors WHERE id = ?`).get(floorId) as
    | { label: string | null; floor_no: number; x_norm: number | null; y_norm: number | null }
    | undefined;
  if (!f) return false;
  const label = patch.label !== undefined ? patch.label : f.label;
  const floorNo = patch.floor_no !== undefined && Number.isFinite(patch.floor_no) ? patch.floor_no : f.floor_no;
  const x = patch.x_norm !== undefined ? patch.x_norm : f.x_norm;
  const y = patch.y_norm !== undefined ? patch.y_norm : f.y_norm;
  db.prepare(`UPDATE floors SET label=?, floor_no=?, x_norm=?, y_norm=? WHERE id=?`).run(label, floorNo, x, y, floorId);
  return true;
}

export function deleteFloor(floorId: string): boolean {
  const res = db.prepare(`DELETE FROM floors WHERE id = ?`).run(floorId);
  if (res.changes === 0) return false;
  pruneOrphanBarcodes();
  return true;
}

/** Parse a stored boundary JSON string into a normalised polygon (or null). */
export function parseBoundary(s: string | null | undefined): { x: number; y: number }[] | null {
  if (!s) return null;
  try {
    const arr = JSON.parse(s);
    if (Array.isArray(arr) && arr.length >= 3 && arr.every((p) => typeof p?.x === "number" && typeof p?.y === "number")) {
      return arr.map((p) => ({ x: p.x, y: p.y }));
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function updateFlat(
  flatId: string,
  patch: { label?: string; flat_no?: string; unit_type?: string | null; area?: string | null; x_norm?: number; y_norm?: number; boundary?: string | null }
): boolean {
  const fl = db.prepare(`SELECT * FROM flats WHERE id = ?`).get(flatId) as Flat | undefined;
  if (!fl) return false;
  const next = {
    label: patch.label?.trim() || fl.label,
    flat_no: patch.flat_no?.trim() || fl.flat_no,
    unit_type: patch.unit_type !== undefined ? patch.unit_type : fl.unit_type,
    area: patch.area !== undefined ? patch.area : fl.area,
    x_norm: patch.x_norm !== undefined ? patch.x_norm : fl.x_norm,
    y_norm: patch.y_norm !== undefined ? patch.y_norm : fl.y_norm,
    boundary: patch.boundary !== undefined ? patch.boundary : fl.boundary,
    id: flatId,
  };
  db.prepare(`UPDATE flats SET label=@label, flat_no=@flat_no, unit_type=@unit_type, area=@area, x_norm=@x_norm, y_norm=@y_norm, boundary=@boundary WHERE id=@id`).run(next);
  return true;
}

export function deleteFlat(flatId: string): boolean {
  const res = db.prepare(`DELETE FROM flats WHERE id = ?`).run(flatId);
  if (res.changes === 0) return false;
  pruneOrphanBarcodes();
  return true;
}

export function updateRoom(
  roomId: string,
  patch: { name?: string; area?: string | null; x_norm?: number; y_norm?: number }
): boolean {
  const r = db.prepare(`SELECT * FROM rooms WHERE id = ?`).get(roomId) as Room | undefined;
  if (!r) return false;
  const next = {
    name: patch.name?.trim() || r.name,
    area: patch.area !== undefined ? patch.area : r.area,
    x_norm: patch.x_norm !== undefined ? patch.x_norm : r.x_norm,
    y_norm: patch.y_norm !== undefined ? patch.y_norm : r.y_norm,
    id: roomId,
  };
  db.prepare(`UPDATE rooms SET name=@name, area=@area, x_norm=@x_norm, y_norm=@y_norm WHERE id=@id`).run(next);
  return true;
}

export function deleteRoom(roomId: string): boolean {
  const res = db.prepare(`DELETE FROM rooms WHERE id = ?`).run(roomId);
  if (res.changes === 0) return false;
  pruneOrphanBarcodes();
  return true;
}

/* ----------------------------- Barcode scan resolution (Phase C) ----------------------------- */

interface FloorRow {
  id: string;
  site_id: string;
  block_id: string | null;
  floor_no: number;
  label: string | null;
  drawing_id: string | null;
  page_no: number;
  x_norm: number | null;
  y_norm: number | null;
}

/** Resolve a floor row to its renderable drawing page (null if no drawing). */
function floorDrawingRef(f: FloorRow): DrawingRef | null {
  if (!f.drawing_id) return null;
  const d = getDrawing(f.drawing_id);
  if (!d) return null;
  return { file_url: d.file_url, file_type: d.file_type, page_no: f.page_no, label: f.label || `Floor ${f.floor_no}` };
}

function floorsOf(where: "site" | "block", id: string): FloorRow[] {
  // Only block-scoped floors are part of the new model; ignore legacy strays
  // (block_id NULL) that the drawing-upload's ensureFloor may have created.
  const sql =
    where === "site"
      ? `SELECT * FROM floors WHERE site_id = ? AND block_id IS NOT NULL ORDER BY floor_no ASC`
      : `SELECT * FROM floors WHERE block_id = ? ORDER BY floor_no ASC`;
  return db.prepare(sql).all(id) as FloorRow[];
}

export function incrementBarcodeScan(token: string): void {
  db.prepare(`UPDATE barcodes SET scan_count = scan_count + 1 WHERE public_token = ?`).run(token);
}

/** Build a synthesized floor: the base plan + every flat/room overlaid (only
 *  those with positions). Optionally flag a target flat/room as the scanned one. */
function floorScan(f: FloorRow, targetFlatId?: string, targetRoomId?: string): ScanFloor | null {
  const drawing = floorDrawingRef(f);
  if (!drawing) return null;
  const flatRows = db
    .prepare(`SELECT * FROM flats WHERE floor_id = ? ORDER BY sort_order ASC`)
    .all(f.id) as Flat[];
  const flats: ScanFlat[] = flatRows
    .filter((fl) => fl.x_norm != null && fl.y_norm != null)
    .map((fl) => {
      const roomRows = db
        .prepare(`SELECT * FROM rooms WHERE flat_id = ? ORDER BY sort_order ASC`)
        .all(fl.id) as Room[];
      return {
        id: fl.id,
        label: fl.label,
        unit_type: fl.unit_type,
        area: fl.area,
        x_norm: fl.x_norm!,
        y_norm: fl.y_norm!,
        boundary: parseBoundary(fl.boundary),
        is_target: fl.id === targetFlatId,
        rooms: roomRows
          .filter((r) => r.x_norm != null && r.y_norm != null)
          .map((r) => ({
            id: r.id,
            name: r.name,
            area: r.area,
            x_norm: r.x_norm!,
            y_norm: r.y_norm!,
            is_target: r.id === targetRoomId,
          })),
      };
    });
  return { floor_id: f.id, label: f.label || `Floor ${f.floor_no}`, drawing, flats };
}

/**
 * Resolve a scanned token. Barcodes resolve to one or more synthesized floor
 * plans (base drawing + every flat/room/area/type overlaid), with the scanned
 * node flagged. Legacy pin tokens fall back to the existing pin view.
 */
export function resolveScan(token: string): ScanResult | undefined {
  const bc = db.prepare(`SELECT * FROM barcodes WHERE public_token = ?`).get(token) as Barcode | undefined;
  if (bc && bc.status === "active") return resolveBarcode(bc);

  const loc = getPublicLocation(token);
  if (loc) return { kind: "pin", ...loc };
  return undefined;
}

function resolveBarcode(bc: Barcode): ScanResult | undefined {
  const { target_type: type, target_id: id, label } = bc;
  const base = { kind: "barcode" as const, token: bc.public_token, target_type: type, label };
  const pack = (siteId: string, floors: ScanFloor[]): ScanResult | undefined => {
    const site = getSite(siteId);
    if (!site) return undefined;
    return { ...base, site, floors };
  };
  const floorById = (fid: string) => db.prepare(`SELECT * FROM floors WHERE id = ?`).get(fid) as FloorRow | undefined;

  if (type === "site") {
    return pack(id, floorsOf("site", id).map((f) => floorScan(f)).filter((x): x is ScanFloor => !!x));
  }
  if (type === "block") {
    const block = getBlock(id);
    if (!block) return undefined;
    return pack(block.site_id, floorsOf("block", id).map((f) => floorScan(f)).filter((x): x is ScanFloor => !!x));
  }
  if (type === "floor") {
    const f = floorById(id);
    if (!f) return undefined;
    const fs = floorScan(f);
    return pack(f.site_id, fs ? [fs] : []);
  }
  if (type === "flat") {
    const fl = db.prepare(`SELECT * FROM flats WHERE id = ?`).get(id) as Flat | undefined;
    if (!fl) return undefined;
    const f = floorById(fl.floor_id);
    if (!f) return undefined;
    const fs = floorScan(f, fl.id);
    return pack(f.site_id, fs ? [fs] : []);
  }
  if (type === "room") {
    const r = db.prepare(`SELECT * FROM rooms WHERE id = ?`).get(id) as Room | undefined;
    if (!r) return undefined;
    const fl = db.prepare(`SELECT * FROM flats WHERE id = ?`).get(r.flat_id) as Flat | undefined;
    if (!fl) return undefined;
    const f = floorById(fl.floor_id);
    if (!f) return undefined;
    const fs = floorScan(f, fl.id, r.id);
    return pack(f.site_id, fs ? [fs] : []);
  }
  return undefined;
}

/**
 * "Pins" section: every floor of a site with its drawing + all its flats pinned
 * (the "final drawing with all details"). Floors without a drawing are omitted.
 */
export function getSitePins(siteId: string): SitePins | undefined {
  const site = getSite(siteId);
  if (!site) return undefined;

  const rows = db
    .prepare(
      `SELECT f.*, b.label AS block_label, b.sort_order AS block_order
       FROM floors f LEFT JOIN blocks b ON b.id = f.block_id
       WHERE f.site_id = ? AND f.block_id IS NOT NULL ORDER BY b.sort_order ASC, f.floor_no ASC`
    )
    .all(siteId) as (FloorRow & { block_label: string | null })[];

  const floors = rows.map((f) => {
    const flats = (
      db
        .prepare(`SELECT id, label, unit_type, area, x_norm, y_norm, boundary FROM flats WHERE floor_id = ? ORDER BY sort_order ASC`)
        .all(f.id) as { id: string; label: string; unit_type: string | null; area: string | null; x_norm: number | null; y_norm: number | null; boundary: string | null }[]
    )
      .filter((fl) => fl.x_norm != null && fl.y_norm != null)
      .map((fl) => ({
        id: fl.id,
        label: fl.label,
        unit_type: fl.unit_type,
        area: fl.area,
        x_norm: fl.x_norm!,
        y_norm: fl.y_norm!,
        boundary: parseBoundary(fl.boundary),
        rooms: (
          db
            .prepare(`SELECT id, name, x_norm, y_norm FROM rooms WHERE flat_id = ? ORDER BY sort_order ASC`)
            .all(fl.id) as { id: string; name: string; x_norm: number | null; y_norm: number | null }[]
        )
          .filter((r) => r.x_norm != null && r.y_norm != null)
          .map((r) => ({ id: r.id, name: r.name, x_norm: r.x_norm!, y_norm: r.y_norm! })),
      }));
    return {
      id: f.id,
      block_label: f.block_label || "Block",
      floor_no: f.floor_no,
      label: f.label || `Floor ${f.floor_no}`,
      drawing: floorDrawingRef(f),
      x_norm: f.x_norm ?? null,
      y_norm: f.y_norm ?? null,
      flats,
    };
  });

  return { site, floors };
}

/* --------------------------- Markups (RFI/Snag/Handover) -------------------- */

export interface MarkupInput {
  type: MarkupType;
  site_id: string;
  floor_id: string | null;
  block_label: string | null;
  floor_label: string | null;
  scope_type: "floor" | "flat" | "room" | null;
  scope_id: string | null;
  scope_label: string | null;
  flat_label: string | null;
  heading: string;
  question: string | null;
  description: string | null;
  image_url: string | null;
  x_norm: number;
  y_norm: number;
}

export function createMarkup(input: MarkupInput): Markup {
  const row: Markup = {
    id: id("mk"),
    type: input.type,
    site_id: input.site_id,
    floor_id: input.floor_id,
    block_label: input.block_label,
    floor_label: input.floor_label,
    scope_type: input.scope_type,
    scope_id: input.scope_id,
    scope_label: input.scope_label,
    flat_label: input.flat_label,
    heading: input.heading,
    question: input.question,
    description: input.description,
    image_url: input.image_url,
    x_norm: input.x_norm,
    y_norm: input.y_norm,
    status: "open",
    created_at: now(),
  };
  db.prepare(
    `INSERT INTO markups
       (id, type, site_id, floor_id, block_label, floor_label, scope_type, scope_id, scope_label, flat_label,
        heading, question, description, image_url, x_norm, y_norm, status, created_at)
     VALUES
       (@id, @type, @site_id, @floor_id, @block_label, @floor_label, @scope_type, @scope_id, @scope_label, @flat_label,
        @heading, @question, @description, @image_url, @x_norm, @y_norm, @status, @created_at)`
  ).run(row as unknown as Record<string, unknown>);
  return row;
}

/** List markups (optionally filtered), each joined to its drawing for display. */
export function listMarkups(filter: {
  type?: MarkupType;
  siteId?: string;
  floorId?: string;
  status?: MarkupStatus;
}): MarkupWithDrawing[] {
  const where: string[] = [];
  const args: Record<string, unknown> = {};
  if (filter.type) (where.push("m.type = @type"), (args.type = filter.type));
  if (filter.siteId) (where.push("m.site_id = @siteId"), (args.siteId = filter.siteId));
  if (filter.floorId) (where.push("m.floor_id = @floorId"), (args.floorId = filter.floorId));
  if (filter.status) (where.push("m.status = @status"), (args.status = filter.status));
  const sql = `SELECT m.*, s.site_name AS site_name FROM markups m
               LEFT JOIN sites s ON s.id = m.site_id
               ${where.length ? "WHERE " + where.join(" AND ") : ""}
               ORDER BY m.created_at DESC`;
  const rows = db.prepare(sql).all(args) as (Markup & { site_name: string | null })[];
  return rows.map((r) => ({ ...r, flat_label: resolveFlatLabel(r), drawing: drawingForFloor(r.floor_id) }));
}

export function getMarkup(markupId: string): MarkupWithDrawing | undefined {
  const r = db
    .prepare(`SELECT m.*, s.site_name AS site_name FROM markups m LEFT JOIN sites s ON s.id = m.site_id WHERE m.id = ?`)
    .get(markupId) as (Markup & { site_name: string | null }) | undefined;
  if (!r) return undefined;
  return { ...r, flat_label: resolveFlatLabel(r), drawing: drawingForFloor(r.floor_id) };
}

export function updateMarkup(
  markupId: string,
  patch: Partial<Pick<Markup, "heading" | "question" | "description" | "status">>
): Markup | undefined {
  const cur = db.prepare(`SELECT * FROM markups WHERE id = ?`).get(markupId) as Markup | undefined;
  if (!cur) return undefined;
  const next: Markup = {
    ...cur,
    heading: patch.heading ?? cur.heading,
    question: patch.question !== undefined ? patch.question : cur.question,
    description: patch.description !== undefined ? patch.description : cur.description,
    status: patch.status ?? cur.status,
  };
  db.prepare(
    `UPDATE markups SET heading=@heading, question=@question, description=@description, status=@status WHERE id=@id`
  ).run(next as unknown as Record<string, unknown>);
  return next;
}

export function deleteMarkup(markupId: string): boolean {
  const cur = db.prepare(`SELECT image_url FROM markups WHERE id = ?`).get(markupId) as { image_url: string | null } | undefined;
  if (!cur) return false;
  db.prepare(`DELETE FROM markups WHERE id = ?`).run(markupId);
  if (cur.image_url) deleteUpload(cur.image_url);
  return true;
}

/** Resolve a floor's drawing reference (for rendering a markup's pin). */
function drawingForFloor(floorId: string | null): DrawingRef | null {
  if (!floorId) return null;
  const f = db.prepare(`SELECT * FROM floors WHERE id = ?`).get(floorId) as FloorRow | undefined;
  return f ? floorDrawingRef(f) : null;
}

/** The flat a markup belongs to: the value stored at creation, else resolved from
 *  the room/flat the markup is scoped to (so markups made before flat_label
 *  existed still show their flat). */
function resolveFlatLabel(m: Pick<Markup, "flat_label" | "scope_type" | "scope_id">): string | null {
  if (m.flat_label) return m.flat_label;
  if (!m.scope_id) return null;
  if (m.scope_type === "flat") {
    const fl = db.prepare(`SELECT label FROM flats WHERE id = ?`).get(m.scope_id) as { label: string } | undefined;
    return fl?.label ?? null;
  }
  if (m.scope_type === "room") {
    const r = db
      .prepare(`SELECT fl.label AS label FROM rooms r JOIN flats fl ON fl.id = r.flat_id WHERE r.id = ?`)
      .get(m.scope_id) as { label: string } | undefined;
    return r?.label ?? null;
  }
  return null;
}
