import { NextRequest } from "next/server";
import path from "node:path";
import fs from "node:fs";
import { UPLOAD_DIR, MIME_BY_EXT } from "@/lib/storage";
import { error } from "@/lib/http";

export const runtime = "nodejs";

// Serves uploaded drawing files from data/uploads (spec §7 object storage).
export async function GET(_req: NextRequest, { params }: { params: { name: string } }) {
  // Prevent path traversal — only a bare filename is allowed.
  const name = path.basename(params.name);
  const full = path.join(UPLOAD_DIR, name);
  if (!full.startsWith(UPLOAD_DIR) || !fs.existsSync(full)) {
    return error("File not found", 404);
  }
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  const mime = MIME_BY_EXT[ext] ?? "application/octet-stream";
  const data = await fs.promises.readFile(full); // async: don't block the event loop on big PDFs
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": mime,
      "Cache-Control": "public, max-age=31536000, immutable",
      // User-uploaded content: stop browsers MIME-sniffing it into something executable.
      "X-Content-Type-Options": "nosniff",
    },
  });
}
