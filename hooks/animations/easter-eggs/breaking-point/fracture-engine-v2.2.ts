import { BREAKING_POINT_TUNING } from "./breaking-point-config-v2.2";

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

interface CollisionHit {
  t: number;
  u: number;
  x: number;
  y: number;
  hitStrokeId: number;
  hitKind: FractureKind;
  seg: IndexedSegment;
}

interface StepOverCandidate {
  point: FracturePoint;
  angle: number;
  curvature: number;
  remainingLength: number;
  hitStrokeId: number;
  hopsRemaining: number;
}

interface TrappedHit {
  x: number;
  y: number;
  segDirX: number;
  segDirY: number;
  incomingAngle: number;
  hitStrokeId: number;
}

interface PrimaryRayRecord {
  stroke: FractureStroke;
  launchAngle: number;
  trapped: boolean;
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
  stepOversRemaining: number;
  trappedHits: TrappedHit[];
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
): CollisionHit | null {
  const rx = bx - ax;
  const ry = by - ay;
  const qMinX = Math.min(ax, bx) - 0.5;
  const qMaxX = Math.max(ax, bx) + 0.5;
  const qMinY = Math.min(ay, by) - 0.5;
  const qMaxY = Math.max(ay, by) + 0.5;

  let best: CollisionHit | null = null;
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

    best = {
      t,
      u,
      x: ix,
      y: iy,
      hitStrokeId: seg.strokeId,
      hitKind: seg.kind,
      seg,
    };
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
  /** Remaining laminated-glass step-over hops allowed for this crack front. */
  stepOverHops?: number;
  /** Record short-distance hits against older walls for local trapped-wedge spalling. */
  recordTrappedHit?: boolean;
}

interface TraceResult {
  stroke: FractureStroke | null;
  traveled: number;
  bifurcation?: {
    point: FracturePoint;
    angle: number;
    curvature: number;
    remainingLength: number;
    parentId: number;
  };
  stepOver?: StepOverCandidate;
}

