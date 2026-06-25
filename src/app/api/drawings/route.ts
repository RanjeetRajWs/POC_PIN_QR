import { NextRequest } from "next/server";
import { listDrawings, createDrawing, getSite } from "@/lib/repo";
import { saveUpload } from "@/lib/storage";
import { json, error } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const siteId = req.nextUrl.searchParams.get("siteId");
  if (!siteId) return error("siteId query param required");
  return json(await listDrawings(siteId));
}

/**
 * Multipart upload (spec §5.1). One request creates one Drawing row.
 * Multi-page PDFs are split client-side into one Drawing per page (each with a
 * page_no), so this handler stores the file once and is called once per page.
 */
export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null);
  if (!form) return error("Expected multipart/form-data");

  const siteId = String(form.get("site_id") ?? "");
  const label = String(form.get("label") ?? "").trim();
  const floorNo = Number(form.get("floor_no") ?? 0);
  const pageNo = Number(form.get("page_no") ?? 1);
  const hasText = String(form.get("has_text_layer") ?? "") === "true";
  const floorSpan = Number(form.get("floor_span") ?? 1);
  const docGroup = form.get("doc_group") ? String(form.get("doc_group")) : null;
  const docCategory = form.get("doc_category") ? String(form.get("doc_category")) : null;

  if (!siteId || !(await getSite(siteId))) return error("Valid site_id required");
  if (!label) return error("label required");

  const file = form.get("file");
  const existingUrl = form.get("file_url");

  let fileUrl: string;
  let fileType: "pdf" | "image";

  if (file instanceof File && file.size > 0) {
    try {
      const saved = await saveUpload(file);
      fileUrl = saved.url;
      fileType = saved.fileType;
    } catch (e) {
      return error((e as Error).message);
    }
  } else if (typeof existingUrl === "string" && existingUrl) {
    // Subsequent pages of a multi-page PDF reuse the already-uploaded file.
    fileUrl = existingUrl;
    fileType = "pdf";
  } else {
    return error("file (or file_url for additional PDF pages) required");
  }

  const drawing = await createDrawing({
    site_id: siteId,
    label,
    floor_no: Number.isFinite(floorNo) ? floorNo : 0,
    file_type: fileType,
    file_url: fileUrl,
    page_no: Number.isFinite(pageNo) ? pageNo : 1,
    has_text_layer: hasText,
    floor_span: Number.isFinite(floorSpan) ? floorSpan : 1,
    doc_group: docGroup,
    doc_category: docCategory,
  });
  return json(drawing, 201);
}
