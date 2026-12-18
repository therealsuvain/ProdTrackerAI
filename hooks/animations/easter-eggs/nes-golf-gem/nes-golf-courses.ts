import {
  COURSE_H,
  COURSE_W,
  YARDS_PER_UNIT,
  type HoleDefinition,
  type ShapeBlob,
  type TerrainType,
  type TreeCluster,
} from "./nes-golf-types";

const ell = (
  x: number,
  y: number,
  rx: number,
  ry: number,
  rotDeg = 0,
): ShapeBlob => ({ kind: "ellipse", x, y, rx, ry, rotDeg });

const cap = (
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
): ShapeBlob => ({ kind: "capsule", x0, y0, x1, y1, r });

function distSqToSegment(
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  const vx = x1 - x0;
  const vy = y1 - y0;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 0.0001) {
    const dx = px - x0;
    const dy = py - y0;
    return dx * dx + dy * dy;
  }
  const t = Math.max(0, Math.min(1, ((px - x0) * vx + (py - y0) * vy) / lenSq));
  const cx = x0 + vx * t;
  const cy = y0 + vy * t;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

export function isPointInBlob(px: number, py: number, b: ShapeBlob): boolean {
  if (b.kind === "capsule") {
    return distSqToSegment(px, py, b.x0, b.y0, b.x1, b.y1) <= b.r * b.r;
  }
  let dx = px - b.x;
  let dy = py - b.y;
  if (b.rotDeg) {
    const rad = (-b.rotDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const rx = dx * c - dy * s;
    const ry = dx * s + dy * c;
    dx = rx;
    dy = ry;
  }
  const nx = dx / Math.max(0.5, b.rx);
  const ny = dy / Math.max(0.5, b.ry);
  return nx * nx + ny * ny <= 1;
}

function isPointInAny(
  px: number,
  py: number,
  blobs: readonly ShapeBlob[],
): boolean {
  for (let i = 0; i < blobs.length; i += 1) {
    if (isPointInBlob(px, py, blobs[i])) return true;
  }
  return false;
}

export function isPointInTeeBox(
  px: number,
  py: number,
  tee: { x: number; y: number },
): boolean {
  return Math.abs(px - tee.x) <= 8 && Math.abs(py - tee.y) <= 4.5;
}

/**
 * Deterministic terrain classifier for any world coordinate (x, y) in [0..160] x [0..320].
 */
export function sampleTerrainAt(
  hole: HoleDefinition,
  x: number,
  y: number,
): TerrainType {
  if (x < 3 || x > COURSE_W - 3 || y < 5 || y > COURSE_H - 5) {
    return "ob";
  }
  if (isPointInAny(x, y, hole.green)) return "green";
  if (isPointInTeeBox(x, y, hole.tee)) return "tee";
  if (isPointInAny(x, y, hole.bunkers)) return "bunker";
  if (hole.islands && isPointInAny(x, y, hole.islands)) return "fairway";
  if (isPointInAny(x, y, hole.water)) return "water";
  if (isPointInAny(x, y, hole.fairway)) return "fairway";
  if (isPointInAny(x, y, hole.rough)) return "rough";
  return "ob";
}

/**
 * Computes the local putting green slope vector (world units / s^2) at (x, y).
 */
export function sampleGreenSlopeAt(
  hole: HoleDefinition,
  x: number,
  y: number,
): { gx: number; gy: number } {
  const s = hole.greenSlope;
  const dx = (x - hole.pin.x) * 0.12;
  const dy = (y - hole.pin.y) * 0.12;
  return {
    gx: s.gx + Math.sin(dy * 1.4) * s.rippleX,
    gy: s.gy + Math.cos(dx * 1.4) * s.rippleY,
  };
}

/** Returns distance in yards between two world coordinates. */
export function worldDistYards(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  return Math.hypot(x1 - x0, y1 - y0) * YARDS_PER_UNIT;
}

/** Checks if a coordinate intersects any pine tree cluster on the hole. */
export function findCollidingTree(
  hole: HoleDefinition,
  x: number,
  y: number,
): TreeCluster | null {
  for (let i = 0; i < hole.trees.length; i += 1) {
    const tr = hole.trees[i];
    const dx = x - tr.x;
    const dy = y - tr.y;
    if (dx * dx + dy * dy <= tr.r * tr.r) {
      return tr;
    }
  }
  return null;
}

/**
 * Generates authentic dense NES Golf pine-tree border clusters along the rough
 * fringe of a hole (leaving fairway, green, tee, water, and bunkers crystal clear)
 * and merges them with any hand-placed strategic dogleg/island trees.
 */
function buildHoleTrees(
  holeNumber: number,
  tee: { x: number; y: number },
  pin: { x: number; y: number },
  rough: readonly ShapeBlob[],
  fairway: readonly ShapeBlob[],
  water: readonly ShapeBlob[],
  islands: readonly ShapeBlob[],
  bunkers: readonly ShapeBlob[],
  green: readonly ShapeBlob[],
  extraTrees: readonly TreeCluster[],
  density = 1.0,
): TreeCluster[] {
  const out: TreeCluster[] = [...extraTrees];

  const isClearOfPlayableCore = (x: number, y: number, pad: number): boolean => {
    if (Math.hypot(x - tee.x, y - tee.y) < 16 + pad) return false;
    if (Math.hypot(x - pin.x, y - pin.y) < 22 + pad) return false;
    // Check 5-point stencil so trees never poke into fairway/green/bunker/water.
    const offsets = [
      [0, 0],
      [pad, 0],
      [-pad, 0],
      [0, pad],
      [0, -pad],
    ];
    for (let k = 0; k < offsets.length; k += 1) {
      const px = x + offsets[k][0];
      const py = y + offsets[k][1];
      if (isPointInAny(px, py, fairway)) return false;
      if (isPointInAny(px, py, islands)) return false;
      if (isPointInAny(px, py, green)) return false;
      if (isPointInAny(px, py, bunkers)) return false;
      if (isPointInAny(px, py, water)) return false;
    }
    return true;
  };

  // Deterministic pseudo-random helper per hole so maps look handcrafted & consistent.
  let s = holeNumber * 7919 + 104729;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s & 0xffff) / 0xffff;
  };

  const stepX = Math.max(7, Math.round(9.5 / density));
  const stepY = Math.max(8, Math.round(10.5 / density));

  for (let y = 14; y <= COURSE_H - 14; y += stepY) {
    for (let x = 10; x <= COURSE_W - 10; x += stepX) {
      const jx = x + (rand() - 0.5) * 4.5;
      const jy = y + (rand() - 0.5) * 4.5;
      if (!isPointInAny(jx, jy, rough)) continue;
      if (!isClearOfPlayableCore(jx, jy, 5.5)) continue;

      // Favor dense pines near the rough/OB boundary (authentic NES Golf border).
      const nearOb =
        !isPointInAny(jx - 11, jy, rough) ||
        !isPointInAny(jx + 11, jy, rough) ||
        !isPointInAny(jx, jy - 11, rough) ||
        !isPointInAny(jx, jy + 11, rough);

      const prob = nearOb ? 0.78 : 0.24;
      if (rand() < prob) {
        out.push({ x: jx, y: jy, r: 4.3 + rand() * 1.4 });
      }
    }
  }

  return out;
}

