import { Skia, type SkCanvas, type SkImage } from "@shopify/react-native-skia";

import {
  applyPerspectiveFlipX,
  clamp,
  easeInCubic,
  easeInOutCubic,
  easeOutCubic,
  lerp,
  type ExitRendererResources,
} from "./exit-shared";

/** Exact natural aspect ratio of tentacle_upright_front. */
const DEFAULT_TENTACLE_ASPECT = 448 / 1124;

/** Total runtime (ms): 3D flip-up -> thwop center -> wiper left -> wiper right -> retract. */
export const OCTOPUS_TENTACLE_EXIT_DURATION_MS = 4500;

/** Normalized progress when the vertical tentacle slams onto the glass ("thwop"). */
export const OCTOPUS_TENTACLE_THWOP_PROGRESS = 0.23;

/** Normalized progress when the tentacle finishes settling and begins its car-wiper sweep. */
export const OCTOPUS_TENTACLE_SWEEP_PROGRESS = 0.29;

// Phase breakpoints (0..1)
const FLIP_END_P = OCTOPUS_TENTACLE_THWOP_PROGRESS; // 0.00 -> 0.23: 3D flip-up at screen center
const SETTLE_END_P = OCTOPUS_TENTACLE_SWEEP_PROGRESS; // 0.23 -> 0.29: wet impact squash & suction hold
const WIPE_LEFT_END_P = 0.54; // 0.29 -> 0.54: car-wiper sweep from center -> far left
const WIPE_RIGHT_END_P = 0.86; // 0.54 -> 0.86: full car-wiper sweep from far left -> far right
// 0.86 -> 1.00: smooth drop-down retraction below bottom edge

type OctopusWiperKinematics = {
  pivotX: number;
  pivotY: number;
  drawW: number;
  drawH: number;
  /** How far the bottom edge of the tentacle sits below the pivot (keeps base hidden). */
  baseBelowPivot: number;
  /** Distance from pivot to screen top corners + generous margin for fog wedge. */
  maxReach: number;
  /** 3D X-axis flip tilt (deg): 84° in depth -> 0° flat against glass. */
  tiltDeg: number;
  /** Car-wiper Z-rotation angle (deg): 0° vertical center, negative = left, positive = right. */
  wiperDeg: number;
  /** Furthest counter-clockwise (left) angle wiped so far (deg). */
  minClearedDeg: number;
  /** Furthest clockwise (right) angle wiped so far (deg). */
  maxClearedDeg: number;
  /** Vertical sink offset (dp) during final retraction off the bottom edge. */
  retractSinkY: number;
  /** Impact squash-and-stretch scales. */
  scaleX: number;
  scaleY: number;
  hasLanded: boolean;
  impactBurstP: number;
  alpha: number;
};

