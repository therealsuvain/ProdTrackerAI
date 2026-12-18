/**
 * Visual/game-loop tuning for the first playable hole.
 * These are presentation defaults, not values taken from the Nintendo manual.
 */
export const GOLF_PRESENTATION_TUNING = {
  canvas: {
    width: 256,
    height: 224,
  },
  swing: {
    puttingMeterDurationMs: 920,
    fullShotFlightDurationMs: 1350,
    puttFlightDurationMs: 620,
    ballArcHeightPx: 24,
  },
  gameplay: {
    holeOutRadiusYards: 0.55,
    puttingAutoSelectDistanceYards: 33,
    puttingGrainDirectionDegrees: 22.5,
    puttingGrainStrength: 0.24,
  },
} as const;
