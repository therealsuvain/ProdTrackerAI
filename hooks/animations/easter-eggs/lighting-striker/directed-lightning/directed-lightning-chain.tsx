import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { StyleSheet, View } from "react-native";
import {
  BlurMask,
  Canvas,
  Fill,
  Group,
  ImageShader,
  makeImageFromView,
  Path,
  RadialGradient,
  RoundedRect,
  Shader,
  Skia,
  usePathValue,
  vec,
  type SkImage,
} from "@shopify/react-native-skia";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withDelay,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { useAudioCuePool } from "../../common-audio-cue-pool";
import { LightningCanvas } from "../lightning-canvas";
import {
  LIGHTNING_STRIKER_TUNING,
  type LightningChainStrikeConfig,
} from "../lightning-config-nv1";
import type { LightningPoint, LightningStrike } from "../lightning-types";
import type { LightningAudioSources } from "../use-lightning-striker-audio-v2";
import { measureAnimationSurfaces } from "../rain-splash-surface-registry-v2";
import { generateDirectedLightningStrike } from "./directed-lightning-generator";
import { selectDirectedLightningTargets } from "./directed-lightning-targets";

type CanvasRef = RefObject<View | null>;
type Rect = { x: number; y: number; width: number; height: number };

type SizzleTier = "small" | "medium" | "large";
type ChainAudioCue =
  | `strike-${number}`
  | `thunder-${number}`
  | `${SizzleTier}-${0 | 1}`;

const STRIKE_VOICES = 4;
const THUNDER_VOICES = 4;
type SizzleCue = `${SizzleTier}-${0 | 1}`;

const SIZZLE_AUDIO: Record<SizzleTier, number> = {
  small: require("@/assets/easter-eggs/lighting-strike/sizzle-small.mp3"),
  medium: require("@/assets/easter-eggs/lighting-strike/sizzle-medium.mp3"),
  large: require("@/assets/easter-eggs/lighting-strike/sizzle-large.mp3"),
};

/** Padding around each burning target so fire bloom & rising embers never clip to a box. */
const CANVAS_PAD = 28;
const FIRST_TARGET_ID = "easter-egg:lightning_strike";

type EmberSpec = {
  ax: number;
  ay: number;
  triggerAt: number;
  life: number;
  vx: number;
  vy: number;
  phase: number;
  size: number;
};

type SmokeSpec = {
  ox: number;
  oy: number;
  delay: number;
  life: number;
  vx: number;
  vy: number;
  startR: number;
  endR: number;
};

type BurnScene = {
  id: string;
  image: SkImage;
  x: number;
  y: number;
  width: number;
  height: number;
  impactX: number;
  impactY: number;
  borderRadius: number;
  maxRadius: number;
  seed: number;
  burnDurationMs: number;
  ignitionFlashDurationMs: number;
  startDelayMs: number;
  impactShakeDp: number;
  embers: EmberSpec[];
  smokes: SmokeSpec[];
};

type ScorchMark = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  impactX: number;
  impactY: number;
  borderRadius: number;
};

export type DirectedLightningChainController = {
  start: (firstTargetId: string) => Promise<boolean>;
  cancel: () => void;
  isRunning: () => boolean;
  overlayLayer: React.ReactNode;
};