/**
 * Propagates a realistic laminated tempered-glass fracture segment-by-segment:
 * - Smooth sweeping curvature + occasional sharp stress kinks
 * - Gentle perpendicular pull near free screen boundaries
 * - Exact T-junction termination on older structural cracks (never crosses them)
 * - Optional laminated en-echelon step-over nucleation on the far side of a steeply hit seam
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
  let stepOver: StepOverCandidate | undefined;
  let hasBifurcated = false;

  for (let step = 0; step < maxPts - 1 && traveled < opts.maxLength; step++) {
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

    // 3. Free-edge stress alignment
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
      const hitDist = distance(cur, hitPt);
      if (hitDist >= 1.2) {
        points.push(hitPt);
        traveled += hitDist;
      }
      terminatedAtCrack = true;
      state.glints.push({
        x: hitPt.x,
        y: hitPt.y,
        size: opts.kind === "primary" ? randomBetween(random, 0.8, 1.35) : randomBetween(random, 0.55, 0.95),
        intensity: randomBetween(random, 0.5, 0.88),
      });

      const segDx = crackHit.seg.x2 - crackHit.seg.x1;
      const segDy = crackHit.seg.y2 - crackHit.seg.y1;
      const segLen = Math.hypot(segDx, segDy);
      if (segLen > 1e-4) {
        const ux = segDx / segLen;
        const uy = segDy / segLen;
        const rayDx = Math.cos(angle);
        const rayDy = Math.sin(angle);
        const sinIncidence = Math.abs(rayDx * uy - rayDy * ux);

        // Record short trapped-wedge hits so we can flake off tiny wall spalls
        if (
          opts.recordTrappedHit &&
          opts.stage >= 2 &&
          traveled < gen.trappedRayThresholdPx &&
          crackHit.hitKind !== "chord"
        ) {
          state.trappedHits.push({
            x: hitPt.x,
            y: hitPt.y,
            segDirX: ux,
            segDirY: uy,
            incomingAngle: angle,
            hitStrokeId: crackHit.hitStrokeId,
          });
        }

        // Laminated-glass en-echelon step-over: shockwave jumps the adhesive-bonded seam
        // laterally by 5.5–14 dp and nucleates a continuation crack on the far side.
        const hops = opts.stepOverHops ?? 0;
        const remainingEnergy = opts.maxLength - traveled;
        const stepOverChance = opts.stage === 2 ? gen.stepOverChanceStage2 : gen.stepOverChanceStage3;
        if (
          hops > 0 &&
          state.stepOversRemaining > 0 &&
          opts.stage >= 2 &&
          remainingEnergy > 48 &&
          sinIncidence >= gen.stepOverMinSinAngle &&
          random() < stepOverChance
        ) {
          const lateralSign = random() < 0.5 ? 1 : -1;
          const lateralShift = randomBetween(random, gen.stepOverLateralMin, gen.stepOverLateralMax);
          // Clamp lateral slide along the hit segment so the new crack genuinely nucleates on the seam
          const distAlongSeg = crackHit.u * segLen;
          const shiftedAlong = clamp(
            distAlongSeg + lateralSign * lateralShift,
            Math.min(2, segLen * 0.25),
            Math.max(segLen - 2, segLen * 0.75),
          );
          const seamX = crackHit.seg.x1 + ux * shiftedAlong;
          const seamY = crackHit.seg.y1 + uy * shiftedAlong;

          // Only accept if there's an unmistakable lateral offset (>= 3.5 dp) — never an X-crossing
          if (Math.hypot(seamX - hitPt.x, seamY - hitPt.y) >= 3.5) {
            // Compute outward normal pointing into the far pane (same side as incoming ray)
            let farNx = -uy;
            let farNy = ux;
            if (farNx * rayDx + farNy * rayDy < 0) {
              farNx = -farNx;
              farNy = -farNy;
            }
            const nucX = clamp(seamX + farNx * 0.85, 1, width - 1);
            const nucY = clamp(seamY + farNy * 0.85, 1, height - 1);

            state.stepOversRemaining--;
            state.glints.push({
              x: seamX,
              y: seamY,
              size: randomBetween(random, 0.7, 1.15),
              intensity: randomBetween(random, 0.55, 0.88),
            });

            stepOver = {
              point: { x: nucX, y: nucY },
              angle: angle + randomBetween(random, -0.18, 0.18),
              curvature: clamp(
                curvature * randomBetween(random, 0.65, 1.25) + randomBetween(random, -0.06, 0.06),
                -gen.curvatureMax,
                gen.curvatureMax,
              ),
              remainingLength: remainingEnergy * gen.stepOverEnergyRetention,
              hitStrokeId: crackHit.hitStrokeId,
              hopsRemaining: hops - 1,
            };
          }
        }
      }

      break;
    }

    if (edgeHit) {
      const edgePt = { x: edgeHit.x, y: edgeHit.y };
      const edgeDist = distance(cur, edgePt);
      if (edgeDist >= 1.0) {
        points.push(edgePt);
        traveled += edgeDist;
      }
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
    return { stroke: null, traveled };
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
    return { stroke: null, traveled };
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

  return { stroke, traveled, bifurcation, stepOver };
}

/**
 * Processes queued laminated step-over continuations so high-energy cracks can
 * break across 1–2 older seams into neighboring panes via realistic lateral offsets.
 */
