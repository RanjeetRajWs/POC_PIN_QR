import { NextRequest } from "next/server";
import { listPins, createPin, getDrawing } from "@/lib/repo";
import { json, error } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const drawingId = req.nextUrl.searchParams.get("drawingId");
  if (!drawingId) return error("drawingId query param required");
  return json(await listPins(drawingId));
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body.drawing_id !== "string") return error("drawing_id required");
  if (!(await getDrawing(body.drawing_id))) return error("Drawing not found", 404);
  const x = Number(body.x_norm);
  const y = Number(body.y_norm);
  if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) {
    return error("x_norm and y_norm must be normalised values between 0 and 1");
  }
  const pin = await createPin({ drawing_id: body.drawing_id, x_norm: x, y_norm: y });
  return json(pin, 201);
}
