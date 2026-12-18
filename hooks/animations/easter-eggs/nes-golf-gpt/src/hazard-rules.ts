import type { HazardResolution, HazardType } from './golf-types';

/**
 * Manual-specific hazard behavior. The actual drop coordinates belong to each
 * hole's Phase 2 terrain map and are intentionally not guessed here.
 */
export function resolveHazard(
  hazard: HazardType,
  holeNumber: number,
  options: { woodsException?: boolean } = {},
): HazardResolution | null {
  if (!Number.isInteger(holeNumber) || holeNumber < 1 || holeNumber > 18) {
    throw new RangeError('holeNumber must be between 1 and 18.');
  }

  if (hazard === 'woods') {
    if (options.woodsException) return null;
    return { hazard, penaltyStrokes: 2, action: 'replay-from-previous-position' };
  }

  if (hazard === 'out-of-bounds' || hazard === 'off-screen') {
    return { hazard, penaltyStrokes: 2, action: 'replay-from-previous-position' };
  }

  if (hazard === 'pond' && [5, 8, 18].includes(holeNumber)) {
    return { hazard, penaltyStrokes: 2, action: 'replay-from-previous-position' };
  }

  if (hazard === 'pond' || hazard === 'water' || hazard === 'river' || hazard === 'ocean') {
    return { hazard, penaltyStrokes: 1, action: 'drop-at-designated-location' };
  }

  return null;
}
