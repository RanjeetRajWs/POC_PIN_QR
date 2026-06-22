import { NextRequest } from "next/server";
import { getDrawing, updateDrawing, deleteDrawing, listPins } from "@/lib/repo";
import { json, error } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(_req: NextRequest, { params }: { params: { drawingId: string } }) {
  const drawing = getDrawing(params.drawingId);
  if (!drawing) return error("Drawing not found", 404);
  return json({ drawing, pins: listPins(params.drawingId) });
}

export async function PATCH(req: NextRequest, { params }: { params: { drawingId: string } }) {
  const body = await req.json().catch(() => ({}));
  const patch: Record<string, unknown> = {};
  if (typeof body.label === "string") patch.label = body.label;
  if (body.floor_no !== undefined) patch.floor_no = Number(body.floor_no);
  if (body.sort_order !== undefined) patch.sort_order = Number(body.sort_order);
  if (body.floor_span !== undefined) patch.floor_span = Number(body.floor_span);
  const updated = updateDrawing(params.drawingId, patch);
  if (!updated) return error("Drawing not found", 404);
  return json(updated);
}

export async function DELETE(_req: NextRequest, { params }: { params: { drawingId: string } }) {
  deleteDrawing(params.drawingId);
  return json({ ok: true });
}
