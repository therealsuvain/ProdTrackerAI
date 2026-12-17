import type { SkCanvas } from "@shopify/react-native-skia";

import {
  drawOctopusFogMask,
  drawOctopusVisual,
  getOctopusResidualFogFade,
  isPointSweptByOctopus,
  OCTOPUS_TENTACLE_EXIT_DURATION_MS,
  OCTOPUS_TENTACLE_SWEEP_PROGRESS,
  OCTOPUS_TENTACLE_THWOP_PROGRESS,
} from "./exit-octopus-tentacle";
import {
  createExitRendererResources,
  STEAM_FOG_EXIT_VARIANTS,
  type ExitOptionalImages,
  type ExitRendererResources,
  type SteamFogExitVariant,
} from "./exit-shared";
import {
  drawTidalWaveFogMask,
  drawTidalWaveVisual,
  getTidalWaveCrestY,
  getTidalWaveResidualFogFade,
  isPointSweptByTidalWave,
  TIDAL_WAVE_AUDIO_PROGRESS,
  TIDAL_WAVE_EXIT_DURATION_MS,
} from "./exit-tidal-wave-v3";
import {
  drawWhaleTailFogMask,
  drawWhaleTailVisual,
  getWhaleTailResidualFogFade,
  isPointSweptByWhaleTail,
  WHALE_TAIL_EXIT_DURATION_MS,
  WHALE_TAIL_SWEEP_PROGRESS,
  WHALE_TAIL_THWOP_PROGRESS,
} from "./exit-whale-tail";

export {
  createExitRendererResources,
  getTidalWaveCrestY,
  STEAM_FOG_EXIT_VARIANTS,
  type ExitOptionalImages,
  type ExitRendererResources,
  type SteamFogExitVariant,
};

export type ExitAudioStage = "impact" | "sweep" | "wash";

export type ExitAudioCueEvent = {
  stage: ExitAudioStage;
  atProgress: number;
};

/** Per-variant durations (ms) sourced directly from each exit module. */
export const EXIT_DURATIONS_MS: Record<SteamFogExitVariant, number> = {
  whaleTail: WHALE_TAIL_EXIT_DURATION_MS,
  tidalWave: TIDAL_WAVE_EXIT_DURATION_MS,
  octopusTentacle: OCTOPUS_TENTACLE_EXIT_DURATION_MS,
};

/**
 * Ordered audio timeline (0..1) sourced directly from each exit module's phase
 * breakpoints so SFX stay automatically locked to visual timing:
 *   - whaleTail:       impact ("thwop") at landing -> sweep scrub when sweep starts
 *   - octopusTentacle: impact ("thwop") at landing -> sweep wiper when sweep starts
 *   - tidalWave:       wash wave sound right at surge start
 */
export const EXIT_AUDIO_TIMELINE: Record<
  SteamFogExitVariant,
  readonly ExitAudioCueEvent[]
> = {
  whaleTail: [
    { stage: "impact", atProgress: WHALE_TAIL_THWOP_PROGRESS },
    { stage: "sweep", atProgress: WHALE_TAIL_SWEEP_PROGRESS },
  ],
  octopusTentacle: [
    { stage: "impact", atProgress: OCTOPUS_TENTACLE_THWOP_PROGRESS },
    { stage: "sweep", atProgress: OCTOPUS_TENTACLE_SWEEP_PROGRESS },
  ],
  tidalWave: [{ stage: "wash", atProgress: TIDAL_WAVE_AUDIO_PROGRESS }],
};

export function pickRandomExitVariant(): SteamFogExitVariant {
  const idx = Math.floor(Math.random() * STEAM_FOG_EXIT_VARIANTS.length);
  return STEAM_FOG_EXIT_VARIANTS[idx];
}

export function getExitResidualFogFade(
  variant: SteamFogExitVariant,
  p: number,
): number {
  if (variant === "whaleTail") return getWhaleTailResidualFogFade(p);
  if (variant === "tidalWave") return getTidalWaveResidualFogFade(p);
  return getOctopusResidualFogFade(p);
}

export function drawExitFogMask(
  c: SkCanvas,
  variant: SteamFogExitVariant,
  p: number,
  width: number,
  height: number,
  seed: number,
  res: ExitRendererResources,
  images?: ExitOptionalImages,
): void {
  if (p <= 0.001) return;

  if (variant === "whaleTail") {
    drawWhaleTailFogMask(c, p, width, height, res, images?.whaleTailFluke);
    return;
  }
  if (variant === "tidalWave") {
    drawTidalWaveFogMask(c, p, width, height, seed, res, images?.tidalWaveCrest);
    return;
  }
  drawOctopusFogMask(c, p, width, height, seed, res, images?.octopusTentacle);
}

export function isPointSweptByExit(
  variant: SteamFogExitVariant,
  p: number,
  px: number,
  py: number,
  width: number,
  height: number,
  seed: number,
  images?: ExitOptionalImages,
): boolean {
  if (p <= 0.01) return false;

  if (variant === "whaleTail") {
    return isPointSweptByWhaleTail(
      p,
      px,
      py,
      width,
      height,
      images?.whaleTailFluke,
    );
  }
  if (variant === "tidalWave") {
    return isPointSweptByTidalWave(
      p,
      px,
      py,
      width,
      height,
      images?.tidalWaveCrest,
    );
  }
  return isPointSweptByOctopus(
    p,
    px,
    py,
    width,
    height,
    seed,
    images?.octopusTentacle,
  );
}

export function drawExitVisual(
  c: SkCanvas,
  variant: SteamFogExitVariant,
  p: number,
  width: number,
  height: number,
  seed: number,
  images: ExitOptionalImages,
  res: ExitRendererResources,
): void {
  if (p <= 0.001 || p >= 0.999) return;

  if (variant === "whaleTail") {
    drawWhaleTailVisual(c, p, width, height, images.whaleTailFluke, res);
    return;
  }
  if (variant === "tidalWave") {
    drawTidalWaveVisual(
      c,
      p,
      width,
      height,
      seed,
      images.tidalWaveCrest,
      res,
      images.waterDrops,
    );
    return;
  }
  drawOctopusVisual(c, p, width, height, seed, images.octopusTentacle, res);
}
