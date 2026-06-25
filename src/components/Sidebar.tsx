"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import Icon, { type IconName } from "@/components/Icon";

// Global navigation for the admin back-office. The public scan view
// (/v/[token]) is rendered without this shell — see AppShell.
const NAV: { href: string; label: string; icon: IconName; badge?: string; match: (p: string) => boolean }[] = [
  {
    href: "/setup",
    label: "New building setup",
    icon: "wizard",
    badge: "wizard",
    match: (p) => p.startsWith("/setup"),
  },
  {
    href: "/",
    label: "Buildings",
    icon: "building",
    match: (p) => p === "/" || p.startsWith("/admin") || p.startsWith("/sites"),
  },
  {
    href: "/flat-folder",
    label: "Flat Folder",
    icon: "folder",
    match: (p) => p.startsWith("/flat-folder"),
  },
  {
    href: "/pins",
    label: "Pins",
    icon: "pin",
    match: (p) => p.startsWith("/pins"),
  },
  {
    href: "/generate",
    label: "Barcodes",
    icon: "qr",
    match: (p) => p.startsWith("/generate"),
  },
  {
    href: "/rfis",
    label: "RFIs",
    icon: "rfi",
    match: (p) => p.startsWith("/rfis"),
  },
  {
    href: "/snags",
    label: "Snags",
    icon: "snag",
    match: (p) => p.startsWith("/snags"),
  },
  {
    href: "/handover",
    label: "Handover",
    icon: "handover",
    match: (p) => p.startsWith("/handover"),
  },
];

export default function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const pathname = usePathname() ?? "/";

  return (
    <aside className={`sidebar ${open ? "open" : ""}`}>
      <Link href="/" className="sidebar-brand" onClick={onClose}>
        <span className="sidebar-logo"><Icon name="building" /></span>
        <span className="sidebar-brand-text">
          <span className="title">Site Files</span>
          <span className="subtitle">Drawings &amp; QR</span>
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
            <span className="nav-icon"><Icon name={item.icon} size={18} /></span>
            <span>{item.label}</span>
            {item.badge && <span className="nav-badge">{item.badge}</span>}
          </Link>
        ))}
      </nav>

      <div className="sidebar-footer">
        <p className="small muted" style={{ margin: 0 }}>
          Administrator back-office. Scan a generated QR to open the public visitor view.
        </p>
      </div>
    </aside>
  );
}
