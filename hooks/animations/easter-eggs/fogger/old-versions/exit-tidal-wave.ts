import {
  Skia,
  TileMode,
  vec,
  type SkCanvas,
  type SkImage,
  type SkRuntimeEffect,
} from "@shopify/react-native-skia";

import {
  clamp,
  easeInOutQuad,
  easeOutQuad,
  lerp,
  type ExitRendererResources,
} from "../exit-shared";

/** Exact natural aspect ratio of front_facing_tidal_wave (1).png (710 x 355). */
const DEFAULT_WAVE_ASPECT = 710 / 355;

/**
 * Total runtime (ms):
 *   First half  (0.00 -> 0.46): Full wide wave surges UP across the glass + wave audio.
 *   Second half (0.36 -> 1.00): Thin glossy water film breaks into organic curved arches
 *                               with bright silvery meniscus rims and draining rivulets.
 */
export const TIDAL_WAVE_EXIT_DURATION_MS = 4800;//2400;

/** Wave audio fires right at start so it plays throughout the first half. */
export const TIDAL_WAVE_AUDIO_PROGRESS = 0.0;

const WAVE_SURGE_END_P = 0.48;
const FILM_DRAIN_START_P = 0.36;

// Compiled lazily on first Tidal Wave trigger — zero Skia work at app/screen cold start.
let cachedWaterFilmEffect: SkRuntimeEffect | null | undefined;

/**
 * Zero-child-shader SkSL effect simulating a thin receding water sheet on clean glass
 * after a wave/bucket rinse (modeled after Organic Water Clearing on Rainy Glass):
 *   - Organic curved arches open up from lower-center and expand outward.
 *   - Crisp silvery-white specular meniscus rim + dark refractive edge along the boundary.
 *   - Subtle downward-flowing glossy ripples inside the remaining water film.
 *   - Every smoothstep strictly guarantees edge0 < edge1 (Adreno/Mali safe).
 *
 * Uniforms (6 floats): [width, height, crestUVY, drain, time, seed]
 */
