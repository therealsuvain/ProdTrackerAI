export type DropBoundaryBehavior = "slide" | "stop" | "ignore";

export type SteamFogConfig = {
  timing: {
    /** Pressurized white steam blast shooting up from the bottom edge. */
    steamBlastDurationMs: number;
    /** Time for full-screen condensation to coat the glass behind the steam. */
    condenseDurationMs: number;
    /** Fraction of condenseDurationMs before wiping unlocks. */
    wipeUnlockProgress: number;
    /** Idle delay after fog settles before showing "WIPE TO CLEAR". */
    promptDelayMs: number;
    /** Auto-evaporate failsafe if the user stops wiping. */
    idleAutoThawMs: number;
    /** Smooth evaporation duration once clearThreshold or failsafe is hit. */
    thawDurationMs: number;
  };
  visuals: {
    /** Overall opacity of Misty Condensation on Glass.png (0–1). */
    fogOpacity: number;
    /** Extra Screen-blended highlight boost from condensation-overlay.jpg (0–1). */
    highlightBoostOpacity: number;
  };
  wipe: {
    /** Fraction of screen cleared (0–1) to trigger automatic warm evaporation. */
    clearThreshold: number;
    /** Base stamp width (dp) for [fast swipe, slow drag]. */
    brushSizeRange: readonly [number, number];
    /** Distance dragged (dp) between gravity water drips breaking loose. */
    dripSpawnDistanceRange: readonly [number, number];
    /** Max simultaneous actively moving water drips. */
    maxActiveDrips: number;
    /** Ambient condensation drops spawned right as the fog settles. */
    ambientDripCount: number;
    /** Width (dp) of the channel carved through fog behind falling drops. */
    dripTrackWidthDp: number;
    /** Erase strength (0–1) of drop trails carved through fog. */
    dripTrackOpacity: number;
    /** Max brush dabs allowed per spatial cell (prevents infinite over-scrubbing). */
    maxStampsPerCell: number;
    /** Global brush stamp budget before evicting oldest streaky pass. */
    maxBrushStamps: number;
    /** Grace window (ms) before a finger-spawned drop can be wiped by the same swipe. */
    fingerDripGraceMs: number;
    /** Extra drip distance credit (dp) added when wiping over an existing drop. */
    wipedDropMoistureBoostDp: number;
  };
  drops: {
    /** Height range (dp) for finger-spawned teardrop sprites. */
    sizeRangeDp: readonly [number, number];
    /** Height range (dp) for ambient drops spawned as fog settles. */
    ambientSizeRangeDp: readonly [number, number];
    /** Initial downward speed range (dp/s). */
    initialSpeedRange: readonly [number, number];
    /** Terminal downward speed range (dp/s). */
    maxSpeedRange: readonly [number, number];
    /** Downward gravity acceleration (dp/s^2). */
    gravityAccel: number;
    /** Horizontal meander amplitude multiplier for organic curved paths. */
    wobbleSlopeRange: readonly [number, number];
    /** Max sprite tilt angle (deg) while falling freely (C1). */
    maxTiltDeg: number;
    /** How falling fog drops react when hitting a wiped patch below them (C3). */
    boundaryBehavior: DropBoundaryBehavior;
    /** Fraction of speed retained while sliding along a wipe rim. */
    slideSpeedFactor: number;
    /** Minimum lateral speed (dp/s) while sliding around a wipe edge. */
    minSlideSpeed: number;
    /** Max distance (dp) scanned left/right to find a way around a wipe below. */
    maxSlideScanDp: number;
    /** Max distance (dp) a drop can slide along a rim before clinging to a stop. */
    maxSlideDistanceDp: number;
    /** Max sprite tilt angle (deg) while hugging a wipe boundary. */
    slideMaxTiltDeg: number;
    /** Separate cap for stopped/clinging drops so they never block new active drops. */
    maxClingingDrips: number;
    /** Seconds a clinging drop stays on the rim before gently drying away if untouched. */
    clingingLifetimeSec: number;
  };
  clearTrail: {
    /** Enable ephemeral tapered wet wakes on already-cleared glass (C4). */
    enabled: boolean;
    /** Seconds each wet wake segment takes to taper and evaporate. */
    wakeLifetimeSec: number;
    /** Base ribbon opacity (0–1) right behind the droplet. */
    wakeOpacity: number;
    /** Specular edge highlight opacity (0–1) on fresh wake segments. */
    wakeSpecularOpacity: number;
    /** Max active wake segments tracked simultaneously. */
    maxWakeSegments: number;
    /** Leave sparse wipeable water micro-beads along clear-glass wakes. */
    microBeadsEnabled: boolean;
    /** Travel spacing (dp) between shed micro-beads on clear glass. */
    microBeadSpacingRangeDp: readonly [number, number];
    /** Radius range (dp) for shed micro-beads. */
    microBeadRadiusRangeDp: readonly [number, number];
    /** Evaporation lifetime range (seconds) for untouched micro-beads. */
    microBeadLifetimeRangeSec: readonly [number, number];
    /** Master visibility multiplier (0–1) for micro-beads. */
    microBeadOpacity: number;
    /** Max simultaneous micro-beads on cleared glass. */
    maxMicroBeads: number;
  };
  audio: {
    steamBlastVolume: number;
    wipeSqueakVolume: number;
    dripVolume: number;
    clearChimeVolume: number;
    /** Pause squeak loop if finger stops moving for longer than this (ms). */
    wipeMotionTimeoutMs: number;
    /** Playback rate range [slow rub, fast swipe] for dynamic squeak pitch. */
    wipePitchRange: readonly [number, number];
    thwopVolume: number;
  };
};

