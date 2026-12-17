import {
  Skia,
  type SkCanvas,
  type SkImage,
  type SkRuntimeEffect,
} from "@shopify/react-native-skia";

import {
  clamp,
  easeOutCubic,
  easeOutQuad,
  lerp,
  type ExitRendererResources,
} from "../exit-shared";

function easeInQuad(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x;
}

/** Fallback portrait aspect ratio for long_tidal_wave (~2:3); live img dimensions take priority. */
const DEFAULT_WAVE_ASPECT = 0.67;

/**
 * Total runtime (ms):
 *   Surge UP   (0.00 -> 0.36): Tall wave surges up from bottom until only a 6% sliver
 *                              remains below the bottom edge, clearing all patchy fog.
 *   Apex hang  (0.36 -> 0.40): Brief natural gravity stall at peak.
 *   Retreat DN (0.40 -> 0.66): Wave pulls back down below the bottom edge, unveiling
 *                              the freshly rinsed glass coated in a thin glossy water film.
 *   Film drain (0.44 -> 1.00): Translucent water film splits into 3 organic curved holes
 *                              with delicate silvery meniscus rims and draining rivulets.
 */
export const TIDAL_WAVE_EXIT_DURATION_MS = 6500;

/** Wave audio fires right at start so it runs through the wave surge & retreat. */
export const TIDAL_WAVE_AUDIO_PROGRESS = 0.0;

const WAVE_APEX_P = 0.30;
const WAVE_HOLD_END_P = 0.35;
const WAVE_RETREAT_END_P = 0.55;
const FILM_DRAIN_START_P = 0.50;

// Compiled lazily on first Tidal Wave trigger — zero Skia work at app/screen cold start.
let cachedWaterFilmEffect: SkRuntimeEffect | null | undefined;

/**
 * Zero-child-shader SkSL effect simulating a very thin, translucent receding water
 * film on clean glass after a wave rinse:
 *   - Opens 3 distinct, staggered, FBM-warped organic holes with curved liquid bridges.
 *   - Soft translucent body glaze so live UI stays crisp and clear underneath.
 *   - Delicate silvery-white surface-tension meniscus rims along every opening arch.
 *   - Every smoothstep strictly guarantees edge0 < edge1 (Adreno/Mali safe).
 *
 * Uniforms (5 floats): [width, height, drain, time, seed]
 */
