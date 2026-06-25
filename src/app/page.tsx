"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { api } from "@/lib/api";
import type { Site } from "@/lib/types";
import type { PickedLocation } from "@/components/MapPicker";
import Icon from "@/components/Icon";

// Leaflet touches window — load the picker client-side only.
const MapPicker = dynamic(() => import("@/components/MapPicker"), { ssr: false });

export default function HomePage() {
  const [sites, setSites] = useState<Site[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);

  async function load() {
    setSites(await api<Site[]>("/api/sites"));
    setLoading(false);
  }
  useEffect(() => {
    load();
  }, []);

  async function del(s: Site, e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (!confirm(`Delete "${s.site_name}" and all its drawings, pins, and QR codes?`)) return;
    await api(`/api/sites/${s.id}`, { method: "DELETE" });
    load();
  }

  return (
    <>
      <div className="topbar">
        <div className="brand">
          Buildings <small>Admin back-office</small>
        </div>
        <button className="btn" onClick={() => setOpen(true)}>
          <Icon name="plus" /> New Building
        </button>
      </div>

      <div className="container">
        <div className="banner info" style={{ marginBottom: 20 }}>
          This is the <strong>administrator back-office</strong>. Create a building, upload its
          drawings, lay out floors &amp; flats, and generate QR codes. Scanning a generated QR opens
          the public visitor view.
        </div>

        <div className="section-title">
          <h2 style={{ margin: 0 }}>Buildings</h2>
        </div>

        {loading ? (
          <div className="spinner">Loading…</div>
        ) : sites.length === 0 ? (
          <div className="card muted">
            No buildings yet. Create your first building to begin uploading drawings.
          </div>
        ) : (
          <div className="grid">
            {sites.map((s) => (
              <Link key={s.id} href={`/sites/${s.id}`} style={{ textDecoration: "none" }}>
                <div className="tile">
                  <div className="thumb" style={{ height: 90 }}>
                    <Icon name="building" />
                  </div>
                  <div className="meta">
                    <div className="label" style={{ color: "var(--text)" }}>
                      {s.site_name}
                    </div>
                    <div className="sub">{s.address || "No address set"}</div>
                    {s.construction_start_date && (
                      <div className="sub small" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                        <Icon name="calendar" size={13} /> Started {s.construction_start_date}
                      </div>
                    )}
                    <button
                      className="btn ghost sm"
                      style={{ marginTop: 10, width: "100%" }}
                      onClick={(e) => del(s, e)}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>

      {open && <NewSiteModal onClose={() => setOpen(false)} onCreated={load} />}
    </>
  );
}

function NewSiteModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [form, setForm] = useState({ site_name: "", address: "", lat: "", lng: "" });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [mapOpen, setMapOpen] = useState(false);

  function applyPicked(loc: PickedLocation) {
    setForm((f) => ({
      ...f,
      lat: loc.lat.toFixed(6),
      lng: loc.lng.toFixed(6),
      // Only fill the address if the user hasn't typed their own.
      address: f.address.trim() ? f.address : loc.address,
    }));
    setMapOpen(false);
  }

  async function save() {
    setSaving(true);
    setErr("");
    try {
      await api("/api/sites", { method: "POST", body: JSON.stringify(form) });
      onCreated();
      onClose();
    } catch (e) {
      setErr((e as Error).message);
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>New Building</h3>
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
          <div style={{ display: "flex", gap: 8 }}>
            <input
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              placeholder="Street, town, postcode"
            />
            <button
              type="button"
              className="btn secondary"
              style={{ whiteSpace: "nowrap" }}
              onClick={() => setMapOpen(true)}
            >
              <Icon name="map" size={15} /> Select on map
            </button>
          </div>
        </div>
        <div className="row">
          <div className="field">
            <label>Latitude (for navigation)</label>
            <input
              value={form.lat}
              onChange={(e) => setForm({ ...form, lat: e.target.value })}
              placeholder="51.5074"
            />
          </div>
          <div className="field">
            <label>Longitude (for navigation)</label>
            <input
              value={form.lng}
              onChange={(e) => setForm({ ...form, lng: e.target.value })}
              placeholder="-0.1278"
            />
          </div>
        </div>
        <p className="small muted">
          Lat/long power the §9.1 outdoor maps deep link. Use “Select on map” to search and drop a
          pin, or enter them manually. Leave blank to fall back to the address.
        </p>
        {err && <div className="banner" style={{ marginBottom: 12 }}>{err}</div>}
        <div className="row" style={{ marginTop: 6 }}>
          <button className="btn secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="btn" disabled={!form.site_name.trim() || saving} onClick={save}>
            {saving ? "Creating…" : "Create building"}
          </button>
        </div>
      </div>

      {mapOpen && (
        <MapPicker
          initial={
            form.lat && form.lng ? { lat: Number(form.lat), lng: Number(form.lng) } : null
          }
          onCancel={() => setMapOpen(false)}
          onConfirm={applyPicked}
        />
      )}
    </div>
  );
}
