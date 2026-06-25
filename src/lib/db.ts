import { createClient, type Client, type InArgs, type ResultSet } from "@libsql/client";
import crypto from "node:crypto";

// ---------------------------------------------------------------------------
// libSQL (Turso) data layer. Replaces the local better-sqlite3 file so the app
// can run on ephemeral/serverless hosts (Render free tier, Netlify, Vercel)
// with a hosted, persistent database. The schema mirrors the spec entities 1:1
// and is identical to the previous SQLite schema — Turso *is* SQLite, so the
// SQL in repo.ts is unchanged; only the call style becomes async.
//
// `q.all/get/run` mimic better-sqlite3's prepare().all()/.get()/.run() shape:
//   - an array  → positional `?` parameters
//   - an object → named `@name` / `:name` / `$name` parameters (extra keys are
//                 ignored, matching better-sqlite3, so passing a whole row works)
// ---------------------------------------------------------------------------

// Reuse one client + one schema-init promise across hot reloads / lambda warm starts.
const globalForDb = globalThis as unknown as { __sqaClient?: Client; __sqaInit?: Promise<void> };

/** Lazily create the libSQL client. Deferred (not at import) so `next build`
 *  can import route modules without the env vars present — the error only
 *  surfaces at request time if the database isn't configured. */
export function getClient(): Client {
  if (globalForDb.__sqaClient) return globalForDb.__sqaClient;
  const url = process.env.TURSO_DATABASE_URL;
  if (!url) {
    throw new Error(
      "TURSO_DATABASE_URL is not set. Create a Turso database and set TURSO_DATABASE_URL " +
        "(libsql://...) and TURSO_AUTH_TOKEN in your environment."
    );
  }
  globalForDb.__sqaClient = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
  return globalForDb.__sqaClient;
}

const SCHEMA = `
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
    name        TEXT NOT NULL,
    label       TEXT NOT NULL,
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
  );

  CREATE TABLE IF NOT EXISTS flats (
    id          TEXT PRIMARY KEY,
    floor_id    TEXT NOT NULL REFERENCES floors(id) ON DELETE CASCADE,
    flat_no     TEXT NOT NULL,
    label       TEXT NOT NULL,
    unit_type   TEXT,
    area        TEXT,
    x_norm      REAL,
    y_norm      REAL,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rooms (
    id          TEXT PRIMARY KEY,
    flat_id     TEXT NOT NULL REFERENCES flats(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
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
    file_type      TEXT NOT NULL,
    file_url       TEXT NOT NULL,
    page_no        INTEGER NOT NULL DEFAULT 1,
    has_text_layer INTEGER NOT NULL DEFAULT 0,
    sort_order     INTEGER NOT NULL DEFAULT 0,
    floor_span     INTEGER NOT NULL DEFAULT 1,
    created_at     TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS pins (
    id            TEXT PRIMARY KEY,
    drawing_id    TEXT NOT NULL REFERENCES drawings(id) ON DELETE CASCADE,
    x_norm        REAL NOT NULL,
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
    status       TEXT NOT NULL DEFAULT 'active',
    scan_count   INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS barcodes (
    id           TEXT PRIMARY KEY,
    target_type  TEXT NOT NULL,
    target_id    TEXT NOT NULL,
    label        TEXT NOT NULL,
    public_token TEXT NOT NULL UNIQUE,
    target_url   TEXT,
    status       TEXT NOT NULL DEFAULT 'active',
    scan_count   INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL,
    UNIQUE (target_type, target_id)
  );

  CREATE TABLE IF NOT EXISTS markups (
    id          TEXT PRIMARY KEY,
    type        TEXT NOT NULL,
    site_id     TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    floor_id    TEXT REFERENCES floors(id) ON DELETE SET NULL,
    block_label TEXT,
    floor_label TEXT,
    scope_type  TEXT,
    scope_id    TEXT,
    scope_label TEXT,
    flat_label  TEXT,
    heading     TEXT NOT NULL,
    question    TEXT,
    description TEXT,
    image_url   TEXT,
    x_norm      REAL NOT NULL,
    y_norm      REAL NOT NULL,
    status      TEXT NOT NULL DEFAULT 'open',
    created_at  TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS check_ins (
    id          TEXT PRIMARY KEY,
    site_id     TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    name        TEXT,
    created_at  TEXT NOT NULL
  );
`;

