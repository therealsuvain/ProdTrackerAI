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

/** Exact natural aspect ratio of whale_tail_fluke_long_body.png (552 x 585). */
const DEFAULT_WHALE_ASPECT = 552 / 585;

/** Total runtime (ms): 3D flip-up -> thwop impact -> full top-to-bottom scrub -> exit. */
export const WHALE_TAIL_EXIT_DURATION_MS = 4000;

/** Normalized progress when the whale fluke slams flat onto the top of the glass ("thwop"). */
export const WHALE_TAIL_THWOP_PROGRESS = 0.25;

/** Normalized progress when the fluke finishes settling and starts its downward scrub. */
export const WHALE_TAIL_SWEEP_PROGRESS = 0.32;

// Phase breakpoints (0..1)
const FLIP_END_P = WHALE_TAIL_THWOP_PROGRESS; // 0.00 -> 0.25: 3D flip-up in Z-plane
const SETTLE_END_P = WHALE_TAIL_SWEEP_PROGRESS; // 0.25 -> 0.32: wet slap squash & grip on top glass
const SWEEP_END_P = 0.9; // 0.32 -> 0.90: one heavy top-to-bottom squeegee sweep
// 0.90 -> 1.00: tail slides cleanly off bottom edge

type WhaleScrubKinematics = {
  drawW: number;
  drawH: number;
  /** 3D X-axis tilt angle (deg): 84° edge-on in depth -> 0° flat on glass. */
  tiltDeg: number;
  /** Screen Y of the top edge of the whale tail image. */
  topY: number;
  /** Screen Y of the bottom hinge pivot (base of tail stem). */
  pivotY: number;
  /** Subtle squash/stretch scale on landing thwop. */
  scaleX: number;
  scaleY: number;
  /** Slight organic sway (deg) during downward scrub. */
  swayDeg: number;
  /** Normalized impact burst progress (0..1 right after landing). */
  impactBurstP: number;
  /** Active downward scrub progress (0..1). */
  sweepP: number;
  /** Screen Y of the curved lower blade edge of the fluke that physically clears the fog. */
  clearEdgeY: number;
  /** True once the fluke has landed and begun clearing the glass. */
  hasLanded: boolean;
  /** Overall alpha (fades in smoothly during initial emergence from depth). */
  alpha: number;
};

function computeWhaleScrubKinematics(
  p: number,
  width: number,
  height: number,
  img?: SkImage | null,
): WhaleScrubKinematics {
  const aspect =
    img && img.height() > 0 ? img.width() / img.height() : DEFAULT_WHALE_ASPECT;

  // Size wide enough that the symmetric flukes span 100% across the screen width.
  const drawW = width * 1.1;
  const drawH = drawW / aspect;

  // Land position: flukes sit flush across the top of the screen; stem hangs down.
  const landTopY = -drawH * 0.04;
  // Sweep finish: fluke blades clear completely past the bottom edge of the screen.
  const sweepEndTopY = height + drawH * 0.06;
  const exitOffTopY = height + drawH * 0.26;

  // Phase 1: 3D flip-up (accelerating into a weighty slap on the glass).
  const flipRaw = clamp(p / FLIP_END_P, 0, 1);
  // Slight acceleration toward impact makes the slap feel heavy.
  const flipEase = lerp(easeOutCubic(flipRaw), flipRaw * flipRaw, 0.35);
  const tiltDeg = lerp(84, 0, flipEase);

  // Fade in quickly at the very start of the 3D flip so it never pops in.
  const alpha = clamp(flipRaw / 0.16, 0, 1);

  // Brief impact squash-and-rebound right after landing at FLIP_END_P.
  const impactP = clamp((p - FLIP_END_P) / (SETTLE_END_P - FLIP_END_P), 0, 1);
  const squashWave =
    p >= FLIP_END_P && p <= SETTLE_END_P
      ? Math.sin(impactP * Math.PI)
      : 0;
  const scaleX = 1 + squashWave * 0.055;
  const scaleY = 1 - squashWave * 0.045;

  // Phase 2: One decisive top-to-bottom scrub sweep.
  const sweepRaw = clamp((p - SETTLE_END_P) / (SWEEP_END_P - SETTLE_END_P), 0, 1);
  const sweepP = easeInOutCubic(sweepRaw);

  // Phase 3: Tail glides completely off the bottom edge.
  const exitRaw = clamp((p - SWEEP_END_P) / (1 - SWEEP_END_P), 0, 1);
  const exitP = easeInCubic(exitRaw);

  let topY = landTopY;
  if (p < FLIP_END_P) {
    // Subtle upward lift into top landing spot as it swings up in 3D.
    topY = lerp(landTopY + drawH * 0.06, landTopY, flipEase);
  } else if (p <= SWEEP_END_P) {
    topY = lerp(landTopY, sweepEndTopY, sweepP);
  } else {
    topY = lerp(sweepEndTopY, exitOffTopY, exitP);
  }

  const pivotY = topY + drawH;

  // Very subtle natural body sway while scrubbing downward.
  const swayDeg =
    sweepRaw > 0 && sweepRaw < 1
      ? Math.sin(sweepRaw * Math.PI * 2) * 2.2 * Math.sin(sweepRaw * Math.PI)
      : 0;

  const hasLanded = p >= FLIP_END_P;

  // On whale_tail_fluke_long_body.png (552x585), the broad wiping underside of the
  // flukes sits around 34% down from the top of the image.
  const clearEdgeY = hasLanded ? topY + drawH * 0.34 : -80;

  const impactBurstP = clamp((p - FLIP_END_P) / 0.16, 0, 1);

  return {
    drawW,
    drawH,
    tiltDeg,
    topY,
    pivotY,
    scaleX,
    scaleY,
    swayDeg,
    impactBurstP,
    sweepP,
    clearEdgeY,
    hasLanded,
    alpha,
  };
}

