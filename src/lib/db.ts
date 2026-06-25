import Database from "better-sqlite3";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";

// ---------------------------------------------------------------------------
// SQLite-backed data layer implementing the relational model from spec §6.
// SQLite (single file) stands in for the recommended hosted PostgreSQL so the
// POC runs with zero setup; the schema mirrors the spec entities 1:1.
// ---------------------------------------------------------------------------

const DATA_DIR = path.resolve(process.cwd(), process.env.DATA_DIR || "data");
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// Reuse one connection across Next.js hot reloads in dev.
const globalForDb = globalThis as unknown as { __sqaDb?: Database.Database };

function init(): Database.Database {
  const db = new Database(path.join(DATA_DIR, "app.db"));
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  db.exec(`
    CREATE TABLE IF NOT EXISTS sites (
      id                      TEXT PRIMARY KEY,
      site_name               TEXT NOT NULL,
      address                 TEXT,
      lat                     REAL,
      lng                     REAL,
      construction_start_date TEXT,
      created_by              TEXT,
      created_at              TEXT NOT NULL
    );

    -- A block == a building within a site (spec extension: multi-block projects).
    CREATE TABLE IF NOT EXISTS blocks (
      id          TEXT PRIMARY KEY,
      site_id     TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
      name        TEXT NOT NULL,             -- short code, e.g. "A"
      label       TEXT NOT NULL,             -- display, e.g. "Block A"
      sort_order  INTEGER NOT NULL DEFAULT 0,
      drawing_id  TEXT REFERENCES drawings(id) ON DELETE SET NULL,
      created_at  TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS floors (
      id        TEXT PRIMARY KEY,
      site_id   TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
      block_id  TEXT REFERENCES blocks(id) ON DELETE CASCADE,
      floor_no  INTEGER NOT NULL,
      label     TEXT,
      drawing_id TEXT REFERENCES drawings(id) ON DELETE SET NULL,
      page_no   INTEGER NOT NULL DEFAULT 1
      -- floors are unique per block; legacy rows have NULL block_id (each kept
      -- distinct by SELECT-before-INSERT in ensureFloor).
    );

    -- A flat/unit on a floor, auto-extracted from the block drawing (reviewable).
    CREATE TABLE IF NOT EXISTS flats (
      id          TEXT PRIMARY KEY,
      floor_id    TEXT NOT NULL REFERENCES floors(id) ON DELETE CASCADE,
      flat_no     TEXT NOT NULL,             -- "03"
      label       TEXT NOT NULL,             -- "A-103"
      unit_type   TEXT,                      -- "2B 3P"
      area        TEXT,                      -- "44.44 m²"
      x_norm      REAL,
      y_norm      REAL,
      sort_order  INTEGER NOT NULL DEFAULT 0,
      created_at  TEXT NOT NULL
    );

    -- A room within a flat, auto-extracted from positioned room labels.
    CREATE TABLE IF NOT EXISTS rooms (
      id          TEXT PRIMARY KEY,
      flat_id     TEXT NOT NULL REFERENCES flats(id) ON DELETE CASCADE,
      name        TEXT NOT NULL,             -- "Bedroom 1"
      area        TEXT,
      x_norm      REAL,
      y_norm      REAL,
      sort_order  INTEGER NOT NULL DEFAULT 0,
      created_at  TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS drawings (
      id             TEXT PRIMARY KEY,
      site_id        TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
      floor_id       TEXT REFERENCES floors(id) ON DELETE SET NULL,
      label          TEXT NOT NULL,
      floor_no       INTEGER NOT NULL DEFAULT 0,
      file_type      TEXT NOT NULL,      -- 'pdf' | 'image'
      file_url       TEXT NOT NULL,
      page_no        INTEGER NOT NULL DEFAULT 1,
      has_text_layer INTEGER NOT NULL DEFAULT 0,
      sort_order     INTEGER NOT NULL DEFAULT 0,
      floor_span     INTEGER NOT NULL DEFAULT 1,  -- one drawing can represent N identical floors
      created_at     TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pins (
      id            TEXT PRIMARY KEY,
      drawing_id    TEXT NOT NULL REFERENCES drawings(id) ON DELETE CASCADE,
      x_norm        REAL NOT NULL,       -- 0..1 relative to drawing (spec §6 note)
      y_norm        REAL NOT NULL,
      site_location TEXT,
      site_name     TEXT,
      floor_no      TEXT,
      flat_no       TEXT,
      room_name     TEXT,
      extra_json    TEXT,
      created_at    TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS qr_codes (
      id           TEXT PRIMARY KEY,
      location_id  TEXT NOT NULL UNIQUE REFERENCES pins(id) ON DELETE CASCADE,
      public_token TEXT NOT NULL UNIQUE,
      target_url   TEXT,
      status       TEXT NOT NULL DEFAULT 'active',  -- 'active' | 'revoked'
      scan_count   INTEGER NOT NULL DEFAULT 0,
      created_at   TEXT NOT NULL
    );

    -- Hierarchical barcodes: one per selected node (site/block/floor/flat/room).
    -- Separate from qr_codes (which is pin-bound) so any tree node can own a code.
    CREATE TABLE IF NOT EXISTS barcodes (
      id           TEXT PRIMARY KEY,
      target_type  TEXT NOT NULL,            -- 'site'|'block'|'floor'|'flat'|'room'
      target_id    TEXT NOT NULL,
      label        TEXT NOT NULL,            -- human label printed on the barcode
      public_token TEXT NOT NULL UNIQUE,
      target_url   TEXT,
      status       TEXT NOT NULL DEFAULT 'active',
      scan_count   INTEGER NOT NULL DEFAULT 0,
      created_at   TEXT NOT NULL,
      UNIQUE (target_type, target_id)
    );

    -- Site annotations dropped on a drawing: RFIs, Snags, Handover items. One
    -- unified table (they share heading/description/image/pin); 'question' is
    -- RFI-only. The pin is scoped to a floor and optionally a flat/room so it can
    -- be constrained to that area.
    CREATE TABLE IF NOT EXISTS markups (
      id          TEXT PRIMARY KEY,
      type        TEXT NOT NULL,            -- 'rfi' | 'snag' | 'handover'
      site_id     TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
      floor_id    TEXT REFERENCES floors(id) ON DELETE SET NULL,
      block_label TEXT,
      floor_label TEXT,
      scope_type  TEXT,                     -- 'floor' | 'flat' | 'room'
      scope_id    TEXT,
      scope_label TEXT,
      flat_label  TEXT,                     -- the flat a room-scoped markup is in
      heading     TEXT NOT NULL,
      question    TEXT,                     -- RFI only
      description TEXT,
      image_url   TEXT,
      x_norm      REAL NOT NULL,            -- 0..1 relative to the drawing
      y_norm      REAL NOT NULL,
      status      TEXT NOT NULL DEFAULT 'open',  -- 'open' | 'closed'
      created_at  TEXT NOT NULL
    );

    -- Site check-ins: scanning a building barcode lets anyone "check in" (site
    -- attendance). One row per check-in.
    CREATE TABLE IF NOT EXISTS check_ins (
      id          TEXT PRIMARY KEY,
      site_id     TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
      name        TEXT,
      created_at  TEXT NOT NULL
    );
  `);

  // Lightweight migrations for DBs created before a column existed.
  const cols = (table: string) =>
    (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
  const addCol = (table: string, col: string, decl: string) => {
    if (cols(table).includes(col)) return;
    try {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${decl}`);
    } catch (e) {
      // Parallel processes (e.g. Next build workers sharing one DB file) can race
      // to add the same column; the loser's "duplicate column" error is harmless.
      if (!String((e as Error).message).toLowerCase().includes("duplicate column")) throw e;
    }
  };

  // A flat's manually-drawn footprint polygon (JSON [{x,y}], normalised 0..1) —
  // the exact, admin-defined boundary used for highlights + pin constraints.
  addCol("flats", "boundary", "TEXT");

  addCol("drawings", "floor_span", "INTEGER NOT NULL DEFAULT 1");
  // Document-library fields: category (Existing/Proposed taxonomy), supersede
  // flag, and an optional expiry date — the building's filing system.
  addCol("drawings", "doc_group", "TEXT");          // 'existing' | 'proposed' | NULL
  addCol("drawings", "doc_category", "TEXT");        // e.g. 'RCP Plans'
  addCol("drawings", "superseded", "INTEGER NOT NULL DEFAULT 0");
  addCol("drawings", "expiry_date", "TEXT");
  addCol("sites", "construction_start_date", "TEXT");
  addCol("floors", "block_id", "TEXT");
  addCol("floors", "drawing_id", "TEXT");
  addCol("floors", "page_no", "INTEGER NOT NULL DEFAULT 1");
  // Optional manual pin for a floor (a "you are here" point set in the wizard).
  addCol("floors", "x_norm", "REAL");
  addCol("floors", "y_norm", "REAL");
  // The flat a markup belongs to (so a room-scoped markup also shows its flat).
  addCol("markups", "flat_label", "TEXT");

  // Drop the legacy UNIQUE(site_id, floor_no) on floors so each block can own a
  // floor with the same number (Block A floor 1 + Block B floor 1). Rebuild the
  // table once if that old unique index is still present.
  const floorIdx = db.prepare(`PRAGMA index_list(floors)`).all() as { name: string; unique: number }[];
  const hasSiteFloorUnique = floorIdx.some((ix) => {
    if (!ix.unique) return false;
    const info = db.prepare(`PRAGMA index_info(${ix.name})`).all() as { name: string }[];
    return info.map((c) => c.name).sort().join(",") === "floor_no,site_id";
  });
  if (hasSiteFloorUnique) {
    db.pragma("foreign_keys = OFF");
    db.exec(`
      CREATE TABLE floors_new (
        id        TEXT PRIMARY KEY,
        site_id   TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
        block_id  TEXT REFERENCES blocks(id) ON DELETE CASCADE,
        floor_no  INTEGER NOT NULL,
        label     TEXT,
        drawing_id TEXT REFERENCES drawings(id) ON DELETE SET NULL,
        page_no   INTEGER NOT NULL DEFAULT 1
      );
      INSERT INTO floors_new (id, site_id, block_id, floor_no, label, drawing_id, page_no)
        SELECT id, site_id, block_id, floor_no, label, drawing_id, page_no FROM floors;
      DROP TABLE floors;
      ALTER TABLE floors_new RENAME TO floors;
    `);
    db.pragma("foreign_keys = ON");
  }

  return db;
}

export const db: Database.Database = globalForDb.__sqaDb ?? init();
if (process.env.NODE_ENV !== "production") globalForDb.__sqaDb = db;

export function id(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString("hex")}`;
}

export function token(): string {
  // URL-safe, unguessable public token for the scan link.
  return crypto.randomBytes(12).toString("base64url");
}

export function now(): string {
  return new Date().toISOString();
}
