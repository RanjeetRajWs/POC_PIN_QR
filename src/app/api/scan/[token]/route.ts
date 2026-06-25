import { NextRequest } from "next/server";
import { resolveScan, incrementBarcodeScan, incrementScan } from "@/lib/repo";
import { json, error } from "@/lib/http";

export const runtime = "nodejs";

/**
 * Resolve a scanned token to what should be rendered:
 *  - barcode (site/block/floor/flat/room) → drawings + optional highlight
 *  - legacy pin token → the existing pin location payload
 */
export async function GET(_req: NextRequest, { params }: { params: { token: string } }) {
  const result = await resolveScan(params.token);
  if (!result) return error("Not found or revoked", 404);
  return json(result);
}

// Record a scan (barcode or legacy pin).
export async function POST(_req: NextRequest, { params }: { params: { token: string } }) {
  const result = await resolveScan(params.token);
  if (!result) return error("Not found or revoked", 404);
  if (result.kind === "barcode") await incrementBarcodeScan(params.token);
  else await incrementScan(params.token);
  return json({ ok: true });
}
