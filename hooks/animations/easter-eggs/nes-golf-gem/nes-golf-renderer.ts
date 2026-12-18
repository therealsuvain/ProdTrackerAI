import {
  ClipOp,
  PaintStyle,
  Skia,
  StrokeCap,
  type SkCanvas,
  type SkPaint,
  type SkPicture,
} from "@shopify/react-native-skia";

import {
  COURSE_H,
  COURSE_W,
  CUP_RADIUS_UNITS,
  NES_PALETTE,
  type BallState,
  type ClubSpec,
  type GolferStyle,
  type HoleDefinition,
  type Particle,
  type ShotBanner,
  type SwingMeterState,
  type SwingPhase,
  type TerrainType,
  type WindState,
} from "./nes-golf-types";
import {
  sampleGreenSlopeAt,
  sampleTerrainAt,
  worldDistYards,
} from "./nes-golf-courses";
import {
  estimateLandingPoint,
  formatDistanceLabel,
  formatRelativeScore,
} from "./nes-golf-physics";

export type NesGolfLayout = {
  width: number;
  height: number;
  leftX: number;
  leftW: number;
  hudRect: { x: number; y: number; w: number; h: number };
  sideRect: { x: number; y: number; w: number; h: number };
  meterRect: { x: number; y: number; w: number; h: number };
  mapRect: { x: number; y: number; w: number; h: number };
};

export type GreenZoomBounds = {
  minX: number;
  minY: number;
  spanX: number;
  spanY: number;
};

export type RenderFrameInput = {
  layout: NesGolfLayout;
  hole: HoleDefinition;
  mapPicture: SkPicture;
  greenPicture: SkPicture;
  greenBounds: GreenZoomBounds;
  zoomGreen: boolean;
  golferStyle: GolferStyle;
  ball: BallState;
  club: ClubSpec;
  wind: WindState;
  aimRad: number;
  phase: SwingPhase;
  meter: SwingMeterState;
  shotNumber: number;
  roundScoreToPar: number;
  swingAnimProgress: number; // 0..1 during swing/follow-through
  elapsedSec: number;
  particles: readonly Particle[];
  banner: ShotBanner | null;
};

export type GolfRendererResources = {
  fillPaint: SkPaint;
  strokePaint: SkPaint;
};

export function createGolfRendererResources(): GolfRendererResources {
  const fillPaint = Skia.Paint();
  fillPaint.setAntiAlias(false);
  fillPaint.setStyle(PaintStyle.Fill);

  const strokePaint = Skia.Paint();
  strokePaint.setAntiAlias(false);
  strokePaint.setStyle(PaintStyle.Stroke);
  strokePaint.setStrokeCap(StrokeCap.Butt);

  return { fillPaint, strokePaint };
}

/**
 * Computes the authentic NES Golf split-screen layout for any canvas size.
 * Left ~44%: HUD frame + side-view golfer + 3-click swing bar.
 * Right ~56%: Full vertical overhead hole map (or zoomed putting green).
 */
export function computeNesGolfLayout(
  width: number,
  height: number,
): NesGolfLayout {
  const pad = 4;
  const gap = 4;
  const leftW = Math.floor((width - pad * 2 - gap) * 0.44);
  const rightW = Math.max(80, width - pad * 2 - gap - leftW);

  const hudH = Math.floor(Math.min(132, Math.max(96, height * 0.29)));
  const meterH = Math.floor(Math.min(28, Math.max(20, height * 0.065)));
  const sideY = pad + hudH + 4;
  const sideH = Math.max(90, height - sideY - meterH - pad - 4);

  return {
    width,
    height,
    leftX: pad,
    leftW,
    hudRect: { x: pad, y: pad, w: leftW, h: hudH },
    sideRect: { x: pad, y: sideY, w: leftW, h: sideH },
    meterRect: {
      x: pad,
      y: sideY + sideH + 4,
      w: leftW,
      h: meterH,
    },
    mapRect: {
      x: pad + leftW + gap,
      y: pad,
      w: rightW,
      h: height - pad * 2,
    },
  };
}

export function computeGreenZoomBounds(
  hole: HoleDefinition,
  mapAspect: number,
): GreenZoomBounds {
  // Show a crisp ~50-unit tall putting area centered near the pin.
  const spanX = 52;
  const spanY = spanX / Math.max(0.35, mapAspect);
  const minX = Math.max(
    0,
    Math.min(COURSE_W - spanX, hole.pin.x - spanX * 0.5),
  );
  const minY = Math.max(
    0,
    Math.min(COURSE_H - spanY, hole.pin.y - spanY * 0.48),
  );
  return { minX, minY, spanX, spanY };
}

// ============================================================================
// Crisp 5x7 8-Bit NES Bitmap Pixel Font (Zero external .ttf dependencies!)
// ============================================================================