const RECEDING_WATER_FILM_SKSL = `
  uniform float2 u_size;
  uniform float u_crestY;
  uniform float u_drain;
  uniform float u_time;
  uniform float u_seed;

  float hash21(float2 p) {
    p = fract(p * float2(127.1, 311.7));
    p += dot(p, p + 34.53);
    return fract(p.x * p.y);
  }

  float vnoise(float2 p) {
    float2 i = floor(p);
    float2 f = fract(p);
    float2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + float2(1.0, 0.0));
    float c = hash21(i + float2(0.0, 1.0));
    float d = hash21(i + float2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm3(float2 p) {
    float v = 0.0;
    float a = 0.54;
    for (int i = 0; i < 3; i++) {
      v += a * vnoise(p);
      p = p * 2.04 + float2(11.7, 23.3);
      a *= 0.48;
    }
    return v;
  }

  // Signed water-film thickness field: > 0 means thin water sheet present, < 0 dry glass.
  float waterField(float2 uv, float drain, float t, float seed) {
    float2 sOff = float2(seed * 7.3, seed * 13.1);

    // Organic large curved arches + medium liquid lobes slowly sliding downward.
    float2 pBig = uv * float2(2.6, 2.1) + float2(0.0, -t * 0.55) + sOff;
    float2 pMed = uv * float2(5.4, 4.2) + float2(3.1, -t * 1.05) + sOff * 1.3;
    float nBig = fbm3(pBig);
    float nMed = vnoise(pMed);

    // Center-bottom breaks open first into organic curved arches while wet curtains
    // cling briefly to the upper-top and left/right side margins (like real rinsed glass).
    float sideCling = pow(abs(uv.x - 0.5) * 2.0, 2.2) * 0.34;
    float topCling = (1.0 - smoothstep(0.0, 0.52, uv.y)) * 0.24;

    // Secondary scalloped arch cutout centered slightly below middle.
    float2 archDist = (uv - float2(0.5 + (nBig - 0.5) * 0.14, 0.58)) * float2(1.15, 0.92);
    float centerOpen = (1.0 - smoothstep(0.08, 0.72, length(archDist))) * 0.32;

    // Gravity drains the remaining top sheet downward near the end.
    float gravityShift = smoothstep(0.42, 1.0, drain) * (1.0 - uv.y) * 0.42;

    float heightVal = 0.62 + nBig * 0.56 + (nMed - 0.5) * 0.16 + sideCling + topCling - centerOpen - gravityShift;
    // Starts well below film height so sheet is intact right behind the wave,
    // then rises smoothly above max heightVal by drain = 1.0 so glass ends 100% spotless.
    float cutLevel = -0.15 + drain * 1.72;
    return heightVal - cutLevel;
  }

  half4 main(float2 fragCoord) {
    float2 size = max(u_size, float2(1.0));
    float2 uv = fragCoord / size;

    // Film only exists BELOW the rising wave crest (u_crestY moves 1.1 -> -0.35).
    float belowCrest = smoothstep(u_crestY - 0.04, u_crestY + 0.09, uv.y);
    if (belowCrest <= 0.004 || u_drain >= 0.996) {
      return half4(0.0);
    }

    float f = waterField(uv, u_drain, u_time, u_seed);

    // Finite-difference gradient for the sharp silvery surface-tension meniscus rim.
    float2 eps = float2(2.6, 2.6) / size;
    float fR = waterField(uv + float2(eps.x, 0.0), u_drain, u_time, u_seed);
    float fD = waterField(uv + float2(0.0, eps.y), u_drain, u_time, u_seed);
    float2 grad = float2(fR - f, fD - f) / max(eps, float2(0.0001));
    float gradLen = length(grad);
    float2 norm = grad / max(gradLen, 0.001);

    // Softly anti-aliased water sheet mask (stays very thin & glossy).
    float filmMask = smoothstep(-0.012, 0.028, f) * belowCrest;

    // Sharp meniscus rim band hugging f ~= 0 (bright silvery highlight + subtle dark line).
    float rimWidth = 0.042;
    float rimBand = (1.0 - smoothstep(0.0, rimWidth, abs(f))) * belowCrest;
    float edgeFade = 1.0 - smoothstep(0.86, 1.0, u_drain);

    // Directional light from top-left makes upper/outer curves glint silvery white.
    float2 lightDir = normalize(float2(-0.45, -0.89));
    float specAlign = max(dot(norm, lightDir), 0.0);
    float darkAlign = max(dot(-norm, lightDir), 0.0);

    // Subtle vertical flowing ripples inside the translucent water sheet.
    float2 ripCoord = uv * float2(11.0, 6.5) + float2(0.0, -u_time * 3.2) + float2(u_seed * 4.1, 0.0);
    float ripA = vnoise(ripCoord);
    float ripB = vnoise(ripCoord * 2.1 + float2(2.4, -u_time * 2.1));
    float rippleHighlight = smoothstep(0.48, 0.88, ripA * 0.6 + ripB * 0.4);

    // Thin translucent watery glaze (keeps live UI visible underneath).
    float bodyAlpha = filmMask * (0.095 + rippleHighlight * 0.095) * edgeFade;
    half3 bodyRgb = mix(half3(0.76, 0.88, 0.96), half3(0.95, 0.99, 1.0), half(rippleHighlight));

    // Crisp silvery-white meniscus line + subtle dark refractive bevel right beside it.
    float glint = rimBand * (0.34 + pow(specAlign, 1.8) * 0.56) * edgeFade;
    float bevel = rimBand * darkAlign * 0.16 * edgeFade;

    float totalAlpha = clamp(bodyAlpha + glint + bevel, 0.0, 0.86);
    if (totalAlpha <= 0.004) {
      return half4(0.0);
    }

    half3 finalRgb = bodyRgb * half(bodyAlpha)
      + half3(0.96, 0.99, 1.0) * half(glint)
      + half3(0.06, 0.12, 0.18) * half(bevel);

    return half4(clamp(finalRgb, half3(0.0), half3(totalAlpha)), half(totalAlpha));
  }
`;

function getWaterFilmEffect(): SkRuntimeEffect | null {
  if (cachedWaterFilmEffect === undefined) {
    cachedWaterFilmEffect = Skia.RuntimeEffect.Make(RECEDING_WATER_FILM_SKSL);
  }
  return cachedWaterFilmEffect;
}

/**
 * Returns the screen Y of the surging wave crest as it washes UPWARD from bottom to top.
 * Used by both the fog DstOut mask and the droplet sweeper in use-steam-fog-animation.
 */
