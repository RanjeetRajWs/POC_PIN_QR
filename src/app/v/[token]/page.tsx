"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { useParams } from "next/navigation";
import { api } from "@/lib/api";
import type { ScanResult, PublicLocation } from "@/lib/types";
import PublicDrawing from "@/components/PublicDrawing";
import BarcodeScanView from "@/components/BarcodeScanView";
import FlatScanView from "@/components/FlatScanView";
import BuildingScanView from "@/components/BuildingScanView";
import Icon from "@/components/Icon";

const NavigationBoard = dynamic(() => import("@/components/NavigationBoard"), {
  ssr: false,
  loading: () => <div className="spinner">Loading map…</div>,
});

export default function ScanView() {
  const { token } = useParams<{ token: string }>();
  const [gatePassed, setGatePassed] = useState(false);
  const [pin, setPin] = useState("");
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [loadErr, setLoadErr] = useState("");

  async function loadScan() {
    try {
      const data = await api<ScanResult>(`/api/scan/${token}`);
      setScan(data);
      api(`/api/scan/${token}`, { method: "POST" }).catch(() => {}); // record scan
    } catch (e) {
      setLoadErr((e as Error).message);
    }
  }

  // Spec §5.3: the demo PIN gate accepts ANY value (demonstration only).
  function submitPin(e: React.FormEvent) {
    e.preventDefault();
    setGatePassed(true);
    loadScan();
  }

  // ---------- PIN gate ----------
  if (!gatePassed) {
    return (
      <div className="pin-gate">
        <div className="pin-gate-card">
          <div className="pin-gate-mark"><Icon name="lock" size={28} /></div>
          <h1 className="pin-gate-title">Enter your PIN</h1>
          <p className="muted small" style={{ marginTop: 0 }}>Enter the access PIN to open this location.</p>
          <form onSubmit={submitPin}>
            <div className="field">
              <label>PIN</label>
              <input value={pin} onChange={(e) => setPin(e.target.value)} placeholder="••••••" inputMode="numeric" autoFocus />
            </div>
            <button className="btn" type="submit" style={{ width: "100%", justifyContent: "center" }}>
              Continue
            </button>
          </form>
          <p className="pin-gate-note">Code {token.slice(0, 8)}… · any PIN is accepted in this demo</p>
        </div>
      </div>
    );
  }

  if (loadErr) {
    return (
      <div className="scan-wrap">
        <div className="banner" style={{ marginTop: 40 }}>{loadErr}</div>
      </div>
    );
  }
  if (!scan) return <div className="spinner">Loading…</div>;

  // ---------- Barcode (site / block / floor / flat / room) ----------
  if (scan.kind === "barcode") {
    // Scanning a flat opens the on-site action menu first (work / handover /
    // view drawings / report snag…); a building opens the check-in menu; other
    // scopes go straight to the plan.
    if (scan.target_type === "flat" || scan.target_type === "room") {
      return <FlatScanView scan={scan} />;
    }
    if (scan.target_type === "site") {
      return <BuildingScanView scan={scan} />;
    }
    return (
      <div className="scan-view-wide">
        <BarcodeScanView scan={scan} />
      </div>
    );
  }

  // ---------- Legacy pin location ----------
  return <PinLocationView loc={scan} />;
}

function PinLocationView({ loc }: { loc: PublicLocation }) {
  const [showNav, setShowNav] = useState(false);
  const [showDetails, setShowDetails] = useState(false);

  const details: [string, string | null][] = [
    ["Site", loc.pin.site_name || loc.site.site_name],
    ["Location", loc.pin.site_location || loc.site.address],
    ["Floor", loc.pin.floor_no],
    ["Flat", loc.pin.flat_no],
    ["Room", loc.pin.room_name],
  ];

  return (
    <div className="scan-view">
      <div className="scan-head">
        <h2 style={{ margin: 0 }}>{loc.pin.room_name || "Location"}</h2>
        <span className="badge">{loc.drawing.label}</span>
      </div>

      <div className="scan-main">
        <PublicDrawing loc={loc} />
      </div>

      <div className="scan-side">
        <div className="card">
          <ul className="detail-list">
            {details.map(([k, v]) => (
              <li key={k}>
                <span className="k">{k}</span>
                <span className="v">{v || "—"}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="actions">
          <button className="btn" onClick={() => setShowNav(true)}><Icon name="compass" size={16} /> Navigate to site</button>
          <button className="btn ghost" onClick={() => setShowDetails((v) => !v)}>
            <Icon name="document" size={16} /> {showDetails ? "Hide" : "Details / documents"}
          </button>
        </div>

        {showDetails && (
          <div className="card" style={{ marginTop: 12 }}>
            <h4 style={{ marginTop: 0 }}>Full information</h4>
            <ul className="detail-list">
              <li><span className="k">Drawing</span><span className="v">{loc.drawing.label}</span></li>
              <li><span className="k">File type</span><span className="v">{loc.drawing.file_type}</span></li>
              <li><span className="k">Scans</span><span className="v">{loc.scan_count + 1}</span></li>
            </ul>
          </div>
        )}
      </div>

      {showNav && (
        <NavigationBoard
          site={{
            lat: loc.site.lat,
            lng: loc.site.lng,
            address: loc.pin.site_location || loc.site.address,
            name: loc.pin.site_name || loc.site.site_name,
          }}
          onClose={() => setShowNav(false)}
        />
      )}
    </div>
  );
}
