import { NextRequest } from "next/server";
import { updateFlat, deleteFlat } from "@/lib/repo";
import { json, error } from "@/lib/http";

export const runtime = "nodejs";

export async function PATCH(req: NextRequest, { params }: { params: { flatId: string } }) {
  const body = await req.json().catch(() => ({}));
  const patch: { label?: string; flat_no?: string; unit_type?: string | null; area?: string | null; x_norm?: number; y_norm?: number } = {};
  if (typeof body.label === "string") patch.label = body.label;
  if (typeof body.flat_no === "string") patch.flat_no = body.flat_no;
  if (body.unit_type !== undefined) patch.unit_type = body.unit_type || null;
  if (body.area !== undefined) patch.area = body.area || null;
  if (Number(body.x_norm) >= 0 && Number(body.x_norm) <= 1) patch.x_norm = Number(body.x_norm);
  if (Number(body.y_norm) >= 0 && Number(body.y_norm) <= 1) patch.y_norm = Number(body.y_norm);
  if (!(await updateFlat(params.flatId, patch))) return error("Flat not found", 404);
  return json({ ok: true });
}

export async function DELETE(_req: NextRequest, { params }: { params: { flatId: string } }) {
  if (!(await deleteFlat(params.flatId))) return error("Flat not found", 404);
  return json({ ok: true });
}
