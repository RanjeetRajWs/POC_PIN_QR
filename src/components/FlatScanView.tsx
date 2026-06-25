"use client";

import { useState } from "react";
import type { BarcodeScan, MarkupType } from "@/lib/types";
import BarcodeScanView from "@/components/BarcodeScanView";
import MarkupModal, { type MarkupContext } from "@/components/MarkupModal";
import ScanDocuments from "@/components/ScanDocuments";
import Icon, { type IconName } from "@/components/Icon";
import { flatCell } from "@/lib/regions";

// The on-site action menu shown when someone scans a FLAT barcode (client:
// "when scanning into a flat it asks — do you want to do work, handover, view
// flat drawings, raise snag with pin…"). Snag / RFI / Handover open the real
// creation flow (pin on the flat + photo); "View drawings" opens the flat's plan
// and a button to browse all the building's documents.
type ActionKey =
  | "work"
  | "photos"
  | "handover"
  | "rfi"
  | "snag"
  | "drawings"
  | "unsafe"
  | "qc";

interface Action {
  key: ActionKey;
  no: number;
  title: string;
  icon: IconName;
  tone: string;
}

const ACTIONS: Action[] = [
  { key: "work", no: 1, title: "Start / Continue work", icon: "play", tone: "#4f8cff" },
  { key: "photos", no: 2, title: "Add photos / progress update", icon: "camera", tone: "#7c5cff" },
  { key: "handover", no: 3, title: "Handover", icon: "handover", tone: "#2bd47d" },
  { key: "rfi", no: 4, title: "Report RFI", icon: "rfi", tone: "#9b6cff" },
  { key: "snag", no: 5, title: "Report Snag", icon: "snag", tone: "#f5a623" },
  { key: "drawings", no: 6, title: "View drawings & documents", icon: "document", tone: "#4f8cff" },
  { key: "unsafe", no: 7, title: "Report unsafe condition", icon: "unsafe", tone: "#f0556b" },
  { key: "qc", no: 8, title: "Quality control inspection", icon: "qc", tone: "#2bd47d" },
];

// The three actions that map to a real markup type.
const MARKUP_ACTION: Partial<Record<ActionKey, MarkupType>> = { rfi: "rfi", snag: "snag", handover: "handover" };

const ACTION_BLURB: Partial<Record<ActionKey, string>> = {
  work: "Check in and start (or resume) your work on this flat.",
  photos: "Capture photos as a timestamped progress update for this flat.",
  unsafe: "Report an unsafe condition on this flat immediately.",
  qc: "Run a quality-control inspection checklist for this flat.",
};

export default function FlatScanView({ scan }: { scan: BarcodeScan }) {
  const [mode, setMode] = useState<"menu" | "drawings" | "documents">("menu");
  const [pending, setPending] = useState<Action | null>(null);
  const [markup, setMarkup] = useState<MarkupType | null>(null);
  const [createdMsg, setCreatedMsg] = useState("");

  // The scanned flat + the floor it sits on (drives drawings + markup scope).
  const targetFloor = scan.floors.find((f) => f.flats.some((fl) => fl.is_target)) ?? scan.floors[0];
  const targetFlat = targetFloor?.flats.find((fl) => fl.is_target) ?? targetFloor?.flats[0];
  const canMarkup = !!(targetFloor && targetFlat && targetFloor.drawing);

  const markupContext: MarkupContext | null =
    targetFloor && targetFlat
      ? {
          site_id: scan.site.id,
          floor_id: targetFloor.floor_id,
          block_label: null,
          floor_label: targetFloor.label,
          scope_type: "flat",
          scope_id: targetFlat.id,
          scope_label: targetFlat.label,
          flat_label: targetFlat.label,
          region: flatCell(targetFlat, targetFloor.flats),
          scope_point: { x: targetFlat.x_norm, y: targetFlat.y_norm },
        }
      : null;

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

  function choose(a: Action) {
    setCreatedMsg("");
    if (a.key === "drawings") return setMode("drawings");
    const mt = MARKUP_ACTION[a.key];
    if (mt) {
      if (!canMarkup) {
        setPending(a);
        return;
      }
      setMarkup(mt);
      return;
    }
    setPending(a);
  }

  const sub = [scan.site.site_name, scan.site.address].filter(Boolean).join(" · ");

  return (
    <div className="flat-scan">
      <div className="flat-scan-card">
        <div className="flat-scan-status">
          <span className="scan-complete"><Icon name="check" size={14} /> Scan complete</span>
        </div>

        <div className="flat-scan-head">
          <div className="flat-scan-pin"><Icon name="pin" /></div>
          <div>
            <h1 className="flat-scan-title">{scan.label}</h1>
            {sub && <div className="flat-scan-sub">{sub}</div>}
          </div>
        </div>

        {createdMsg && (
          <div className="banner info" style={{ marginTop: 14 }}>
            <Icon name="check" size={14} /> {createdMsg}
          </div>
        )}

        {pending ? (
          <div className="flat-action-detail">
            <div className="flat-action-detail-icon" style={{ background: `${pending.tone}1f`, color: pending.tone }}>
              <Icon name={pending.icon} size={26} />
            </div>
            <h2 style={{ margin: "10px 0 4px" }}>{pending.title}</h2>
            <p className="muted" style={{ margin: "0 0 16px", maxWidth: 380 }}>
              {MARKUP_ACTION[pending.key] && !canMarkup
                ? "No drawing is available for this flat yet, so a pin can't be placed."
                : ACTION_BLURB[pending.key]}
            </p>
            <button className="btn ghost" onClick={() => setPending(null)}>
              <Icon name="arrowLeft" size={15} /> Back to actions
            </button>
          </div>
        ) : (
          <>
            <div className="flat-scan-prompt">What would you like to do?</div>
            <div className="flat-scan-grid">
              {ACTIONS.map((a) => (
                <button key={a.key} className="flat-action" onClick={() => choose(a)}>
                  <span className="flat-action-icon" style={{ background: `${a.tone}1f`, color: a.tone }}>
                    <Icon name={a.icon} size={18} />
                  </span>
                  <span className="flat-action-text">
                    {a.title}
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {markup && markupContext && targetFloor?.drawing && (
        <MarkupModal
          type={markup}
          drawing={targetFloor.drawing}
          context={markupContext}
          flats={targetFloor.flats}
          onClose={() => setMarkup(null)}
          onCreated={(m) => {
            setMarkup(null);
            setCreatedMsg(`${m.type === "rfi" ? "RFI" : m.type === "snag" ? "Snag" : "Handover"} created on ${targetFlat?.label ?? "this flat"}.`);
          }}
        />
      )}
    </div>
  );
}