const RECEDING_WATER_FILM_SKSL = `
  uniform float2 u_size;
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

  float smin(float a, float b, float k) {
    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
  }

  // Signed water-film thickness field: > 0 means thin water sheet present, < 0 dry glass.
  float waterField(float2 uv, float drain, float t, float seed) {
    float2 sOff = float2(seed * 7.3, seed * 13.1);

    // Organic domain warp so the 3 holes form natural curved liquid arches, never circles.
    float w1 = fbm3(uv * float2(3.2, 4.0) + float2(0.0, -t * 0.42) + sOff);
    float w2 = vnoise(uv * float2(5.8, 6.8) + float2(3.1, -t * 0.80) + sOff * 1.3);
    float2 wuv = uv + float2(
      (w1 - 0.5) * 0.14 + (w2 - 0.5) * 0.045,
      (w2 - 0.5) * 0.12 + (w1 - 0.5) * 0.05
    );

    // Deterministic per-run jitter for 3 well-spaced holes across the portrait screen.
    float j1x = (hash21(float2(seed, 1.7)) - 0.5) * 0.10;
    float j2x = (hash21(float2(seed, 3.1)) - 0.5) * 0.10;
    float j3x = (hash21(float2(seed, 5.3)) - 0.5) * 0.10;

    // Hole 1: upper-left | Hole 2: mid-right | Hole 3: lower-left
    float d1 = length((wuv - float2(0.28 + j1x, 0.22)) * float2(1.15, 1.60));
    float d2 = length((wuv - float2(0.74 + j2x, 0.49)) * float2(1.15, 1.55));
    float d3 = length((wuv - float2(0.31 + j3x, 0.77)) * float2(1.15, 1.55));

    // Staggered opening & expansion so all 3 holes stay distinct before merging cleanly.
    
// After (stretches hole expansion smoothly all the way to drainRaw = 0.90)
float r1 = max(0.0, (drain - 0.02) * 0.50); // lower = slower expansion
float r2 = max(0.0, (drain - 0.12) * 0.56); // 0.02 / 0.12 / 0.22 = stagger between holes
float r3 = max(0.0, (drain - 0.22) * 0.60);


    float field = smin(smin(d1 - r1, d2 - r2, 0.075), d3 - r3, 0.075);

    field += (w1 - 0.5) * 0.08 + (w2 - 0.5) * 0.035;

    // Subtle cling along outer left/right edges early on, then gravity drains everything off.
    float edgeCling = pow(abs(uv.x - 0.5) * 2.0, 2.4) * 0.07 * (1.0 - smoothstep(0.70, 0.97, drain));
    //float gravityDrain = smoothstep(0.62, 1.0, drain) * (0.48 + (1.0 - uv.y) * 0.22);
float gravityDrain = smoothstep(0.78, 1.0, drain) * (0.46 + (1.0 - uv.y) * 0.22);
    return field + edgeCling - gravityDrain;
  }

  half4 main(float2 fragCoord) {
    if (u_drain >= 0.995) {
      return half4(0.0);
    }

    float2 size = max(u_size, float2(1.0));
    float2 uv = fragCoord / size;

    float f = waterField(uv, u_drain, u_time, u_seed);

    // Finite-difference gradient for the sharp silvery surface-tension meniscus rim.
    float2 eps = float2(2.6, 2.6) / size;
    float fR = waterField(uv + float2(eps.x, 0.0), u_drain, u_time, u_seed);
    float fD = waterField(uv + float2(0.0, eps.y), u_drain, u_time, u_seed);
    float2 grad = float2(fR - f, fD - f) / max(eps, float2(0.0001));
    float gradLen = length(grad);
    float2 norm = grad / max(gradLen, 0.001);

    // Anti-aliased thin water sheet mask.
    float filmMask = smoothstep(-0.010, 0.024, f);

    // Crisp meniscus rim hugging every hole boundary (f ~= 0).
    //float rimWidth = 0.034;
    float rimWidth = 0.004;
 
    float rimBand = 1.0 - smoothstep(0.0, rimWidth, abs(f));
    float edgeFade = 1.0 - smoothstep(0.86, 1.0, u_drain);

    float2 lightDir = normalize(float2(-0.45, -0.89));
    float specAlign = max(dot(norm, lightDir), 0.0);
    float darkAlign = max(dot(-norm, lightDir), 0.0);

    float2 ripCoord = uv * float2(11.0, 6.5) + float2(0.0, -u_time * 3.0) + float2(u_seed * 4.1, 0.0);
    float ripA = vnoise(ripCoord);
    float ripB = vnoise(ripCoord * 2.1 + float2(2.4, -u_time * 2.0));
    float rippleHighlight = smoothstep(0.55, 0.90, ripA * 0.6 + ripB * 0.4);

    // Nearly invisible base glaze + crisp subtle ripples
    float bodyAlpha = filmMask * (0.018 + rippleHighlight * 0.042) * edgeFade;
    half3 bodyRgb = mix(half3(0.75, 0.88, 0.96), half3(0.96, 0.99, 1.0), half(rippleHighlight));

    // Thin glossy meniscus rim instead of thick white halo
    float glint = rimBand * (0.10 + pow(specAlign, 2.4) * 0.36) * edgeFade;
    float bevel = rimBand * darkAlign * 0.14 * edgeFade;

    float totalAlpha = clamp(bodyAlpha + glint + bevel, 0.0, 0.55);
    if (totalAlpha <= 0.004) {
      return half4(0.0);
    }

    half3 finalRgb = bodyRgb * half(bodyAlpha)
      + half3(0.96, 0.99, 1.0) * half(glint)
      + half3(0.06, 0.12, 0.18) * half(bevel);

    return half4(clamp(finalRgb, half3(0.0), half3(totalAlpha)), half(totalAlpha));
  }
`;
/*   float rimBand = 1.0 - smoothstep(0.0, rimWidth, abs(f));
   float edgeFade = 1.0 - smoothstep(0.84, 1.0, u_drain);

   // Top-left directional light gives upper/outer liquid curves a delicate silvery glint.
   float2 lightDir = normalize(float2(-0.45, -0.89));
   float specAlign = max(dot(norm, lightDir), 0.0);
   float darkAlign = max(dot(-norm, lightDir), 0.0);

   // Subtle vertical downward-gliding water ripples inside the translucent sheet.
   float2 ripCoord = uv * float2(11.0, 6.5) + float2(0.0, -u_time * 3.0) + float2(u_seed * 4.1, 0.0);
   float ripA = vnoise(ripCoord);
   float ripB = vnoise(ripCoord * 2.1 + float2(2.4, -u_time * 2.0));
   float rippleHighlight = smoothstep(0.48, 0.88, ripA * 0.6 + ripB * 0.4);

   // Extra-translucent watery glaze so the live UI shines clearly through.

   float bodyAlpha = filmMask * (0.03 + rippleHighlight * 0.045) * edgeFade;
half3 bodyRgb = mix(half3(0.88, 0.91, 0.94), half3(1.0, 1.0, 1.0), half(rippleHighlight));
float glint = rimBand * (0.20 + pow(specAlign, 2.2) * 0.42) * edgeFade;
float bevel = rimBand * darkAlign * 0.14 * edgeFade;

   float totalAlpha = clamp(bodyAlpha + glint + bevel, 0.0, 0.72); */
