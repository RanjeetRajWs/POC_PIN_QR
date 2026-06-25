import { NextRequest } from "next/server";
import { bulkCreateBlockTree, getBlock } from "@/lib/repo";
import { json, error } from "@/lib/http";
import type { ExtractedFloor } from "@/lib/types";

export const runtime = "nodejs";

/**
 * Persist a block's analysed drawing as Floor → Flat → Room rows. The wizard
 * runs the PDF analysis client-side (reusing pdf.js) and POSTs the reviewed tree
 * here. Re-posting replaces the block's previously extracted floors.
 */
export async function POST(req: NextRequest, { params }: { params: { blockId: string } }) {
  if (!(await getBlock(params.blockId))) return error("Block not found", 404);
  const body = await req.json().catch(() => null);
  const floors = body?.floors as ExtractedFloor[] | undefined;
  if (!Array.isArray(floors)) return error("floors[] required");
  const drawingId = typeof body.drawing_id === "string" ? body.drawing_id : null;
  const counts = await bulkCreateBlockTree(params.blockId, drawingId, floors);
  return json({ ok: true, ...counts }, 201);
}
