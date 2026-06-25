import { NextRequest } from "next/server";
import { getSitePins } from "@/lib/repo";
import { json, error } from "@/lib/http";

export const runtime = "nodejs";

// Every floor of a site with its drawing + all flats pinned (the Pins section).
export async function GET(_req: NextRequest, { params }: { params: { siteId: string } }) {
  const pins = await getSitePins(params.siteId);
  if (!pins) return error("Project not found", 404);
  return json(pins);
}
