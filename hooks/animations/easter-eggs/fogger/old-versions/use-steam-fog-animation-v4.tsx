import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
} from "react-native";
import {
  BlendMode,
  Canvas,
  PaintStyle,
  Picture,
  Skia,
  StrokeCap,
  StrokeJoin,
  TileMode,
  useImage,
  vec,
  type DataSourceParam,
  type SkImage,
  type SkPaint,
  type SkPath,
  type SkPicture,
  type SkRuntimeEffect,
} from "@shopify/react-native-skia";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import type { AudioSource } from "expo-audio";

import { ensureAppAudioMode, useAudioCuePool } from "../common-audio-cue-pool";
import { STEAM_FOG_TUNING, type SteamFogConfig } from "./steam-fog-config";
import { getSteamBlastEffect } from "./steam-fog-shader";

export type SteamFogCanvasRef = RefObject<View | null>;

export type SteamFogAssets = {
  /** Full-frame milky wet condensation (Misty Condensation on Glass.png). */
  condensationBase: DataSourceParam;
  /** Optional high-contrast white-on-black droplet highlights (condensation-overlay.jpg). */
  condensationHighlights?: DataSourceParam;
  /** Streaky white brush dab (wipe-brush.png — white-on-black or transparent). */
  wipeBrush: DataSourceParam;
  /** Up to 3 transparent teardrop water drop PNGs (water-drop_v1..3.png). */
  waterDrops?: readonly DataSourceParam[];
};

export type SteamFogAudioSources = {
  /** Pressurized steam hiss/blast (~1.5s). */
  steamBlast?: AudioSource;
  /**
   * Wet glass squeak/rub sound(s). Dynamically plays ONLY while the finger is
   * actively dragging (scales volume + pitch with speed, stops cleanly on pause/lift).
   * Pass a single clip or an array of variations to cycle on each swipe.
   */
  wipeSqueak?: AudioSource | AudioSource[];
  /** Optional subtle water drop sound. */
  drip?: AudioSource;
  /** Optional light clear chime when fog finishes evaporating. */
  clearChime?: AudioSource;
};

export type SteamFogHookOptions = {
  assets: SteamFogAssets;
  audio?: SteamFogAudioSources;
};

export type SteamFogStartOptions = {
  onFinished?: () => void;
  config?: Partial<SteamFogConfig>;
};

export type SteamFogController = {
  start: (
    canvasRef: SteamFogCanvasRef,
    options?: SteamFogStartOptions,
  ) => Promise<boolean>;
  cancel: () => void;
  isRunning: () => boolean;
  active: boolean;
  overlayLayer: React.ReactNode;
};

type SteamAudioCue = "steamBlast" | "drip" | "clearChime" | `wipe-${number}`;

type FingerTrack = {
  x: number;
  y: number;
  t: number;
  distSinceDrip: number;
  nextDripAt: number;
  lastStampCell: number;
};

type BrushStamp = {
  x: number;
  y: number;
  w: number;
  h: number;
  angleDeg: number;
  /** 0 = brisk streaky swipe, 1 = slow clean wipe. */
  strength: 0 | 1;
};

type WaterDrip = {
  x: number;
  y: number;
  vy: number;
  maxVy: number;
  sizeDp: number;
  variant: number;
  wobblePhase: number;
  wobbleFreq: number;
  wobbleSlope: number;
  angleDeg: number;
  volume: number;
  stallTimer: number;
  /** Brief grace period so a downward wipe doesn't instantly erase its own newly-beaded drop. */
  wipeImmuneUntil: number;
  /** Distance traveled over clear glass before shedding a tiny lingering micro-bead. */
  distSinceBead: number;
  nextBeadAt: number;
};

/** Short-lived, tapered wet wake segment immediately behind a drop on clear glass. */
type WakeSeg = {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  age: number;
  maxAge: number;
  baseWidth: number;
};

/** Tiny, wipeable water micro-bead left behind as a wet wake breaks up on clear glass. */
type MicroBead = {
  x: number;
  y: number;
  radius: number;
  age: number;
  maxAge: number;
};

type ActiveSession = {
  id: number;
  width: number;
  height: number;
  seed: number;
  config: SteamFogConfig;
};

// High-resolution coverage grid (~10dp cells) for accurate clear-glass detection
// (C4 clear-glass wakes and future C3 boundary sliding).
const GRID_COLS = 36;
const GRID_ROWS = 72;
const GRID_CLEAR_THRESHOLD = 165;

// Spatial stamp deduplication grid: prevents scrubbing the same spot from
// exhausting the stamp budget and blocking wipes elsewhere on screen.
const STAMP_GRID_COLS = 28;
const STAMP_GRID_ROWS = 56;
const MAX_STAMPS_PER_CELL = 2;
const MAX_BRUSH_STAMPS = 1200;

// Caps for ephemeral clear-glass wet wakes and micro-beads.
const MAX_WAKE_SEGS = 160;
const MAX_MICRO_BEADS = 42;
const WAKE_LIFETIME_SEC = 0.85;

/** wipe-brush.png bristles tilt ~22 deg upward-right; offset aligns them to swipe direction. */
const BRUSH_INTRINSIC_ANGLE_DEG = 22;
/** Stop squeak audio if the finger stays motionless longer than this (ms). */
const WIPE_MOTION_TIMEOUT_MS = 95;
/** Grace period (ms) before a finger-spawned drop can be wiped away by the same stroke. */
const FINGER_DRIP_WIPE_GRACE_MS = 240;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function randomBetween(min: number, max: number): number {
  return min + Math.random() * Math.max(0, max - min);
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

function easeInOutQuad(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}

function easeInOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  const vx = x1 - x0;
  const vy = y1 - y0;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 0.0001) {
    const dx = px - x0;
    const dy = py - y0;
    return dx * dx + dy * dy;
  }
  const t = clamp(((px - x0) * vx + (py - y0) * vy) / lenSq, 0, 1);
  const cx = x0 + vx * t;
  const cy = y0 + vy * t;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

function measureInWindow(
  ref: SteamFogCanvasRef,
): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const node = ref.current;
    if (!node) return resolve(null);
    node.measureInWindow((_x, _y, width, height) => {
      resolve(width > 0 && height > 0 ? { width, height } : null);
    });
  });
}

function computeCoverSrcRect(
  imgW: number,
  imgH: number,
  viewW: number,
  viewH: number,
) {
  const imgAspect = imgW / Math.max(1, imgH);
  const viewAspect = viewW / Math.max(1, viewH);
  if (imgAspect > viewAspect) {
    const srcW = imgH * viewAspect;
    return Skia.XYWHRect((imgW - srcW) * 0.5, 0, srcW, imgH);
  }
  const srcH = imgW / viewAspect;
  return Skia.XYWHRect(0, (imgH - srcH) * 0.5, imgW, srcH);
}

