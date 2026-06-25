"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import type { Site } from "@/lib/types";

/** Step 1 — create the building: name, address, construction start date.
 *  (Stored as a "site" row; one building == one top-level entry — client asked to
 *  start with the building name and drop the separate "block" layer.) */
export default function StepProject({
  project,
  onSaved,
}: {
  project: Site | null;
  onSaved: (s: Site) => void;
}) {
  const [form, setForm] = useState({
    site_name: project?.site_name ?? "The National Gallery",
    address: project?.address ?? "Trafalgar Square, London WC2N 5DN, United Kingdom",
    construction_start_date: project?.construction_start_date ?? "2026-06-22",
  });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  async function save() {
    setSaving(true);
    setErr("");
    try {
      // Re-saving an already-created building updates it (going Back to step 1
      // must not spawn a duplicate building and orphan the work done in later
      // steps); a first save creates it.
      const site = project
        ? await api<Site>(`/api/sites/${project.id}`, { method: "PATCH", body: JSON.stringify(form) })
        : await api<Site>("/api/projects", { method: "POST", body: JSON.stringify(form) });
      onSaved(site);
    } catch (e) {
      setErr((e as Error).message);
      setSaving(false);
    }
  }

  return (
    <div className="wizard-step">
      <h3 className="wizard-step-title">1 · Building details</h3>
      <div className="field">
        <label>Building name *</label>
        <input
          value={form.site_name}
          onChange={(e) => setForm({ ...form, site_name: e.target.value })}
          placeholder="e.g. Giles Place"
          autoFocus
        />
      </div>
      <div className="field">
        <label>Building address</label>
        <input
          value={form.address}
          onChange={(e) => setForm({ ...form, address: e.target.value })}
          placeholder="Street, town, postcode"
        />
      </div>
      <div className="field">
        <label>Construction start date</label>
        <input
          type="date"
          value={form.construction_start_date}
          onChange={(e) => setForm({ ...form, construction_start_date: e.target.value })}
        />
      </div>

      {err && <div className="banner" style={{ marginBottom: 12 }}>{err}</div>}

      <div className="wizard-actions">
        <span />
        <button className="btn" disabled={!form.site_name.trim() || saving} onClick={save}>
          {saving ? "Saving…" : "Next: drawings →"}
        </button>
      </div>
    </div>
  );
}