export const STEAM_FOG_TUNING: SteamFogConfig = {
  timing: {
    steamBlastDurationMs: 1450,
    condenseDurationMs: 1250,
    wipeUnlockProgress: 0.65,
    promptDelayMs: 1400,
    idleAutoThawMs: 9000,
    thawDurationMs: 750,
  },
  visuals: {
    fogOpacity: 0.93,
    highlightBoostOpacity: 0.34,
  },
  wipe: {
    clearThreshold: 0.8,
    brushSizeRange: [64, 86],
    dripSpawnDistanceRange: [115, 180],
    maxActiveDrips: 7,
    ambientDripCount: 3,
    dripTrackWidthDp: 2.8,
    dripTrackOpacity: 0.86,
    maxStampsPerCell: 2,
    maxBrushStamps: 1200,
    fingerDripGraceMs: 240,
    wipedDropMoistureBoostDp: 36,
  },
  drops: {
    sizeRangeDp: [11, 17],
    ambientSizeRangeDp: [12, 16],
    initialSpeedRange: [14, 26],
    maxSpeedRange: [52, 92],
    gravityAccel: 72,
    wobbleSlopeRange: [0.42, 0.72],
    maxTiltDeg: 55,
    boundaryBehavior: "slide",
    slideSpeedFactor: 0.62,
    minSlideSpeed: 20,
    maxSlideScanDp: 125,
    maxSlideDistanceDp: 145,
    slideMaxTiltDeg: 78,
    maxClingingDrips: 10,
    clingingLifetimeSec: 12,
  },
  clearTrail: {
    enabled: true,
    wakeLifetimeSec: 0.55,
    wakeOpacity: 0.14,
    wakeSpecularOpacity: 0.24,
    maxWakeSegments: 160,
    microBeadsEnabled: true,
    microBeadSpacingRangeDp: [34, 64],
    microBeadRadiusRangeDp: [0.5, 1],//[1.1, 2.0],
    microBeadLifetimeRangeSec: [2.6, 4.4],
    microBeadOpacity: 1.0,
    maxMicroBeads: 42,
  },
  audio: {
    steamBlastVolume: 0.85,
    wipeSqueakVolume: 0.25,
    dripVolume: 0.45,
    clearChimeVolume: 0.5,
    wipeMotionTimeoutMs: 95,
    wipePitchRange: [0.92, 1.24],
    thwopVolume: 1.0,
  },
};
