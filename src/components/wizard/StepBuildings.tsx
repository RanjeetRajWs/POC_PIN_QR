"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import type { Block, Drawing, ExtractedFloor } from "@/lib/types";
import Icon from "@/components/Icon";

/** Step 2 — upload this building's drawings (2+ recommended). On Next, every
 *  drawing is analysed and merged into one Floor → Flat → Room tree for the
 *  building. Internally a single "block" is created per building; the user never
 *  sees it — the client asked to go straight from the building to its floors. */
export default function StepBuildings({
  siteId,
  onBack,
  onComplete,
}: {
  siteId: string;
  onBack: () => void;
  onComplete: () => void | Promise<void>;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [err, setErr] = useState("");

  function addFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    setFiles((prev) => [...prev, ...Array.from(list)]);
  }
  function removeFile(fi: number) {
    setFiles((prev) => prev.filter((_, j) => j !== fi));
  }

  async function next() {
    setBusy(true);
    setErr("");
    try {
      const { loadPdf } = await import("@/lib/pdf");
      const { extractBlockTree, mergeFloorSets } = await import("@/lib/extract");

      // 1. Upload every drawing file; analyse each PDF into its own floor list.
      const parts: { drawingId: string | null; floors: ExtractedFloor[] }[] = [];
      for (let k = 0; k < files.length; k++) {
        const file = files[k];
        setProgress(`Uploading drawing ${k + 1}/${files.length}…`);
        const fd = new FormData();
        fd.append("site_id", siteId);
        fd.append("label", file.name);
        fd.append("floor_no", "0");
        fd.append("file", file);
        const drawing = await api<Drawing>("/api/drawings", { method: "POST", body: fd });

        let floors: ExtractedFloor[] = [];
        if (file.type === "application/pdf") {
          setProgress(`Analysing drawing ${k + 1}/${files.length}…`);
          const buf = await file.arrayBuffer();
          const doc = await loadPdf(buf.slice(0));
          floors = await extractBlockTree(doc);
        }
        parts.push({ drawingId: drawing.id, floors });
      }

      // 2. Merge all drawings into one building tree (union floors/flats/rooms).
      const merged = mergeFloorSets(parts);

      // 3. Create the building's single internal block (primary drawing = the
      //    first uploaded file). Hidden from the UI; exists only so the existing
      //    floor/flat/scan engine has a parent to hang the tree on.
      const block = await api<Block>("/api/blocks", {
        method: "POST",
        body: JSON.stringify({
          site_id: siteId,
          name: "A",
          label: "Building",
          drawing_id: parts[0]?.drawingId ?? null,
        }),
      });

      // 4. Persist the merged tree (each floor keeps its own source drawing).
      const counts = await api<{ floors: number; flats: number; rooms: number }>(
        `/api/blocks/${block.id}/tree`,
        { method: "POST", body: JSON.stringify({ drawing_id: parts[0]?.drawingId ?? null, floors: merged }) }
      );
      setProgress(`Created ${counts.floors} floors, ${counts.flats} flats, ${counts.rooms} rooms.`);
      await onComplete();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
      setProgress("");
    }
  }

  return (
    <div className="wizard-step">
      <h3 className="wizard-step-title">2 · Upload the building&apos;s drawings</h3>
      <p className="muted small" style={{ marginTop: 0 }}>
        Upload <strong>2 or more drawings</strong> (e.g. a building-regs set and a planning set) —
        the system merges them to work out the floors, flats and rooms. PDFs are analysed
        automatically; image-only drawings are stored but not analysed.
      </p>

      <div className="block-card">
        {files.length > 0 && (
          <div className="block-files">
            {files.map((f, fi) => (
              <span className="block-file-chip" key={fi}>
                <Icon name="document" size={14} /> {f.name}
                {!busy && (
                  <button className="chip-x" onClick={() => removeFile(fi)} aria-label="Remove">
                    <Icon name="close" size={13} />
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
              addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <Icon name="upload" size={15} /> Add drawing{files.length === 1 ? "" : "s"}
        </label>
        {files.length === 1 && (
          <span className="muted small" style={{ marginLeft: 10 }}>
            Add at least one more for a more complete result.
          </span>
        )}
      </div>

      {err && <div className="banner" style={{ margin: "12px 0" }}>{err}</div>}
      {busy && <div className="banner info" style={{ margin: "12px 0" }}>{progress}</div>}

      <div className="wizard-actions">
        <button className="btn ghost" onClick={onBack} disabled={busy}>
          ← Back
        </button>
        <button className="btn" onClick={next} disabled={busy || files.length === 0}>
          {busy ? "Analysing…" : "Next: detect floors & flats →"}
        </button>
      </div>
    </div>
  );
}
