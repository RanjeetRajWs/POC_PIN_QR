import { NextRequest } from "next/server";
import { createCheckIn } from "@/lib/repo";
import { json, error } from "@/lib/http";

export const runtime = "nodejs";

// POST /api/checkins — record a site check-in (from a scanned building barcode).
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const siteId = String(body.site_id ?? "");
  if (!siteId) return error("site_id required");
  const name = typeof body.name === "string" ? body.name : null;
  try {
    return json(await createCheckIn(siteId, name), 201);
  } catch (e) {
    return error((e as Error).message);
  }
}