function computeOctopusWiperKinematics(
  p: number,
  width: number,
  height: number,
  seed: number,
  img?: SkImage | null,
): OctopusWiperKinematics {
  const aspect =
    img && img.height() > 0
      ? img.width() / img.height()
      : DEFAULT_TENTACLE_ASPECT;

  // Pivot anchored well below the bottom center so the thick base always stays
  // hidden below the bottom screen edge, never looking like a floating cutout.
  const pivotX = width * 0.5;
  const pivotY = height + height * 0.24;

  // Tall enough that the curled tip reaches near the top when upright, and the
  // bottom edge retains +65..90dp hidden margin below y = height at max tilt.
  const drawH = height * 1.36;
  const drawW = drawH * aspect;
  const baseBelowPivot = drawH * 0.14;
  const maxReach = Math.hypot(width * 0.5, pivotY) + 80;

  // Angle from pivot to bottom-left / bottom-right corners tuned to asset span.
  const bottomCornerDeg =
    (Math.atan2(width * 0.5, pivotY - height) * 180) / Math.PI;
  const maxSweepDeg = bottomCornerDeg - 24;
  // Angular half-width of the tentacle body when it lands vertically at 0°.
  const bodyHalfDeg = 11;

  // Randomize whether the first wiper pass goes left-then-right or right-then-left.
  const firstDir: -1 | 1 = seed % 1 < 0.5 ? -1 : 1;

  // Phase 1: 3D flip-up in Z-plane at screen center (0°).
  const flipRaw = clamp(p / FLIP_END_P, 0, 1);
  const flipEase = lerp(easeOutCubic(flipRaw), flipRaw * flipRaw, 0.35);
  const tiltDeg = lerp(84, 0, flipEase);
  const alpha = clamp(flipRaw / 0.16, 0, 1);

  // Brief impact squash on "thwop".
  const impactP = clamp((p - FLIP_END_P) / (SETTLE_END_P - FLIP_END_P), 0, 1);
  const squashWave =
    p >= FLIP_END_P && p <= SETTLE_END_P ? Math.sin(impactP * Math.PI) : 0;
  const scaleX = 1 + squashWave * 0.055;
  const scaleY = 1 - squashWave * 0.035;

  // Phase 2 & 3: Car-wiper sweep (center -> side A -> full sweep to side B).
  const sweep1Raw = clamp(
    (p - SETTLE_END_P) / (WIPE_LEFT_END_P - SETTLE_END_P),
    0,
    1,
  );
  const sweep2Raw = clamp(
    (p - WIPE_LEFT_END_P) / (WIPE_RIGHT_END_P - WIPE_LEFT_END_P),
    0,
    1,
  );
  const sweep1 = easeInOutCubic(sweep1Raw);
  const sweep2 = easeInOutCubic(sweep2Raw);

  const sideA = maxSweepDeg * firstDir;
  const sideB = -maxSweepDeg * firstDir;

  let wiperDeg = 0;
  if (p < SETTLE_END_P) {
    wiperDeg = 0;
  } else if (p <= WIPE_LEFT_END_P) {
    wiperDeg = lerp(0, sideA, sweep1);
  } else if (p <= WIPE_RIGHT_END_P) {
    wiperDeg = lerp(sideA, sideB, sweep2);
  } else {
    // Gently swing slightly further off-side while retracting down.
    const retRaw = clamp((p - WIPE_RIGHT_END_P) / (1 - WIPE_RIGHT_END_P), 0, 1);
    wiperDeg = lerp(sideB, sideB * 1.12, easeInCubic(retRaw));
  }

  // Phase 4: Retract straight down out of sight below the bottom edge.
  const retractRaw = clamp(
    (p - WIPE_RIGHT_END_P) / (1 - WIPE_RIGHT_END_P),
    0,
    1,
  );
  const retractSinkY = easeInCubic(retractRaw) * (height * 1.15);

  const hasLanded = p >= FLIP_END_P;

  // Track exact angular wedge physically swept by the tentacle so unswept fog
  // remains untouched in its patchy post-finger-wipe state until reached!
  let minClearedDeg = 0;
  let maxClearedDeg = 0;
  if (hasLanded) {
    if (p < SETTLE_END_P) {
      minClearedDeg = -bodyHalfDeg;
      maxClearedDeg = bodyHalfDeg;
    } else if (p <= WIPE_LEFT_END_P) {
      if (firstDir === -1) {
        minClearedDeg = wiperDeg - bodyHalfDeg;
        maxClearedDeg = bodyHalfDeg;
      } else {
        minClearedDeg = -bodyHalfDeg;
        maxClearedDeg = wiperDeg + bodyHalfDeg;
      }
    } else {
      // Side A is completely cleared; now expand across toward Side B.
      const farClearA = (maxSweepDeg + 14) * firstDir;
      const liveEdgeB =
        sweep2 > 0.94
          ? lerp(
            wiperDeg - bodyHalfDeg * firstDir,
            -(maxSweepDeg + 18) * firstDir,
            (sweep2 - 0.94) / 0.06,
          )
          : wiperDeg - bodyHalfDeg * firstDir;
      minClearedDeg = Math.min(farClearA, liveEdgeB, -bodyHalfDeg);
      maxClearedDeg = Math.max(farClearA, liveEdgeB, bodyHalfDeg);
    }
  }

  const impactBurstP = clamp((p - FLIP_END_P) / 0.16, 0, 1);

  return {
    pivotX,
    pivotY,
    drawW,
    drawH,
    baseBelowPivot,
    maxReach,
    tiltDeg,
    wiperDeg,
    minClearedDeg,
    maxClearedDeg,
    retractSinkY,
    scaleX,
    scaleY,
    hasLanded,
    impactBurstP,
    alpha,
  };
}

/** Never prematurely fade unswept fog — the wiper wedge clears 100% physically. */
export function getOctopusResidualFogFade(_p: number): number {
  return 1;
}

/**
 * Draws the progressive radial DstOut wedge matching the exact car-wiper arc
 * already swept by the tentacle.
 */
export function drawOctopusFogMask(
  c: SkCanvas,
  p: number,
  width: number,
  height: number,
  seed: number,
  res: ExitRendererResources,
  img?: SkImage | null,
): void {
  const k = computeOctopusWiperKinematics(p, width, height, seed, img);
  if (!k.hasLanded) return;
  if (k.maxClearedDeg - k.minClearedDeg <= 0.5) return;

  const path = res.maskPath;
  path.reset();
  path.moveTo(k.pivotX, k.pivotY);

  const steps = 28;
  for (let i = 0; i <= steps; i += 1) {
    const deg = lerp(k.minClearedDeg, k.maxClearedDeg, i / steps);
    const rad = (deg * Math.PI) / 180;
    const x = k.pivotX + Math.sin(rad) * k.maxReach;
    const y = k.pivotY - Math.cos(rad) * k.maxReach;
    path.lineTo(x, y);
  }
  path.close();

  res.maskSoftPaint.setAlphaf(1);
  c.drawPath(path, res.maskSoftPaint);
}

