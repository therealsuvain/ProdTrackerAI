import { getClub } from './club-data';
import { GOLF_TUNING } from './golf-tuning';
import type { CompassDirection, Lie, ShotInput, ShotResult, Wind } from './golf-types';

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const normalizeDegrees = (degrees: number) => ((degrees % 360) + 360) % 360;

const WIND_BEARING: Record<CompassDirection, number> = {
  N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315,
};

function getWindComponents(wind: Wind, shotBearingDegrees: number) {
  if (wind.speedMph <= 0 || wind.direction === null) return { headTail: 0, cross: 0 };
  const bearingDifference = (WIND_BEARING[wind.direction] - normalizeDegrees(shotBearingDegrees)) * Math.PI / 180;
  return {
    headTail: wind.speedMph * Math.cos(bearingDifference),
    cross: wind.speedMph * Math.sin(bearingDifference),
  };
}

function getRollRatio(clubType: 'wood' | 'iron' | 'wedge' | 'putter', lie: Lie): number {
  const base = GOLF_TUNING.roll[clubType];
  return lie === 'bunker' ? base * GOLF_TUNING.roll.bunkerRollMultiplier : base;
}

export function validateWind(wind: Wind): void {
  if (!Number.isFinite(wind.speedMph) || wind.speedMph < 0 || wind.speedMph > GOLF_TUNING.wind.maxSpeedMph) {
    throw new RangeError(`Wind speed must be between 0 and ${GOLF_TUNING.wind.maxSpeedMph} MPH.`);
  }
  if (wind.speedMph > 0 && wind.direction === null) throw new Error('A non-zero wind speed requires a direction.');
}

/** Resolve a completed three-press full swing into a distance/curve result. */
export function calculateShot(input: ShotInput): ShotResult {
  const { club: clubId, lie, swing, aimDegrees, wind } = input;
  if (swing.phase !== 'complete' || swing.powerFactor === null || swing.impactError === null) {
    throw new Error('A full swing must be completed before calculating its shot.');
  }
  validateWind(wind);
  if (!Number.isFinite(aimDegrees)) throw new RangeError('aimDegrees must be finite.');

  const club = getClub(clubId);
  const nominalCarryYards = lie === 'bunker'
    ? club.bunkerYards
    : club.fairwayYards * GOLF_TUNING.lie[lie];
  const impactError = swing.impactError;
  const absoluteError = Math.abs(impactError);
  const impactQuality = clamp(1 - absoluteError / GOLF_TUNING.swing.maxCurveError, 0, 1);
  const contactFactor = GOLF_TUNING.swing.minimumContactDistanceFactor +
    (1 - GOLF_TUNING.swing.minimumContactDistanceFactor) * impactQuality;

  const isSuperShot = GOLF_TUNING.swing.superShot.enabled &&
    lie !== 'bunker' &&
    clubId === GOLF_TUNING.swing.superShot.club &&
    (swing.downswingStartPosition ?? 1) <= GOLF_TUNING.swing.superShot.maximumDownswingStartPosition &&
    absoluteError <= GOLF_TUNING.swing.superShot.maximumImpactError;

  const rawCarry = isSuperShot
    ? GOLF_TUNING.swing.superShot.distanceYards
    : nominalCarryYards * (swing.powerFactor ?? 0) * contactFactor;

  const windComponents = getWindComponents(wind, aimDegrees);
  const windCarryAdjustmentYards = windComponents.headTail *
    GOLF_TUNING.wind.carryYardsPerMphAtFullFlight * (rawCarry / Math.max(club.fairwayYards, 1));
  const carryYards = Math.max(0, rawCarry + windCarryAdjustmentYards);
  const rollYards = carryYards * getRollRatio(club.type, lie);

  let curve: ShotResult['curve'] = 'straight';
  if (impactError < -GOLF_TUNING.swing.straightTolerance) curve = 'slice';
  else if (impactError > GOLF_TUNING.swing.straightTolerance) curve = 'hook';

  // The meter error bends the flight; wind adds a separate cross-course displacement.
  const curveAmount = clamp(impactError / GOLF_TUNING.swing.maxCurveError, -1, 1);
  const curveDrift = curveAmount * GOLF_TUNING.swing.maxCurveLateralYards * (carryYards / Math.max(nominalCarryYards, 1));
  const windDrift = windComponents.cross * GOLF_TUNING.wind.lateralYardsPerMphAtFullFlight *
    (carryYards / Math.max(club.fairwayYards, 1));

  return {
    club: clubId,
    lie,
    aimDegrees: normalizeDegrees(aimDegrees),
    curve,
    impactError,
    impactQuality,
    powerFactor: swing.powerFactor,
    isSuperShot,
    nominalCarryYards,
    carryYards,
    rollYards,
    totalDistanceYards: carryYards + rollYards,
    windCarryAdjustmentYards,
    lateralDriftYards: curveDrift + windDrift,
  };
}

/** Convert a discrete D-pad heading into the original 16-way aim system. */
export function snapAimToOriginalDirection(degrees: number): number {
  const step = GOLF_TUNING.aiming.degreesPerDirection;
  return normalizeDegrees(Math.round(normalizeDegrees(degrees) / step) * step);
}

export function getWindBearing(direction: CompassDirection): number {
  return WIND_BEARING[direction];
}

/** Rotate one step through the original 16 discrete stance directions. */
export function adjustAim(degrees: number, direction: -1 | 1): number {
  const step = GOLF_TUNING.aiming.degreesPerDirection;
  return normalizeDegrees(snapAimToOriginalDirection(degrees) + step * direction);
}
