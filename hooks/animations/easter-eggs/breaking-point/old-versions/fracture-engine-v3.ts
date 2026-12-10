import { BREAKING_POINT_TUNING } from "./breaking-point-config-v0";

export type FracturePoint = { x: number; y: number };
export type FractureKind = "primary" | "secondary" | "hairline" | "ring";
export type FractureNodeKind = "impact" | "junction" | "boundary" | "terminal";

/**
 * A rendered edge in the fracture graph. The renderer only needs `kind`,
 * `points`, and `intensity`; the remaining fields preserve topology.
 */
export interface FractureStroke {
  id: string;
  lineageId: string;
  fromNodeId: string;
  toNodeId: string;
  parentId?: string;
  impactIndex: number;
  depth: number;
  reachesBoundary: boolean;
  /** Full logical-path length retained when a graph edge is split at a junction. */
  sourceLength: number;
  kind: FractureKind;
  points: FracturePoint[];
  intensity: number;
}

export interface FractureNode {
  id: string;
  x: number;
  y: number;
  kind: FractureNodeKind;
  impactIndex: number;
}

export interface FractureImpact {
  x: number;
  y: number;
  radius: number;
  centre: FracturePoint[];
  seed: number;
  nodeId: string;
}

export interface FractureModel {
  width: number;
  height: number;
  seed: number;
  impacts: FractureImpact[];
  /** Edges of the persistent connected fracture graph. */
  strokes: FractureStroke[];
  /** Explicit graph vertices. Every edge endpoint refers to one of these. */
  nodes: FractureNode[];
  stage: number;
  nextId: number;
}

export interface ImpactAnchor {
  x: number;
  y: number;
}

export interface FractureGraphDiagnostics {
  nodeCount: number;
  edgeCount: number;
  primaryPathCount: number;
  edgeReachingPrimaryPathCount: number;
  primaryEdgeReachRatio: number;
  connectedComponentCount: number;
  junctionCount: number;
  maximumBranchDepth: number;
  strokesByKind: Record<FractureKind, number>;
}

type Random = () => number;
type SegmentRef = { strokeId: string; segmentIndex: number; a: FracturePoint; b: FracturePoint };
type Intersection = {
  candidateSegmentIndex: number;
  candidateT: number;
  targetStrokeId: string;
  targetSegmentIndex: number;
  targetT: number;
  point: FracturePoint;
  pathDistance: number;
};
type MutableGraph = {
  width: number;
  height: number;
  nodes: FractureNode[];
  strokes: FractureStroke[];
  nextId: number;
  impactIndex: number;
  maxStrokes: number;
};
type SpatialIndex = {
  cellSize: number;
  cells: Map<string, SegmentRef[]>;
  strokeCells: Map<string, string[]>;
};

type TopologyConfig = {
  primaryPathCountStage1: number;
  primaryPathCountStage2: number;
  primaryPathCountStage3: number;
  maxBranchDepth: number;
  branchChanceDepth1: number;
  branchChanceDepth2: number;
  branchChanceDepth3: number;
  impactConnectionRayCount: number;
  intersectionStartExclusionRatio: number;
  spatialCellSize: number;
  impactMicroStrokeCount: number;
};

const TAU = Math.PI * 2;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const distance = (a: FracturePoint, b: FracturePoint) => Math.hypot(a.x - b.x, a.y - b.y);

// These defaults are deliberately separate from appearance tuning. They are
// also provided as a mergeable snippet in the Pass 2A README.
const DEFAULT_TOPOLOGY: TopologyConfig = {
  primaryPathCountStage1: 8,
  primaryPathCountStage2: 11,
  primaryPathCountStage3: 14,
  maxBranchDepth: 3,
  branchChanceDepth1: 1.0,
  branchChanceDepth2: 0.72,
  branchChanceDepth3: 0.42,
  impactConnectionRayCount: 1,
  intersectionStartExclusionRatio: 0.62,
  spatialCellSize: 56,
  impactMicroStrokeCount: 8,
};

function getTopology(): TopologyConfig {
  const configured = (BREAKING_POINT_TUNING as typeof BREAKING_POINT_TUNING & {
    topology?: Partial<TopologyConfig>;
  }).topology;
  return { ...DEFAULT_TOPOLOGY, ...configured };
}

/** Small deterministic PRNG. A seed reproduces identical topology. */
function createRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomBetween(random: Random, min: number, max: number) {
  return min + (max - min) * random();
}

function polylineLength(points: FracturePoint[]) {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += distance(points[i - 1], points[i]);
  return total;
}

function pointAtDistance(points: FracturePoint[], target: number) {
  let travelled = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const segmentLength = distance(a, b);
    if (travelled + segmentLength >= target) {
      const t = segmentLength <= 0.0001 ? 0 : (target - travelled) / segmentLength;
      return { point: { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) }, segmentIndex: i - 1, t };
    }
    travelled += segmentLength;
  }
  return { point: { ...points[points.length - 1] }, segmentIndex: Math.max(0, points.length - 2), t: 1 };
}