// Single-pass GPU burn shader: rounded-box SDF mask + 4-octave FBM noise front +
// pixel-level charring + white-hot/orange/crimson flame rim + electric impact flash.
const BURN_SHADER = Skia.RuntimeEffect.Make(`
  uniform shader image;
  uniform float2 u_size;
  uniform float2 u_impact;
  uniform float u_pad;
  uniform float u_radius;
  uniform float u_maxRadius;
  uniform float u_progress;
  uniform float u_flash;
  uniform float u_seed;

  float hash21(float2 p) {
    p = fract(p * float2(123.34, 456.21));
    p += dot(p, p + 45.32);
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

  float fbm(float2 p) {
    float v = 0.0;
    float a = 0.52;
    for (int i = 0; i < 4; i++) {
      v += a * vnoise(p);
      p = p * 2.03 + float2(17.1, 31.7);
      a *= 0.5;
    }
    return v;
  }

  float sdRoundedBox(float2 pt, float2 halfSize, float r) {
    float2 q = abs(pt) - halfSize + r;
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
  }

  half4 main(float2 fragCoord) {
    float2 p = fragCoord - float2(u_pad, u_pad);
    float2 halfSize = u_size * 0.5;
    float sdf = sdRoundedBox(p - halfSize, halfSize, u_radius);

    // Smoothly fade outer bloom to 0 well before the padded canvas edge.
    float padFade = 1.0 - smoothstep(u_pad * 0.32, u_pad - 2.0, max(sdf, 0.0));
    if (padFade <= 0.001) {
      return half4(0.0);
    }

    float insideMask = 1.0 - smoothstep(-0.75, 0.75, sdf);
    float outsideGlowMask = exp(-max(sdf, 0.0) * 0.16) * padFade;
    float bloomMask = mix(outsideGlowMask * 0.65, 1.0, insideMask);

    half4 src = half4(0.0);
    if (insideMask > 0.001) {
      src = image.eval(fragCoord) * half(insideMask);
    }

    float prog = clamp(u_progress, 0.0, 1.0);
    float dist = length(p - u_impact);

    // Scrolling +y in noise space makes flame tongues lick upward.
    float2 seedOff = float2(u_seed * 13.7, u_seed * 7.1);
    float nCoarse = fbm(p * 0.068 + seedOff + float2(0.0, prog * 2.8));
    float nFine = vnoise(p * 0.21 + seedOff * 1.9 + float2(0.0, prog * 5.8));

    float noiseAmp = min(24.0, u_maxRadius * 0.34);
    float noiseShift = (nCoarse - 0.5) * noiseAmp + (nFine - 0.5) * 6.0;
    float activeNoise = smoothstep(0.0, 0.12, prog);

    float burnRadius = mix(
      -2.0,
      u_maxRadius + noiseAmp * 0.8 + 20.0,
      pow(max(prog, 0.0001), 0.90)
    );
    float signedBurn = (dist + noiseShift * activeNoise) - burnRadius;

    float fireOn = smoothstep(0.0, 0.035, prog);
    float endFade = 1.0 - smoothstep(0.90, 1.0, prog);
    float keep = mix(1.0, smoothstep(-1.4, 2.2, signedBurn), fireOn);

    // Char the actual UI pixels just ahead of the advancing flame edge.
    float charBand =
      (1.0 - smoothstep(0.5, 13.0 + nCoarse * 7.0, signedBurn)) *
      step(-2.0, signedBurn) *
      fireOn;
    half4 outColor = src * half(keep);
    outColor.rgb = mix(
      outColor.rgb,
      outColor.rgb * half3(0.16, 0.06, 0.025),
      half(charBand * 0.88)
    );

    // Narrow dark char rim so outlined chips with transparent interiors burn crisply.
    float crust =
      exp(-pow((signedBurn - 2.4) / 3.4, 2.0)) *
      insideMask *
      fireOn *
      endFade *
      0.52;
    half4 charLayer = half4(half3(0.08, 0.025, 0.015) * half(crust), half(crust));
    outColor = charLayer + outColor * half(1.0 - crust);

    // Multi-band fire front: incandescent core -> orange flame -> trailing embers -> outer halo.
    float core = exp(-pow(signedBurn / 2.0, 2.0)) * (0.75 + 0.5 * nFine);
    float flame = exp(-pow((signedBurn + 1.4) / 5.2, 2.0)) * (0.65 + 0.6 * nCoarse);
    float emberTail = exp(-pow((signedBurn + 5.2) / 9.2, 2.0)) * (0.4 + 0.8 * nFine);
    float outerHalo = exp(-pow((signedBurn + 2.5) / 14.5, 2.0)) * (0.55 + 0.45 * nCoarse);

    float intensity = fireOn * endFade;
    float coreMask = core * insideMask * intensity;
    float flameMask = flame * mix(outsideGlowMask * 0.42, 1.0, insideMask) * intensity;
    float emberMask = emberTail * mix(outsideGlowMask * 0.35, 0.85, insideMask) * intensity;
    float haloMask = outerHalo * bloomMask * intensity * 0.48;

    half3 fireRgb =
      half3(1.0, 0.19, 0.03) * half(haloMask) +
      half3(1.0, 0.32, 0.05) * half(emberMask * 0.95) +
      half3(1.0, 0.60, 0.10) * half(flameMask * 1.05) +
      half3(1.0, 0.96, 0.82) * half(coreMask * 1.15);

    float fireAlpha = clamp(
      coreMask * 0.95 + flameMask * 0.78 + emberMask * 0.55 + haloMask * 0.42,
      0.0,
      1.0
    );

    // Electric plasma impact flash cooling into orange ignition.
    float flash = clamp(u_flash, 0.0, 1.0);
    if (flash > 0.005) {
      float flashRad = 11.0 + flash * 18.0;
      float plasma = exp(-dist / flashRad) * bloomMask * flash;
      float plasmaCore = exp(-pow(dist / (4.5 + flash * 5.0), 2.0)) * insideMask * flash;
      half3 flashTint = mix(
        half3(1.0, 0.48, 0.10),
        half3(0.42, 0.82, 1.0),
        half(smoothstep(0.15, 0.75, flash))
      );
      fireRgb +=
        flashTint * half(plasma * 1.15) +
        half3(0.95, 0.99, 1.0) * half(plasmaCore * 1.25);
      fireAlpha = clamp(fireAlpha + plasma * 0.75 + plasmaCore * 0.85, 0.0, 1.0);
    }

    float maxFireChannel = max(float(fireRgb.r), max(float(fireRgb.g), float(fireRgb.b)));
    float effectiveFireA = clamp(max(fireAlpha, maxFireChannel), 0.0, 1.0);
    float finalA = clamp(float(outColor.a) + effectiveFireA * (1.0 - float(outColor.a)), 0.0, 1.0);
    half3 finalRgb = min(
      outColor.rgb * half(1.0 - effectiveFireA * 0.65) + fireRgb,
      half3(finalA)
    );

    return half4(finalRgb, half(finalA));
  }
`);