/** Returns true once the tentacle wiper arc has swept over `(px, py)`. */
export function isPointSweptByOctopus(
  p: number,
  px: number,
  py: number,
  width: number,
  height: number,
  seed: number,
  img?: SkImage | null,
): boolean {
  const k = computeOctopusWiperKinematics(p, width, height, seed, img);
  if (!k.hasLanded) return false;
  const ptDeg =
    (Math.atan2(px - k.pivotX, k.pivotY - py) * 180) / Math.PI;
  return ptDeg >= k.minClearedDeg && ptDeg <= k.maxClearedDeg;
}

/** Renders the single vertical 3D-flipping, bottom-anchored wiper tentacle. */
export function drawOctopusVisual(
  c: SkCanvas,
  p: number,
  width: number,
  height: number,
  seed: number,
  img: SkImage | null | undefined,
  res: ExitRendererResources,
): void {
  const k = computeOctopusWiperKinematics(p, width, height, seed, img);
  if (k.alpha <= 0.01) return;

  // 1) Subtle wet suction-ring bursts along the center when the tentacle slaps down.
  if (k.hasLanded && k.impactBurstP > 0 && k.impactBurstP < 1) {
    const ringFade = Math.sin(k.impactBurstP * Math.PI) * 0.45;
    for (let i = 0; i < 6; i += 1) {
      const ry = lerp(height * 0.22, height * 0.84, i / 5);
      const rx = k.pivotX + (i % 2 === 0 ? -14 : 14);
      const r = lerp(5, 13, k.impactBurstP) + (i % 3) * 2.5;
      res.suctionRingPaint.setAlphaf(ringFade);
      c.drawCircle(rx, ry, r, res.suctionRingPaint);
    }
  }

  // 2) Converging 3D contact shadow during the flip-up & wiper motion.
  const shadowLift = (k.tiltDeg / 84) * 32;
  const shadowAlpha = lerp(0.28, 0.07, k.tiltDeg / 84) * k.alpha;
  const activePivotY = k.pivotY + k.retractSinkY;

  if (shadowAlpha > 0.02 && k.retractSinkY < height * 0.9) {
    c.save();
    c.translate(k.pivotX + 6, activePivotY + shadowLift + 10);
    c.rotate(k.wiperDeg, 0, 0);
    applyPerspectiveFlipX(c, k.tiltDeg, k.drawH * 1.6);
    res.shadowPaint.setAlphaf(shadowAlpha);
    c.drawOval(
      Skia.XYWHRect(
        -k.drawW * 0.26,
        -(k.drawH - k.baseBelowPivot) * 0.92,
        k.drawW * 0.52,
        k.drawH * 0.86,
      ),
      res.shadowPaint,
    );
    c.restore();
  }

  // 3) Single vertical tentacle anchored below bottom edge, rotating like a car wiper.
  c.save();
  c.translate(k.pivotX, activePivotY);
  c.rotate(k.wiperDeg, 0, 0);
  applyPerspectiveFlipX(c, k.tiltDeg, k.drawH * 1.6);
  c.scale(k.scaleX, k.scaleY);

  const dstTopY = -(k.drawH - k.baseBelowPivot);

  if (img) {
    res.imagePaint.setAlphaf(k.alpha);
    c.drawImageRect(
      img,
      Skia.XYWHRect(0, 0, img.width(), img.height()),
      Skia.XYWHRect(-k.drawW * 0.5, dstTopY, k.drawW, k.drawH),
      res.imagePaint,
    );
  } else {
    // Minimal clean fallback silhouette if asset hasn't loaded yet.
    const body = res.bodyPath;
    body.reset();
    body.moveTo(-k.drawW * 0.34, k.baseBelowPivot);
    body.quadTo(-k.drawW * 0.24, dstTopY * 0.55, -k.drawW * 0.06, dstTopY);
    body.quadTo(k.drawW * 0.16, dstTopY * 0.55, k.drawW * 0.34, k.baseBelowPivot);
    body.close();
    res.fillPaint.setShader(null);
    res.fillPaint.setColor(Skia.Color("#9e302c"));
    res.fillPaint.setAlphaf(k.alpha);
    c.drawPath(body, res.fillPaint);
  }

  c.restore();
}
