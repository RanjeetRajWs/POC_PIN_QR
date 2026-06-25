"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import Sidebar from "./Sidebar";
import Icon from "./Icon";

/**
 * Layout shell for the whole app. Admin routes get a persistent sidebar; the
 * public scan view (/v/[token]) — opened on a phone after a QR scan — is left
 * full-bleed so it stays a clean, focused mobile page.
 */
export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "/";
  const [open, setOpen] = useState(false);

  // Public visitor view: no admin chrome.
  if (pathname.startsWith("/v/")) return <>{children}</>;

  return (
    <div className="app-shell">
      <Sidebar open={open} onClose={() => setOpen(false)} />
      {open && <div className="sidebar-scrim" onClick={() => setOpen(false)} />}
      <button
        className="sidebar-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-label="Toggle navigation"
      >
        <Icon name="menu" size={18} />
      </button>
      <div className="app-main">{children}</div>
    </div>
  );
}