function measureInWindow(node: View | null): Promise<Rect | null> {
  return new Promise((resolve) => {
    if (!node) return resolve(null);
    node.measureInWindow((x, y, width, height) => {
      resolve(width > 0 && height > 0 ? { x, y, width, height } : null);
    });
  });
}

function setSurfaceOpacity(node: View, opacity: number): void {
  try {
    (
      node as unknown as {
        setNativeProps?: (props: { style: { opacity: number } }) => void;
      }
    ).setNativeProps?.({ style: { opacity } });
  } catch (error) {
    console.warn(
      "[Directed Lightning] Could not update target visibility.",
      error,
    );
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function clamp01(value: number): number {
  "worklet";
  return Math.max(0, Math.min(1, value));
}

function resolveBorderRadius(
  explicitRadius: number | undefined,
  width: number,
  height: number,
  burnCfg: LightningChainStrikeConfig["burn"],
): number {
  const maxR = Math.min(width, height) * 0.5;
  if (typeof explicitRadius === "number" && Number.isFinite(explicitRadius)) {
    return clamp(explicitRadius, 0, maxR);
  }
  if (
    height <= burnCfg.autoPillMaxHeight &&
    width <= burnCfg.autoPillMaxWidth
  ) {
    return maxR;
  }
  return clamp(burnCfg.defaultBorderRadius, 0, maxR);
}

function pickSizzleTier(
  width: number,
  height: number,
  audioCfg: LightningChainStrikeConfig["audio"],
): SizzleTier {
  const area = width * height;
  if (
    area >= audioCfg.sizzleLargeMinArea ||
    width >= audioCfg.sizzleLargeMinWidth
  ) {
    return "large";
  }
  if (
    area >= audioCfg.sizzleMediumMinArea ||
    width >= audioCfg.sizzleMediumMinWidth
  ) {
    return "medium";
  }
  return "small";
}

function isInsideRoundedBox(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): boolean {
  const px = Math.abs(x - width * 0.5) - (width * 0.5 - radius);
  const py = Math.abs(y - height * 0.5) - (height * 0.5 - radius);
  const qx = Math.max(px, 0);
  const qy = Math.max(py, 0);
  return Math.min(Math.max(px, py), 0) + Math.hypot(qx, qy) - radius <= -1.5;
}

function buildBurnParticles(
  width: number,
  height: number,
  impactX: number,
  impactY: number,
  borderRadius: number,
  maxRadius: number,
  countRange: readonly [number, number],
): { embers: EmberSpec[]; smokes: SmokeSpec[] } {
  const areaFactor = clamp((width * height - 1500) / 14000, 0, 1);
  const emberCount = Math.round(
    countRange[0] + areaFactor * (countRange[1] - countRange[0]),
  );

  const embers: EmberSpec[] = [];
  for (let i = 0; i < emberCount; i += 1) {
    let ax = impactX;
    let ay = impactY;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const cx = Math.random() * width;
      const cy = Math.random() * height;
      if (isInsideRoundedBox(cx, cy, width, height, borderRadius)) {
        ax = cx;
        ay = cy;
        break;
      }
    }
    const dist = Math.hypot(ax - impactX, ay - impactY);
    const triggerAt = clamp(
      (dist / Math.max(1, maxRadius)) * 0.72 + 0.04,
      0.04,
      0.78,
    );
    embers.push({
      ax,
      ay,
      triggerAt,
      life: 0.34 + Math.random() * 0.28,
      vx: (Math.random() - 0.5) * 18,
      vy: 14 + Math.random() * 20,
      phase: Math.random() * Math.PI * 2,
      size: 1.15 + Math.random() * 1.55,
    });
  }

  const smokeCount = areaFactor > 0.5 ? 6 : 4;
  const smokes: SmokeSpec[] = [];
  for (let i = 0; i < smokeCount; i += 1) {
    smokes.push({
      ox: (Math.random() - 0.5) * Math.min(26, width * 0.35),
      oy: (Math.random() - 0.5) * Math.min(12, height * 0.3),
      delay: 0.04 + i * 0.075,
      life: 0.52 + Math.random() * 0.28,
      vx: (Math.random() - 0.5) * 14,
      vy: 16 + Math.random() * 16,
      startR: 4 + Math.random() * 3,
      endR: 11 + Math.random() * 7,
    });
  }

  return { embers, smokes };
}

/**
 * Self-contained burning target overlay: owns its Reanimated burn/flash drivers,
 * damped impact jolt, SkSL noise burn shader, and UI-thread ember/smoke particles.
 */
const BurnedSurfaceItem = memo(function BurnedSurfaceItem({
  scene,
}: {
  scene: BurnScene;
}) {
  const {
    width,
    height,
    impactX,
    impactY,
    borderRadius,
    maxRadius,
    seed,
    burnDurationMs,
    ignitionFlashDurationMs,
    startDelayMs,
    impactShakeDp,
    embers,
    smokes,
  } = scene;

  const canvasW = width + CANVAS_PAD * 2;
  const canvasH = height + CANVAS_PAD * 2;

  const progress = useSharedValue(0);
  const impactFlash = useSharedValue(1);

  useEffect(() => {
    impactFlash.value = withTiming(0, {
      duration: ignitionFlashDurationMs,
      easing: Easing.out(Easing.cubic),
    });
    progress.value = withDelay(
      startDelayMs,
      withTiming(1, {
        duration: burnDurationMs,
        easing: Easing.inOut(Easing.cubic),
      }),
    );

    return () => {
      cancelAnimation(progress);
      cancelAnimation(impactFlash);
    };
  }, [
    progress,
    impactFlash,
    burnDurationMs,
    ignitionFlashDurationMs,
    startDelayMs,
  ]);

  const shakeStyle = useAnimatedStyle(() => {
    const f = impactFlash.value;
    if (f <= 0.01) {
      return { transform: [{ translateX: 0 }, { translateY: 0 }] };
    }
    const amp = impactShakeDp * f;
    return {
      transform: [
        { translateX: Math.sin(f * 38 + seed) * amp },
        { translateY: Math.cos(f * 31 + seed) * amp * 0.65 },
      ],
    };
  });

  const uniforms = useDerivedValue(() => ({
    u_size: [width, height],
    u_impact: [impactX, impactY],
    u_pad: CANVAS_PAD,
    u_radius: borderRadius,
    u_maxRadius: maxRadius,
    u_progress: progress.value,
    u_flash: impactFlash.value,
    u_seed: seed,
  }));

  const smokePath = usePathValue((path) => {
    "worklet";
    path.reset();
    const p = clamp01(progress.value);
    if (p <= 0.02 || p >= 0.98) return;
    for (let i = 0; i < smokes.length; i += 1) {
      const s = smokes[i];
      const age = (p - s.delay) / s.life;
      if (age <= 0 || age >= 1) continue;
      const sx = CANVAS_PAD + impactX + s.ox + s.vx * age;
      const sy = CANVAS_PAD + impactY + s.oy - s.vy * age;
      const r =
        (s.startR + (s.endR - s.startR) * age) * Math.sin(age * Math.PI);
      if (r > 0.5) path.addCircle(sx, sy, r);
    }
  }, Skia.Path.Make());

  const hotEmbersPath = usePathValue((path) => {
    "worklet";
    path.reset();
    const p = clamp01(progress.value);
    if (p <= 0.02 || p >= 0.99) return;
    for (let i = 0; i < embers.length; i += 1) {
      const e = embers[i];
      const age = (p - e.triggerAt) / e.life;
      if (age <= 0 || age >= 0.44) continue;
      const ex =
        CANVAS_PAD + e.ax + e.vx * age + Math.sin(age * 9 + e.phase) * 4;
      const ey = CANVAS_PAD + e.ay - e.vy * age;
      if (ex < 2 || ex > canvasW - 2 || ey < 2 || ey > canvasH - 2) continue;
      const r = e.size * (1 - age * 0.65);
      if (r > 0.35) path.addCircle(ex, ey, r);
    }
  }, Skia.Path.Make());

  const coolEmbersPath = usePathValue((path) => {
    "worklet";
    path.reset();
    const p = clamp01(progress.value);
    if (p <= 0.02 || p >= 0.99) return;
    for (let i = 0; i < embers.length; i += 1) {
      const e = embers[i];
      const age = (p - e.triggerAt) / e.life;
      if (age < 0.44 || age >= 1) continue;
      const ex =
        CANVAS_PAD + e.ax + e.vx * age + Math.sin(age * 9 + e.phase) * 4;
      const ey = CANVAS_PAD + e.ay - e.vy * age;
      if (ex < 2 || ex > canvasW - 2 || ey < 2 || ey > canvasH - 2) continue;
      const r = e.size * (1 - age * 0.78);
      if (r > 0.3) path.addCircle(ex, ey, r);
    }
  }, Skia.Path.Make());

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          left: scene.x - CANVAS_PAD,
          top: scene.y - CANVAS_PAD,
          width: canvasW,
          height: canvasH,
        },
        shakeStyle,
      ]}
    >
      <Canvas style={StyleSheet.absoluteFill}>
        {/* Rising dark smoke wisps behind the burning pixels. */}
        <Path path={smokePath} color="rgba(26, 22, 24, 0.28)">
          <BlurMask blur={7} style="normal" />
        </Path>

        {/* Rounded-SDF FBM burn shader over the captured component pixels. */}
        {BURN_SHADER ? (
          <Fill>
            <Shader source={BURN_SHADER} uniforms={uniforms}>
              <ImageShader
                image={scene.image}
                fit="fill"
                x={CANVAS_PAD}
                y={CANVAS_PAD}
                width={width}
                height={height}
              />
            </Shader>
          </Fill>
        ) : null}

        {/* Detaching cooling orange embers + white-hot sparks. */}
        <Path path={coolEmbersPath} color="#FF5A12">
          <BlurMask blur={1.5} style="normal" />
        </Path>
        <Path path={hotEmbersPath} color="#FFF3B0" />
      </Canvas>
    </Animated.View>
  );
});

