import { Skia, type SkPath } from "@shopify/react-native-skia";

import type { FractureModel, FracturePoint } from "./fracture-engine-v2.2";

export const SHATTER_TIMING = {
  /** Target irregular glass fragment count covering 100% of the screen. */
  shardCount: 13,
  /** Duration for all 13 shards to break loose and fall completely off-screen. */
  fallDurationMs: 1450,
  /** Exposed motherboard hold interval (3-4 seconds) before Restore appears. */
  motherboardHoldMs: 3500,
  /** Reverse reconstruction duration (matches fall for exact trajectory playback). */
  restoreDurationMs: 1450,
  /** Seamless dissolve of reassembled cracks back into live interactive UI. */
  dissolveDurationMs: 220,
} as const;

export interface ShatterShard {
  id: number;
  points: FracturePoint[];
  path: SkPath;
  /** Center of mass (pivot for rotation). */
  cx: number;
  cy: number;
  /** Highest vertex Y (used to guarantee full off-screen clearance). */
  minY: number;
  /** Max vertex distance from centroid (rotation clearance margin). */
  maxRadius: number;
  /** Staggered release delay in seconds (0..~0.36s). */
  delay: number;
  /** Initial horizontal velocity (dp/s) and subtle horizontal drift accel (dp/s^2). */
  vx: number;
  ax: number;
  /** Initial vertical velocity impulse (dp/s) and gravitational acceleration (dp/s^2). */
  vy0: number;
  gravity: number;
  /** Initial angular velocity (rad/s) and subtle rotational acceleration (rad/s^2). */
  omega: number;
  alphaRot: number;
}

export interface ShatterPlan {
  width: number;
  height: number;
  durationSec: number;
  shards: ShatterShard[];
}

type Random = () => number;

interface CandidateCut {
  px: number;
  py: number;
  nx: number;
  ny: number;
  weight: number;
}

const TAU = Math.PI * 2;

function createRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomBetween(random: Random, min: number, max: number) {
  return min + (max - min) * random();
}

function polygonArea(pts: FracturePoint[]): number {
  let sum = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

function polygonCentroid(pts: FracturePoint[]): FracturePoint {
  let a2 = 0;
  let cx = 0;
  let cy = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const cross = a.x * b.y - b.x * a.y;
    a2 += cross;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  if (Math.abs(a2) < 1e-5) {
    let sx = 0;
    let sy = 0;
    for (const p of pts) {
      sx += p.x;
      sy += p.y;
    }
    return { x: sx / n, y: sy / n };
  }
  return { x: cx / (3 * a2), y: cy / (3 * a2) };
}

function polygonBounds(pts: FracturePoint[]) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, maxX, minY, maxY };
}

function cleanPolygon(pts: FracturePoint[]): FracturePoint[] {
  const out: FracturePoint[] = [];
  for (const p of pts) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.25) {
      out.push(p);
    }
  }
  if (out.length > 1) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) <= 0.25) {
      out.pop();
    }
  }
  return out;
}

/**
 * Exact Sutherland-Hodgman half-plane split of a convex polygon.
 * Guarantees shared edges with zero gaps and zero overlaps across all shards.
 */
function splitPolygonByLine(
  pts: FracturePoint[],
  px: number,
  py: number,
  nx: number,
  ny: number,
): [FracturePoint[], FracturePoint[]] {
  const pos: FracturePoint[] = [];
  const neg: FracturePoint[] = [];
  const eps = 1e-5;
  const n = pts.length;

  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const da = (a.x - px) * nx + (a.y - py) * ny;
    const db = (b.x - px) * nx + (b.y - py) * ny;

    if (da >= -eps) pos.push(a);
    if (da <= eps) neg.push(a);

    if ((da > eps && db < -eps) || (da < -eps && db > eps)) {
      const t = da / (da - db);
      const hit = {
        x: a.x + t * (b.x - a.x),
        y: a.y + t * (b.y - a.y),
      };
      pos.push(hit);
      neg.push(hit);
    }
  }

  return [cleanPolygon(pos), cleanPolygon(neg)];
}

