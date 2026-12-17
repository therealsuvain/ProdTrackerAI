import {
  BlendMode,
  BlurStyle,
  PaintStyle,
  Skia,
  StrokeCap,
  StrokeJoin,
  TileMode,
  vec,
  type SkCanvas,
  type SkImage,
  type SkPaint,
  type SkPath,
} from "@shopify/react-native-skia";

export type SteamFogExitVariant =
  | "whaleTail"
  | "tidalWave"
  | "octopusTentacle";

export const STEAM_FOG_EXIT_VARIANTS: readonly SteamFogExitVariant[] = [
  "whaleTail",
  "tidalWave",
  "octopusTentacle",
];

/** Default durations (ms) tuned for weighty, readable 60fps motion. */
export const EXIT_DURATIONS_MS: Record<SteamFogExitVariant, number> = {
  whaleTail: 1380,
  tidalWave: 1260,
  octopusTentacle: 1480,
};

export type ExitOptionalImages = {
  whaleTailFluke?: SkImage | null;
  tidalWaveCrest?: SkImage | null;
  octopusTentacle?: SkImage | null;
  waterSheet?: SkImage | null;
};

export type ExitRendererResources = {
  maskPaint: SkPaint;
  maskSoftPaint: SkPaint;
  fillPaint: SkPaint;
  strokePaint: SkPaint;
  accentPaint: SkPaint;
  foamPaint: SkPaint;
  suctionRingPaint: SkPaint;
  imagePaint: SkPaint;
  maskPath: SkPath;
  bodyPath: SkPath;
  auxPath: SkPath;
};

export function pickRandomExitVariant(): SteamFogExitVariant {
  const idx = Math.floor(Math.random() * STEAM_FOG_EXIT_VARIANTS.length);
  return STEAM_FOG_EXIT_VARIANTS[idx];
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

function easeInCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * x;
}

function easeInOutQuad(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}

function easeInOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function createExitRendererResources(): ExitRendererResources {
  const maskPaint = Skia.Paint();
  maskPaint.setAntiAlias(true);
  maskPaint.setBlendMode(BlendMode.DstOut);
  maskPaint.setColor(Skia.Color("rgba(0, 0, 0, 1)"));
  maskPaint.setMaskFilter(Skia.MaskFilter.MakeBlur(BlurStyle.Normal, 12, true));

  const maskSoftPaint = Skia.Paint();
  maskSoftPaint.setAntiAlias(true);
  maskSoftPaint.setBlendMode(BlendMode.DstOut);
  maskSoftPaint.setColor(Skia.Color("rgba(0, 0, 0, 1)"));
  maskSoftPaint.setMaskFilter(
    Skia.MaskFilter.MakeBlur(BlurStyle.Normal, 22, true),
  );

  const fillPaint = Skia.Paint();
  fillPaint.setAntiAlias(true);
  fillPaint.setStyle(PaintStyle.Fill);

  const strokePaint = Skia.Paint();
  strokePaint.setAntiAlias(true);
  strokePaint.setStyle(PaintStyle.Stroke);
  strokePaint.setStrokeCap(StrokeCap.Round);
  strokePaint.setStrokeJoin(StrokeJoin.Round);

  const accentPaint = Skia.Paint();
  accentPaint.setAntiAlias(true);
  accentPaint.setStyle(PaintStyle.Fill);

  const foamPaint = Skia.Paint();
  foamPaint.setAntiAlias(true);
  foamPaint.setStyle(PaintStyle.Fill);
  foamPaint.setColor(Skia.Color("rgba(246, 252, 255, 1)"));

  const suctionRingPaint = Skia.Paint();
  suctionRingPaint.setAntiAlias(true);
  suctionRingPaint.setStyle(PaintStyle.Stroke);
  suctionRingPaint.setStrokeWidth(1.4);
  suctionRingPaint.setColor(Skia.Color("rgba(220, 240, 255, 1)"));

  const imagePaint = Skia.Paint();
  imagePaint.setAntiAlias(true);

  return {
    maskPaint,
    maskSoftPaint,
    fillPaint,
    strokePaint,
    accentPaint,
    foamPaint,
    suctionRingPaint,
    imagePaint,
    maskPath: Skia.Path.Make(),
    bodyPath: Skia.Path.Make(),
    auxPath: Skia.Path.Make(),
  };
}