/**
 * Renders subtle rounded scorch marks left behind each vanished surface,
 * fading out smoothly as the real UI restores.
 */
const ScorchLayer = memo(function ScorchLayer({
  marks,
  opacity,
  scorchAlpha,
}: {
  marks: ScorchMark[];
  opacity: SharedValue<number>;
  scorchAlpha: number;
}) {
  if (marks.length === 0 || scorchAlpha <= 0) return null;

  return (
    <Canvas pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Group opacity={opacity}>
        {marks.map((mark) => (
          <RoundedRect
            key={mark.id}
            x={mark.x}
            y={mark.y}
            width={mark.width}
            height={mark.height}
            r={mark.borderRadius}
          >
            <RadialGradient
              c={vec(mark.x + mark.impactX, mark.y + mark.impactY)}
              r={Math.max(mark.width, mark.height) * 0.72}
              colors={[
                `rgba(12, 4, 2, ${scorchAlpha})`,
                `rgba(22, 8, 3, ${scorchAlpha * 0.45})`,
                "rgba(0, 0, 0, 0)",
              ]}
            />
          </RoundedRect>
        ))}
      </Group>
    </Canvas>
  );
});

export function useDirectedLightningChain(
  canvasRef: CanvasRef,
  audioSources: LightningAudioSources = {},
): DirectedLightningChainController {
  const [strike, setStrike] = useState<LightningStrike | null>(null);
  const [burnScenes, setBurnScenes] = useState<BurnScene[]>([]);
  const [scorchMarks, setScorchMarks] = useState<ScorchMark[]>([]);

  const activeRef = useRef(false);
  const runIdRef = useRef(0);
  const restoreTokenRef = useRef(0);
  const sceneCounterRef = useRef(0);
  const timersRef = useRef<
    Map<ReturnType<typeof setTimeout>, (finished: boolean) => void>
  >(new Map());
  const hiddenNodesRef = useRef<Set<View>>(new Set());
  const imagesRef = useRef(new Map());

  const leaderProgress = useSharedValue(0);
  const returnProgress = useSharedValue(0);
  const boltOpacity = useSharedValue(1);
  const flashIntensity = useSharedValue(0);
  const scorchOpacity = useSharedValue(1);

  const voiceSlotRef = useRef({
    strike: 0,
    thunder: 0,
    small: 0 as 0 | 1,
    medium: 0 as 0 | 1,
    large: 0 as 0 | 1,
  });
  const audioTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const chainAudioPool = useAudioCuePool<ChainAudioCue>();

  const clearAudioTimers = useCallback(() => {
    audioTimersRef.current.forEach(clearTimeout);
    audioTimersRef.current.clear();
  }, []);

  const waitFor = useCallback((durationMs: number, runId: number) => {
    if (runId !== runIdRef.current) return Promise.resolve(false);

    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(
        () => {
          timersRef.current.delete(timer);
          resolve(runId === runIdRef.current);
        },
        Math.max(0, durationMs),
      );
      timersRef.current.set(timer, resolve);
    });
  }, []);

  const restoreHiddenTargets = useCallback(
    (durationMs = 0): Promise<void> => {
      const nodes = Array.from(hiddenNodesRef.current);
      if (nodes.length === 0) return Promise.resolve();

      const token = ++restoreTokenRef.current;
      if (durationMs <= 0) {
        scorchOpacity.value = 0;
        nodes.forEach((node) => setSurfaceOpacity(node, 1));
        nodes.forEach((node) => hiddenNodesRef.current.delete(node));
        return Promise.resolve();
      }

      scorchOpacity.value = withTiming(0, {
        duration: durationMs,
        easing: Easing.out(Easing.quad),
      });

      const startedAt = Date.now();
      return new Promise<void>((resolve) => {
        const tick = () => {
          if (token !== restoreTokenRef.current) {
            resolve();
            return;
          }

          const progress = clamp01((Date.now() - startedAt) / durationMs);
          const eased = 1 - Math.pow(1 - progress, 2);
          nodes.forEach((node) => setSurfaceOpacity(node, eased));

          if (progress >= 1) {
            nodes.forEach((node) => hiddenNodesRef.current.delete(node));
            resolve();
            return;
          }
          requestAnimationFrame(tick);
        };

        requestAnimationFrame(tick);
      });
    },
    [scorchOpacity],
  );

  const disposeAllScenes = useCallback(() => {
    setBurnScenes([]);
    imagesRef.current.forEach((img) => {
      try {
        img.dispose();
      } catch {}
    });
    imagesRef.current.clear();
  }, []);

  const stopAnimations = useCallback(() => {
    cancelAnimation(leaderProgress);
    cancelAnimation(returnProgress);
    cancelAnimation(boltOpacity);
    cancelAnimation(flashIntensity);
    cancelAnimation(scorchOpacity);
    clearAudioTimers();
    chainAudioPool.releaseAll();
  }, [
    leaderProgress,
    returnProgress,
    boltOpacity,
    flashIntensity,
    scorchOpacity,
    clearAudioTimers,
    chainAudioPool.releaseAll,
  ]);

  const playStrikeAudio = useCallback(() => {
    if (audioSources.strike) {
      const slot = voiceSlotRef.current.strike % STRIKE_VOICES;
      voiceSlotRef.current.strike += 1;
      void chainAudioPool.playOneShot(
        `strike-${slot}`,
        audioSources.strike,
        0.8,
      );
    }
    if (audioSources.thunder) {
      const timer = setTimeout(() => {
        audioTimersRef.current.delete(timer);
        if (!chainAudioPool.isMounted()) return;
        const slot = voiceSlotRef.current.thunder % THUNDER_VOICES;
        voiceSlotRef.current.thunder += 1;
        void chainAudioPool.playOneShot(
          `thunder-${slot}`,
          audioSources.thunder,
          0.48,
        );
      }, 105);
      audioTimersRef.current.add(timer);
    }
  }, [audioSources.strike, audioSources.thunder, chainAudioPool]);

  const playSizzleForTarget = useCallback(
    (width: number, height: number) => {
      const audioCfg = LIGHTNING_STRIKER_TUNING.specialEvents.chainStrike.audio;
      const tier = pickSizzleTier(width, height, audioCfg);
      const slot = voiceSlotRef.current[tier];
      voiceSlotRef.current[tier] = slot === 0 ? 1 : 0;
      void chainAudioPool.playOneShot(
        `${tier}-${slot}`,
        SIZZLE_AUDIO[tier],
        audioCfg.sizzleVolume,
      );
    },
    [chainAudioPool],
  );

  const cancel = useCallback(() => {
    if (!activeRef.current && hiddenNodesRef.current.size === 0) return;

    runIdRef.current += 1;
    restoreTokenRef.current += 1;
    timersRef.current.forEach((resolve, timer) => {
      clearTimeout(timer);
      resolve(false);
    });
    timersRef.current.clear();
    stopAnimations();
    void restoreHiddenTargets(0);
    disposeAllScenes();
    setScorchMarks([]);
    setStrike(null);
    activeRef.current = false;
  }, [stopAnimations, restoreHiddenTargets, disposeAllScenes]);

  const finish = useCallback(
    async (runId: number) => {
      if (runId !== runIdRef.current) return;
      disposeAllScenes();
      setStrike(null);

      await restoreHiddenTargets(
        LIGHTNING_STRIKER_TUNING.specialEvents.chainStrike.timing
          .restoreDurationMs,
      );
      if (runId !== runIdRef.current) return;
      setScorchMarks([]);
      stopAnimations();
      activeRef.current = false;
    },
    [stopAnimations, restoreHiddenTargets, disposeAllScenes],
  );

  const start = useCallback(
    async (firstTargetId: string = FIRST_TARGET_ID) => {
      if (activeRef.current) return false;

      activeRef.current = true;
      const runId = ++runIdRef.current;
      scorchOpacity.value = 1;
      setScorchMarks([]);

      try {
        const {
          timing,
          burn,
          audio: audioCfg,
          additionalTargetCountRange,
        } = LIGHTNING_STRIKER_TUNING.specialEvents.chainStrike;
        const canvasNode = canvasRef.current;
        const [canvasRect, surfaces] = await Promise.all([
          measureInWindow(canvasNode),
          measureAnimationSurfaces(canvasRef),
        ]);
        if (runId !== runIdRef.current) return false;
        if (!canvasRect) {
          activeRef.current = false;
          return false;
        }

        const targets = selectDirectedLightningTargets(
          surfaces,
          firstTargetId,
          Math.random,
          additionalTargetCountRange,
        );
        if (targets.length === 0) {
          activeRef.current = false;
          return false;
        }

        // Pre-warm only the sizzle tiers needed for this chain so playback is instant.
        const tiersNeeded = new Set<SizzleTier>(
          targets.map((t) => pickSizzleTier(t.width, t.height, audioCfg)),
        );
        if (audioSources.strike) {
          chainAudioPool.getOrCreate("strike-0", audioSources.strike);
        }
        if (audioSources.thunder) {
          chainAudioPool.getOrCreate("thunder-0", audioSources.thunder);
        }
        tiersNeeded.forEach((tier) => {
          chainAudioPool.getOrCreate(`${tier}-0`, SIZZLE_AUDIO[tier]);
        });

        const pendingBurnCleanups: Promise<void>[] = [];

        for (let targetIdx = 0; targetIdx < targets.length; targetIdx += 1) {
          const target = targets[targetIdx];
          if (runId !== runIdRef.current) return false;

          const [targetStartRect, strikeCanvasRect] = await Promise.all([
            measureInWindow(target.node),
            measureInWindow(canvasRef.current),
          ]);
          if (
            !targetStartRect ||
            !strikeCanvasRect ||
            runId !== runIdRef.current
          ) {
            continue;
          }

          const targetStartX = targetStartRect.x - strikeCanvasRect.x;
          const targetStartY = targetStartRect.y - strikeCanvasRect.y;
          const impactRatioX =
            target.width > 0
              ? (target.impactPoint.x - target.x) / target.width
              : 0.5;
          const impactRatioY =
            target.height > 0
              ? (target.impactPoint.y - target.y) / target.height
              : 0.5;
          const strikeImpact: LightningPoint = {
            x: clamp(
              targetStartX + impactRatioX * targetStartRect.width,
              targetStartX,
              targetStartX + targetStartRect.width,
            ),
            y: clamp(
              targetStartY + impactRatioY * targetStartRect.height,
              targetStartY,
              targetStartY + targetStartRect.height,
            ),
          };

          const originX = clamp(
            strikeImpact.x +
              (Math.random() - 0.5) * strikeCanvasRect.width * 0.32,
            0,
            strikeCanvasRect.width,
          );
          const directedStrike = generateDirectedLightningStrike(
            strikeCanvasRect.width,
            strikeCanvasRect.height,
            strikeImpact,
            originX,
          );

          leaderProgress.value = 0;
          returnProgress.value = 0;
          boltOpacity.value = 1;
          flashIntensity.value = 0;
          setStrike(directedStrike);

          leaderProgress.value = withTiming(1, {
            duration: timing.leaderDurationMs,
            easing: Easing.linear,
          });
          const leaderFinished = await waitFor(timing.leaderDurationMs, runId);
          if (!leaderFinished || runId !== runIdRef.current) return false;

          returnProgress.value = withTiming(1, {
            duration: timing.returnStrokeDurationMs,
            easing: Easing.out(Easing.quad),
          });
          flashIntensity.value = withTiming(timing.impactFlashIntensity, {
            duration: timing.impactFlashDurationMs,
          });
          /* audio.playStrike(0, 0.9);
          audio.playThunder(105, 0.58); */
          playStrikeAudio();

          const returnFinished = await waitFor(
            timing.returnStrokeDurationMs,
            runId,
          );
          if (!returnFinished || runId !== runIdRef.current) return false;

          const impactHoldFinished = await waitFor(
            timing.impactHoldDurationMs,
            runId,
          );
          if (!impactHoldFinished || runId !== runIdRef.current) return false;

          const [targetRect, currentCanvasRect] = await Promise.all([
            measureInWindow(target.node),
            measureInWindow(canvasRef.current),
          ]);
          if (!targetRect || !currentCanvasRect || runId !== runIdRef.current) {
            setStrike(null);
            continue;
          }

          let image: SkImage | null = null;
          try {
            image = await makeImageFromView({
              current: target.node,
            } as RefObject<View>);
          } catch (error) {
            console.warn("[Directed Lightning] Target snapshot failed.", error);
          }

          if (!image || runId !== runIdRef.current) {
            image?.dispose();
            setStrike(null);
            continue;
          }

          const x = targetRect.x - currentCanvasRect.x;
          const y = targetRect.y - currentCanvasRect.y;
          const impactX = clamp(strikeImpact.x - x, 0, targetRect.width);
          const impactY = clamp(strikeImpact.y - y, 0, targetRect.height);
          const borderRadius = resolveBorderRadius(
            target.borderRadius,
            targetRect.width,
            targetRect.height,
            burn,
          );
          const maxRadius = Math.hypot(
            Math.max(impactX, targetRect.width - impactX),
            Math.max(impactY, targetRect.height - impactY),
          );
          const { embers, smokes } = buildBurnParticles(
            targetRect.width,
            targetRect.height,
            impactX,
            impactY,
            borderRadius,
            maxRadius,
            burn.emberCountRange,
          );

          const sceneId = `burn-${++sceneCounterRef.current}`;
          const nextScene: BurnScene = {
            id: sceneId,
            image,
            x,
            y,
            width: targetRect.width,
            height: targetRect.height,
            impactX,
            impactY,
            borderRadius,
            maxRadius,
            seed: Math.random() * 100,
            burnDurationMs: timing.burnDurationMs,
            ignitionFlashDurationMs: timing.ignitionFlashDurationMs,
            startDelayMs: timing.snapshotMountDelayMs,
            impactShakeDp: burn.impactShakeDp,
            embers,
            smokes,
          };

          imagesRef.current.set(sceneId, image);
          setBurnScenes((prev) => [...prev, nextScene]);

          // Give the snapshot one frame to mount before hiding the live target.
          const sceneMounted = await waitFor(
            timing.snapshotMountDelayMs,
            runId,
          );
          if (!sceneMounted || runId !== runIdRef.current) return false;

          setSurfaceOpacity(target.node, 0);
          hiddenNodesRef.current.add(target.node);
          setScorchMarks((prev) => [
            ...prev,
            {
              id: sceneId,
              x,
              y,
              width: targetRect.width,
              height: targetRect.height,
              impactX,
              impactY,
              borderRadius,
            },
          ]);

          playSizzleForTarget(targetRect.width, targetRect.height);

          boltOpacity.value = withTiming(timing.boltOpacityAfterImpact, {
            duration: timing.boltFadeDurationMs,
            easing: Easing.out(Easing.quad),
          });

          // Schedule independent cleanup for this burning surface so the next
          // bolt can strike while this one is still smoldering.
          const cleanupPromise = (async () => {
            const done = await waitFor(timing.burnDurationMs + 60, runId);
            if (!done || runId !== runIdRef.current) return;
            setBurnScenes((prev) => prev.filter((item) => item.id !== sceneId));
            await waitFor(timing.snapshotCleanupDelayMs, runId);
            const img = imagesRef.current.get(sceneId);
            if (img) {
              imagesRef.current.delete(sceneId);
              try {
                img.dispose();
              } catch {}
            }
          })();
          pendingBurnCleanups.push(cleanupPromise);

          // Overlap: launch next strike once this burn crosses overlapRatio.
          const isLastTarget = targetIdx === targets.length - 1;
          if (!isLastTarget) {
            const overlapRatio = clamp(timing.overlapRatio, 0.25, 1);
            const waitBeforeNextMs =
              overlapRatio < 1
                ? Math.max(
                    timing.boltFadeDurationMs + 40,
                    Math.round(timing.burnDurationMs * overlapRatio),
                  )
                : timing.burnDurationMs + timing.betweenStrikesMs;

            const nextReady = await waitFor(waitBeforeNextMs, runId);
            if (!nextReady || runId !== runIdRef.current) return false;
            setStrike(null);
          } else {
            const boltFaded = await waitFor(timing.boltFadeDurationMs, runId);
            if (!boltFaded || runId !== runIdRef.current) return false;
            setStrike(null);
          }
        }

        // Wait for all overlapping burns to finish before finalHoldMs.
        await Promise.all(pendingBurnCleanups);
        if (runId !== runIdRef.current) return false;

        await waitFor(timing.finalHoldMs, runId);
        if (runId !== runIdRef.current) return false;

        await finish(runId);
        return runId === runIdRef.current;
      } catch (error) {
        console.warn("[Directed Lightning] Chain sequence failed.", error);
        if (runId === runIdRef.current) await finish(runId);
        return false;
      }
    },
    [
      canvasRef,
      leaderProgress,
      returnProgress,
      boltOpacity,
      flashIntensity,
      scorchOpacity,
      audioSources.strike,
      audioSources.thunder,
      chainAudioPool,
      playStrikeAudio,
      playSizzleForTarget,
      waitFor,
      finish,
    ],
  );

  useEffect(
    () => () => {
      runIdRef.current += 1;
      restoreTokenRef.current += 1;
      timersRef.current.forEach((resolve, timer) => {
        clearTimeout(timer);
        resolve(false);
      });
      timersRef.current.clear();
      stopAnimations();
      void restoreHiddenTargets(0);
      imagesRef.current.forEach((img) => {
        try {
          img.dispose();
        } catch {}
      });
      imagesRef.current.clear();
    },
    [stopAnimations, restoreHiddenTargets],
  );

  const scorchAlpha =
    LIGHTNING_STRIKER_TUNING.specialEvents.chainStrike.burn.scorchOpacity;

  const hasOverlay =
    strike !== null || burnScenes.length > 0 || scorchMarks.length > 0;

  const overlayLayer = useMemo(
    () =>
      hasOverlay ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFillObject,
            { zIndex: 160, elevation: 160 },
          ]}
        >
          <ScorchLayer
            marks={scorchMarks}
            opacity={scorchOpacity}
            scorchAlpha={scorchAlpha}
          />

          {burnScenes.map((scene) => (
            <BurnedSurfaceItem key={scene.id} scene={scene} />
          ))}

          {strike ? (
            <LightningCanvas
              strike={strike}
              leaderProgress={leaderProgress}
              returnProgress={returnProgress}
              boltOpacity={boltOpacity}
              flashIntensity={flashIntensity}
            />
          ) : null}
        </View>
      ) : null,
    [
      hasOverlay,
      scorchMarks,
      scorchOpacity,
      scorchAlpha,
      burnScenes,
      strike,
      leaderProgress,
      returnProgress,
      boltOpacity,
      flashIntensity,
    ],
  );

  return {
    start,
    cancel,
    isRunning: () => activeRef.current,
    overlayLayer,
  };
}