function tangentAt(points: FracturePoint[], segmentIndex: number) {
  const a = points[segmentIndex];
  const b = points[Math.min(points.length - 1, segmentIndex + 1)];
  const length = Math.max(0.001, distance(a, b));
  return { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
}

function rayBoundaryDistance(origin: FracturePoint, angle: number, width: number, height: number) {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const candidates: number[] = [];
  if (dx > 0.000001) candidates.push((width - origin.x) / dx);
  if (dx < -0.000001) candidates.push((0 - origin.x) / dx);
  if (dy > 0.000001) candidates.push((height - origin.y) / dy);
  if (dy < -0.000001) candidates.push((0 - origin.y) / dy);
  return Math.max(0, Math.min(...candidates.filter((value) => value >= 0)));
}

function getBoundaryPoint(origin: FracturePoint, angle: number, width: number, height: number) {
  const length = rayBoundaryDistance(origin, angle, width, height);
  const x = origin.x + Math.cos(angle) * length;
  const y = origin.y + Math.sin(angle) * length;
  const epsilon = 0.75;
  if (x <= epsilon) return { x: 0, y: clamp(y, 0, height) };
  if (x >= width - epsilon) return { x: width, y: clamp(y, 0, height) };
  if (y <= epsilon) return { x: clamp(x, 0, width), y: 0 };
  return { x: clamp(x, 0, width), y: height };
}

function isOnBoundary(point: FracturePoint, width: number, height: number, tolerance = 1.5) {
  return point.x <= tolerance || point.y <= tolerance || point.x >= width - tolerance || point.y >= height - tolerance;
}

function buildCentre(x: number, y: number, radius: number, random: Random): FracturePoint[] {
  const count = BREAKING_POINT_TUNING.impact.centreVertexCount;
  const irregularity = BREAKING_POINT_TUNING.impact.centreIrregularity;
  const rotation = randomBetween(random, 0, TAU);
  const points: FracturePoint[] = [];
  for (let i = 0; i < count; i++) {
    const angle = rotation + (i / count) * TAU;
    const r = radius * randomBetween(random, 0.38, 0.72) * (1 + randomBetween(random, -irregularity, irregularity));
    points.push({ x: x + Math.cos(angle) * r, y: y + Math.sin(angle) * r });
  }
  return points;
}

function makeSpatialIndex(width: number, height: number): SpatialIndex {
  const configured = getTopology().spatialCellSize;
  return {
    cellSize: Math.max(28, configured || Math.min(width, height) * 0.075),
    cells: new Map(),
    strokeCells: new Map(),
  };
}

function cellKey(x: number, y: number) { return `${x}:${y}`; }

function cellsForSegment(a: FracturePoint, b: FracturePoint, cellSize: number) {
  const minX = Math.floor(Math.min(a.x, b.x) / cellSize);
  const maxX = Math.floor(Math.max(a.x, b.x) / cellSize);
  const minY = Math.floor(Math.min(a.y, b.y) / cellSize);
  const maxY = Math.floor(Math.max(a.y, b.y) / cellSize);
  const keys: string[] = [];
  for (let x = minX; x <= maxX; x++) {
    for (let y = minY; y <= maxY; y++) keys.push(cellKey(x, y));
  }
  return keys;
}

function indexStroke(index: SpatialIndex, stroke: FractureStroke) {
  const occupied = new Set<string>();
  for (let i = 1; i < stroke.points.length; i++) {
    const ref: SegmentRef = { strokeId: stroke.id, segmentIndex: i - 1, a: stroke.points[i - 1], b: stroke.points[i] };
    for (const key of cellsForSegment(ref.a, ref.b, index.cellSize)) {
      const bucket = index.cells.get(key) ?? [];
      bucket.push(ref);
      index.cells.set(key, bucket);
      occupied.add(key);
    }
  }
  index.strokeCells.set(stroke.id, [...occupied]);
}

function removeStrokeFromIndex(index: SpatialIndex, strokeId: string) {
  const keys = index.strokeCells.get(strokeId);
  if (!keys) return;
  for (const key of keys) {
    const bucket = index.cells.get(key);
    if (!bucket) continue;
    const filtered = bucket.filter((item) => item.strokeId !== strokeId);
    if (filtered.length) index.cells.set(key, filtered);
    else index.cells.delete(key);
  }
  index.strokeCells.delete(strokeId);
}

function addNode(graph: MutableGraph, point: FracturePoint, kind: FractureNodeKind) {
  const id = `n${graph.nextId++}`;
  graph.nodes.push({ id, x: point.x, y: point.y, kind, impactIndex: graph.impactIndex });
  return id;
}

function addStroke(
  graph: MutableGraph,
  index: SpatialIndex,
  input: Omit<FractureStroke, "id"> & { id?: string },
) {
  if (graph.strokes.length >= graph.maxStrokes) return null;
  const stroke: FractureStroke = { ...input, id: input.id ?? `e${graph.nextId++}` };
  graph.strokes.push(stroke);
  indexStroke(index, stroke);
  return stroke;
}

function segmentIntersection(a: FracturePoint, b: FracturePoint, c: FracturePoint, d: FracturePoint) {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const denominator = rx * sy - ry * sx;
  if (Math.abs(denominator) < 0.00001) return null;
  const qpx = c.x - a.x;
  const qpy = c.y - a.y;
  const t = (qpx * sy - qpy * sx) / denominator;
  const u = (qpx * ry - qpy * rx) / denominator;
  if (t < 0.015 || t > 0.985 || u < 0.015 || u > 0.985) return null;
  return { t, u, point: { x: a.x + t * rx, y: a.y + t * ry } };
}

function findFirstIntersection(
  points: FracturePoint[],
  index: SpatialIndex,
  graph: MutableGraph,
  startExclusion: number,
  excludedStrokeIds?: Set<string>,
): Intersection | null {
  let best: Intersection | null = null;
  let pathDistance = 0;
  const checked = new Set<string>();

  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const candidateLength = distance(a, b);
    for (const key of cellsForSegment(a, b, index.cellSize)) {
      for (const target of index.cells.get(key) ?? []) {
        const uniqueKey = `${i}:${target.strokeId}:${target.segmentIndex}`;
        if (checked.has(uniqueKey) || excludedStrokeIds?.has(target.strokeId)) continue;
        checked.add(uniqueKey);
        const hit = segmentIntersection(a, b, target.a, target.b);
        if (!hit) continue;
        const along = pathDistance + candidateLength * hit.t;
        if (along < startExclusion) continue;
        if (!best || along < best.pathDistance) {
          best = {
            candidateSegmentIndex: i - 1,
            candidateT: hit.t,
            targetStrokeId: target.strokeId,
            targetSegmentIndex: target.segmentIndex,
            targetT: hit.u,
            point: hit.point,
            pathDistance: along,
          };
        }
      }
    }
    pathDistance += candidateLength;
  }
  // The graph argument is deliberately present in the signature: it makes the
  // index's ownership explicit and catches stale references during development.
  void graph;
  return best;
}

