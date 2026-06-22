"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { api } from "@/lib/api";
import type { Site, Drawing } from "@/lib/types";
import type { PageMeta } from "@/lib/pdfmeta";
import DrawingThumb from "@/components/DrawingThumb";

type DrawingWithPins = Drawing & { pin_count: number };

export default function SitePage() {
  const { siteId } = useParams<{ siteId: string }>();
  const [site, setSite] = useState<Site | null>(null);
  const [drawings, setDrawings] = useState<DrawingWithPins[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploadOpen, setUploadOpen] = useState(false);

  async function load() {
    const data = await api<{ site: Site; drawings: DrawingWithPins[] }>(`/api/sites/${siteId}`);
    setSite(data.site);
    setDrawings(data.drawings);
    setLoading(false);
  }
  useEffect(() => {
    load();
  }, [siteId]);

  async function del(id: string, e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (!confirm("Delete this drawing and all its pins?")) return;
    await api(`/api/drawings/${id}`, { method: "DELETE" });
    load();
  }

  // Group floor-ordered drawings by floor (spec §5.1: read top-to-bottom).
  const byFloor = drawings.reduce<Record<number, DrawingWithPins[]>>((acc, d) => {
    (acc[d.floor_no] ??= []).push(d);
    return acc;
  }, {});
  const floors = Object.keys(byFloor)
    .map(Number)
    .sort((a, b) => a - b);

  return (
    <>
      <div className="topbar">
        <div className="brand">
          <Link href="/" style={{ color: "var(--muted)" }}>
            ← Sites
          </Link>
          <span style={{ margin: "0 10px" }}>/</span>
          {site?.site_name ?? "…"}
        </div>
        <button className="btn" onClick={() => setUploadOpen(true)}>
          + Upload drawing
        </button>
      </div>

      <div className="container">
        {site && (
          <div className="card" style={{ marginBottom: 20 }}>
            <div className="row">
              <div>
                <label>Address</label>
                <div>{site.address || <span className="muted">—</span>}</div>
              </div>
              <div>
                <label>Site coordinates (for navigation §9.1)</label>
                <div>
                  {site.lat != null && site.lng != null ? (
                    `${site.lat}, ${site.lng}`
                  ) : (
                    <span className="muted">not set — navigation falls back to address search</span>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="section-title">
          <h2 style={{ margin: 0 }}>Drawing library</h2>
          <span className="muted small">{drawings.length} drawing(s), floor-ordered</span>
        </div>

        {loading ? (
          <div className="spinner">Loading…</div>
        ) : drawings.length === 0 ? (
          <div className="card muted">
            No drawings yet. Upload a PDF or image (PNG/JPG). Multi-page PDFs are split into one
            drawing per page automatically (spec §5.1).
          </div>
        ) : (
          floors.map((f) => (
            <div key={f} style={{ marginBottom: 26 }}>
              <h3 style={{ margin: "0 0 12px", color: "var(--muted)" }}>
                Floor {f}
              </h3>
              <div className="grid">
                {byFloor[f].map((d) => (
                  <Link key={d.id} href={`/admin/drawings/${d.id}`} style={{ textDecoration: "none" }}>
                    <div className="tile">
                      <DrawingThumb drawing={d} />
                      <div className="meta">
                        <div className="label" style={{ color: "var(--text)" }}>
                          {d.label}
                        </div>
                        <div className="sub" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 6 }}>
                          <span className="badge">Floor {d.floor_no}</span>
                          <span className={`badge ${d.pin_count > 0 ? "pins" : ""}`}>
                            📍 {d.pin_count} pin{d.pin_count === 1 ? "" : "s"}
                          </span>
                        </div>
                        <button
                          className="btn ghost sm"
                          style={{ marginTop: 10, width: "100%" }}
                          onClick={(e) => del(d.id, e)}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          ))
        )}
      </div>

      {uploadOpen && site && (
        <UploadModal siteId={site.id} onClose={() => setUploadOpen(false)} onDone={load} />
      )}
    </>
  );
}

function UploadModal({
  siteId,
  onClose,
  onDone,
}: {
  siteId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [floorNo, setFloorNo] = useState("1");
  const [floorSpan, setFloorSpan] = useState("1");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [err, setErr] = useState("");

  async function upload() {
    if (!file) return;
    setBusy(true);
    setErr("");
    const floor = Number(floorNo) || 0;
    const span = Math.max(1, Number(floorSpan) || 1);
    const baseLabel = label.trim() || `Floor ${floor} Drawing`;

    try {
      if (file.type === "application/pdf") {
        // Split multi-page PDF: upload the file once (page 1), then register the
        // remaining pages against the stored file_url (spec §5.1). Each page's
        // floor + title are auto-detected from its title block (spec §5.2).
        setProgress("Reading PDF…");
        const { loadPdf } = await import("@/lib/pdf");
        const { extractPageMeta } = await import("@/lib/pdfmeta");
        const buf = await file.arrayBuffer();
        const doc = await loadPdf(buf.slice(0));
        const n = doc.numPages;

        // Detect per-page floor + label first.
        setProgress("Analysing drawing pages…");
        const metas: PageMeta[] = [];
        for (let p = 1; p <= n; p++) {
          metas.push(await extractPageMeta(doc, p));
        }

        // "Repeats for N floors" only makes sense for a single-plan upload. A
        // multi-page PDF already has distinct floors per page, so span stays 1
        // there to avoid floor-level collisions.
        const effSpan = n === 1 ? span : 1;

        const labelFor = (p: number, m: PageMeta) =>
          m.drawingTitle || (n > 1 ? `${baseLabel} (p${p}/${n})` : baseLabel);
        const floorFor = (m: PageMeta) => (m.floorNo !== null ? m.floorNo : floor);

        const fd = new FormData();
        fd.append("site_id", siteId);
        fd.append("label", labelFor(1, metas[0]));
        fd.append("floor_no", String(floorFor(metas[0])));
        fd.append("page_no", "1");
        fd.append("floor_span", String(effSpan));
        fd.append("has_text_layer", String(metas[0].flats.length > 0 || !!metas[0].drawingTitle));
        fd.append("file", file);
        setProgress(`Uploading page 1/${n}…`);
        const first = await api<Drawing>("/api/drawings", { method: "POST", body: fd });

        for (let p = 2; p <= n; p++) {
          setProgress(`Registering page ${p}/${n}…`);
          const fd2 = new FormData();
          fd2.append("site_id", siteId);
          fd2.append("label", labelFor(p, metas[p - 1]));
          fd2.append("floor_no", String(floorFor(metas[p - 1])));
          fd2.append("page_no", String(p));
          fd2.append("floor_span", String(effSpan));
          fd2.append("file_url", first.file_url);
          await api("/api/drawings", { method: "POST", body: fd2 });
        }
      } else {
        const fd = new FormData();
        fd.append("site_id", siteId);
        fd.append("label", baseLabel);
        fd.append("floor_no", String(floor));
        fd.append("floor_span", String(span));
        fd.append("file", file);
        setProgress("Uploading…");
        await api("/api/drawings", { method: "POST", body: fd });
      }
      onDone();
      onClose();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
      setProgress("");
    }
  }

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Upload drawing</h3>
        <div className="field">
          <label>File (PDF, PNG, JPG) *</label>
          <input
            type="file"
            accept="application/pdf,image/png,image/jpeg,image/webp"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setFile(f);
              if (f && !label) setLabel(f.name.replace(/\.[^.]+$/, ""));
            }}
          />
        </div>
        <div className="row">
          <div className="field">
            <label>Starting floor number</label>
            <input
              type="number"
              value={floorNo}
              onChange={(e) => setFloorNo(e.target.value)}
            />
          </div>
          <div className="field">
            <label>Repeats for N floors</label>
            <input
              type="number"
              min={1}
              value={floorSpan}
              onChange={(e) => setFloorSpan(e.target.value)}
            />
          </div>
        </div>
        <div className="field">
          <label>Label fallback</label>
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Floor 1 Drawing"
          />
        </div>
        <p className="small muted">
          Multi-page PDFs are split into one drawing per page, with floor + label auto-detected from
          each page&apos;s title block where possible. Set <strong>Repeats for N floors</strong> when
          one plan is reused for several identical storeys (e.g. start floor 1, repeats 12) — it is
          recorded so the floor library reflects every storey that plan represents.
        </p>
        {err && <div className="banner" style={{ marginBottom: 12 }}>{err}</div>}
        {busy && <div className="banner info" style={{ marginBottom: 12 }}>{progress}</div>}
        <div className="row" style={{ marginTop: 6 }}>
          <button className="btn secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn" disabled={!file || busy} onClick={upload}>
            {busy ? "Working…" : "Upload"}
          </button>
        </div>
      </div>
    </div>
  );
}