async function migrate(): Promise<void> {
  const client = getClient();
  await client.executeMultiple(SCHEMA);

  // Lightweight migrations for DBs created before a column existed. On a fresh
  // Turso DB most of these no-op (the columns above already include them), but
  // a few columns live only here (added after the original schema shipped).
  const cols = async (table: string): Promise<string[]> =>
    (await client.execute(`PRAGMA table_info(${table})`)).rows.map((r) => String(r.name));
  const addCol = async (table: string, col: string, decl: string): Promise<void> => {
    if ((await cols(table)).includes(col)) return;
    try {
      await client.execute(`ALTER TABLE ${table} ADD COLUMN ${col} ${decl}`);
    } catch (e) {
      if (!String((e as Error).message).toLowerCase().includes("duplicate column")) throw e;
    }
  };

  await addCol("flats", "boundary", "TEXT");
  await addCol("drawings", "floor_span", "INTEGER NOT NULL DEFAULT 1");
  await addCol("drawings", "doc_group", "TEXT");
  await addCol("drawings", "doc_category", "TEXT");
  await addCol("drawings", "superseded", "INTEGER NOT NULL DEFAULT 0");
  await addCol("drawings", "expiry_date", "TEXT");
  await addCol("sites", "construction_start_date", "TEXT");
  await addCol("floors", "block_id", "TEXT");
  await addCol("floors", "drawing_id", "TEXT");
  await addCol("floors", "page_no", "INTEGER NOT NULL DEFAULT 1");
  await addCol("floors", "x_norm", "REAL");
  await addCol("floors", "y_norm", "REAL");
  await addCol("markups", "flat_label", "TEXT");
}

export function ensureSchema(): Promise<void> {
  if (!globalForDb.__sqaInit) globalForDb.__sqaInit = migrate();
  return globalForDb.__sqaInit;
}

// ---------------------------------------------------------------------------
// Query shim — better-sqlite3-shaped helpers over the async libSQL client.
// ---------------------------------------------------------------------------

// `object` (not Record<string, unknown>) so plain `interface` types — Site,
// Drawing, … — are accepted (interfaces lack an implicit index signature).
type Params = unknown[] | object | undefined;

const norm = (v: unknown): unknown => (v === undefined ? null : v);

/** Pick only the params referenced in the SQL (so passing a whole row, with
 *  extra keys, works just like better-sqlite3's named-parameter binding). */
function namedArgs(sql: string, obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const m of sql.matchAll(/[@:$]([a-zA-Z_][a-zA-Z0-9_]*)/g)) {
    const name = m[1];
    if (!(name in out)) out[name] = norm(obj[name]);
  }
  return out;
}

async function exec(sql: string, params?: Params): Promise<ResultSet> {
  await ensureSchema();
  let args: InArgs;
  if (params === undefined) args = [];
  else if (Array.isArray(params)) args = params.map(norm) as InArgs;
  else args = namedArgs(sql, params as Record<string, unknown>) as InArgs;
  return getClient().execute({ sql, args });
}

/** Convert a libSQL Row into a plain object keyed by column name. */
function plain(rs: ResultSet, row: ResultSet["rows"][number]): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  rs.columns.forEach((c, i) => (o[c] = row[i]));
  return o;
}

export const q = {
  async all<T = Record<string, unknown>>(sql: string, params?: Params): Promise<T[]> {
    const rs = await exec(sql, params);
    return rs.rows.map((r) => plain(rs, r)) as T[];
  },
  async get<T = Record<string, unknown>>(sql: string, params?: Params): Promise<T | undefined> {
    const rs = await exec(sql, params);
    return rs.rows.length ? (plain(rs, rs.rows[0]) as T) : undefined;
  },
  async run(sql: string, params?: Params): Promise<{ changes: number; lastInsertRowid: bigint | undefined }> {
    const rs = await exec(sql, params);
    return { changes: rs.rowsAffected, lastInsertRowid: rs.lastInsertRowid };
  },
};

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
