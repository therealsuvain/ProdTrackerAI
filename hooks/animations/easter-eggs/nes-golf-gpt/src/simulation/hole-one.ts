import { resolveHazard } from '../hazard-rules';
import type { HazardType, Lie, ShotResult } from '../golf-types';

/**
 * Phase 2 prototype geometry for a playable Hole 1.
 * The manual supplies Hole 1's 390 yd / Par 4 metadata, but not a digital map.
 * This is an authored, NES-style dogleg layout for the first playable slice,
 * not a claim that its terrain coordinates reproduce the original ROM.
 */
export const HOLE_ONE_LENGTH_YARDS = 390;
export const HOLE_ONE_PAR = 4;
export const HOLE_ONE_GRAIN_DIRECTION_DEGREES = 22.5;
export const HOLE_ONE_GRAIN_STRENGTH = 0.24;

export interface HolePosition {
  /** Distance measured along the hole's centreline from the tee. */
  progressYards: number;
  /** Signed distance from the centreline: negative is left, positive is right. */
  lateralYards: number;
}

export interface MapPoint {
  x: number;
  y: number;
}

export interface HoleOneLanding {
  impactPosition: HolePosition;
  finalPosition: HolePosition;
  impactMapPoint: MapPoint;
  finalMapPoint: MapPoint;
  lie: Lie;
  hazard: HazardType | null;
  penaltyStrokes: number;
  message: string;
}

const ROUTE: readonly MapPoint[] = [
  { x: 128, y: 210 },
  { x: 136, y: 177 },
  { x: 150, y: 147 },
  { x: 135, y: 119 },
  { x: 112, y: 91 },
  { x: 125, y: 66 },
  { x: 141, y: 43 },
];

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const distance = (a: MapPoint, b: MapPoint) => Math.hypot(b.x - a.x, b.y - a.y);

const routeSegments = ROUTE.slice(1).map((point, index) => ({
  start: ROUTE[index],
  end: point,
  length: distance(ROUTE[index], point),
}));
const routePixelLength = routeSegments.reduce((sum, segment) => sum + segment.length, 0);
const pixelsPerYard = routePixelLength / HOLE_ONE_LENGTH_YARDS;

/** Converts world coordinates (yards) into the 256 x 224 course bitmap. */
export function getHoleOneMapPoint(position: HolePosition): MapPoint {
  const progress = clamp(position.progressYards, 0, HOLE_ONE_LENGTH_YARDS);
  const targetDistancePx = (progress / HOLE_ONE_LENGTH_YARDS) * routePixelLength;
  let traversed = 0;
  let point = ROUTE[ROUTE.length - 1];
  let tangent = { x: 0, y: -1 };

  for (const segment of routeSegments) {
    if (targetDistancePx <= traversed + segment.length) {
      const localT = segment.length <= 0 ? 0 : (targetDistancePx - traversed) / segment.length;
      point = {
        x: segment.start.x + (segment.end.x - segment.start.x) * localT,
        y: segment.start.y + (segment.end.y - segment.start.y) * localT,
      };
      tangent = {
        x: (segment.end.x - segment.start.x) / segment.length,
        y: (segment.end.y - segment.start.y) / segment.length,
      };
      break;
    }
    traversed += segment.length;
  }

  // The right-hand normal in screen coordinates (Y grows downward).
  const normal = { x: -tangent.y, y: tangent.x };
  return {
    x: point.x + normal.x * position.lateralYards * pixelsPerYard,
    y: point.y + normal.y * position.lateralYards * pixelsPerYard,
  };
}

/** Local course direction in degrees: 0° points up-screen, positive rotates right. */
export function getHoleOneMapHeading(position: HolePosition): number {
  const progress = clamp(position.progressYards, 0, HOLE_ONE_LENGTH_YARDS);
  const targetDistancePx = (progress / HOLE_ONE_LENGTH_YARDS) * routePixelLength;
  let traversed = 0;
  for (const segment of routeSegments) {
    if (targetDistancePx <= traversed + segment.length) {
      const dx = segment.end.x - segment.start.x;
      const dy = segment.end.y - segment.start.y;
      return (Math.atan2(dx, -dy) * 180) / Math.PI;
    }
    traversed += segment.length;
  }
  const last = routeSegments[routeSegments.length - 1];
  return (Math.atan2(last.end.x - last.start.x, last.start.y - last.end.y) * 180) / Math.PI;
}

export function getDistanceToHoleOneCup(position: HolePosition): number {
  return Math.hypot(
    HOLE_ONE_LENGTH_YARDS - position.progressYards,
    position.lateralYards,
  );
}

