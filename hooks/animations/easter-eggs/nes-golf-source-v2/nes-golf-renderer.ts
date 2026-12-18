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
  DIFFICULTY_PRESETS,
  NES_PALETTE,
  UNITS_PER_YARD,
  type BallState,
  type ClubSpec,
  type DifficultyLevel,
  type GolferReactionState,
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
  aimAngleToTarget,
  computeIdealPinPower,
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
  difficulty: DifficultyLevel;
  golferReaction: GolferReactionState;
  ball: BallState;
  club: ClubSpec;
  wind: WindState;
  aimRad: number;
  phase: SwingPhase;
  meter: SwingMeterState;
  shotNumber: number;
  roundScoreToPar: number;
  swingAnimProgress: number;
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

export function computeNesGolfLayout(
  width: number,
  height: number,
): NesGolfLayout {
  const pad = 4;
  const gap = 4;
  const leftW = Math.floor((width - pad * 2 - gap) * 0.44);
  const rightW = Math.max(80, width - pad * 2 - gap - leftW);

  const hudH = Math.floor(Math.min(132, Math.max(96, height * 0.29)));
  const meterH = Math.floor(Math.min(30, Math.max(22, height * 0.068)));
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

function wrapAngleRad(a: number): number {
  let out = a;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out < -Math.PI) out += Math.PI * 2;
  return out;
}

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
  const px = Math.round(cx);
  const py = Math.round(cy);

  paint.setColor(Skia.Color(NES_PALETTE.treeDark));
  c.drawRect(Skia.XYWHRect(px - 3 * u, py - 1 * u, 6 * u, 3 * u), paint);
  c.drawRect(Skia.XYWHRect(px - 2 * u, py - 4 * u, 4 * u, 3 * u), paint);
  c.drawRect(Skia.XYWHRect(px - 1 * u, py - 6 * u, 2 * u, 2 * u), paint);

  paint.setColor(Skia.Color(NES_PALETTE.treeMid));
  c.drawRect(Skia.XYWHRect(px - 2 * u, py - 1 * u, 4 * u, 2 * u), paint);
  c.drawRect(Skia.XYWHRect(px - 2 * u, py - 3 * u, 3 * u, 2 * u), paint);
  c.drawRect(Skia.XYWHRect(px - 1 * u, py - 5 * u, 2 * u, 2 * u), paint);

  paint.setColor(Skia.Color(NES_PALETTE.treeLight));
  c.drawRect(Skia.XYWHRect(px - 1 * u, py - 5 * u, u, u), paint);
  c.drawRect(Skia.XYWHRect(px - 2 * u, py - 3 * u, u, u), paint);
  c.drawRect(Skia.XYWHRect(px - 2 * u, py - 1 * u, u, u), paint);

  paint.setColor(Skia.Color(NES_PALETTE.treeTrunk));
  c.drawRect(Skia.XYWHRect(px - u * 0.5, py + 2 * u, u, 1.8 * u), paint);
}

