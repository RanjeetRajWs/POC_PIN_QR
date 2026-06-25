import { NextRequest } from "next/server";
import { getSite, listDrawings, deleteSite, updateSite } from "@/lib/repo";
import { json, error } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(_req: NextRequest, { params }: { params: { siteId: string } }) {
  const site = await getSite(params.siteId);
  if (!site) return error("Site not found", 404);
  return json({ site, drawings: await listDrawings(params.siteId) });
}

// Edit a building's details (rename, re-address, dates, map pin). Used by the
// building page's "Edit building" action and the setup wizard's step 1 when
// re-saving (so going back to step 1 updates the building instead of creating a
// duplicate one).
export async function PATCH(req: NextRequest, { params }: { params: { siteId: string } }) {
  const body = await req.json().catch(() => ({}));
  const patch: Record<string, unknown> = {};
  if (typeof body.site_name === "string") patch.site_name = body.site_name;
  if (body.address !== undefined) patch.address = body.address === "" ? null : body.address;
  if (body.construction_start_date !== undefined)
    patch.construction_start_date = body.construction_start_date === "" ? null : body.construction_start_date;
  if (body.lat !== undefined) patch.lat = body.lat === "" || body.lat === null ? null : Number(body.lat);
  if (body.lng !== undefined) patch.lng = body.lng === "" || body.lng === null ? null : Number(body.lng);
  const updated = await updateSite(params.siteId, patch);
  if (!updated) return error("Site not found", 404);
  return json(updated);
}

// Deletes a site and cascades to its floors/drawings/pins/QR codes (FK ON
// DELETE CASCADE), sweeping the now-orphaned uploaded files from disk.
export async function DELETE(_req: NextRequest, { params }: { params: { siteId: string } }) {
  if (!(await deleteSite(params.siteId))) return error("Site not found", 404);
  return json({ ok: true });
}
