"use client";

import "leaflet/dist/leaflet.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import { MapContainer, TileLayer, Marker, useMapEvents, useMap } from "react-leaflet";
import { mapConfig } from "@/lib/config";
import Icon from "@/components/Icon";

// ---------------------------------------------------------------------------
// "Select on map" picker. Search a place (Nominatim), or click/drag a pin on
// the map; the chosen lat/long + address are returned to the caller. Uses
// OpenStreetMap tiles — no API key (spec §8 Leaflet alternative).
// ---------------------------------------------------------------------------

export interface PickedLocation {
  lat: number;
  lng: number;
  address: string;
}

interface SearchResult {
  display_name: string;
  lat: string;
  lon: string;
}

// Simple CSS pin so we don't depend on Leaflet's bundled marker image assets.
const pinIcon = L.divIcon({
  className: "",
  html: `<div style="
    width:22px;height:22px;border-radius:50% 50% 50% 0;background:#22c55e;
    border:2px solid #fff;transform:rotate(-45deg);
    box-shadow:0 2px 6px rgba(0,0,0,0.5);"></div>`,
  iconSize: [22, 22],
  iconAnchor: [11, 22],
});

function ClickHandler({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({
    click(e) {
      onPick(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

function Recenter({ center, zoom }: { center: [number, number]; zoom?: number }) {
  const map = useMap();
  useEffect(() => {
    // Run in an effect (not during render) and without animation, so a queued
    // pan can't fire after the map is unmounted (e.g. modal close / StrictMode).
    if (!(map as any)?._loaded) return;
    map.setView(center, zoom ?? map.getZoom(), { animate: false });
  }, [center, zoom, map]);
  return null;
}

export default function MapPicker({
  initial,
  onCancel,
  onConfirm,
}: {
  initial?: { lat: number; lng: number } | null;
  onCancel: () => void;
  onConfirm: (loc: PickedLocation) => void;
}) {
  const start = useMemo<[number, number]>(
    () => (initial ? [initial.lat, initial.lng] : mapConfig.defaultCenter),
    [initial]
  );
  const [center, setCenter] = useState<[number, number]>(start);
  const [zoom, setZoom] = useState<number>(initial ? 16 : mapConfig.defaultZoom);
  const [marker, setMarker] = useState<[number, number] | null>(
    initial ? [initial.lat, initial.lng] : null
  );
  const [address, setAddress] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  const reverseGeocode = useCallback(async (lat: number, lng: number) => {
    try {
      const res = await fetch(
        `${mapConfig.nominatimUrl}/reverse?format=jsonv2&lat=${lat}&lon=${lng}`,
        { headers: { Accept: "application/json" } }
      );
      const data = await res.json();
      setAddress(data?.display_name ?? "");
    } catch {
      /* keep whatever address we have */
    }
  }, []);

  const placeMarker = useCallback(
    (lat: number, lng: number) => {
      setMarker([lat, lng]);
      reverseGeocode(lat, lng);
    },
    [reverseGeocode]
  );

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setBusy(true);
    setErr("");
    setResults([]);
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const res = await fetch(
        `${mapConfig.nominatimUrl}/search?format=jsonv2&limit=6&q=${encodeURIComponent(query)}`,
        { headers: { Accept: "application/json" }, signal: ac.signal }
      );
      const data: SearchResult[] = await res.json();
      setResults(data);
      if (data.length === 0) setErr("No matches found.");
    } catch (e) {
      if ((e as Error).name !== "AbortError") setErr("Search failed — check your connection.");
    } finally {
      setBusy(false);
    }
  }

  function selectResult(r: SearchResult) {
    const lat = Number(r.lat);
    const lng = Number(r.lon);
    setCenter([lat, lng]);
    setZoom(16);
    setMarker([lat, lng]);
    setAddress(r.display_name);
    setResults([]);
    setQuery(r.display_name);
  }

  function confirm() {
    if (!marker) return;
    onConfirm({ lat: marker[0], lng: marker[1], address });
  }

  return (
    <div className="modal-backdrop" onClick={onCancel} style={{ zIndex: 200 }}>
      <div
        className="modal"
        style={{ maxWidth: 640, width: "100%" }}
        onClick={(e) => e.stopPropagation()}
      >
        <h3 style={{ marginTop: 0 }}>Select location on map</h3>

        <form onSubmit={search} style={{ display: "flex", gap: 8, marginBottom: 10 }}>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search address, place or postcode…"
            autoFocus
          />
          <button className="btn" type="submit" disabled={busy} style={{ whiteSpace: "nowrap" }}>
            {busy ? "…" : "Search"}
          </button>
        </form>

        {results.length > 0 && (
          <div
            className="card"
            style={{ padding: 6, marginBottom: 10, maxHeight: 160, overflow: "auto" }}
          >
            {results.map((r, i) => (
              <div
                key={i}
                onClick={() => selectResult(r)}
                style={{ padding: "8px 10px", cursor: "pointer", borderRadius: 6, fontSize: 13 }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "var(--panel-2)")}
                onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
              >
                <Icon name="pin" size={13} /> {r.display_name}
              </div>
            ))}
          </div>
        )}

        {err && <div className="banner" style={{ marginBottom: 10 }}>{err}</div>}

        <div style={{ height: 320, borderRadius: 10, overflow: "hidden", border: "1px solid var(--border)" }}>
          <MapContainer
            center={center}
            zoom={zoom}
            style={{ height: "100%", width: "100%" }}
            scrollWheelZoom
          >
            <TileLayer url={mapConfig.tileUrl} attribution={mapConfig.attribution} />
            <Recenter center={center} zoom={zoom} />
            <ClickHandler onPick={placeMarker} />
            {marker && (
              <Marker
                position={marker}
                icon={pinIcon}
                draggable
                eventHandlers={{
                  dragend: (e) => {
                    const ll = e.target.getLatLng();
                    placeMarker(ll.lat, ll.lng);
                  },
                }}
              />
            )}
          </MapContainer>
        </div>

        <p className="small muted" style={{ marginTop: 8 }}>
          Click the map (or drag the pin) to set the exact point. The coordinates and address fill in
          automatically.
        </p>

        {marker && (
          <div className="card" style={{ marginBottom: 12 }}>
            <div className="small">
              <strong>Selected:</strong> {marker[0].toFixed(5)}, {marker[1].toFixed(5)}
            </div>
            {address && <div className="small muted" style={{ marginTop: 4 }}>{address}</div>}
          </div>
        )}

        <div className="row">
          <button className="btn secondary" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn success" disabled={!marker} onClick={confirm}>
            Use this location
          </button>
        </div>
      </div>
    </div>
  );
}
