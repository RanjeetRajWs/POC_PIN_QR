"use client";

import type { PublicLocation } from "@/lib/types";
import DrawingViewer from "@/components/DrawingViewer";

/** Legacy pin scan view — the scanned drawing with the target pin marked.
 *  Thin wrapper over the generic DrawingViewer (zoom/pan/layers + highlight). */
export default function PublicDrawing({ loc }: { loc: PublicLocation }) {
  const { drawing, pin } = loc;
  return (
    <DrawingViewer
      drawing={{
        file_url: drawing.file_url,
        file_type: drawing.file_type,
        page_no: drawing.page_no,
        label: drawing.label,
      }}
      highlights={[{ x_norm: pin.x_norm, y_norm: pin.y_norm, label: pin.room_name || "Here", variant: "pin" }]}
    />
  );
}