// ============================================================================
// Shared Kinematics (used by Fog Mask, Visual Renderer, and Droplet Sweeper)
// ============================================================================

type WhaleTailState = {
  dir: 1 | -1;
  pivotX: number;
  pivotY: number;
  maxReach: number;
  tailLength: number;
  startDeg: number;
  curDeg: number;
  sweepP: number;
  riseP: number;
  retractP: number;
  splashP: number;
};

function computeWhaleTailState(
  p: number,
  width: number,
  height: number,
  seed: number,
): WhaleTailState {
  const dir: 1 | -1 = seed % 1 < 0.5 ? 1 : -1;
  const pivotX = width * 0.5;
  const pivotY = height + width * 0.34;
  const maxReach = Math.hypot(width * 0.5, pivotY) + 48;
  const tailLength = height * 0.9 + width * 0.34;

  const riseP = easeOutCubic(clamp(p / 0.16, 0, 1));
  const sweepP = easeInOutCubic(clamp((p - 0.12) / 0.64, 0, 1));
  const retractP = easeInCubic(clamp((p - 0.74) / 0.26, 0, 1));
  const splashP = clamp((p - 0.7) / 0.3, 0, 1);

  const startDeg = -76 * dir;
  const endDeg = 76 * dir;
  const curDeg = lerp(startDeg, endDeg, sweepP);

  return {
    dir,
    pivotX,
    pivotY,
    maxReach,
    tailLength,
    startDeg,
    curDeg,
    sweepP,
    riseP,
    retractP,
    splashP,
  };
}

export function getTidalWaveCrestY(
  p: number,
  height: number,
): number {
  const waveP = easeInOutQuad(clamp(p, 0, 1));
  return lerp(-height * 0.1, height * 1.16, waveP);
}

function tidalWaveYAt(
  x: number,
  width: number,
  crestY: number,
  p: number,
  seed: number,
): number {
  const nx = x / Math.max(1, width);
  return (
    crestY +
    Math.sin(nx * Math.PI * 2.4 + p * 7.2 + seed) * 14 +
    Math.sin(nx * Math.PI * 5.2 - p * 4.8 + seed * 1.7) * 6.5
  );
}

type TentacleArmState = {
  active: boolean;
  side: 1 | -1; // +1 anchored off right edge, -1 anchored off left edge
  localP: number;
  extend: number; // 0..1 reach across screen
  sweepP: number; // 0..1 downward wipe progress
  yTop: number;
  yBot: number;
  curY: number;
  clearedY: number;
  retracting: boolean;
};

function computeTentaclePair(
  p: number,
  height: number,
  seed: number,
): [TentacleArmState, TentacleArmState] {
  const flip: 1 | -1 = seed % 1 < 0.5 ? 1 : -1;

  const buildArm = (
    startP: number,
    durP: number,
    side: 1 | -1,
    yTop: number,
    yBot: number,
  ): TentacleArmState => {
    const localP = clamp((p - startP) / durP, 0, 1);
    const active = p >= startP && localP < 1;
    const extIn = easeOutCubic(clamp(localP / 0.24, 0, 1));
    const retOut = easeInCubic(clamp((localP - 0.74) / 0.26, 0, 1));
    const extend = clamp(extIn * (1 - retOut), 0, 1);
    const sweepP = easeInOutCubic(clamp((localP - 0.16) / 0.56, 0, 1));
    const curY = lerp(yTop, yBot, sweepP);
    // Keep cleared ceiling latched once the arm has swept past it.
    const clearedY = p < startP ? yTop - 40 : lerp(yTop - 10, yBot + 16, sweepP);

    return {
      active,
      side,
      localP,
      extend,
      sweepP,
      yTop,
      yBot,
      curY,
      clearedY,
      retracting: localP > 0.74,
    };
  };

  const upper = buildArm(0.0, 0.8, flip, height * 0.04, height * 0.56);
  const lower = buildArm(0.14, 0.86, (flip * -1) as 1 | -1, height * 0.42, height * 1.04);
  return [upper, lower];
}