function resolveStepOverQueue(
  state: MutableState,
  queue: StepOverCandidate[],
  stage: number,
  bifurcateChance: number,
  stageStrokes: FractureStroke[],
  random: Random,
) {
  let idx = 0;
  while (idx < queue.length) {
    const item = queue[idx++];
    const res = traceOrganicCrack(state, random, {
      start: item.point,
      angle: item.angle,
      maxLength: item.remainingLength,
      curvature: item.curvature,
      kind: stage >= 3 ? "primary" : "secondary",
      stage,
      intensity: randomBetween(random, 0.66, 0.92),
      ignoreStrokeIds: new Set([item.hitStrokeId]),
      allowBifurcation: true,
      bifurcateChance: bifurcateChance * 0.85,
      registerOpenTip: stage < 3,
      allowChordCross: stage >= 3,
      stepOverHops: item.hopsRemaining,
      recordTrappedHit: false,
    });

    if (res.stroke) {
      stageStrokes.push(res.stroke);
      if (res.bifurcation) {
        const b = res.bifurcation;
        const daughter = traceOrganicCrack(state, random, {
          start: b.point,
          angle: b.angle,
          maxLength: b.remainingLength,
          curvature: b.curvature,
          kind: "secondary",
          stage,
          intensity: randomBetween(random, 0.56, 0.84),
          ignoreStrokeIds: new Set([b.parentId, item.hitStrokeId]),
          allowBifurcation: false,
          registerOpenTip: stage < 3,
        });
        if (daughter.stroke) stageStrokes.push(daughter.stroke);
      }
      if (res.stepOver) {
        queue.push(res.stepOver);
      }
    }
  }
}

/**
 * Connects adjacent primary rays around an impact with staggered angular chords,
 * building authentic interlocking trapezoidal/triangular shards + subtle tilted-pane sheens.
 * When rays are trapped inside a narrow Stage 1 slice, concentrates tighter comminution
 * chords & sheen facets inside the struck piece.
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
    const isTrappedPair = (rA.trapped || rB.trapped) && stage >= 2;

    const tierTargets: { dA: number; dB: number; prob: number; allowSheen: boolean }[] = [];

    // Tighter sub-collar inside a trapped wedge where impact energy reflects back locally
    if (isTrappedPair && minLen > impact.radius * 1.4) {
      tierTargets.push({
        dA: impact.radius * randomBetween(random, 1.05, 1.55),
        dB: impact.radius * randomBetween(random, 1.05, 1.55),
        prob: 0.82,
        allowSheen: true,
      });
    }

    tierTargets.push(
      {
        dA: impact.radius * randomBetween(random, gen.collarRadiusMin, gen.collarRadiusMax),
        dB: impact.radius * randomBetween(random, gen.collarRadiusMin, gen.collarRadiusMax),
        prob: isTrappedPair ? 0.92 : 0.86,
        allowSheen: true,
      },
      {
        dA: impact.radius * randomBetween(random, gen.innerWebRadiusMin, gen.innerWebRadiusMax),
        dB: impact.radius * randomBetween(random, gen.innerWebRadiusMin, gen.innerWebRadiusMax),
        prob: isTrappedPair ? 0.80 : stage === 1 ? 0.45 : 0.64,
        allowSheen: true,
      },
    );

    if (stage >= 2 || random() < 0.25) {
      tierTargets.push({
        dA: randomBetween(random, gen.outerBridgeMinPx, gen.outerBridgeMaxPx),
        dB: randomBetween(random, gen.outerBridgeMinPx, gen.outerBridgeMaxPx),
        prob: stage === 3 ? 0.58 : 0.42,
        allowSheen: stage >= 2,
      });
    }

    let prevDistA = 0;
    let prevDistB = 0;
    let prevChordPts: FracturePoint[] | null = null;
    const sheenChance = isTrappedPair
      ? Math.min(0.68, gen.shardSheenChance * 1.55)
      : gen.shardSheenChance;

    for (const tier of tierTargets) {
      if (tier.dA >= minLen * 0.92 || tier.dB >= minLen * 0.92) break;
      if (tier.dA <= prevDistA + 7 || tier.dB <= prevDistB + 7) continue;
      if (random() > tier.prob) continue;

      const pA = samplePointAtDistance(rA.stroke.points, tier.dA);
      const pB = samplePointAtDistance(rB.stroke.points, tier.dB);
      if (!pA || !pB) continue;

      const span = distance(pA, pB);
      if (span < 5.5 || span > Math.min(state.width, state.height) * 0.45) continue;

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

      if (cleanlyReachedB && tier.allowSheen && random() < sheenChance) {
        const poly: FracturePoint[] = [];
        if (prevChordPts && prevDistA > 0 && prevDistB > 0) {
          const edgeA = extractSubPolyline(rA.stroke.points, prevDistA, tier.dA);
          const edgeB = extractSubPolyline(rB.stroke.points, prevDistB, tier.dB).reverse();
          poly.push(...edgeA, ...finalPts.slice(1), ...edgeB.slice(1), ...[...prevChordPts].reverse().slice(1, -1));
        } else {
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

/**
 * Edge-spalling along older crack walls struck closely by trapped Stage 2/3 rays:
 * peels off tiny jagged 6–16 dp glass slivers back into the struck shard near the T-junction.
 */
