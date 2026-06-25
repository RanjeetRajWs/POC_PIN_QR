import { q, getClient, id, now, token } from "./db";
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
// Data-access functions. Thin, typed wrappers over the libSQL statements so
// API routes stay declarative. All functions are async (libSQL is async).
// ---------------------------------------------------------------------------

/* ----------------------------- Sites ----------------------------- */

export async function listSites(): Promise<Site[]> {
  return q.all<Site>(`SELECT * FROM sites ORDER BY created_at DESC`);
}

export async function getSite(siteId: string): Promise<Site | undefined> {
  return q.get<Site>(`SELECT * FROM sites WHERE id = ?`, [siteId]);
}

export async function createSite(input: {
  site_name: string;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
  construction_start_date?: string | null;
}): Promise<Site> {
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
  await q.run(
    `INSERT INTO sites (id, site_name, address, lat, lng, construction_start_date, created_by, created_at)
     VALUES (@id, @site_name, @address, @lat, @lng, @construction_start_date, @created_by, @created_at)`,
    site
  );
  return site;
}

/** Update a building's editable details (rename, re-address, move pin, dates). */
export async function updateSite(
  siteId: string,
  patch: Partial<Pick<Site, "site_name" | "address" | "lat" | "lng" | "construction_start_date">>
): Promise<Site | undefined> {
  const cur = await getSite(siteId);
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
  await q.run(
    `UPDATE sites SET site_name=@site_name, address=@address, lat=@lat, lng=@lng,
       construction_start_date=@construction_start_date WHERE id=@id`,
    next
  );
  return next;
}

/* ----------------------------- Drawings ----------------------------- */

export async function listDrawings(siteId: string): Promise<(Drawing & { pin_count: number })[]> {
  return q.all<Drawing & { pin_count: number }>(
    `SELECT d.*, (SELECT COUNT(*) FROM pins p WHERE p.drawing_id = d.id) AS pin_count
     FROM drawings d
     WHERE d.site_id = ?
     ORDER BY d.floor_no ASC, d.sort_order ASC, d.page_no ASC`,
    [siteId]
  );
}

export async function getDrawing(drawingId: string): Promise<Drawing | undefined> {
  return q.get<Drawing>(`SELECT * FROM drawings WHERE id = ?`, [drawingId]);
}

async function ensureFloor(siteId: string, floorNo: number): Promise<string> {
  const existing = await q.get<{ id: string }>(
    `SELECT id FROM floors WHERE site_id = ? AND floor_no = ?`,
    [siteId, floorNo]
  );
  if (existing) return existing.id;
  const floorId = id("floor");
  await q.run(`INSERT INTO floors (id, site_id, floor_no, label) VALUES (?, ?, ?, ?)`, [
    floorId,
    siteId,
    floorNo,
    `Floor ${floorNo}`,
  ]);
  return floorId;
}

export async function createDrawing(input: {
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
}): Promise<Drawing> {
  // floor_no <= 0 is the "unassigned / document-library" sentinel: such uploads
  // are not tied to a floor (the wizard builds floors separately), so we skip
  // ensureFloor to avoid leaving orphan block_id=NULL floor rows behind.
  const floorId = input.floor_no > 0 ? await ensureFloor(input.site_id, input.floor_no) : null;
  const maxOrder = await q.get<{ m: number }>(
    `SELECT COALESCE(MAX(sort_order), 0) AS m FROM drawings WHERE site_id = ?`,
    [input.site_id]
  );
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
    sort_order: (maxOrder?.m ?? 0) + 1,
    floor_span: Math.max(1, Math.floor(input.floor_span ?? 1)),
    doc_group: input.doc_group ?? null,
    doc_category: input.doc_category ?? null,
    superseded: 0,
    expiry_date: null,
    created_at: now(),
  };
  await q.run(
    `INSERT INTO drawings
       (id, site_id, floor_id, label, floor_no, file_type, file_url, page_no, has_text_layer, sort_order, floor_span, doc_group, doc_category, superseded, expiry_date, created_at)
     VALUES
       (@id, @site_id, @floor_id, @label, @floor_no, @file_type, @file_url, @page_no, @has_text_layer, @sort_order, @floor_span, @doc_group, @doc_category, @superseded, @expiry_date, @created_at)`,
    drawing
  );
  return drawing;
}

