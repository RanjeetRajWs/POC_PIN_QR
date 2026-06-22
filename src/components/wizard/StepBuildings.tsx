"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import type { Block, Drawing, ExtractedFloor } from "@/lib/types";

interface BlockDraft {
  name: string; // "A"
  label: string; // "Block A"
  files: File[]; // multiple drawings → more complete block
}

// Auto-name blocks A, B, C … (the letter becomes part of flat IDs, e.g. A-201).
function letter(i: number): string {
  return String.fromCharCode(65 + (i % 26));
}
function makeDrafts(n: number, prev: BlockDraft[]): BlockDraft[] {
  return Array.from({ length: n }, (_, i) => prev[i] ?? { name: letter(i), label: `Block ${letter(i)}`, files: [] });
}

/** Step 2 — set the number of buildings, name them, upload each block's drawings
 *  (2+ recommended). On Next, every block's drawings are analysed and merged
 *  into one Floor → Flat → Room tree. */
export default function StepBuildings({
  siteId,
  onBack,
  onComplete,
}: {
  siteId: string;
  onBack: () => void;
  onComplete: () => void | Promise<void>;
}) {
  const [drafts, setDrafts] = useState<BlockDraft[]>(makeDrafts(1, []));
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [err, setErr] = useState("");

  function setCount(nRaw: number) {
    const n = Math.max(1, Math.min(26, Math.floor(nRaw) || 1));
    setDrafts((prev) => makeDrafts(n, prev));
  }
  function patch(i: number, p: Partial<BlockDraft>) {
    setDrafts((prev) => prev.map((d, idx) => (idx === i ? { ...d, ...p } : d)));
  }
  function addFiles(i: number, list: FileList | null) {
    if (!list || list.length === 0) return;
    setDrafts((prev) =>
      prev.map((d, idx) => (idx === i ? { ...d, files: [...d.files, ...Array.from(list)] } : d))
    );
  }
  function removeFile(i: number, fi: number) {
    setDrafts((prev) =>
      prev.map((d, idx) => (idx === i ? { ...d, files: d.files.filter((_, j) => j !== fi) } : d))
    );
  }

  async function processBlock(d: BlockDraft): Promise<{ floors: number; flats: number; rooms: number }> {
    const { loadPdf } = await import("@/lib/pdf");
    const { extractBlockTree, mergeFloorSets } = await import("@/lib/extract");

    // 1. Upload every drawing file; analyse each PDF into its own floor list.
    const parts: { drawingId: string | null; floors: ExtractedFloor[] }[] = [];
    for (let k = 0; k < d.files.length; k++) {
      const file = d.files[k];
      setProgress(`${d.label}: uploading drawing ${k + 1}/${d.files.length}…`);
      const fd = new FormData();
      fd.append("site_id", siteId);
      fd.append("label", `${d.label} — ${file.name}`);
      fd.append("floor_no", "0");
      fd.append("file", file);
      const drawing = await api<Drawing>("/api/drawings", { method: "POST", body: fd });

      let floors: ExtractedFloor[] = [];
      if (file.type === "application/pdf") {
        setProgress(`${d.label}: analysing drawing ${k + 1}/${d.files.length}…`);
        const buf = await file.arrayBuffer();
        const doc = await loadPdf(buf.slice(0));
        floors = await extractBlockTree(doc);
      }
      parts.push({ drawingId: drawing.id, floors });
    }

    // 2. Merge all drawings into one block tree (union floors/flats/rooms).
    const merged = mergeFloorSets(parts);

    // 3. Create the block (its primary drawing = the first uploaded file).
    const block = await api<Block>("/api/blocks", {
      method: "POST",
      body: JSON.stringify({
        site_id: siteId,
        name: d.name,
        label: d.label,
        drawing_id: parts[0]?.drawingId ?? null,
      }),
    });

    // 4. Persist the merged tree (each floor keeps its own source drawing).
    const counts = await api<{ floors: number; flats: number; rooms: number }>(
      `/api/blocks/${block.id}/tree`,
      { method: "POST", body: JSON.stringify({ drawing_id: parts[0]?.drawingId ?? null, floors: merged }) }
    );
    return counts;
  }

  async function next() {
    setBusy(true);
    setErr("");
    try {
      const total = { floors: 0, flats: 0, rooms: 0 };
      for (let i = 0; i < drafts.length; i++) {
        const c = await processBlock(drafts[i]);
        total.floors += c.floors;
        total.flats += c.flats;
        total.rooms += c.rooms;
      }
      setProgress(`Created ${total.floors} floors, ${total.flats} flats, ${total.rooms} rooms.`);
      await onComplete();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
      setProgress("");
    }
  }

  const anyFiles = drafts.some((d) => d.files.length > 0);

  return (
    <div className="wizard-step">
      <h3 className="wizard-step-title">2 · Buildings</h3>
      <p className="muted small" style={{ marginTop: 0 }}>
        Auto-named A, B, C… You can rename each block — the letter becomes part of flat IDs (e.g.
        A-201). Upload <strong>2 or more drawings per block</strong> (e.g. a building-regs set and a
        planning set) — the system merges them to get the complete picture of floors, flats and rooms.
      </p>

      <div className="field" style={{ maxWidth: 220 }}>
        <label>Number of buildings</label>
        <input
          type="number"
          min={1}
          max={26}
          value={drafts.length}
          onChange={(e) => setCount(Number(e.target.value))}
          disabled={busy}
        />
      </div>

      <div className="block-list">
        {drafts.map((d, i) => (
          <div className="block-card" key={i}>
            <div className="block-card-head">
              <span className="block-badge">🏢 {d.name}</span>
              <input
                className="block-label-input"
                value={d.label}
                onChange={(e) => patch(i, { label: e.target.value })}
                placeholder={`Block ${d.name}`}
                disabled={busy}
              />
              <span className={`block-count ${d.files.length >= 2 ? "ok" : ""}`}>
                {d.files.length} drawing{d.files.length === 1 ? "" : "s"}
              </span>
            </div>

            {d.files.length > 0 && (
              <div className="block-files">
                {d.files.map((f, fi) => (
                  <span className="block-file-chip" key={fi}>
                    📄 {f.name}
                    {!busy && (
                      <button className="chip-x" onClick={() => removeFile(i, fi)} aria-label="Remove">
                        ✕
                      </button>
                    )}
                  </span>
                ))}
              </div>
            )}

            <label className="block-add-file">
              <input
                type="file"
                accept="application/pdf,image/png,image/jpeg,image/webp"
                multiple
                style={{ display: "none" }}
                disabled={busy}
                onChange={(e) => {
                  addFiles(i, e.target.files);
                  e.target.value = "";
                }}
              />
              ⬆ Add drawing{d.files.length > 0 ? "s" : ""}
            </label>
            {d.files.length === 1 && (
              <span className="muted small" style={{ marginLeft: 10 }}>
                Add at least one more for a more complete result.
              </span>
            )}
          </div>
        ))}
      </div>
      <p className="small muted" style={{ marginTop: 10 }}>
        Flat IDs will read e.g. <strong>A-101</strong>. PDFs are analysed automatically; image-only
        drawings are stored but not analysed. Blocks with no drawings are created empty.
      </p>

      {err && <div className="banner" style={{ margin: "12px 0" }}>{err}</div>}
      {busy && <div className="banner info" style={{ margin: "12px 0" }}>{progress}</div>}

      <div className="wizard-actions">
        <button className="btn ghost" onClick={onBack} disabled={busy}>
          ← Back
        </button>
        <button className="btn" onClick={next} disabled={busy || !anyFiles}>
          {busy ? "Analysing…" : "Next: detect floors & flats →"}
        </button>
      </div>
    </div>
  );
}