function splitExistingStrokeAt(
  graph: MutableGraph,
  index: SpatialIndex,
  strokeId: string,
  segmentIndex: number,
  point: FracturePoint,
): string {
  const strokeIndex = graph.strokes.findIndex((stroke) => stroke.id === strokeId);
  if (strokeIndex < 0) return "";
  const stroke = graph.strokes[strokeIndex];
  const from = stroke.points[segmentIndex];
  const to = stroke.points[segmentIndex + 1];
  const snapTolerance = 3.5;

  // Only the first and last points correspond to the edge endpoint nodes.
  if (segmentIndex === 0 && distance(point, from) <= snapTolerance) return stroke.fromNodeId;
  if (segmentIndex === stroke.points.length - 2 && distance(point, to) <= snapTolerance) return stroke.toNodeId;
  // At the hard edge budget, preserve the existing path and attach to its
  // nearer endpoint rather than splitting it into additional draw calls.
  if (graph.strokes.length >= graph.maxStrokes - 2) {
    return segmentIndex < (stroke.points.length - 2) / 2 ? stroke.fromNodeId : stroke.toNodeId;
  }

  const junctionId = addNode(graph, point, "junction");
  const leftPoints = [...stroke.points.slice(0, segmentIndex + 1), point];
  const rightPoints = [point, ...stroke.points.slice(segmentIndex + 1)];
  removeStrokeFromIndex(index, stroke.id);
  graph.strokes.splice(strokeIndex, 1);

  const common = {
    lineageId: stroke.lineageId,
    parentId: stroke.parentId,
    impactIndex: stroke.impactIndex,
    depth: stroke.depth,
    sourceLength: stroke.sourceLength,
    kind: stroke.kind,
    intensity: stroke.intensity,
  };
  if (leftPoints.length >= 2) {
    addStroke(graph, index, {
      ...common,
      fromNodeId: stroke.fromNodeId,
      toNodeId: junctionId,
      reachesBoundary: false,
      points: leftPoints,
    });
  }
  if (rightPoints.length >= 2) {
    addStroke(graph, index, {
      ...common,
      fromNodeId: junctionId,
      toNodeId: stroke.toNodeId,
      reachesBoundary: stroke.reachesBoundary,
      points: rightPoints,
    });
  }
  return junctionId;
}

function addPathToGraph(
  graph: MutableGraph,
  index: SpatialIndex,
  points: FracturePoint[],
  fromNodeId: string,
  kind: FractureKind,
  intensity: number,
  depth: number,
  parentId: string | undefined,
  lineageId: string,
  reachesBoundary: boolean,
  continueAfterIntersection: boolean,
  startExclusion: number,
): FractureStroke[] {
  if (points.length < 2) return [];
  const sourceLength = polylineLength(points);
  const hit = findFirstIntersection(points, index, graph, startExclusion);
  if (!hit) {
    const endpoint = points[points.length - 1];
    const toNodeId = addNode(graph, endpoint, reachesBoundary ? "boundary" : "terminal");
    const added = addStroke(graph, index, {
      lineageId, fromNodeId, toNodeId, parentId,
      impactIndex: graph.impactIndex, depth, kind, intensity,
      reachesBoundary: reachesBoundary && isOnBoundary(endpoint, graph.width, graph.height),
      sourceLength,
      points,
    });
    return added ? [added] : [];
  }

  // A connected primary hit can add two candidate edges and split one target
  // edge. Keep a three-edge safety margin so the graph never ends half-split.
  const requiredRoom = continueAfterIntersection ? 3 : 2;
  if (graph.strokes.length > graph.maxStrokes - requiredRoom) return [];
  const targetNodeId = splitExistingStrokeAt(
    graph, index, hit.targetStrokeId, hit.targetSegmentIndex, hit.point,
  );
  if (!targetNodeId) return [];
  const before = [
    ...points.slice(0, hit.candidateSegmentIndex + 1),
    hit.point,
  ];
  const after = [
    hit.point,
    ...points.slice(hit.candidateSegmentIndex + 1),
  ];
  const result: FractureStroke[] = [];
  if (before.length >= 2 && polylineLength(before) > 3) {
    const added = addStroke(graph, index, {
      lineageId, fromNodeId, toNodeId: targetNodeId, parentId,
      impactIndex: graph.impactIndex, depth, kind, intensity,
      reachesBoundary: false, sourceLength, points: before,
    });
    if (added) result.push(added);
  }
  if (continueAfterIntersection && after.length >= 2 && (polylineLength(after) > 3 || reachesBoundary)) {
    const endpoint = after[after.length - 1];
    const toNodeId = addNode(graph, endpoint, reachesBoundary ? "boundary" : "terminal");
    const added = addStroke(graph, index, {
      lineageId, fromNodeId: targetNodeId, toNodeId, parentId,
      impactIndex: graph.impactIndex, depth, kind, intensity,
      reachesBoundary: reachesBoundary && isOnBoundary(endpoint, graph.width, graph.height),
      sourceLength,
      points: after,
    });
    if (added) result.push(added);
  }
  return result;
}

