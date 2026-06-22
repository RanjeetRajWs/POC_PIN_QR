# Spatial QR & Wayfinding Platform — Phase 0 MVP (POC)

A working end-to-end demo of the flow specified in `Spatial_QR_Wayfinding_Spec.docx`:

> **Upload drawing → Pin on drawing → Generate QR → Scan by device → Open web app → PIN gate → Show drawing + details (+ navigation).**

This implements **Phase 0 (MVP)** from spec §13 — "a working demo of the full flow end-to-end" — as a single self-contained app that runs with **zero external accounts** (no hosted Postgres, S3, maps key, or auth provider needed).

---

## Quick start

```bash
npm install
npm run build
npm run start        # production mode → http://localhost:3000
# or: npm run dev    # development mode
```

Then:

1. Open **http://localhost:3000** (the admin back-office).
2. **+ New Site / Project** — give it a name, then set the location either by typing a lat/long or by clicking **🗺️ Select on map** (search a place or click/drag a pin; the coordinates + address fill in automatically).
3. Open the site → **+ Upload drawing** (PDF, PNG, or JPG). Multi-page PDFs are split into one drawing per page automatically.
4. Open a drawing → toggle **📍 Place pin** → click the drawing to drop a pin.
5. Fill the five location fields → **Generate QR** → download the PNG/SVG label.
6. **Scan the QR** (or click its link). Enter any PIN → see the drawing + details and **Navigate to site**.

> The QR encodes `http://localhost:3000/v/{token}`. To scan it with a real phone, set
> `NEXT_PUBLIC_BASE_URL` to a LAN/tunnel URL (e.g. an ngrok address) before generating QRs so the
> link resolves from the phone.

---

## Environment configuration

Copy `.env.example` to `.env.local` and adjust. All values have sensible defaults, so the app runs
with an empty file. Variables prefixed `NEXT_PUBLIC_` are exposed to the browser.

| Variable | Default | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_BASE_URL` | _(auto-detect)_ | Base URL baked into QR target links. Set to a tunnel/LAN URL to scan from a phone. |
| `NEXT_PUBLIC_MAP_TILE_URL` | OSM tiles | Map tile server for the "Select on map" picker. |
| `NEXT_PUBLIC_MAP_ATTRIBUTION` | OSM | Tile attribution text. |
| `NEXT_PUBLIC_NOMINATIM_URL` | OSM Nominatim | Geocoding / reverse-geocoding endpoint for search. |
| `NEXT_PUBLIC_MAP_DEFAULT_LAT` / `_LNG` / `_ZOOM` | London, 12 | Initial map centre/zoom. |
| `DATA_DIR` | `data` | Where the SQLite DB and uploaded files live. |

> The default map uses the **public OpenStreetMap tile + Nominatim services — no API key required**,
> but they need internet access and have a strict fair-use policy. For production, point these at
> your own tiles/geocoder or a provider (Mapbox/Maptiler) per spec §8.

---

## How the spec maps to the code

| Spec section | Where it lives |
| --- | --- |
| §5.1 Module A — upload + floor-ordered library | `src/app/admin/sites/[siteId]/page.tsx`, `src/components/DrawingThumb.tsx` |
| §5.2 Module B — pinning, metadata, QR generation | `src/app/admin/drawings/[drawingId]/page.tsx`, `src/components/AnnotationCanvas.tsx` |
| §5.3 Module C — scan view + PIN gate | `src/app/v/[token]/page.tsx`, `src/components/PublicDrawing.tsx` |
| §5.4 Module D — navigation (outdoor deep link) | `navigate()` in `src/app/v/[token]/page.tsx` |
| §8 "Select on map" location picker (Leaflet/OSM) | `src/components/MapPicker.tsx` |
| §6 Data model (Site/Floor/Drawing/Pin/QR) | `src/lib/db.ts`, `src/lib/repo.ts`, `src/lib/types.ts` |
| §7 System architecture (API, DB, object storage) | `src/app/api/**`, `src/lib/storage.ts` |

### Normalised pin coordinates (§6)
Pins are stored as `x_norm`/`y_norm` in `0..1` relative to the drawing, so they stay accurate at any
zoom level, screen size, or re-render — exactly as the spec calls out.

---

## Deliberate POC simplifications (and the production swap-points)

The spec recommends a hosted stack; for a runnable demo this POC substitutes equivalents and is
explicit about it:

| Spec recommendation (§8) | This POC uses | Why / production path |
| --- | --- | --- |
| PostgreSQL | **SQLite** (`data/app.db`) | Same relational schema (§6); swap the data layer in `src/lib/db.ts`/`repo.ts`. |
| AWS S3 / Cloudflare R2 | **Local disk** (`data/uploads`, served via `/api/files/[name]`) | Swap `src/lib/storage.ts` for an S3 client. |
| Auth provider / per-QR tokens | **Demo PIN gate (accepts any value)** | This is the §5.3 demo gate. **It provides no real protection** — see §11. The token itself is already unguessable and revocable-ready (`qr_codes.status`). |
| Google/Mapbox routing | **Maps deep link** via the browser Geolocation API | No API key needed; §9.1 outdoor routing. |
| Best-effort PDF prefill (§5.2) | **Best-effort regex over the PDF text layer** | Honest stub — admin confirms/overrides. Phase 1 upgrades this. |

### Honest scope notes (carried from the spec into the UI)
- **Indoor turn-by-turn navigation is out of scope** (§9.2). The scan view shows a static highlighted
  marker on the plan — a known scan point, not live tracking.
- **The PIN gate is not security** (§11). The in-app banner says so. Before any real deployment,
  replace it with revocable per-QR tokens or login, link expiry/rate-limiting, RBAC, and a GDPR data policy.

---

## Tech stack

- **Next.js 14 (App Router) + React 18** — one codebase for admin + public (spec §8).
- **better-sqlite3** — relational store.
- **react-konva + pdf.js** — interactive drawing canvas with zoom/pan and pin overlay; PDF rasterisation and multi-page splitting.
- **qrcode** — QR PNG/SVG generation.
- **Leaflet + react-leaflet** — "Select on map" location picker over OpenStreetMap (no API key).

## Project layout

```
src/
  app/
    page.tsx                         # Admin: sites list + create
    admin/sites/[siteId]/page.tsx    # Module A: drawing library + upload
    admin/drawings/[drawingId]/page.tsx  # Module B: annotation + QR
    v/[token]/page.tsx               # Module C/D: scan view, nav
    api/                             # REST API (sites, drawings, pins, qr, public, files)
  components/
    AnnotationCanvas.tsx             # Konva canvas (zoom/pan/pins)
    DrawingThumb.tsx                 # Tile thumbnails (image + PDF)
    PublicDrawing.tsx                # Scan-view drawing with marker
    MapPicker.tsx                    # "Select on map" location picker (Leaflet)
  lib/                               # db, repo, types, storage, http, pdf, api client
data/                                # SQLite db + uploaded files (gitignored)
public/pdf.worker.min.mjs            # pdf.js worker (offline)
```

## What a fuller build would add next (spec roadmap §13)

- **Phase 1:** real auth replacing the PIN, multi-site management UI, QR export label sheets, richer PDF prefill, scan analytics dashboard.
- **Phase 2:** golden-thread / building-information fields, document attachments per location, handover export packs, integrations.
- **Phase 3:** indoor positioning for finished buildings.
