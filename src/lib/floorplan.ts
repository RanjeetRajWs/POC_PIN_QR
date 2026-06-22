"use client";

// ---------------------------------------------------------------------------
// Client-side wall extraction from a drawing's CAD layers. Renders only the
// wall/structural Optional Content Groups of a PDF page and downsamples the
// line-work into a "wall map" grid. Used by floorRegions.ts to flood-fill each
// flat's / room's true footprint polygon for the pin overlays.
// ---------------------------------------------------------------------------

export interface WallMap {
  cols: number;
  rows: number;
  /** 1 = wall cell, 0 = empty, row-major (row 0 = top of image). */
  cells: Uint8Array;
  /** 0..1 darkness/intensity of each wall cell for subtle height variation. */
  weight: Float32Array;
  /** Fraction of cells flagged as wall — used to detect noisy/photo inputs. */
  coverage: number;
  aspect: number; // width / height of the source image
}

/**
 * Remove wall cells belonging to connected components smaller than `minSize`
 * (8-connectivity). Real walls form long connected runs; isolated specks are
 * leaked text, dimension ticks, north-arrows or scanner noise. Mutates
 * `cells`/`weight` and returns the new count.
 */
function removeSmallComponents(
  cells: Uint8Array,
  weight: Float32Array,
  cols: number,
  rows: number,
  minSize: number
): number {
  const seen = new Uint8Array(cells.length);
  const stack: number[] = [];
  let kept = 0;
  for (let start = 0; start < cells.length; start++) {
    if (!cells[start] || seen[start]) continue;
    // Flood-fill this component, collecting its cell indices.
    const comp: number[] = [];
    stack.length = 0;
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      comp.push(i);
      const r = (i / cols) | 0;
      const c = i % cols;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (!dr && !dc) continue;
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nc < 0 || nr >= rows || nc >= cols) continue;
          const j = nr * cols + nc;
          if (cells[j] && !seen[j]) {
            seen[j] = 1;
            stack.push(j);
          }
        }
      }
    }
    if (comp.length < minSize) {
      for (const i of comp) {
        cells[i] = 0;
        weight[i] = 0;
      }
    } else {
      kept += comp.length;
    }
  }
  return kept;
}

/**
 * Build a wall map by downsampling the canvas and flagging cells that contain
 * line-work.
 *  • lineArt mode (clean wall-layer render, black lines on white): a cell is a
 *    wall if its DARKEST pixel is dark — captures thin lines that an average
 *    would wash out.
 *  • average mode (whole-plan fallback): a cell is a wall if its AVERAGE
 *    luminance departs from the page background.
 */