export function getTidalWaveCrestY(
  p: number,
  height: number,
  width = 390,
  img?: SkImage | null,
): number {
  const aspect =
    img && img.height() > 0 ? img.width() / img.height() : DEFAULT_WAVE_ASPECT;
  const drawW = width * 1.48;
  const drawH = drawW / aspect;

  const surgeP = easeInOutQuad(clamp(p / WAVE_SURGE_END_P, 0, 1));
  // Starts just below bottom edge, surges completely past top edge by p = WAVE_SURGE_END_P.
  return lerp(height + 36, -drawH * 0.35, surgeP);
}

function tidalWaveCrestYAt(
  x: number,
  width: number,
  crestY: number,
  p: number,
  seed: number,
): number {
  const nx = x / Math.max(1, width);
  // Subtle natural dome matching the arched crest of front_facing_tidal_wave (1).png.
  const arch = Math.pow((nx - 0.5) * 2, 2) * 26;
  const froth =
    Math.sin(nx * Math.PI * 2.6 + p * 8.5 + seed) * 10 +
    Math.sin(nx * Math.PI * 5.8 - p * 6.0 + seed * 1.7) * 4.5;
  return crestY + arch + froth;
}

/** Never prematurely fade unswept fog — the rising wave crest clears 100% physically. */
export function getTidalWaveResidualFogFade(p: number): number {
  return p >= WAVE_SURGE_END_P ? 0 : 1;
}

/**
 * Clears all remaining patchy fog BELOW the rising wave crest as it surges upward.
 */
export function drawTidalWaveFogMask(
  c: SkCanvas,
  p: number,
  width: number,
  height: number,
  seed: number,
  res: ExitRendererResources,
  img?: SkImage | null,
): void {
  if (p <= 0.001) return;

  const crestY = getTidalWaveCrestY(p, height, width, img);
  const path = res.maskPath;
  path.reset();

  const steps = 24;
  for (let i = 0; i <= steps; i += 1) {
    const x = lerp(-24, width + 24, i / steps);
    // Clear slightly below the frothy leading tips so fog disappears right under the foam.
    const y = tidalWaveCrestYAt(x, width, crestY, p, seed) + 28;
    if (i === 0) path.moveTo(x, y);
    else path.lineTo(x, y);
  }
  path.lineTo(width + 24, height + 64);
  path.lineTo(-24, height + 64);
  path.close();

  res.maskPaint.setAlphaf(1);
  c.drawPath(path, res.maskPaint);
}

/** Returns true once the rising wave crest has swept up past `(px, py)`. */
export function isPointSweptByTidalWave(
  p: number,
  _px: number,
  py: number,
  width: number,
  height: number,
  img?: SkImage | null,
): boolean {
  if (p <= 0.01) return false;
  if (p >= WAVE_SURGE_END_P) return true;
  const crestY = getTidalWaveCrestY(p, height, width, img);
  return py >= crestY + 14;
}

/**
 * Renders:
 *   1) Thin organic receding water film + draining side rivulet droplets (second half)
 *   2) Full front-facing tidal wave PNG surging upward across the glass (first half)
 */