/* float r1 = max(0.0, (drain - 0.02) * 0.78);
    float r2 = max(0.0, (drain - 0.10) * 0.82);
    float r3 = max(0.0, (drain - 0.18) * 0.86);
 */
/* float bodyAlpha = filmMask * (0.045 + rippleHighlight * 0.055) * edgeFade;
half3 bodyRgb = mix(half3(0.78, 0.90, 0.98), half3(0.96, 0.99, 1.0), half(rippleHighlight));

// Delicate silvery-white meniscus rim + subtle dark refractive bevel.
float glint = rimBand * (0.24 + pow(specAlign, 2.0) * 0.44) * edgeFade;
float bevel = rimBand * darkAlign * 0.10 * edgeFade; */
function getWaterFilmEffect(): SkRuntimeEffect | null {
  if (cachedWaterFilmEffect === undefined) {
    cachedWaterFilmEffect = Skia.RuntimeEffect.Make(RECEDING_WATER_FILM_SKSL);
  }
  return cachedWaterFilmEffect;
}

type WaveMetrics = {
  drawW: number;
  drawH: number;
  /** Top Y of the wave image at peak — leaves only a 6% sliver tucked below the bottom edge. */
  apexTopY: number;
  /** Live top Y of the wave image (surges UP -> brief hang -> retreats BACK DOWN). */
  currentTopY: number;
  /** Highest (minimum) Y the wave crest has reached so far (latched for fog clearing). */
  highestCrestY: number;
};

