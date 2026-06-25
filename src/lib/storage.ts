import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import crypto from "node:crypto";
import path from "node:path";

// Supabase Storage object store (spec §7). Replaces local-disk uploads so files
// survive on ephemeral/serverless hosts. Files are stored under a single bucket
// and served same-origin via /api/files/[name] (the stored file_url keeps the
// `/api/files/<name>` shape, so nothing downstream changes). The bucket can be
// private — all reads/writes go through the server with the service-role key.

const BUCKET = process.env.SUPABASE_BUCKET || "uploads";

const globalForStore = globalThis as unknown as { __sbStore?: SupabaseClient };

/** Lazily create the Supabase client (deferred so `next build` works without
 *  env vars; the error only surfaces at request time). */
function supabase(): SupabaseClient {
  if (globalForStore.__sbStore) return globalForStore.__sbStore;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      "Supabase storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY " +
        "(and create a Storage bucket, default name 'uploads')."
    );
  }
  globalForStore.__sbStore = createClient(url, key, { auth: { persistSession: false } });
  return globalForStore.__sbStore;
}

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

/** The object key for a stored `file_url` (`/api/files/<name>` → `<name>`).
 *  Path-traversal safe — only a bare filename is ever used. */
function keyOf(fileUrl: string): string {
  return path.basename(fileUrl);
}

/**
 * Delete the Supabase object backing a stored `file_url`. Missing files are
 * ignored (idempotent). Returns true if the delete call succeeded.
 */
export async function deleteUpload(fileUrl: string): Promise<boolean> {
  const name = keyOf(fileUrl);
  if (!name) return false;
  const { error } = await supabase().storage.from(BUCKET).remove([name]);
  return !error;
}

export async function saveUpload(file: File): Promise<{ url: string; fileType: "pdf" | "image" }> {
  const mime = file.type;
  if (!isAccepted(mime)) {
    throw new Error(`Unsupported file type: ${mime}. Accepted: PDF, PNG, JPG, WEBP.`);
  }
  const ext = EXT_BY_MIME[mime];
  const name = `${Date.now()}_${crypto.randomBytes(6).toString("hex")}.${ext}`;
  const buf = Buffer.from(await file.arrayBuffer());
  const { error } = await supabase()
    .storage.from(BUCKET)
    .upload(name, buf, { contentType: mime, upsert: false });
  if (error) throw new Error(`Upload failed: ${error.message}`);
  return { url: `/api/files/${name}`, fileType: ext === "pdf" ? "pdf" : "image" };
}

/**
 * Fetch a stored object by its bare filename for same-origin serving via
 * /api/files/[name]. Returns the bytes + mime, or null if not found.
 */
export async function getUpload(name: string): Promise<{ data: ArrayBuffer; mime: string } | null> {
  const key = path.basename(name);
  const { data, error } = await supabase().storage.from(BUCKET).download(key);
  if (error || !data) return null;
  const ext = key.split(".").pop()?.toLowerCase() ?? "";
  const mime = MIME_BY_EXT[ext] ?? "application/octet-stream";
  return { data: await data.arrayBuffer(), mime };
}
