// Shared, client-safe metadata for the markup types (RFIs / Snags / Handover).
// Pin colours match the spec from the feature request: RFI = yellow, Snag = red,
// Handover = blue.
import type { MarkupType, MarkupStatus } from "./types";
import type { IconName } from "@/components/Icon";

export interface MarkupMeta {
  /** Plural section label, e.g. "RFIs". */
  label: string;
  /** Singular noun, e.g. "RFI". */
  singular: string;
  /** Line-icon name (see Icon component). */
  iconName: IconName;
  /** Pin / accent colour while OPEN (the type's signature, attention colour). */
  color: string;
  /** Pin / accent colour once CLOSED (resolved — distinct per type). */
  closedColor: string;
  /** Route segment, e.g. "rfis". */
  route: string;
  /** RFIs carry a "Question" field; Snags/Handover do not. */
  hasQuestion: boolean;
}

// Each type has a distinct OPEN colour (active) and CLOSED colour (resolved) so
// open vs closed reads at a glance on the plan, per type.
export const MARKUP_META: Record<MarkupType, MarkupMeta> = {
  rfi: { label: "RFIs", singular: "RFI", iconName: "rfi", color: "#eab308", closedColor: "#14b8a6", route: "rfis", hasQuestion: true },
  snag: { label: "Snags", singular: "Snag", iconName: "snag", color: "#ef4444", closedColor: "#22c55e", route: "snags", hasQuestion: false },
  handover: { label: "Handover", singular: "Handover", iconName: "handover", color: "#a855f7", closedColor: "#f97316", route: "handover", hasQuestion: false },
};

/** Colour for a markup given its type + status (open vs closed). */
export function markupColor(type: MarkupType, status: MarkupStatus): string {
  const m = MARKUP_META[type];
  return status === "closed" ? m.closedColor : m.color;
}

export const MARKUP_TYPES: MarkupType[] = ["rfi", "snag", "handover"];

export function isMarkupType(v: unknown): v is MarkupType {
  return v === "rfi" || v === "snag" || v === "handover";
}
