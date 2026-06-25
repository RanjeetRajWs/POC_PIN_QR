import { NextRequest } from "next/server";
import { updatePin, deletePin, getPinWithQr } from "@/lib/repo";
import { json, error } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(_req: NextRequest, { params }: { params: { pinId: string } }) {
  const pin = await getPinWithQr(params.pinId);
  if (!pin) return error("Pin not found", 404);
  return json(pin);
}

export async function PATCH(req: NextRequest, { params }: { params: { pinId: string } }) {
  const body = await req.json().catch(() => ({}));
  const allowed = [
    "x_norm",
    "y_norm",
    "site_location",
    "site_name",
    "floor_no",
    "flat_no",
    "room_name",
    "extra_json",
  ] as const;
  const patch: Record<string, unknown> = {};
  for (const k of allowed) {
    if (body[k] !== undefined) patch[k] = body[k];
  }
  const updated = await updatePin(params.pinId, patch);
  if (!updated) return error("Pin not found", 404);
  return json(updated);
}

export async function DELETE(_req: NextRequest, { params }: { params: { pinId: string } }) {
  await deletePin(params.pinId);
  return json({ ok: true });
}
