import { NextRequest } from "next/server";
import { getMarkup, updateMarkup, deleteMarkup } from "@/lib/repo";
import { json, error } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const m = await getMarkup(params.id);
  if (!m) return error("Markup not found", 404);
  return json(m);
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const body = await req.json().catch(() => null);
  if (!body) return error("Invalid body");
  if (body.status !== undefined && body.status !== "open" && body.status !== "closed") {
    return error("status must be open | closed");
  }
  const updated = await updateMarkup(params.id, {
    heading: typeof body.heading === "string" ? body.heading.trim() : undefined,
    question: typeof body.question === "string" ? body.question : undefined,
    description: typeof body.description === "string" ? body.description : undefined,
    status: body.status,
  });
  if (!updated) return error("Markup not found", 404);
  return json(updated);
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  if (!(await deleteMarkup(params.id))) return error("Markup not found", 404);
  return json({ ok: true });
}
