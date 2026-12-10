import { BREAKING_POINT_TUNING } from "./breaking-point-config-v2.1";

export type FracturePoint = { x: number; y: number };
export type FractureKind = "primary" | "secondary" | "chord" | "hairline" | "micro";

export interface FractureStroke {
  id: number;
  kind: FractureKind;
  stage: number;
  points: FracturePoint[];
  intensity: number;
  /** True when the crack ran out of energy inside intact glass (tapers to a needle point). */
  taperEnd: boolean;
  /** Slight cleavage plane tilt (-1..1) so neighboring cracks catch overhead light differently. */
  tilt: number;
  terminatedAtEdge: boolean;
  terminatedAtCrack: boolean;
}

export interface ShardFacet {
  points: FracturePoint[];
  stage: number;
  sheen: number;
  lightAngle: number;
}

export interface JunctionGlint {
  x: number;
  y: number;
  size: number;
  intensity: number;
}

export interface ImpactChip {
  points: FracturePoint[];
  brightness: number;
  frosted: boolean;
}

export interface ImpactDust {
  x: number;
  y: number;
  radius: number;
  alpha: number;
}

export interface FractureImpact {
  x: number;
  y: number;
  radius: number;
  stage: number;
  /** Compact irregular crushed-glass pit outline (screen coordinates). */
  centre: FracturePoint[];
  chips: ImpactChip[];
  dust: ImpactDust[];
  seed: number;
}

export interface OpenTip {
  strokeId: number;
  point: FracturePoint;
  angle: number;
  curvature: number;
  kind: "primary" | "secondary";
  stage: number;
  active: boolean;
}

export interface FractureModel {
  width: number;
  height: number;
  seed: number;
  impacts: FractureImpact[];
  strokes: FractureStroke[];
  shards: ShardFacet[];
  glints: JunctionGlint[];
  openTips: OpenTip[];
  nextStrokeId: number;
  stage: number;
}

export interface ImpactAnchor {
  x: number;
  y: number;
}

type Random = () => number;

interface IndexedSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  strokeId: number;
  kind: FractureKind;
}

interface PrimaryRayRecord {
  stroke: FractureStroke;
  launchAngle: number;
}

interface MutableState {
  width: number;
  height: number;
  strokes: FractureStroke[];
  shards: ShardFacet[];
  glints: JunctionGlint[];
  openTips: OpenTip[];
  segments: IndexedSegment[];
  nextStrokeId: number;
}

const TAU = Math.PI * 2;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const distance = (a: FracturePoint, b: FracturePoint) => Math.hypot(a.x - b.x, a.y - b.y);

function normalizeAngle(a: number) {
  let r = a % TAU;
  if (r < 0) r += TAU;
  return r;
}

function angleDiff(target: number, current: number) {
  let d = (target - current) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

/** Deterministic PRNG (Mulberry32). Identical seed reproduces identical geometry. */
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

function isBlockingKind(kind: FractureKind): boolean {
  return kind === "primary" || kind === "secondary" || kind === "chord";
}

function indexStrokeSegments(segments: IndexedSegment[], stroke: FractureStroke) {
  if (!isBlockingKind(stroke.kind)) return;
  const pts = stroke.points;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    segments.push({
      x1: a.x,
      y1: a.y,
      x2: b.x,
      y2: b.y,
      minX: Math.min(a.x, b.x),
      maxX: Math.max(a.x, b.x),
      minY: Math.min(a.y, b.y),
      maxY: Math.max(a.y, b.y),
      strokeId: stroke.id,
      kind: stroke.kind,
    });
  }
}

function buildSegmentIndex(strokes: FractureStroke[]): IndexedSegment[] {
  const segments: IndexedSegment[] = [];
  for (const stroke of strokes) {
    indexStrokeSegments(segments, stroke);
  }
  return segments;
}

function addStroke(state: MutableState, stroke: FractureStroke): boolean {
  if (state.strokes.length >= BREAKING_POINT_TUNING.generation.maxStrokesTotal) {
    return false;
  }
  if (stroke.points.length < 2) return false;
  state.strokes.push(stroke);
  indexStrokeSegments(state.segments, stroke);
  return true;
}

function findClosestCollision(
  segments: IndexedSegment[],
  ax: number,
  ay: number,
  bx: number,
  by: number,
  ignoreStrokeIds: Set<number>,
  allowChordCross: boolean,
  ignoreOrigin?: { x: number; y: number; radius: number },
): { t: number; x: number; y: number; hitStrokeId: number } | null {
  const rx = bx - ax;
  const ry = by - ay;
  const qMinX = Math.min(ax, bx) - 0.5;
  const qMaxX = Math.max(ax, bx) + 0.5;
  const qMinY = Math.min(ay, by) - 0.5;
  const qMaxY = Math.max(ay, by) + 0.5;

  let best: { t: number; x: number; y: number; hitStrokeId: number } | null = null;
  const ignoreR2 = ignoreOrigin ? ignoreOrigin.radius * ignoreOrigin.radius : 0;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (ignoreStrokeIds.has(seg.strokeId)) continue;
    if (allowChordCross && seg.kind === "chord") continue;
    if (seg.maxX < qMinX || seg.minX > qMaxX || seg.maxY < qMinY || seg.minY > qMaxY) {
      continue;
    }

    const sx = seg.x2 - seg.x1;
    const sy = seg.y2 - seg.y1;
    const denom = rx * sy - ry * sx;
    if (Math.abs(denom) < 1e-7) continue;

    const qpx = seg.x1 - ax;
    const qpy = seg.y1 - ay;
    const t = (qpx * sy - qpy * sx) / denom;
    if (t <= 0.015 || t > 1.0) continue;
    if (best && t >= best.t) continue;

    const u = (qpx * ry - qpy * rx) / denom;
    if (u < -0.01 || u > 1.01) continue;

    const ix = ax + t * rx;
    const iy = ay + t * ry;

    if (ignoreOrigin) {
      const dx = ix - ignoreOrigin.x;
      const dy = iy - ignoreOrigin.y;
      if (dx * dx + dy * dy < ignoreR2) continue;
    }

    best = { t, x: ix, y: iy, hitStrokeId: seg.strokeId };
  }

  return best;
}

