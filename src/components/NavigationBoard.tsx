"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useState } from "react";
import L from "leaflet";
import { MapContainer, TileLayer, Marker, Polyline, useMap } from "react-leaflet";
import { mapConfig } from "@/lib/config";
import Icon from "@/components/Icon";

// ---------------------------------------------------------------------------
// In-app navigation board (spec §5.4 / §9.1). Shows a map with the visitor's
// current location, the site, and the road route between them (via OSRM —
// no API key). Real turn-by-turn hands off to Google/Apple Maps.
// ---------------------------------------------------------------------------

interface SiteTarget {
  lat: number | null;
  lng: number | null;
  address: string | null;
  name: string;
}

type LatLng = [number, number];

const destIcon = L.divIcon({
  className: "",
  html: `<div style="width:24px;height:24px;border-radius:50% 50% 50% 0;background:#ef4444;border:2px solid #fff;transform:rotate(-45deg);box-shadow:0 2px 6px rgba(0,0,0,.5)"></div>`,
  iconSize: [24, 24],
  iconAnchor: [12, 24],
});

const originIcon = L.divIcon({
  className: "",
  html: `<div style="width:16px;height:16px;border-radius:50%;background:#3b82f6;border:3px solid #fff;box-shadow:0 0 0 4px rgba(59,130,246,.35)"></div>`,
  iconSize: [16, 16],
  iconAnchor: [8, 8],
});

function FitBounds({ points }: { points: LatLng[] }) {
  const map = useMap();
  useEffect(() => {
    // Guard against the map being unmounted mid-animation (modal close /
    // StrictMode double-mount) — animate:false prevents a deferred panBy that
    // would touch removed DOM panes.
    if (!(map as any)?._loaded) return;
    if (points.length === 1) {
      map.setView(points[0], 15, { animate: false });
    } else if (points.length > 1) {
      map.fitBounds(L.latLngBounds(points), { padding: [40, 40], animate: false });
    }
  }, [points, map]);
  return null;
}

function fmtDistance(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
}
function fmtDuration(s: number): string {
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}

