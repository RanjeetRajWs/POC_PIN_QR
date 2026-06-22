// Central configuration sourced from environment variables (see .env.example).
// NEXT_PUBLIC_* values are inlined into the client bundle by Next.js.

export const mapConfig = {
  tileUrl:
    process.env.NEXT_PUBLIC_MAP_TILE_URL ||
    "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
  attribution:
    process.env.NEXT_PUBLIC_MAP_ATTRIBUTION || "&copy; OpenStreetMap contributors",
  nominatimUrl:
    process.env.NEXT_PUBLIC_NOMINATIM_URL || "https://nominatim.openstreetmap.org",
  // Road-routing engine for the in-app navigation board (no API key needed).
  osrmUrl: process.env.NEXT_PUBLIC_OSRM_URL || "https://router.project-osrm.org",
  defaultCenter: [
    Number(process.env.NEXT_PUBLIC_MAP_DEFAULT_LAT ?? "51.5074"),
    Number(process.env.NEXT_PUBLIC_MAP_DEFAULT_LNG ?? "-0.1278"),
  ] as [number, number],
  defaultZoom: Number(process.env.NEXT_PUBLIC_MAP_DEFAULT_ZOOM ?? "12"),
};