function clipToScreenEdge(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  width: number,
  height: number,
): { t: number; x: number; y: number } | null {
  if (bx >= 0 && bx <= width && by >= 0 && by <= height) return null;
  const dx = bx - ax;
  const dy = by - ay;
  let bestT = Infinity;

  const check = (t: number) => {
    if (t <= 0.001 || t > 1.0 || t >= bestT) return;
    const px = ax + t * dx;
    const py = ay + t * dy;
    if (px >= -0.75 && px <= width + 0.75 && py >= -0.75 && py <= height + 0.75) {
      bestT = t;
    }
  };

  if (Math.abs(dx) > 1e-7) {
    check((0 - ax) / dx);
    check((width - ax) / dx);
  }
  if (Math.abs(dy) > 1e-7) {
    check((0 - ay) / dy);
    check((height - ay) / dy);
  }

  if (!Number.isFinite(bestT)) return null;
  return {
    t: bestT,
    x: clamp(ax + bestT * dx, 0, width),
    y: clamp(ay + bestT * dy, 0, height),
  };
}

function rayBoundaryDistance(
  origin: FracturePoint,
  angle: number,
  width: number,
  height: number,
) {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  let best = Infinity;
  if (dx > 0.0001) best = Math.min(best, (width - origin.x) / dx);
  if (dx < -0.0001) best = Math.min(best, (0 - origin.x) / dx);
  if (dy > 0.0001) best = Math.min(best, (height - origin.y) / dy);
  if (dy < -0.0001) best = Math.min(best, (0 - origin.y) / dy);
  return Number.isFinite(best) ? Math.max(0, best) : Math.hypot(width, height);
}

function polylineLength(points: FracturePoint[]) {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += distance(points[i - 1], points[i]);
  return total;
}

function samplePointAtDistance(points: FracturePoint[], targetDist: number): FracturePoint | null {
  let acc = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const segLen = distance(a, b);
    if (acc + segLen >= targetDist && segLen > 1e-5) {
      const f = (targetDist - acc) / segLen;
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
    }
    acc += segLen;
  }
  return null;
}

function extractSubPolyline(
  points: FracturePoint[],
  startDist: number,
  endDist: number,
): FracturePoint[] {
  const out: FracturePoint[] = [];
  const pStart = samplePointAtDistance(points, startDist);
  const pEnd = samplePointAtDistance(points, endDist);
  if (!pStart || !pEnd) return out;
  out.push(pStart);

  let acc = 0;
  for (let i = 1; i < points.length; i++) {
    const segLen = distance(points[i - 1], points[i]);
    acc += segLen;
    if (acc > startDist + 1 && acc < endDist - 1) {
      out.push(points[i]);
    }
  }
  out.push(pEnd);
  return out;
}

function getSegmentTangent(points: FracturePoint[], index: number) {
  const a = points[Math.max(0, index - 1)];
  const b = points[Math.min(points.length - 1, index + 1)];
  return Math.atan2(b.y - a.y, b.x - a.x);
}

function buildImpactPit(
  x: number,
  y: number,
  radius: number,
  stage: number,
  width: number,
  height: number,
  seed: number,
  random: Random,
): FractureImpact {
  const cfg = BREAKING_POINT_TUNING.impact;

  // Compact jagged inner pit outline
  const centre: FracturePoint[] = [];
  const rot = randomBetween(random, 0, TAU);
  for (let i = 0; i < cfg.centreVertexCount; i++) {
    const a = rot + (i / cfg.centreVertexCount) * TAU + randomBetween(random, -0.18, 0.18);
    const r = radius * randomBetween(random, 0.32, 0.76) * (1 + randomBetween(random, -cfg.centreIrregularity, cfg.centreIrregularity));
    centre.push({
      x: clamp(x + Math.cos(a) * r, 0.5, width - 0.5),
      y: clamp(y + Math.sin(a) * r, 0.5, height - 0.5),
    });
  }

  // Overlapping tiny angular crushed-glass chips inside the impact crater
  const chipCount = Math.floor(randomBetween(random, cfg.chipCountMin, cfg.chipCountMax + 1));
  const chips: ImpactChip[] = [];
  for (let i = 0; i < chipCount; i++) {
    const baseAngle = (i / chipCount) * TAU + randomBetween(random, -0.4, 0.4);
    const dist = radius * randomBetween(random, 0.05, 0.72);
    const cx = x + Math.cos(baseAngle) * dist;
    const cy = y + Math.sin(baseAngle) * dist;
    const sides = random() < 0.55 ? 3 : 4;
    const chipR = radius * randomBetween(random, 0.22, 0.58);
    const chipRot = randomBetween(random, 0, TAU);
    const pts: FracturePoint[] = [];
    for (let s = 0; s < sides; s++) {
      const a = chipRot + (s / sides) * TAU + randomBetween(random, -0.35, 0.35);
      const rr = chipR * randomBetween(random, 0.55, 1.25);
      pts.push({
        x: clamp(cx + Math.cos(a) * rr, 0.5, width - 0.5),
        y: clamp(cy + Math.sin(a) * rr, 0.5, height - 0.5),
      });
    }
    chips.push({
      points: pts,
      brightness: randomBetween(random, 0.42, 0.94),
      frosted: i < 3 || random() < 0.48,
    });
  }

  // Fine bright glass powder flecks clustered right around the crater
  const dustCount = Math.floor(randomBetween(random, cfg.dustCountMin, cfg.dustCountMax + 1));
  const dust: ImpactDust[] = [];
  for (let i = 0; i < dustCount; i++) {
    const a = randomBetween(random, 0, TAU);
    const r = radius * Math.pow(random(), 0.7) * randomBetween(random, 0.35, 1.85);
    dust.push({
      x: clamp(x + Math.cos(a) * r, 0.5, width - 0.5),
      y: clamp(y + Math.sin(a) * r, 0.5, height - 0.5),
      radius: randomBetween(random, 0.32, 0.95),
      alpha: randomBetween(random, 0.38, 0.92),
    });
  }

  return { x, y, radius, stage, centre, chips, dust, seed };
}

