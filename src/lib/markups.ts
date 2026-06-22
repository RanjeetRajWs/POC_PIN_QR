// Shared, client-safe metadata for the markup types (RFIs / Snags / Handover).
// Pin colours match the spec from the feature request: RFI = yellow, Snag = red,
// Handover = blue.
import type { MarkupType } from "./types";

export interface MarkupMeta {
  /** Plural section label, e.g. "RFIs". */
  label: string;
  /** Singular noun, e.g. "RFI". */
  singular: string;
  icon: string;
  /** Pin / accent colour. */
  color: string;
  /** Route segment, e.g. "rfis". */
  route: string;
  /** RFIs carry a "Question" field; Snags/Handover do not. */
  hasQuestion: boolean;
}

export const MARKUP_META: Record<MarkupType, MarkupMeta> = {
  rfi: { label: "RFIs", singular: "RFI", icon: "❓", color: "#eab308", route: "rfis", hasQuestion: true },
  snag: { label: "Snags", singular: "Snag", icon: "🔧", color: "#ef4444", route: "snags", hasQuestion: false },
  handover: { label: "Handover", singular: "Handover", icon: "📦", color: "#3b82f6", route: "handover", hasQuestion: false },
};

export const MARKUP_TYPES: MarkupType[] = ["rfi", "snag", "handover"];

export function isMarkupType(v: unknown): v is MarkupType {
  return v === "rfi" || v === "snag" || v === "handover";
}
