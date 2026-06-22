import { NextRequest } from "next/server";
import { getSite, listDrawings, deleteSite } from "@/lib/repo";
import { json, error } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(_req: NextRequest, { params }: { params: { siteId: string } }) {
  const site = getSite(params.siteId);
  if (!site) return error("Site not found", 404);
  return json({ site, drawings: listDrawings(params.siteId) });
}

// Deletes a site and cascades to its floors/drawings/pins/QR codes (FK ON
// DELETE CASCADE), sweeping the now-orphaned uploaded files from disk.
export async function DELETE(_req: NextRequest, { params }: { params: { siteId: string } }) {
  if (!deleteSite(params.siteId)) return error("Site not found", 404);
  return json({ ok: true });
}
