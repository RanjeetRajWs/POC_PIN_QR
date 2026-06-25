import { NextRequest } from "next/server";
import QRCode from "qrcode";
import { getPinWithQr, mintQr, pinIsComplete } from "@/lib/repo";
import { json, error, originOf } from "@/lib/http";

export const runtime = "nodejs";

/**
 * Mint / return the QR for a pin (spec §5.2). The five mandatory fields must be
 * present first. Returns the QR record plus a PNG data URL and inline SVG so the
 * admin can download/print a label without a second round-trip.
 */
export async function POST(req: NextRequest, { params }: { params: { pinId: string } }) {
  const pin = await getPinWithQr(params.pinId);
  if (!pin) return error("Pin not found", 404);
  if (!pinIsComplete(pin)) {
    return error(
      "All location fields (Site_Location, Site_Name, Floor_No, Flat_No, Room_Name) are required before a QR can be issued.",
      422
    );
  }
  const qr = await mintQr(params.pinId, originOf(req));
  const target = qr.target_url!;
  const [pngDataUrl, svg] = await Promise.all([
    QRCode.toDataURL(target, { width: 512, margin: 2, errorCorrectionLevel: "M" }),
    QRCode.toString(target, { type: "svg", margin: 2, errorCorrectionLevel: "M" }),
  ]);
  return json({ qr, pngDataUrl, svg });
}

export async function GET(req: NextRequest, { params }: { params: { pinId: string } }) {
  return POST(req, { params });
}
