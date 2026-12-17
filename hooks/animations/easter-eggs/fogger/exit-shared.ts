import {
  BlendMode,
  BlurStyle,
  PaintStyle,
  Skia,
  StrokeCap,
  StrokeJoin,
  type SkCanvas,
  type SkImage,
  type SkMatrix,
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

export type ExitOptionalImages = {
  /** 552x585 transparent whale tail fluke PNG. */
  whaleTailFluke?: SkImage | null;
  /** 710x355 transparent full front-facing tidal wave PNG. */
  tidalWaveCrest?: SkImage | null;
  /** 480x1024 transparent upright octopus tentacle PNG. */
  octopusTentacle?: SkImage | null;
  /** Optional water-sheet.png reused for splash details. */
  waterSheet?: SkImage | null;
  waterDrops?: readonly SkImage[];
};

export type ExitRendererResources = {
  maskPaint: SkPaint;
  maskSoftPaint: SkPaint;
  fillPaint: SkPaint;
  strokePaint: SkPaint;
  accentPaint: SkPaint;
  foamPaint: SkPaint;
  shadowPaint: SkPaint;
  suctionRingPaint: SkPaint;
  waterFilmPaint: SkPaint;
  imagePaint: SkPaint;
  maskPath: SkPath;
  bodyPath: SkPath;
  auxPath: SkPath;
};

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function easeOutCubic(t: number): number {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

export function easeInCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * x;
}

export function easeOutQuad(t: number): number {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u;
}

export function easeInOutQuad(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}

export function easeInOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/**
 * Exact 3x3 Skia projective matrix representing a 3D rotation around the
 * horizontal X-axis (Z-plane flip) with perspective camera distance `cameraDist`.
 *
 * Local coordinates are relative to the hinge pivot (0, 0).
 * For `tiltDeg > 0`, points with `y < 0` swing backward into depth (`w > 1`,
 * foreshortened and narrower) and slam forward into full scale at `tiltDeg = 0`.
 */
export function makePerspectiveFlipXMatrix(
  tiltDeg: number,
  cameraDist: number,
): SkMatrix {
  const rad = (tiltDeg * Math.PI) / 180;
  const cosT = Math.cos(rad);
  const perspY = -Math.sin(rad) / Math.max(120, cameraDist);
  return Skia.Matrix([
    1, 0, 0,
    0, cosT, 0,
    0, perspY, 1,
  ]);
}

/**
 * Applies a 3D X-axis flip around `(pivotX, pivotY)` on the current canvas.
 * Call inside a `c.save()` / `c.restore()` block.
 */
export function applyPerspectiveFlipX(
  c: SkCanvas,
  tiltDeg: number,
  cameraDist: number,
): void {
  if (Math.abs(tiltDeg) < 0.05) return;
  c.concat(makePerspectiveFlipXMatrix(tiltDeg, cameraDist));
}

export function createExitRendererResources(): ExitRendererResources {
  const maskPaint = Skia.Paint();
  maskPaint.setAntiAlias(true);
  maskPaint.setBlendMode(BlendMode.DstOut);
  maskPaint.setColor(Skia.Color("rgba(0, 0, 0, 1)"));
  maskPaint.setMaskFilter(Skia.MaskFilter.MakeBlur(BlurStyle.Normal, 9, true));

  const maskSoftPaint = Skia.Paint();
  maskSoftPaint.setAntiAlias(true);
  maskSoftPaint.setBlendMode(BlendMode.DstOut);
  maskSoftPaint.setColor(Skia.Color("rgba(0, 0, 0, 1)"));
  maskSoftPaint.setMaskFilter(
    Skia.MaskFilter.MakeBlur(BlurStyle.Normal, 16, true),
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

  const shadowPaint = Skia.Paint();
  shadowPaint.setAntiAlias(true);
  shadowPaint.setStyle(PaintStyle.Fill);
  shadowPaint.setColor(Skia.Color("rgba(6, 16, 28, 0.36)"));
  shadowPaint.setMaskFilter(
    Skia.MaskFilter.MakeBlur(BlurStyle.Normal, 16, true),
  );

  const suctionRingPaint = Skia.Paint();
  suctionRingPaint.setAntiAlias(true);
  suctionRingPaint.setStyle(PaintStyle.Stroke);
  suctionRingPaint.setStrokeWidth(1.5);
  suctionRingPaint.setColor(Skia.Color("rgba(225, 242, 255, 1)"));

  const waterFilmPaint = Skia.Paint();
  waterFilmPaint.setAntiAlias(false);

  const imagePaint = Skia.Paint();
  imagePaint.setAntiAlias(true);

  return {
    maskPaint,
    maskSoftPaint,
    fillPaint,
    strokePaint,
    accentPaint,
    foamPaint,
    shadowPaint,
    suctionRingPaint,
    waterFilmPaint,
    imagePaint,
    maskPath: Skia.Path.Make(),
    bodyPath: Skia.Path.Make(),
    auxPath: Skia.Path.Make(),
  };
}