/**
 * Converts grayscale brightness (white=1, black=0) into alpha so wipe-brush.png
 * erases ONLY along its white bristles (works for both black-bg and alpha PNGs).
 */
function makeLumaToAlphaMatrix(gain: number, offset = -0.04): number[] {
  const w = gain / 3;
  return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, w, w, w, 0, offset];
}

function normalizeSqueakList(
  source: SteamFogAudioSources["wipeSqueak"],
): AudioSource[] {
  if (!source) return [];
  if (Array.isArray(source)) {
    return source.filter((item): item is AudioSource => Boolean(item));
  }
  return [source];
}

const WipePromptHint = memo(function WipePromptHint({
  visible,
}: {
  visible: boolean;
}) {
  const opacity = useSharedValue(0);
  const swipeX = useSharedValue(-26);

  useEffect(() => {
    if (visible) {
      opacity.value = withTiming(1, {
        duration: 420,
        easing: Easing.out(Easing.quad),
      });
      swipeX.value = -26;
      swipeX.value = withRepeat(
        withSequence(
          withTiming(26, { duration: 920, easing: Easing.inOut(Easing.cubic) }),
          withTiming(-26, {
            duration: 920,
            easing: Easing.inOut(Easing.cubic),
          }),
        ),
        -1,
        false,
      );
    } else {
      cancelAnimation(swipeX);
      opacity.value = withTiming(0, { duration: 180 });
    }
    return () => {
      cancelAnimation(opacity);
      cancelAnimation(swipeX);
    };
  }, [visible, opacity, swipeX]);

  const containerStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
  }));

  const dotStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: swipeX.value }],
  }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.promptWrap, containerStyle]}
    >
      <View style={styles.promptPill}>
        <View style={styles.swipeTrack}>
          <Animated.View style={[styles.swipeDot, dotStyle]} />
        </View>
        <Text style={styles.promptText}>WIPE TO CLEAR</Text>
      </View>
    </Animated.View>
  );
});

type RendererPaints = {
  baseFogPaint: SkPaint;
  highlightFogPaint: SkPaint;
  fallbackFogPaint: SkPaint;
  condenseMaskPaint: SkPaint;
  fastBrushPaint: SkPaint;
  slowBrushPaint: SkPaint;
  fallbackErasePaint: SkPaint;
  dripErasePaint: SkPaint;
  wakeBasePaint: SkPaint;
  wakeSpecPaint: SkPaint;
  beadBodyPaint: SkPaint;
  beadRimPaint: SkPaint;
  beadGlintPaint: SkPaint;
  dropPaint: SkPaint;
  steamPaint: SkPaint;
};

function createRendererPaints(): RendererPaints {
  const baseFogPaint = Skia.Paint();
  baseFogPaint.setAntiAlias(true);

  const highlightFogPaint = Skia.Paint();
  highlightFogPaint.setAntiAlias(true);
  highlightFogPaint.setBlendMode(BlendMode.Screen);

  const fallbackFogPaint = Skia.Paint();
  fallbackFogPaint.setColor(Skia.Color("rgba(225, 232, 240, 0.92)"));

  const condenseMaskPaint = Skia.Paint();
  condenseMaskPaint.setBlendMode(BlendMode.DstIn);

  // Fast swipe brush: preserves streaky semi-damp trails on first pass.
  const fastBrushPaint = Skia.Paint();
  fastBrushPaint.setAntiAlias(true);
  fastBrushPaint.setBlendMode(BlendMode.DstOut);
  fastBrushPaint.setColorFilter(
    Skia.ColorFilter.MakeMatrix(makeLumaToAlphaMatrix(0.95, -0.05)),
  );

  // Slow drag / polish brush: clears decisively in the core while keeping feathery edges.
  const slowBrushPaint = Skia.Paint();
  slowBrushPaint.setAntiAlias(true);
  slowBrushPaint.setBlendMode(BlendMode.DstOut);
  slowBrushPaint.setColorFilter(
    Skia.ColorFilter.MakeMatrix(makeLumaToAlphaMatrix(1.65, -0.04)),
  );

  const fallbackErasePaint = Skia.Paint();
  fallbackErasePaint.setAntiAlias(true);
  fallbackErasePaint.setBlendMode(BlendMode.DstOut);
  fallbackErasePaint.setColor(Skia.Color("rgba(0, 0, 0, 0.85)"));

  // Delicate wavy track carved behind each falling droplet through fog.
  const dripErasePaint = Skia.Paint();
  dripErasePaint.setStyle(PaintStyle.Stroke);
  dripErasePaint.setStrokeCap(StrokeCap.Round);
  dripErasePaint.setStrokeJoin(StrokeJoin.Round);
  dripErasePaint.setAntiAlias(true);
  dripErasePaint.setBlendMode(BlendMode.DstOut);
  dripErasePaint.setStrokeWidth(2.8);
  dripErasePaint.setColor(Skia.Color("rgba(0, 0, 0, 0.86)"));

  // Ephemeral tapered wet wake paints for droplets on already-cleared glass.
  const wakeBasePaint = Skia.Paint();
  wakeBasePaint.setStyle(PaintStyle.Stroke);
  wakeBasePaint.setStrokeCap(StrokeCap.Round);
  wakeBasePaint.setAntiAlias(true);
  wakeBasePaint.setColor(Skia.Color("rgba(210, 232, 255, 1)"));

  const wakeSpecPaint = Skia.Paint();
  wakeSpecPaint.setStyle(PaintStyle.Stroke);
  wakeSpecPaint.setStrokeCap(StrokeCap.Round);
  wakeSpecPaint.setAntiAlias(true);
  wakeSpecPaint.setColor(Skia.Color("rgba(255, 255, 255, 1)"));

  // Tiny round specular micro-beads left where a clear-glass wake breaks up.
  const beadBodyPaint = Skia.Paint();
  beadBodyPaint.setAntiAlias(true);
  beadBodyPaint.setColor(Skia.Color("rgba(210, 232, 255, 1)"));

  const beadRimPaint = Skia.Paint();
  beadRimPaint.setStyle(PaintStyle.Stroke);
  beadRimPaint.setStrokeWidth(0.55);
  beadRimPaint.setAntiAlias(true);
  beadRimPaint.setColor(Skia.Color("rgba(255, 255, 255, 1)"));

  const beadGlintPaint = Skia.Paint();
  beadGlintPaint.setAntiAlias(true);
  beadGlintPaint.setColor(Skia.Color("rgba(255, 255, 255, 1)"));

  const dropPaint = Skia.Paint();
  dropPaint.setAntiAlias(true);

  const steamPaint = Skia.Paint();
  steamPaint.setAntiAlias(false);

  return {
    baseFogPaint,
    highlightFogPaint,
    fallbackFogPaint,
    condenseMaskPaint,
    fastBrushPaint,
    slowBrushPaint,
    fallbackErasePaint,
    dripErasePaint,
    wakeBasePaint,
    wakeSpecPaint,
    beadBodyPaint,
    beadRimPaint,
    beadGlintPaint,
    dropPaint,
    steamPaint,
  };
}