// ============================================================================
// 1. Fog DstOut Erase Mask (drawn inside SteamFogScene's saveLayer)
// ============================================================================

export function getExitResidualFogFade(
  variant: SteamFogExitVariant,
  p: number,
): number {
  // Keeps unswept fog solid until swept, then gently guarantees 0% at the very end.
  const fadeStart = variant === "tidalWave" ? 0.88 : 0.82;
  if (p <= fadeStart) return 1;
  return clamp(1 - (p - fadeStart) / (1 - fadeStart), 0, 1);
}

export function drawExitFogMask(
  c: SkCanvas,
  variant: SteamFogExitVariant,
  p: number,
  width: number,
  height: number,
  seed: number,
  res: ExitRendererResources,
): void {
  if (p <= 0.001) return;

  if (variant === "whaleTail") {
    const st = computeWhaleTailState(p, width, height, seed);
    if (st.sweepP <= 0.001) return;

    const startDeg = -88 * st.dir;
    const edgeDeg =
      st.sweepP > 0.92
        ? lerp(st.curDeg - 2 * st.dir, 88 * st.dir, (st.sweepP - 0.92) / 0.08)
        : st.curDeg - 3 * st.dir;

    const path = res.maskPath;
    path.reset();
    path.moveTo(st.pivotX, st.pivotY);

    const steps = 24;
    for (let i = 0; i <= steps; i += 1) {
      const deg = lerp(startDeg, edgeDeg, i / steps);
      const rad = (deg * Math.PI) / 180;
      const x = st.pivotX + Math.sin(rad) * st.maxReach;
      const y = st.pivotY - Math.cos(rad) * st.maxReach;
      path.lineTo(x, y);
    }
    path.close();

    res.maskPaint.setAlphaf(1);
    c.drawPath(path, res.maskPaint);
    return;
  }

  if (variant === "tidalWave") {
    const crestY = getTidalWaveCrestY(p, height);
    const path = res.maskPath;
    path.reset();
    path.moveTo(-24, -48);
    path.lineTo(width + 24, -48);

    const steps = 24;
    for (let i = steps; i >= 0; i -= 1) {
      const x = lerp(-24, width + 24, i / steps);
      const y = tidalWaveYAt(x, width, crestY, p, seed) + 6;
      path.lineTo(x, y);
    }
    path.close();

    res.maskPaint.setAlphaf(1);
    c.drawPath(path, res.maskPaint);
    return;
  }

  // Octopus Tentacle Swipe: progressive curved wipe bands for upper + lower tentacles.
  const [upper, lower] = computeTentaclePair(p, height, seed);
  const drawBandMask = (arm: TentacleArmState, topEdgeY: number) => {
    if (arm.sweepP <= 0.005) return;
    const path = res.maskPath;
    path.reset();
    const reachFrac = arm.retracting ? 1 : clamp(arm.extend * 1.15, 0, 1);
    const xStart = arm.side === 1 ? width + 24 : -24;
    const xEnd =
      arm.side === 1
        ? lerp(width + 24, -24, reachFrac)
        : lerp(-24, width + 24, reachFrac);

    const leftX = Math.min(xStart, xEnd);
    const rightX = Math.max(xStart, xEnd);

    path.moveTo(leftX, topEdgeY);
    path.lineTo(rightX, topEdgeY);

    const steps = 18;
    for (let i = steps; i >= 0; i -= 1) {
      const frac = i / steps;
      const x = lerp(leftX, rightX, frac);
      // Match the organic S-curve of the sweeping tentacle arm.
      const wave = Math.sin(frac * Math.PI * 1.7 + arm.localP * 6) * 16;
      path.lineTo(x, arm.clearedY + wave);
    }
    path.close();

    res.maskSoftPaint.setAlphaf(1);
    c.drawPath(path, res.maskSoftPaint);
  };

  drawBandMask(upper, -36);
  drawBandMask(lower, height * 0.4);
}

