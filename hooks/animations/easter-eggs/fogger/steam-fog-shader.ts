import { Skia, type SkRuntimeEffect } from "@shopify/react-native-skia";

// Compiled lazily on first trigger — zero Skia work at app/screen cold start.
let cachedSteamEffect: SkRuntimeEffect | null | undefined;

/**
 * Full-width pressurized white steam billowing upward during the intro.
 * Uniform layout (4 floats): [width, height, steam, seed]
 */
const STEAM_BLAST_SKSL = `
  uniform float2 u_size;
  uniform float u_steam;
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
      p = p * 2.05 + float2(13.4, 29.1);
      a *= 0.48;
    }
    return v;
  }

  half4 main(float2 fragCoord) {
    float s = clamp(u_steam, 0.0, 1.0);
    if (s <= 0.002 || s >= 0.998) {
      return half4(0.0);
    }

    float2 size = max(u_size, float2(1.0));
    float2 uv = fragCoord / size;
    float2 seedOff = float2(u_seed * 17.3, u_seed * 9.7);

    float env = smoothstep(0.0, 0.12, s) * (1.0 - smoothstep(0.46, 1.0, s));
    float jetFrontY = 1.15 - s * 1.48;
    float belowFront = smoothstep(jetFrontY - 0.18, jetFrontY + 0.28, uv.y);

    float2 flowA = uv * float2(3.2, 4.0) + float2(0.0, s * 5.6) + seedOff;
    float2 flowB = uv * float2(6.0, 6.8) + float2(1.9, s * 8.4) + seedOff * 1.4;
    float vA = fbm3(flowA);
    float vB = fbm3(flowB);
    float billow = smoothstep(0.18, 0.80, vA * 0.62 + vB * 0.50);

    float bottomSurge = exp(-(1.0 - uv.y) * 3.8) * (1.0 - smoothstep(0.26, 0.70, s)) * 0.78;
    float density = clamp((billow * belowFront + bottomSurge) * env * 0.92, 0.0, 0.92);

    if (density <= 0.004) {
      return half4(0.0);
    }

    half3 rgb = mix(half3(0.88, 0.92, 0.96), half3(1.0, 1.0, 1.0), half(vB));
    half a = half(density);
    return half4(rgb * a, a);
  }
`;

export function getSteamBlastEffect(): SkRuntimeEffect | null {
    if (cachedSteamEffect === undefined) {
        cachedSteamEffect = Skia.RuntimeEffect.Make(STEAM_BLAST_SKSL);
    }
    return cachedSteamEffect;
}