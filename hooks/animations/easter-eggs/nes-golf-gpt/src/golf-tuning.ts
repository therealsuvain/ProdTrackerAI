/**
 * Central tuning surface. Values not explicitly specified by the NES manual
 * are intentionally grouped here so the simulation can be tuned against playtests.
 */
export const GOLF_TUNING = {
  aiming: {
    directionCount: 16,
    degreesPerDirection: 22.5,
    minDegrees: 0,
    maxDegrees: 337.5,
  },
  wind: {
    maxSpeedMph: 15,
    directionCount: 8,
    /** Approximate conversion used by this first playable simulation, not a claim of ROM parity. */
    carryYardsPerMphAtFullFlight: 0.42,
    /** Crosswind displacement at full club carry, before curve. */
    lateralYardsPerMphAtFullFlight: 0.28,
  },
  swing: {
    backswingDurationMs: 1050,
    downswingDurationMs: 760,
    /** Meter coordinate for a straight hit. */
    straightImpactPosition: 0.68,
    /** Absolute distance from the white line treated as effectively straight. */
    straightTolerance: 0.035,
    /** Mapping from meter coordinate at the second press to shot power. */
    powerExponent: 0.78,
    minimumPower: 0.12,
    /** Impact error to maximum curve amount. */
    maxCurveError: 0.32,
    maxCurveLateralYards: 42,
    /** Slight distance loss for poor contact. */
    minimumContactDistanceFactor: 0.94,
    superShot: {
      enabled: true,
      club: '1W' as const,
      distanceYards: 306,
      maximumDownswingStartPosition: 0.025,
      maximumImpactError: 0.025,
    },
  },
  lie: {
    tee: 1,
    fairway: 1,
    rough: 0.82,
    bunker: 0.5,
    fringe: 0.86,
    green: 1,
  } satisfies Record<'tee' | 'fairway' | 'rough' | 'bunker' | 'fringe' | 'green', number>,
  roll: {
    wood: 0.12,
    iron: 0.075,
    wedge: 0.035,
    putter: 0,
    /** Bunker shots use half the listed flying distance; roll is reduced as well. */
    bunkerRollMultiplier: 0.35,
  },
  putting: {
    maxPowerRollYards: 33,
    grainEffectAtFullStrengthYards: 2.25,
    maxLateralBreakYards: 1.8,
  },
} as const;