function computeWaveMetrics(
  p: number,
  width: number,
  height: number,
  img?: SkImage | null,
): WaveMetrics {
  const aspect =
    img && img.height() > 0 ? img.width() / img.height() : DEFAULT_WAVE_ASPECT;

  // Tall enough that at peak, the foam shoulders clear y = 0 while a 6% sliver stays below height.
  const drawH = Math.max(height * 1.26, (width * 1.18) / aspect);
  const drawW = drawH * aspect;
  const bottomSliver = drawH * 0.06;

  const startTopY = height + 28;
  const apexTopY = height - drawH + bottomSliver;
  const retreatEndTopY = height + 40;

  let currentTopY = startTopY;
  if (p <= WAVE_APEX_P) {
    const surgeP = easeOutCubic(clamp(p / WAVE_APEX_P, 0, 1));
    currentTopY = lerp(startTopY, apexTopY, surgeP);
  } else if (p <= WAVE_HOLD_END_P) {
    // Soft sinusoidal peak settle right at the apex.
    const holdP = clamp((p - WAVE_APEX_P) / (WAVE_HOLD_END_P - WAVE_APEX_P), 0, 1);
    currentTopY = apexTopY + Math.sin(holdP * Math.PI * 0.5) * 6;
  } else if (p <= WAVE_RETREAT_END_P) {
    const retreatP = easeInQuad(
      clamp((p - WAVE_HOLD_END_P) / (WAVE_RETREAT_END_P - WAVE_HOLD_END_P), 0, 1),
    );
    currentTopY = lerp(apexTopY + 6, retreatEndTopY, retreatP);
  } else {
    currentTopY = retreatEndTopY;
  }

  // Once the wave hits apex, the highest cleared crest stays latched at apexTopY.
  const highestCrestY = p >= WAVE_APEX_P ? apexTopY : currentTopY;

  return {
    drawW,
    drawH,
    apexTopY,
    currentTopY,
    highestCrestY,
  };
}

/**
 * Returns the current screen Y of the wave crest as it surges up and then retreats down.
 */
export function getTidalWaveCrestY(
  p: number,
  height: number,
  width = 390,
  img?: SkImage | null,
): number {
  return computeWaveMetrics(p, width, height, img).currentTopY;
}

function tidalWaveCrestYAt(
  x: number,
  width: number,
  crestY: number,
  p: number,
  seed: number,
): number {
  const nx = x / Math.max(1, width);
  // Gentle arch matching the domed frothy top of long_tidal_wave.
  const arch = Math.pow((nx - 0.5) * 2, 2) * 32;
  const froth =
    Math.sin(nx * Math.PI * 2.6 + p * 8.5 + seed) * 10 +
    Math.sin(nx * Math.PI * 5.8 - p * 6.0 + seed * 1.7) * 4.5;
  return crestY + arch + froth;
}

/**
 * Keep unswept fog 100% intact while the wave is surging up; once the wave hits
 * apex (covering the entire screen), all fog is completely washed away so the
 * retreating wave reveals clean glass coated in the thin water film.
 */
