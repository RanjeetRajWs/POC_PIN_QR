import { NextRequest } from "next/server";
import { getDrawing, updateDrawing, deleteDrawing, listPins } from "@/lib/repo";
import { json, error } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(_req: NextRequest, { params }: { params: { drawingId: string } }) {
  const drawing = await getDrawing(params.drawingId);
  if (!drawing) return error("Drawing not found", 404);
  return json({ drawing, pins: await listPins(params.drawingId) });
}

export async function PATCH(req: NextRequest, { params }: { params: { drawingId: string } }) {
  const body = await req.json().catch(() => ({}));
  const patch: Record<string, unknown> = {};
  if (typeof body.label === "string") patch.label = body.label;
  if (body.floor_no !== undefined) patch.floor_no = Number(body.floor_no);
  if (body.sort_order !== undefined) patch.sort_order = Number(body.sort_order);
  if (body.floor_span !== undefined) patch.floor_span = Number(body.floor_span);
  // Document-library fields. `null` clears a value, so accept null explicitly.
  if (body.doc_group !== undefined) patch.doc_group = body.doc_group === null ? null : String(body.doc_group);
  if (body.doc_category !== undefined) patch.doc_category = body.doc_category === null ? null : String(body.doc_category);
  if (body.superseded !== undefined) patch.superseded = body.superseded ? 1 : 0;
  if (body.expiry_date !== undefined) patch.expiry_date = body.expiry_date === null || body.expiry_date === "" ? null : String(body.expiry_date);
  const updated = await updateDrawing(params.drawingId, patch);
  if (!updated) return error("Drawing not found", 404);
  return json(updated);
}

export async function DELETE(_req: NextRequest, { params }: { params: { drawingId: string } }) {
  await deleteDrawing(params.drawingId);
  return json({ ok: true });
}