type RawHoleSpec = Omit<HoleDefinition, "trees" | "yards"> & {
  extraTrees?: readonly TreeCluster[];
  treeDensity?: number;
  yardsOverride?: number;
};

function makeHole(raw: RawHoleSpec): HoleDefinition {
  const trees = buildHoleTrees(
    raw.number,
    raw.tee,
    raw.pin,
    raw.rough,
    raw.fairway,
    raw.water,
    raw.islands ?? [],
    raw.bunkers,
    raw.green,
    raw.extraTrees ?? [],
    raw.treeDensity ?? 1.0,
  );
  const directYards = Math.round(
    worldDistYards(raw.tee.x, raw.tee.y, raw.pin.x, raw.pin.y),
  );
  return {
    number: raw.number,
    name: raw.name,
    par: raw.par,
    yards: raw.yardsOverride ?? directYards,
    tee: raw.tee,
    pin: raw.pin,
    rough: raw.rough,
    fairway: raw.fairway,
    water: raw.water,
    islands: raw.islands,
    bunkers: raw.bunkers,
    green: raw.green,
    trees,
    greenSlope: raw.greenSlope,
    initialAimTarget: raw.initialAimTarget,
  };
}

/**
 * Full 18-Hole Par-72 NES Golf Championship Course
 *   Front 9 (Par 36): 4, 4, 3, 5, 4, 3, 4, 5, 4 = 36
 *   Back  9 (Par 36): 4, 3, 5, 4, 3, 5, 4, 4, 4 = 36
 */
