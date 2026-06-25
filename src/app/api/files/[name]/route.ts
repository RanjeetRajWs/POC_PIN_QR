import { NextRequest } from "next/server";
import { getUpload } from "@/lib/storage";
import { error } from "@/lib/http";

export const runtime = "nodejs";

// Serves uploaded drawing files from Supabase Storage (spec §7 object storage),
// same-origin so PDF.js / <img> loads avoid cross-origin issues.
export async function GET(_req: NextRequest, { params }: { params: { name: string } }) {
  const file = await getUpload(params.name);
  if (!file) return error("File not found", 404);
  return new Response(file.data, {
    headers: {
      "Content-Type": file.mime,
      "Cache-Control": "public, max-age=31536000, immutable",
      // User-uploaded content: stop browsers MIME-sniffing it into something executable.
      "X-Content-Type-Options": "nosniff",
    },
  });
}