export async function updateDrawing(
  drawingId: string,
  patch: Partial<Pick<Drawing, "label" | "floor_no" | "sort_order" | "floor_span" | "doc_group" | "doc_category" | "superseded" | "expiry_date">>
): Promise<Drawing | undefined> {
  const d = await getDrawing(drawingId);
  if (!d) return undefined;
  const next = { ...d, ...patch };
  if (patch.floor_span !== undefined) next.floor_span = Math.max(1, Math.floor(patch.floor_span));
  if (patch.floor_no !== undefined && patch.floor_no !== d.floor_no) {
    next.floor_id = patch.floor_no > 0 ? await ensureFloor(d.site_id, patch.floor_no) : null;
  }
  await q.run(
    `UPDATE drawings SET label=@label, floor_no=@floor_no, floor_id=@floor_id, sort_order=@sort_order, floor_span=@floor_span,
       doc_group=@doc_group, doc_category=@doc_category, superseded=@superseded, expiry_date=@expiry_date WHERE id=@id`,
    next
  );
  return next;
}

/**
 * Remove the stored upload backing `fileUrl` only if no remaining drawing row
 * still references it. Multi-page PDFs register one Drawing per page sharing a
 * single file, so we ref-count by file_url before deleting.
 */
async function removeFileIfOrphaned(fileUrl: string): Promise<void> {
  const refs = await q.get<{ n: number }>(`SELECT COUNT(*) AS n FROM drawings WHERE file_url = ?`, [fileUrl]);
  if ((refs?.n ?? 0) === 0) await deleteUpload(fileUrl);
}

export async function deleteDrawing(drawingId: string): Promise<void> {
  const d = await getDrawing(drawingId);
  await q.run(`DELETE FROM drawings WHERE id = ?`, [drawingId]);
  if (d) await removeFileIfOrphaned(d.file_url);
}

export async function deleteSite(siteId: string): Promise<boolean> {
  // Collect the files before the cascade removes the drawing rows, then delete
  // any that are now unreferenced. (FK ON DELETE CASCADE clears blocks/floors/
  // flats/rooms/drawings/pins/qr_codes; uploaded files + the polymorphic
  // `barcodes` rows are not FK-linked, so sweep them explicitly here.)
  const fileUrls = (
    await q.all<{ file_url: string }>(`SELECT DISTINCT file_url FROM drawings WHERE site_id = ?`, [siteId])
  ).map((r) => r.file_url);
  const orphanBarcodes = await listBarcodes(siteId);
  const res = await q.run(`DELETE FROM sites WHERE id = ?`, [siteId]);
  if (res.changes === 0) return false;
  for (const url of fileUrls) await removeFileIfOrphaned(url);
  for (const b of orphanBarcodes) await q.run(`DELETE FROM barcodes WHERE id = ?`, [b.id]);
  return true;
}

/* ----------------------------- Pins + QR ----------------------------- */

export async function listPins(drawingId: string): Promise<Pin[]> {
  return q.all<Pin>(`SELECT * FROM pins WHERE drawing_id = ? ORDER BY created_at ASC`, [drawingId]);
}

export async function getPinWithQr(pinId: string): Promise<(Pin & { qr?: QrCode }) | undefined> {
  const pin = await q.get<Pin>(`SELECT * FROM pins WHERE id = ?`, [pinId]);
  if (!pin) return undefined;
  const qr = await q.get<QrCode>(`SELECT * FROM qr_codes WHERE location_id = ?`, [pinId]);
  return { ...pin, qr };
}

export async function createPin(input: { drawing_id: string; x_norm: number; y_norm: number }): Promise<Pin> {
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
  await q.run(
    `INSERT INTO pins (id, drawing_id, x_norm, y_norm, site_location, site_name, floor_no, flat_no, room_name, extra_json, created_at)
     VALUES (@id, @drawing_id, @x_norm, @y_norm, @site_location, @site_name, @floor_no, @flat_no, @room_name, @extra_json, @created_at)`,
    pin
  );
  return pin;
}

const REQUIRED_FIELDS: (keyof Pin)[] = ["site_location", "site_name", "floor_no", "flat_no", "room_name"];

export async function updatePin(
  pinId: string,
  patch: Partial<Pick<Pin, "x_norm" | "y_norm" | "site_location" | "site_name" | "floor_no" | "flat_no" | "room_name" | "extra_json">>
): Promise<(Pin & { qr?: QrCode }) | undefined> {
  const existing = await q.get<Pin>(`SELECT * FROM pins WHERE id = ?`, [pinId]);
  if (!existing) return undefined;
  const next = { ...existing, ...patch };
  await q.run(
    `UPDATE pins SET
       x_norm=@x_norm, y_norm=@y_norm, site_location=@site_location, site_name=@site_name,
       floor_no=@floor_no, flat_no=@flat_no, room_name=@room_name, extra_json=@extra_json
     WHERE id=@id`,
    next
  );
  return getPinWithQr(pinId);
}

