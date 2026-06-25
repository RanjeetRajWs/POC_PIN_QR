import { NextRequest } from "next/server";
import QRCode from "qrcode";
import { mintBarcode, listBarcodes } from "@/lib/repo";
import { json, error, originOf } from "@/lib/http";
import type { BarcodeTargetType } from "@/lib/types";

export const runtime = "nodejs";

const TYPES: BarcodeTargetType[] = ["site", "block", "floor", "flat", "room"];

export async function GET(req: NextRequest) {
  const siteId = req.nextUrl.searchParams.get("siteId");
  if (!siteId) return error("siteId query param required");
  // Re-render each stored barcode's QR PNG so the site page can display them.
  const rows = await listBarcodes(siteId);
  const barcodes = await Promise.all(
    rows.map(async (b) => ({
      ...b,
      pngDataUrl: b.target_url
        ? await QRCode.toDataURL(b.target_url, { width: 320, margin: 2, errorCorrectionLevel: "M" })
        : "",
    }))
  );
  return json({ barcodes });
}

/**
 * Generate one barcode (QR) per selected tree node, section by section. Body:
 *   { nodes: [{ type: 'site'|'block'|'floor'|'flat'|'room', id: string }] }
 * Returns each minted barcode with a PNG data URL for printing/downloading.
 */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const nodes = body?.nodes as { type: BarcodeTargetType; id: string }[] | undefined;
  if (!Array.isArray(nodes) || nodes.length === 0) return error("nodes[] required");

  const origin = originOf(req);
  const out = [];
  for (const n of nodes) {
    if (!TYPES.includes(n.type) || typeof n.id !== "string") continue;
    try {
      const bc = await mintBarcode(n.type, n.id, origin);
      const pngDataUrl = await QRCode.toDataURL(bc.target_url!, {
        width: 320,
        margin: 2,
        errorCorrectionLevel: "M",
      });
      out.push({ ...bc, pngDataUrl });
    } catch {
      /* skip nodes that no longer resolve */
    }
  }
  return json({ barcodes: out }, 201);
}
