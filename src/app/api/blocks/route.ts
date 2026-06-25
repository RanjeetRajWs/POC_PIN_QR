import { NextRequest } from "next/server";
import { createBlock, listBlocks, getSite } from "@/lib/repo";
import { json, error } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const siteId = req.nextUrl.searchParams.get("siteId");
  if (!siteId) return error("siteId query param required");
  return json(await listBlocks(siteId));
}

// Create a block (building) under a site. Drawing + extracted tree are attached
// in a follow-up call to /api/blocks/[blockId]/tree.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body.site_id !== "string" || !(await getSite(body.site_id))) {
    return error("Valid site_id required");
  }
  if (typeof body.name !== "string" || !body.name.trim()) return error("Block name required");
  // One hidden block per building (the "block" layer is an internal abstraction
  // the user never sees). Re-running the setup wizard must reuse that block
  // rather than mint a duplicate — otherwise the merged tree would be persisted
  // twice and every floor/flat/barcode would be doubled.
  const existing = await listBlocks(body.site_id);
  if (existing.length > 0) return json(existing[0]);
  const block = await createBlock({
    site_id: body.site_id,
    name: body.name.trim(),
    label: typeof body.label === "string" ? body.label : undefined,
    drawing_id: typeof body.drawing_id === "string" ? body.drawing_id : null,
  });
  return json(block, 201);
}