export async function deletePin(pinId: string): Promise<void> {
  await q.run(`DELETE FROM pins WHERE id = ?`, [pinId]);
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
export async function mintQr(pinId: string, origin: string): Promise<QrCode> {
  const existing = await q.get<QrCode>(`SELECT * FROM qr_codes WHERE location_id = ?`, [pinId]);
  if (existing) {
    // Keep the stored target_url in sync with the current origin (POC convenience).
    const target = `${origin}/v/${existing.public_token}`;
    if (existing.target_url !== target) {
      await q.run(`UPDATE qr_codes SET target_url = ? WHERE id = ?`, [target, existing.id]);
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
  await q.run(
    `INSERT INTO qr_codes (id, location_id, public_token, target_url, status, scan_count, created_at)
     VALUES (@id, @location_id, @public_token, @target_url, @status, @scan_count, @created_at)`,
    qr
  );
  return qr;
}

/* ----------------------------- Public scan view ----------------------------- */

export async function getPublicLocation(publicToken: string): Promise<PublicLocation | undefined> {
  const qr = await q.get<QrCode>(`SELECT * FROM qr_codes WHERE public_token = ?`, [publicToken]);
  if (!qr || qr.status !== "active") return undefined;
  const pin = await q.get<Pin>(`SELECT * FROM pins WHERE id = ?`, [qr.location_id]);
  if (!pin) return undefined;
  const drawing = await q.get<Drawing>(`SELECT * FROM drawings WHERE id = ?`, [pin.drawing_id]);
  if (!drawing) return undefined;
  const site = await q.get<Site>(`SELECT * FROM sites WHERE id = ?`, [drawing.site_id]);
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

export async function incrementScan(publicToken: string): Promise<void> {
  await q.run(`UPDATE qr_codes SET scan_count = scan_count + 1 WHERE public_token = ?`, [publicToken]);
}

/* ----------------------------- Check-ins ----------------------------- */

// Scanning a building barcode lets anyone check in (site attendance).
export async function createCheckIn(
  siteId: string,
  name: string | null
): Promise<{ id: string; created_at: string; today_count: number }> {
  if (!(await getSite(siteId))) throw new Error("Unknown building");
  const row = { id: id("chk"), site_id: siteId, name: name?.trim() || null, created_at: now() };
  await q.run(`INSERT INTO check_ins (id, site_id, name, created_at) VALUES (@id, @site_id, @name, @created_at)`, row);
  return { id: row.id, created_at: row.created_at, today_count: await countCheckInsToday(siteId) };
}

/** How many check-ins this building has had today (local-ish: matches ISO date). */
export async function countCheckInsToday(siteId: string): Promise<number> {
  const day = now().slice(0, 10);
  const r = await q.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM check_ins WHERE site_id = ? AND substr(created_at, 1, 10) = ?`,
    [siteId, day]
  );
  return r?.n ?? 0;
}

/* ===========================================================================
   Wizard hierarchy: Site → Block → Floor → Flat → Room  +  hierarchical
   barcodes. Drawing analysis happens client-side; the extracted tree is
   persisted here in one transaction per block.
   =========================================================================== */

/* ----------------------------- Blocks ----------------------------- */

export async function listBlocks(siteId: string): Promise<Block[]> {
  return q.all<Block>(`SELECT * FROM blocks WHERE site_id = ? ORDER BY sort_order ASC, created_at ASC`, [siteId]);
}

export async function getBlock(blockId: string): Promise<Block | undefined> {
  return q.get<Block>(`SELECT * FROM blocks WHERE id = ?`, [blockId]);
}

export async function createBlock(input: {
  site_id: string;
  name: string;
  label?: string;
  drawing_id?: string | null;
}): Promise<Block> {
  const maxOrder = await q.get<{ m: number }>(
    `SELECT COALESCE(MAX(sort_order), 0) AS m FROM blocks WHERE site_id = ?`,
    [input.site_id]
  );
  const block: Block = {
    id: id("block"),
    site_id: input.site_id,
    name: input.name,
    label: input.label?.trim() || `Block ${input.name}`,
    sort_order: (maxOrder?.m ?? 0) + 1,
    drawing_id: input.drawing_id ?? null,
    created_at: now(),
  };
  await q.run(
    `INSERT INTO blocks (id, site_id, name, label, sort_order, drawing_id, created_at)
     VALUES (@id, @site_id, @name, @label, @sort_order, @drawing_id, @created_at)`,
    block
  );
  return block;
}

/**
 * Persist a block's analysed drawing as Floor → Flat → Room rows in one
 * transaction. Each block gets its own floor rows (floors are unique per block).
 */
export async function bulkCreateBlockTree(
  blockId: string,
  drawingId: string | null,
  floors: ExtractedFloor[]
): Promise<{ floors: number; flats: number; rooms: number }> {
  const block = await getBlock(blockId);
  if (!block) throw new Error("Block not found");

  const counts = { floors: 0, flats: 0, rooms: 0 };
  // Flats are numbered sequentially across the whole building — "Flat 1", "Flat 2", …
  let flatSeq = 0;

  const tx = await getClient().transaction("write");
  try {
    // Replace any previously-extracted floors for this block (idempotent re-runs).
    await tx.execute({ sql: `DELETE FROM floors WHERE block_id = ?`, args: [blockId] });

    for (const f of floors) {
      const floorId = id("floor");
      await tx.execute({
        sql: `INSERT INTO floors (id, site_id, block_id, floor_no, label, drawing_id, page_no)
              VALUES (@id, @site_id, @block_id, @floor_no, @label, @drawing_id, @page_no)`,
        args: {
          id: floorId,
          site_id: block.site_id,
          block_id: blockId,
          floor_no: f.floor_no,
          label: f.label,
          drawing_id: f.drawing_id ?? drawingId ?? null, // per-floor source when merged
          page_no: f.page_no,
        },
      });
      counts.floors++;

      for (let fi = 0; fi < f.flats.length; fi++) {
        const flat = f.flats[fi];
        flatSeq++;
        const flatId = id("flat");
        await tx.execute({
          sql: `INSERT INTO flats (id, floor_id, flat_no, label, unit_type, area, x_norm, y_norm, sort_order, created_at)
                VALUES (@id, @floor_id, @flat_no, @label, @unit_type, @area, @x_norm, @y_norm, @sort_order, @created_at)`,
          args: {
            id: flatId,
            floor_id: floorId,
            flat_no: String(flatSeq),
            label: `Flat ${flatSeq}`,
            unit_type: flat.unit_type ?? null,
            area: flat.area ?? null,
            x_norm: flat.x_norm,
            y_norm: flat.y_norm,
            sort_order: fi,
            created_at: now(),
          },
        });
        counts.flats++;

        for (let ri = 0; ri < flat.rooms.length; ri++) {
          const room = flat.rooms[ri];
          await tx.execute({
            sql: `INSERT INTO rooms (id, flat_id, name, area, x_norm, y_norm, sort_order, created_at)
                  VALUES (@id, @flat_id, @name, @area, @x_norm, @y_norm, @sort_order, @created_at)`,
            args: {
              id: id("room"),
              flat_id: flatId,
              name: room.name,
              area: room.area ?? null,
              x_norm: room.x_norm,
              y_norm: room.y_norm,
              sort_order: ri,
              created_at: now(),
            },
          });
          counts.rooms++;
        }
      }
    }
    await tx.commit();
  } catch (e) {
    await tx.rollback();
    throw e;
  }
  return counts;
}

/* ----------------------------- Project tree ----------------------------- */

export async function getProjectTree(siteId: string): Promise<ProjectTree | undefined> {
  const site = await getSite(siteId);
  if (!site) return undefined;

  const blocks = await listBlocks(siteId);
  const allFloors = await q.all<FloorNode & { site_id: string }>(
    `SELECT * FROM floors WHERE site_id = ? ORDER BY floor_no ASC`,
    [siteId]
  );
  const flats = await q.all<Flat>(
    `SELECT fl.* FROM flats fl JOIN floors f ON f.id = fl.floor_id WHERE f.site_id = ?
     ORDER BY fl.sort_order ASC`,
    [siteId]
  );
  const rooms = await q.all<Room>(
    `SELECT r.* FROM rooms r JOIN flats fl ON fl.id = r.flat_id JOIN floors f ON f.id = fl.floor_id
     WHERE f.site_id = ? ORDER BY r.sort_order ASC`,
    [siteId]
  );

  const roomsByFlat = new Map<string, Room[]>();
  for (const r of rooms) (roomsByFlat.get(r.flat_id) ?? roomsByFlat.set(r.flat_id, []).get(r.flat_id)!).push(r);
  const flatsByFloor = new Map<string, Flat[]>();
  for (const fl of flats) (flatsByFloor.get(fl.floor_id) ?? flatsByFloor.set(fl.floor_id, []).get(fl.floor_id)!).push(fl);
  const floorsByBlock = new Map<string | null, typeof allFloors>();
  for (const f of allFloors)
    (floorsByBlock.get(f.block_id) ?? floorsByBlock.set(f.block_id, []).get(f.block_id)!).push(f);

  const buildFloor = async (f: (typeof allFloors)[number]): Promise<FloorNode> => ({
    id: f.id,
    block_id: f.block_id,
    floor_no: f.floor_no,
    label: f.label,
    drawing_id: f.drawing_id,
    page_no: f.page_no,
    x_norm: f.x_norm ?? null,
    y_norm: f.y_norm ?? null,
    drawing: await floorDrawingRef(f),
    flats: (flatsByFloor.get(f.id) ?? []).map((fl) => ({
      ...fl,
      rooms: roomsByFlat.get(fl.id) ?? [],
    })),
  });

  const blockNodes: BlockNode[] = await Promise.all(
    blocks.map(async (b) => ({
      ...b,
      floors: await Promise.all((floorsByBlock.get(b.id) ?? []).map(buildFloor)),
    }))
  );

  return { site, blocks: blockNodes };
}

/* ----------------------------- Barcodes ----------------------------- */

/** Resolve a node's printable label (used when minting its barcode). */
async function nodeLabel(type: BarcodeTargetType, targetId: string): Promise<string | undefined> {
  switch (type) {
    case "site": {
      const s = await getSite(targetId);
      return s?.site_name;
    }
    case "block": {
      const b = await getBlock(targetId);
      return b?.label;
    }
    case "floor": {
      const f = await q.get<{ label: string | null; floor_no: number }>(`SELECT * FROM floors WHERE id = ?`, [targetId]);
      return f ? f.label || `Floor ${f.floor_no}` : undefined;
    }
    case "flat": {
      const fl = await q.get<{ label: string }>(`SELECT label FROM flats WHERE id = ?`, [targetId]);
      return fl?.label;
    }
    case "room": {
      const r = await q.get<{ name: string; flat: string }>(
        `SELECT r.name, fl.label AS flat FROM rooms r JOIN flats fl ON fl.id = r.flat_id WHERE r.id = ?`,
        [targetId]
      );
      return r ? `${r.flat} · ${r.name}` : undefined;
    }
  }
}

/** Mint (or return the existing) barcode for a tree node; keeps target_url fresh. */
export async function mintBarcode(type: BarcodeTargetType, targetId: string, origin: string): Promise<Barcode> {
  const existing = await q.get<Barcode>(`SELECT * FROM barcodes WHERE target_type = ? AND target_id = ?`, [
    type,
    targetId,
  ]);
  if (existing) {
    const target = `${origin}/v/${existing.public_token}`;
    if (existing.target_url !== target) {
      await q.run(`UPDATE barcodes SET target_url = ? WHERE id = ?`, [target, existing.id]);
      existing.target_url = target;
    }
    return existing;
  }
  const label = await nodeLabel(type, targetId);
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
  await q.run(
    `INSERT INTO barcodes (id, target_type, target_id, label, public_token, target_url, status, scan_count, created_at)
     VALUES (@id, @target_type, @target_id, @label, @public_token, @target_url, @status, @scan_count, @created_at)`,
    bc
  );
  return bc;
}

export async function listBarcodes(siteId: string): Promise<Barcode[]> {
  // Barcodes for any node belonging to this site (resolved per type).
  const all = await q.all<Barcode>(`SELECT * FROM barcodes`);
  const flags = await Promise.all(all.map((b) => barcodeBelongsToSite(b, siteId)));
  return all.filter((_, i) => flags[i]);
}

async function barcodeBelongsToSite(b: Barcode, siteId: string): Promise<boolean> {
  switch (b.target_type) {
    case "site":
      return b.target_id === siteId;
    case "block":
      return (await getBlock(b.target_id))?.site_id === siteId;
    case "floor":
      return (
        (await q.get<{ site_id: string }>(`SELECT site_id FROM floors WHERE id = ?`, [b.target_id]))?.site_id === siteId
      );
    case "flat":
      return (
        (
          await q.get<{ s: string }>(
            `SELECT f.site_id AS s FROM flats fl JOIN floors f ON f.id = fl.floor_id WHERE fl.id = ?`,
            [b.target_id]
          )
        )?.s === siteId
      );
    case "room":
      return (
        (
          await q.get<{ s: string }>(
            `SELECT f.site_id AS s FROM rooms r JOIN flats fl ON fl.id = r.flat_id JOIN floors f ON f.id = fl.floor_id WHERE r.id = ?`,
            [b.target_id]
          )
        )?.s === siteId
      );
  }
}

/** Delete barcodes whose target node no longer exists (run after structural
 *  deletes, which cascade child rows but leave the unlinked `barcodes` table). */
export async function pruneOrphanBarcodes(): Promise<number> {
  const all = await q.all<{ id: string; target_type: BarcodeTargetType; target_id: string }>(
    `SELECT id, target_type, target_id FROM barcodes`
  );
  let removed = 0;
  for (const b of all) {
    if ((await nodeLabel(b.target_type, b.target_id)) === undefined) {
      await q.run(`DELETE FROM barcodes WHERE id = ?`, [b.id]);
      removed++;
    }
  }
  return removed;
}

/* ----------------------------- Edit / delete nodes ----------------------------- */

export async function updateBlock(blockId: string, patch: { name?: string; label?: string }): Promise<Block | undefined> {
  const b = await getBlock(blockId);
  if (!b) return undefined;
  const next = {
    ...b,
    name: patch.name?.trim() || b.name,
    label: patch.label?.trim() || b.label,
  };
  await q.run(`UPDATE blocks SET name=@name, label=@label WHERE id=@id`, next);
  return next;
}

export async function deleteBlock(blockId: string): Promise<boolean> {
  const res = await q.run(`DELETE FROM blocks WHERE id = ?`, [blockId]);
  if (res.changes === 0) return false;
  await pruneOrphanBarcodes();
  return true;
}

export async function updateFloor(
  floorId: string,
  patch: { label?: string; floor_no?: number; x_norm?: number; y_norm?: number }
): Promise<boolean> {
  const f = await q.get<{ label: string | null; floor_no: number; x_norm: number | null; y_norm: number | null }>(
    `SELECT * FROM floors WHERE id = ?`,
    [floorId]
  );
  if (!f) return false;
  const label = patch.label !== undefined ? patch.label : f.label;
  const floorNo = patch.floor_no !== undefined && Number.isFinite(patch.floor_no) ? patch.floor_no : f.floor_no;
  const x = patch.x_norm !== undefined ? patch.x_norm : f.x_norm;
  const y = patch.y_norm !== undefined ? patch.y_norm : f.y_norm;
  await q.run(`UPDATE floors SET label=?, floor_no=?, x_norm=?, y_norm=? WHERE id=?`, [label, floorNo, x, y, floorId]);
  return true;
}

export async function deleteFloor(floorId: string): Promise<boolean> {
  const res = await q.run(`DELETE FROM floors WHERE id = ?`, [floorId]);
  if (res.changes === 0) return false;
  await pruneOrphanBarcodes();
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

export async function updateFlat(
  flatId: string,
  patch: { label?: string; flat_no?: string; unit_type?: string | null; area?: string | null; x_norm?: number; y_norm?: number; boundary?: string | null }
): Promise<boolean> {
  const fl = await q.get<Flat>(`SELECT * FROM flats WHERE id = ?`, [flatId]);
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
  await q.run(
    `UPDATE flats SET label=@label, flat_no=@flat_no, unit_type=@unit_type, area=@area, x_norm=@x_norm, y_norm=@y_norm, boundary=@boundary WHERE id=@id`,
    next
  );
  return true;
}

export async function deleteFlat(flatId: string): Promise<boolean> {
  const res = await q.run(`DELETE FROM flats WHERE id = ?`, [flatId]);
  if (res.changes === 0) return false;
  await pruneOrphanBarcodes();
  return true;
}

export async function updateRoom(
  roomId: string,
  patch: { name?: string; area?: string | null; x_norm?: number; y_norm?: number }
): Promise<boolean> {
  const r = await q.get<Room>(`SELECT * FROM rooms WHERE id = ?`, [roomId]);
  if (!r) return false;
  const next = {
    name: patch.name?.trim() || r.name,
    area: patch.area !== undefined ? patch.area : r.area,
    x_norm: patch.x_norm !== undefined ? patch.x_norm : r.x_norm,
    y_norm: patch.y_norm !== undefined ? patch.y_norm : r.y_norm,
    id: roomId,
  };
  await q.run(`UPDATE rooms SET name=@name, area=@area, x_norm=@x_norm, y_norm=@y_norm WHERE id=@id`, next);
  return true;
}

export async function deleteRoom(roomId: string): Promise<boolean> {
  const res = await q.run(`DELETE FROM rooms WHERE id = ?`, [roomId]);
  if (res.changes === 0) return false;
  await pruneOrphanBarcodes();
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
async function floorDrawingRef(f: FloorRow): Promise<DrawingRef | null> {
  if (!f.drawing_id) return null;
  const d = await getDrawing(f.drawing_id);
  if (!d) return null;
  return { file_url: d.file_url, file_type: d.file_type, page_no: f.page_no, label: f.label || `Floor ${f.floor_no}` };
}

async function floorsOf(where: "site" | "block", id: string): Promise<FloorRow[]> {
  // Only block-scoped floors are part of the new model; ignore legacy strays
  // (block_id NULL) that the drawing-upload's ensureFloor may have created.
  const sql =
    where === "site"
      ? `SELECT * FROM floors WHERE site_id = ? AND block_id IS NOT NULL ORDER BY floor_no ASC`
      : `SELECT * FROM floors WHERE block_id = ? ORDER BY floor_no ASC`;
  return q.all<FloorRow>(sql, [id]);
}

export async function incrementBarcodeScan(token: string): Promise<void> {
  await q.run(`UPDATE barcodes SET scan_count = scan_count + 1 WHERE public_token = ?`, [token]);
}

/** Build a synthesized floor: the base plan + every flat/room overlaid (only
 *  those with positions). Optionally flag a target flat/room as the scanned one. */
async function floorScan(f: FloorRow, targetFlatId?: string, targetRoomId?: string): Promise<ScanFloor | null> {
  const drawing = await floorDrawingRef(f);
  if (!drawing) return null;
  const flatRows = await q.all<Flat>(`SELECT * FROM flats WHERE floor_id = ? ORDER BY sort_order ASC`, [f.id]);
  const flats: ScanFlat[] = await Promise.all(
    flatRows
      .filter((fl) => fl.x_norm != null && fl.y_norm != null)
      .map(async (fl) => {
        const roomRows = await q.all<Room>(`SELECT * FROM rooms WHERE flat_id = ? ORDER BY sort_order ASC`, [fl.id]);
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
      })
  );
  return { floor_id: f.id, label: f.label || `Floor ${f.floor_no}`, drawing, flats };
}

/**
 * Resolve a scanned token. Barcodes resolve to one or more synthesized floor
 * plans (base drawing + every flat/room/area/type overlaid), with the scanned
 * node flagged. Legacy pin tokens fall back to the existing pin view.
 */
export async function resolveScan(token: string): Promise<ScanResult | undefined> {
  const bc = await q.get<Barcode>(`SELECT * FROM barcodes WHERE public_token = ?`, [token]);
  if (bc && bc.status === "active") return resolveBarcode(bc);

  const loc = await getPublicLocation(token);
  if (loc) return { kind: "pin", ...loc };
  return undefined;
}

async function resolveBarcode(bc: Barcode): Promise<ScanResult | undefined> {
  const { target_type: type, target_id: id, label } = bc;
  const base = { kind: "barcode" as const, token: bc.public_token, target_type: type, label };
  const pack = async (siteId: string, floors: ScanFloor[]): Promise<ScanResult | undefined> => {
    const site = await getSite(siteId);
    if (!site) return undefined;
    return { ...base, site, floors };
  };
  const floorById = (fid: string) => q.get<FloorRow>(`SELECT * FROM floors WHERE id = ?`, [fid]);
  const scanFloors = async (rows: FloorRow[]): Promise<ScanFloor[]> =>
    (await Promise.all(rows.map((f) => floorScan(f)))).filter((x): x is ScanFloor => !!x);

  if (type === "site") {
    return pack(id, await scanFloors(await floorsOf("site", id)));
  }
  if (type === "block") {
    const block = await getBlock(id);
    if (!block) return undefined;
    return pack(block.site_id, await scanFloors(await floorsOf("block", id)));
  }
  if (type === "floor") {
    const f = await floorById(id);
    if (!f) return undefined;
    const fs = await floorScan(f);
    return pack(f.site_id, fs ? [fs] : []);
  }
  if (type === "flat") {
    const fl = await q.get<Flat>(`SELECT * FROM flats WHERE id = ?`, [id]);
    if (!fl) return undefined;
    const f = await floorById(fl.floor_id);
    if (!f) return undefined;
    const fs = await floorScan(f, fl.id);
    return pack(f.site_id, fs ? [fs] : []);
  }
  if (type === "room") {
    const r = await q.get<Room>(`SELECT * FROM rooms WHERE id = ?`, [id]);
    if (!r) return undefined;
    const fl = await q.get<Flat>(`SELECT * FROM flats WHERE id = ?`, [r.flat_id]);
    if (!fl) return undefined;
    const f = await floorById(fl.floor_id);
    if (!f) return undefined;
    const fs = await floorScan(f, fl.id, r.id);
    return pack(f.site_id, fs ? [fs] : []);
  }
  return undefined;
}

/**
 * "Pins" section: every floor of a site with its drawing + all its flats pinned
 * (the "final drawing with all details"). Floors without a drawing are omitted.
 */
export async function getSitePins(siteId: string): Promise<SitePins | undefined> {
  const site = await getSite(siteId);
  if (!site) return undefined;

  const rows = await q.all<FloorRow & { block_label: string | null }>(
    `SELECT f.*, b.label AS block_label, b.sort_order AS block_order
     FROM floors f LEFT JOIN blocks b ON b.id = f.block_id
     WHERE f.site_id = ? AND f.block_id IS NOT NULL ORDER BY b.sort_order ASC, f.floor_no ASC`,
    [siteId]
  );

  const floors = await Promise.all(
    rows.map(async (f) => {
      const flatRows = await q.all<{
        id: string;
        label: string;
        unit_type: string | null;
        area: string | null;
        x_norm: number | null;
        y_norm: number | null;
        boundary: string | null;
      }>(
        `SELECT id, label, unit_type, area, x_norm, y_norm, boundary FROM flats WHERE floor_id = ? ORDER BY sort_order ASC`,
        [f.id]
      );
      const flats = await Promise.all(
        flatRows
          .filter((fl) => fl.x_norm != null && fl.y_norm != null)
          .map(async (fl) => ({
            id: fl.id,
            label: fl.label,
            unit_type: fl.unit_type,
            area: fl.area,
            x_norm: fl.x_norm!,
            y_norm: fl.y_norm!,
            boundary: parseBoundary(fl.boundary),
            rooms: (
              await q.all<{ id: string; name: string; x_norm: number | null; y_norm: number | null }>(
                `SELECT id, name, x_norm, y_norm FROM rooms WHERE flat_id = ? ORDER BY sort_order ASC`,
                [fl.id]
              )
            )
              .filter((r) => r.x_norm != null && r.y_norm != null)
              .map((r) => ({ id: r.id, name: r.name, x_norm: r.x_norm!, y_norm: r.y_norm! })),
          }))
      );
      return {
        id: f.id,
        block_label: f.block_label || "Block",
        floor_no: f.floor_no,
        label: f.label || `Floor ${f.floor_no}`,
        drawing: await floorDrawingRef(f),
        x_norm: f.x_norm ?? null,
        y_norm: f.y_norm ?? null,
        flats,
      };
    })
  );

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

export async function createMarkup(input: MarkupInput): Promise<Markup> {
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
  await q.run(
    `INSERT INTO markups
       (id, type, site_id, floor_id, block_label, floor_label, scope_type, scope_id, scope_label, flat_label,
        heading, question, description, image_url, x_norm, y_norm, status, created_at)
     VALUES
       (@id, @type, @site_id, @floor_id, @block_label, @floor_label, @scope_type, @scope_id, @scope_label, @flat_label,
        @heading, @question, @description, @image_url, @x_norm, @y_norm, @status, @created_at)`,
    row as unknown as Record<string, unknown>
  );
  return row;
}

/** List markups (optionally filtered), each joined to its drawing for display. */
export async function listMarkups(filter: {
  type?: MarkupType;
  siteId?: string;
  floorId?: string;
  status?: MarkupStatus;
}): Promise<MarkupWithDrawing[]> {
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
  const rows = await q.all<Markup & { site_name: string | null }>(sql, args);
  return Promise.all(
    rows.map(async (r) => ({ ...r, flat_label: await resolveFlatLabel(r), drawing: await drawingForFloor(r.floor_id) }))
  );
}

export async function getMarkup(markupId: string): Promise<MarkupWithDrawing | undefined> {
  const r = await q.get<Markup & { site_name: string | null }>(
    `SELECT m.*, s.site_name AS site_name FROM markups m LEFT JOIN sites s ON s.id = m.site_id WHERE m.id = ?`,
    [markupId]
  );
  if (!r) return undefined;
  return { ...r, flat_label: await resolveFlatLabel(r), drawing: await drawingForFloor(r.floor_id) };
}

export async function updateMarkup(
  markupId: string,
  patch: Partial<Pick<Markup, "heading" | "question" | "description" | "status">>
): Promise<Markup | undefined> {
  const cur = await q.get<Markup>(`SELECT * FROM markups WHERE id = ?`, [markupId]);
  if (!cur) return undefined;
  const next: Markup = {
    ...cur,
    heading: patch.heading ?? cur.heading,
    question: patch.question !== undefined ? patch.question : cur.question,
    description: patch.description !== undefined ? patch.description : cur.description,
    status: patch.status ?? cur.status,
  };
  await q.run(
    `UPDATE markups SET heading=@heading, question=@question, description=@description, status=@status WHERE id=@id`,
    next as unknown as Record<string, unknown>
  );
  return next;
}

export async function deleteMarkup(markupId: string): Promise<boolean> {
  const cur = await q.get<{ image_url: string | null }>(`SELECT image_url FROM markups WHERE id = ?`, [markupId]);
  if (!cur) return false;
  await q.run(`DELETE FROM markups WHERE id = ?`, [markupId]);
  if (cur.image_url) await deleteUpload(cur.image_url);
  return true;
}

/** Resolve a floor's drawing reference (for rendering a markup's pin). */
async function drawingForFloor(floorId: string | null): Promise<DrawingRef | null> {
  if (!floorId) return null;
  const f = await q.get<FloorRow>(`SELECT * FROM floors WHERE id = ?`, [floorId]);
  return f ? floorDrawingRef(f) : null;
}

/** The flat a markup belongs to: the value stored at creation, else resolved from
 *  the room/flat the markup is scoped to (so markups made before flat_label
 *  existed still show their flat). */
async function resolveFlatLabel(m: Pick<Markup, "flat_label" | "scope_type" | "scope_id">): Promise<string | null> {
  if (m.flat_label) return m.flat_label;
  if (!m.scope_id) return null;
  if (m.scope_type === "flat") {
    const fl = await q.get<{ label: string }>(`SELECT label FROM flats WHERE id = ?`, [m.scope_id]);
    return fl?.label ?? null;
  }
  if (m.scope_type === "room") {
    const r = await q.get<{ label: string }>(
      `SELECT fl.label AS label FROM rooms r JOIN flats fl ON fl.id = r.flat_id WHERE r.id = ?`,
      [m.scope_id]
    );
    return r?.label ?? null;
  }
  return null;
}
