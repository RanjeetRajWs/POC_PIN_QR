import { NextRequest } from "next/server";
import { updateRoom, deleteRoom } from "@/lib/repo";
import { json, error } from "@/lib/http";

export const runtime = "nodejs";

export async function PATCH(req: NextRequest, { params }: { params: { roomId: string } }) {
  const body = await req.json().catch(() => ({}));
  const patch: { name?: string; area?: string | null; x_norm?: number; y_norm?: number } = {};
  if (typeof body.name === "string") patch.name = body.name;
  if (body.area !== undefined) patch.area = body.area || null;
  if (Number(body.x_norm) >= 0 && Number(body.x_norm) <= 1) patch.x_norm = Number(body.x_norm);
  if (Number(body.y_norm) >= 0 && Number(body.y_norm) <= 1) patch.y_norm = Number(body.y_norm);
  if (!(await updateRoom(params.roomId, patch))) return error("Room not found", 404);
  return json({ ok: true });
}

export async function DELETE(_req: NextRequest, { params }: { params: { roomId: string } }) {
  if (!(await deleteRoom(params.roomId))) return error("Room not found", 404);
  return json({ ok: true });
}
