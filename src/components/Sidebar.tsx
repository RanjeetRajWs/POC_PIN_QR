"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// Global navigation for the admin back-office (spec §3). The public scan view
// (/v/[token]) is rendered without this shell — see AppShell.
const NAV: { href: string; label: string; icon: string; badge?: string; match: (p: string) => boolean }[] = [
  {
    href: "/setup",
    label: "New site setup",
    icon: "🧭",
    badge: "wizard",
    match: (p) => p.startsWith("/setup"),
  },
  {
    href: "/",
    label: "Sites",
    icon: "🏗️",
    match: (p) => p === "/" || p.startsWith("/admin") || p.startsWith("/sites"),
  },
  {
    href: "/flat-folder",
    label: "Flat Folder",
    icon: "📁",
    match: (p) => p.startsWith("/flat-folder"),
  },
  {
    href: "/pins",
    label: "Pins",
    icon: "📌",
    match: (p) => p.startsWith("/pins"),
  },
  {
    href: "/generate",
    label: "Barcodes",
    icon: "🏷️",
    match: (p) => p.startsWith("/generate"),
  },
  {
    href: "/rfis",
    label: "RFIs",
    icon: "❓",
    match: (p) => p.startsWith("/rfis"),
  },
  {
    href: "/snags",
    label: "Snags",
    icon: "🔧",
    match: (p) => p.startsWith("/snags"),
  },
  {
    href: "/handover",
    label: "Handover",
    icon: "📦",
    match: (p) => p.startsWith("/handover"),
  },
];

export default function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const pathname = usePathname() ?? "/";

  return (
    <aside className={`sidebar ${open ? "open" : ""}`}>
      <Link href="/" className="sidebar-brand" onClick={onClose}>
        <span className="sidebar-logo">📍</span>
        <span className="sidebar-brand-text">
          <span className="title">Spatial QR</span>
          <span className="subtitle">&amp; Wayfinding</span>
        </span>
      </Link>

      <nav className="sidebar-nav">
        <div className="sidebar-section-label">Workspace</div>
        {NAV.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className={`nav-item ${item.match(pathname) ? "active" : ""}`}
            onClick={onClose}
          >
            <span className="nav-icon">{item.icon}</span>
            <span>{item.label}</span>
            {item.badge && <span className="nav-badge">{item.badge}</span>}
          </Link>
        ))}
      </nav>

      <div className="sidebar-footer">
        <span className="badge">Phase 0 · MVP</span>
        <p className="small muted" style={{ margin: "10px 0 0" }}>
          Administrator back-office. Scan a generated QR to open the public visitor view.
        </p>
      </div>
    </aside>
  );
}
