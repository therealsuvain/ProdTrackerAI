import { GOLF_TUNING } from './golf-tuning';
import type { CompassDirection, Wind } from './golf-types';

const DIRECTIONS: readonly CompassDirection[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

/**
 * Generate one wind reading when a hole loads. Inject rng in tests so the
 * result is deterministic. Zero-MPH wind has no direction marker in the HUD.
 */
export function generateHoleWind(rng: () => number = Math.random): Wind {
  const speedSample = rng();
  const directionSample = rng();
  if (speedSample < 0 || speedSample >= 1 || directionSample < 0 || directionSample >= 1) {
    throw new RangeError('rng must return values in the interval [0, 1).');
  }
  const speedMph = Math.floor(speedSample * (GOLF_TUNING.wind.maxSpeedMph + 1));
  if (speedMph === 0) return { direction: null, speedMph: 0 };
  const directionIndex = Math.min(DIRECTIONS.length - 1, Math.floor(directionSample * DIRECTIONS.length));
  return { direction: DIRECTIONS[directionIndex], speedMph };
}