export function drawTidalWaveVisual(
  c: SkCanvas,
  p: number,
  width: number,
  height: number,
  seed: number,
  img: SkImage | null | undefined,
  res: ExitRendererResources,
): void {
  const aspect =
    img && img.height() > 0 ? img.width() / img.height() : DEFAULT_WAVE_ASPECT;
  const drawW = width * 1.48;
  const drawH = drawW / aspect;
  const crestY = getTidalWaveCrestY(p, height, width, img);

  // 1) Thin glossy water film left behind the rising wave, parting into organic arches.
  const drainRaw = clamp(
    (p - FILM_DRAIN_START_P) / (1 - FILM_DRAIN_START_P),
    0,
    1,
  );
  const drain = easeOutQuad(drainRaw);
  const waterFilmEffect = getWaterFilmEffect();

  if (waterFilmEffect && drain < 0.996) {
    const crestUV = (crestY + drawH * 0.25) / Math.max(1, height);
    const shader = waterFilmEffect.makeShader([
      width,
      height,
      crestUV,
      drain,
      p * 2.4,
      seed,
    ]);
    res.waterFilmPaint.setShader(shader);
    c.drawRect(Skia.XYWHRect(0, 0, width, height), res.waterFilmPaint);
  }

  // 2) Delicate draining rivulets & fast glossy droplets trickling along the outer
  //    curtains as the thin water film clears (matching the rainy glass reference).
  if (drainRaw > 0.04 && drainRaw < 0.96) {
    const rivFade =
      Math.sin(clamp(drainRaw, 0, 1) * Math.PI) * (1 - drainRaw * 0.35);
    const rivuletXs = [0.06, 0.14, 0.23, 0.77, 0.87, 0.94];
    for (let i = 0; i < rivuletXs.length; i += 1) {
      const baseX = width * rivuletXs[i];
      const phase = seed * 1.7 + i * 2.9;
      const startY = height * (0.06 + (i % 3) * 0.1);
      const travel = height * (0.58 + (i % 2) * 0.24) * drainRaw;
      const dropY = startY + travel;
      if (dropY > height + 12) continue;

      const dropX = baseX + Math.sin(dropY * 0.025 + phase) * 5;
      const tailLen = lerp(42, 16, drainRaw);

      // Thin silvery rivulet streak above the bead
      res.strokePaint.setShader(null);
      res.strokePaint.setColor(Skia.Color("rgba(230, 245, 255, 1)"));
      res.strokePaint.setStrokeWidth(1.1);
      res.strokePaint.setAlphaf(rivFade * 0.32);
      c.drawLine(
        baseX + Math.sin((dropY - tailLen) * 0.025 + phase) * 4,
        Math.max(0, dropY - tailLen),
        dropX,
        dropY,
        res.strokePaint,
      );

      // Tiny glossy clear water bead at the tip
      const r = 2.1 + (i % 3) * 0.75;
      res.foamPaint.setAlphaf(rivFade * 0.26);
      c.drawOval(Skia.XYWHRect(dropX - r, dropY - r * 1.3, r * 2, r * 2.6), res.foamPaint);
      res.suctionRingPaint.setAlphaf(rivFade * 0.62);
      c.drawOval(Skia.XYWHRect(dropX - r, dropY - r * 1.3, r * 2, r * 2.6), res.suctionRingPaint);
      res.foamPaint.setAlphaf(rivFade * 0.85);
      c.drawCircle(dropX - r * 0.28, dropY - r * 0.35, Math.max(0.7, r * 0.32), res.foamPaint);
    }
  }

  // 3) First half: Full front-facing tidal wave PNG surging UPWARD across the glass.
  const waveAlpha =
    p > WAVE_SURGE_END_P
      ? clamp(1 - (p - WAVE_SURGE_END_P) / 0.14, 0, 1)
      : 1;

  if (waveAlpha > 0.01 && crestY < height + 60) {
    // Subtle translucent deep-water wash tail directly beneath the wave base
    // so it reads as a continuous wall of water rushing up, never a floating sticker.
    const tailTopY = crestY + drawH * 0.62;
    const tailH = height * 0.42;
    if (tailTopY < height + 20) {
      const washGrad = Skia.Shader.MakeLinearGradient(
        vec(0, tailTopY),
        vec(0, tailTopY + tailH),
        [
          Skia.Color("rgba(18, 72, 108, 0.62)"),
          Skia.Color("rgba(48, 136, 178, 0.26)"),
          Skia.Color("rgba(155, 220, 245, 0.0)"),
        ],
        [0, 0.42, 1],
        TileMode.Clamp,
      );
      res.fillPaint.setShader(washGrad);
      res.fillPaint.setAlphaf(waveAlpha * 0.85);
      c.drawRect(Skia.XYWHRect(-16, tailTopY, width + 32, tailH), res.fillPaint);
    }

    if (img) {
      const drawX = (width - drawW) * 0.5;
      res.imagePaint.setAlphaf(waveAlpha);
      c.drawImageRect(
        img,
        Skia.XYWHRect(0, 0, img.width(), img.height()),
        Skia.XYWHRect(drawX, crestY, drawW, drawH),
        res.imagePaint,
      );
    } else {
      // Clean frothy wave fallback if asset isn't loaded yet.
      const sheet = res.bodyPath;
      sheet.reset();
      const steps = 24;
      for (let i = 0; i <= steps; i += 1) {
        const x = lerp(-16, width + 16, i / steps);
        const y = tidalWaveCrestYAt(x, width, crestY, p, seed);
        if (i === 0) sheet.moveTo(x, y);
        else sheet.lineTo(x, y);
      }
      sheet.lineTo(width + 16, crestY + drawH);
      sheet.lineTo(-16, crestY + drawH);
      sheet.close();
      res.fillPaint.setShader(null);
      res.fillPaint.setColor(Skia.Color("rgba(34, 114, 156, 0.85)"));
      res.fillPaint.setAlphaf(waveAlpha);
      c.drawPath(sheet, res.fillPaint);
    }
  }
}
