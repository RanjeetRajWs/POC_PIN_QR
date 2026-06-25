"use client";

import { useEffect, useRef, useState } from "react";
import type { Drawing } from "@/lib/types";
import Icon from "@/components/Icon";

/** Renders a thumbnail for a drawing tile — direct <img> for images, pdf.js
 *  raster for the relevant PDF page. */
export default function DrawingThumb({ drawing }: { drawing: Drawing }) {
  const [pdfThumb, setPdfThumb] = useState<string | null>(null);
  const ran = useRef(false);

  useEffect(() => {
    if (drawing.file_type !== "pdf" || ran.current) return;
    ran.current = true;
    let cancelled = false;
    (async () => {
      const { loadPdfCached, renderPageToDataUrl } = await import("@/lib/pdf");
      try {
        // Cached by URL so a multi-page PDF (one file, many drawings) is
        // fetched + parsed once for the whole library, not once per tile.
        const doc = await loadPdfCached(drawing.file_url);
        const { dataUrl } = await renderPageToDataUrl(doc, drawing.page_no, 320);
        if (!cancelled) setPdfThumb(dataUrl);
      } catch {
        /* ignore — fall back to icon */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [drawing]);

  const bg =
    drawing.file_type === "image" ? drawing.file_url : pdfThumb || undefined;

  return (
    <div
      className="thumb"
      style={bg ? { backgroundImage: `url(${bg})` } : undefined}
    >
      {!bg &&
        (drawing.file_type === "pdf" ? (
          <span className="thumb-loading"><span className="pd-busy-spin" /> rendering…</span>
        ) : (
          <Icon name="image" size={20} />
        ))}
    </div>
  );
}
