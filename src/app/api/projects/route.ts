import { NextRequest } from "next/server";
import { createSite, listSites } from "@/lib/repo";
import { json, error } from "@/lib/http";

export const runtime = "nodejs";

// A "project" is a site (the wizard's step 1). GET lists them; POST creates one
// with the wizard fields: name, address, construction start date.
export async function GET() {
  return json(await listSites());
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body.site_name !== "string" || !body.site_name.trim()) {
    return error("Project name is required");
  }
  const site = await createSite({
    site_name: body.site_name.trim(),
    address: typeof body.address === "string" && body.address.trim() ? body.address.trim() : null,
    construction_start_date:
      typeof body.construction_start_date === "string" && body.construction_start_date.trim()
        ? body.construction_start_date.trim()
        : null,
  });
  return json(site, 201);
}
