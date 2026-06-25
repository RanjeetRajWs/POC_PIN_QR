"use client";

import { useState } from "react";
import type { BarcodeScan } from "@/lib/types";
import { api } from "@/lib/api";
import BarcodeScanView from "@/components/BarcodeScanView";
import ScanDocuments from "@/components/ScanDocuments";
import Icon from "@/components/Icon";

// Scanning a BUILDING barcode (client: "anyone scans any building barcode,
// besides for the barcode to check in"). Offers two actions: check in (site
// attendance) and browse all the building's drawings.
type Mode = "menu" | "checkin" | "drawings" | "documents";

export default function BuildingScanView({ scan }: { scan: BarcodeScan }) {
  const [mode, setMode] = useState<Mode>("menu");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ at: string; count: number } | null>(null);
  const [err, setErr] = useState("");

  if (mode === "documents") {
    return (
      <div className="scan-view-wide">
        <ScanDocuments siteId={scan.site.id} onBack={() => setMode("drawings")} />
      </div>
    );
  }

  if (mode === "drawings") {
    return (
      <div className="scan-view-wide">
        <div className="scan-drawings-bar no-print">
          <button className="btn ghost sm" onClick={() => setMode("menu")}>
            <Icon name="arrowLeft" size={15} /> Back to actions
          </button>
          <button className="btn secondary sm" onClick={() => setMode("documents")}>
            <Icon name="document" size={15} /> View all documents
          </button>
        </div>
        <BarcodeScanView scan={scan} />
      </div>
    );
  }

  async function checkIn() {
    setBusy(true);
    setErr("");
    try {
      const res = await api<{ created_at: string; today_count: number }>("/api/checkins", {
        method: "POST",
        body: JSON.stringify({ site_id: scan.site.id, name }),
      });
      const at = new Date(res.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      setDone({ at, count: res.today_count });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const sub = [scan.site.site_name, scan.site.address].filter(Boolean).join(" · ");

  return (
    <div className="flat-scan">
      <div className="flat-scan-card">
        <div className="flat-scan-status">
          <span className="scan-complete"><Icon name="check" size={14} /> Scan complete</span>
        </div>

        <div className="flat-scan-head">
          <div className="flat-scan-pin"><Icon name="building" /></div>
          <div>
            <h1 className="flat-scan-title">{scan.site.site_name}</h1>
            {scan.site.address && <div className="flat-scan-sub">{scan.site.address}</div>}
          </div>
        </div>

        {mode === "checkin" ? (
          done ? (
            <div className="flat-action-detail">
              <div className="flat-action-detail-icon" style={{ background: "rgba(43,212,125,0.16)", color: "var(--accent-2)" }}><Icon name="check" size={26} /></div>
              <h2 style={{ margin: "10px 0 4px" }}>You&apos;re checked in</h2>
              <p className="muted" style={{ margin: "0 0 16px" }}>
                {scan.site.site_name} · {done.at}
                <br />
                {done.count} {done.count === 1 ? "person" : "people"} checked in today.
              </p>
              <button className="btn ghost" onClick={() => { setMode("menu"); setDone(null); setName(""); }}>
                ← Back to actions
              </button>
            </div>
          ) : (
            <div style={{ paddingTop: 8 }}>
              <div className="flat-scan-prompt">Check in to this building</div>
              <div className="field">
                <label>Your name (optional)</label>
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sam Carter" autoFocus />
              </div>
              {err && <div className="banner" style={{ margin: "0 0 12px" }}>{err}</div>}
              <div className="wizard-actions" style={{ paddingTop: 6 }}>
                <button className="btn ghost" onClick={() => setMode("menu")} disabled={busy}>← Back</button>
                <button className="btn" onClick={checkIn} disabled={busy}>{busy ? "Checking in…" : "Check in"}</button>
              </div>
            </div>
          )
        ) : (
          <>
            <div className="flat-scan-prompt">What would you like to do?</div>
            <div className="flat-scan-grid">
              <button className="flat-action" onClick={() => setMode("checkin")}>
                <span className="flat-action-icon" style={{ background: "rgba(43,212,125,0.12)", color: "#2bd47d" }}><Icon name="check" size={18} /></span>
                <span className="flat-action-text"><span className="flat-action-no">1</span>Check in</span>
              </button>
              <button className="flat-action" onClick={() => setMode("drawings")}>
                <span className="flat-action-icon" style={{ background: "rgba(79,140,255,0.12)", color: "#4f8cff" }}><Icon name="document" size={18} /></span>
                <span className="flat-action-text"><span className="flat-action-no">2</span>View drawings &amp; documents</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
