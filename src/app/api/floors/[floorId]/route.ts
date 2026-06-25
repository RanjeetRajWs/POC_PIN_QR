import { NextRequest } from "next/server";
import { updateFloor, deleteFloor } from "@/lib/repo";
import { json, error } from "@/lib/http";

export const runtime = "nodejs";

export async function PATCH(req: NextRequest, { params }: { params: { floorId: string } }) {
  const body = await req.json().catch(() => ({}));
  const patch: { label?: string; floor_no?: number; x_norm?: number; y_norm?: number } = {};
  if (typeof body.label === "string") patch.label = body.label;
  if (body.floor_no !== undefined) patch.floor_no = Number(body.floor_no);
  if (Number(body.x_norm) >= 0 && Number(body.x_norm) <= 1) patch.x_norm = Number(body.x_norm);
  if (Number(body.y_norm) >= 0 && Number(body.y_norm) <= 1) patch.y_norm = Number(body.y_norm);
  if (!(await updateFloor(params.floorId, patch))) return error("Floor not found", 404);
  return json({ ok: true });
}

export async function DELETE(_req: NextRequest, { params }: { params: { floorId: string } }) {
  if (!(await deleteFloor(params.floorId))) return error("Floor not found", 404);
  return json({ ok: true });
}