export function getTidalWaveResidualFogFade(p: number): number {
  return p >= WAVE_APEX_P ? 0 : 1;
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

  const m = computeWaveMetrics(p, width, height, img);
  const path = res.maskPath;
  path.reset();

  const steps = 24;
  for (let i = 0; i <= steps; i += 1) {
    const x = lerp(-24, width + 24, i / steps);
    // Erase slightly below the frothy top tips so fog clears right inside the foam line.
    const y = tidalWaveCrestYAt(x, width, m.highestCrestY, p, seed) + 34;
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
  if (p >= WAVE_APEX_P) return true;
  const m = computeWaveMetrics(p, width, height, img);
  return py >= m.highestCrestY + 24;
}

/**
 * Renders:
 *   1) Translucent 3-hole receding water film + draining outer rivulets (unveiled
 *      smoothly as the wave pulls back down from apex).
 *   2) Full tall tidal wave PNG surging UP to a bottom sliver and retreating BACK DOWN.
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
  const m = computeWaveMetrics(p, width, height, img);

  // 1) Translucent water film (drawn BEHIND the wave once it hits apex, so pulling
  //    the wave back down seamlessly unveils the freshly wet glass from top to bottom).
  if (p >= WAVE_APEX_P) {
    const drainRaw = clamp(
      (p - FILM_DRAIN_START_P) / (1 - FILM_DRAIN_START_P),
      0,
      1,
    );
    const drain = easeOutQuad(drainRaw);
    const waterFilmEffect = getWaterFilmEffect();

    if (waterFilmEffect && drain < 0.995) {
      const shader = waterFilmEffect.makeShader([
        width,
        height,
        drain,
        p * 2.5,
        seed,
      ]);
      res.waterFilmPaint.setShader(shader);
      c.drawRect(Skia.XYWHRect(0, 0, width, height), res.waterFilmPaint);
    }

    // 2) Delicate draining rivulets & fast glossy droplets trickling down outer edges.
    if (drainRaw > 0.04 && drainRaw < 0.94) {
      const rivFade =
        Math.sin(clamp(drainRaw, 0, 1) * Math.PI) * (1 - drainRaw * 0.35);
      const rivuletXs = [0.06, 0.14, 0.24, 0.76, 0.87, 0.94];
      for (let i = 0; i < rivuletXs.length; i += 1) {
        const baseX = width * rivuletXs[i];
        const phase = seed * 1.7 + i * 2.9;
        const startY = height * (0.06 + (i % 3) * 0.1);
        const travel = height * (0.58 + (i % 2) * 0.24) * drainRaw;
        const dropY = startY + travel;
        if (dropY > height + 12) continue;

        const dropX = baseX + Math.sin(dropY * 0.025 + phase) * 5;
        const tailLen = lerp(38, 14, drainRaw);

        res.strokePaint.setShader(null);
        res.strokePaint.setColor(Skia.Color("rgba(230, 245, 255, 1)"));
        res.strokePaint.setStrokeWidth(1.0);
        res.strokePaint.setAlphaf(rivFade * 0.26);
        c.drawLine(
          baseX + Math.sin((dropY - tailLen) * 0.025 + phase) * 4,
          Math.max(0, dropY - tailLen),
          dropX,
          dropY,
          res.strokePaint,
        );

        const r = 2.0 + (i % 3) * 0.7;
        res.foamPaint.setAlphaf(rivFade * 0.22);
        c.drawOval(
          Skia.XYWHRect(dropX - r, dropY - r * 1.3, r * 2, r * 2.6),
          res.foamPaint,
        );
        res.suctionRingPaint.setAlphaf(rivFade * 0.54);
        c.drawOval(
          Skia.XYWHRect(dropX - r, dropY - r * 1.3, r * 2, r * 2.6),
          res.suctionRingPaint,
        );
        res.foamPaint.setAlphaf(rivFade * 0.78);
        c.drawCircle(
          dropX - r * 0.28,
          dropY - r * 0.35,
          Math.max(0.65, r * 0.32),
          res.foamPaint,
        );
      }
    }
  }

  // 3) Tall tidal wave PNG surging UP to a 6% bottom sliver, then retreating BACK DOWN.
  if (p <= WAVE_RETREAT_END_P && m.currentTopY < height + 36) {
    if (img) {
      const drawX = (width - m.drawW) * 0.5;
      res.imagePaint.setAlphaf(1);
      c.drawImageRect(
        img,
        Skia.XYWHRect(0, 0, img.width(), img.height()),
        Skia.XYWHRect(drawX, m.currentTopY, m.drawW, m.drawH),
        res.imagePaint,
      );
    } else {
      const sheet = res.bodyPath;
      sheet.reset();
      const steps = 24;
      for (let i = 0; i <= steps; i += 1) {
        const x = lerp(-16, width + 16, i / steps);
        const y = tidalWaveCrestYAt(x, width, m.currentTopY, p, seed);
        if (i === 0) sheet.moveTo(x, y);
        else sheet.lineTo(x, y);
      }
      sheet.lineTo(width + 16, m.currentTopY + m.drawH);
      sheet.lineTo(-16, m.currentTopY + m.drawH);
      sheet.close();
      res.fillPaint.setShader(null);
      res.fillPaint.setColor(Skia.Color("rgba(34, 114, 156, 0.88)"));
      res.fillPaint.setAlphaf(1);
      c.drawPath(sheet, res.fillPaint);
    }
  }
}