const PIXEL_FONT_5X7: Record<string, readonly number[]> = {
  "0": [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  "1": [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  "2": [0x0e, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1f],
  "3": [0x1f, 0x02, 0x04, 0x06, 0x01, 0x11, 0x0e],
  "4": [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  "5": [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  "6": [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  "7": [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  "8": [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  "9": [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  J: [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0c],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  Q: [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  X: [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  Y: [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  Z: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
  "-": [0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00],
  "+": [0x00, 0x04, 0x04, 0x1f, 0x04, 0x04, 0x00],
  "!": [0x04, 0x04, 0x04, 0x04, 0x04, 0x00, 0x04],
  ".": [0x00, 0x00, 0x00, 0x00, 0x00, 0x0c, 0x0c],
  ":": [0x00, 0x0c, 0x0c, 0x00, 0x0c, 0x0c, 0x00],
  "/": [0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10],
  "'": [0x04, 0x04, 0x08, 0x00, 0x00, 0x00, 0x00],
  " ": [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
};

function drawPixelText(
  c: SkCanvas,
  text: string,
  x: number,
  y: number,
  px: number,
  color: string,
  paint: SkPaint,
  align: "left" | "center" | "right" = "left",
): void {
  const upper = text.toUpperCase();
  const charStep = 6 * px;
  const totalW = Math.max(0, upper.length * charStep - px);
  let startX = x;
  if (align === "center") startX = x - totalW * 0.5;
  else if (align === "right") startX = x - totalW;

  paint.setColor(Skia.Color(color));
  const sx0 = Math.round(startX);
  const sy0 = Math.round(y);

  for (let i = 0; i < upper.length; i += 1) {
    const glyph = PIXEL_FONT_5X7[upper[i]];
    if (!glyph) continue;
    const gx = sx0 + i * charStep;
    for (let row = 0; row < 7; row += 1) {
      const bits = glyph[row];
      if (bits === 0) continue;
      for (let col = 0; col < 5; col += 1) {
        if ((bits & (1 << (4 - col))) !== 0) {
          c.drawRect(
            Skia.XYWHRect(gx + col * px, sy0 + row * px, px, px),
            paint,
          );
        }
      }
    }
  }
}

// ============================================================================
// Baked 8-Bit Overhead Hole Map & Zoomed Putting Green (Run-Length Merged)
// ============================================================================

function getTerrainCellColor(
  t: TerrainType,
  gx: number,
  gy: number,
  neighborDiff: boolean,
): string {
  switch (t) {
    case "ob":
      return NES_PALETTE.black;
    case "water":
      if (neighborDiff) return NES_PALETTE.waterFoam;
      return (gx + gy) % 7 === 0 ? NES_PALETTE.waterDeep : NES_PALETTE.water;
    case "bunker":
      if (neighborDiff) return NES_PALETTE.bunkerRim;
      return (gx * 3 + gy * 5) % 9 === 0
        ? NES_PALETTE.bunkerShadow
        : NES_PALETTE.bunker;
    case "green":
      if (neighborDiff) return NES_PALETTE.greenLight;
      return gy % 4 < 2 ? NES_PALETTE.green : NES_PALETTE.greenDark;
    case "tee":
      return NES_PALETTE.tee;
    case "fairway":
      // Subtle NES mowing stripes across fairway
      return Math.floor(gy / 4) % 2 === 0
        ? NES_PALETTE.fairway
        : NES_PALETTE.fairwayStripe;
    case "rough":
    default:
      if (neighborDiff) return NES_PALETTE.roughDark;
      return (gx + gy) % 2 === 0 ? NES_PALETTE.rough : NES_PALETTE.roughDark;
  }
}

function drawPixelPineTree(
  c: SkCanvas,
  cx: number,
  cy: number,
  u: number,
  paint: SkPaint,
): void {
  // Classic 3-tier NES conifer sprite snapped to pixel unit `u`
  const px = Math.round(cx);
  const py = Math.round(cy);

  // Dark base shadow
  paint.setColor(Skia.Color(NES_PALETTE.treeDark));
  c.drawRect(Skia.XYWHRect(px - 3 * u, py - 1 * u, 6 * u, 3 * u), paint);
  c.drawRect(Skia.XYWHRect(px - 2 * u, py - 4 * u, 4 * u, 3 * u), paint);
  c.drawRect(Skia.XYWHRect(px - 1 * u, py - 6 * u, 2 * u, 2 * u), paint);

  // Mid pine green tiers
  paint.setColor(Skia.Color(NES_PALETTE.treeMid));
  c.drawRect(Skia.XYWHRect(px - 2 * u, py - 1 * u, 4 * u, 2 * u), paint);
  c.drawRect(Skia.XYWHRect(px - 2 * u, py - 3 * u, 3 * u, 2 * u), paint);
  c.drawRect(Skia.XYWHRect(px - 1 * u, py - 5 * u, 2 * u, 2 * u), paint);

  // Bright top-left sunlit pixel highlights
  paint.setColor(Skia.Color(NES_PALETTE.treeLight));
  c.drawRect(Skia.XYWHRect(px - 1 * u, py - 5 * u, u, u), paint);
  c.drawRect(Skia.XYWHRect(px - 2 * u, py - 3 * u, u, u), paint);
  c.drawRect(Skia.XYWHRect(px - 2 * u, py - 1 * u, u, u), paint);

  // Trunk
  paint.setColor(Skia.Color(NES_PALETTE.treeTrunk));
  c.drawRect(Skia.XYWHRect(px - u * 0.5, py + 2 * u, u, 1.8 * u), paint);
}

/**
 * Bakes the entire 8-bit overhead hole map into a single reusable SkPicture.
 * Uses horizontal run-length merging on an 80x160 pixel grid -> < 8ms bake & 60fps replay!
 */
export function bakeHoleMapPicture(
  hole: HoleDefinition,
  mapW: number,
  mapH: number,
): SkPicture {
  const rec = Skia.PictureRecorder();
  const c = rec.beginRecording(Skia.XYWHRect(0, 0, mapW, mapH));
  const paint = Skia.Paint();
  paint.setAntiAlias(false);

  // Pure black OB base
  paint.setColor(Skia.Color(NES_PALETTE.black));
  c.drawRect(Skia.XYWHRect(0, 0, mapW, mapH), paint);

  const cols = 80;
  const rows = 160;
  const cellW = mapW / cols;
  const cellH = mapH / rows;
  const worldStepX = COURSE_W / cols;
  const worldStepY = COURSE_H / rows;

  // Sample terrain grid once
  const grid: TerrainType[] = new Array(cols * rows);
  for (let r = 0; r < rows; r += 1) {
    const wy = (r + 0.5) * worldStepY;
    for (let col = 0; col < cols; col += 1) {
      const wx = (col + 0.5) * worldStepX;
      grid[r * cols + col] = sampleTerrainAt(hole, wx, wy);
    }
  }

  // Merge adjacent identical-color cells into horizontal spans
  for (let r = 0; r < rows; r += 1) {
    const y0 = Math.floor(r * cellH);
    const y1 = Math.ceil((r + 1) * cellH);
    const h = Math.max(1, y1 - y0);

    let runColor = "";
    let runStart = 0;

    const flush = (endCol: number) => {
      if (!runColor || runColor === NES_PALETTE.black) return;
      const x0 = Math.floor(runStart * cellW);
      const x1 = Math.ceil(endCol * cellW);
      paint.setColor(Skia.Color(runColor));
      c.drawRect(Skia.XYWHRect(x0, y0, Math.max(1, x1 - x0), h), paint);
    };

    for (let col = 0; col < cols; col += 1) {
      const idx = r * cols + col;
      const t = grid[idx];
      let neighborDiff = false;
      if (t === "water" || t === "bunker" || t === "green") {
        const l = col > 0 ? grid[idx - 1] : "ob";
        const ri = col < cols - 1 ? grid[idx + 1] : "ob";
        const u = r > 0 ? grid[idx - cols] : "ob";
        const d = r < rows - 1 ? grid[idx + cols] : "ob";
        neighborDiff = l !== t || ri !== t || u !== t || d !== t;
      }
      const color = getTerrainCellColor(t, col, r, neighborDiff);
      if (color !== runColor) {
        flush(col);
        runColor = color;
        runStart = col;
      }
    }
    flush(cols);
  }

  // Tee markers on the overhead map
  const teeSx = (hole.tee.x / COURSE_W) * mapW;
  const teeSy = (hole.tee.y / COURSE_H) * mapH;
  paint.setColor(Skia.Color(NES_PALETTE.hudText));
  c.drawRect(Skia.XYWHRect(teeSx - 7, teeSy - 1, 2.5, 2.5), paint);
  c.drawRect(Skia.XYWHRect(teeSx + 5, teeSy - 1, 2.5, 2.5), paint);

  // Cup hole circle
  const pinSx = (hole.pin.x / COURSE_W) * mapW;
  const pinSy = (hole.pin.y / COURSE_H) * mapH;
  paint.setColor(Skia.Color(NES_PALETTE.cupDark));
  c.drawCircle(pinSx, pinSy, Math.max(2.2, cellW * 0.9), paint);

  // Y-sorted pixel pine trees (authentic dense NES forest borders & obstacles)
  const sortedTrees = [...hole.trees].sort((a, b) => a.y - b.y);
  const treeUnit = Math.max(1.4, (mapW / COURSE_W) * 1.45);
  for (let i = 0; i < sortedTrees.length; i += 1) {
    const tr = sortedTrees[i];
    const tx = (tr.x / COURSE_W) * mapW;
    const ty = (tr.y / COURSE_H) * mapH;
    drawPixelPineTree(c, tx, ty, treeUnit * (tr.r / 4.8), paint);
  }

  return rec.finishRecordingAsPicture();
}

/**
 * Bakes the zoomed-in Putting Green view (with 8-bit green break slope arrows).
 */
export function bakeGreenZoomPicture(
  hole: HoleDefinition,
  bounds: GreenZoomBounds,
  mapW: number,
  mapH: number,
): SkPicture {
  const rec = Skia.PictureRecorder();
  const c = rec.beginRecording(Skia.XYWHRect(0, 0, mapW, mapH));
  const paint = Skia.Paint();
  paint.setAntiAlias(false);

  paint.setColor(Skia.Color(NES_PALETTE.roughDark));
  c.drawRect(Skia.XYWHRect(0, 0, mapW, mapH), paint);

  const cols = 64;
  const rows = 112;
  const cellW = mapW / cols;
  const cellH = mapH / rows;

  const grid: TerrainType[] = new Array(cols * rows);
  for (let r = 0; r < rows; r += 1) {
    const wy = bounds.minY + ((r + 0.5) / rows) * bounds.spanY;
    for (let col = 0; col < cols; col += 1) {
      const wx = bounds.minX + ((col + 0.5) / cols) * bounds.spanX;
      grid[r * cols + col] = sampleTerrainAt(hole, wx, wy);
    }
  }

  for (let r = 0; r < rows; r += 1) {
    const y0 = Math.floor(r * cellH);
    const y1 = Math.ceil((r + 1) * cellH);
    const h = Math.max(1, y1 - y0);

    let runColor = "";
    let runStart = 0;
    const flush = (endCol: number) => {
      if (!runColor) return;
      const x0 = Math.floor(runStart * cellW);
      const x1 = Math.ceil(endCol * cellW);
      paint.setColor(Skia.Color(runColor));
      c.drawRect(Skia.XYWHRect(x0, y0, Math.max(1, x1 - x0), h), paint);
    };

    for (let col = 0; col < cols; col += 1) {
      const idx = r * cols + col;
      const t = grid[idx];
      let neighborDiff = false;
      if (t === "water" || t === "bunker" || t === "green") {
        const l = col > 0 ? grid[idx - 1] : t;
        const ri = col < cols - 1 ? grid[idx + 1] : t;
        const u = r > 0 ? grid[idx - cols] : t;
        const d = r < rows - 1 ? grid[idx + cols] : t;
        neighborDiff = l !== t || ri !== t || u !== t || d !== t;
      }
      const color = getTerrainCellColor(t, col, r, neighborDiff);
      if (color !== runColor) {
        flush(col);
        runColor = color;
        runStart = col;
      }
    }
    flush(cols);
  }

  // Draw crisp 8-bit green break / slope grid arrows inside the green!
  const stroke = Skia.Paint();
  stroke.setStyle(PaintStyle.Stroke);
  stroke.setStrokeWidth(1.5);
  stroke.setColor(Skia.Color("rgba(180, 255, 160, 0.55)"));

  for (let gy = 5; gy < bounds.spanY - 4; gy += 8.5) {
    for (let gx = 5; gx < bounds.spanX - 4; gx += 8.5) {
      const wx = bounds.minX + gx;
      const wy = bounds.minY + gy;
      if (sampleTerrainAt(hole, wx, wy) !== "green") continue;
      if (Math.hypot(wx - hole.pin.x, wy - hole.pin.y) < 3.6) continue;

      const slope = sampleGreenSlopeAt(hole, wx, wy);
      const mag = Math.hypot(slope.gx, slope.gy);
      if (mag < 0.12) continue;

      const sx = (gx / bounds.spanX) * mapW;
      const sy = (gy / bounds.spanY) * mapH;
      const len = Math.min(10, 4 + mag * 7.5);
      const dx = (slope.gx / mag) * len;
      const dy = (slope.gy / mag) * len;

      c.drawLine(sx - dx * 0.4, sy - dy * 0.4, sx + dx * 0.6, sy + dy * 0.6, stroke);
      // Small pixel arrowhead
      const tipX = sx + dx * 0.6;
      const tipY = sy + dy * 0.6;
      const ax = -dx * 0.35 - dy * 0.3;
      const ay = -dy * 0.35 + dx * 0.3;
      const bx = -dx * 0.35 + dy * 0.3;
      const by = -dy * 0.35 - dx * 0.3;
      c.drawLine(tipX, tipY, tipX + ax, tipY + ay, stroke);
      c.drawLine(tipX, tipY, tipX + bx, tipY + by, stroke);
    }
  }

  // Cup hole with crisp white rim on zoomed green
  const cupX = ((hole.pin.x - bounds.minX) / bounds.spanX) * mapW;
  const cupY = ((hole.pin.y - bounds.minY) / bounds.spanY) * mapH;
  const cupR = Math.max(4.5, (CUP_RADIUS_UNITS / bounds.spanX) * mapW);
  paint.setColor(Skia.Color(NES_PALETTE.hudText));
  c.drawCircle(cupX, cupY, cupR + 1.2, paint);
  paint.setColor(Skia.Color(NES_PALETTE.cupDark));
  c.drawCircle(cupX, cupY, cupR, paint);

  return rec.finishRecordingAsPicture();
}

// ============================================================================
// Pixel-Art Golfer Sprites (Classic Stout NES Golfer & Blue-Hair Lady Golfer)
// ============================================================================

// 14x20 pixel grids (palette keys below)
const CLASSIC_GOLFER_GRID: readonly string[] = [
  "....CCCC......",
  "...CCCCCCBB...",
  "...SSSSSS.....",
  "..SSKSSSSS....",
  "...SSSSSS.....",
  "....SSSS......",
  "..WWWWWWWW....",
  ".WWWWWWWWWW...",
  ".WWWWWWWWWW...",
  ".WW.WWWWWW.S..",
  "....WWWWWW.S..",
  "...PPPPPPP....",
  "...PPPPPPPP...",
  "...PPPP.PPP...",
  "...PPP...PP...",
  "...PPP...PP...",
  "...PPP...PP...",
  "...WW....WW...",
  "..WWWW..WWWW..",
  "..............",
];

const LADY_GOLFER_GRID: readonly string[] = [
  "....HHHH......",
  "...HHHHCCC....",
  "..HHHSSSSS....",
  "..HHHSKSSS....",
  "..HHHSSSS.....",
  "...HHSSS......",
  "...WWWWWW.....",
  "..WWWWWWWW....",
  "..WW.WWWW.S...",
  ".....WWWW.S...",
  "....BBBBBB....",
  "...WWWWWWWW...",
  "...WWWWWWWW...",
  "....SS..SS....",
  "....SS..SS....",
  "....SS..SS....",
  "....SS..SS....",
  "...WW...WW....",
  "..WWWW..WWW...",
  "..............",
];

function drawPixelGolfer(
  c: SkCanvas,
  baseX: number,
  feetY: number,
  px: number,
  style: GolferStyle,
  swingAngleDeg: number,
  clubCategory: ClubSpec["category"],
  paint: SkPaint,
  stroke: SkPaint,
): void {
  const grid = style === "classic" ? CLASSIC_GOLFER_GRID : LADY_GOLFER_GRID;
  const palette: Record<string, string> =
    style === "classic"
      ? {
          C: NES_PALETTE.classicCap,
          B: NES_PALETTE.classicCapBrim,
          S: NES_PALETTE.skin,
          K: NES_PALETTE.black,
          W: NES_PALETTE.classicShirt,
          P: NES_PALETTE.classicPants,
        }
      : {
          H: NES_PALETTE.ladyHair,
          C: NES_PALETTE.hudText,
          S: NES_PALETTE.skin,
          K: NES_PALETTE.black,
          W: NES_PALETTE.ladyDress,
          B: NES_PALETTE.ladyTrim,
        };

  const rows = grid.length;
  const cols = grid[0].length;
  const startX = Math.round(baseX - cols * 0.5 * px);
  const startY = Math.round(feetY - rows * px);

  // Subtle ground shadow under shoes
  paint.setColor(Skia.Color("rgba(0,0,0,0.35)"));
  c.drawRect(
    Skia.XYWHRect(startX + px, feetY - px * 1.2, (cols - 3) * px, px * 1.6),
    paint,
  );

  for (let r = 0; r < rows; r += 1) {
    const line = grid[r];
    for (let col = 0; col < cols; col += 1) {
      const ch = line[col];
      const hex = palette[ch];
      if (!hex) continue;
      paint.setColor(Skia.Color(hex));
      c.drawRect(Skia.XYWHRect(startX + col * px, startY + r * px, px, px), paint);
    }
  }

  // Animated arms + golf club pivoting smoothly from the golfer's shoulders!
  // swingAngleDeg: 0 = address (pointing down-right toward ball),
  //               -145 = full backswing over left shoulder,
  //               +125 = full high follow-through!
  const shoulderX = startX + 8.5 * px;
  const shoulderY = startY + 9.2 * px;
  const baseAddressRad = (42 * Math.PI) / 180; // down-right toward ball at feet
  const rad = baseAddressRad + (swingAngleDeg * Math.PI) / 180;

  const handDist = 4.6 * px;
  const handX = shoulderX + Math.sin(rad) * handDist;
  const handY = shoulderY + Math.cos(rad) * handDist;

  const clubLen = (clubCategory === "putter" ? 9.5 : 12.2) * px;
  const headX = handX + Math.sin(rad) * clubLen;
  const headY = handY + Math.cos(rad) * clubLen;

  // Forearm segment
  stroke.setColor(Skia.Color(NES_PALETTE.skin));
  stroke.setStrokeWidth(Math.max(2, px * 1.15));
  c.drawLine(shoulderX, shoulderY, handX, handY, stroke);

  // Club shaft
  stroke.setColor(Skia.Color(NES_PALETTE.clubShaft));
  stroke.setStrokeWidth(Math.max(1.5, px * 0.72));
  c.drawLine(handX, handY, headX, headY, stroke);

  // Clubhead
  paint.setColor(
    Skia.Color(
      clubCategory === "wood"
        ? NES_PALETTE.clubHead
        : clubCategory === "putter"
          ? "#383838"
          : "#D8D8D8",
    ),
  );
  const headR = (clubCategory === "wood" ? 1.7 : 1.3) * px;
  c.drawRect(
    Skia.XYWHRect(headX - headR, headY - headR * 0.7, headR * 2.2, headR * 1.4),
    paint,
  );
}

// ============================================================================
// Left Pane: NES HUD Frame, Side-View Golfer Window, and 3-Click Swing Meter
// ============================================================================

function drawHudPanel(
  c: SkCanvas,
  input: RenderFrameInput,
  res: GolfRendererResources,
): void {
  const { hudRect } = input.layout;
  const { fillPaint: fp, strokePaint: sp } = res;

  // Black panel + classic cyan NES Golf bracket border
  fp.setColor(Skia.Color(NES_PALETTE.black));
  c.drawRect(Skia.XYWHRect(hudRect.x, hudRect.y, hudRect.w, hudRect.h), fp);

  sp.setColor(Skia.Color(NES_PALETTE.hudBorder));
  sp.setStrokeWidth(2);
  c.drawRect(
    Skia.XYWHRect(hudRect.x + 1, hudRect.y + 1, hudRect.w - 2, hudRect.h - 2),
    sp,
  );

  // Scale pixel font cleanly to left-pane width
  const px = Math.max(1.2, Math.min(2.0, hudRect.w / 82));
  const lx = hudRect.x + 6;
  const rx = hudRect.x + hudRect.w - 6;
  const rowStep = (hudRect.h - 14) / 5;

  // Row 1: HOLE & PAR
  const y0 = hudRect.y + 7;
  drawPixelText(c, `H${input.hole.number}`, lx, y0, px, NES_PALETTE.hudAccent, fp, "left");
  drawPixelText(c, `PAR ${input.hole.par}`, rx, y0, px, NES_PALETTE.hudText, fp, "right");

  // Cyan horizontal divider
  fp.setColor(Skia.Color(NES_PALETTE.hudBorder));
  c.drawRect(Skia.XYWHRect(hudRect.x + 4, y0 + rowStep - 3, hudRect.w - 8, 1.5), fp);

  // Row 2: SHOT & SCORE
  const y1 = y0 + rowStep + 1;
  drawPixelText(c, `SH ${input.shotNumber}`, lx, y1, px, NES_PALETTE.hudText, fp, "left");
  const scoreStr = formatRelativeScore(input.roundScoreToPar);
  const scoreColor =
    input.roundScoreToPar < 0
      ? "#58F898"
      : input.roundScoreToPar > 0
        ? "#FC9838"
        : NES_PALETTE.hudText;
  drawPixelText(c, scoreStr, rx, y1, px, scoreColor, fp, "right");

  // Row 3: DIST TO PIN
  const y2 = y1 + rowStep;
  const distYards = worldDistYards(
    input.ball.x,
    input.ball.y,
    input.hole.pin.x,
    input.hole.pin.y,
  );
  const distStr = formatDistanceLabel(distYards, input.ball.lie);
  drawPixelText(c, "PIN", lx, y2, px, NES_PALETTE.hudBorder, fp, "left");
  drawPixelText(c, distStr, rx, y2, px, NES_PALETTE.hudAccent, fp, "right");

  // Row 4: CLUB & LIE
  const y3 = y2 + rowStep;
  const lieShort =
    input.ball.lie === "fairway"
      ? "FWY"
      : input.ball.lie === "rough"
        ? "RGH"
        : input.ball.lie === "bunker"
          ? "SND"
          : input.ball.lie === "green"
            ? "GRN"
            : "TEE";
  drawPixelText(c, input.club.label, lx, y3, px, NES_PALETTE.hudText, fp, "left");
  drawPixelText(c, lieShort, rx, y3, px, "#80D010", fp, "right");

  // Row 5: WIND + rotating pixel compass arrow
  const y4 = y3 + rowStep;
  drawPixelText(c, `W ${input.wind.speed}M`, lx, y4, px, NES_PALETTE.hudText, fp, "left");

  const arrowCx = rx - 10;
  const arrowCy = y4 + 3.5 * px;
  const aLen = Math.min(8, 3.5 + input.wind.speed * 0.35);
  const wx = Math.sin(input.wind.dirRad) * aLen;
  const wy = -Math.cos(input.wind.dirRad) * aLen;

  sp.setColor(Skia.Color(input.wind.speed >= 9 ? NES_PALETTE.meterDanger : NES_PALETTE.hudAccent));
  sp.setStrokeWidth(2);
  c.drawLine(arrowCx - wx * 0.6, arrowCy - wy * 0.6, arrowCx + wx, arrowCy + wy, sp);
  // Arrowhead
  const tipX = arrowCx + wx;
  const tipY = arrowCy + wy;
  const uLen = Math.max(0.01, Math.hypot(wx, wy));
  const ux = wx / uLen;
  const uy = wy / uLen;
  c.drawLine(tipX, tipY, tipX - ux * 3.5 - uy * 2.5, tipY - uy * 3.5 + ux * 2.5, sp);
  c.drawLine(tipX, tipY, tipX - ux * 3.5 + uy * 2.5, tipY - uy * 3.5 - ux * 2.5, sp);
}

function drawSideViewWindow(
  c: SkCanvas,
  input: RenderFrameInput,
  res: GolfRendererResources,
): void {
  const { sideRect } = input.layout;
  const { fillPaint: fp, strokePaint: sp } = res;

  c.save();
  c.clipRect(Skia.XYWHRect(sideRect.x, sideRect.y, sideRect.w, sideRect.h), ClipOp.Intersect, false);

  // 1) Classic bright NES cyan sky
  fp.setColor(Skia.Color(NES_PALETTE.sky));
  c.drawRect(Skia.XYWHRect(sideRect.x, sideRect.y, sideRect.w, sideRect.h), fp);

  const horizonY = Math.round(sideRect.y + sideRect.h * 0.68);
  const groundH = sideRect.y + sideRect.h - horizonY;

  // 2) Distant dark-green rolling hill/treeline silhouette (matching screenshot 1!)
  fp.setColor(Skia.Color(NES_PALETTE.greenDark));
  c.drawRect(
    Skia.XYWHRect(sideRect.x, horizonY - 12, sideRect.w * 0.34, 14),
    fp,
  );
  c.drawRect(
    Skia.XYWHRect(sideRect.x + sideRect.w * 0.1, horizonY - 18, sideRect.w * 0.22, 10),
    fp,
  );
  c.drawRect(
    Skia.XYWHRect(sideRect.x + sideRect.w * 0.52, horizonY - 8, sideRect.w * 0.32, 10),
    fp,
  );

  // 3) Ground strip reflecting current ball lie (tee / fairway / rough / bunker / green)
  const lie = input.ball.lie;
  const groundColor =
    lie === "bunker"
      ? NES_PALETTE.bunker
      : lie === "green"
        ? NES_PALETTE.green
        : lie === "rough"
          ? NES_PALETTE.rough
          : NES_PALETTE.fairway;

  fp.setColor(Skia.Color(groundColor));
  c.drawRect(Skia.XYWHRect(sideRect.x, horizonY, sideRect.w, groundH), fp);

  // Foreground strip accent / bunker lip
  if (lie === "bunker") {
    fp.setColor(Skia.Color(NES_PALETTE.bunkerRim));
    c.drawRect(Skia.XYWHRect(sideRect.x, horizonY, sideRect.w, 4), fp);
  } else if (lie === "rough") {
    fp.setColor(Skia.Color(NES_PALETTE.roughDark));
    for (let gx = sideRect.x + 6; gx < sideRect.x + sideRect.w - 6; gx += 12) {
      c.drawRect(Skia.XYWHRect(gx, horizonY + 8, 3, 5), fp);
      c.drawRect(Skia.XYWHRect(gx + 5, horizonY + 18, 3, 5), fp);
    }
  } else if (lie === "tee") {
    // Classic twin blue/white NES tee markers (just like screenshot 2!)
    fp.setColor(Skia.Color(NES_PALETTE.classicPants));
    c.drawCircle(sideRect.x + sideRect.w * 0.14, sideRect.y + sideRect.h - 14, 3, fp);
    c.drawCircle(sideRect.x + sideRect.w * 0.86, sideRect.y + sideRect.h - 14, 3, fp);
  }

  // 4) Distant pin flag on the horizon (scales larger as player approaches green!)
  const distYards = worldDistYards(
    input.ball.x,
    input.ball.y,
    input.hole.pin.x,
    input.hole.pin.y,
  );
  const flagScale = Math.max(0.45, Math.min(1.5, 1.5 - distYards / 260));
  const flagX = sideRect.x + sideRect.w * 0.72;
  const flagBaseY = horizonY + 6;
  const poleH = Math.round(22 * flagScale);
  fp.setColor(Skia.Color(NES_PALETTE.flagPole));
  c.drawRect(Skia.XYWHRect(flagX, flagBaseY - poleH, 2, poleH), fp);
  fp.setColor(Skia.Color(NES_PALETTE.flagRed));
  const wave = Math.sin(input.elapsedSec * 7) * 1.5;
  c.drawRect(Skia.XYWHRect(flagX + 2, flagBaseY - poleH, 8 * flagScale, 5 * flagScale), fp);
  c.drawRect(
    Skia.XYWHRect(flagX + 2 + 4 * flagScale, flagBaseY - poleH + wave * 0.4, 5 * flagScale, 3.5 * flagScale),
    fp,
  );

  // 5) Compute golfer swing angle dynamically from phase + 3-click meter
  let swingAngleDeg = 0;
  if (input.phase === "charging") {
    swingAngleDeg = -Math.max(0, input.meter.cursor) * 140;
  } else if (input.phase === "snapping") {
    const pwr = input.meter.lockedPower ?? 0.6;
    const progressToHit = 1 - Math.max(0, input.meter.cursor) / Math.max(0.15, pwr);
    swingAngleDeg = -pwr * 140 * (1 - progressToHit * 0.25);
  } else if (
    input.phase === "swinging" ||
    input.phase === "ballFlight" ||
    input.phase === "ballRolling"
  ) {
    const t = Math.min(1, input.swingAnimProgress);
    if (t < 0.28) {
      const pwr = input.meter.lockedPower ?? 0.7;
      swingAngleDeg = -pwr * 110 * (1 - t / 0.28);
    } else {
      const follow = Math.min(1, (t - 0.28) / 0.45);
      swingAngleDeg = follow * (input.club.category === "putter" ? 48 : 132);
    }
  }

  const golferPx = Math.max(2.2, Math.min(3.8, sideRect.w / 34));
  const golferX = sideRect.x + sideRect.w * 0.36;
  const feetY = sideRect.y + sideRect.h - 6;

  drawPixelGolfer(
    c,
    golferX,
    feetY,
    golferPx,
    input.golferStyle,
    swingAngleDeg,
    input.club.category,
    fp,
    sp,
  );

  // 6) Golf ball sitting at address OR rocketing upward into the blue sky on impact!
  const ballBaseX = golferX + golferPx * 8.6;
  const ballBaseY = feetY - golferPx * 1.4;
  if (
    input.phase === "aiming" ||
    input.phase === "charging" ||
    input.phase === "snapping"
  ) {
    fp.setColor(Skia.Color(NES_PALETTE.ballWhite));
    c.drawRect(Skia.XYWHRect(ballBaseX - 2, ballBaseY - 2, 4, 4), fp);
  } else if (input.ball.sideLaunchTimer > 0) {
    const elapsed =
      (input.club.category === "putter" ? 0.35 : 0.65) -
      input.ball.sideLaunchTimer;
    const bx = ballBaseX + input.ball.sideLaunchVx * elapsed;
    const by =
      ballBaseY +
      input.ball.sideLaunchVy * elapsed +
      0.5 * 220 * elapsed * elapsed;
    const sz = Math.max(2, 4.2 - elapsed * 3.5);
    fp.setColor(Skia.Color(NES_PALETTE.ballWhite));
    c.drawRect(Skia.XYWHRect(bx - sz * 0.5, by - sz * 0.5, sz, sz), fp);
  }

  c.restore();

  // Crisp cyan border around side-view window
  sp.setColor(Skia.Color(NES_PALETTE.hudBorder));
  sp.setStrokeWidth(2);
  c.drawRect(
    Skia.XYWHRect(sideRect.x + 1, sideRect.y + 1, sideRect.w - 2, sideRect.h - 2),
    sp,
  );
}

function drawSwingMeter(
  c: SkCanvas,
  input: RenderFrameInput,
  res: GolfRendererResources,
): void {
  const { meterRect } = input.layout;
  const { fillPaint: fp, strokePaint: sp } = res;

  // Black meter bar background
  fp.setColor(Skia.Color(NES_PALETTE.meterBg));
  c.drawRect(
    Skia.XYWHRect(meterRect.x, meterRect.y, meterRect.w, meterRect.h),
    fp,
  );

  const innerX = meterRect.x + 4;
  const innerW = meterRect.w - 8;
  const barY = meterRect.y + 4;
  const barH = meterRect.h - 8;

  // Map meterPos in [-0.18..1.0] -> screen X (1.0 at left edge, 0.0 sweet spot near right, -0.18 far right)
  const posToX = (pos: number): number => {
    const norm = (1.0 - pos) / 1.18; // 0 at max power (left), 1 at -0.18 (right)
    return innerX + Math.max(0, Math.min(1, norm)) * innerW;
  };

  // Segmented classic NES vertical blue ticks
  const ticks = 28;
  const tickStep = innerW / ticks;
  const sweetX = posToX(0);
  const sweetHalfPx = (input.club.sweetSpot / 1.18) * innerW;

  for (let i = 0; i < ticks; i += 1) {
    const tx = innerX + i * tickStep;
    const isDanger = tx > sweetX + sweetHalfPx;
    const isSweet = Math.abs(tx - sweetX) <= sweetHalfPx;
    fp.setColor(
      Skia.Color(
        isSweet
          ? NES_PALETTE.meterSweet
          : isDanger
            ? NES_PALETTE.meterDanger
            : NES_PALETTE.meterTick,
      ),
    );
    c.drawRect(
      Skia.XYWHRect(Math.round(tx), barY + 2, Math.max(1.5, tickStep - 1.5), barH - 4),
      fp,
    );
  }

  // Highlighted filled power bar while charging or locked
  const powerVal =
    input.phase === "charging"
      ? Math.max(0, input.meter.cursor)
      : input.meter.lockedPower;
  if (powerVal !== null && powerVal > 0.01) {
    const pX = posToX(powerVal);
    fp.setColor(Skia.Color("rgba(248, 216, 48, 0.55)"));
    c.drawRect(Skia.XYWHRect(pX, barY + 2, Math.max(1, sweetX - pX), barH - 4), fp);
    // Crisp locked power notch
    fp.setColor(Skia.Color(NES_PALETTE.meterPower));
    c.drawRect(Skia.XYWHRect(pX - 1.5, barY, 3, barH), fp);
  }

  // Crisp center sweet-spot white marker
  fp.setColor(Skia.Color(NES_PALETTE.meterSweet));
  c.drawRect(Skia.XYWHRect(sweetX - 1, barY - 1, 2, barH + 2), fp);

  // Active sweeping cursor
  const curX = posToX(input.meter.cursor);
  fp.setColor(Skia.Color(NES_PALETTE.hudText));
  c.drawRect(Skia.XYWHRect(curX - 2, barY - 2, 4, barH + 4), fp);
  fp.setColor(Skia.Color(NES_PALETTE.meterDanger));
  c.drawRect(Skia.XYWHRect(curX - 1, barY, 2, barH), fp);

  // Border
  sp.setColor(Skia.Color(NES_PALETTE.hudBorder));
  sp.setStrokeWidth(1.5);
  c.drawRect(
    Skia.XYWHRect(meterRect.x + 0.75, meterRect.y + 0.75, meterRect.w - 1.5, meterRect.h - 1.5),
    sp,
  );
}

// ============================================================================
// Right Pane: Overhead Hole Map / Zoomed Green + Dynamic Sprites
// ============================================================================

function drawRightMapPane(
  c: SkCanvas,
  input: RenderFrameInput,
  res: GolfRendererResources,
): void {
  const { mapRect } = input.layout;
  const { fillPaint: fp, strokePaint: sp } = res;

  c.save();
  c.clipRect(Skia.XYWHRect(mapRect.x, mapRect.y, mapRect.w, mapRect.h), ClipOp.Intersect, false);
  c.translate(mapRect.x, mapRect.y);

  // 1) Draw cached static terrain SkPicture in ONE ultra-fast GPU call!
  c.drawPicture(input.zoomGreen ? input.greenPicture : input.mapPicture);

  const worldToMap = (wx: number, wy: number): { sx: number; sy: number } => {
    if (input.zoomGreen) {
      return {
        sx: ((wx - input.greenBounds.minX) / input.greenBounds.spanX) * mapRect.w,
        sy: ((wy - input.greenBounds.minY) / input.greenBounds.spanY) * mapRect.h,
      };
    }
    return {
      sx: (wx / COURSE_W) * mapRect.w,
      sy: (wy / COURSE_H) * mapRect.h,
    };
  };

  // 2) Animated 8-bit white water wave sparkles (deterministic & lightweight)
  if (!input.zoomGreen && input.hole.water.length > 0) {
    const tick = Math.floor(input.elapsedSec * 4);
    fp.setColor(Skia.Color(NES_PALETTE.waterFoam));
    for (let i = 0; i < 18; i += 1) {
      const h1 = ((i * 73 + tick * 19 + input.hole.number * 31) % 148) + 6;
      const h2 = ((i * 137 + tick * 23 + input.hole.number * 47) % 300) + 10;
      if (sampleTerrainAt(input.hole, h1, h2) !== "water") continue;
      const pt = worldToMap(h1, h2);
      c.drawRect(Skia.XYWHRect(Math.round(pt.sx), Math.round(pt.sy), 2.5, 1.5), fp);
    }
  }

  // 3) Waving red pin flagstick
  const pinPt = worldToMap(input.hole.pin.x, input.hole.pin.y);
  const hideFlag =
    input.zoomGreen &&
    input.ball.lie === "green" &&
    Math.hypot(input.ball.x - input.hole.pin.x, input.ball.y - input.hole.pin.y) < 10;

  if (!hideFlag) {
    const poleH = input.zoomGreen ? 22 : 14;
    const flap = Math.sin(input.elapsedSec * 6.5) * 1.6;
    fp.setColor(Skia.Color(NES_PALETTE.flagPole));
    c.drawRect(Skia.XYWHRect(pinPt.sx - 0.8, pinPt.sy - poleH, 1.6, poleH), fp);
    fp.setColor(Skia.Color(NES_PALETTE.flagRed));
    c.drawRect(Skia.XYWHRect(pinPt.sx + 0.8, pinPt.sy - poleH, 7.5, 4.5), fp);
    c.drawRect(
      Skia.XYWHRect(pinPt.sx + 5, pinPt.sy - poleH + 1 + flap * 0.4, 4.5, 3),
      fp,
    );
  }

  // 4) Dotted aiming guide + estimated club landing crosshair while aiming/charging
  if (
    input.phase === "aiming" ||
    input.phase === "charging" ||
    input.phase === "snapping"
  ) {
    const previewPower =
      input.phase === "charging"
        ? Math.max(0.15, input.meter.cursor)
        : input.meter.lockedPower ?? 1.0;

    const target = estimateLandingPoint(
      input.ball.x,
      input.ball.y,
      input.aimRad,
      input.club,
      input.ball.lie,
      previewPower,
    );
    const p0 = worldToMap(input.ball.x, input.ball.y);
    const p1 = worldToMap(target.x, target.y);

    const dx = p1.sx - p0.sx;
    const dy = p1.sy - p0.sy;
    const segLen = Math.hypot(dx, dy);
    const dots = Math.min(28, Math.max(4, Math.floor(segLen / 7)));
    fp.setColor(Skia.Color("rgba(252, 252, 252, 0.85)"));
    for (let i = 1; i < dots; i += 1) {
      const f = i / dots;
      c.drawRect(
        Skia.XYWHRect(p0.sx + dx * f - 1, p0.sy + dy * f - 1, 2, 2),
        fp,
      );
    }

    // Crisp target crosshair (+) at estimated landing spot
    fp.setColor(Skia.Color(NES_PALETTE.meterPower));
    c.drawRect(Skia.XYWHRect(p1.sx - 4, p1.sy - 1, 8, 2), fp);
    c.drawRect(Skia.XYWHRect(p1.sx - 1, p1.sy - 4, 2, 8), fp);
  }

  // 5) Crisp dotted flight trail behind moving ball
  const trail = input.ball.trail;
  if (trail.length > 1) {
    for (let i = 0; i < trail.length; i += 1) {
      const tp = worldToMap(trail[i].x, trail[i].y);
      const liftY = trail[i].z * (input.zoomGreen ? 0.6 : 0.45);
      const alpha = ((i + 1) / trail.length) * 0.72;
      fp.setColor(Skia.Color(`rgba(252, 252, 252, ${alpha.toFixed(2)})`));
      c.drawRect(Skia.XYWHRect(tp.sx - 1, tp.sy - liftY - 1, 2, 2), fp);
    }
  }

  // 6) Golf ball + ground shadow (altitude scales both shadow offset & ball size!)
  if (input.phase !== "holedOut") {
    const bp = worldToMap(input.ball.x, input.ball.y);
    const altScale = 1 + Math.min(1.1, input.ball.z / 30);
    const baseR = input.zoomGreen ? 3.8 : 2.5;
    const visualLift = input.ball.z * (input.zoomGreen ? 0.75 : 0.55);

    // Shadow on the ground
    fp.setColor(Skia.Color(NES_PALETTE.ballShadow));
    c.drawCircle(bp.sx + 1.2, bp.sy + 1.2, baseR * 0.9, fp);

    // Ball body
    const ballR = baseR * altScale;
    fp.setColor(Skia.Color(NES_PALETTE.black));
    c.drawCircle(bp.sx, bp.sy - visualLift, ballR + 0.9, fp);
    fp.setColor(Skia.Color(NES_PALETTE.ballWhite));
    c.drawCircle(bp.sx, bp.sy - visualLift, ballR, fp);
  }

  // 7) Pixel particles (water splash, sand puff, tree leaves)
  for (let i = 0; i < input.particles.length; i += 1) {
    const pt = input.particles[i];
    const pMap = worldToMap(pt.x, pt.y);
    const alpha = Math.max(0, 1 - pt.age / pt.maxAge);
    fp.setColor(Skia.Color(pt.color));
    fp.setAlphaf(alpha);
    c.drawRect(
      Skia.XYWHRect(pMap.sx - pt.size * 0.5, pMap.sy - pt.size * 0.5, pt.size, pt.size),
      fp,
    );
  }
  fp.setAlphaf(1);

  // 8) Zoom-mode pill indicator in top-right of map
  if (input.zoomGreen) {
    fp.setColor(Skia.Color("rgba(0,0,0,0.78)"));
    c.drawRect(Skia.XYWHRect(mapRect.w - 58, 4, 54, 15), fp);
    sp.setColor(Skia.Color(NES_PALETTE.hudBorder));
    sp.setStrokeWidth(1.5);
    c.drawRect(Skia.XYWHRect(mapRect.w - 58, 4, 54, 15), sp);
    drawPixelText(c, "GREEN", mapRect.w - 31, 7, 1.4, NES_PALETTE.hudAccent, fp, "center");
  }

  // 9) Retro NES score / hazard banner centered over the map
  if (input.banner && input.banner.timer > 0) {
    const b = input.banner;
    const bh = b.subtitle ? 44 : 30;
    const bw = Math.min(mapRect.w - 14, Math.max(120, b.title.length * 12 + 24));
    const bx = (mapRect.w - bw) * 0.5;
    const by = mapRect.h * 0.42 - bh * 0.5;

    fp.setColor(Skia.Color("rgba(0, 0, 0, 0.90)"));
    c.drawRect(Skia.XYWHRect(bx, by, bw, bh), fp);
    sp.setColor(Skia.Color(b.color));
    sp.setStrokeWidth(2);
    c.drawRect(Skia.XYWHRect(bx + 1, by + 1, bw - 2, bh - 2), sp);

    const titlePx = Math.max(1.5, Math.min(2.2, (bw - 16) / (b.title.length * 6)));
    drawPixelText(
      c,
      b.title,
      bx + bw * 0.5,
      by + (b.subtitle ? 9 : (bh - 7 * titlePx) * 0.5),
      titlePx,
      b.color,
      fp,
      "center",
    );
    if (b.subtitle) {
      drawPixelText(
        c,
        b.subtitle,
        bx + bw * 0.5,
        by + 27,
        1.4,
        NES_PALETTE.hudText,
        fp,
        "center",
      );
    }
  }

  c.restore();

  // Crisp cyan frame around right map pane
  sp.setColor(Skia.Color(NES_PALETTE.hudBorder));
  sp.setStrokeWidth(2);
  c.drawRect(
    Skia.XYWHRect(mapRect.x + 1, mapRect.y + 1, mapRect.w - 2, mapRect.h - 2),
    sp,
  );
}

/**
 * Records a full 60fps NES Golf frame into an SkPicture.
 */
export function renderNesGolfFrame(
  recorder: ReturnType<typeof Skia.PictureRecorder>,
  input: RenderFrameInput,
  res: GolfRendererResources,
): SkPicture {
  const { width, height } = input.layout;
  const c = recorder.beginRecording(Skia.XYWHRect(0, 0, width, height));

  res.fillPaint.setColor(Skia.Color(NES_PALETTE.black));
  c.drawRect(Skia.XYWHRect(0, 0, width, height), res.fillPaint);

  drawHudPanel(c, input, res);
  drawSideViewWindow(c, input, res);
  drawSwingMeter(c, input, res);
  drawRightMapPane(c, input, res);

  return recorder.finishRecordingAsPicture();
}