function extractFractureCutCandidates(model: FractureModel): CandidateCut[] {
  const cuts: CandidateCut[] = [];

  for (const stroke of model.strokes) {
    if (stroke.kind !== "primary" && stroke.kind !== "secondary") continue;
    const pts = stroke.points;
    if (pts.length < 2) continue;

    // 1. Whole-stroke chord (captures the macro direction of major Stage 1-3 cracks)
    const first = pts[0];
    const last = pts[pts.length - 1];
    const cdx = last.x - first.x;
    const cdy = last.y - first.y;
    const cLen = Math.hypot(cdx, cdy);
    if (cLen >= 42) {
      const weight =
        (stroke.kind === "primary" ? 1.35 : 0.85) *
        (0.75 + 0.25 * stroke.intensity);
      cuts.push({
        px: (first.x + last.x) * 0.5,
        py: (first.y + last.y) * 0.5,
        nx: -cdy / cLen,
        ny: cdx / cLen,
        weight,
      });
    }

    // 2. Interior major sub-chords for curved/kinked primaries
    if (stroke.kind === "primary" && pts.length >= 5) {
      const midIdx = Math.floor(pts.length * 0.5);
      const pairs: [FracturePoint, FracturePoint][] = [
        [pts[0], pts[midIdx]],
        [pts[midIdx], pts[pts.length - 1]],
      ];
      for (const [a, b] of pairs) {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy);
        if (len >= 38) {
          cuts.push({
            px: (a.x + b.x) * 0.5,
            py: (a.y + b.y) * 0.5,
            nx: -dy / len,
            ny: dx / len,
            weight: 1.05,
          });
        }
      }
    }
  }

  return cuts;
}

function buildSkiaPath(pts: FracturePoint[]): SkPath {
  const path = Skia.Path.Make();
  if (pts.length < 3) return path;
  path.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    path.lineTo(pts[i].x, pts[i].y);
  }
  path.close();
  return path;
}

/**
 * Partitions the screen into exactly `SHATTER_TIMING.shardCount` (13) irregular
 * polygonal fragments guided by the major Stage 3 fracture lines, and precomputes
 * each shard's SkPath clip + deterministic gravitational trajectory parameters.
 *
 * Runs once on Tap 4 in ~1 ms — zero per-frame allocations.
 */