/**
 * Build a kinked path to the boundary. The lateral offsets are correlated
 * between neighbouring points, so this reads as a propagating fracture rather
 * than unrelated random point jitter or a straight spoke.
 */
function tracePrimaryToBoundary(
  start: FracturePoint,
  angle: number,
  width: number,
  height: number,
  random: Random,
): FracturePoint[] {
  const config = BREAKING_POINT_TUNING.generation;
  const end = getBoundaryPoint(start, angle, width, height);
  const steps = Math.max(4, Math.floor(randomBetween(random, config.pathStepsMin, config.pathStepsMax + 1)) + 2);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.max(1, Math.hypot(dx, dy));
  const normalX = -dy / length;
  const normalY = dx / length;
  const kink = clamp(config.pathKink, 0.02, 0.7);
  const maxOffset = Math.min(width, height) * clamp(
    config.stage3EdgeRayJitter + kink * 0.18,
    0.025,
    0.085,
  );
  const offsets: number[] = [0];
  let drift = 0;
  for (let i = 1; i < steps; i++) {
    drift = drift * 0.38 + randomBetween(random, -1, 1) * maxOffset * 0.72;
    offsets.push(drift * Math.sin((Math.PI * i) / steps));
  }
  offsets.push(0);

  const points: FracturePoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const envelope = Math.sin(Math.PI * t);
    const offset = offsets[i] * envelope;
    points.push({
      x: clamp(start.x + dx * t + normalX * offset, 0, width),
      y: clamp(start.y + dy * t + normalY * offset, 0, height),
    });
  }
  points[points.length - 1] = end;
  return points;
}

/** Generate a finite side fracture with correlated direction changes. */
function traceBranch(
  start: FracturePoint,
  angle: number,
  desiredLength: number,
  width: number,
  height: number,
  random: Random,
  kink: number,
): { points: FracturePoint[]; reachesBoundary: boolean } {
  const config = BREAKING_POINT_TUNING.generation;
  const maxPoints = Math.max(3, BREAKING_POINT_TUNING.limits.maxPointsPerStroke);
  const steps = Math.min(maxPoints - 1, Math.max(3, Math.floor(randomBetween(random, config.pathStepsMin, config.pathStepsMax + 1))));
  const points: FracturePoint[] = [{ ...start }];
  let current = { ...start };
  let heading = angle;
  const weights = Array.from({ length: steps }, () => randomBetween(random, 0.78, 1.22));
  const totalWeight = weights.reduce((sum, value) => sum + value, 0);

  for (let i = 0; i < steps; i++) {
    if (i > 0) {
      // Small correlated heading changes produce angular fracture runs.
      heading += randomBetween(random, -kink, kink) * (random() < 0.72 ? 1 : 0.25);
    }
    const segmentLength = desiredLength * (weights[i] / totalWeight);
    const raw = {
      x: current.x + Math.cos(heading) * segmentLength,
      y: current.y + Math.sin(heading) * segmentLength,
    };
    const next = { x: clamp(raw.x, 0, width), y: clamp(raw.y, 0, height) };
    points.push(next);
    current = next;
    if (isOnBoundary(next, width, height, 0.5)) {
      return { points, reachesBoundary: true };
    }
  }
  return { points, reachesBoundary: false };
}

function weightedPrimaryAngles(count: number, random: Random, jitter: number) {
  const weights = Array.from({ length: count }, () => randomBetween(random, 0.42, 1.86));
  const sum = weights.reduce((total, value) => total + value, 0);
  const base = randomBetween(random, 0, TAU);
  const angles: number[] = [];
  let cursor = base;
  for (let i = 0; i < count; i++) {
    angles.push(cursor + randomBetween(random, -jitter, jitter));
    cursor += (weights[i] / sum) * TAU;
  }
  return angles;
}

function nearestNetworkDirection(point: FracturePoint, strokes: FractureStroke[]) {
  let best: { point: FracturePoint; distance: number; strokeId: string; segmentIndex: number; t: number } | null = null;
  for (const stroke of strokes) {
    if (stroke.kind === "ring") continue;
    for (let i = 1; i < stroke.points.length; i++) {
      const a = stroke.points[i - 1];
      const b = stroke.points[i];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lenSq = dx * dx + dy * dy;
      if (lenSq < 0.0001) continue;
      const t = clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / lenSq, 0, 1);
      const projected = { x: a.x + dx * t, y: a.y + dy * t };
      const d = distance(point, projected);
      if (!best || d < best.distance) best = { point: projected, distance: d, strokeId: stroke.id, segmentIndex: i - 1, t };
    }
  }
  if (!best) return null;
  return { ...best, angle: Math.atan2(best.point.y - point.y, best.point.x - point.x) };
}