/**
 * Curved lower silhouette of the sweeping whale flukes across x in [0, width],
 * so the cleared fog boundary follows the real curved fluke shape rather than a flat ruler.
 */
function flukeClearYAt(
  x: number,
  width: number,
  baseClearY: number,
  drawH: number,
): number {
  const nx = (x / Math.max(1, width)) * 2 - 1; // -1 left edge, 0 center, +1 right edge
  const ax = Math.abs(nx);
  // Fluke tips arch higher at the outer edges and dip near the inner blade belly.
  const bladeArch = -Math.pow(ax, 1.8) * drawH * 0.09;
  const centerDip = Math.exp(-ax * ax * 14) * drawH * 0.045;
  return baseClearY + bladeArch + centerDip;
}

/**
 * Never fade out unswept fog globally — the whale fluke physically wipes the
 * entire screen clean top-to-bottom so unswept bottom patches stay authentic.
 */
export function getWhaleTailResidualFogFade(_p: number): number {
  return 1;
}

/**
 * Draws the progressive DstOut fog-clearing mask locked to the fluke's curved edge.
 * When the fin is halfway down, the top half is crystal clear and the bottom half
 * keeps the exact patchy finger-rubbed fog untouched.
 */
export function drawWhaleTailFogMask(
  c: SkCanvas,
  p: number,
  width: number,
  height: number,
  res: ExitRendererResources,
  img?: SkImage | null,
): void {
  const k = computeWhaleScrubKinematics(p, width, height, img);
  if (!k.hasLanded) return;

  const path = res.maskPath;
  path.reset();
  path.moveTo(-24, -60);
  path.lineTo(width + 24, -60);

  const steps = 22;
  for (let i = steps; i >= 0; i -= 1) {
    const x = lerp(-24, width + 24, i / steps);
    const y = flukeClearYAt(x, width, k.clearEdgeY, k.drawH);
    path.lineTo(x, y);
  }
  path.close();

  res.maskPaint.setAlphaf(1);
  c.drawPath(path, res.maskPaint);
}

/** Returns true for droplets/wakes/micro-beads already swept over by the fluke. */
export function isPointSweptByWhaleTail(
  p: number,
  px: number,
  py: number,
  width: number,
  height: number,
  img?: SkImage | null,
): boolean {
  const k = computeWhaleScrubKinematics(p, width, height, img);
  if (!k.hasLanded) return false;
  return py <= flukeClearYAt(px, width, k.clearEdgeY, k.drawH) + 6;
}

