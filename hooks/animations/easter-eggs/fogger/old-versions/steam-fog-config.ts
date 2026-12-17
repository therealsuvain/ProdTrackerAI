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
        /** Max simultaneous falling water drips. */
        maxActiveDrips: number;
        /** Ambient condensation drops spawned right as the fog settles. */
        ambientDripCount: number;
    };
    audio: {
        steamBlastVolume: number;
        wipeSqueakVolume: number;
        dripVolume: number;
        clearChimeVolume: number;
    };
};

export const STEAM_FOG_TUNING: SteamFogConfig = {
    timing: {
        steamBlastDurationMs: 1450,
        condenseDurationMs: 1250,
        wipeUnlockProgress: 0.65,
        promptDelayMs: 1400,
        idleAutoThawMs: 15000,
        thawDurationMs: 750,
    },
    visuals: {
        fogOpacity: 0.93,
        highlightBoostOpacity: 0.34,
    },
    wipe: {
        clearThreshold: 0.84,
        brushSizeRange: [64, 86],
        dripSpawnDistanceRange: [115, 180],
        maxActiveDrips: 7,
        ambientDripCount: 3,
    },
    audio: {
        steamBlastVolume: 0.85,
        wipeSqueakVolume: 0.65,
        dripVolume: 0.45,
        clearChimeVolume: 0.5,
    },
};