export function extractWallMap(
  canvas: HTMLCanvasElement,
  cols = 130,
  opts: { lineArt?: boolean; denoise?: boolean } = {}
): WallMap {
  const aspect = canvas.width / canvas.height;
  const rows = Math.max(1, Math.round(cols / aspect));
  const ctx = canvas.getContext("2d")!;
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);

  const avg = new Float32Array(cols * rows);
  const min = new Float32Array(cols * rows).fill(1);
  const cellW = width / cols;
  const cellH = height / rows;
  const lineArt = !!opts.lineArt;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let sum = 0;
      let n = 0;
      let cellMin = 1;
      const x0 = Math.floor(c * cellW);
      const x1 = Math.min(width, Math.floor((c + 1) * cellW));
      const y0 = Math.floor(r * cellH);
      const y1 = Math.min(height, Math.floor((r + 1) * cellH));
      // Sample densely for line art (thin lines), coarsely otherwise.
      const step = lineArt ? 1 : Math.max(1, Math.floor((x1 - x0) / 4));
      for (let y = y0; y < y1; y += step) {
        for (let x = x0; x < x1; x += step) {
          const i = (y * width + x) * 4;
          const l = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255;
          sum += l;
          n++;
          if (l < cellMin) cellMin = l;
        }
      }
      avg[r * cols + c] = n ? sum / n : 1;
      min[r * cols + c] = cellMin;
    }
  }

  const cells = new Uint8Array(cols * rows);
  const weight = new Float32Array(cols * rows);
  let wallCount = 0;

  if (lineArt) {
    // Clean black-on-white wall render: a cell with any dark pixel is a wall.
    for (let i = 0; i < min.length; i++) {
      if (min[i] < 0.55) {
        cells[i] = 1;
        weight[i] = Math.min(1, (0.55 - min[i]) / 0.55 + 0.4);
        wallCount++;
      }
    }
  } else {
    let mean = 0;
    for (let i = 0; i < avg.length; i++) mean += avg[i];
    mean /= avg.length;
    const darkBackground = mean < 0.5;
    const threshold = 0.16;
    for (let i = 0; i < avg.length; i++) {
      const l = avg[i];
      const isWall = darkBackground ? l > mean + threshold : l < mean - threshold;
      if (isWall) {
        cells[i] = 1;
        weight[i] = Math.min(1, Math.abs(l - mean) / 0.5);
        wallCount++;
      }
    }
  }

  // Drop isolated specks so only connected structure is kept. Scaled to the grid
  // so a real wall run is never removed. Defaults on for clean line-art.
  const denoise = opts.denoise ?? lineArt;
  if (denoise && wallCount > 0) {
    const minSize = Math.max(4, Math.round(cols * 0.06));
    wallCount = removeSmallComponents(cells, weight, cols, rows, minSize);
  }

  return { cols, rows, cells, weight, coverage: wallCount / cells.length, aspect };
}

// ---------------------------------------------------------------------------
// Layer-aware rendering. The drawings are CAD exports with named vector layers
// (Optional Content Groups), e.g. "A-02_Main walls", "A-INT PARTY WALL".
// Rendering ONLY the wall/structural layers yields clean line-work to trace,
// instead of treating furniture/text/dimensions as walls.
// ---------------------------------------------------------------------------

/** Render a PDF page, optionally with only the layers passing `layerFilter`
 *  visible. Returns the canvas and whether any layer matched. */
export async function renderPdfPageFiltered(
  drawing: { file_url: string; page_no: number },
  targetWidth: number,
  layerFilter: ((name: string) => boolean) | null
): Promise<{ canvas: HTMLCanvasElement; usedLayers: boolean }> {
  const { loadPdfCached } = await import("./pdf");
  const doc = await loadPdfCached(drawing.file_url);
  const page = await doc.getPage(drawing.page_no);
  const baseVp = page.getViewport({ scale: 1 });
  const scale = targetWidth / baseVp.width;
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  let optionalContentConfigPromise: Promise<any> | undefined;
  let usedLayers = false;

  const restoreAll = async () => {
    try {
      const cfg = await doc.getOptionalContentConfig();
      const groups = cfg.getGroups?.();
      if (groups) for (const id of Object.keys(groups)) cfg.setVisibility(id, true);
    } catch {
      /* no OCG */
    }
  };

  if (layerFilter) {
    try {
      const config = await doc.getOptionalContentConfig();
      const groups = config.getGroups?.();
      if (groups && Object.keys(groups).length) {
        let anyMatch = false;
        for (const id of Object.keys(groups)) {
          const nm = String((groups as any)[id]?.name ?? "");
          const on = layerFilter(nm);
          config.setVisibility(id, on);
          if (on) anyMatch = true;
        }
        if (anyMatch) {
          optionalContentConfigPromise = Promise.resolve(config);
          usedLayers = true;
        }
      }
    } catch {
      /* no OCG support → fall through to a normal render */
    }
  }

  await page.render({ canvasContext: ctx, viewport, optionalContentConfigPromise }).promise;
  // Restore default visibility so later full-plan renders aren't filtered.
  if (usedLayers) await restoreAll();
  return { canvas, usedLayers };
}
