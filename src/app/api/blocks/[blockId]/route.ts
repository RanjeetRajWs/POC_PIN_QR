import { NextRequest } from "next/server";
import { updateBlock, deleteBlock } from "@/lib/repo";
import { json, error } from "@/lib/http";

export const runtime = "nodejs";

export async function PATCH(req: NextRequest, { params }: { params: { blockId: string } }) {
  const body = await req.json().catch(() => ({}));
  const updated = await updateBlock(params.blockId, { name: body.name, label: body.label });
  if (!updated) return error("Block not found", 404);
  return json(updated);
}

export async function DELETE(_req: NextRequest, { params }: { params: { blockId: string } }) {
  if (!(await deleteBlock(params.blockId))) return error("Block not found", 404);
  return json({ ok: true });
}
