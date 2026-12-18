import { GOLF_TUNING } from './golf-tuning';
import type { PuttInput, PuttResult } from './golf-types';

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const normalizeDegrees = (degrees: number) => ((degrees % 360) + 360) % 360;

/**
 * NES-style putting uses two A presses. The second press starts the downswing
 * and fixes roll power; the green's grain then nudges the ball's path.
 */
export function calculatePutt(input: PuttInput): PuttResult {
  const { downswingStartPosition, targetDistanceYards, aimDegrees, grainDirectionDegrees, grainStrength } = input;
  if (![downswingStartPosition, targetDistanceYards, aimDegrees, grainDirectionDegrees, grainStrength].every(Number.isFinite)) {
    throw new TypeError('Putt inputs must all be finite numbers.');
  }
  if (targetDistanceYards < 0) throw new RangeError('targetDistanceYards cannot be negative.');
  if (grainStrength < 0 || grainStrength > 1) throw new RangeError('grainStrength must be between 0 and 1.');

  const powerFactor = clamp(1 - downswingStartPosition, 0, 1);
  const baseRollYards = powerFactor * GOLF_TUNING.putting.maxPowerRollYards;
  const relativeGrainAngle = (normalizeDegrees(grainDirectionDegrees - aimDegrees) * Math.PI) / 180;
  const grainMagnitude = grainStrength * GOLF_TUNING.putting.grainEffectAtFullStrengthYards;
  const grainAdjustmentYards = Math.cos(relativeGrainAngle) * grainMagnitude;
  const lateralBreakYards = clamp(
    Math.sin(relativeGrainAngle) * grainMagnitude,
    -GOLF_TUNING.putting.maxLateralBreakYards,
    GOLF_TUNING.putting.maxLateralBreakYards,
  );

  return {
    powerFactor,
    baseRollYards,
    grainAdjustmentYards,
    finalRollYards: Math.max(0, baseRollYards + grainAdjustmentYards),
    lateralBreakYards,
    remainingDistanceYards: Math.max(0, targetDistanceYards - (baseRollYards + grainAdjustmentYards)),
    overshootYards: Math.max(0, baseRollYards + grainAdjustmentYards - targetDistanceYards),
  };
}
