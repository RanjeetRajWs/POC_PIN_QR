import type { CSSProperties } from "react";

// Lightweight inline-SVG icon set (Lucide-style, stroke = currentColor) so the
// app reads as a professional field tool rather than an emoji prototype. Add a
// name here, then use <Icon name="…" /> anywhere.
export type IconName =
  | "building"
  | "folder"
  | "floors"
  | "flat"
  | "room"
  | "pin"
  | "qr"
  | "document"
  | "image"
  | "rfi"
  | "snag"
  | "handover"
  | "camera"
  | "play"
  | "unsafe"
  | "qc"
  | "check"
  | "plus"
  | "edit"
  | "trash"
  | "download"
  | "external"
  | "chevronRight"
  | "chevronDown"
  | "arrowLeft"
  | "compass"
  | "close"
  | "menu"
  | "wizard"
  | "lock"
  | "upload"
  | "map"
  | "calendar"
  | "printer"
  | "link"
  | "eye"
  | "target"
  | "layers"
  | "minus"
  | "refresh";

const PATHS: Record<IconName, string> = {
  building:
    "M3 21h18 M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17 M9.5 7h0 M14.5 7h0 M9.5 11h0 M14.5 11h0 M9.5 15h0 M14.5 15h0",
  folder: "M4 6h5l2 2h9a1 1 0 0 1 1 1v9a2 2 0 0 1-2 2H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z",
  floors: "M12 3 2 9l10 6 10-6-10-6z M2 14l10 6 10-6 M2 11l10 6 10-6",
  flat: "M4 21h16 M7 21V4a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v17 M14.5 12h0",
  room: "M4 4h16v16H4z M4 14h16 M12 14v6",
  pin: "M12 21s-6.5-5.7-6.5-10.5A6.5 6.5 0 0 1 18.5 10.5C18.5 15.3 12 21 12 21z M12 12.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  qr: "M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h2v2h-2z M18 14h2v2h-2z M14 18h2v2h-2z M18 18h2v2h-2z",
  document: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5 M9 13h6 M9 17h6",
  image: "M4 4h16v16H4z M9 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z M20 16l-5-5L5 20",
  rfi: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M9.2 9.2a3 3 0 0 1 5.7 1c0 2-3 2.6-3 4 M12 17.5h0",
  snag: "M15 6.5a4 4 0 0 0-5.3 5.3L3 18.5 5.5 21l6.7-6.7A4 4 0 0 0 17.5 9l-2.4 2.4-2.1-.4-.4-2.1L15 6.5z",
  handover: "M9 4h6a1 1 0 0 1 1 1v1H8V5a1 1 0 0 1 1-1z M8 6H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-2 M9 14l2 2 4-4",
  camera: "M3 7h3l2-2.5h8L18 7h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z M12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z",
  play: "M7 4.5v15l13-7.5z",
  unsafe: "M10.3 4 2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 4a2 2 0 0 0-3.4 0z M12 9.5v4.5 M12 17.5h0",
  qc: "M12 3 5 5.5V11c0 4.5 3 7.8 7 9 4-1.2 7-4.5 7-9V5.5L12 3z M9 12l2 2 4-4",
  check: "M20 6 9 17l-5-5",
  plus: "M12 5v14 M5 12h14",
  edit: "M13 20h8 M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4z",
  trash: "M3 6h18 M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2 M6 6l1 14a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-14 M10 11v6 M14 11v6",
  download: "M12 3v12 M7 10l5 5 5-5 M5 21h14",
  external: "M14 4h6v6 M20 4l-9 9 M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5",
  chevronRight: "M9 6l6 6-6 6",
  chevronDown: "M6 9l6 6 6-6",
  arrowLeft: "M19 12H5 M12 19l-7-7 7-7",
  compass: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M15.5 8.5l-2 5-5 2 2-5 5-2z",
  close: "M18 6 6 18 M6 6l12 12",
  menu: "M3 6h18 M3 12h18 M3 18h18",
  wizard: "M5 3v4 M3 5h4 M6 17v4 M4 19h4 M13 4l2.5 5.5L21 12l-5.5 2.5L13 20l-2.5-5.5L5 12l5.5-2.5z",
  lock: "M6 11h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1z M8 11V7a4 4 0 0 1 8 0v4 M12 15v2",
  upload: "M12 21V9 M7 14l5-5 5 5 M5 4h14",
  map: "M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z M9 4v14 M15 6v14",
  calendar: "M4 5h16a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z M3 9h18 M8 3v4 M16 3v4",
  printer: "M6 9V3h12v6 M6 18H4a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-2 M6 14h12v7H6z",
  link: "M9 15l6-6 M10.5 6.5 12 5a4 4 0 0 1 6 6l-1.5 1.5 M13.5 17.5 12 19a4 4 0 0 1-6-6l1.5-1.5",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  target: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M12 3v3 M12 18v3 M3 12h3 M18 12h3",
  layers: "M12 2 2 7l10 5 10-5-10-5z M2 12l10 5 10-5 M2 17l10 5 10-5",
  minus: "M5 12h14",
  refresh: "M21 12a9 9 0 1 1-3-6.7 M21 4v5h-5",
};

// Filled glyphs read better small / as a solid mark.
const FILLED = new Set<IconName>(["play"]);

export default function Icon({
  name,
  size = 20,
  className,
  style,
  strokeWidth = 1.8,
}: {
  name: IconName;
  size?: number;
  className?: string;
  style?: CSSProperties;
  strokeWidth?: number;
}) {
  const filled = FILLED.has(name);
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke={filled ? "none" : "currentColor"}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={{ flex: "none", ...style }}
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