// ============================================================================
// 2. Water / Droplet Interaction Helper (called in 60fps loop during exit)
// ============================================================================

export function isPointSweptByExit(
  variant: SteamFogExitVariant,
  p: number,
  px: number,
  py: number,
  width: number,
  height: number,
  seed: number,
): boolean {
  if (p <= 0.01) return false;

  if (variant === "whaleTail") {
    const st = computeWhaleTailState(p, width, height, seed);
    if (st.sweepP <= 0.01) return false;
    const pointDeg = (Math.atan2(px - st.pivotX, st.pivotY - py) * 180) / Math.PI;
    return st.dir === 1 ? pointDeg <= st.curDeg - 2 : pointDeg >= st.curDeg + 2;
  }

  if (variant === "tidalWave") {
    const crestY = getTidalWaveCrestY(p, height);
    return py <= crestY + 10;
  }

  const [upper, lower] = computeTentaclePair(p, height, seed);
  if (upper.sweepP > 0.02 && py <= upper.clearedY) return true;
  if (lower.sweepP > 0.02 && py >= height * 0.42 && py <= lower.clearedY) {
    return true;
  }
  return false;
}

// ============================================================================
// 3. Visual Rendering (Optional Painted PNGs + Rich Procedural Skia Fallbacks)
// ============================================================================