/**
 * Self-contained overlay scene — mounts ONLY while triggered so zero Skia
 * textures or audio players exist at cold start.
 */
const SteamFogScene = memo(function SteamFogScene({
  session,
  assets,
  audioSources,
  onComplete,
}: {
  session: ActiveSession;
  assets: SteamFogAssets;
  audioSources: SteamFogAudioSources;
  onComplete: (completed: boolean) => void;
}) {
  const { width, height, seed, config } = session;

  // Load real PNG/JPG textures lazily only while the overlay is mounted.
  const baseFogImg = useImage(assets.condensationBase);
  const highlightFogImg = useImage(assets.condensationHighlights ?? null);
  const wipeBrushImg = useImage(assets.wipeBrush);
  const dropImg0 = useImage(assets.waterDrops?.[0] ?? null);
  const dropImg1 = useImage(assets.waterDrops?.[1] ?? null);
  const dropImg2 = useImage(assets.waterDrops?.[2] ?? null);

  const dropImgs = useMemo(
    () =>
      [dropImg0, dropImg1, dropImg2].filter(
        (img): img is SkImage => img !== null,
      ),
    [dropImg0, dropImg1, dropImg2],
  );
  const imagesRef = useRef({
    baseFogImg,
    highlightFogImg,
    wipeBrushImg,
    dropImgs,
  });
  imagesRef.current = { baseFogImg, highlightFogImg, wipeBrushImg, dropImgs };

  const [showPrompt, setShowPrompt] = useState(false);

  const mountedRef = useRef(true);
  const wipingEnabledRef = useRef(false);
  const thawingRef = useRef(false);
  const dirtyRef = useRef(true);
  const hasDripsTrackRef = useRef(false);

  // Persistent Skia objects (created once per trigger).
  const recorder = useMemo(() => Skia.PictureRecorder(), []);
  const paints = useMemo(() => createRendererPaints(), []);
  const steamEffect = useMemo<SkRuntimeEffect | null>(
    () => getSteamBlastEffect(),
    [],
  );
  const dripTrackPath = useMemo<SkPath>(() => Skia.Path.Make(), []);

  // Interaction & physics state.
  const fingersRef = useRef<Map<number, FingerTrack>>(new Map());
  const stampsRef = useRef<BrushStamp[]>([]);
  const stampGridRef = useRef<Uint8Array>(
    new Uint8Array(STAMP_GRID_COLS * STAMP_GRID_ROWS),
  );
  const dripsRef = useRef<WaterDrip[]>([]);
  const wakeSegsRef = useRef<WakeSeg[]>([]);
  const microBeadsRef = useRef<MicroBead[]>([]);
  const gridRef = useRef<Uint8Array>(new Uint8Array(GRID_COLS * GRID_ROWS));
  const clearedCellsRef = useRef(0);

  // Timeline state.
  const startTimeRef = useRef(Date.now());
  const thawStartRef = useRef<number | null>(null);
  const promptShownRef = useRef(false);
  const ambientSpawnedRef = useRef(false);
  const lastInteractionRef = useRef(Date.now());

  // Dynamic squeak audio state (gated to active finger movement & modulated by speed).
  const squeakList = useMemo(
    () => normalizeSqueakList(audioSources.wipeSqueak),
    [audioSources.wipeSqueak],
  );
  const activeSqueakIdxRef = useRef(0);
  const lastMoveAtRef = useRef(0);
  const smoothedSpeedRef = useRef(0);
  const currentSqueakVolRef = useRef(0);
  const lastRateUpdateAtRef = useRef(0);

  const audioPool = useAudioCuePool<SteamAudioCue>();

  // Mark dirty whenever decoded textures arrive.
  useEffect(() => {
    dirtyRef.current = true;
  }, [baseFogImg, highlightFogImg, wipeBrushImg, dropImgs]);

  const stopAllSqueaks = useCallback(() => {
    currentSqueakVolRef.current = 0;
    for (let i = 0; i < squeakList.length; i += 1) {
      const p = audioPool.get(`wipe-${i}`);
      if (!p) continue;
      try {
        p.volume = 0;
        p.pause();
      } catch {}
    }
  }, [audioPool, squeakList.length]);

  const renderFrame = useCallback(
    (condense: number, steam: number, thaw: number): SkPicture => {
      const bounds = Skia.XYWHRect(0, 0, width, height);
      const c = recorder.beginRecording(bounds);
      const {
        baseFogImg: fogImg,
        highlightFogImg: hiImg,
        wipeBrushImg: brushImg,
        dropImgs: dropsLoaded,
      } = imagesRef.current;

      const fadeOut = clamp(1 - thaw, 0, 1);

      // 1) Wet photographic condensation layer + bottom-up reveal + streaky DstOut wipes.
      if (condense > 0.002 && fadeOut > 0.002) {
        c.saveLayer();

        if (fogImg) {
          const src = computeCoverSrcRect(
            fogImg.width(),
            fogImg.height(),
            width,
            height,
          );
          paints.baseFogPaint.setAlphaf(
            clamp(config.visuals.fogOpacity * fadeOut, 0, 1),
          );
          c.drawImageRect(fogImg, src, bounds, paints.baseFogPaint);

          if (hiImg && config.visuals.highlightBoostOpacity > 0) {
            const hiSrc = computeCoverSrcRect(
              hiImg.width(),
              hiImg.height(),
              width,
              height,
            );
            paints.highlightFogPaint.setAlphaf(
              clamp(config.visuals.highlightBoostOpacity * fadeOut, 0, 1),
            );
            c.drawImageRect(hiImg, hiSrc, bounds, paints.highlightFogPaint);
          }
        } else {
          paints.fallbackFogPaint.setAlphaf(
            clamp(config.visuals.fogOpacity * fadeOut, 0, 1),
          );
          c.drawRect(bounds, paints.fallbackFogPaint);
        }

        // Smooth bottom-up condensation roll trailing the steam blast.
        if (condense < 0.998) {
          const frontY = height * (1.22 - condense * 1.56);
          const grad = Skia.Shader.MakeLinearGradient(
            vec(0, frontY - height * 0.22),
            vec(0, frontY + height * 0.14),
            [Skia.Color("rgba(0,0,0,0)"), Skia.Color("rgba(0,0,0,1)")],
            null,
            TileMode.Clamp,
          );
          paints.condenseMaskPaint.setShader(grad);
          c.drawRect(bounds, paints.condenseMaskPaint);
        }

        // Stamp streaky wipe-brush.png dabs (DstOut -> clean live UI underneath).
        const stamps = stampsRef.current;
        if (stamps.length > 0) {
          const brushSrc = brushImg
            ? Skia.XYWHRect(0, 0, brushImg.width(), brushImg.height())
            : null;
          for (let i = 0; i < stamps.length; i += 1) {
            const st = stamps[i];
            if (brushImg && brushSrc) {
              const paint =
                st.strength === 1
                  ? paints.slowBrushPaint
                  : paints.fastBrushPaint;
              c.save();
              c.translate(st.x, st.y);
              c.rotate(st.angleDeg, 0, 0);
              c.drawImageRect(
                brushImg,
                brushSrc,
                Skia.XYWHRect(-st.w * 0.5, -st.h * 0.5, st.w, st.h),
                paint,
              );
              c.restore();
            } else {
              c.drawCircle(st.x, st.y, st.w * 0.34, paints.fallbackErasePaint);
            }
          }
        }

        // Thin delicate tracks carved behind falling droplets through fog.
        if (hasDripsTrackRef.current) {
          c.drawPath(dripTrackPath, paints.dripErasePaint);
        }

        c.restore();
      }

      // 2) Ephemeral, tapered wet wake & wipeable micro-beads on cleared glass (C4).
      if (fadeOut > 0.01) {
        const wakes = wakeSegsRef.current;
        for (let i = 0; i < wakes.length; i += 1) {
          const seg = wakes[i];
          const life = clamp(1 - seg.age / seg.maxAge, 0, 1);
          const alpha = life * life * 0.14 * fadeOut;
          if (alpha < 0.004) continue;

          paints.wakeBasePaint.setStrokeWidth(lerp(0.35, seg.baseWidth, life));
          paints.wakeBasePaint.setAlphaf(alpha);
          c.drawLine(seg.x0, seg.y0, seg.x1, seg.y1, paints.wakeBasePaint);

          if (life > 0.32) {
            const specAlpha =
              Math.pow((life - 0.32) / 0.68, 1.6) * 0.24 * fadeOut;
            paints.wakeSpecPaint.setStrokeWidth(lerp(0.35, 0.75, life));
            paints.wakeSpecPaint.setAlphaf(specAlpha);
            c.drawLine(
              seg.x0 - 0.45,
              seg.y0 - 0.2,
              seg.x1 - 0.45,
              seg.y1 - 0.2,
              paints.wakeSpecPaint,
            );
          }
        }

        const beads = microBeadsRef.current;
        for (let i = 0; i < beads.length; i += 1) {
          const b = beads[i];
          const life = clamp(1 - b.age / b.maxAge, 0, 1);
          // Hold steady most of its life, then gently evaporate near the end.
          const vis = (life < 0.35 ? life / 0.35 : 1) * fadeOut;
          if (vis < 0.02) continue;
          const r = b.radius * lerp(0.65, 1, vis);

          paints.beadBodyPaint.setAlphaf(0.11 * vis);
          c.drawCircle(b.x, b.y, r, paints.beadBodyPaint);

          paints.beadRimPaint.setAlphaf(0.24 * vis);
          c.drawCircle(b.x, b.y, r, paints.beadRimPaint);

          paints.beadGlintPaint.setAlphaf(0.55 * vis);
          c.drawCircle(
            b.x - r * 0.32,
            b.y - r * 0.32,
            Math.max(0.4, r * 0.3),
            paints.beadGlintPaint,
          );
        }
      }

      // 3) Real teardrop water droplet PNG sprites rotated along their path (outside saveLayer).
      const drips = dripsRef.current;
      const dropAlpha = clamp((1 - thaw * 1.35) * 0.92, 0, 1);
      if (drips.length > 0 && dropsLoaded.length > 0 && dropAlpha > 0.02) {
        paints.dropPaint.setAlphaf(dropAlpha);
        for (let i = 0; i < drips.length; i += 1) {
          const d = drips[i];
          const img = dropsLoaded[d.variant % dropsLoaded.length];
          const iw = img.width();
          const ih = img.height();
          const aspect = iw / Math.max(1, ih);
          const drawH = d.sizeDp;
          const drawW = drawH * aspect;
          // Pivot at droplet belly (d.x, d.y) so the pointed tail trails along the path.
          c.save();
          c.translate(d.x, d.y);
          c.rotate(d.angleDeg, 0, 0);
          c.drawImageRect(
            img,
            Skia.XYWHRect(0, 0, iw, ih),
            Skia.XYWHRect(-drawW * 0.5, -drawH * 0.72, drawW, drawH),
            paints.dropPaint,
          );
          c.restore();
        }
      }

      // 4) Pressurized white steam plumes billowing up during intro.
      if (steam > 0.002 && steam < 0.998 && steamEffect) {
        const steamShader = steamEffect.makeShader([
          width,
          height,
          steam,
          seed,
        ]);
        paints.steamPaint.setShader(steamShader);
        c.drawRect(bounds, paints.steamPaint);
      }

      return recorder.finishRecordingAsPicture();
    },
    [
      config.visuals.fogOpacity,
      config.visuals.highlightBoostOpacity,
      dripTrackPath,
      height,
      paints,
      recorder,
      seed,
      steamEffect,
      width,
    ],
  );

  const picture = useSharedValue<SkPicture>(
    useMemo(() => renderFrame(0, 0, 0), []), // eslint-disable-line react-hooks/exhaustive-deps
  );

  const startThaw = useCallback(() => {
    if (thawingRef.current || !mountedRef.current) return;
    thawingRef.current = true;
    thawStartRef.current = Date.now();
    dirtyRef.current = true;
    setShowPrompt(false);
    stopAllSqueaks();

    if (audioSources.clearChime) {
      void audioPool.playOneShot(
        "clearChime",
        audioSources.clearChime,
        config.audio.clearChimeVolume,
      );
    }
  }, [
    audioPool,
    audioSources.clearChime,
    config.audio.clearChimeVolume,
    stopAllSqueaks,
  ]);

  const isSpotCleared = useCallback(
    (x: number, y: number): boolean => {
      const col = clamp(Math.floor((x / width) * GRID_COLS), 0, GRID_COLS - 1);
      const row = clamp(Math.floor((y / height) * GRID_ROWS), 0, GRID_ROWS - 1);
      return gridRef.current[row * GRID_COLS + col] >= GRID_CLEAR_THRESHOLD;
    },
    [height, width],
  );

  /**
   * Updates the 36x72 coverage grid along the capsule (x0,y0)->(x1,y1) so fast
   * swipes leave zero coverage gaps and circular boundaries stay accurate.
   */
  const markCoverageSegment = useCallback(
    (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      radiusDp: number,
      strength: number,
    ) => {
      const cellW = width / GRID_COLS;
      const cellH = height / GRID_ROWS;
      const minX = Math.min(x0, x1) - radiusDp;
      const maxX = Math.max(x0, x1) + radiusDp;
      const minY = Math.min(y0, y1) - radiusDp;
      const maxY = Math.max(y0, y1) + radiusDp;

      const minC = Math.max(0, Math.floor(minX / cellW));
      const maxC = Math.min(GRID_COLS - 1, Math.floor(maxX / cellW));
      const minR = Math.max(0, Math.floor(minY / cellH));
      const maxR = Math.min(GRID_ROWS - 1, Math.floor(maxY / cellH));

      const grid = gridRef.current;
      const rSq = radiusDp * radiusDp;
      const baseDelta = clamp(strength, 0.1, 1) * 255;

      for (let r = minR; r <= maxR; r += 1) {
        const cy = (r + 0.5) * cellH;
        for (let col = minC; col <= maxC; col += 1) {
          const cx = (col + 0.5) * cellW;
          const dSq = pointToSegmentDistSq(cx, cy, x0, y0, x1, y1);
          if (dSq > rSq) continue;

          const norm = Math.sqrt(dSq) / Math.max(1, radiusDp);
          const falloff =
            norm <= 0.72 ? 1 : clamp(1 - (norm - 0.72) / 0.28, 0, 1);
          const delta = Math.round(baseDelta * falloff);
          if (delta <= 0) continue;

          const idx = r * GRID_COLS + col;
          const prev = grid[idx];
          if (prev >= 255) continue;
          const next = Math.min(255, prev + delta);
          grid[idx] = next;
          if (prev < GRID_CLEAR_THRESHOLD && next >= GRID_CLEAR_THRESHOLD) {
            clearedCellsRef.current += 1;
          }
        }
      }

      if (
        !thawingRef.current &&
        clearedCellsRef.current / (GRID_COLS * GRID_ROWS) >=
          config.wipe.clearThreshold
      ) {
        startThaw();
      }
    },
    [config.wipe.clearThreshold, height, startThaw, width],
  );

  /**
   * C2 + wipeable C4: Remove any active droplets, clear-glass wet wake segments,
   * and lingering micro-beads that the finger wipes across.
   */
  const wipeWaterAlongSegment = useCallback(
    (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      brushRadiusDp: number,
      now: number,
    ): number => {
      let removedDrops = 0;
      let changed = false;

      const drips = dripsRef.current;
      for (let i = drips.length - 1; i >= 0; i -= 1) {
        const d = drips[i];
        if (now < d.wipeImmuneUntil) continue;
        const hitR = brushRadiusDp + d.sizeDp * 0.42;
        if (pointToSegmentDistSq(d.x, d.y, x0, y0, x1, y1) <= hitR * hitR) {
          drips.splice(i, 1);
          removedDrops += 1;
          changed = true;
        }
      }

      const wakeHitSq = (brushRadiusDp + 4) * (brushRadiusDp + 4);
      const wakes = wakeSegsRef.current;
      for (let i = wakes.length - 1; i >= 0; i -= 1) {
        const s = wakes[i];
        const mx = (s.x0 + s.x1) * 0.5;
        const my = (s.y0 + s.y1) * 0.5;
        if (pointToSegmentDistSq(mx, my, x0, y0, x1, y1) <= wakeHitSq) {
          wakes.splice(i, 1);
          changed = true;
        }
      }

      const beads = microBeadsRef.current;
      for (let i = beads.length - 1; i >= 0; i -= 1) {
        const b = beads[i];
        const hitR = brushRadiusDp + b.radius + 3;
        if (pointToSegmentDistSq(b.x, b.y, x0, y0, x1, y1) <= hitR * hitR) {
          beads.splice(i, 1);
          changed = true;
        }
      }

      if (changed) {
        dirtyRef.current = true;
      }
      return removedDrops;
    },
    [],
  );

  const getStampCellIndex = useCallback(
    (x: number, y: number): number => {
      const col = clamp(
        Math.floor((x / width) * STAMP_GRID_COLS),
        0,
        STAMP_GRID_COLS - 1,
      );
      const row = clamp(
        Math.floor((y / height) * STAMP_GRID_ROWS),
        0,
        STAMP_GRID_ROWS - 1,
      );
      return row * STAMP_GRID_COLS + col;
    },
    [height, width],
  );

  const pushBrushStamp = useCallback(
    (
      x: number,
      y: number,
      sizeDp: number,
      angleDeg: number,
      strength: 0 | 1,
      finger?: FingerTrack,
    ) => {
      const cellIdx = getStampCellIndex(x, y);
      // Avoid double-stamping the same grid cell within one continuous pass.
      if (finger && finger.lastStampCell === cellIdx) return;

      const stampGrid = stampGridRef.current;
      const cellCount = stampGrid[cellIdx];
      // Cap per-cell stamps (allows 2-pass polishing, blocks infinite over-scrubbing).
      if (cellCount >= MAX_STAMPS_PER_CELL) {
        if (finger) finger.lastStampCell = cellIdx;
        return;
      }

      const list = stampsRef.current;
      if (list.length >= MAX_BRUSH_STAMPS) {
        // Safety valve: replace the oldest streaky pass instead of freezing new wipes.
        const evictIdx = list.findIndex((s) => s.strength === 0);
        if (evictIdx >= 0) {
          list.splice(evictIdx, 1);
        } else {
          list.shift();
        }
      }

      stampGrid[cellIdx] = cellCount + 1;
      if (finger) finger.lastStampCell = cellIdx;

      list.push({
        x,
        y,
        w: sizeDp * 1.25,
        h: sizeDp,
        angleDeg,
        strength,
      });
      dirtyRef.current = true;
    },
    [getStampCellIndex],
  );

  const spawnDrip = useCallback(
    (x: number, y: number, sizeOverride?: number, wipeImmuneMs = 0) => {
      if (dripsRef.current.length >= config.wipe.maxActiveDrips) return;
      const sizeDp = sizeOverride ?? randomBetween(11, 17);
      dripsRef.current.push({
        x: clamp(x, 14, width - 14),
        y: clamp(y, 16, height - 24),
        vy: randomBetween(14, 26),
        maxVy: randomBetween(52, 92),
        sizeDp,
        variant: Math.floor(Math.random() * 3),
        wobblePhase: Math.random() * Math.PI * 2,
        wobbleFreq: randomBetween(0.024, 0.052),
        wobbleSlope: randomBetween(0.42, 0.72),
        angleDeg: 0,
        volume: randomBetween(0.85, 1.55),
        stallTimer: 0,
        wipeImmuneUntil: wipeImmuneMs > 0 ? Date.now() + wipeImmuneMs : 0,
        distSinceBead: 0,
        nextBeadAt: randomBetween(34, 62),
      });
      dirtyRef.current = true;

      if (audioSources.drip && Math.random() < 0.55) {
        void audioPool.playOneShot(
          "drip",
          audioSources.drip,
          config.audio.dripVolume,
        );
      }
    },
    [
      audioPool,
      audioSources.drip,
      config.audio.dripVolume,
      config.wipe.maxActiveDrips,
      height,
      width,
    ],
  );

  // Main 60fps loop: intro timeline + drip physics + wake/bead decay + dynamic squeak.
  useEffect(() => {
    mountedRef.current = true;
    startTimeRef.current = Date.now();
    lastInteractionRef.current = Date.now();

    void ensureAppAudioMode().then(() => {
      if (!mountedRef.current) return;
      squeakList.forEach((src, i) => {
        const p = audioPool.getOrCreate(`wipe-${i}`, src);
        if (!p) return;
        try {
          p.loop = true;
          p.volume = 0;
        } catch {}
      });
      if (audioSources.drip) audioPool.getOrCreate("drip", audioSources.drip);
      if (audioSources.clearChime) {
        audioPool.getOrCreate("clearChime", audioSources.clearChime);
      }
      if (audioSources.steamBlast) {
        void audioPool.playOneShot(
          "steamBlast",
          audioSources.steamBlast,
          config.audio.steamBlastVolume,
        );
      }
    });

    let raf = 0;
    let lastTs = Date.now();
    let alive = true;

    const loop = () => {
      if (!alive || !mountedRef.current) return;
      const now = Date.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const elapsedMs = now - startTimeRef.current;
      const rawSteam = clamp(
        elapsedMs / config.timing.steamBlastDurationMs,
        0,
        1,
      );
      const rawCondense = clamp(
        elapsedMs / config.timing.condenseDurationMs,
        0,
        1,
      );
      const steam = easeOutCubic(rawSteam);
      const condense = easeInOutQuad(rawCondense);

      if (
        !wipingEnabledRef.current &&
        rawCondense >= config.timing.wipeUnlockProgress
      ) {
        wipingEnabledRef.current = true;
      }

      if (!ambientSpawnedRef.current && rawCondense >= 1) {
        ambientSpawnedRef.current = true;
        lastInteractionRef.current = now;
        for (let i = 0; i < config.wipe.ambientDripCount; i += 1) {
          spawnDrip(
            randomBetween(width * 0.14, width * 0.86),
            randomBetween(height * 0.14, height * 0.36),
            randomBetween(12, 16),
            0,
          );
        }
      }

      if (
        ambientSpawnedRef.current &&
        !promptShownRef.current &&
        stampsRef.current.length === 0 &&
        !thawingRef.current &&
        now - lastInteractionRef.current >= config.timing.promptDelayMs
      ) {
        promptShownRef.current = true;
        setShowPrompt(true);
      }

      if (
        ambientSpawnedRef.current &&
        !thawingRef.current &&
        now - lastInteractionRef.current >= config.timing.idleAutoThawMs
      ) {
        startThaw();
      }

      // Dynamic wipe squeak audio: active ONLY while dragging, scaled by speed & duration.
      if (squeakList.length > 0) {
        const player = audioPool.get(`wipe-${activeSqueakIdxRef.current}`);
        const activelyMoving =
          wipingEnabledRef.current &&
          !thawingRef.current &&
          fingersRef.current.size > 0 &&
          now - lastMoveAtRef.current < WIPE_MOTION_TIMEOUT_MS;

        if (player) {
          if (activelyMoving) {
            const speedNorm = clamp(
              (smoothedSpeedRef.current - 120) / 1400,
              0,
              1,
            );
            const targetVol =
              config.audio.wipeSqueakVolume * lerp(0.55, 1.05, speedNorm);
            currentSqueakVolRef.current = lerp(
              currentSqueakVolRef.current,
              targetVol,
              0.4,
            );
            try {
              player.loop = true;
              player.volume = clamp(currentSqueakVolRef.current, 0, 1);
              if (!player.playing) player.play();
              if (
                now - lastRateUpdateAtRef.current >= 80 &&
                typeof player.setPlaybackRate === "function"
              ) {
                lastRateUpdateAtRef.current = now;
                player.setPlaybackRate(lerp(0.92, 1.24, speedNorm));
              }
            } catch {}
          } else {
            currentSqueakVolRef.current = lerp(
              currentSqueakVolRef.current,
              0,
              0.36,
            );
            try {
              if (currentSqueakVolRef.current > 0.015) {
                player.volume = currentSqueakVolRef.current;
              } else if (player.playing) {
                currentSqueakVolRef.current = 0;
                player.volume = 0;
                player.pause();
              }
            } catch {}
          }
        }
      }

      let dynamicChanged = false;

      // Decay ephemeral clear-glass wet wakes so no permanent grey remnants pile up.
      const wakes = wakeSegsRef.current;
      if (wakes.length > 0) {
        for (let i = wakes.length - 1; i >= 0; i -= 1) {
          wakes[i].age += dt;
          if (wakes[i].age >= wakes[i].maxAge) {
            wakes.splice(i, 1);
          }
        }
        dynamicChanged = true;
      }

      // Gently evaporate residual clear-glass micro-beads over a few seconds.
      const beads = microBeadsRef.current;
      if (beads.length > 0) {
        for (let i = beads.length - 1; i >= 0; i -= 1) {
          beads[i].age += dt;
          if (beads[i].age >= beads[i].maxAge) {
            beads.splice(i, 1);
          }
        }
        dynamicChanged = true;
      }

      // Advance gravity water droplets, rotate along path tangent, & draw fog/clear wakes.
      const drips = dripsRef.current;
      if (drips.length > 0 && !thawingRef.current) {
        const angleBlend = 1 - Math.exp(-14 * dt);
        for (let i = drips.length - 1; i >= 0; i -= 1) {
          const d = drips[i];
          if (d.stallTimer > 0) {
            d.stallTimer -= dt;
            continue;
          }
          if (Math.random() < 0.016) {
            d.stallTimer = randomBetween(0.08, 0.24);
            d.vy *= 0.45;
            continue;
          }
          const prevX = d.x;
          const prevY = d.y;
          d.vy = Math.min(d.maxVy, d.vy + 72 * dt);
          const stepY = d.vy * dt;
          d.y += stepY;

          const wave =
            Math.sin(d.y * d.wobbleFreq + d.wobblePhase) * 0.68 +
            Math.sin(d.y * d.wobbleFreq * 2.13 + d.wobblePhase * 1.7) * 0.32;
          d.x = clamp(d.x + wave * d.wobbleSlope * stepY, 10, width - 10);

          const dx = d.x - prevX;
          if (stepY > 0.001) {
            // Asset points straight down at 0 deg; negate atan2(dx, dy) for clockwise screen coords.
            const targetAngleDeg = clamp(
              (-Math.atan2(dx, stepY) * 180) / Math.PI,
              -55,
              55,
            );
            d.angleDeg = lerp(d.angleDeg, targetAngleDeg, angleBlend);
          }

          d.volume -= stepY * 0.0018;
          d.sizeDp = Math.max(7.5, d.sizeDp - stepY * 0.004);

          // Always carve through any remaining mist inside saveLayer.
          dripTrackPath.moveTo(prevX, prevY);
          dripTrackPath.lineTo(d.x, d.y);
          hasDripsTrackRef.current = true;

          // C4: Over cleared glass, emit a short tapered evaporating wake + sparse micro-beads.
          if (isSpotCleared(d.x, d.y)) {
            if (wakes.length >= MAX_WAKE_SEGS) wakes.shift();
            wakes.push({
              x0: prevX,
              y0: prevY,
              x1: d.x,
              y1: d.y,
              age: 0,
              maxAge: WAKE_LIFETIME_SEC,
              baseWidth: clamp(d.sizeDp * 0.14, 1.2, 2.2),
            });

            d.distSinceBead += Math.hypot(dx, stepY);
            if (d.distSinceBead >= d.nextBeadAt) {
              d.distSinceBead = 0;
              d.nextBeadAt = randomBetween(34, 64);
              if (beads.length >= MAX_MICRO_BEADS) beads.shift();
              beads.push({
                x: prevX + randomBetween(-1.2, 1.2),
                y: prevY,
                radius: randomBetween(1.1, 2.0),
                age: 0,
                maxAge: randomBetween(2.6, 4.4),
              });
            }
          }

          dynamicChanged = true;

          if (d.y > height + 16 || d.volume <= 0) {
            drips.splice(i, 1);
          }
        }
      }

      let thaw = 0;
      if (thawStartRef.current !== null) {
        const rawThaw = clamp(
          (now - thawStartRef.current) / config.timing.thawDurationMs,
          0,
          1,
        );
        thaw = easeInOutCubic(rawThaw);
        if (rawThaw >= 1) {
          picture.value = renderFrame(condense, 1, 1);
          alive = false;
          onComplete(true);
          return;
        }
      }

      const introAnimating = rawSteam < 1 || rawCondense < 1;
      if (
        introAnimating ||
        dynamicChanged ||
        thawStartRef.current !== null ||
        dirtyRef.current
      ) {
        picture.value = renderFrame(condense, steam, thaw);
        dirtyRef.current = false;
      }

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => {
      alive = false;
      mountedRef.current = false;
      cancelAnimationFrame(raf);
      stopAllSqueaks();
      audioPool.releaseAll();
    };
  }, [
    audioPool,
    audioSources.clearChime,
    audioSources.drip,
    audioSources.steamBlast,
    config,
    dripTrackPath,
    height,
    isSpotCleared,
    onComplete,
    picture,
    renderFrame,
    spawnDrip,
    squeakList,
    startThaw,
    stopAllSqueaks,
    width,
  ]);

  const handleTouchStart = useCallback(
    (e: GestureResponderEvent) => {
      if (!wipingEnabledRef.current || !mountedRef.current) return;
      const now = Date.now();
      lastInteractionRef.current = now;
      if (promptShownRef.current) setShowPrompt(false);

      // On a fresh finger press, cycle to the next squeak clip & rewind cleanly.
      if (fingersRef.current.size === 0 && squeakList.length > 0) {
        stopAllSqueaks();
        activeSqueakIdxRef.current =
          (activeSqueakIdxRef.current + 1) % squeakList.length;
        const nextPlayer = audioPool.get(`wipe-${activeSqueakIdxRef.current}`);
        if (nextPlayer) {
          try {
            void nextPlayer.seekTo(0).catch(() => undefined);
          } catch {}
        }
      }

      const touches = e.nativeEvent.changedTouches ?? e.nativeEvent.touches;
      for (let i = 0; i < touches.length; i += 1) {
        const t = touches[i];
        const id = Number(t.identifier);
        const x = t.locationX;
        const y = t.locationY;
        const track: FingerTrack = {
          x,
          y,
          t: now,
          distSinceDrip: 0,
          nextDripAt: randomBetween(
            config.wipe.dripSpawnDistanceRange[0],
            config.wipe.dripSpawnDistanceRange[1],
          ),
          lastStampCell: -1,
        };
        fingersRef.current.set(id, track);

        const tapSize = config.wipe.brushSizeRange[1] * 0.92;
        const wipedCount = wipeWaterAlongSegment(
          x,
          y,
          x,
          y,
          tapSize * 0.42,
          now,
        );
        if (wipedCount > 0) {
          track.distSinceDrip += wipedCount * 36;
        }
        pushBrushStamp(x, y, tapSize, randomBetween(-25, 25), 1, track);
        markCoverageSegment(x, y, x, y, tapSize * 0.42, 0.85);
      }
    },
    [
      audioPool,
      config.wipe.brushSizeRange,
      config.wipe.dripSpawnDistanceRange,
      markCoverageSegment,
      pushBrushStamp,
      squeakList.length,
      stopAllSqueaks,
      wipeWaterAlongSegment,
    ],
  );

  const handleTouchMove = useCallback(
    (e: GestureResponderEvent) => {
      if (!wipingEnabledRef.current || !mountedRef.current) return;
      const now = Date.now();
      lastInteractionRef.current = now;

      const touches = e.nativeEvent.touches;
      for (let i = 0; i < touches.length; i += 1) {
        const t = touches[i];
        const id = Number(t.identifier);
        const nx = t.locationX;
        const ny = t.locationY;
        const prev = fingersRef.current.get(id);

        if (!prev) {
          fingersRef.current.set(id, {
            x: nx,
            y: ny,
            t: now,
            distSinceDrip: 0,
            nextDripAt: randomBetween(
              config.wipe.dripSpawnDistanceRange[0],
              config.wipe.dripSpawnDistanceRange[1],
            ),
            lastStampCell: -1,
          });
          continue;
        }

        const dx = nx - prev.x;
        const dy = ny - prev.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 10) continue;

        const dtSec = Math.max(0.008, (now - prev.t) / 1000);
        const speed = dist / dtSec;
        lastMoveAtRef.current = now;
        smoothedSpeedRef.current = lerp(smoothedSpeedRef.current, speed, 0.35);

        const slowness = clamp(1 - (speed - 320) / 1500, 0, 1);
        const stampSize = lerp(
          config.wipe.brushSizeRange[0],
          config.wipe.brushSizeRange[1],
          slowness,
        );
        const strength: 0 | 1 = slowness > 0.42 ? 1 : 0;
        const angleDeg =
          (Math.atan2(dy, dx) * 180) / Math.PI + BRUSH_INTRINSIC_ANGLE_DEG;

        // C2 + wipeable C4: Wipe away drops, clear-glass wet wakes, and micro-beads.
        const wipedDrops = wipeWaterAlongSegment(
          prev.x,
          prev.y,
          nx,
          ny,
          stampSize * 0.42,
          now,
        );

        // Interpolate smoothly along fast swipes so there are no gaps between dabs.
        const stepDp = lerp(22, 14, slowness);
        const steps = Math.max(1, Math.min(6, Math.ceil(dist / stepDp)));
        for (let s = 1; s <= steps; s += 1) {
          const frac = s / steps;
          pushBrushStamp(
            prev.x + dx * frac,
            prev.y + dy * frac,
            stampSize,
            angleDeg + randomBetween(-4, 4),
            strength,
            prev,
          );
        }

        markCoverageSegment(
          prev.x,
          prev.y,
          nx,
          ny,
          stampSize * 0.42,
          strength === 1 ? 0.92 : 0.62,
        );

        prev.distSinceDrip += dist + wipedDrops * 36;
        if (prev.distSinceDrip >= prev.nextDripAt) {
          prev.distSinceDrip = 0;
          prev.nextDripAt = randomBetween(
            config.wipe.dripSpawnDistanceRange[0],
            config.wipe.dripSpawnDistanceRange[1],
          );
          spawnDrip(
            nx + randomBetween(-14, 14),
            ny + randomBetween(18, 30),
            undefined,
            FINGER_DRIP_WIPE_GRACE_MS,
          );
        }

        prev.x = nx;
        prev.y = ny;
        prev.t = now;
      }
    },
    [
      config.wipe.brushSizeRange,
      config.wipe.dripSpawnDistanceRange,
      markCoverageSegment,
      pushBrushStamp,
      spawnDrip,
      wipeWaterAlongSegment,
    ],
  );

  const handleTouchEnd = useCallback((e: GestureResponderEvent) => {
    const changed = e.nativeEvent.changedTouches ?? [];
    for (let i = 0; i < changed.length; i += 1) {
      fingersRef.current.delete(Number(changed[i].identifier));
    }
    if (fingersRef.current.size === 0) {
      smoothedSpeedRef.current = 0;
      lastMoveAtRef.current = 0;
    }
  }, []);

  return (
    <View
      style={[StyleSheet.absoluteFillObject, styles.overlayRoot]}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    >
      <Canvas pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Picture picture={picture} />
      </Canvas>
      <WipePromptHint visible={showPrompt} />
    </View>
  );
});

