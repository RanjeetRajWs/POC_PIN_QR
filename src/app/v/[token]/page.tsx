"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { useParams } from "next/navigation";
import { api } from "@/lib/api";
import type { ScanResult, PublicLocation } from "@/lib/types";
import PublicDrawing from "@/components/PublicDrawing";
import BarcodeScanView from "@/components/BarcodeScanView";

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
      <div className="scan-wrap">
        <div style={{ textAlign: "center", margin: "40px 0 24px" }}>
          <div style={{ fontSize: 40 }}>🔒</div>
          <h2 style={{ marginBottom: 4 }}>Enter PIN to view</h2>
          <p className="muted small">Scanned code · {token.slice(0, 8)}…</p>
        </div>
        <form onSubmit={submitPin} className="card">
          <div className="field">
            <label>PIN</label>
            <input value={pin} onChange={(e) => setPin(e.target.value)} placeholder="e.g. 123456" inputMode="numeric" autoFocus />
          </div>
          <button className="btn" type="submit" style={{ width: "100%", justifyContent: "center" }}>
            Continue
          </button>
        </form>
        <div className="banner" style={{ marginTop: 16 }}>
          ⚠️ <strong>Demo gate.</strong> Any value is accepted — no real protection (spec §5.3 / §11).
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
          <button className="btn" onClick={() => setShowNav(true)}>🧭 Navigate to site</button>
          <button className="btn ghost" onClick={() => setShowDetails((v) => !v)}>
            📄 {showDetails ? "Hide" : "Details / documents"}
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