interface TraceOptions {
  start: FracturePoint;
  angle: number;
  maxLength: number;
  curvature: number;
  kind: FractureKind;
  stage: number;
  intensity: number;
  ignoreStrokeIds: Set<number>;
  ignoreOrigin?: { x: number; y: number; radius: number };
  allowBifurcation?: boolean;
  bifurcateChance?: number;
  registerOpenTip?: boolean;
  allowChordCross?: boolean;
}

interface TraceResult {
  stroke: FractureStroke | null;
  bifurcation?: {
    point: FracturePoint;
    angle: number;
    curvature: number;
    remainingLength: number;
    parentId: number;
  };
}

/**
 * Propagates a realistic tempered-glass fracture segment-by-segment:
 * - Smooth sweeping curvature + occasional sharp stress kinks
 * - Gentle perpendicular pull near free screen boundaries
 * - Exact T-junction termination on older structural cracks (never crosses them)
 * - Optional high-velocity Y-bifurcation split
 */
function traceOrganicCrack(
  state: MutableState,
  random: Random,
  opts: TraceOptions,
): TraceResult {
  const gen = BREAKING_POINT_TUNING.generation;
  const maxPts = BREAKING_POINT_TUNING.limits.maxPointsPerStroke;
  const strokeId = state.nextStrokeId++;
  const { width, height } = state;
  const edgePullDist = Math.min(width, height) * gen.edgePullDistanceRatio;

  const points: FracturePoint[] = [{ x: opts.start.x, y: opts.start.y }];
  let cur = { x: opts.start.x, y: opts.start.y };
  let angle = opts.angle;
  let curvature = opts.curvature;
  let traveled = 0;
  let terminatedAtEdge = false;
  let terminatedAtCrack = false;
  let bifurcation: TraceResult["bifurcation"] | undefined;
  let hasBifurcated = false;

  for (let step = 0; step < maxPts - 1 && traveled < opts.maxLength; step++) {
    // Shorter segments near origin for sharp angular geometry, sweeping runs further out
    const distT = clamp(traveled / 140, 0, 1);
    const baseStep = gen.stepNearPx + (gen.stepFarPx - gen.stepNearPx) * distT;
    const stepLen = Math.min(
      opts.maxLength - traveled,
      baseStep * randomBetween(random, 0.78, 1.24),
    );
    if (stepLen < 2.2) break;

    // 1. Smooth sweeping glass arc
    angle += curvature * (stepLen / 100);

    // 2. Occasional decisive stress kink (changes heading & gently shifts curvature)
    if (step > 0 && random() < gen.kinkChance) {
      const kinkSign = random() < 0.5 ? 1 : -1;
      angle += kinkSign * randomBetween(random, gen.kinkMin, gen.kinkMax);
      curvature = clamp(
        curvature * randomBetween(random, 0.55, 1.15) + kinkSign * randomBetween(random, 0.02, 0.08),
        -gen.curvatureMax * 1.25,
        gen.curvatureMax * 1.25,
      );
    }

    // 3. Free-edge stress alignment (approaching cracks gently bend toward screen bezel)
    const dLeft = cur.x;
    const dRight = width - cur.x;
    const dTop = cur.y;
    const dBottom = height - cur.y;
    const minEdge = Math.min(dLeft, dRight, dTop, dBottom);
    if (minEdge < edgePullDist && traveled > 30) {
      let edgeNormal = angle;
      if (minEdge === dLeft && Math.cos(angle) < -0.25) edgeNormal = Math.PI;
      else if (minEdge === dRight && Math.cos(angle) > 0.25) edgeNormal = 0;
      else if (minEdge === dTop && Math.sin(angle) < -0.25) edgeNormal = -Math.PI / 2;
      else if (minEdge === dBottom && Math.sin(angle) > 0.25) edgeNormal = Math.PI / 2;

      const proximity = 1 - minEdge / edgePullDist;
      angle += angleDiff(edgeNormal, angle) * gen.edgePullStrength * proximity;
    }

    const rawX = cur.x + Math.cos(angle) * stepLen;
    const rawY = cur.y + Math.sin(angle) * stepLen;

    const edgeHit = clipToScreenEdge(cur.x, cur.y, rawX, rawY, width, height);
    const crackHit = findClosestCollision(
      state.segments,
      cur.x,
      cur.y,
      rawX,
      rawY,
      opts.ignoreStrokeIds,
      opts.allowChordCross ?? false,
      opts.ignoreOrigin,
    );

    if (crackHit && (!edgeHit || crackHit.t <= edgeHit.t)) {
      const hitPt = { x: crackHit.x, y: crackHit.y };
      if (distance(cur, hitPt) >= 1.2) points.push(hitPt);
      terminatedAtCrack = true;
      state.glints.push({
        x: hitPt.x,
        y: hitPt.y,
        size: opts.kind === "primary" ? randomBetween(random, 0.8, 1.35) : randomBetween(random, 0.55, 0.95),
        intensity: randomBetween(random, 0.5, 0.88),
      });
      break;
    }

    if (edgeHit) {
      const edgePt = { x: edgeHit.x, y: edgeHit.y };
      if (distance(cur, edgePt) >= 1.0) points.push(edgePt);
      terminatedAtEdge = true;
      break;
    }

    const nextPt = { x: rawX, y: rawY };
    points.push(nextPt);
    traveled += stepLen;
    cur = nextPt;

    // 4. High-velocity Y-bifurcation check
    if (
      opts.allowBifurcation &&
      !hasBifurcated &&
      traveled >= gen.bifurcateMinDist &&
      opts.maxLength - traveled > 55 &&
      random() < (opts.bifurcateChance ?? 0.28) * 0.35
    ) {
      hasBifurcated = true;
      const side = random() < 0.5 ? 1 : -1;
      const splitAngle = randomBetween(random, gen.bifurcateAngleMin, gen.bifurcateAngleMax);
      // Deflect main crack slightly opposite to preserve natural Y-symmetry
      angle -= side * splitAngle * randomBetween(random, 0.22, 0.38);
      curvature = clamp(-side * randomBetween(random, 0.04, gen.curvatureMax * 0.75), -gen.curvatureMax, gen.curvatureMax);

      bifurcation = {
        point: { ...cur },
        angle: angle + side * splitAngle,
        curvature: side * randomBetween(random, 0.05, gen.curvatureMax * 0.95),
        remainingLength: (opts.maxLength - traveled) * randomBetween(random, 0.65, 1.15),
        parentId: strokeId,
      };
      state.glints.push({
        x: cur.x,
        y: cur.y,
        size: randomBetween(random, 0.75, 1.25),
        intensity: randomBetween(random, 0.55, 0.9),
      });
    }
  }

  if (points.length < 2 || polylineLength(points) < 4) {
    return { stroke: null };
  }

  const taperEnd = !terminatedAtEdge && !terminatedAtCrack;
  const stroke: FractureStroke = {
    id: strokeId,
    kind: opts.kind,
    stage: opts.stage,
    points,
    intensity: opts.intensity,
    taperEnd,
    tilt: randomBetween(random, -1, 1),
    terminatedAtEdge,
    terminatedAtCrack,
  };

  if (!addStroke(state, stroke)) {
    return { stroke: null };
  }

  if (
    opts.registerOpenTip &&
    taperEnd &&
    (opts.kind === "primary" || opts.kind === "secondary")
  ) {
    const tip = points[points.length - 1];
    state.openTips.push({
      strokeId: stroke.id,
      point: { x: tip.x, y: tip.y },
      angle,
      curvature,
      kind: opts.kind,
      stage: opts.stage,
      active: true,
    });
  }

  return { stroke, bifurcation };
}

