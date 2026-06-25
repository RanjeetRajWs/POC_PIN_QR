// The building's drawing/document taxonomy (client's list): two groups, each
// with its categories. Used by the building Documents library + uploads.

export type DocGroup = "existing" | "proposed";

export const DOC_GROUPS: Record<DocGroup, { label: string; categories: string[] }> = {
  existing: {
    label: "Existing",
    categories: ["Existing Site Plan", "Existing Floor Plans", "Existing Elevations"],
  },
  proposed: {
    label: "Proposed",
    categories: [
      "Setting Out",
      "General Layouts",
      "Fire Strategy Drawings",
      "Means of Escape Drawings",
      "RCP Plans",
      "Schedules",
      "Kitchen Drawings",
      "As Built",
    ],
  },
};

export const DOC_GROUP_ORDER: DocGroup[] = ["existing", "proposed"];

/** The group a category belongs to (null if it isn't in the taxonomy). */
export function groupForCategory(category: string | null): DocGroup | null {
  if (!category) return null;
  for (const g of DOC_GROUP_ORDER) {
    if (DOC_GROUPS[g].categories.includes(category)) return g;
  }
  return null;
}
