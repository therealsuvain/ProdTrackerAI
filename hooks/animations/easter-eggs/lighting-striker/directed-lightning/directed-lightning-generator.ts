import { generateLightningStrike } from "../lightning-generator";
import type { LightningGeneratorConfig } from "../old-versions/lightning-config";
import type { LightningPoint, LightningStrike } from "../lightning-types";

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Generate the existing multi-branch lightning geometry with a fixed impact
 * point. The bolt still starts just above the top of the screen; only its
 * horizontal origin and its endpoint are directed.
 *
 * This deliberately delegates to generateLightningStrike, so the directed
 * effect shares the existing branch geometry, reveal timing and renderer.
 */
export function generateDirectedLightningStrike(
  canvasWidth: number,
  canvasHeight: number,
  impactPoint: LightningPoint,
  originX: number,
  seed?: number,
): LightningStrike {
  if (
    !Number.isFinite(canvasWidth) ||
    !Number.isFinite(canvasHeight) ||
    canvasWidth <= 0 ||
    canvasHeight <= 0
  ) {
    throw new Error("Directed lightning canvas dimensions must be positive finite numbers.");
  }

  const targetX = clamp(impactPoint.x, 0, canvasWidth);
  const targetY = clamp(impactPoint.y, 2, canvasHeight);
  const startX = clamp(originX, 0, canvasWidth);

  // The existing generator calculates its endpoint from normalized ranges.
  // Fixing the footprint width/height to 1 and setting these ranges makes the
  // generated main channel terminate exactly at the requested target.
  const targetHeightRatio = targetY / canvasHeight;
  const originXRatio = startX / canvasWidth;
  const impactXOffsetRatio = (targetX - startX) / canvasWidth;

  const directedConfig: Partial<LightningGeneratorConfig> = {
    fullCoverageChance: 1,
    fullWidthRange: [1, 1],
    partialWidthRange: [1, 1],
    fullHeightRange: [targetHeightRatio, targetHeightRatio],
    partialHeightRange: [targetHeightRatio, targetHeightRatio],
    originXRange: [originXRatio, originXRatio],
    impactXOffsetRange: [impactXOffsetRatio, impactXOffsetRatio],
    edgeMarginRatio: 0,
    qualitySelection: {
      enabled: false,
      maxRetries: 0,
      minimumScore: 0,
    },
  };

  return generateLightningStrike(canvasWidth, canvasHeight, {
    seed,
    coverage: "full",
    config: directedConfig,
  });
}