/**
 * Connects adjacent primary rays around an impact with staggered angular chords,
 * building authentic interlocking trapezoidal/triangular shards + subtle tilted-pane sheens.
 */
function buildImpactShardWeb(
  state: MutableState,
  impact: FractureImpact,
  rays: PrimaryRayRecord[],
  stage: number,
  random: Random,
) {
  if (rays.length < 2) return;
  const gen = BREAKING_POINT_TUNING.generation;
  const app = BREAKING_POINT_TUNING.appearance;

  const sorted = [...rays].sort(
    (a, b) => normalizeAngle(a.launchAngle) - normalizeAngle(b.launchAngle),
  );

  for (let i = 0; i < sorted.length; i++) {
    const rA = sorted[i];
    const rB = sorted[(i + 1) % sorted.length];
    let gap = normalizeAngle(rB.launchAngle) - normalizeAngle(rA.launchAngle);
    if (gap <= 0) gap += TAU;
    if (gap > gen.chordMaxGapRad) continue;

    const lenA = polylineLength(rA.stroke.points);
    const lenB = polylineLength(rB.stroke.points);
    const minLen = Math.min(lenA, lenB);

    // Build 1–3 staggered concentric bridge distances between this pair of rays
    const tierTargets: { dA: number; dB: number; prob: number; allowSheen: boolean }[] = [
      {
        dA: impact.radius * randomBetween(random, gen.collarRadiusMin, gen.collarRadiusMax),
        dB: impact.radius * randomBetween(random, gen.collarRadiusMin, gen.collarRadiusMax),
        prob: 0.86,
        allowSheen: true,
      },
      {
        dA: impact.radius * randomBetween(random, gen.innerWebRadiusMin, gen.innerWebRadiusMax),
        dB: impact.radius * randomBetween(random, gen.innerWebRadiusMin, gen.innerWebRadiusMax),
        prob: stage === 1 ? 0.45 : 0.64,
        allowSheen: true,
      },
    ];

    if (stage >= 2 || random() < 0.25) {
      tierTargets.push({
        dA: randomBetween(random, gen.outerBridgeMinPx, gen.outerBridgeMaxPx),
        dB: randomBetween(random, gen.outerBridgeMinPx, gen.outerBridgeMaxPx),
        prob: stage === 3 ? 0.56 : 0.38,
        allowSheen: stage >= 2,
      });
    }

    let prevDistA = 0;
    let prevDistB = 0;
    let prevChordPts: FracturePoint[] | null = null;

    for (const tier of tierTargets) {
      if (tier.dA >= minLen * 0.92 || tier.dB >= minLen * 0.92) break;
      if (tier.dA <= prevDistA + 8 || tier.dB <= prevDistB + 8) continue;
      if (random() > tier.prob) continue;

      const pA = samplePointAtDistance(rA.stroke.points, tier.dA);
      const pB = samplePointAtDistance(rB.stroke.points, tier.dB);
      if (!pA || !pB) continue;

      const span = distance(pA, pB);
      if (span < 6 || span > Math.min(state.width, state.height) * 0.45) continue;

      // Build a 2- or 3-segment angular chord (never a smooth circular arc)
      const dx = pB.x - pA.x;
      const dy = pB.y - pA.y;
      const nx = -dy / span;
      const ny = dx / span;
      const segs = span > 36 ? 3 : 2;
      const candidatePts: FracturePoint[] = [pA];
      for (let s = 1; s < segs; s++) {
        const t = s / segs;
        const bow = randomBetween(random, -0.14, 0.14) * span;
        candidatePts.push({
          x: clamp(pA.x + dx * t + nx * bow, 0.5, state.width - 0.5),
          y: clamp(pA.y + dy * t + ny * bow, 0.5, state.height - 0.5),
        });
      }
      candidatePts.push(pB);

      // Check T-junctions against unrelated structural cracks so chords never cross older cracks
      const ignore = new Set<number>([rA.stroke.id, rB.stroke.id]);
      const finalPts: FracturePoint[] = [candidatePts[0]];
      let cleanlyReachedB = true;
      for (let s = 1; s < candidatePts.length; s++) {
        const a = candidatePts[s - 1];
        const b = candidatePts[s];
        const hit = findClosestCollision(state.segments, a.x, a.y, b.x, b.y, ignore, false);
        if (hit) {
          finalPts.push({ x: hit.x, y: hit.y });
          cleanlyReachedB = false;
          state.glints.push({
            x: hit.x,
            y: hit.y,
            size: randomBetween(random, 0.5, 0.85),
            intensity: randomBetween(random, 0.45, 0.78),
          });
          break;
        }
        finalPts.push(b);
      }

      if (finalPts.length < 2) continue;
      const chordStroke: FractureStroke = {
        id: state.nextStrokeId++,
        kind: "chord",
        stage,
        points: finalPts,
        intensity: randomBetween(random, 0.54, 0.88),
        taperEnd: false,
        tilt: randomBetween(random, -1, 1),
        terminatedAtEdge: false,
        terminatedAtCrack: true,
      };
      if (!addStroke(state, chordStroke)) return;

      // If chord cleanly bridged Ray A -> Ray B, we have a closed polygonal glass shard!
      if (cleanlyReachedB && tier.allowSheen && random() < gen.shardSheenChance) {
        const poly: FracturePoint[] = [];
        if (prevChordPts && prevDistA > 0 && prevDistB > 0) {
          const edgeA = extractSubPolyline(rA.stroke.points, prevDistA, tier.dA);
          const edgeB = extractSubPolyline(rB.stroke.points, prevDistB, tier.dB).reverse();
          poly.push(...edgeA, ...finalPts.slice(1), ...edgeB.slice(1), ...[...prevChordPts].reverse().slice(1, -1));
        } else {
          // Inner wedge between impact pit and Ring 0 collar
          const edgeA = extractSubPolyline(rA.stroke.points, 0, tier.dA);
          const edgeB = extractSubPolyline(rB.stroke.points, 0, tier.dB).reverse();
          poly.push(...edgeA, ...finalPts.slice(1), ...edgeB.slice(1));
        }
        if (poly.length >= 3) {
          state.shards.push({
            points: poly,
            stage,
            sheen: randomBetween(random, app.shardSheenMin, app.shardSheenMax),
            lightAngle: randomBetween(random, 0, TAU),
          });
        }
      }

      if (cleanlyReachedB) {
        prevDistA = tier.dA;
        prevDistB = tier.dB;
        prevChordPts = finalPts;
      }
    }
  }
}