function isInWater(position: HolePosition): boolean {
  return position.progressYards >= 112 && position.progressYards <= 157 &&
    position.lateralYards <= -25 && position.lateralYards >= -47;
}

function isInBunker(position: HolePosition): boolean {
  return position.progressYards >= 292 && position.progressYards <= 330 &&
    position.lateralYards >= 22 && position.lateralYards <= 39;
}

export function classifyHoleOneLie(position: HolePosition): Lie {
  const cupDistance = getDistanceToHoleOneCup(position);
  if (position.progressYards >= 354 && position.progressYards <= 416 &&
      Math.abs(position.lateralYards) <= 19 && cupDistance <= 43) {
    return Math.abs(position.lateralYards) <= 15 ? 'green' : 'fringe';
  }
  if (isInBunker(position)) return 'bunker';
  if (Math.abs(position.lateralYards) <= 19) return 'fairway';
  if (Math.abs(position.lateralYards) <= 43) return 'rough';
  return 'rough';
}

/**
 * Resolves the end of a full shot against the prototype hole's terrain.
 * Full shot heading is 0° straight up the course, 90° to the right.
 */
export function resolveHoleOneShot(
  previous: HolePosition,
  shot: ShotResult,
): HoleOneLanding {
  const bearing = (shot.aimDegrees * Math.PI) / 180;
  const forwardYards = Math.cos(bearing) * shot.totalDistanceYards;
  const lateralYards = Math.sin(bearing) * shot.totalDistanceYards + shot.lateralDriftYards;
  const impactPosition = {
    progressYards: previous.progressYards + forwardYards,
    lateralYards: previous.lateralYards + lateralYards,
  };
  const impactMapPoint = getHoleOneMapPoint(impactPosition);

  if (impactPosition.progressYards < -8 || impactPosition.progressYards > 428 ||
      Math.abs(impactPosition.lateralYards) > 52) {
    const resolution = resolveHazard('woods', 1);
    return {
      impactPosition,
      finalPosition: previous,
      impactMapPoint,
      finalMapPoint: getHoleOneMapPoint(previous),
      lie: classifyHoleOneLie(previous),
      hazard: 'woods',
      penaltyStrokes: resolution?.penaltyStrokes ?? 2,
      message: 'WOODS! TWO-STROKE PENALTY. PLAY AGAIN.',
    };
  }

  if (isInWater(impactPosition)) {
    const resolution = resolveHazard('water', 1);
    const dropPosition = { progressYards: 145, lateralYards: -20 };
    return {
      impactPosition,
      finalPosition: dropPosition,
      impactMapPoint,
      finalMapPoint: getHoleOneMapPoint(dropPosition),
      lie: 'rough',
      hazard: 'water',
      penaltyStrokes: resolution?.penaltyStrokes ?? 1,
      message: 'WATER HAZARD! ONE-STROKE PENALTY. DROP POSITION.',
    };
  }

  if (isInBunker(impactPosition)) {
    return {
      impactPosition,
      finalPosition: impactPosition,
      impactMapPoint,
      finalMapPoint: impactMapPoint,
      lie: 'bunker',
      hazard: null,
      penaltyStrokes: 0,
      message: 'IN THE BUNKER.',
    };
  }

  const lie = classifyHoleOneLie(impactPosition);
  return {
    impactPosition,
    finalPosition: impactPosition,
    impactMapPoint,
    finalMapPoint: impactMapPoint,
    lie,
    hazard: null,
    penaltyStrokes: 0,
    message: lie === 'green' ? 'ON THE GREEN.' : lie === 'fringe' ? 'ON THE FRINGE.' : lie === 'rough' ? 'IN THE ROUGH.' : 'SHOT LANDED.',
  };
}

/** Resolve putting movement toward the cup, with lateral grain break. */
export function applyPuttMovement(
  start: HolePosition,
  rollYards: number,
  lateralBreakYards: number,
): HolePosition {
  const toCupProgress = HOLE_ONE_LENGTH_YARDS - start.progressYards;
  const toCupLateral = -start.lateralYards;
  const remaining = Math.max(0.001, Math.hypot(toCupProgress, toCupLateral));
  const forwardUnit = toCupProgress / remaining;
  const lateralUnit = toCupLateral / remaining;
  return {
    progressYards: start.progressYards + forwardUnit * rollYards,
    lateralYards: start.lateralYards + lateralUnit * rollYards + lateralBreakYards,
  };
}