export default function NavigationBoard({
  site,
  onClose,
}: {
  site: SiteTarget;
  onClose: () => void;
}) {
  const [dest, setDest] = useState<LatLng | null>(
    site.lat != null && site.lng != null ? [site.lat, site.lng] : null
  );
  const [origin, setOrigin] = useState<LatLng | null>(null);
  const [route, setRoute] = useState<LatLng[] | null>(null);
  const [trip, setTrip] = useState<{ distance: number; duration: number } | null>(null);
  const [status, setStatus] = useState("Locating you…");
  const [geoDenied, setGeoDenied] = useState(false);

  // Resolve the destination (geocode the address if no coordinates stored).
  useEffect(() => {
    if (dest) return;
    if (!site.address) {
      setStatus("This site has no location set.");
      return;
    }
    (async () => {
      try {
        const res = await fetch(
          `${mapConfig.nominatimUrl}/search?format=jsonv2&limit=1&q=${encodeURIComponent(site.address!)}`,
          { headers: { Accept: "application/json" } }
        );
        const data = await res.json();
        if (data?.[0]) setDest([Number(data[0].lat), Number(data[0].lon)]);
        else setStatus("Couldn't locate the site address on the map.");
      } catch {
        setStatus("Couldn't look up the site location.");
      }
    })();
  }, [dest, site.address]);

  // Ask for the visitor's location (explicit, on open — spec §11 consent).
  useEffect(() => {
    if (!("geolocation" in navigator)) {
      setGeoDenied(true);
      setStatus("Location not available on this device.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => setOrigin([pos.coords.latitude, pos.coords.longitude]),
      () => {
        setGeoDenied(true);
        setStatus("Location permission denied — showing the site only.");
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }, []);

  // Fetch the road route once we have both ends.
  useEffect(() => {
    if (!origin || !dest) return;
    setStatus("Finding the best route…");
    (async () => {
      try {
        const url = `${mapConfig.osrmUrl}/route/v1/driving/${origin[1]},${origin[0]};${dest[1]},${dest[0]}?overview=full&geometries=geojson`;
        const res = await fetch(url);
        const data = await res.json();
        const r = data?.routes?.[0];
        if (r) {
          setRoute(r.geometry.coordinates.map((c: [number, number]) => [c[1], c[0]]));
          setTrip({ distance: r.distance, duration: r.duration });
          setStatus("");
        } else {
          setRoute([origin, dest]); // straight line fallback
          setStatus("Showing direct line (route unavailable).");
        }
      } catch {
        setRoute([origin, dest]);
        setStatus("Showing direct line (routing unavailable).");
      }
    })();
  }, [origin, dest]);

  const destStr = dest ? `${dest[0]},${dest[1]}` : encodeURIComponent(site.address || site.name);
  const googleUrl = origin
    ? `https://www.google.com/maps/dir/?api=1&origin=${origin[0]},${origin[1]}&destination=${destStr}&travelmode=driving`
    : `https://www.google.com/maps/dir/?api=1&destination=${destStr}`;
  const appleUrl = origin
    ? `https://maps.apple.com/?saddr=${origin[0]},${origin[1]}&daddr=${destStr}`
    : `https://maps.apple.com/?daddr=${destStr}`;

  const points: LatLng[] = route ?? [origin, dest].filter(Boolean) as LatLng[];
  const center: LatLng = dest ?? origin ?? mapConfig.defaultCenter;

  return (
    <div className="modal-backdrop" onClick={onClose} style={{ zIndex: 150 }}>
      <div
        className="modal"
        style={{ maxWidth: 720, width: "100%", padding: 0, overflow: "hidden" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            padding: "14px 18px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderBottom: "1px solid var(--border)",
          }}
        >
          <strong style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <Icon name="compass" size={16} /> Navigate to {site.name}
          </strong>
          <button className="btn ghost sm" onClick={onClose}>
            Close
          </button>
        </div>

        <div style={{ height: 380, position: "relative" }}>
          <MapContainer center={center} zoom={14} style={{ height: "100%", width: "100%" }} scrollWheelZoom>
            <TileLayer url={mapConfig.tileUrl} attribution={mapConfig.attribution} />
            {points.length > 0 && <FitBounds points={points} />}
            {dest && <Marker position={dest} icon={destIcon} />}
            {origin && <Marker position={origin} icon={originIcon} />}
            {route && route.length > 1 && (
              <Polyline positions={route} pathOptions={{ color: "#3b82f6", weight: 5, opacity: 0.85 }} />
            )}
          </MapContainer>
        </div>

        <div style={{ padding: "12px 18px" }}>
          {trip ? (
            <div style={{ display: "flex", gap: 18, alignItems: "baseline", marginBottom: 10 }}>
              <div style={{ fontSize: 20, fontWeight: 700 }}>{fmtDistance(trip.distance)}</div>
              <div className="muted">≈ {fmtDuration(trip.duration)} by car</div>
            </div>
          ) : (
            status && <div className="small muted" style={{ marginBottom: 10 }}>{status}</div>
          )}
          <div className="small muted" style={{ marginBottom: 12, display: "flex", alignItems: "center", gap: 6 }}>
            <Icon name="pin" size={14} /> {site.address || site.name}
          </div>
          <div className="row">
            <a className="btn" href={googleUrl} target="_blank" rel="noreferrer" style={{ justifyContent: "center" }}>
              Open in Google Maps
            </a>
            <a className="btn secondary" href={appleUrl} target="_blank" rel="noreferrer" style={{ justifyContent: "center" }}>
              Apple Maps
            </a>
          </div>
          {geoDenied && (
            <p className="small muted" style={{ marginTop: 8 }}>
              Allow location access to see the route from where you are.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