function addCraterMicroSplinters(
  state: MutableState,
  impact: FractureImpact,
  count: number,
  stage: number,
  random: Random,
) {
  for (let i = 0; i < count; i++) {
    const angle = randomBetween(random, 0, TAU);
    const startR = impact.radius * randomBetween(random, 0.25, 0.85);
    const len = impact.radius * randomBetween(random, 0.75, 2.35);
    const start = {
      x: clamp(impact.x + Math.cos(angle) * startR, 1, state.width - 1),
      y: clamp(impact.y + Math.sin(angle) * startR, 1, state.height - 1),
    };
    const endRawX = start.x + Math.cos(angle + randomBetween(random, -0.18, 0.18)) * len;
    const endRawY = start.y + Math.sin(angle + randomBetween(random, -0.18, 0.18)) * len;
    const mid = {
      x: clamp((start.x + endRawX) * 0.5 + randomBetween(random, -2.2, 2.2), 0.5, state.width - 0.5),
      y: clamp((start.y + endRawY) * 0.5 + randomBetween(random, -2.2, 2.2), 0.5, state.height - 0.5),
    };
    const end = {
      x: clamp(endRawX, 0.5, state.width - 0.5),
      y: clamp(endRawY, 0.5, state.height - 0.5),
    };

    const stroke: FractureStroke = {
      id: state.nextStrokeId++,
      kind: "micro",
      stage,
      points: [start, mid, end],
      intensity: randomBetween(random, 0.48, 0.90),
      taperEnd: true,
      tilt: randomBetween(random, -1, 1),
      terminatedAtEdge: false,
      terminatedAtCrack: false,
    };
    addStroke(state, stroke);
  }
}