export function useSteamFogAnimation(
  options: SteamFogHookOptions,
): SteamFogController {
  const [session, setSession] = useState<ActiveSession | null>(null);

  const activeRef = useRef(false);
  const sessionIdRef = useRef(0);
  const finishedCallbackRef = useRef<(() => void) | undefined>(undefined);
  const resolveRef = useRef<((completed: boolean) => void) | null>(null);
  const assetsRef = useRef(options.assets);
  assetsRef.current = options.assets;
  const audioRef = useRef<SteamFogAudioSources>(options.audio ?? {});
  audioRef.current = options.audio ?? {};

  const finish = useCallback((completed: boolean) => {
    if (!activeRef.current) return;
    activeRef.current = false;
    setSession(null);

    const cb = finishedCallbackRef.current;
    const resolve = resolveRef.current;
    finishedCallbackRef.current = undefined;
    resolveRef.current = null;
    cb?.();
    resolve?.(completed);
  }, []);

  const start = useCallback(
    async (
      canvasRef: SteamFogCanvasRef,
      startOptions: SteamFogStartOptions = {},
    ): Promise<boolean> => {
      if (activeRef.current) return false;
      activeRef.current = true;
      finishedCallbackRef.current = startOptions.onFinished;

      const rect = await measureInWindow(canvasRef);
      if (!rect || !activeRef.current) {
        activeRef.current = false;
        return false;
      }

      const config: SteamFogConfig = {
        timing: { ...STEAM_FOG_TUNING.timing, ...startOptions.config?.timing },
        visuals: {
          ...STEAM_FOG_TUNING.visuals,
          ...startOptions.config?.visuals,
        },
        wipe: { ...STEAM_FOG_TUNING.wipe, ...startOptions.config?.wipe },
        audio: { ...STEAM_FOG_TUNING.audio, ...startOptions.config?.audio },
      };

      return new Promise<boolean>((resolve) => {
        resolveRef.current = resolve;
        setSession({
          id: ++sessionIdRef.current,
          width: rect.width,
          height: rect.height,
          seed: Math.random() * 100,
          config,
        });
      });
    },
    [],
  );

  const cancel = useCallback(() => finish(false), [finish]);

  const overlayLayer = session ? (
    <SteamFogScene
      key={session.id}
      session={session}
      assets={assetsRef.current}
      audioSources={audioRef.current}
      onComplete={finish}
    />
  ) : null;

  return {
    start,
    cancel,
    isRunning: () => activeRef.current,
    active: session !== null,
    overlayLayer,
  };
}

const styles = StyleSheet.create({
  overlayRoot: {
    zIndex: 9998,
    elevation: 9998,
  },
  promptWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: "24%",
    alignItems: "center",
  },
  promptPill: {
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 22,
    paddingVertical: 14,
    borderRadius: 999,
    backgroundColor: "rgba(18, 28, 38, 0.56)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.44)",
  },
  swipeTrack: {
    width: 72,
    height: 12,
    borderRadius: 999,
    backgroundColor: "rgba(255, 255, 255, 0.25)",
    alignItems: "center",
    justifyContent: "center",
  },
  swipeDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: "rgba(255, 255, 255, 0.95)",
  },
  promptText: {
    color: "rgba(255, 255, 255, 0.96)",
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 2.2,
  },
});