export function buildShatterPlan(
  model: FractureModel,
  finalImpact: FracturePoint,
): ShatterPlan {
  const { width, height } = model;
  const targetCount = SHATTER_TIMING.shardCount;
  const durationSec = SHATTER_TIMING.fallDurationMs / 1000;
  const random = createRandom((model.seed ^ 0x9e3779b9) >>> 0);

  const totalArea = width * height;
  const minPieceArea = totalArea * 0.026;
  const minDim = Math.min(width, height) * 0.105;

  const candidates = extractFractureCutCandidates(model);
  const usedCuts = new Set<number>();

  const polygons: FracturePoint[][] = [
    [
      { x: 0, y: 0 },
      { x: width, y: 0 },
      { x: width, y: height },
      { x: 0, y: height },
    ],
  ];

  // Perform 12 fracture-guided BSP splits -> 13 exact abutting shards covering 100% of screen
  for (let step = 0; step < targetCount - 1; step++) {
    let largestIdx = 0;
    let largestArea = -1;
    for (let i = 0; i < polygons.length; i++) {
      const area = polygonArea(polygons[i]);
      if (area > largestArea) {
        largestArea = area;
        largestIdx = i;
      }
    }

    const poly = polygons[largestIdx];
    const bounds = polygonBounds(poly);
    const bw = bounds.maxX - bounds.minX;
    const bh = bounds.maxY - bounds.minY;
    const longAngle = bw >= bh ? 0 : Math.PI * 0.5;
    const centroid = polygonCentroid(poly);

    let bestSplit: {
      pos: FracturePoint[];
      neg: FracturePoint[];
      cutIdx: number | null;
    } | null = null;
    let bestScore = -Infinity;

    for (let ci = 0; ci < candidates.length; ci++) {
      if (usedCuts.has(ci)) continue;
      const cut = candidates[ci];
      const [pos, neg] = splitPolygonByLine(poly, cut.px, cut.py, cut.nx, cut.ny);
      if (pos.length < 3 || neg.length < 3) continue;

      const a1 = polygonArea(pos);
      const a2 = polygonArea(neg);
      if (a1 < minPieceArea || a2 < minPieceArea) continue;

      const ratio = Math.min(a1, a2) / (a1 + a2);
      if (ratio < 0.21) continue;

      const b1 = polygonBounds(pos);
      const b2 = polygonBounds(neg);
      if (
        Math.min(b1.maxX - b1.minX, b1.maxY - b1.minY) < minDim ||
        Math.min(b2.maxX - b2.minX, b2.maxY - b2.minY) < minDim
      ) {
        continue;
      }

      // Favor cuts crossing the polygon's longer dimension to prevent skinny strips
      const cutDirX = -cut.ny;
      const cutDirY = cut.nx;
      const perpToLong = Math.abs(
        cutDirX * -Math.sin(longAngle) + cutDirY * Math.cos(longAngle),
      );
      const score =
        cut.weight * 1.45 +
        ratio * 2.15 +
        perpToLong * 0.85 +
        random() * 0.22;

      if (score > bestScore) {
        bestScore = score;
        bestSplit = { pos, neg, cutIdx: ci };
      }
    }

    // Guaranteed fallback cut if no fracture line nicely bisects this region
    if (!bestSplit) {
      const baseNormalAngle = bw >= bh ? 0 : Math.PI * 0.5;
      const normalAngle = baseNormalAngle + randomBetween(random, -0.46, 0.46);
      const nx = Math.cos(normalAngle);
      const ny = Math.sin(normalAngle);
      const [pos, neg] = splitPolygonByLine(
        poly,
        centroid.x + randomBetween(random, -10, 10),
        centroid.y + randomBetween(random, -10, 10),
        nx,
        ny,
      );
      if (pos.length >= 3 && neg.length >= 3) {
        bestSplit = { pos, neg, cutIdx: null };
      } else {
        // Strict axis fallback through exact centroid
        const [p2, n2] = splitPolygonByLine(
          poly,
          centroid.x,
          centroid.y,
          bw >= bh ? 1 : 0,
          bw >= bh ? 0 : 1,
        );
        bestSplit = { pos: p2, neg: n2, cutIdx: null };
      }
    }

    if (bestSplit.cutIdx !== null) usedCuts.add(bestSplit.cutIdx);
    polygons.splice(largestIdx, 1, bestSplit.pos, bestSplit.neg);
  }

  // Precompute Skia clip paths + realistic staggered gravitational trajectories
  const diag = Math.hypot(width, height);
  const maxDelay = durationSec * 0.25; // up to ~0.36 s stagger

  const shards: ShatterShard[] = polygons.map((points, id) => {
    const centroid = polygonCentroid(points);
    const bounds = polygonBounds(points);
    let maxRadius = 0;
    for (const p of points) {
      const r = Math.hypot(p.x - centroid.x, p.y - centroid.y);
      if (r > maxRadius) maxRadius = r;
    }

    // Release order: lower shards & shards right at the 4th tap detach first;
    // top-edge shards hang briefly before breaking loose.
    const distFromTap = Math.hypot(
      centroid.x - finalImpact.x,
      centroid.y - finalImpact.y,
    );
    const tapFactor = Math.min(1, distFromTap / (diag * 0.72));
    const heightFactor = 1 - Math.max(0, Math.min(1, centroid.y / height));
    const rawDelay =
      (tapFactor * 0.52 + heightFactor * 0.48) * maxDelay +
      randomBetween(random, -0.035, 0.045);
    const delay = Math.max(0, Math.min(maxDelay, rawDelay));

    // Slight radial impulse away from final tap + gentle horizontal drift
    const dx = centroid.x - finalImpact.x;
    const dy = centroid.y - finalImpact.y;
    const dLen = Math.max(12, Math.hypot(dx, dy));
    const ux = dx / dLen;
    const uy = dy / dLen;

    const sideSign = ux >= 0 ? 1 : -1;
    const vx = ux * randomBetween(random, 24, 92) + randomBetween(random, -22, 22);
    const ax = sideSign * randomBetween(random, 12, 58);

    // Tiny initial pop velocity (some pieces jolt up slightly before gravity wins)
    const vy0 = uy * randomBetween(random, 25, 85) + randomBetween(random, -42, 36);

    // Guarantee every single shard clears well past the bottom edge by progress = 1
    const tauMax = Math.max(0.45, durationSec - delay);
    const requiredFall = (height - bounds.minY) + maxRadius + 96;
    const minGravity =
      (2 * (requiredFall - vy0 * tauMax)) / (tauMax * tauMax);
    const baseGravity = randomBetween(random, 2450, 3150);
    const gravity = Math.max(baseGravity, minGravity * randomBetween(random, 1.06, 1.22));

    // Independent tumbling rotation around shard centroid
    const spinSign =
      Math.abs(ux) > 0.15
        ? ux >= 0
          ? 1
          : -1
        : random() < 0.5
          ? 1
          : -1;
    const omega = spinSign * randomBetween(random, 0.55, 1.85);
    const alphaRot = spinSign * randomBetween(random, 0.25, 1.15);

    return {
      id,
      points,
      path: buildSkiaPath(points),
      cx: centroid.x,
      cy: centroid.y,
      minY: bounds.minY,
      maxRadius,
      delay,
      vx,
      ax,
      vy0,
      gravity,
      omega,
      alphaRot,
    };
  });

  // Sort back-to-front so shards that release first render slightly in front
  shards.sort((a, b) => b.delay - a.delay);

  return {
    width,
    height,
    durationSec,
    shards,
  };
}
