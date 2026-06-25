import { NextRequest } from "next/server";
import { listMarkups, createMarkup, getSite } from "@/lib/repo";
import { saveUpload } from "@/lib/storage";
import { json, error } from "@/lib/http";
import { isMarkupType } from "@/lib/markups";
import type { MarkupStatus, MarkupType } from "@/lib/types";

export const runtime = "nodejs";

// GET /api/markups?type=rfi&siteId=&floorId=&status=
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const type = sp.get("type");
  const status = sp.get("status");
  return json(
    await listMarkups({
      type: isMarkupType(type) ? (type as MarkupType) : undefined,
      siteId: sp.get("siteId") || undefined,
      floorId: sp.get("floorId") || undefined,
      status: status === "open" || status === "closed" ? (status as MarkupStatus) : undefined,
    })
  );
}

// POST /api/markups — multipart: fields + optional `image` file.
export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null);
  if (!form) return error("Expected multipart/form-data");

  const type = String(form.get("type") ?? "");
  if (!isMarkupType(type)) return error("type must be one of rfi | snag | handover");

  const siteId = String(form.get("site_id") ?? "");
  if (!siteId || !(await getSite(siteId))) return error("Valid site_id required");

  const heading = String(form.get("heading") ?? "").trim();
  if (!heading) return error("heading required");

  const x = Number(form.get("x_norm"));
  const y = Number(form.get("y_norm"));
  if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) {
    return error("x_norm and y_norm must be between 0 and 1");
  }

  let imageUrl: string | null = null;
  const file = form.get("image");
  if (file instanceof File && file.size > 0) {
    try {
      imageUrl = (await saveUpload(file)).url;
    } catch (e) {
      return error((e as Error).message);
    }
  }

  const str = (k: string) => {
    const v = form.get(k);
    const s = typeof v === "string" ? v.trim() : "";
    return s ? s : null;
  };
  const scopeRaw = str("scope_type");
  const scopeType = scopeRaw === "flat" || scopeRaw === "room" || scopeRaw === "floor" ? scopeRaw : null;

  const markup = await createMarkup({
    type: type as MarkupType,
    site_id: siteId,
    floor_id: str("floor_id"),
    block_label: str("block_label"),
    floor_label: str("floor_label"),
    scope_type: scopeType,
    scope_id: str("scope_id"),
    scope_label: str("scope_label"),
    flat_label: str("flat_label"),
    heading,
    question: type === "rfi" ? str("question") : null,
    description: str("description"),
    image_url: imageUrl,
    x_norm: x,
    y_norm: y,
  });
  return json(markup, 201);
}