/** Renders the 3D flipping + top-to-bottom scrubbing whale tail fluke. */
export function drawWhaleTailVisual(
  c: SkCanvas,
  p: number,
  width: number,
  height: number,
  img: SkImage | null | undefined,
  res: ExitRendererResources,
): void {
  const k = computeWhaleScrubKinematics(p, width, height, img);
  if (k.alpha <= 0.01 || k.topY > height + 40) return;

  const cx = width * 0.5;

  // 1) Impact water spray bursts radiating outward on the "thwop" slap.
  if (k.hasLanded && k.impactBurstP > 0 && k.impactBurstP < 1) {
    const burstFade = Math.sin(k.impactBurstP * Math.PI) * (1 - k.impactBurstP * 0.45);
    const impactCenterY = k.topY + k.drawH * 0.24;
    for (let i = 0; i < 14; i += 1) {
      const side = i % 2 === 0 ? -1 : 1;
      const idx = Math.floor(i / 2);
      const spreadX =
        side * lerp(width * 0.14, width * 0.56, (idx / 6) * 0.65 + k.impactBurstP * 0.45);
      const spreadY =
        (idx - 2.5) * 14 + k.impactBurstP * (22 + (idx % 3) * 14);
      const r = lerp(5.2, 1.8, k.impactBurstP) * (0.7 + (idx % 3) * 0.25);
      res.foamPaint.setAlphaf(clamp(burstFade * 0.78, 0, 1));
      c.drawCircle(cx + spreadX, impactCenterY + spreadY, r, res.foamPaint);
    }
  }

  // 2) Subtle trailing water beads flung off the outer fluke tips during the scrub.
  if (k.sweepP > 0.03 && k.sweepP < 0.96) {
    const edgeAlpha = Math.sin(k.sweepP * Math.PI) * 0.65;
    for (let i = 0; i < 8; i += 1) {
      const frac = i / 7;
      const sx = lerp(width * 0.06, width * 0.94, frac);
      const sy =
        flukeClearYAt(sx, width, k.clearEdgeY, k.drawH) +
        6 +
        Math.sin(k.sweepP * 18 + i * 2.1) * 5;
      res.foamPaint.setAlphaf(edgeAlpha * (0.55 + (i % 3) * 0.15));
      c.drawCircle(sx, sy, 2.0 + (i % 3) * 1.1, res.foamPaint);
    }
  }

  // 3) Converging 3D contact shadow under the fluke as it slams onto the glass.
  const shadowLift = (k.tiltDeg / 84) * 34;
  const shadowAlpha = lerp(0.32, 0.08, k.tiltDeg / 84) * k.alpha;
  if (shadowAlpha > 0.02) {
    c.save();
    c.translate(cx, k.pivotY + shadowLift + 8);
    applyPerspectiveFlipX(c, k.tiltDeg, k.drawH * 1.55);
    c.scale(k.scaleX * 0.96, k.scaleY * 0.96);
    res.shadowPaint.setAlphaf(shadowAlpha);
    // Soft oval beneath the broad fluke span
    c.drawOval(
      Skia.XYWHRect(-k.drawW * 0.44, -k.drawH * 0.92, k.drawW * 0.88, k.drawH * 0.34),
      res.shadowPaint,
    );
    c.restore();
  }

  // 4) Whale tail fluke with true 3D Z-plane perspective flip + scrub sweep.
  c.save();
  c.translate(cx, k.pivotY);
  if (Math.abs(k.swayDeg) > 0.05) {
    c.rotate(k.swayDeg, 0, 0);
  }
  applyPerspectiveFlipX(c, k.tiltDeg, k.drawH * 1.55);
  c.scale(k.scaleX, k.scaleY);

  if (img) {
    res.imagePaint.setAlphaf(k.alpha);
    c.drawImageRect(
      img,
      Skia.XYWHRect(0, 0, img.width(), img.height()),
      Skia.XYWHRect(-k.drawW * 0.5, -k.drawH, k.drawW, k.drawH),
      res.imagePaint,
    );
  } else {
    // Minimal clean fallback silhouette if asset hasn't loaded yet.
    const body = res.bodyPath;
    body.reset();
    body.moveTo(-k.drawW * 0.08, 0);
    body.lineTo(-k.drawW * 0.1, -k.drawH * 0.68);
    body.lineTo(-k.drawW * 0.48, -k.drawH * 0.96);
    body.lineTo(0, -k.drawH * 0.82);
    body.lineTo(k.drawW * 0.48, -k.drawH * 0.96);
    body.lineTo(k.drawW * 0.1, -k.drawH * 0.68);
    body.lineTo(k.drawW * 0.08, 0);
    body.close();
    res.fillPaint.setShader(null);
    res.fillPaint.setColor(Skia.Color("#1d456b"));
    res.fillPaint.setAlphaf(k.alpha);
    c.drawPath(body, res.fillPaint);
  }

  c.restore();
}