function addHairlineOffshoots(
  state: MutableState,
  parentStrokes: FractureStroke[],
  stage: number,
  random: Random,
) {
  const gen = BREAKING_POINT_TUNING.generation;
  for (const parent of parentStrokes) {
    if (parent.points.length < 4) continue;
    if (random() > gen.hairlineChance) continue;

    const idx = Math.floor(randomBetween(random, 1, parent.points.length - 1));
    const baseAngle = getSegmentTangent(parent.points, idx);
    const side = random() < 0.5 ? 1 : -1;
    const launchAngle = baseAngle + side * randomBetween(random, 0.45, 1.15);
    const len = randomBetween(random, 16, 48);

    traceOrganicCrack(state, random, {
      start: parent.points[idx],
      angle: launchAngle,
      maxLength: len,
      curvature: side * randomBetween(random, 0.05, 0.18),
      kind: "hairline",
      stage,
      intensity: randomBetween(random, 0.32, 0.65),
      ignoreStrokeIds: new Set([parent.id]),
      allowBifurcation: false,
      registerOpenTip: false,
    });
  }
}

/**
 * Shockwave re-propagation: when Tap 2 or Tap 3 lands, earlier unfinished cracks
 * wake up and surge further across the glass, physically integrating the stages.
 */
function extendPreviousOpenTips(
  state: MutableState,
  newImpact: FractureImpact,
  stage: number,
  random: Random,
) {
  const gen = BREAKING_POINT_TUNING.generation;
  const activeTips = state.openTips.filter((t) => t.active);
  if (activeTips.length === 0) return;

  // Stage 2 wakes tips closest to the new impact first; Stage 3 wakes all remaining tips
  activeTips.sort(
    (a, b) => distance(a.point, newImpact) - distance(b.point, newImpact),
  );
  const count = stage === 2
    ? Math.min(activeTips.length, gen.stage2TipExtensions)
    : activeTips.length;

  const diag = Math.hypot(state.width, state.height);

  for (let i = 0; i < count; i++) {
    const tip = activeTips[i];
    tip.active = false;

    const toEdge = rayBoundaryDistance(tip.point, tip.angle, state.width, state.height);
    const runToEdge = stage >= 3 || i < 2;
    const extLen = runToEdge
      ? Math.max(toEdge * 1.25, diag * 0.55)
      : randomBetween(random, diag * 0.16, diag * 0.34);

    // Subtle kink right where the stalled crack resumes under the new shockwave
    const resumeAngle = tip.angle + randomBetween(random, -0.18, 0.18);
    const res = traceOrganicCrack(state, random, {
      start: tip.point,
      angle: resumeAngle,
      maxLength: extLen,
      curvature: tip.curvature * randomBetween(random, 0.7, 1.3),
      kind: tip.kind,
      stage,
      intensity: randomBetween(random, 0.70, 0.94),
      ignoreStrokeIds: new Set([tip.strokeId]),
      allowBifurcation: true,
      bifurcateChance: stage === 2 ? gen.bifurcateChanceStage2 : gen.bifurcateChanceStage3,
      registerOpenTip: stage < 3,
      allowChordCross: tip.kind === "primary",
    });

    if (res.bifurcation) {
      traceOrganicCrack(state, random, {
        start: res.bifurcation.point,
        angle: res.bifurcation.angle,
        maxLength: res.bifurcation.remainingLength,
        curvature: res.bifurcation.curvature,
        kind: "secondary",
        stage,
        intensity: randomBetween(random, 0.58, 0.85),
        ignoreStrokeIds: new Set([res.bifurcation.parentId, tip.strokeId]),
        allowBifurcation: false,
        registerOpenTip: stage < 3,
      });
    }
  }
}

/**
 * Launches targeted structural stress cracks linking a new impact site
 * into the nearest earlier impact's fracture network (terminating cleanly on T-junctions).
 */
function addImpactStressBridges(
  state: MutableState,
  newImpact: FractureImpact,
  previousImpacts: FractureImpact[],
  stage: number,
  random: Random,
) {
  if (previousImpacts.length === 0) return;
  const gen = BREAKING_POINT_TUNING.generation;
  const bridgeCount = stage === 2 ? gen.stage2BridgeCount : gen.stage3BridgeCount;

  const sortedPrev = [...previousImpacts].sort(
    (a, b) => distance(a, newImpact) - distance(b, newImpact),
  );

  for (let i = 0; i < bridgeCount; i++) {
    const target = sortedPrev[i % sortedPrev.length];
    const dist = distance(newImpact, target);
    if (dist < newImpact.radius * 2.2) continue;

    const baseAngle = Math.atan2(target.y - newImpact.y, target.x - newImpact.x);
    const spread = i === 0 ? randomBetween(random, -0.14, 0.14) : (random() < 0.5 ? 1 : -1) * randomBetween(random, 0.16, 0.34);
    const angle = baseAngle + spread;
    const startOffset = newImpact.radius * randomBetween(random, 0.45, 0.78);
    const start = {
      x: clamp(newImpact.x + Math.cos(angle) * startOffset, 1, state.width - 1),
      y: clamp(newImpact.y + Math.sin(angle) * startOffset, 1, state.height - 1),
    };

    traceOrganicCrack(state, random, {
      start,
      angle,
      maxLength: dist * 1.15,
      curvature: randomBetween(random, -0.16, 0.16),
      kind: "primary",
      stage,
      intensity: randomBetween(random, 0.72, 0.96),
      ignoreStrokeIds: new Set(),
      ignoreOrigin: { x: newImpact.x, y: newImpact.y, radius: newImpact.radius * 1.05 },
      allowBifurcation: false,
      registerOpenTip: false,
      allowChordCross: false,
    });
  }
}

