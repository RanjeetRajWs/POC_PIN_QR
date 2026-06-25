// Shared types mirroring the spec §6 data model.

export interface Site {
  id: string;
  site_name: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  construction_start_date: string | null;
  created_by: string | null;
  created_at: string;
}

// --- Wizard hierarchy: Site → Block → Floor → Flat → Room (spec extension) ---

export interface Block {
  id: string;
  site_id: string;
  name: string; // "A"
  label: string; // "Block A"
  sort_order: number;
  drawing_id: string | null;
  created_at: string;
}

export interface Flat {
  id: string;
  floor_id: string;
  flat_no: string; // "03"
  label: string; // "A-103"
  unit_type: string | null; // "2B 3P"
  area: string | null; // "44.44 m²"
  x_norm: number | null;
  y_norm: number | null;
  boundary: string | null; // JSON [{x,y}] normalised footprint polygon (manual)
  sort_order: number;
  created_at: string;
}

export interface Room {
  id: string;
  flat_id: string;
  name: string; // "Bedroom 1"
  area: string | null;
  x_norm: number | null;
  y_norm: number | null;
  sort_order: number;
  created_at: string;
}

export type BarcodeTargetType = "site" | "block" | "floor" | "flat" | "room";

export interface Barcode {
  id: string;
  target_type: BarcodeTargetType;
  target_id: string;
  label: string;
  public_token: string;
  target_url: string | null;
  status: "active" | "revoked";
  scan_count: number;
  created_at: string;
}

// Nested tree returned to the Select / Generate-barcodes steps.
export interface RoomNode extends Room {}
export interface FlatNode extends Flat {
  rooms: RoomNode[];
}
export interface FloorNode {
  id: string;
  block_id: string | null;
  floor_no: number;
  label: string | null;
  drawing_id: string | null;
  page_no: number;
  x_norm: number | null; // optional manual floor pin
  y_norm: number | null;
  drawing: DrawingRef | null; // the floor's plan (for the wizard's manual-pin map)
  flats: FlatNode[];
}
export interface BlockNode extends Block {
  floors: FloorNode[];
}
export interface ProjectTree {
  site: Site;
  blocks: BlockNode[];
}

// Shape the wizard POSTs after client-side drawing analysis (one block's pages).
export interface ExtractedRoom {
  name: string;
  area: string | null;
  x_norm: number;
  y_norm: number;
}
export interface ExtractedFlat {
  flat_no: string;
  unit_type: string | null;
  area: string | null;
  x_norm: number;
  y_norm: number;
  rooms: ExtractedRoom[];
}
export interface ExtractedFloor {
  floor_no: number;
  label: string;
  page_no: number;
  is_residential: boolean;
  flats: ExtractedFlat[];
  drawing_id?: string | null; // source drawing this floor's plan came from
}

export interface Drawing {
  id: string;
  site_id: string;
  floor_id: string | null;
  label: string;
  floor_no: number;
  file_type: "pdf" | "image";
  file_url: string;
  page_no: number;
  has_text_layer: number;
  sort_order: number;
  floor_span: number; // how many identical floors this one drawing represents
  // Document-library fields (building filing system).
  doc_group: string | null; // 'existing' | 'proposed' | null
  doc_category: string | null; // e.g. 'RCP Plans'
  superseded: number; // 0 | 1 — drawing is old / replaced
  expiry_date: string | null; // ISO date the document expires
  created_at: string;
}

export interface Pin {
  id: string;
  drawing_id: string;
  x_norm: number;
  y_norm: number;
  site_location: string | null;
  site_name: string | null;
  floor_no: string | null;
  flat_no: string | null;
  room_name: string | null;
  extra_json: string | null;
  created_at: string;
}

export interface QrCode {
  id: string;
  location_id: string;
  public_token: string;
  target_url: string | null;
  status: "active" | "revoked";
  scan_count: number;
  created_at: string;
}

// Shape returned to the public scan view (§5.3) — drawing + pin details.
export interface PublicLocation {
  token: string;
  status: string;
  scan_count: number;
  pin: Pin;
  drawing: Drawing;
  site: Site;
}

// --- Markups: RFIs / Snags / Handover (site annotations on a drawing) --------

export type MarkupType = "rfi" | "snag" | "handover";
export type MarkupStatus = "open" | "closed";
export type MarkupScope = "floor" | "flat" | "room";

export interface Markup {
  id: string;
  type: MarkupType;
  site_id: string;
  floor_id: string | null;
  block_label: string | null;
  floor_label: string | null;
  scope_type: MarkupScope | null;
  scope_id: string | null;
  scope_label: string | null;
  flat_label: string | null; // the flat a room-scoped markup belongs to
  heading: string;
  question: string | null; // RFI only
  description: string | null;
  image_url: string | null;
  x_norm: number;
  y_norm: number;
  status: MarkupStatus;
  created_at: string;
}

// A markup plus the drawing it sits on (joined for the list/detail views).
export interface MarkupWithDrawing extends Markup {
  site_name: string | null;
  drawing: DrawingRef | null;
}

// --- Barcode scan resolution (Phase C) ---------------------------------------

// A drawing to render in the scan/pins views (a floor's plan page).
export interface DrawingRef {
  file_url: string;
  file_type: "pdf" | "image";
  page_no: number;
  label: string;
}

// A room annotated on a synthesized floor plan.
export interface ScanRoom {
  id: string;
  name: string;
  area: string | null;
  x_norm: number;
  y_norm: number;
  is_target: boolean;
}
// A flat annotated on a synthesized floor plan (with its rooms).
export interface ScanFlat {
  id: string;
  label: string;
  unit_type: string | null;
  area: string | null;
  x_norm: number;
  y_norm: number;
  boundary: { x: number; y: number }[] | null; // manual footprint polygon
  is_target: boolean;
  rooms: ScanRoom[];
}
// One floor's synthesized plan = a base drawing + all detail overlaid.
export interface ScanFloor {
  floor_id: string;
  label: string;
  drawing: DrawingRef;
  flats: ScanFlat[];
}

// What scanning a barcode resolves to. The drawing(s) shown are synthesized
// (base plan + every flat/room/area/type overlaid from all uploaded PDFs).
export interface BarcodeScan {
  kind: "barcode";
  token: string;
  target_type: BarcodeTargetType;
  label: string;
  site: Site;
  floors: ScanFloor[];
}

export type ScanResult = ({ kind: "pin" } & PublicLocation) | BarcodeScan;

// "Pins" admin section: a floor's drawing + its flats (each with rooms), with
// positions, so the page can pin them and show details on click.
export interface SitePinRoom {
  id: string;
  name: string;
  x_norm: number;
  y_norm: number;
}
export interface SitePinFlat {
  id: string;
  label: string;
  unit_type: string | null;
  area: string | null;
  x_norm: number;
  y_norm: number;
  boundary: { x: number; y: number }[] | null; // manual footprint polygon
  rooms: SitePinRoom[];
}
export interface SitePinsFloor {
  id: string;
  block_label: string;
  floor_no: number;
  label: string;
  drawing: DrawingRef | null;
  x_norm: number | null; // optional manual floor pin
  y_norm: number | null;
  flats: SitePinFlat[];
}
export interface SitePins {
  site: Site;
  floors: SitePinsFloor[];
}