function drawWhaleTailVisual(
  c: SkCanvas,
  p: number,
  width: number,
  height: number,
  seed: number,
  images: ExitOptionalImages,
  res: ExitRendererResources,
): void {
  const st = computeWhaleTailState(p, width, height, seed);
  const visibility = clamp(1 - st.retractP * 1.15, 0, 1);

  // 3a) Trailing water spray arcs flung off the fluke blades during the sweep.
  if (st.sweepP > 0.04 && st.sweepP < 0.96) {
    const sprayAlpha =
      Math.sin(clamp(st.sweepP, 0, 1) * Math.PI) * 0.85 * visibility;
    if (sprayAlpha > 0.02) {
      for (let i = 0; i < 14; i += 1) {
        const lagDeg = (3 + (i % 6) * 4.5) * st.dir;
        const deg = st.curDeg - lagDeg;
        const rad = (deg * Math.PI) / 180;
        const rFrac = 0.42 + ((i * 37) % 100) / 170;
        const dist = st.tailLength * rFrac;
        const sx = st.pivotX + Math.sin(rad) * dist;
        const sy = st.pivotY - Math.cos(rad) * dist;
        const dropR = 2.2 + (i % 4) * 1.7;
        res.foamPaint.setAlphaf(sprayAlpha * (1 - (i % 6) * 0.13));
        c.drawCircle(sx, sy, dropR, res.foamPaint);
      }
    }
  }

  // 3b) Whale tail fluke (painted PNG if supplied, else detailed procedural fluke).
  if (visibility > 0.02) {
    const slideOffset =
      (1 - st.riseP) * (height * 0.42) + st.retractP * (height * 0.52);

    c.save();
    c.translate(st.pivotX, st.pivotY);
    c.rotate(st.curDeg, 0, 0);
    c.translate(0, slideOffset);

    const png = images.whaleTailFluke;
    if (png) {
      const iw = png.width();
      const ih = png.height();
      const drawH = st.tailLength;
      const drawW = drawH * (iw / Math.max(1, ih));
      res.imagePaint.setAlphaf(visibility);
      c.drawImageRect(
        png,
        Skia.XYWHRect(0, 0, iw, ih),
        Skia.XYWHRect(-drawW * 0.5, -drawH, drawW, drawH),
        res.imagePaint,
      );
    } else {
      const L = st.tailLength;
      const flukeW = width * 0.54;
      const body = res.bodyPath;
      body.reset();

      // Peduncle + sweeping forked whale flukes (pivot at (0,0), tip at (0,-L))
      body.moveTo(-width * 0.085, 0);
      body.cubicTo(
        -width * 0.065,
        -L * 0.38,
        -width * 0.055,
        -L * 0.64,
        -width * 0.095,
        -L * 0.74,
      );
      // Left fluke outer curve to swept tip
      body.cubicTo(
        -flukeW * 0.48,
        -L * 0.78,
        -flukeW * 0.92,
        -L * 0.9,
        -flukeW,
        -L * 0.98,
      );
      // Left fluke trailing scalloped edge back to center notch
      body.cubicTo(
        -flukeW * 0.62,
        -L * 0.99,
        -flukeW * 0.22,
        -L * 0.93,
        -width * 0.025,
        -L * 0.89,
      );
      // Median fluke notch
      body.lineTo(0, -L * 0.855);
      body.lineTo(width * 0.025, -L * 0.89);
      // Right fluke trailing edge to tip
      body.cubicTo(
        flukeW * 0.22,
        -L * 0.93,
        flukeW * 0.62,
        -L * 0.99,
        flukeW,
        -L * 0.98,
      );
      // Right fluke outer curve back to peduncle
      body.cubicTo(
        flukeW * 0.92,
        -L * 0.9,
        flukeW * 0.48,
        -L * 0.78,
        width * 0.095,
        -L * 0.74,
      );
      body.cubicTo(
        width * 0.055,
        -L * 0.64,
        width * 0.065,
        -L * 0.38,
        width * 0.085,
        0,
      );
      body.close();

      // Painted deep-ocean whale gradient matching your whale breach sheet
      const grad = Skia.Shader.MakeLinearGradient(
        vec(-flukeW * 0.6, -L),
        vec(flukeW * 0.5, -L * 0.2),
        [
          Skia.Color("#1a3452"),
          Skia.Color("#2b547c"),
          Skia.Color("#457499"),
          Skia.Color("#1c3754"),
        ],
        [0, 0.35, 0.72, 1],
        TileMode.Clamp,
      );
      res.fillPaint.setShader(grad);
      res.fillPaint.setAlphaf(visibility);
      c.drawPath(body, res.fillPaint);

      // Subtle warm barnacle / rim highlight along the leading sweep edge
      res.strokePaint.setShader(null);
      res.strokePaint.setColor(Skia.Color("rgba(222, 206, 178, 0.65)"));
      res.strokePaint.setStrokeWidth(3.2);
      res.strokePaint.setAlphaf(visibility * 0.7);
      c.drawPath(body, res.strokePaint);

      // Central tail ridge highlight
      const ridge = res.auxPath;
      ridge.reset();
      ridge.moveTo(0, -L * 0.14);
      ridge.lineTo(0, -L * 0.83);
      res.strokePaint.setColor(Skia.Color("rgba(170, 210, 238, 0.35)"));
      res.strokePaint.setStrokeWidth(6);
      res.strokePaint.setAlphaf(visibility * 0.5);
      c.drawPath(ridge, res.strokePaint);
    }

    c.restore();
  }

  // 3c) Bottom-edge exit splash (uses waterSheet splash frames if provided, else foam burst)
  if (st.splashP > 0.01 && st.splashP < 0.99) {
    const splashFade = Math.sin(st.splashP * Math.PI);
    const splashX = st.dir === 1 ? width * 0.72 : width * 0.28;
    const waterSheet = images.waterSheet;

    if (waterSheet) {
      const iw = waterSheet.width();
      const ih = waterSheet.height();
      // Splash frames sit in the lower half of water-sheet.png (rows 7..12 of 14)
      const frameOffset = Math.min(5, Math.floor(st.splashP * 6));
      const rippleH = (ih / 2044) * 127;
      const splashH = (ih / 2044) * 165;
      const sy = 7 * rippleH + frameOffset * splashH;
      const drawW = width * 0.82;
      const drawH = drawW * (splashH / Math.max(1, iw));
      res.imagePaint.setAlphaf(clamp(splashFade * 1.15, 0, 1));
      c.drawImageRect(
        waterSheet,
        Skia.XYWHRect(0, sy, iw, splashH),
        Skia.XYWHRect(splashX - drawW * 0.5, height - drawH * 0.88, drawW, drawH),
        res.imagePaint,
      );
    } else {
      for (let i = 0; i < 16; i += 1) {
        const spread = (i / 15 - 0.5) * width * 0.72;
        const arcH =
          (1 - Math.abs(i / 15 - 0.5) * 1.6) * (65 + (i % 3) * 28) * st.splashP;
        const bx = splashX + spread * (0.45 + st.splashP * 0.65);
        const by = height - 8 - Math.max(0, arcH) * Math.sin(st.splashP * Math.PI);
        res.foamPaint.setAlphaf(splashFade * 0.85);
        c.drawCircle(bx, by, 4 + (i % 4) * 2.5, res.foamPaint);
      }
    }
  }
}