/**
 * Stage 3 full-screen pane division: launches sweeping cross-fractures off existing
 * primary cracks into the quietest open glass regions (top/bottom of tall screens),
 * creating large, authentic broken glass plates without radial starburst clutter.
 */
function addStage3CrossPaneFractures(
  state: MutableState,
  random: Random,
) {
  const gen = BREAKING_POINT_TUNING.generation;
  const primaries = state.strokes.filter(
    (s) => s.kind === "primary" && s.points.length >= 4,
  );
  if (primaries.length === 0) return;

  const diag = Math.hypot(state.width, state.height);
  const candidates: { stroke: FractureStroke; ptIdx: number; score: number }[] = [];

  // Prefer launching cross-fractures from outer segments (upper/lower screen regions)
  for (const s of primaries) {
    for (let idx = 2; idx < s.points.length - 1; idx++) {
      const pt = s.points[idx];
      // Bias slightly toward upper & lower expanses away from the crowded impact band
      const yDistFromMid = Math.abs(pt.y - state.height * 0.42) / state.height;
      candidates.push({ stroke: s, ptIdx: idx, score: yDistFromMid + random() * 0.55 });
    }
  }
  candidates.sort((a, b) => b.score - a.score);

  let spawned = 0;
  const usedPoints: FracturePoint[] = [];

  for (const cand of candidates) {
    if (spawned >= gen.stage3CrossPaneCount) break;
    const pt = cand.stroke.points[cand.ptIdx];
    if (usedPoints.some((u) => distance(u, pt) < 42)) continue;

    const tangent = getSegmentTangent(cand.stroke.points, cand.ptIdx);
    const side = random() < 0.5 ? 1 : -1;
    // Cross-fractures leave existing cracks roughly perpendicular (58°–105°)
    const launchAngle = tangent + side * randomBetween(random, 1.0, 1.82);

    const res = traceOrganicCrack(state, random, {
      start: pt,
      angle: launchAngle,
      maxLength: diag * randomBetween(random, 0.35, 0.75),
      curvature: randomBetween(random, -gen.curvatureMax * 0.85, gen.curvatureMax * 0.85),
      kind: "secondary",
      stage: 3,
      intensity: randomBetween(random, 0.58, 0.86),
      ignoreStrokeIds: new Set([cand.stroke.id]),
      allowBifurcation: false,
      registerOpenTip: false,
    });

    if (res.stroke && polylineLength(res.stroke.points) > 28) {
      usedPoints.push(pt);
      spawned++;
    }
  }
}