function splitStrokeAtPoint(
  graph: MutableGraph,
  index: SpatialIndex,
  strokeId: string,
  segmentIndex: number,
  t: number,
): { nodeId: string; point: FracturePoint; leftStrokeId: string; rightStrokeId: string } | null {
  const strokeIndex = graph.strokes.findIndex((stroke) => stroke.id === strokeId);
  if (strokeIndex < 0) return null;
  const stroke = graph.strokes[strokeIndex];
  const a = stroke.points[segmentIndex];
  const b = stroke.points[segmentIndex + 1];
  const point = { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
  if (distance(point, a) < 5 || distance(point, b) < 5) return null;

  const junctionId = addNode(graph, point, "junction");
  const leftPoints = [...stroke.points.slice(0, segmentIndex + 1), point];
  const rightPoints = [point, ...stroke.points.slice(segmentIndex + 1)];
  removeStrokeFromIndex(index, stroke.id);
  graph.strokes.splice(strokeIndex, 1);
  const shared = {
    lineageId: stroke.lineageId,
    parentId: stroke.parentId,
    impactIndex: stroke.impactIndex,
    depth: stroke.depth,
    sourceLength: stroke.sourceLength,
    kind: stroke.kind,
    intensity: stroke.intensity,
  };
  const left = addStroke(graph, index, {
    ...shared,
    fromNodeId: stroke.fromNodeId,
    toNodeId: junctionId,
    reachesBoundary: false,
    points: leftPoints,
  });
  const right = addStroke(graph, index, {
    ...shared,
    fromNodeId: junctionId,
    toNodeId: stroke.toNodeId,
    reachesBoundary: stroke.reachesBoundary,
    points: rightPoints,
  });
  if (!left || !right) return null;
  return { nodeId: junctionId, point, leftStrokeId: left.id, rightStrokeId: right.id };
}

function addRecursiveBranches(
  graph: MutableGraph,
  index: SpatialIndex,
  rootStrokeIds: string[],
  random: Random,
  maxBranches: number,
  startExclusion: number,
) {
  const config = BREAKING_POINT_TUNING.generation;
  const topology = getTopology();
  const queue = rootStrokeIds.map((strokeId) => ({ strokeId, depth: 0 }));
  let branchesAdded = 0;

  while (queue.length && branchesAdded < maxBranches) {
    const item = queue.shift()!;
    if (item.depth >= topology.maxBranchDepth) continue;
    const stroke = graph.strokes.find((candidate) => candidate.id === item.strokeId);
    if (!stroke || stroke.points.length < 3) continue;
    const length = polylineLength(stroke.points);
    if (length < 26) continue;
    const propagationLength = Math.max(length, stroke.sourceLength || length);

    const chance = item.depth === 0
      ? config.branchChance * topology.branchChanceDepth1
      : item.depth === 1
        ? config.branchChance * topology.branchChanceDepth2 * config.hairlineChance
        : config.branchChance * topology.branchChanceDepth3;
    if (random() > chance) continue;

    // Attach between the inner and outer thirds, never at an endpoint.
    const attachmentDistance = length * randomBetween(random, 0.28, 0.76);
    const located = pointAtDistance(stroke.points, attachmentDistance);
    const split = splitStrokeAtPoint(graph, index, stroke.id, located.segmentIndex, located.t);
    if (!split) continue;

    const parentSegmentTangent = tangentAt(stroke.points, located.segmentIndex);
    const tangentAngle = Math.atan2(parentSegmentTangent.y, parentSegmentTangent.x);
    const side = random() < 0.5 ? -1 : 1;
    const branchAngle = tangentAngle + side * randomBetween(random, config.branchAngleMin, config.branchAngleMax);
    const branchLength = propagationLength * randomBetween(random, config.branchLengthMin, config.branchLengthMax) * (item.depth === 0 ? 1 : 0.90);
    const branch = traceBranch(
      split.point,
      branchAngle,
      branchLength,
      graph.width,
      graph.height,
      random,
      config.pathKink * (item.depth === 0 ? 0.9 : 0.72),
    );
    const branchLineageId = `l${graph.nextId++}`;
    const added = addPathToGraph(
      graph,
      index,
      branch.points,
      split.nodeId,
      item.depth === 0 ? "secondary" : "hairline",
      randomBetween(random, item.depth === 0 ? 0.48 : 0.26, item.depth === 0 ? 0.84 : 0.58),
      item.depth + 1,
      stroke.lineageId,
      branchLineageId,
      branch.reachesBoundary,
      false,
      startExclusion,
    );
    if (!added.length) continue;

    branchesAdded++;
    // Only the new branch edge enters the recursive queue. Parent edges are
    // already split at their branch node, so each edge is branched at most once.
    const child = added[0];
    if (item.depth + 1 < topology.maxBranchDepth && branchesAdded < maxBranches) {
      queue.push({ strokeId: child.id, depth: item.depth + 1 });
    }
  }
  return branchesAdded;
}

function addImpactMicroFractures(
  graph: MutableGraph,
  index: SpatialIndex,
  impact: FractureImpact,
  random: Random,
) {
  const count = Math.max(0, getTopology().impactMicroStrokeCount);
  for (let i = 0; i < count && graph.strokes.length < graph.maxStrokes; i++) {
    const angle = randomBetween(random, 0, TAU);
    const startRadius = impact.radius * randomBetween(random, 0.10, 0.48);
    const endRadius = impact.radius * randomBetween(random, 0.58, 1.35);
    const start = {
      x: impact.x + Math.cos(angle) * startRadius,
      y: impact.y + Math.sin(angle) * startRadius,
    };
    const end = {
      x: impact.x + Math.cos(angle + randomBetween(random, -0.18, 0.18)) * endRadius,
      y: impact.y + Math.sin(angle + randomBetween(random, -0.18, 0.18)) * endRadius,
    };
    const mid = {
      x: lerp(start.x, end.x, 0.5) + randomBetween(random, -impact.radius * 0.22, impact.radius * 0.22),
      y: lerp(start.y, end.y, 0.5) + randomBetween(random, -impact.radius * 0.22, impact.radius * 0.22),
    };
    const toNodeId = addNode(graph, end, "terminal");
    addStroke(graph, index, {
      lineageId: `l${graph.nextId++}`,
      fromNodeId: impact.nodeId,
      toNodeId,
      impactIndex: graph.impactIndex,
      depth: 1,
      kind: i % 3 === 0 ? "hairline" : "secondary",
      intensity: randomBetween(random, 0.30, 0.62),
      reachesBoundary: false,
      sourceLength: distance({ x: impact.x, y: impact.y }, start) + distance(start, mid) + distance(mid, end),
      points: [{ x: impact.x, y: impact.y }, start, mid, end],
    });
  }
}

function addRings(graph: MutableGraph, index: SpatialIndex, impact: FractureImpact, random: Random) {
  const config = BREAKING_POINT_TUNING.generation;
  const count = Math.floor(randomBetween(random, config.ringCountMin, config.ringCountMax + 1));
  for (let ring = 0; ring < count && graph.strokes.length < graph.maxStrokes; ring++) {
    const radius = impact.radius * randomBetween(random, 0.68 + ring * 0.24, 1.00 + ring * 0.36);
    const startAngle = randomBetween(random, 0, TAU);
    const direction = random() > 0.5 ? 1 : -1;
    const sweep = randomBetween(random, config.ringSweepMin, config.ringSweepMax) * direction;
    const steps = 6 + Math.floor(random() * 3);
    const points: FracturePoint[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const angle = startAngle + sweep * t;
      const irregular = radius * (1 + randomBetween(random, -0.09, 0.09));
      points.push({ x: impact.x + Math.cos(angle) * irregular, y: impact.y + Math.sin(angle) * irregular });
    }
    const fromNodeId = addNode(graph, points[0], "terminal");
    const toNodeId = addNode(graph, points[points.length - 1], "terminal");
    addStroke(graph, index, {
      lineageId: `l${graph.nextId++}`,
      fromNodeId,
      toNodeId,
      impactIndex: graph.impactIndex,
      depth: 0,
      kind: "ring",
      intensity: randomBetween(random, 0.30, 0.62),
      reachesBoundary: false,
      sourceLength: polylineLength(points),
      points,
    });
  }
}

function stageRayRequest(stage: number) {
  const config = BREAKING_POINT_TUNING.generation;
  if (stage === 1) return config.primaryRaysStage1;
  if (stage === 2) return config.primaryRaysStage2;
  return config.primaryRaysStage3;
}

function primaryPathCount(stage: number, requested: number) {
  const topology = getTopology();
  const cap = stage === 1
    ? topology.primaryPathCountStage1
    : stage === 2
      ? topology.primaryPathCountStage2
      : topology.primaryPathCountStage3;
  // The legacy ray counts now describe available directional complexity.
  // The graph uses a smaller dominant backbone; recursive branches supply the
  // additional density without producing dozens of independent spokes.
  return Math.max(4, Math.min(requested, cap));
}

function selectEdgePathIndices(count: number, ratio: number, random: Random) {
  const target = Math.min(count, Math.ceil(count * clamp(ratio, 0, 1)));
  const chosen = new Set<number>();
  while (chosen.size < target) chosen.add(Math.floor(random() * count));
  return chosen;
}

function choosePrimaryAngles(pathCount: number, random: Random) {
  const config = BREAKING_POINT_TUNING.generation;
  return weightedPrimaryAngles(pathCount, random, config.primaryAngleJitter);
}

/**
 * Creates one guaranteed, physically integrated connection from a new impact
 * into the existing fracture network. The connecting segment has a small
 * controlled dogleg; it is not a straight decorative line between impact dots.
 * The same path continues onward to the display boundary.
 */
function addNetworkConnectionPrimary(
  graph: MutableGraph,
  index: SpatialIndex,
  impact: FractureImpact,
  target: NonNullable<ReturnType<typeof nearestNetworkDirection>>,
  random: Random,
  lineageId: string,
): FractureStroke[] {
  const nodeId = splitExistingStrokeAt(
    graph, index, target.strokeId, target.segmentIndex, target.point,
  );
  if (!nodeId) return [];

  const angle = target.angle;
  const radius = impact.radius;
  const rim = {
    x: impact.x + Math.cos(angle) * radius * 0.56,
    y: impact.y + Math.sin(angle) * radius * 0.56,
  };
  const dx = target.point.x - rim.x;
  const dy = target.point.y - rim.y;
  const length = Math.max(1, Math.hypot(dx, dy));
  const normal = { x: -dy / length, y: dx / length };
  const bend = Math.min(length * 0.055, Math.min(graph.width, graph.height) * 0.018) * (random() < 0.5 ? -1 : 1);
  const midpointT = randomBetween(random, 0.42, 0.58);
  const mid = {
    x: lerp(rim.x, target.point.x, midpointT) + normal.x * bend,
    y: lerp(rim.y, target.point.y, midpointT) + normal.y * bend,
  };
  const incomingPoints = [{ x: impact.x, y: impact.y }, rim, mid, target.point];
  const outgoingPoints = tracePrimaryToBoundary(
    target.point,
    angle + randomBetween(random, -0.035, 0.035),
    graph.width,
    graph.height,
    random,
  );
  const endpoint = outgoingPoints[outgoingPoints.length - 1];
  const boundaryNodeId = addNode(graph, endpoint, "boundary");
  const first = addStroke(graph, index, {
    lineageId,
    fromNodeId: impact.nodeId,
    toNodeId: nodeId,
    impactIndex: graph.impactIndex,
    depth: 0,
    kind: "primary",
    intensity: randomBetween(random, 0.76, 1),
    reachesBoundary: false,
    sourceLength: polylineLength(incomingPoints) + polylineLength(outgoingPoints),
    points: incomingPoints,
  });
  const second = addStroke(graph, index, {
    lineageId,
    fromNodeId: nodeId,
    toNodeId: boundaryNodeId,
    impactIndex: graph.impactIndex,
    depth: 0,
    kind: "primary",
    intensity: randomBetween(random, 0.76, 1),
    reachesBoundary: true,
    sourceLength: polylineLength(incomingPoints) + polylineLength(outgoingPoints),
    points: outgoingPoints,
  });
  return [first, second].filter((stroke): stroke is FractureStroke => !!stroke);
}

function buildImpact(
  graph: MutableGraph,
  index: SpatialIndex,
  anchor: ImpactAnchor,
  seed: number,
  stage: number,
) {
  const random = createRandom(seed);
  const config = BREAKING_POINT_TUNING.generation;
  const impactConfig = BREAKING_POINT_TUNING.impact;
  const radius = clamp(Math.min(graph.width, graph.height) * impactConfig.radiusRatio, impactConfig.minimumRadius, impactConfig.maximumRadius);
  const x = clamp(anchor.x, 2, graph.width - 2);
  const y = clamp(anchor.y, 2, graph.height - 2);
  const impact: FractureImpact = {
    x, y, radius,
    centre: buildCentre(x, y, radius, random),
    seed,
    nodeId: addNode(graph, { x, y }, "impact"),
  };
  const impactPoint = { x, y };

  const requestedRayCount = stageRayRequest(stage);
  const rayCount = primaryPathCount(stage, requestedRayCount);
  const edgeRatio = (BREAKING_POINT_TUNING.generation as typeof BREAKING_POINT_TUNING.generation & { primaryEdgeReachRatio?: number }).primaryEdgeReachRatio ?? 0.9;
  const edgeIndices = selectEdgePathIndices(rayCount, edgeRatio, random);
  const angles = choosePrimaryAngles(rayCount, random);
  const cardinalAngles = [0, Math.PI / 2, Math.PI, -Math.PI / 2] as const;
  const cardinalCount = stage >= 3 ? Math.min(getTopology().primaryPathCountStage3, config.stage3EdgeRayCount, cardinalAngles.length) : 0;

  const primaryStrokeIds: string[] = [];
  let pathStartIndex = 0;

  // For every impact after the first, reserve one dominant path to physically
  // join the old network. Its continuation still reaches the display boundary.
  const nearest = nearestNetworkDirection(impactPoint, graph.strokes);
  const shouldConnect = graph.strokes.length > 0 && nearest &&
    nearest.distance <= Math.max(
      Math.min(graph.width, graph.height) * config.connectorDistanceRatio,
      graph.width * 0.85,
    );
  const connectionCount = shouldConnect && getTopology().impactConnectionRayCount > 0 ? 1 : 0;
  for (let i = 0; i < connectionCount; i++) {
    const lineageId = `l${graph.nextId++}`;
    const connected = addNetworkConnectionPrimary(graph, index, impact, nearest!, random, lineageId);
    primaryStrokeIds.push(...connected.map((stroke) => stroke.id));
    if (connected.length) pathStartIndex++;
  }

  // Reserve the cardinal directions after the connection path has claimed its
  // slot, so the guaranteed network link cannot consume one of the four
  // stage-three screen-edge coverage directions.
  for (let i = 0; i < cardinalCount && pathStartIndex + i < rayCount; i++) {
    angles[pathStartIndex + i] = cardinalAngles[i];
    edgeIndices.add(pathStartIndex + i);
  }

  for (let i = pathStartIndex; i < rayCount; i++) {
    const angle = angles[i];
    const startOffset = radius * randomBetween(random, 0.42, 0.76);
    const start = {
      x: x + Math.cos(angle) * startOffset,
      y: y + Math.sin(angle) * startOffset,
    };
    const edgeReach = edgeIndices.has(i);
    const edge = rayBoundaryDistance(start, angle, graph.width, graph.height);
    const desiredLength = edgeReach
      ? edge
      : Math.min(
        edge * randomBetween(random, config.primaryLengthMin, config.primaryLengthMax),
        Math.min(graph.width, graph.height) * 0.58,
      );
    const traced = edgeReach
      ? { points: tracePrimaryToBoundary(start, angle + randomBetween(random, -0.025, 0.025), graph.width, graph.height, random), reachesBoundary: true }
      : traceBranch(start, angle, desiredLength, graph.width, graph.height, random, config.pathKink * 0.82);
    // Start at the impact node and continue through the crushed centre to the
    // rim. The centre polygon is drawn over this origin, concealing the join.
    const points = [{ x, y }, ...traced.points];
    const lineageId = `l${graph.nextId++}`;
    const added = addPathToGraph(
      graph, index, points, impact.nodeId, "primary", randomBetween(random, 0.70, 1), 0,
      undefined, lineageId, edgeReach || traced.reachesBoundary, true,
      Math.max(8, radius * getTopology().intersectionStartExclusionRatio),
    );
    primaryStrokeIds.push(...added.map((stroke) => stroke.id));
  }

  // At later impacts, graph connections are created by path/segment collision,
  // not by drawing a separate straight connector between the two impact dots.
  const remainingGlobal = Math.max(0, config.maxStrokesTotal - graph.strokes.length);
  const localReserve = Math.min(getTopology().impactMicroStrokeCount + config.ringCountMax, Math.floor(remainingGlobal * 0.22));
  const branchBudget = Math.max(0, Math.min(config.maxBranchesPerImpact, remainingGlobal - localReserve));
  addRecursiveBranches(
    graph, index, primaryStrokeIds, random, branchBudget,
    radius * getTopology().intersectionStartExclusionRatio,
  );

  const microAllowance = Math.min(getTopology().impactMicroStrokeCount, Math.max(0, config.maxStrokesTotal - graph.strokes.length));
  if (microAllowance > 0) {
    const before = graph.strokes.length;
    addImpactMicroFractures(graph, index, impact, random);
    if (graph.strokes.length - before > microAllowance) {
      const excess = graph.strokes.splice(before + microAllowance);
      for (const stroke of excess) removeStrokeFromIndex(index, stroke.id);
    }
  }
  const ringAllowance = Math.max(0, config.maxStrokesTotal - graph.strokes.length);
  if (ringAllowance > 0) {
    const before = graph.strokes.length;
    addRings(graph, index, impact, random);
    if (graph.strokes.length - before > ringAllowance) {
      const excess = graph.strokes.splice(before + ringAllowance);
      for (const stroke of excess) removeStrokeFromIndex(index, stroke.id);
    }
  }
  return impact;
}

function cloneGraph(current: FractureModel): MutableGraph {
  return {
    width: current.width,
    height: current.height,
    nodes: current.nodes.map((node) => ({ ...node })),
    strokes: current.strokes.map((stroke) => ({ ...stroke, points: stroke.points.map((point) => ({ ...point })) })),
    nextId: current.nextId,
    impactIndex: current.impacts.length,
    maxStrokes: BREAKING_POINT_TUNING.generation.maxStrokesTotal,
  };
}

function makeEmptyGraph(width: number, height: number): MutableGraph {
  return {
    width,
    height,
    nodes: [],
    strokes: [],
    nextId: 1,
    impactIndex: 0,
    maxStrokes: BREAKING_POINT_TUNING.generation.maxStrokesTotal,
  };
}

/** Creates the first deterministic fracture graph. */
export function createFractureModel(
  width: number,
  height: number,
  anchor: ImpactAnchor,
  seed = BREAKING_POINT_TUNING.sequence.fixedSeed ?? Math.floor(Math.random() * 0x7fffffff),
): FractureModel {
  const graph = makeEmptyGraph(Math.max(1, width), Math.max(1, height));
  const index = makeSpatialIndex(graph.width, graph.height);
  const impact = buildImpact(graph, index, anchor, seed, 1);
  return {
    width: graph.width,
    height: graph.height,
    seed,
    impacts: [impact],
    strokes: graph.strokes,
    nodes: graph.nodes,
    stage: 1,
    nextId: graph.nextId,
  };
}

/** Adds a new impact into the existing graph without regenerating old geometry. */
export function extendFractureModel(current: FractureModel, anchor: ImpactAnchor): FractureModel {
  if (current.stage >= BREAKING_POINT_TUNING.sequence.maxImpactStages) return current;
  const graph = cloneGraph(current);
  const index = makeSpatialIndex(graph.width, graph.height);
  for (const stroke of graph.strokes) indexStroke(index, stroke);
  const nextStage = current.stage + 1;
  const nextSeed = (current.seed + Math.imul(nextStage, 0x45d9f3b)) >>> 0;
  const impact = buildImpact(graph, index, anchor, nextSeed, nextStage);
  return {
    ...current,
    impacts: [...current.impacts, impact].slice(0, BREAKING_POINT_TUNING.limits.maxImpacts),
    strokes: graph.strokes,
    nodes: graph.nodes,
    nextId: graph.nextId,
    stage: nextStage,
  };
}

/**
 * Returns structural metrics for deterministic tests and an optional developer
 * overlay. Primary reach is counted by logical path lineage, not split edges.
 */
export function getFractureGraphDiagnostics(model: FractureModel): FractureGraphDiagnostics {
  const primary = new Map<string, boolean>();
  const counts: Record<FractureKind, number> = { primary: 0, secondary: 0, hairline: 0, ring: 0 };
  let maximumBranchDepth = 0;
  for (const stroke of model.strokes) {
    counts[stroke.kind]++;
    maximumBranchDepth = Math.max(maximumBranchDepth, stroke.depth);
    if (stroke.kind === "primary") {
      primary.set(stroke.lineageId, (primary.get(stroke.lineageId) ?? false) || stroke.reachesBoundary);
    }
  }

  const parent = new Map<string, string>();
  const find = (id: string): string => {
    const previous = parent.get(id);
    if (!previous) { parent.set(id, id); return id; }
    if (previous === id) return id;
    const root = find(previous);
    parent.set(id, root);
    return root;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  const structuralNodeIds = new Set<string>();
  for (const node of model.nodes) {
    if (node.kind === "impact") structuralNodeIds.add(node.id);
  }
  for (const stroke of model.strokes) {
    if (stroke.kind === "ring") continue;
    structuralNodeIds.add(stroke.fromNodeId);
    structuralNodeIds.add(stroke.toNodeId);
    union(stroke.fromNodeId, stroke.toNodeId);
  }
  const components = new Set<string>();
  for (const id of structuralNodeIds) components.add(find(id));

  const primaryCount = primary.size;
  const edgeCount = [...primary.values()].filter(Boolean).length;
  return {
    nodeCount: model.nodes.length,
    edgeCount: model.strokes.length,
    primaryPathCount: primaryCount,
    edgeReachingPrimaryPathCount: edgeCount,
    primaryEdgeReachRatio: primaryCount ? edgeCount / primaryCount : 1,
    connectedComponentCount: components.size,
    junctionCount: model.nodes.filter((node) => node.kind === "junction").length,
    maximumBranchDepth,
    strokesByKind: counts,
  };
}