function drawTidalWaveVisual(
  c: SkCanvas,
  p: number,
  width: number,
  height: number,
  seed: number,
  images: ExitOptionalImages,
  res: ExitRendererResources,
): void {
  const crestY = getTidalWaveCrestY(p, height);
  const edgeFade = p > 0.88 ? clamp(1 - (p - 0.88) / 0.12, 0, 1) : 1;
  if (edgeFade <= 0.01) return;

  const png = images.tidalWaveCrest;
  if (png) {
    const iw = png.width();
    const ih = png.height();
    const drawW = width + 24;
    const drawH = drawW * (ih / Math.max(1, iw));
    res.imagePaint.setAlphaf(edgeFade);
    c.drawImageRect(
      png,
      Skia.XYWHRect(0, 0, iw, ih),
      Skia.XYWHRect(-12, crestY - drawH * 0.74, drawW, drawH),
      res.imagePaint,
    );
    return;
  }

  // Procedural multi-layered ocean rinse wave
  const sheetHeight = Math.min(200, height * 0.24);
  const steps = 26;

  // 1) Translucent trailing rinse sheet
  const sheet = res.bodyPath;
  sheet.reset();
  sheet.moveTo(-16, crestY - sheetHeight);
  sheet.lineTo(width + 16, crestY - sheetHeight);
  for (let i = steps; i >= 0; i -= 1) {
    const x = lerp(-16, width + 16, i / steps);
    const y = tidalWaveYAt(x, width, crestY, p, seed);
    sheet.lineTo(x, y);
  }
  sheet.close();

  const waterGrad = Skia.Shader.MakeLinearGradient(
    vec(0, crestY - sheetHeight),
    vec(0, crestY + 18),
    [
      Skia.Color("rgba(110, 206, 238, 0.0)"),
      Skia.Color("rgba(62, 168, 214, 0.28)"),
      Skia.Color("rgba(154, 224, 246, 0.66)"),
      Skia.Color("rgba(244, 252, 255, 0.96)"),
    ],
    [0, 0.45, 0.82, 1],
    TileMode.Clamp,
  );
  res.fillPaint.setShader(waterGrad);
  res.fillPaint.setAlphaf(edgeFade);
  c.drawPath(sheet, res.fillPaint);

  // 2) Secondary curling ripple ribbon just behind crest
  const ribbon = res.auxPath;
  ribbon.reset();
  for (let i = 0; i <= steps; i += 1) {
    const x = lerp(-12, width + 12, i / steps);
    const y =
      tidalWaveYAt(x, width, crestY - 26, p * 1.15, seed + 2.1) +
      Math.sin(i * 0.7 + p * 9) * 3;
    if (i === 0) ribbon.moveTo(x, y);
    else ribbon.lineTo(x, y);
  }
  res.strokePaint.setShader(null);
  res.strokePaint.setColor(Skia.Color("rgba(232, 248, 255, 0.58)"));
  res.strokePaint.setStrokeWidth(5.5);
  res.strokePaint.setAlphaf(edgeFade * 0.7);
  c.drawPath(ribbon, res.strokePaint);

  // 3) Bright frothy crest line
  const crestLine = res.auxPath;
  crestLine.reset();
  for (let i = 0; i <= steps; i += 1) {
    const x = lerp(-12, width + 12, i / steps);
    const y = tidalWaveYAt(x, width, crestY, p, seed);
    if (i === 0) crestLine.moveTo(x, y);
    else crestLine.lineTo(x, y);
  }
  res.strokePaint.setColor(Skia.Color("rgba(255, 255, 255, 0.96)"));
  res.strokePaint.setStrokeWidth(11);
  res.strokePaint.setAlphaf(edgeFade);
  c.drawPath(crestLine, res.strokePaint);

  // 4) Frothy foam bubbles riding along and trailing the crest
  for (let i = 0; i < 24; i += 1) {
    const frac = (i + 0.35 * Math.sin(seed + i * 2.3)) / 24;
    const bx = frac * width;
    const baseY = tidalWaveYAt(bx, width, crestY, p, seed);
    const trailLag = (i % 5) * 10 + Math.sin(p * 12 + i) * 5;
    const br = 2.4 + (i % 4) * 1.9;
    res.foamPaint.setAlphaf(edgeFade * (0.45 + (1 - (i % 5) / 5) * 0.5));
    c.drawCircle(bx, baseY - trailLag, br, res.foamPaint);
  }
}

