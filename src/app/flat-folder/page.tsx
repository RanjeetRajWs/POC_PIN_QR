"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import type { Site, ProjectTree, FloorNode, FlatNode, Barcode, BarcodeTargetType } from "@/lib/types";
import Icon, { type IconName } from "@/components/Icon";

interface BarcodeWithPng extends Barcode {
  pngDataUrl: string;
}
interface QrInfo {
  png: string;
  label: string;
  url: string | null;
}

// Drill path within an open building (the internal "block" layer is hidden —
// a building opens straight to its floors).
interface Path {
  floor?: FloorNode;
  flat?: FlatNode;
}

export default function FlatFolder() {
  const router = useRouter();
  const [sites, setSites] = useState<Site[] | null>(null);
  const [openSite, setOpenSite] = useState<Site | null>(null);
  const [tree, setTree] = useState<ProjectTree | null>(null);
  const [qrMap, setQrMap] = useState<Map<string, QrInfo>>(new Map());
  const [path, setPath] = useState<Path>({});
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    api<Site[]>("/api/sites")
      .then(setSites)
      .catch((e) => setErr((e as Error).message));
  }, []);

  async function enterSite(s: Site) {
    setLoading(true);
    setErr("");
    try {
      const [t, b] = await Promise.all([
        api<ProjectTree>(`/api/projects/${s.id}/tree`),
        api<{ barcodes: BarcodeWithPng[] }>(`/api/barcodes?siteId=${s.id}`),
      ]);
      const map = new Map<string, QrInfo>();
      for (const bc of b.barcodes) {
        map.set(`${bc.target_type}:${bc.target_id}`, { png: bc.pngDataUrl, label: bc.label, url: bc.target_url });
      }
      setTree(t);
      setQrMap(map);
      setOpenSite(s);
      setPath({});
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  function backToSites() {
    setOpenSite(null);
    setTree(null);
    setQrMap(new Map());
    setPath({});
  }

  const qr = (type: BarcodeTargetType, id: string): QrInfo | undefined => qrMap.get(`${type}:${id}`);

  // ---- Breadcrumb ----
  const crumbs: { label: string; onClick: () => void }[] = [{ label: "Buildings", onClick: backToSites }];
  if (openSite) crumbs.push({ label: openSite.site_name, onClick: () => setPath({}) });
  if (path.floor)
    crumbs.push({
      label: path.floor.label || `Floor ${path.floor.floor_no}`,
      onClick: () => setPath({ floor: path.floor }),
    });
  if (path.flat) crumbs.push({ label: path.flat.label, onClick: () => {} });

  return (
    <>
      <div className="topbar">
        <div className="brand"><Icon name="folder" /> Flat Folder</div>
      </div>

      <div className="container">
        <div className="folder-breadcrumb">
          {crumbs.map((c, i) => (
            <span key={i}>
              {i > 0 && <span className="sep">/</span>}
              <button className="crumb" disabled={i === crumbs.length - 1} onClick={c.onClick}>
                {c.label}
              </button>
            </span>
          ))}
        </div>

        {err && <div className="banner" style={{ marginBottom: 16 }}>{err}</div>}
        {loading && <div className="spinner">Loading…</div>}

        {!loading && renderLevel()}
      </div>
    </>
  );

  function renderLevel() {
    // ---- Level 0: all sites ----
    if (!openSite) {
      if (!sites) return <div className="spinner">Loading…</div>;
      if (sites.length === 0) return <div className="card muted">No sites yet. Create one in the setup wizard.</div>;
      return (
        <div className="grid">
          {sites.map((s) => (
            <FolderCard
              key={s.id}
              qr={qr("site", s.id)}
              icon="building"
              title={s.site_name}
              sub={s.address || "No address"}
              openLabel="Open building"
              onOpen={() => enterSite(s)}
              onThumb={() => router.push(`/pins?site=${s.id}`)}
            />
          ))}
        </div>
      );
    }

    if (!tree) return null;

    // ---- Level: rooms (deepest) ----
    if (path.flat) {
      const rooms = path.flat.rooms;
      if (rooms.length === 0) return <div className="card muted">No rooms in this flat.</div>;
      return (
        <div className="grid">
          {rooms.map((r) => (
            <FolderCard
              key={r.id}
              qr={qr("room", r.id)}
              icon="room"
              title={r.name}
              sub={r.area || "Room"}
              onThumb={() => router.push(`/pins?site=${openSite.id}&floor=${path.floor!.id}&sel=room:${r.id}`)}
            />
          ))}
        </div>
      );
    }

    // ---- Level: flats ----
    if (path.floor) {
      const flats = path.floor.flats;
      if (flats.length === 0) return <div className="card muted">No flats on this floor.</div>;
      return (
        <div className="grid">
          {flats.map((fl) => (
            <FolderCard
              key={fl.id}
              qr={qr("flat", fl.id)}
              icon="flat"
              title={fl.label}
              sub={`${fl.unit_type ? fl.unit_type + " · " : ""}${fl.rooms.length} rooms`}
              openLabel="Open flat"
              onOpen={() => setPath({ ...path, flat: fl })}
              onThumb={() => router.push(`/pins?site=${openSite.id}&floor=${path.floor!.id}&sel=flat:${fl.id}`)}
            />
          ))}
        </div>
      );
    }

    // ---- Level: floors (a building opens straight to its floors) ----
    const floors = tree.blocks.flatMap((b) => b.floors);
    if (floors.length === 0)
      return <div className="card muted">No floors in this building. Add drawings in the setup wizard.</div>;
    return (
      <div className="grid">
        {floors.map((f) => (
          <FolderCard
            key={f.id}
            qr={qr("floor", f.id)}
            icon="floors"
            title={f.label || `Floor ${f.floor_no}`}
            sub={`${f.flats.length} flats`}
            openLabel="Open floor"
            onOpen={() => setPath({ floor: f })}
            onThumb={() => router.push(`/pins?site=${openSite.id}&floor=${f.id}`)}
          />
        ))}
      </div>
    );
  }
}

function FolderCard({
  qr,
  icon,
  title,
  sub,
  openLabel,
  onOpen,
  onThumb,
}: {
  qr?: QrInfo;
  icon: IconName;
  title: string;
  sub: string;
  openLabel?: string;
  onOpen?: () => void;
  onThumb: () => void;
}) {
  return (
    <div className="tile folder-tile">
      <div
        className="thumb folder-thumb"
        style={{ cursor: "pointer" }}
        onClick={onThumb}
        title="Open the pinned drawing"
      >
        {qr ? (
          <>
            <img src={qr.png} alt={title} className="folder-qr" />
            <span className="folder-qr-hint"><Icon name="pin" size={13} /> View on drawing</span>
          </>
        ) : (
          <span className="folder-ph"><Icon name={icon} size={34} /><span className="folder-ph-note">View drawing</span></span>
        )}
      </div>
      <div
        className="meta"
        style={{ cursor: onOpen ? "pointer" : "default" }}
        onClick={onOpen}
      >
        <div className="label" style={{ color: "var(--text)" }}>
          {title}
        </div>
        <div className="sub">{sub}</div>
        {onOpen && <div className="folder-open">{openLabel} →</div>}
      </div>
    </div>
  );
}