export function bakeHoleMapPicture(
  hole: HoleDefinition,
  mapW: number,
  mapH: number,
): SkPicture {
  const rec = Skia.PictureRecorder();
  const c = rec.beginRecording(Skia.XYWHRect(0, 0, mapW, mapH));
  const paint = Skia.Paint();
  paint.setAntiAlias(false);

  paint.setColor(Skia.Color(NES_PALETTE.black));
  c.drawRect(Skia.XYWHRect(0, 0, mapW, mapH), paint);

  const cols = 80;
  const rows = 160;
  const cellW = mapW / cols;
  const cellH = mapH / rows;
  const worldStepX = COURSE_W / cols;
  const worldStepY = COURSE_H / rows;

  const grid: TerrainType[] = new Array(cols * rows);
  for (let r = 0; r < rows; r += 1) {
    const wy = (r + 0.5) * worldStepY;
    for (let col = 0; col < cols; col += 1) {
      const wx = (col + 0.5) * worldStepX;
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

  const teeSx = (hole.tee.x / COURSE_W) * mapW;
  const teeSy = (hole.tee.y / COURSE_H) * mapH;
  paint.setColor(Skia.Color(NES_PALETTE.hudText));
  c.drawRect(Skia.XYWHRect(teeSx - 7, teeSy - 1, 2.5, 2.5), paint);
  c.drawRect(Skia.XYWHRect(teeSx + 5, teeSy - 1, 2.5, 2.5), paint);

  const pinSx = (hole.pin.x / COURSE_W) * mapW;
  const pinSy = (hole.pin.y / COURSE_H) * mapH;
  paint.setColor(Skia.Color(NES_PALETTE.cupDark));
  c.drawCircle(pinSx, pinSy, Math.max(2.2, cellW * 0.9), paint);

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

  const cupX = ((hole.pin.x - bounds.minX) / bounds.spanX) * mapW;
  const cupY = ((hole.pin.y - bounds.minY) / bounds.spanY) * mapH;
  const cupR = Math.max(4.5, (CUP_RADIUS_UNITS / bounds.spanX) * mapW);
  paint.setColor(Skia.Color(NES_PALETTE.hudText));
  c.drawCircle(cupX, cupY, cupR + 1.2, paint);
  paint.setColor(Skia.Color(NES_PALETTE.cupDark));
  c.drawCircle(cupX, cupY, cupR, paint);

  return rec.finishRecordingAsPicture();
}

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

const CLASSIC_CELEBRATE_GRID: readonly string[] = [
  ".S..CCCC...S..",
  ".SSCCCCCCBBS..",
  "..WSKSSKSWW...",
  "...SSSSSS.....",
  "....SSSS......",
  "..WWWWWWWW....",
  "..WWWWWWWW....",
  "...WWWWWW.....",
  "...WWWWWW.....",
  "...WWWWWW.....",
  "...PPPPPPP....",
  "...PPPPPPPP...",
  "..PPPP..PPP...",
  "..PPP....PP...",
  "..PPP....PP...",
  "..PP......PP..",
  ".WW.......WW..",
  ".WWW.....WWW..",
  "..............",
  "..............",
];

const CLASSIC_SLUMP_GRID: readonly string[] = [
  "..............",
  "....CCCC......",
  "...CCCCCCBB...",
  "...SSSSSS.....",
  "..SSKSSSSS....",
  "...SSSSSS.....",
  "..WWWWWWWW....",
  ".WWWWWWWWWW...",
  ".WW.WWWW.WW...",
  ".S..WWWW..S...",
  ".S..WWWW..S...",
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

const LADY_CELEBRATE_GRID: readonly string[] = [
  ".S..HHHH...S..",
  ".SSHHHHCCCSS..",
  "..WHHSKSSKW...",
  "..HHHSSSS.....",
  "...HHSSS......",
  "...WWWWWW.....",
  "...WWWWWW.....",
  "...WWWWWW.....",
  "....WWWW......",
  "....BBBBBB....",
  "...WWWWWWWW...",
  "..WWWWWWWWWW..",
  "...SS....SS...",
  "...SS....SS...",
  "..SS......SS..",
  "..SS......SS..",
  ".WW.......WW..",
  ".WWW.....WWW..",
  "..............",
  "..............",
];

const LADY_SLUMP_GRID: readonly string[] = [
  "..............",
  "....HHHH......",
  "...HHHHCCC....",
  "..HHHSSSSS....",
  "..HHHSKSSS....",
  "..HHHSSSS.....",
  "...WWWWWW.....",
  "..WWWWWWWW....",
  "..SWWWWWWS....",
  "..S.WWWW.S....",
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

function drawPixelSparkle(
  c: SkCanvas,
  cx: number,
  cy: number,
  px: number,
  color: string,
  paint: SkPaint,
): void {
  paint.setColor(Skia.Color(color));
  c.drawRect(Skia.XYWHRect(cx - px * 0.5, cy - px * 2, px, px * 4), paint);
  c.drawRect(Skia.XYWHRect(cx - px * 2, cy - px * 0.5, px * 4, px), paint);
}

function drawPixelGolfer(
  c: SkCanvas,
  baseX: number,
  feetY: number,
  px: number,
  style: GolferStyle,
  swingAngleDeg: number,
  clubCategory: ClubSpec["category"],
  reaction: GolferReactionState,
  elapsedSec: number,
  paint: SkPaint,
  stroke: SkPaint,
): void {
  const activeReaction = reaction.timer > 0 ? reaction.kind : "none";
  const isCelebrate = activeReaction === "celebrate";
  const isFrustrated =
    activeReaction === "frustrated" || activeReaction === "shock";

  const animFrame =
    Math.floor(elapsedSec * (activeReaction === "shock" ? 9 : 5.5)) % 2;

  let grid = style === "classic" ? CLASSIC_GOLFER_GRID : LADY_GOLFER_GRID;
  if (isCelebrate) {
    grid = style === "classic" ? CLASSIC_CELEBRATE_GRID : LADY_CELEBRATE_GRID;
  } else if (isFrustrated) {
    grid = style === "classic" ? CLASSIC_SLUMP_GRID : LADY_SLUMP_GRID;
  }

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

  const hopOffsetY = isCelebrate && animFrame === 1 ? -4.2 * px : 0;
  const shockHopY = activeReaction === "shock" && animFrame === 1 ? -2.2 * px : 0;
  const shakeOffsetX =
    isFrustrated ? (animFrame === 0 ? -0.9 * px : 0.9 * px) : 0;

  const startX = Math.round(baseX - cols * 0.5 * px + shakeOffsetX);
  const startY = Math.round(feetY - rows * px + hopOffsetY + shockHopY);

  const shadowShrink = isCelebrate && animFrame === 1 ? 0.78 : 1.0;
  const shadowW = (cols - 3) * px * shadowShrink;
  paint.setColor(Skia.Color("rgba(0,0,0,0.35)"));
  c.drawRect(
    Skia.XYWHRect(
      Math.round(baseX - shadowW * 0.5),
      feetY - px * 1.2,
      shadowW,
      px * 1.6,
    ),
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

  if (isCelebrate) {
    const handX = startX + 11.2 * px;
    const handY = startY + 1.2 * px;
    const tilt = animFrame === 1 ? 0.22 : -0.16;
    const tipX = handX + Math.sin(tilt) * 10 * px;
    const tipY = handY - Math.cos(tilt) * 10 * px;
    stroke.setColor(Skia.Color(NES_PALETTE.clubShaft));
    stroke.setStrokeWidth(Math.max(1.5, px * 0.72));
    c.drawLine(handX, handY, tipX, tipY, stroke);
    paint.setColor(Skia.Color(NES_PALETTE.clubHead));
    c.drawRect(Skia.XYWHRect(tipX - 1.4 * px, tipY - px, 2.8 * px, 1.6 * px), paint);

    const sp1 = animFrame === 0 ? NES_PALETTE.meterPower : NES_PALETTE.hudText;
    const sp2 = animFrame === 0 ? "#58F898" : NES_PALETTE.meterPower;
    drawPixelSparkle(c, startX - 2.2 * px, startY + 1.5 * px, px * 0.8, sp1, paint);
    drawPixelSparkle(c, startX + (cols + 1.8) * px, startY + 3 * px, px * 0.85, sp2, paint);
    drawPixelSparkle(c, startX + cols * 0.5 * px, startY - 3.2 * px, px * 0.75, sp1, paint);
    return;
  }

  if (isFrustrated) {
    stroke.setColor(Skia.Color(NES_PALETTE.clubShaft));
    stroke.setStrokeWidth(Math.max(1.5, px * 0.7));
    c.drawLine(startX + 10 * px, startY + 11 * px, startX + 15 * px, feetY - 1.5 * px, stroke);

    const dropPhase = (elapsedSec * 2.2) % 1;
    const dropX = startX + 1.2 * px;
    const dropY = startY + (2.5 + dropPhase * 4.5) * px;
    paint.setColor(Skia.Color("#68D0FC"));
    c.drawRect(Skia.XYWHRect(dropX, dropY, px * 1.1, px * 1.6), paint);
    paint.setColor(Skia.Color(NES_PALETTE.hudText));
    c.drawRect(Skia.XYWHRect(dropX, dropY, px * 0.5, px * 0.6), paint);

    if (activeReaction === "shock") {
      const bangColor =
        animFrame === 0 ? NES_PALETTE.meterDanger : NES_PALETTE.meterPower;
      drawPixelText(
        c,
        "!",
        baseX,
        startY - 6.5 * px,
        Math.max(1.3, px * 0.65),
        bangColor,
        paint,
        "center",
      );
    }
    return;
  }

  const shoulderX = startX + 8.5 * px;
  const shoulderY = startY + 9.2 * px;
  const baseAddressRad = (42 * Math.PI) / 180;
  const rad = baseAddressRad + (swingAngleDeg * Math.PI) / 180;

  const handDist = 4.6 * px;
  const handX = shoulderX + Math.sin(rad) * handDist;
  const handY = shoulderY + Math.cos(rad) * handDist;

  const clubLen = (clubCategory === "putter" ? 9.5 : 12.2) * px;
  const headX = handX + Math.sin(rad) * clubLen;
  const headY = handY + Math.cos(rad) * clubLen;

  stroke.setColor(Skia.Color(NES_PALETTE.skin));
  stroke.setStrokeWidth(Math.max(2, px * 1.15));
  c.drawLine(shoulderX, shoulderY, handX, handY, stroke);

  stroke.setColor(Skia.Color(NES_PALETTE.clubShaft));
  stroke.setStrokeWidth(Math.max(1.5, px * 0.72));
  c.drawLine(handX, handY, headX, headY, stroke);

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

  if (activeReaction === "niceShot") {
    const glintCol = animFrame === 0 ? NES_PALETTE.meterPower : NES_PALETTE.hudText;
    drawPixelSparkle(c, startX + 11 * px, startY + 1 * px, px * 0.85, glintCol, paint);
  }
}

function drawHudPanel(
  c: SkCanvas,
  input: RenderFrameInput,
  res: GolfRendererResources,
): void {
  const { hudRect } = input.layout;
  const { fillPaint: fp, strokePaint: sp } = res;

  fp.setColor(Skia.Color(NES_PALETTE.black));
  c.drawRect(Skia.XYWHRect(hudRect.x, hudRect.y, hudRect.w, hudRect.h), fp);

  sp.setColor(Skia.Color(NES_PALETTE.hudBorder));
  sp.setStrokeWidth(2);
  c.drawRect(
    Skia.XYWHRect(hudRect.x + 1, hudRect.y + 1, hudRect.w - 2, hudRect.h - 2),
    sp,
  );

  const px = Math.max(1.2, Math.min(2.0, hudRect.w / 82));
  const lx = hudRect.x + 6;
  const rx = hudRect.x + hudRect.w - 6;
  const rowStep = (hudRect.h - 14) / 5;

  const y0 = hudRect.y + 7;
  drawPixelText(c, `H${input.hole.number}`, lx, y0, px, NES_PALETTE.hudAccent, fp, "left");
  drawPixelText(c, `PAR ${input.hole.par}`, rx, y0, px, NES_PALETTE.hudText, fp, "right");

  fp.setColor(Skia.Color(NES_PALETTE.hudBorder));
  c.drawRect(Skia.XYWHRect(hudRect.x + 4, y0 + rowStep - 3, hudRect.w - 8, 1.5), fp);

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

  const tipX = arrowCx + wx;
  const tipY = arrowCy + wy;
  const uLen = Math.max(0.01, Math.hypot(wx, wy));
  const ux = wx / uLen;
  const uy = wy / uLen;
  c.drawLine(tipX, tipY, tipX - ux * 3.5 - uy * 2.5, tipY - uy * 3.5 + ux * 2.5, sp);
  c.drawLine(tipX, tipY, tipX - ux * 3.5 + uy * 2.5, tipY - uy * 3.5 - ux * 2.5, sp);
}

function drawDynamicHorizon(
  c: SkCanvas,
  input: RenderFrameInput,
  horizonY: number,
  fp: SkPaint,
): void {
  const { sideRect } = input.layout;
  const { ball, hole, aimRad, elapsedSec } = input;
  const fovHalfRad = (36 * Math.PI) / 180;
  const centerX = sideRect.x + sideRect.w * 0.64;

  const cols = 7;
  const colW = Math.ceil(sideRect.w / cols) + 1;

  for (let i = 0; i < cols; i += 1) {
    const frac = i / (cols - 1);
    const rayAngle = aimRad + (frac - 0.62) * 2 * fovHalfRad;
    const dx = Math.sin(rayAngle);
    const dy = -Math.cos(rayAngle);
    const colX = sideRect.x + Math.floor(frac * (sideRect.w - colW + 2));

    let sawFarWater = false;
    let sawNearWater = false;
    let sawBunker = false;
    let sawGreen = false;
    let sawRoughHill = false;

    const sampleYards = [32, 58, 92, 132, 175];
    for (let s = 0; s < sampleYards.length; s += 1) {
      const distU = sampleYards[s] * UNITS_PER_YARD;
      const wx = ball.x + dx * distU;
      const wy = ball.y + dy * distU;
      const t = sampleTerrainAt(hole, wx, wy);
      if (t === "water") {
        if (s <= 1) sawNearWater = true;
        else sawFarWater = true;
      } else if (t === "bunker") {
        sawBunker = true;
      } else if (t === "green") {
        sawGreen = true;
      } else if (t === "rough" || t === "ob") {
        sawRoughHill = true;
      }
    }

    if (sawRoughHill) {
      const ridgeH = 6 + ((i * 5 + hole.number * 3) % 8);
      fp.setColor(Skia.Color(NES_PALETTE.greenDark));
      c.drawRect(Skia.XYWHRect(colX, horizonY - ridgeH, colW, ridgeH + 2), fp);
    }

    if (sawFarWater || sawNearWater) {
      const wy = sawNearWater ? horizonY + 1 : horizonY - 2;
      const wh = sawNearWater ? 7 : 5;
      fp.setColor(Skia.Color(NES_PALETTE.water));
      c.drawRect(Skia.XYWHRect(colX, wy, colW, wh), fp);
      if ((Math.floor(elapsedSec * 4) + i) % 2 === 0) {
        fp.setColor(Skia.Color(NES_PALETTE.waterFoam));
        c.drawRect(Skia.XYWHRect(colX + 3, wy + 1, Math.max(4, colW * 0.4), 1.5), fp);
      }
    }

    if (sawGreen) {
      fp.setColor(Skia.Color(NES_PALETTE.green));
      c.drawRect(Skia.XYWHRect(colX, horizonY - 1, colW, 5), fp);
    }

    if (sawBunker) {
      fp.setColor(Skia.Color(NES_PALETTE.bunkerRim));
      c.drawRect(Skia.XYWHRect(colX + 1, horizonY - 4, colW - 2, 6), fp);
      fp.setColor(Skia.Color(NES_PALETTE.bunker));
      c.drawRect(Skia.XYWHRect(colX + 2, horizonY - 3, colW - 4, 4), fp);
    }
  }

  const visibleTrees: { sx: number; dist: number; scale: number }[] = [];
  for (let i = 0; i < hole.trees.length; i += 1) {
    const tr = hole.trees[i];
    const tx = tr.x - ball.x;
    const ty = tr.y - ball.y;
    const dist = Math.hypot(tx, ty);
    if (dist < 10 || dist > 135) continue;

    const treeBearing = Math.atan2(tx, -ty);
    const diff = wrapAngleRad(treeBearing - aimRad);
    if (Math.abs(diff) > fovHalfRad * 1.15) continue;

    const normX = diff / fovHalfRad;
    const sx = centerX + normX * (sideRect.w * 0.56);
    if (sx < sideRect.x - 14 || sx > sideRect.x + sideRect.w + 14) continue;

    const scale = Math.max(1.3, Math.min(4.8, 52 / Math.max(12, dist)));
    visibleTrees.push({ sx, dist, scale });
  }

  visibleTrees.sort((a, b) => a.dist - b.dist);
  const drawList = visibleTrees.slice(0, 10).sort((a, b) => b.dist - a.dist);
  for (let i = 0; i < drawList.length; i += 1) {
    const vt = drawList[i];
    const treeBaseY = horizonY - vt.scale * 1.4;
    drawPixelPineTree(c, vt.sx, treeBaseY, vt.scale, fp);
  }
}

function drawSideViewWindow(
  c: SkCanvas,
  input: RenderFrameInput,
  res: GolfRendererResources,
): void {
  const { sideRect } = input.layout;
  const { fillPaint: fp, strokePaint: sp } = res;

  c.save();
  c.clipRect(
    Skia.XYWHRect(sideRect.x, sideRect.y, sideRect.w, sideRect.h),
    ClipOp.Intersect,
    false,
  );

  fp.setColor(Skia.Color(NES_PALETTE.sky));
  c.drawRect(Skia.XYWHRect(sideRect.x, sideRect.y, sideRect.w, sideRect.h), fp);

  const horizonY = Math.round(sideRect.y + sideRect.h * 0.68);
  const groundH = sideRect.y + sideRect.h - horizonY;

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

  drawDynamicHorizon(c, input, horizonY, fp);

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
    fp.setColor(Skia.Color(NES_PALETTE.classicPants));
    c.drawCircle(sideRect.x + sideRect.w * 0.14, sideRect.y + sideRect.h - 14, 3, fp);
    c.drawCircle(sideRect.x + sideRect.w * 0.86, sideRect.y + sideRect.h - 14, 3, fp);
  }

  const distYards = worldDistYards(
    input.ball.x,
    input.ball.y,
    input.hole.pin.x,
    input.hole.pin.y,
  );
  const pinBearing = aimAngleToTarget(
    input.ball.x,
    input.ball.y,
    input.hole.pin.x,
    input.hole.pin.y,
  );
  const pinOffsetRad = wrapAngleRad(pinBearing - input.aimRad);
  const fovHalfRad = (38 * Math.PI) / 180;

  if (Math.abs(pinOffsetRad) <= fovHalfRad * 1.15) {
    const flagScale = Math.max(0.45, Math.min(1.55, 1.55 - distYards / 250));
    const flagX =
      sideRect.x +
      sideRect.w * 0.68 +
      (pinOffsetRad / fovHalfRad) * (sideRect.w * 0.45);
    const flagBaseY = horizonY + 6;
    const poleH = Math.round(22 * flagScale);
    fp.setColor(Skia.Color(NES_PALETTE.flagPole));
    c.drawRect(Skia.XYWHRect(flagX, flagBaseY - poleH, 2, poleH), fp);
    fp.setColor(Skia.Color(NES_PALETTE.flagRed));
    const wave = Math.sin(input.elapsedSec * 7) * 1.5;
    c.drawRect(Skia.XYWHRect(flagX + 2, flagBaseY - poleH, 8 * flagScale, 5 * flagScale), fp);
    c.drawRect(
      Skia.XYWHRect(
        flagX + 2 + 4 * flagScale,
        flagBaseY - poleH + wave * 0.4,
        5 * flagScale,
        3.5 * flagScale,
      ),
      fp,
    );
  }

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
  const golferX = sideRect.x + sideRect.w * 0.34;
  const feetY = sideRect.y + sideRect.h - 6;

  drawPixelGolfer(
    c,
    golferX,
    feetY,
    golferPx,
    input.golferStyle,
    swingAngleDeg,
    input.club.category,
    input.golferReaction,
    input.elapsedSec,
    fp,
    sp,
  );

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
  const diff = DIFFICULTY_PRESETS[input.difficulty];

  fp.setColor(Skia.Color(NES_PALETTE.meterBg));
  c.drawRect(
    Skia.XYWHRect(meterRect.x, meterRect.y, meterRect.w, meterRect.h),
    fp,
  );

  const innerX = meterRect.x + 4;
  const innerW = meterRect.w - 8;
  const barY = meterRect.y + 5;
  const barH = meterRect.h - 9;

  const posToX = (pos: number): number => {
    const norm = (1.0 - pos) / 1.18;
    return innerX + Math.max(0, Math.min(1, norm)) * innerW;
  };

  const ticks = 28;
  const tickStep = innerW / ticks;
  const sweetX = posToX(0);
  const effectiveSweet = input.club.sweetSpot * diff.sweetSpotScale;
  const sweetHalfPx = (effectiveSweet / 1.18) * innerW;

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

  const powerVal =
    input.phase === "charging"
      ? Math.max(0, input.meter.cursor)
      : input.meter.lockedPower;
  if (powerVal !== null && powerVal > 0.01) {
    const pX = posToX(powerVal);
    fp.setColor(Skia.Color("rgba(248, 216, 48, 0.55)"));
    c.drawRect(Skia.XYWHRect(pX, barY + 2, Math.max(1, sweetX - pX), barH - 4), fp);
    fp.setColor(Skia.Color(NES_PALETTE.meterPower));
    c.drawRect(Skia.XYWHRect(pX - 1.5, barY, 3, barH), fp);
  }

  const distYards = worldDistYards(
    input.ball.x,
    input.ball.y,
    input.hole.pin.x,
    input.hole.pin.y,
  );
  const allowPinHint =
    diff.pinMarkerMode === "all" ||
    (diff.pinMarkerMode === "short" &&
      (input.club.category === "putter" ||
        input.club.category === "wedge" ||
        distYards <= 125)) ||
    (diff.pinMarkerMode === "putter" && input.club.category === "putter");

  if (allowPinHint) {
    const idealPwr = computeIdealPinPower(distYards, input.club, input.ball.lie);
    if (idealPwr !== null) {
      const hintX = Math.round(posToX(idealPwr));
      fp.setColor(Skia.Color(NES_PALETTE.meterPinHint));
      c.drawRect(Skia.XYWHRect(hintX - 3, meterRect.y + 1, 6, 2), fp);
      c.drawRect(Skia.XYWHRect(hintX - 2, meterRect.y + 3, 4, 2), fp);
      c.drawRect(Skia.XYWHRect(hintX - 1, barY, 2, barH), fp);
    }
  }

  fp.setColor(Skia.Color(NES_PALETTE.meterSweet));
  c.drawRect(Skia.XYWHRect(sweetX - 1, barY - 1, 2, barH + 2), fp);

  const curX = posToX(input.meter.cursor);
  fp.setColor(Skia.Color(NES_PALETTE.hudText));
  c.drawRect(Skia.XYWHRect(curX - 2, barY - 2, 4, barH + 4), fp);
  fp.setColor(Skia.Color(NES_PALETTE.meterDanger));
  c.drawRect(Skia.XYWHRect(curX - 1, barY, 2, barH), fp);

  sp.setColor(Skia.Color(NES_PALETTE.hudBorder));
  sp.setStrokeWidth(1.5);
  c.drawRect(
    Skia.XYWHRect(meterRect.x + 0.75, meterRect.y + 0.75, meterRect.w - 1.5, meterRect.h - 1.5),
    sp,
  );
}

function drawAnimatedGreenSlopeChevrons(
  c: SkCanvas,
  input: RenderFrameInput,
  mapW: number,
  mapH: number,
  sp: SkPaint,
): void {
  const { hole, greenBounds: gb, elapsedSec } = input;
  sp.setStrokeWidth(1.6);

  for (let gy = 5; gy < gb.spanY - 4; gy += 8.2) {
    for (let gx = 5; gx < gb.spanX - 4; gx += 8.2) {
      const wx = gb.minX + gx;
      const wy = gb.minY + gy;
      if (sampleTerrainAt(hole, wx, wy) !== "green") continue;
      if (Math.hypot(wx - hole.pin.x, wy - hole.pin.y) < 3.6) continue;

      const slope = sampleGreenSlopeAt(hole, wx, wy);
      const mag = Math.hypot(slope.gx, slope.gy);
      if (mag < 0.1) continue;

      const ux = slope.gx / mag;
      const uy = slope.gy / mag;
      const baseSx = (gx / gb.spanX) * mapW;
      const baseSy = (gy / gb.spanY) * mapH;

      const driftSpeed = 0.5 + Math.min(1.4, mag * 1.15);
      const phase = (elapsedSec * driftSpeed + (gx * 0.07 + gy * 0.11)) % 1;
      const travel = (phase - 0.5) * 9.5;
      const alpha = Math.sin(phase * Math.PI) * 0.78;
      if (alpha <= 0.06) continue;

      const cx = baseSx + ux * travel;
      const cy = baseSy + uy * travel;
      const arm = 3.2;

      const col =
        mag >= 0.72
          ? `rgba(248, 232, 110, ${alpha.toFixed(2)})`
          : `rgba(170, 255, 175, ${alpha.toFixed(2)})`;
      sp.setColor(Skia.Color(col));

      const tipX = cx + ux * 2.2;
      const tipY = cy + uy * 2.2;
      const lx = tipX - ux * arm - uy * (arm * 0.75);
      const ly = tipY - uy * arm + ux * (arm * 0.75);
      const rx = tipX - ux * arm + uy * (arm * 0.75);
      const ry = tipY - uy * arm - ux * (arm * 0.75);

      c.drawLine(lx, ly, tipX, tipY, sp);
      c.drawLine(rx, ry, tipX, tipY, sp);
    }
  }
}

function drawRightMapPane(
  c: SkCanvas,
  input: RenderFrameInput,
  res: GolfRendererResources,
): void {
  const { mapRect } = input.layout;
  const { fillPaint: fp, strokePaint: sp } = res;

  c.save();
  c.clipRect(
    Skia.XYWHRect(mapRect.x, mapRect.y, mapRect.w, mapRect.h),
    ClipOp.Intersect,
    false,
  );
  c.translate(mapRect.x, mapRect.y);

  c.drawPicture(input.zoomGreen ? input.greenPicture : input.mapPicture);

  if (input.zoomGreen) {
    drawAnimatedGreenSlopeChevrons(c, input, mapRect.w, mapRect.h, sp);
  }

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

    fp.setColor(Skia.Color(NES_PALETTE.meterPower));
    c.drawRect(Skia.XYWHRect(p1.sx - 4, p1.sy - 1, 8, 2), fp);
    c.drawRect(Skia.XYWHRect(p1.sx - 1, p1.sy - 4, 2, 8), fp);
  }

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

  if (input.phase !== "holedOut") {
    const bp = worldToMap(input.ball.x, input.ball.y);
    const altScale = 1 + Math.min(1.1, input.ball.z / 30);
    const baseR = input.zoomGreen ? 3.8 : 2.5;
    const visualLift = input.ball.z * (input.zoomGreen ? 0.75 : 0.55);

    fp.setColor(Skia.Color(NES_PALETTE.ballShadow));
    c.drawCircle(bp.sx + 1.2, bp.sy + 1.2, baseR * 0.9, fp);

    const ballR = baseR * altScale;
    fp.setColor(Skia.Color(NES_PALETTE.black));
    c.drawCircle(bp.sx, bp.sy - visualLift, ballR + 0.9, fp);
    fp.setColor(Skia.Color(NES_PALETTE.ballWhite));
    c.drawCircle(bp.sx, bp.sy - visualLift, ballR, fp);
  }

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

  if (input.zoomGreen) {
    fp.setColor(Skia.Color("rgba(0,0,0,0.78)"));
    c.drawRect(Skia.XYWHRect(mapRect.w - 58, 4, 54, 15), fp);
    sp.setColor(Skia.Color(NES_PALETTE.hudBorder));
    sp.setStrokeWidth(1.5);
    c.drawRect(Skia.XYWHRect(mapRect.w - 58, 4, 54, 15), sp);
    drawPixelText(c, "GREEN", mapRect.w - 31, 7, 1.4, NES_PALETTE.hudAccent, fp, "center");
  }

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

  sp.setColor(Skia.Color(NES_PALETTE.hudBorder));
  sp.setStrokeWidth(2);
  c.drawRect(
    Skia.XYWHRect(mapRect.x + 1, mapRect.y + 1, mapRect.w - 2, mapRect.h - 2),
    sp,
  );
}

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