function drawSingleOctopusArm(
  c: SkCanvas,
  arm: TentacleArmState,
  width: number,
  seed: number,
  png: SkImage | null | undefined,
  res: ExitRendererResources,
): void {
  // Draw lingering translucent wet suction-ring shimmers behind the sweep
  if (arm.sweepP > 0.08 && arm.localP < 0.95) {
    const ringFade = clamp(1 - Math.max(0, arm.localP - 0.58) / 0.37, 0, 1);
    if (ringFade > 0.02) {
      for (let i = 0; i < 6; i += 1) {
        const frac = 0.16 + i * 0.13;
        const rx = arm.side === 1 ? width * (1 - frac) : width * frac;
        const ry =
          lerp(arm.yTop, arm.curY - 18, 0.35 + (i % 3) * 0.25) +
          Math.sin(seed + i * 2.1) * 10;
        const r = 4.5 + (i % 3) * 2.2;
        res.suctionRingPaint.setAlphaf(ringFade * 0.32);
        c.drawCircle(rx, ry, r, res.suctionRingPaint);
      }
    }
  }

  if (arm.extend <= 0.01) return;

  const anchorX = arm.side === 1 ? width + 26 : -26;
  const anchorY = lerp(arm.yTop + 20, arm.yBot - 20, arm.sweepP * 0.55);

  if (png) {
    const iw = png.width();
    const ih = png.height();
    const drawW = width * 1.12;
    const drawH = drawW * (ih / Math.max(1, iw));
    const slideX = (1 - arm.extend) * drawW;
    const sweepDeg = lerp(-18, 22, arm.sweepP) * arm.side;

    c.save();
    c.translate(anchorX, anchorY);
    c.rotate(sweepDeg, 0, 0);
    if (arm.side === -1) {
      // Mirror single right-anchored tentacle PNG cleanly for the left side
      c.scale(-1, 1);
    }
    res.imagePaint.setAlphaf(1);
    c.drawImageRect(
      png,
      Skia.XYWHRect(0, 0, iw, ih),
      Skia.XYWHRect(-drawW + slideX, -drawH * 0.5, drawW, drawH),
      res.imagePaint,
    );
    c.restore();
    return;
  }

  // Procedural flexible curling tentacle with shaded suction cups
  const segs = 18;
  const reachX = width * 1.06 * arm.extend;
  const ptsX: number[] = new Array(segs + 1);
  const ptsY: number[] = new Array(segs + 1);
  const rads: number[] = new Array(segs + 1);

  for (let i = 0; i <= segs; i += 1) {
    const t = i / segs;
    const x = anchorX - arm.side * reachX * t;
    const sweepLag = Math.sin(arm.sweepP * Math.PI) * 34 * t * t;
    const wave =
      Math.sin(t * Math.PI * 1.85 - arm.localP * 8.5 + seed) * 24 * t;
    const tipCurl = t > 0.72 ? Math.pow((t - 0.72) / 0.28, 2) * -32 : 0;
    const y = lerp(anchorY, arm.curY, Math.pow(t, 0.82)) + wave - sweepLag + tipCurl;
    ptsX[i] = x;
    ptsY[i] = y;
    rads[i] = lerp(34, 4.2, Math.pow(t, 0.74));
  }

  const body = res.bodyPath;
  body.reset();

  // Build upper edge (0 -> segs) and lower edge (segs -> 0) from local normals
  const topX: number[] = new Array(segs + 1);
  const topY: number[] = new Array(segs + 1);
  const botX: number[] = new Array(segs + 1);
  const botY: number[] = new Array(segs + 1);

  for (let i = 0; i <= segs; i += 1) {
    const prev = Math.max(0, i - 1);
    const next = Math.min(segs, i + 1);
    const tx = ptsX[next] - ptsX[prev];
    const ty = ptsY[next] - ptsY[prev];
    const len = Math.max(0.001, Math.hypot(tx, ty));
    // Consistent downward-facing ventral normal regardless of left/right side
    let nx = -ty / len;
    let ny = tx / len;
    if (ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    const r = rads[i];
    topX[i] = ptsX[i] - nx * r;
    topY[i] = ptsY[i] - ny * r;
    botX[i] = ptsX[i] + nx * r;
    botY[i] = ptsY[i] + ny * r;
  }

  body.moveTo(topX[0], topY[0]);
  for (let i = 1; i <= segs; i += 1) {
    body.lineTo(topX[i], topY[i]);
  }
  for (let i = segs; i >= 0; i -= 1) {
    body.lineTo(botX[i], botY[i]);
  }
  body.close();

  const armGrad = Skia.Shader.MakeLinearGradient(
    vec(ptsX[0], ptsY[0] - 28),
    vec(ptsX[segs], ptsY[segs] + 28),
    [
      Skia.Color("#6e223d"),
      Skia.Color("#b43e4f"),
      Skia.Color("#d9645f"),
      Skia.Color("#ea8d78"),
    ],
    [0, 0.36, 0.72, 1],
    TileMode.Clamp,
  );
  res.fillPaint.setShader(armGrad);
  res.fillPaint.setAlphaf(0.98);
  c.drawPath(body, res.fillPaint);

  // Subtle dorsal dark outline
  res.strokePaint.setShader(null);
  res.strokePaint.setColor(Skia.Color("rgba(62, 18, 36, 0.65)"));
  res.strokePaint.setStrokeWidth(2.4);
  res.strokePaint.setAlphaf(0.85);
  c.drawPath(body, res.strokePaint);

  // Cream underside ventral stripe + shaded suction cups along lower edge
  for (let i = 2; i <= segs - 2; i += 1) {
    if (i % 2 !== 0 && i < 10) continue;
    const cupR = clamp(rads[i] * 0.36, 2.6, 9.2);
    const cx = lerp(ptsX[i], botX[i], 0.78);
    const cy = lerp(ptsY[i], botY[i], 0.78);

    res.accentPaint.setShader(null);
    res.accentPaint.setColor(Skia.Color("rgba(244, 206, 182, 0.94)"));
    c.drawCircle(cx, cy, cupR, res.accentPaint);

    res.accentPaint.setColor(Skia.Color("rgba(138, 48, 64, 0.68)"));
    c.drawCircle(cx, cy + cupR * 0.1, cupR * 0.56, res.accentPaint);

    res.foamPaint.setAlphaf(0.6);
    c.drawCircle(cx - cupR * 0.25, cy - cupR * 0.25, cupR * 0.24, res.foamPaint);
  }
}

function drawOctopusVisual(
  c: SkCanvas,
  p: number,
  width: number,
  height: number,
  seed: number,
  images: ExitOptionalImages,
  res: ExitRendererResources,
): void {
  const [upper, lower] = computeTentaclePair(p, height, seed);
  drawSingleOctopusArm(c, upper, width, seed, images.octopusTentacle, res);
  drawSingleOctopusArm(c, lower, width, seed + 3.1, images.octopusTentacle, res);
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
    drawWhaleTailVisual(c, p, width, height, seed, images, res);
  } else if (variant === "tidalWave") {
    drawTidalWaveVisual(c, p, width, height, seed, images, res);
  } else {
    drawOctopusVisual(c, p, width, height, seed, images, res);
  }
}
