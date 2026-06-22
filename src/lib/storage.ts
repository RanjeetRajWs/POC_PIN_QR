import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";

// Local-disk object storage. Stands in for the recommended S3 / Cloudflare R2
// (spec §7). Files live under data/uploads and are served via /api/files/[name]
// — NOT public/, because Next.js snapshots public/ at build time and would not
// serve files uploaded at runtime.
export const UPLOAD_DIR = path.join(
  path.resolve(process.cwd(), process.env.DATA_DIR || "data"),
  "uploads"
);
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const EXT_BY_MIME: Record<string, string> = {
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
};

export const MIME_BY_EXT: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
};

export function isAccepted(mime: string): boolean {
  return mime in EXT_BY_MIME;
}

/**
 * Delete the on-disk file backing a stored `file_url` (`/api/files/<name>`).
 * Path-traversal safe — only a bare filename inside UPLOAD_DIR is touched.
 * Missing files are ignored (idempotent). Returns true if a file was removed.
 */
export function deleteUpload(fileUrl: string): boolean {
  const name = path.basename(fileUrl);
  const full = path.join(UPLOAD_DIR, name);
  if (!full.startsWith(UPLOAD_DIR) || !fs.existsSync(full)) return false;
  fs.unlinkSync(full);
  return true;
}

export async function saveUpload(file: File): Promise<{ url: string; fileType: "pdf" | "image" }> {
  const mime = file.type;
  if (!isAccepted(mime)) {
    throw new Error(`Unsupported file type: ${mime}. Accepted: PDF, PNG, JPG, WEBP.`);
  }
  const ext = EXT_BY_MIME[mime];
  const name = `${Date.now()}_${crypto.randomBytes(6).toString("hex")}.${ext}`;
  const buf = Buffer.from(await file.arrayBuffer());
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  return { url: `/api/files/${name}`, fileType: ext === "pdf" ? "pdf" : "image" };
}