export const NES_GOLF_COURSE: readonly HoleDefinition[] = [
  // HOLE 1: Classic welcoming straight Par 4
  makeHole({
    number: 1,
    name: "OPENING FAIRWAY",
    par: 4,
    tee: { x: 80, y: 288 },
    pin: { x: 82, y: 62 },
    rough: [cap(80, 294, 80, 48, 52)],
    fairway: [cap(80, 282, 80, 74, 24), ell(80, 62, 24, 20)],
    water: [],
    bunkers: [ell(56, 74, 11, 7, -18), ell(106, 168, 9, 14, 12)],
    green: [ell(82, 62, 16, 13)],
    greenSlope: { gx: 0.45, gy: 0.15, rippleX: 0.2, rippleY: 0.15 },
  }),

  // HOLE 2: Gentle dogleg right with right-side pond
  makeHole({
    number: 2,
    name: "WILLOW BEND",
    par: 4,
    tee: { x: 56, y: 286 },
    pin: { x: 108, y: 70 },
    initialAimTarget: { x: 64, y: 158 },
    rough: [cap(56, 292, 64, 152, 42), cap(64, 152, 108, 60, 44)],
    fairway: [cap(56, 280, 64, 154, 21), cap(64, 154, 106, 76, 20)],
    water: [ell(112, 166, 22, 34, -12)],
    bunkers: [ell(82, 60, 10, 7, 15), ell(126, 86, 8, 11, -10)],
    green: [ell(108, 70, 15, 13, 15)],
    greenSlope: { gx: -0.55, gy: 0.25, rippleX: 0.25, rippleY: 0.2 },
  }),

  // HOLE 3: Scenic Par 3 over front water pond
  makeHole({
    number: 3,
    name: "LILY POND",
    par: 3,
    tee: { x: 80, y: 230 },
    pin: { x: 82, y: 120 },
    rough: [cap(80, 242, 80, 104, 52)],
    fairway: [ell(80, 228, 22, 16), ell(82, 122, 28, 22)],
    water: [ell(80, 174, 42, 22)],
    bunkers: [ell(52, 114, 9, 13, -14), ell(110, 128, 10, 8, 20)],
    green: [ell(82, 120, 17, 14)],
    greenSlope: { gx: 0.35, gy: 0.55, rippleX: 0.2, rippleY: 0.25 },
  }),

  // HOLE 4: Sweeping S-curve Par 5
  makeHole({
    number: 4,
    name: "SERPENTINE FIVE",
    par: 5,
    yardsOverride: 512,
    tee: { x: 52, y: 298 },
    pin: { x: 104, y: 36 },
    initialAimTarget: { x: 108, y: 196 },
    rough: [
      cap(52, 302, 108, 198, 42),
      cap(108, 198, 56, 112, 42),
      cap(56, 112, 104, 34, 42),
    ],
    fairway: [
      cap(54, 290, 106, 198, 20),
      cap(106, 198, 58, 112, 19),
      cap(58, 112, 102, 44, 18),
    ],
    water: [ell(56, 48, 20, 24, 12)],
    bunkers: [
      ell(124, 188, 9, 14, 10),
      ell(38, 116, 9, 13, -15),
      ell(122, 48, 8, 11, -18),
    ],
    green: [ell(104, 36, 15, 13)],
    greenSlope: { gx: -0.65, gy: 0.35, rippleX: 0.3, rippleY: 0.2 },
  }),

  // HOLE 5: Tight pine-lined Par 4 corridor
  makeHole({
    number: 5,
    name: "PINE ALLEY",
    par: 4,
    tee: { x: 80, y: 290 },
    pin: { x: 76, y: 58 },
    rough: [cap(80, 296, 80, 44, 56)],
    fairway: [cap(80, 282, 78, 66, 17)],
    water: [],
    bunkers: [
      ell(58, 180, 8, 15, 8),
      ell(102, 140, 8, 15, -8),
      ell(56, 62, 10, 8, 20),
    ],
    green: [ell(76, 58, 14, 13)],
    extraTrees: [
      { x: 52, y: 222, r: 6.2 },
      { x: 108, y: 218, r: 6.2 },
      { x: 52, y: 122, r: 6.0 },
      { x: 106, y: 92, r: 6.0 },
    ],
    treeDensity: 1.2,
    greenSlope: { gx: 0.5, gy: -0.35, rippleX: 0.25, rippleY: 0.2 },
  }),

  // HOLE 6: Long twin-bunker Par 3 with back water
  makeHole({
    number: 6,
    name: "DEVIL'S ARCH",
    par: 3,
    tee: { x: 80, y: 238 },
    pin: { x: 80, y: 122 },
    rough: [cap(80, 248, 80, 96, 52)],
    fairway: [cap(80, 234, 80, 130, 18), ell(80, 122, 32, 22)],
    water: [ell(80, 82, 36, 16)],
    bunkers: [ell(52, 126, 11, 15, -18), ell(108, 126, 11, 15, 18)],
    green: [ell(80, 122, 16, 13)],
    greenSlope: { gx: -0.4, gy: -0.5, rippleX: 0.3, rippleY: 0.25 },
  }),

  // HOLE 7: Iconic NES Lake-Left Par 4 (directly inspired by screenshot 2!)
  makeHole({
    number: 7,
    name: "MIRROR LAKE",
    par: 4,
    tee: { x: 88, y: 288 },
    pin: { x: 74, y: 54 },
    initialAimTarget: { x: 112, y: 162 },
    rough: [
      cap(88, 294, 112, 160, 48),
      cap(112, 160, 76, 46, 54),
      ell(58, 156, 44, 62),
    ],
    fairway: [
      cap(88, 282, 116, 162, 22),
      cap(116, 162, 80, 62, 24),
      ell(74, 54, 24, 18),
    ],
    water: [ell(54, 158, 36, 48, -14), ell(38, 134, 24, 24)],
    bunkers: [
      ell(62, 40, 13, 6, -16),
      ell(94, 66, 9, 6, 22),
      ell(126, 178, 8, 13, 12),
    ],
    green: [ell(74, 54, 15, 12, -8)],
    greenSlope: { gx: -0.6, gy: 0.4, rippleX: 0.2, rippleY: 0.25 },
  }),

  // HOLE 8: Split-fairway Par 5 around central pine grove
  makeHole({
    number: 8,
    name: "TWIN FORKS",
    par: 5,
    yardsOverride: 528,
    tee: { x: 80, y: 298 },
    pin: { x: 80, y: 34 },
    initialAimTarget: { x: 46, y: 168 },
    rough: [cap(80, 302, 80, 30, 62)],
    fairway: [
      ell(80, 280, 22, 18),
      cap(68, 266, 44, 164, 16),
      cap(44, 164, 72, 60, 17),
      cap(92, 266, 116, 164, 16),
      cap(116, 164, 88, 60, 17),
      ell(80, 40, 22, 18),
    ],
    water: [ell(80, 108, 16, 14)],
    bunkers: [ell(54, 38, 9, 11, -12), ell(106, 38, 9, 11, 12)],
    green: [ell(80, 34, 16, 13)],
    extraTrees: [
      { x: 80, y: 196, r: 8.5 },
      { x: 74, y: 174, r: 7.5 },
      { x: 86, y: 172, r: 7.5 },
      { x: 80, y: 152, r: 8.0 },
    ],
    greenSlope: { gx: 0.55, gy: 0.45, rippleX: 0.3, rippleY: 0.2 },
  }),

  // HOLE 9: Front-9 Closer with diagonal creek
  makeHole({
    number: 9,
    name: "CREEK CROSSING",
    par: 4,
    tee: { x: 64, y: 288 },
    pin: { x: 96, y: 56 },
    rough: [cap(64, 294, 96, 46, 52)],
    fairway: [cap(64, 280, 74, 188, 22), cap(86, 142, 96, 66, 22)],
    water: [cap(22, 178, 138, 150, 13)],
    bunkers: [ell(72, 62, 10, 9, -20), ell(116, 48, 9, 12, 15)],
    green: [ell(96, 56, 15, 13)],
    greenSlope: { gx: -0.7, gy: 0.25, rippleX: 0.25, rippleY: 0.25 },
  }),

  // HOLE 10: Back-9 Opener dogleg left
  makeHole({
    number: 10,
    name: "CEDAR TURN",
    par: 4,
    tee: { x: 108, y: 288 },
    pin: { x: 54, y: 60 },
    initialAimTarget: { x: 102, y: 158 },
    rough: [cap(108, 294, 102, 156, 44), cap(102, 156, 54, 52, 44)],
    fairway: [cap(108, 282, 102, 156, 21), cap(102, 156, 58, 68, 20)],
    water: [],
    bunkers: [
      ell(74, 152, 10, 15, -18),
      ell(38, 68, 9, 12, 12),
      ell(78, 48, 11, 7, -14),
    ],
    green: [ell(54, 60, 15, 13)],
    extraTrees: [
      { x: 64, y: 196, r: 7.5 },
      { x: 56, y: 176, r: 7.5 },
    ],
    greenSlope: { gx: 0.65, gy: 0.35, rippleX: 0.25, rippleY: 0.2 },
  }),

  // HOLE 11: Peninsula Par 3 jutting into wide lake
  makeHole({
    number: 11,
    name: "BLUE PENINSULA",
    par: 3,
    tee: { x: 60, y: 234 },
    pin: { x: 96, y: 118 },
    rough: [cap(60, 244, 60, 200, 38), ell(96, 122, 44, 40), ell(82, 152, 56, 62)],
    fairway: [ell(60, 232, 20, 15)],
    water: [ell(62, 156, 48, 46), ell(94, 168, 36, 28)],
    islands: [cap(96, 118, 130, 92, 17), ell(96, 120, 24, 20)],
    bunkers: [ell(118, 128, 9, 13, 18)],
    green: [ell(96, 118, 15, 13)],
    greenSlope: { gx: -0.5, gy: 0.6, rippleX: 0.3, rippleY: 0.25 },
  }),

  // HOLE 12: Monster Double-Dogleg Par 5
  makeHole({
    number: 12,
    name: "DRAGON'S SPINE",
    par: 5,
    yardsOverride: 540,
    tee: { x: 108, y: 298 },
    pin: { x: 56, y: 36 },
    initialAimTarget: { x: 56, y: 204 },
    rough: [
      cap(108, 302, 56, 204, 42),
      cap(56, 204, 108, 116, 42),
      cap(108, 116, 56, 34, 42),
    ],
    fairway: [
      cap(106, 290, 58, 204, 19),
      cap(58, 204, 104, 116, 19),
      cap(104, 116, 60, 44, 18),
    ],
    water: [ell(112, 212, 20, 26), ell(46, 114, 18, 22)],
    bunkers: [
      ell(40, 206, 8, 13, 12),
      ell(122, 110, 8, 13, -10),
      ell(78, 36, 9, 12, 14),
    ],
    green: [ell(56, 36, 15, 13)],
    greenSlope: { gx: 0.75, gy: -0.35, rippleX: 0.3, rippleY: 0.25 },
  }),

  // HOLE 13: Short tactical Par 4 with water right
  makeHole({
    number: 13,
    name: "COASTAL COVE",
    par: 4,
    tee: { x: 64, y: 278 },
    pin: { x: 74, y: 74 },
    rough: [cap(68, 286, 74, 62, 56)],
    fairway: [cap(64, 272, 66, 150, 22), cap(66, 150, 74, 82, 20)],
    water: [cap(118, 250, 114, 70, 26), ell(106, 94, 22, 22)],
    bunkers: [ell(52, 86, 11, 8, -22), ell(74, 52, 12, 6, 4)],
    green: [ell(74, 74, 15, 12)],
    greenSlope: { gx: 0.65, gy: 0.5, rippleX: 0.25, rippleY: 0.25 },
  }),

  // HOLE 14: THE ICONIC ISLAND GREEN PAR 3 (directly inspired by screenshot 1!)
  makeHole({
    number: 14,
    name: "ISLAND GREEN",
    par: 3,
    tee: { x: 92, y: 244 },
    pin: { x: 78, y: 118 },
    rough: [
      cap(80, 296, 80, 26, 68),
    ],
    fairway: [
      cap(134, 268, 130, 50, 16),
    ],
    water: [
      // Wide sparkling river channel framing the island completely
      cap(78, 286, 78, 26, 44),
      ell(76, 166, 48, 36),
      ell(78, 72, 46, 36),
    ],
    islands: [
      // Tee peninsula jutting out from lower-right
      cap(106, 294, 90, 232, 22),
      ell(76, 202, 22, 14, -22),
      // Surrounded green island in the center of the water
      ell(78, 118, 26, 22),
    ],
    bunkers: [ell(60, 108, 11, 6, -34)],
    green: [ell(76, 120, 15, 13)],
    treeDensity: 1.35,
    greenSlope: { gx: -0.5, gy: 0.55, rippleX: 0.3, rippleY: 0.25 },
  }),

  // HOLE 15: Coastal river Par 5 hugging water along the left
  makeHole({
    number: 15,
    name: "RIVER RUN",
    par: 5,
    yardsOverride: 518,
    tee: { x: 102, y: 298 },
    pin: { x: 98, y: 36 },
    rough: [cap(86, 304, 86, 28, 62)],
    fairway: [
      cap(102, 288, 108, 174, 21),
      cap(108, 174, 98, 44, 21),
    ],
    water: [cap(42, 284, 48, 38, 28)],
    bunkers: [
      ell(128, 206, 8, 15, 8),
      ell(124, 112, 9, 14, -8),
      ell(118, 42, 9, 12, 16),
    ],
    green: [ell(98, 36, 16, 13)],
    greenSlope: { gx: -0.8, gy: 0.3, rippleX: 0.25, rippleY: 0.3 },
  }),

  // HOLE 16: Championship long Par 4 with staggered traps
  makeHole({
    number: 16,
    name: "SAND GAUNTLET",
    par: 4,
    tee: { x: 80, y: 294 },
    pin: { x: 80, y: 46 },
    rough: [cap(80, 298, 80, 38, 56)],
    fairway: [cap(80, 284, 80, 56, 22)],
    water: [],
    bunkers: [
      ell(58, 212, 10, 14, 10),
      ell(104, 174, 10, 14, -10),
      ell(56, 124, 10, 14, 12),
      ell(58, 52, 10, 11, -18),
      ell(102, 52, 10, 11, 18),
    ],
    green: [ell(80, 46, 15, 13)],
    greenSlope: { gx: 0.7, gy: 0.6, rippleX: 0.35, rippleY: 0.3 },
  }),

  // HOLE 17: Stepping-stone island fairway Par 4
  makeHole({
    number: 17,
    name: "STEPPING STONE",
    par: 4,
    tee: { x: 80, y: 286 },
    pin: { x: 80, y: 74 },
    rough: [cap(80, 294, 80, 56, 62)],
    fairway: [ell(80, 282, 22, 16)],
    water: [
      cap(22, 232, 138, 232, 18),
      cap(22, 124, 138, 124, 18),
    ],
    islands: [
      ell(80, 180, 28, 36),
      ell(80, 74, 28, 22),
    ],
    bunkers: [ell(52, 72, 9, 12, -14), ell(108, 72, 9, 12, 14)],
    green: [ell(80, 74, 16, 13)],
    greenSlope: { gx: -0.6, gy: -0.55, rippleX: 0.3, rippleY: 0.3 },
  }),

  // HOLE 18: Dramatic Championship Finisher Par 4
  makeHole({
    number: 18,
    name: "GRAND FINALE",
    par: 4,
    tee: { x: 88, y: 294 },
    pin: { x: 96, y: 48 },
    initialAimTarget: { x: 98, y: 162 },
    rough: [cap(84, 300, 84, 36, 62)],
    fairway: [
      cap(88, 284, 102, 166, 22),
      cap(102, 166, 98, 60, 20),
      ell(96, 48, 22, 18),
    ],
    water: [
      ell(48, 148, 28, 48, 8),
      ell(56, 76, 30, 32, -16),
    ],
    bunkers: [
      ell(124, 174, 9, 16, 10),
      ell(118, 42, 10, 13, 22),
      ell(86, 28, 14, 6, -6),
    ],
    green: [ell(96, 48, 15, 13)],
    greenSlope: { gx: -0.8, gy: 0.65, rippleX: 0.35, rippleY: 0.3 },
  }),
];

export const COURSE_TOTAL_PAR = NES_GOLF_COURSE.reduce(
  (sum, h) => sum + h.par,
  0,
);
