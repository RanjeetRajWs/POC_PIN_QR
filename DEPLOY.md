# Deploying (free, persistent)

This app used to store everything on local disk (SQLite + uploaded files). That
only works on a host with a persistent disk. It now stores state **off-box** so
it can run on free, ephemeral/serverless hosts:

| State | Service | Free tier |
|-------|---------|-----------|
| Database | **Turso** (libSQL — SQLite-compatible) | 500 DBs / ~9 GB, no card |
| Uploaded drawings/images | **Supabase Storage** | 1 GB, no card |

Code touchpoints: [`src/lib/db.ts`](src/lib/db.ts) (Turso client + schema),
[`src/lib/storage.ts`](src/lib/storage.ts) (Supabase Storage),
[`src/lib/repo.ts`](src/lib/repo.ts) (all queries, now async). Everything reads
its config from env vars — no code change to deploy.

> Note: your old local data in `data/app.db` does **not** migrate — you start
> with an empty hosted database. (The `data/` folder is now unused.)

---

## 1. Create the database (Turso)

1. Sign up at <https://turso.tech> (GitHub login, no card).
2. Install the CLI and log in:
   ```bash
   curl -sSfL https://get.tur.so/install.sh | bash
   turso auth login
   ```
3. Create a database and read its credentials:
   ```bash
   turso db create spatial-qr
   turso db show spatial-qr --url        # → TURSO_DATABASE_URL (libsql://...)
   turso db tokens create spatial-qr     # → TURSO_AUTH_TOKEN
   ```
   (No schema step — the app creates its tables automatically on first run.)

   Prefer clicking? The Turso web dashboard can create the DB and show the URL +
   token without the CLI.

## 2. Create the file store (Supabase)

1. Sign up at <https://supabase.com> and create a project (no card).
2. **Storage → New bucket** → name it `uploads`. Private is fine (the app reads
   files server-side and serves them same-origin via `/api/files/...`).
3. **Settings → API**, copy:
   - **Project URL** → `SUPABASE_URL`
   - **service_role** secret key → `SUPABASE_SERVICE_ROLE_KEY`
     (server-only — never expose this to the browser)

## 3. Test locally first

Put the four values in `.env.local` (see [`.env.example`](.env.example)):

```
TURSO_DATABASE_URL=libsql://spatial-qr-<you>.turso.io
TURSO_AUTH_TOKEN=ey...
SUPABASE_URL=https://<ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=ey...
SUPABASE_BUCKET=uploads
```

```bash
npm run dev
```

Create a building, upload a drawing, generate a QR. Confirm rows appear in Turso
(`turso db shell spatial-qr "select * from sites;"`) and the file appears in the
Supabase bucket. If that works, deployment is just the same env vars on Render.

## 4. Deploy on Render (free)

State is external, so **no persistent disk and no paid plan are required.**

Push your branch to GitHub, then either path:

**Blueprint (uses [`render.yaml`](render.yaml)):** Render dashboard → **New → Blueprint**
→ pick the repo. It provisions the free web service and prompts for the secret
env vars.

**Manual:** **New → Web Service** → pick the repo →
- Build command: `npm install && npm run build`
- Start command: `npm run start`
- Instance type: **Free**
- Add env vars: `NODE_VERSION=20`, the four Turso/Supabase values above,
  `SUPABASE_BUCKET=uploads`, and (after first deploy) `NEXT_PUBLIC_BASE_URL`.

After the first deploy you get a URL like
`https://spatial-qr-wayfinding.onrender.com` — set `NEXT_PUBLIC_BASE_URL` to it
so generated QR/barcode links are absolute, then redeploy.

### Free-tier caveat
Free Render web services **sleep after ~15 min idle**; the first request after a
sleep takes ~30–60s to wake. Your data is safe (it's in Turso/Supabase, not on
the box) — only latency is affected. This also unlocks **Vercel** and **Netlify**
as hosts now, if you prefer them (same env vars).
