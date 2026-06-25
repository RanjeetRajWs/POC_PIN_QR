import { NextRequest } from "next/server";
import { getProjectTree } from "@/lib/repo";
import { json, error } from "@/lib/http";

export const runtime = "nodejs";

// Full Site → Block → Floor → Flat → Room tree for the Select / Generate steps.
export async function GET(_req: NextRequest, { params }: { params: { siteId: string } }) {
  const tree = await getProjectTree(params.siteId);
  if (!tree) return error("Project not found", 404);
  return json(tree);
}
