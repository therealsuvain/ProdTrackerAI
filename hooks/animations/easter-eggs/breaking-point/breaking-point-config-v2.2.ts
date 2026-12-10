/**
 * Breaking Point v2.2 — Realistic laminated tempered-glass fracture tuning.
 *
 * Distances and stroke widths are React Native layout units (dp).
 * Opacity values are normalized from 0 to 1.
 * All geometry is computed deterministically on tap — never inside a frame loop.
 */
export const BREAKING_POINT_TUNING = {
  sequence: {
    /** Cumulative tap impacts before the separate final shatter phase. */
    maxImpactStages: 3,
    /** Set to a number while tuning to reproduce the exact same fracture graph. */
    fixedSeed: null as number | null,
  },

  impact: {
    /** Compact crushed-glass pit radius relative to shorter screen dimension. */
    radiusRatio: 0.019,
    minimumRadius: 6.5,
    maximumRadius: 11.5,
    centreVertexCount: 9,
    centreIrregularity: 0.42,
    chipCountMin: 6,
    chipCountMax: 10,
    dustCountMin: 10,
    dustCountMax: 16,
    microSplinterMin: 11,
    microSplinterMax: 17,
  },

  generation: {
    /** Primary ray counts per impact stage (preserving tuned Stage 1 drama). */
    primaryRaysStage1: 15,
    primaryRaysStage2: 9,
    primaryRaysStage3: 11,

    /** How many primary rays are energized to reach a screen edge per stage. */
    stage1EdgeRunners: 15,
    stage2EdgeRunners: 5,
    stage3EdgeRunners: 7,

    /** Smooth sweeping arc curvature (radians per 100 dp of travel). */
    curvatureMax: 0.24,
    /** Occasional decisive angular stress kinks along a propagating crack. */
    kinkChance: 0.22,
    kinkMin: 0.08,
    kinkMax: 0.26,

    /** Free-edge stress attraction: cracks approaching a bezel gently bend
     *  toward a more perpendicular exit, like real tempered glass. */
    edgePullDistanceRatio: 0.14,
    edgePullStrength: 0.18,

    /** Step size transitions from crisp detail near impacts to sweeping runs far out. */
    stepNearPx: 13,
    stepFarPx: 30,

    /** Y-bifurcation (high-velocity crack splitting into two diverging fronts). */
    bifurcateChanceStage1: 0.24,
    bifurcateChanceStage2: 0.34,
    bifurcateChanceStage3: 0.42,
    bifurcateMinDist: 44,
    bifurcateAngleMin: 0.28,
    bifurcateAngleMax: 0.66,

    /** Laminated-glass en-echelon "step-over" nucleation:
     *  High-energy cracks that hit an older seam steeply terminate in a true T-junction,
     *  then transmit shock across the adhesive layer to nucleate a laterally offset
     *  continuation crack on the far side (never a fake X-crossing). */
    stepOverChanceStage2: 0.72,
    stepOverChanceStage3: 0.68,
    stepOverMaxPerStage: 5,
    stepOverMaxHopsStage2: 1,
    stepOverMaxHopsStage3: 2,
    stepOverMinSinAngle: 0.72, // ~46 deg minimum incidence angle against the hit wall
    stepOverLateralMin: 5.5,
    stepOverLateralMax: 14.0,
    stepOverEnergyRetention: 0.74,

    /** Interlocking chord bridges connecting adjacent rays into closed glass shards. */
    collarRadiusMin: 1.35,
    collarRadiusMax: 2.45,
    innerWebRadiusMin: 2.9,
    innerWebRadiusMax: 6.0,
    outerBridgeMinPx: 72,
    outerBridgeMaxPx: 185,
    chordMaxGapRad: 1.35,
    shardSheenChance: 0.38,

    /** Cross-stage stress coupling:
     *  Later taps wake stalled tips, bridge impacts, pop branches off older kinks,
     *  and flexurally snap adjacent glass wedges. */
    stage2TipExtensions: 4,
    stage2BridgeCount: 2,
    stage3BridgeCount: 2,
    stage2KinkBranchCount: 4,
    stage3KinkBranchCount: 5,
    kinkMinTurnRad: 0.14,
    stage2CrossPaneCount: 6,
    stage3CrossPaneCount: 10,
    stage3OldImpactShockSplinters: 3,

    /** Trapped-wedge comminution & wall spalling when a tap lands inside a narrow shard. */
    trappedRayThresholdPx: 78,
    wallSpallCountMin: 2,
    wallSpallCountMax: 4,
    wallSpallLengthMin: 6,
    wallSpallLengthMax: 16,
    maxSpallSitesPerStage: 4,

    /** Fine secondary stress hairlines off major cracks. */
    hairlineChance: 0.44,

    /** Hard ceiling on total strokes across all 3 cumulative stages. */
    maxStrokesTotal: 540,
  },

  appearance: {
    /** Unified thinness knob (~14% thinner than v2.1).
     *  Scales all 5 stroke widths AND cleavage offsets proportionally so dark occlusion,
     *  highlight, and hot-glint stay tightly locked together. */
    strokeScale: 0.86,
    /** Lower stroke floor so scaled hairlines & hot-glints stay razor-sharp. */
    minStrokeWidth: 0.125,

    /** Base physical stroke widths in dp (multiplied by strokeScale in renderer). */
    primaryWidth: 1.05,
    secondaryWidth: 0.72,
    chordWidth: 0.60,
    hairlineWidth: 0.35,
    microWidth: 0.40,

    /** Normalized overhead-left ambient light vector for directional specular sheen. */
    lightDirX: -0.42,
    lightDirY: -0.907,

    /** Glass thickness parallax offsets (tight offsets scale with strokeScale). */
    occlusionOffset: 0.55,
    cleavageOffset: -0.32,
    echoOffset: 1.08,
    glintOffset: -0.16,

    /** Multi-pass glass optical colors & opacities (calibrated for dark & light UI). */
    occlusionColor: "#04070B",
    occlusionOpacity: 0.80,
    cleavageColor: "#C8DCF2",
    cleavageOpacity: 0.24,
    echoColor: "#D8EAFC",
    echoOpacity: 0.30,
    specularColor: "#F2F8FF",
    specularMinOpacity: 0.24,
    specularMaxOpacity: 0.92,
    hotGlintColor: "#FFFFFF",
    hotGlintThreshold: 0.56,
    hotGlintOpacity: 0.88,

    /** Whisper-subtle ambient sheen on slightly tilted closed glass shards. */
    shardSheenColor: "#E4F1FF",
    shardSheenMin: 0.020,
    shardSheenMax: 0.058,

    /** Frosted pulverized-glass crater appearance under each tap point. */
    pitShadowColor: "#05080D",
    pitShadowOpacity: 0.58,
    pitFrostColor: "#DCEAF8",
    pitFrostOpacity: 0.24,
    pitChipFillColor: "#EEF6FF",
    pitChipRimColor: "#FFFFFF",
  },

  limits: {
    maxPointsPerStroke: 48,
    maxImpacts: 3,
  },

  audio: {
    smallCrackVolume: 0.82,
    shatterVolume: 0.95,
  },
} as const;

export type BreakingPointTuning = typeof BREAKING_POINT_TUNING;