function runImpactStage(
  state: MutableState,
  anchor: ImpactAnchor,
  stage: number,
  seed: number,
  previousImpacts: FractureImpact[],
): FractureImpact {
  const random = createRandom(seed);
  const gen = BREAKING_POINT_TUNING.generation;
  const impCfg = BREAKING_POINT_TUNING.impact;
  const { width, height } = state;
  const shortSide = Math.min(width, height);
  const diag = Math.hypot(width, height);

  const radius = clamp(
    shortSide * impCfg.radiusRatio * (stage === 3 ? 1.12 : stage === 2 ? 1.04 : 0.96),
    impCfg.minimumRadius,
    impCfg.maximumRadius,
  );
  const ix = clamp(anchor.x, 4, width - 4);
  const iy = clamp(anchor.y, 4, height - 4);
  const impact = buildImpactPit(ix, iy, radius, stage, width, height, seed, random);

  // 1. Cross-stage shockwave: wake up earlier open cracks & bridge to earlier impacts
  if (stage >= 2) {
    extendPreviousOpenTips(state, impact, stage, random);
    addImpactStressBridges(state, impact, previousImpacts, stage, random);
  }

  // 2. Launch primary sweeping fractures from the new impact point
  const rayCount = stage === 1
    ? gen.primaryRaysStage1
    : stage === 2
      ? gen.primaryRaysStage2
      : gen.primaryRaysStage3;
  const edgeRunnerCount = stage === 1
    ? gen.stage1EdgeRunners
    : stage === 2
      ? gen.stage2EdgeRunners
      : gen.stage3EdgeRunners;
  const bifurcateChance = stage === 1
    ? gen.bifurcateChanceStage1
    : stage === 2
      ? gen.bifurcateChanceStage2
      : gen.bifurcateChanceStage3;

  // Uneven angular spacing (realistic stress axes, never an evenly-spaced wheel)
  const weights = Array.from({ length: rayCount }, () => randomBetween(random, 0.36, 1.85));
  const weightSum = weights.reduce((a, b) => a + b, 0);
  let cursorAngle = randomBetween(random, 0, TAU);

  // Spread edge-runners across distinct sectors instead of bunching them together
  const edgeRunnerSet = new Set<number>();
  const stride = Math.max(1, Math.floor(rayCount / Math.max(1, edgeRunnerCount)));
  let offset = Math.floor(random() * rayCount);
  while (edgeRunnerSet.size < Math.min(rayCount, edgeRunnerCount)) {
    edgeRunnerSet.add(offset % rayCount);
    offset += stride + (random() < 0.4 ? 1 : 0);
  }

  const primaryRays: PrimaryRayRecord[] = [];
  const stagePrimaryStrokes: FractureStroke[] = [];
  const ignoreOwnOrigin = { x: impact.x, y: impact.y, radius: impact.radius * 1.15 };

  for (let i = 0; i < rayCount; i++) {
    const launchAngle = cursorAngle + randomBetween(random, -0.16, 0.16);
    cursorAngle += (weights[i] / weightSum) * TAU;

    const toEdge = rayBoundaryDistance(impact, launchAngle, width, height);
    const isEdgeRunner = edgeRunnerSet.has(i);
    let maxLength: number;
    if (isEdgeRunner) {
      maxLength = toEdge * 1.35 + 40;
    } else if (stage === 1) {
      maxLength = Math.min(toEdge * 0.92, shortSide * randomBetween(random, 0.22, 0.56));
    } else if (stage === 2) {
      maxLength = Math.min(toEdge * 0.95, diag * randomBetween(random, 0.24, 0.52));
    } else {
      maxLength = Math.min(toEdge * 1.1, diag * randomBetween(random, 0.34, 0.72));
    }

    const startOffset = impact.radius * randomBetween(random, 0.32, 0.68);
    const start = {
      x: clamp(impact.x + Math.cos(launchAngle) * startOffset, 1, width - 1),
      y: clamp(impact.y + Math.sin(launchAngle) * startOffset, 1, height - 1),
    };
    const curvature = randomBetween(random, -gen.curvatureMax, gen.curvatureMax);

    const res = traceOrganicCrack(state, random, {
      start,
      angle: launchAngle,
      maxLength,
      curvature,
      kind: "primary",
      stage,
      intensity: isEdgeRunner ? randomBetween(random, 0.80, 1.0) : randomBetween(random, 0.64, 0.90),
      ignoreStrokeIds: new Set(),
      ignoreOrigin: ignoreOwnOrigin,
      allowBifurcation: true,
      bifurcateChance,
      registerOpenTip: stage < 3,
      allowChordCross: true,
    });

    if (res.stroke) {
      primaryRays.push({ stroke: res.stroke, launchAngle });
      stagePrimaryStrokes.push(res.stroke);

      if (res.bifurcation) {
        const b = res.bifurcation;
        const daughter = traceOrganicCrack(state, random, {
          start: b.point,
          angle: b.angle,
          maxLength: b.remainingLength,
          curvature: b.curvature,
          kind: stage >= 3 && random() < 0.45 ? "primary" : "secondary",
          stage,
          intensity: randomBetween(random, 0.60, 0.88),
          ignoreStrokeIds: new Set([b.parentId]),
          allowBifurcation: false,
          registerOpenTip: stage < 3,
        });
        if (daughter.stroke) stagePrimaryStrokes.push(daughter.stroke);
      }
    }
  }

  // 3. Interlocking angular chord bridges & closed shard facets around the new impact
  buildImpactShardWeb(state, impact, primaryRays, stage, random);

  // 4. Stage 3 structural cross-pane fractures across open glass regions
  if (stage >= 3) {
    addStage3CrossPaneFractures(state, random);
    // Shockwave also adds a couple crisp micro-splinters at earlier impact craters
    for (const oldImp of previousImpacts) {
      addCraterMicroSplinters(state, oldImp, gen.stage3OldImpactShockSplinters, stage, random);
    }
  }

  // 5. Dense local crater micro-splinters + delicate hairline stress offshoots
  const microCount = Math.floor(
    randomBetween(random, impCfg.microSplinterMin, impCfg.microSplinterMax + 1),
  );
  addCraterMicroSplinters(state, impact, microCount, stage, random);
  addHairlineOffshoots(state, stagePrimaryStrokes, stage, random);

  return impact;
}

/** Creates Stage 1 of a deterministic tempered-glass fracture network. */
export function createFractureModel(
  width: number,
  height: number,
  anchor: ImpactAnchor,
  seed = BREAKING_POINT_TUNING.sequence.fixedSeed ?? Math.floor(Math.random() * 0x7fffffff),
): FractureModel {
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);

  const state: MutableState = {
    width: safeWidth,
    height: safeHeight,
    strokes: [],
    shards: [],
    glints: [],
    openTips: [],
    segments: [],
    nextStrokeId: 1,
  };

  const firstImpact = runImpactStage(state, anchor, 1, seed, []);

  return {
    width: safeWidth,
    height: safeHeight,
    seed,
    impacts: [firstImpact],
    strokes: state.strokes,
    shards: state.shards,
    glints: state.glints,
    openTips: state.openTips,
    nextStrokeId: state.nextStrokeId,
    stage: 1,
  };
}

/**
 * Extends an existing fracture graph with the next impact stage.
 * Previous impact geometry is never regenerated or shifted; new cracks
 * T-junction cleanly into old cracks and wake stalled fracture tips.
 */
export function extendFractureModel(
  current: FractureModel,
  anchor: ImpactAnchor,
): FractureModel {
  if (current.stage >= BREAKING_POINT_TUNING.sequence.maxImpactStages) {
    return current;
  }

  const nextStage = current.stage + 1;
  const nextSeed = (current.seed + Math.imul(nextStage, 0x45d9f3b)) >>> 0;

  const state: MutableState = {
    width: current.width,
    height: current.height,
    strokes: [...current.strokes],
    shards: [...current.shards],
    glints: [...current.glints],
    openTips: current.openTips.map((t) => ({ ...t })),
    segments: buildSegmentIndex(current.strokes),
    nextStrokeId: current.nextStrokeId,
  };

  const nextImpact = runImpactStage(state, anchor, nextStage, nextSeed, current.impacts);

  return {
    ...current,
    impacts: [...current.impacts, nextImpact].slice(0, BREAKING_POINT_TUNING.limits.maxImpacts),
    strokes: state.strokes,
    shards: state.shards,
    glints: state.glints,
    openTips: state.openTips,
    nextStrokeId: state.nextStrokeId,
    stage: nextStage,
  };
}
