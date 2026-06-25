import { NextRequest } from "next/server";
import { listSites, createSite } from "@/lib/repo";
import { json, error } from "@/lib/http";

export const runtime = "nodejs";

export async function GET() {
  return json(await listSites());
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body.site_name !== "string" || !body.site_name.trim()) {
    return error("site_name is required");
  }
  const site = await createSite({
    site_name: body.site_name.trim(),
    address: body.address ?? null,
    lat: body.lat === undefined || body.lat === null || body.lat === "" ? null : Number(body.lat),
    lng: body.lng === undefined || body.lng === null || body.lng === "" ? null : Number(body.lng),
  });
  return json(site, 201);
}
