import { NextRequest } from "next/server";
import { getPublicLocation, incrementScan } from "@/lib/repo";
import { json, error } from "@/lib/http";

export const runtime = "nodejs";

/**
 * Public, unauthenticated read of a location by QR token (spec §5.3 / §7).
 * No login — this is the data the scan view renders after the demo PIN gate.
 */
export async function GET(_req: NextRequest, { params }: { params: { token: string } }) {
  const loc = await getPublicLocation(params.token);
  if (!loc) return error("Location not found or link revoked", 404);
  return json(loc);
}

// Records a scan (spec §6 scan_count). Called once when the scan view loads.
export async function POST(_req: NextRequest, { params }: { params: { token: string } }) {
  const loc = await getPublicLocation(params.token);
  if (!loc) return error("Location not found or link revoked", 404);
  await incrementScan(params.token);
  return json({ ok: true });
}
