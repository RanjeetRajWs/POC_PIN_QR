"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import type { Barcode, BarcodeTargetType } from "@/lib/types";
import Icon from "@/components/Icon";

export interface GeneratedBarcode extends Barcode {
  pngDataUrl: string;
}

const SECTION_ORDER: BarcodeTargetType[] = ["site", "floor", "flat"];
const SECTION_TITLE: Record<BarcodeTargetType, string> = {
  site: "Building",
  block: "Blocks",
  floor: "Floors",
  flat: "Flats",
  room: "Rooms",
};

/** Step 5 — mint a barcode per selected node and lay them out section by section
 *  for download / printing. */
export default function StepBarcodes({
  siteId,
  selection,
  generated,
  setGenerated,
  onBack,
}: {
  siteId: string;
  selection: Set<string>;
  generated: GeneratedBarcode[];
  setGenerated: (b: GeneratedBarcode[]) => void;
  onBack: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const nodes = Array.from(selection).map((k) => {
    const [type, id] = k.split(/:(.+)/) as [BarcodeTargetType, string];
    return { type, id };
  });

  async function generate() {
    setBusy(true);
    setErr("");
    try {
      const res = await api<{ barcodes: GeneratedBarcode[] }>("/api/barcodes", {
        method: "POST",
        body: JSON.stringify({ nodes }),
      });
      setGenerated(res.barcodes);
      // Done — take the admin to the site page to review everything generated.
      router.push(`/sites/${siteId}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function downloadPng(b: GeneratedBarcode) {
    const a = document.createElement("a");
    a.href = b.pngDataUrl;
    a.download = `barcode-${b.label.replace(/[^\w-]+/g, "_")}.png`;
    a.click();
  }

  const grouped = SECTION_ORDER.map((type) => ({
    type,
    items: generated.filter((b) => b.target_type === type),
  })).filter((g) => g.items.length > 0);

  return (
    <div className="wizard-step">
      <div className="wizard-step-head">
        <h3 className="wizard-step-title" style={{ margin: 0 }}>
          5 · Generate barcodes
        </h3>
        {generated.length > 0 && (
          <button className="btn secondary sm" onClick={() => window.print()}>
            <Icon name="printer" size={15} /> Print all
          </button>
        )}
      </div>
      <p className="muted small" style={{ marginTop: 0 }}>
        {selection.size} section(s) selected. Each barcode opens its location&apos;s scan page.
      </p>

      {err && <div className="banner" style={{ marginBottom: 12 }}>{err}</div>}

      {generated.length === 0 ? (
        <div className="card" style={{ textAlign: "center" }}>
          <button className="btn" disabled={busy || selection.size === 0} onClick={generate}>
            {busy ? "Generating…" : `Generate ${selection.size} barcode${selection.size === 1 ? "" : "s"}`}
          </button>
        </div>
      ) : (
        <div className="barcode-sections">
          {grouped.map((g) => (
            <div key={g.type} className="barcode-section">
              <h4 className="barcode-section-title">
                {SECTION_TITLE[g.type]} <span className="muted small">({g.items.length})</span>
              </h4>
              <div className="barcode-grid">
                {g.items.map((b) => (
                  <div className="barcode-card" key={b.id}>
                    <img src={b.pngDataUrl} alt={b.label} />
                    <div className="barcode-label">{b.label}</div>
                    <button className="btn ghost sm no-print" onClick={() => downloadPng(b)}>
                      <Icon name="download" size={14} /> PNG
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="wizard-actions no-print">
        <button className="btn ghost" onClick={onBack} disabled={busy}>
          ← Back
        </button>
        {generated.length > 0 && (
          <button className="btn secondary" onClick={generate} disabled={busy}>
            {busy ? "Regenerating…" : "Regenerate"}
          </button>
        )}
      </div>
    </div>
  );
}