function addTrappedWallSpalls(
  state: MutableState,
  stage: number,
  random: Random,
) {
  const gen = BREAKING_POINT_TUNING.generation;
  if (state.trappedHits.length === 0) return;

  const chosen: TrappedHit[] = [];
  for (const hit of state.trappedHits) {
    if (chosen.length >= gen.maxSpallSitesPerStage) break;
    if (chosen.some((c) => Math.hypot(c.x - hit.x, c.y - hit.y) < 16)) continue;
    chosen.push(hit);
  }

  for (const hit of chosen) {
    // Wall normal pointing back into the struck wedge (opposite incoming ray)
    const inDx = Math.cos(hit.incomingAngle);
    const inDy = Math.sin(hit.incomingAngle);
    let backNx = -hit.segDirY;
    let backNy = hit.segDirX;
    if (backNx * inDx + backNy * inDy > 0) {
      backNx = -backNx;
      backNy = -backNy;
    }

    const spallCount = Math.floor(
      randomBetween(random, gen.wallSpallCountMin, gen.wallSpallCountMax + 1),
    );
    for (let i = 0; i < spallCount; i++) {
      const slide = randomBetween(random, -10, 10);
      const sx = clamp(hit.x + hit.segDirX * slide, 1, state.width - 1);
      const sy = clamp(hit.y + hit.segDirY * slide, 1, state.height - 1);

      const tangentSign = i % 2 === 0 ? 1 : -1;
      const wallAngle = Math.atan2(hit.segDirY * tangentSign, hit.segDirX * tangentSign);
      const backAngle = Math.atan2(backNy, backNx);
      // Grazing flake angle peeling off the wall back into the struck wedge
      const blend = randomBetween(random, 0.35, 0.85);
      const spallAngle = wallAngle + angleDiff(backAngle, wallAngle) * blend;
      const len = randomBetween(random, gen.wallSpallLengthMin, gen.wallSpallLengthMax);

      const ex = clamp(sx + Math.cos(spallAngle) * len, 0.5, state.width - 0.5);
      const ey = clamp(sy + Math.sin(spallAngle) * len, 0.5, state.height - 0.5);
      const mx = clamp((sx + ex) * 0.5 + randomBetween(random, -1.6, 1.6), 0.5, state.width - 0.5);
      const my = clamp((sy + ey) * 0.5 + randomBetween(random, -1.6, 1.6), 0.5, state.height - 0.5);

      addStroke(state, {
        id: state.nextStrokeId++,
        kind: "micro",
        stage,
        points: [{ x: sx, y: sy }, { x: mx, y: my }, { x: ex, y: ey }],
        intensity: randomBetween(random, 0.52, 0.86),
        taperEnd: true,
        tilt: randomBetween(random, -1, 1),
        terminatedAtEdge: false,
        terminatedAtCrack: false,
      });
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

    addStroke(state, {
      id: state.nextStrokeId++,
      kind: "micro",
      stage,
      points: [start, mid, end],
      intensity: randomBetween(random, 0.48, 0.90),
      taperEnd: true,
      tilt: randomBetween(random, -1, 1),
      terminatedAtEdge: false,
      terminatedAtCrack: false,
    });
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
 * Shockwave re-propagation: wakes any stalled mid-glass tips from earlier stages.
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
 * Shockwave nucleation from stress kinks on older cracks:
 * Even when Stage 1 rays all reached the bezel, their sharpest interior bends are
 * stress-concentration weak points that pop fresh branching cracks under Tap 2 / Tap 3.
 */
function addKinkShockwaveBranches(
  state: MutableState,
  newImpact: FractureImpact,
  previousImpacts: FractureImpact[],
  stage: number,
  stageStrokes: FractureStroke[],
  random: Random,
) {
  const gen = BREAKING_POINT_TUNING.generation;
  const targetCount = stage === 2 ? gen.stage2KinkBranchCount : gen.stage3KinkBranchCount;
  const diag = Math.hypot(state.width, state.height);

  const candidates: {
    stroke: FractureStroke;
    pt: FracturePoint;
    launchAngle: number;
    score: number;
  }[] = [];

  for (const s of state.strokes) {
    if (s.stage >= stage || s.kind !== "primary" || s.points.length < 4) continue;
    for (let i = 1; i < s.points.length - 1; i++) {
      const prev = s.points[i - 1];
      const cur = s.points[i];
      const next = s.points[i + 1];

      // Stay clear of crowded crater cores
      if (distance(cur, newImpact) < newImpact.radius * 2.8) continue;
      if (previousImpacts.some((p) => distance(cur, p) < p.radius * 3.0)) continue;

      const aIn = Math.atan2(cur.y - prev.y, cur.x - prev.x);
      const aOut = Math.atan2(next.y - cur.y, next.x - cur.x);
      const turn = angleDiff(aOut, aIn);
      const absTurn = Math.abs(turn);
      if (absTurn < gen.kinkMinTurnRad) continue;

      // Cracks nucleate off the outside of a bend (continuing along the incoming momentum)
      const outsideSign = turn >= 0 ? -1 : 1;
      const launchAngle = aIn + outsideSign * randomBetween(random, 0.25, 0.72);

      // Prefer sharper bends & mid-distance regions around the shockwave
      const dNorm = distance(cur, newImpact) / diag;
      const proximityBonus = stage === 2 ? Math.max(0, 1 - dNorm * 1.4) : 0.45 + dNorm * 0.4;
      const score = absTurn * 2.2 + proximityBonus + random() * 0.45;
      candidates.push({ stroke: s, pt: cur, launchAngle, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  const used: FracturePoint[] = [];
  let spawned = 0;

  for (const cand of candidates) {
    if (spawned >= targetCount) break;
    if (used.some((u) => distance(u, cand.pt) < 48)) continue;

    const res = traceOrganicCrack(state, random, {
      start: cand.pt,
      angle: cand.launchAngle,
      maxLength: diag * randomBetween(random, 0.24, 0.56),
      curvature: randomBetween(random, -gen.curvatureMax * 0.9, gen.curvatureMax * 0.9),
      kind: "secondary",
      stage,
      intensity: randomBetween(random, 0.62, 0.88),
      ignoreStrokeIds: new Set([cand.stroke.id]),
      allowBifurcation: stage >= 3,
      bifurcateChance: gen.bifurcateChanceStage2 * 0.75,
      registerOpenTip: stage < 3,
    });

    if (res.stroke && polylineLength(res.stroke.points) > 22) {
      used.push(cand.pt);
      stageStrokes.push(res.stroke);
      state.glints.push({
        x: cand.pt.x,
        y: cand.pt.y,
        size: randomBetween(random, 0.65, 1.05),
        intensity: randomBetween(random, 0.52, 0.86),
      });
      spawned++;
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
    const spread = i === 0
      ? randomBetween(random, -0.14, 0.14)
      : (random() < 0.5 ? 1 : -1) * randomBetween(random, 0.16, 0.34);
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
      recordTrappedHit: true,
    });
  }
}

/**
 * Flexural cross-pane snapping (runs in BOTH Stage 2 & Stage 3):
 * Pressing an already-cracked screen flexes the glass sheet over the display stack,
 * snapping transverse cracks across neighboring wedges cleanly from one crack wall
 * to the next — turning long radial pie-slices into authentic polygonal glass plates.
 */
function addFlexuralCrossPaneFractures(
  state: MutableState,
  newImpact: FractureImpact,
  stage: number,
  stageStrokes: FractureStroke[],
  random: Random,
) {
  const gen = BREAKING_POINT_TUNING.generation;
  const targetCount = stage === 2 ? gen.stage2CrossPaneCount : gen.stage3CrossPaneCount;
  const primaries = state.strokes.filter(
    (s) => s.kind === "primary" && s.points.length >= 4,
  );
  if (primaries.length === 0) return;

  const diag = Math.hypot(state.width, state.height);
  const candidates: { stroke: FractureStroke; ptIdx: number; score: number }[] = [];

  for (const s of primaries) {
    for (let idx = 2; idx < s.points.length - 1; idx++) {
      const pt = s.points[idx];
      const dImp = distance(pt, newImpact);
      if (dImp < newImpact.radius * 3.0) continue;

      let score: number;
      if (stage === 2) {
        // Stage 2: flexes neighboring & mid-screen wedges radiating out from Impact 2
        const idealBand = 1 - Math.min(1, Math.abs(dImp / diag - 0.24) / 0.36);
        score = idealBand * 1.35 + random() * 0.6;
      } else {
        // Stage 3: pushes out into open top/bottom expanses across the full display
        const yDistFromMid = Math.abs(pt.y - state.height * 0.42) / state.height;
        score = yDistFromMid * 1.2 + random() * 0.55;
      }
      candidates.push({ stroke: s, ptIdx: idx, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);

  let spawned = 0;
  const usedPoints: FracturePoint[] = [];

  for (const cand of candidates) {
    if (spawned >= targetCount) break;
    const pt = cand.stroke.points[cand.ptIdx];
    if (usedPoints.some((u) => distance(u, pt) < 44)) continue;

    const tangent = getSegmentTangent(cand.stroke.points, cand.ptIdx);
    const side = random() < 0.5 ? 1 : -1;
    // Roughly perpendicular flexural snap across the wedge (58°–106°)
    const launchAngle = tangent + side * randomBetween(random, 1.0, 1.85);

    const res = traceOrganicCrack(state, random, {
      start: pt,
      angle: launchAngle,
      maxLength: diag * randomBetween(random, stage === 2 ? 0.24 : 0.36, stage === 2 ? 0.52 : 0.78),
      curvature: randomBetween(random, -gen.curvatureMax * 0.85, gen.curvatureMax * 0.85),
      kind: "secondary",
      stage,
      intensity: randomBetween(random, 0.58, 0.88),
      ignoreStrokeIds: new Set([cand.stroke.id]),
      allowBifurcation: false,
      registerOpenTip: false,
    });

    if (res.stroke && polylineLength(res.stroke.points) > 24) {
      usedPoints.push(pt);
      stageStrokes.push(res.stroke);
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

  state.stepOversRemaining = stage >= 2 ? gen.stepOverMaxPerStage : 0;
  state.trappedHits = [];

  const radius = clamp(
    shortSide * impCfg.radiusRatio * (stage === 3 ? 1.12 : stage === 2 ? 1.04 : 0.96),
    impCfg.minimumRadius,
    impCfg.maximumRadius,
  );
  const ix = clamp(anchor.x, 4, width - 4);
  const iy = clamp(anchor.y, 4, height - 4);
  const impact = buildImpactPit(ix, iy, radius, stage, width, height, seed, random);

  const stagePrimaryStrokes: FractureStroke[] = [];
  const stepOverQueue: StepOverCandidate[] = [];

  // 1. Cross-stage shockwave: wake stalled tips & bridge to earlier impacts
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
  const maxStepOverHops = stage === 2
    ? gen.stepOverMaxHopsStage2
    : stage === 3
      ? gen.stepOverMaxHopsStage3
      : 0;

  // Uneven angular spacing (realistic stress axes, never an evenly-spaced wheel)
  const weights = Array.from({ length: rayCount }, () => randomBetween(random, 0.36, 1.85));
  const weightSum = weights.reduce((a, b) => a + b, 0);
  let cursorAngle = randomBetween(random, 0, TAU);

  const edgeRunnerSet = new Set<number>();
  const stride = Math.max(1, Math.floor(rayCount / Math.max(1, edgeRunnerCount)));
  let offset = Math.floor(random() * rayCount);
  while (edgeRunnerSet.size < Math.min(rayCount, edgeRunnerCount)) {
    edgeRunnerSet.add(offset % rayCount);
    offset += stride + (random() < 0.4 ? 1 : 0);
  }

  const primaryRays: PrimaryRayRecord[] = [];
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
      maxLength = Math.min(toEdge * 0.95, diag * randomBetween(random, 0.28, 0.58));
    } else {
      maxLength = Math.min(toEdge * 1.1, diag * randomBetween(random, 0.36, 0.76));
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
      stepOverHops: maxStepOverHops,
      recordTrappedHit: stage >= 2,
    });

    if (res.stroke) {
      const trapped = res.stroke.terminatedAtCrack && res.traveled < gen.trappedRayThresholdPx;
      primaryRays.push({ stroke: res.stroke, launchAngle, trapped });
      stagePrimaryStrokes.push(res.stroke);

      if (res.stepOver) {
        stepOverQueue.push(res.stepOver);
      }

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

  // 3. Resolve laminated en-echelon step-over jumps into neighboring glass panes
  if (stage >= 2 && stepOverQueue.length > 0) {
    resolveStepOverQueue(state, stepOverQueue, stage, bifurcateChance, stagePrimaryStrokes, random);
  }

  // 4. Interlocking angular chord bridges & closed shard facets around the new impact
  buildImpactShardWeb(state, impact, primaryRays, stage, random);

  // 5. Cross-stage structural response (Stage 2 & Stage 3):
  //    - Pop branches off old Stage 1/2 stress kinks
  //    - Flexurally snap transverse cracks across neighboring wedges / full display
  //    - Flake off tiny edge-spalls where trapped rays slammed into old walls
  if (stage >= 2) {
    addKinkShockwaveBranches(state, impact, previousImpacts, stage, stagePrimaryStrokes, random);
    addFlexuralCrossPaneFractures(state, impact, stage, stagePrimaryStrokes, random);
    addTrappedWallSpalls(state, stage, random);
  }

  if (stage >= 3) {
    for (const oldImp of previousImpacts) {
      addCraterMicroSplinters(state, oldImp, gen.stage3OldImpactShockSplinters, stage, random);
    }
  }

  // 6. Dense local crater micro-splinters + delicate hairline stress offshoots
  const microCount = Math.floor(
    randomBetween(random, impCfg.microSplinterMin, impCfg.microSplinterMax + 1),
  );
  addCraterMicroSplinters(state, impact, microCount, stage, random);
  addHairlineOffshoots(state, stagePrimaryStrokes, stage, random);

  return impact;
}

/** Creates Stage 1 of a deterministic laminated tempered-glass fracture network. */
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
    stepOversRemaining: 0,
    trappedHits: [],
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
 * T-junction cleanly into old cracks, step-over across bonded seams,
 * pop branches off old stress kinks, and flexurally snap neighboring panes.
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
    stepOversRemaining: 0,
    trappedHits: [],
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
