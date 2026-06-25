"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { Drawing } from "@/lib/types";
import { DOC_GROUPS, DOC_GROUP_ORDER, type DocGroup } from "@/lib/documents";
import Icon from "@/components/Icon";

// Public, read-only list of a building's documents/drawings — the "view all
// documents" browser opened from a scan (client: "they can click on all drawings
// and then manually select which drawing ie RCP"). Grouped Existing / Proposed.
export default function ScanDocuments({ siteId, onBack }: { siteId: string; onBack: () => void }) {
  const [docs, setDocs] = useState<Drawing[] | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    api<Drawing[]>(`/api/drawings?siteId=${siteId}`)
      .then((d) => setDocs(d.filter((x) => !x.superseded)))
      .catch((e) => setErr((e as Error).message));
  }, [siteId]);

  const buckets: { key: DocGroup | "none"; label: string; items: Drawing[] }[] = docs
    ? [
        ...DOC_GROUP_ORDER.map((g) => ({ key: g, label: DOC_GROUPS[g].label, items: docs.filter((d) => d.doc_group === g) })),
        { key: "none" as const, label: "Other documents", items: docs.filter((d) => !d.doc_group) },
      ]
    : [];

  return (
    <div className="scan-docs">
      <div className="scan-docs-head">
        <button className="btn ghost sm" onClick={onBack}>
          <Icon name="arrowLeft" size={15} /> Back
        </button>
        <strong>All drawings &amp; documents</strong>
      </div>

      {err && <div className="banner">{err}</div>}
      {!docs ? (
        <div className="spinner">Loading documents…</div>
      ) : docs.length === 0 ? (
        <div className="card muted">No documents uploaded for this building yet.</div>
      ) : (
        buckets
          .filter((b) => b.items.length > 0)
          .map((b) => (
            <div className="doc-group" key={b.key}>
              <div className="doc-group-head">{b.label} <span className="muted small">({b.items.length})</span></div>
              {b.items.map((d) => (
                <a key={d.id} className="scan-doc-row" href={d.file_url} target="_blank" rel="noreferrer">
                  <span className="doc-file-icon"><Icon name={d.file_type === "pdf" ? "document" : "image"} size={18} /></span>
                  <span className="scan-doc-name">
                    {d.label}
                    {d.doc_category && <span className="muted small"> · {d.doc_category}</span>}
                  </span>
                  <Icon name="external" size={15} />
                </a>
              ))}
            </div>
          ))
      )}
    </div>
  );
}
