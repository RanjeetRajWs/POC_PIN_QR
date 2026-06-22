"use client";

import { useEffect, useRef, useState } from "react";
import { Stage, Layer, Image as KImage, Circle, Group, Text } from "react-konva";
import type Konva from "konva";
import type { Pin } from "@/lib/types";

interface Props {
  bgImage: HTMLImageElement | null;
  pins: Pin[];
  placeMode: boolean;
  selectedPinId: string | null;
  onAddPin: (xNorm: number, yNorm: number) => void;
  onSelectPin: (id: string) => void;
  onMovePin: (id: string, xNorm: number, yNorm: number) => void;
  // Identity of the current drawing/page. The view (zoom/pan) is only reset when
  // this changes — so swapping in a sharper raster or toggling layers keeps it.
  resetKey?: string;
  // Ask the parent to re-rasterise the page at (at least) this pixel width, so a
  // zoomed-in plan stays crisp instead of upscaling a fixed bitmap.
  onRequestResolution?: (targetPx: number) => void;
}

const MIN_SCALE = 0.2;
const MAX_SCALE = 8;

export default function AnnotationCanvas({
  bgImage,
  pins,
  placeMode,
  selectedPinId,
  onAddPin,
  onSelectPin,
  onMovePin,
  resetKey,
  onRequestResolution,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Konva.Stage>(null);
  const [size, setSize] = useState({ w: 800, h: 560 });

  // Fit the drawing into the available area (preserve aspect).
  const [fit, setFit] = useState({ w: 800, h: 560 });
  const lastReset = useRef<string>("");
  const resTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    function measure() {
      const el = containerRef.current;
      if (!el) return;
      const w = el.clientWidth;
      const h = Math.max(420, Math.min(window.innerHeight - 200, 720));
      setSize({ w, h });
    }
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  useEffect(() => {
    if (!bgImage) return;
    const scale = Math.min(size.w / bgImage.width, size.h / bgImage.height);
    const f = { w: bgImage.width * scale, h: bgImage.height * scale };
    setFit(f);
    // Reset/centre the view only for a genuinely new drawing — NOT when the same
    // page is re-rasterised sharper or has a layer toggled (that must keep zoom).
    const stage = stageRef.current;
    const key = resetKey ?? "";
    if (stage && lastReset.current !== key) {
      stage.scale({ x: 1, y: 1 });
      stage.position({ x: (size.w - f.w) / 2, y: (size.h - f.h) / 2 });
      stage.batchDraw();
      lastReset.current = key;
    }
  }, [bgImage, size, resetKey]);

  // After a zoom, if the plan is now magnified beyond the current raster's
  // detail, ask the parent for a higher-resolution render (debounced). Accounts
  // for the device pixel ratio so it's crisp on HiDPI screens.
  function maybeRequestResolution(scaleNow: number) {
    if (!onRequestResolution || !bgImage) return;
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const needed = Math.ceil(fit.w * scaleNow * dpr);
    if (needed > bgImage.width * 1.15) {
      if (resTimer.current) clearTimeout(resTimer.current);
      resTimer.current = setTimeout(() => onRequestResolution(needed), 180);
    }
  }

  function handleWheel(e: Konva.KonvaEventObject<WheelEvent>) {
    e.evt.preventDefault();
    const stage = stageRef.current;
    if (!stage) return;
    const oldScale = stage.scaleX();
    const pointer = stage.getPointerPosition();
    if (!pointer) return;
    const mousePoint = {
      x: (pointer.x - stage.x()) / oldScale,
      y: (pointer.y - stage.y()) / oldScale,
    };
    const direction = e.evt.deltaY > 0 ? -1 : 1;
    const factor = 1.1;
    let newScale = direction > 0 ? oldScale * factor : oldScale / factor;
    newScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, newScale));
    stage.scale({ x: newScale, y: newScale });
    stage.position({
      x: pointer.x - mousePoint.x * newScale,
      y: pointer.y - mousePoint.y * newScale,
    });
    stage.batchDraw();
    maybeRequestResolution(newScale);
  }

  // Convert a stage-relative point to normalised drawing coords (0..1).
  function toNorm(): { x: number; y: number } | null {
    const stage = stageRef.current;
    if (!stage || !bgImage) return null;
    const p = stage.getRelativePointerPosition();
    if (!p) return null;
    const x = p.x / fit.w;
    const y = p.y / fit.h;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return { x, y };
  }

  function handleStageClick(e: Konva.KonvaEventObject<MouseEvent>) {
    // Only act on background clicks (pins handle their own click).
    if (e.target !== e.target.getStage() && e.target.name() !== "bg") return;
    if (!placeMode) return;
    const n = toNorm();
    if (n) onAddPin(n.x, n.y);
  }

  const pinR = 9;

  return (
    <div
      ref={containerRef}
      style={{
        width: "100%",
        background: "#0b0f14",
        border: "1px solid var(--border)",
        borderRadius: 10,
        overflow: "hidden",
        cursor: placeMode ? "crosshair" : "grab",
      }}
    >
      <Stage
        ref={stageRef}
        width={size.w}
        height={size.h}
        draggable={!placeMode}
        onWheel={handleWheel}
        onClick={handleStageClick}
        onTap={handleStageClick}
      >
        <Layer>
          {bgImage && (
            <KImage image={bgImage} width={fit.w} height={fit.h} name="bg" />
          )}
          {bgImage &&
            pins.map((p, i) => {
              const x = p.x_norm * fit.w;
              const y = p.y_norm * fit.h;
              const selected = p.id === selectedPinId;
              return (
                <Group
                  key={p.id}
                  x={x}
                  y={y}
                  draggable
                  onClick={(e) => {
                    e.cancelBubble = true;
                    onSelectPin(p.id);
                  }}
                  onTap={(e) => {
                    e.cancelBubble = true;
                    onSelectPin(p.id);
                  }}
                  onDragEnd={(e) => {
                    const nx = e.target.x() / fit.w;
                    const ny = e.target.y() / fit.h;
                    onMovePin(p.id, Math.max(0, Math.min(1, nx)), Math.max(0, Math.min(1, ny)));
                  }}
                >
                  <Circle
                    radius={pinR + 4}
                    fill={selected ? "rgba(34,197,94,0.25)" : "rgba(59,130,246,0.2)"}
                  />
                  <Circle
                    radius={pinR}
                    fill={selected ? "#22c55e" : "#3b82f6"}
                    stroke="#fff"
                    strokeWidth={2}
                  />
                  <Text
                    text={String(i + 1)}
                    fontSize={11}
                    fontStyle="bold"
                    fill="#fff"
                    width={pinR * 2}
                    height={pinR * 2}
                    offsetX={pinR}
                    offsetY={pinR}
                    align="center"
                    verticalAlign="middle"
                    listening={false}
                  />
                </Group>
              );
            })}
        </Layer>
      </Stage>
    </div>
  );
}
