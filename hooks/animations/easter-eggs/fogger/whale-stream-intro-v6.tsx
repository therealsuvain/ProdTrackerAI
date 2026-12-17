import React, { useCallback, useEffect, useMemo, useRef } from "react";
import {
  AlphaType,
  Atlas,
  BlurMask,
  Circle,
  ColorType,
  Group,
  Skia,
  useImage,
  type SkImage,
} from "@shopify/react-native-skia";
import {
  cancelAnimation,
  Easing,
  runOnJS,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

// Update these 3 paths if your sprite sheets live in a different assets folder.
const WATER_SHEET_ASSET = require("../../../../assets/easter-eggs/steam-fog/water sheet.png");
const WHALE_SHEET_ASSET = require("../../../../assets/easter-eggs/steam-fog/whale-rise-spritesheet-4x2.png");
const BLOWOUT_SHEET_ASSET = require("../../../../assets/easter-eggs/steam-fog/blowout sheet.png");

// --- Grid definitions matching your 3 sprite sheets ---
const WATER_ROWS = 14; // 7 ripples + 7 splashes stacked vertically (386 x 2044)
const WHALE_COLS = 4; // 1024 x 512 -> 256 x 256 per cell
const WHALE_ROWS = 2;
const SPOUT_ROWS = 7; // 258 x 1806 -> 258 x 258 per cell

// --- Frame sequences ---
const RIPPLE_LOOP = [0, 1, 2, 3, 2, 1];
const SPLASH_SEQ = [7, 8, 9, 10, 11, 12];
const WHALE_SEQ = [0, 1, 2, 3, 4, 5, 6, 7];
const SPOUT_INIT = [0, 1, 2, 3];
const SPOUT_LOOP = [3, 4, 5, 6]; // 04 -> 05 -> 04_flip -> 05_flip

// --- Alignment ratios inside each sprite cell ---
const WHALE_WATERLINE_RATIO = 0.98;
const BLOWHOLE_ANCHOR_X = 0.46;
const BLOWHOLE_ANCHOR_Y = 0.3;
const SPOUT_BASE_X = 0.5;
const SPOUT_BASE_Y = 0.84;

// --- Base timeline (ms) — scaled by speedMultiplier ---
const BASE_T_BREACH_START = 1000;
const BASE_T_HOLD_START = 1960; // 8 frames x 120ms
const BASE_T_SPOUT_START = 2450; // ~490ms hold on raised pose
const BASE_T_MIST_START = 3100; // Spout expands into white mist
const BASE_T_FOG_FADE_START = 3350; // Photographic fog <Picture> fades 0 -> 1
const BASE_T_FOG_FULL = 4000; // Fog hits full opacity; whale/water fully hidden
const BASE_T_TOTAL = 4350; // Temp mist fades out cleanly -> unmount

type WaterFrameMetric = {
  y: number;
  h: number;
  bottomInRect: number;
};

/**
 * Fallback frame metrics for water-sheet.png (386x2044) if readPixels() is
 * unavailable on a device GPU. The 7 ripples are shorter (~127px each) than
 * the 7 splashes (~165px each), which is why uniform 146px slicing drifted up
 * by ~19px per frame.
 */
function buildFallbackWaterFrames(imgH: number): WaterFrameMetric[] {
  const scale = imgH / 2044;
  const rippleH = 127 * scale;
  const splashH = 165 * scale;
  const frames: WaterFrameMetric[] = [];

  for (let i = 0; i < 7; i += 1) {
    frames.push({
      y: i * rippleH,
      h: rippleH,
      bottomInRect: rippleH * 0.82,
    });
  }

  const splashOrigin = 7 * rippleH;
  for (let i = 0; i < 7; i += 1) {
    frames.push({
      y: splashOrigin + i * splashH,
      h: splashH,
      bottomInRect: splashH * 0.82,
    });
  }
  return frames;
}

/**
 * Scans waterImg once on mount to find the exact non-transparent [top, bottom]
 * band of all 14 sprites, so every ripple and splash pins its exact bottom
 * waterline to the same screen Y with zero vertical jump.
 */
function detectWaterFrames(waterImg: SkImage): WaterFrameMetric[] {
  const imgW = waterImg.width();
  const imgH = waterImg.height();

  try {
    const pixels = waterImg.readPixels(0, 0, {
      width: imgW,
      height: imgH,
      colorType: ColorType.RGBA_8888,
      alphaType: AlphaType.Unpremul,
    });
    if (!pixels || pixels.length < imgW * imgH * 4) {
      return buildFallbackWaterFrames(imgH);
    }

    const colStep = Math.max(1, Math.floor(imgW / 64));
    const rowHasInk = new Uint8Array(imgH);
    for (let y = 0; y < imgH; y += 1) {
      const rowOffset = y * imgW * 4;
      for (let x = 0; x < imgW; x += colStep) {
        if (pixels[rowOffset + x * 4 + 3] > 20) {
          rowHasInk[y] = 1;
          break;
        }
      }
    }

    // Merge gaps < 18px so airborne splash droplets stay grouped with their splash.
    const mergeGapPx = Math.max(8, Math.round((imgH / 2044) * 18));
    const bands: Array<{ top: number; bottom: number }> = [];
    let inBand = false;
    let bandTop = 0;
    let lastInkY = 0;

    for (let y = 0; y < imgH; y += 1) {
      if (rowHasInk[y]) {
        if (!inBand) {
          inBand = true;
          bandTop = y;
        }
        lastInkY = y;
      } else if (inBand && y - lastInkY > mergeGapPx) {
        bands.push({ top: bandTop, bottom: lastInkY });
        inBand = false;
      }
    }
    if (inBand) {
      bands.push({ top: bandTop, bottom: lastInkY });
    }

    if (bands.length === WATER_ROWS) {
      const pad = 2;
      return bands.map((b) => {
        const y = Math.max(0, b.top - pad);
        const yEnd = Math.min(imgH, b.bottom + pad + 1);
        return {
          y,
          h: Math.max(1, yEnd - y),
          bottomInRect: b.bottom - y,
        };
      });
    }
  } catch {
    // Fall back to measured split heights.
  }

  return buildFallbackWaterFrames(imgH);
}

export interface WhaleSteamIntroProps {
  width: number;
  height: number;
  /** Fires right when the spout begins so steamBlast audio aligns with the blowhole. */
  onSpoutStart?: () => void;
  /** Fires when the photographic fog <Picture> should begin fading 0 -> 1 over durationMs. */
  onFogFadeStart: (durationMs: number) => void;
  /** Fires once the intro finishes and can be unmounted for interactive wiping. */
  onFogReady: () => void;
  /** Keep false while dialing alignment/timing; toggle true later to test subtle hold bobbing. */
  enableBobbing?: boolean;
  /** Distance above bottom of the canvas in dp (default 0). */
  bottomOffset?: number;
  /** 1.0 = default ~4.35s, 0.8 = 20% slower, 1.25 = 25% faster. */
  speedMultiplier?: number;
}

interface WhaleSteamIntroLoadedProps extends WhaleSteamIntroProps {
  waterImg: SkImage;
  whaleImg: SkImage;
  blowoutImg: SkImage;
}

const WhaleSteamIntroLoaded: React.FC<WhaleSteamIntroLoadedProps> = ({
  width: screenW,
  height: screenH,
  onSpoutStart,
  onFogFadeStart,
  onFogReady,
  enableBobbing = false,
  bottomOffset = 0,
  speedMultiplier = 1,
  waterImg,
  whaleImg,
  blowoutImg,
}) => {
  const onSpoutStartRef = useRef(onSpoutStart);
  onSpoutStartRef.current = onSpoutStart;
  const onFogFadeStartRef = useRef(onFogFadeStart);
  onFogFadeStartRef.current = onFogFadeStart;
  const onFogReadyRef = useRef(onFogReady);
  onFogReadyRef.current = onFogReady;

  const notifyFogReady = useCallback(() => {
    onFogReadyRef.current();
  }, []);

  const elapsed = useSharedValue(0);

  const speed = Math.max(0.25, speedMultiplier);
  const T_BREACH_START = BASE_T_BREACH_START / speed;
  const T_HOLD_START = BASE_T_HOLD_START / speed;
  const T_SPOUT_START = BASE_T_SPOUT_START / speed;
  const T_MIST_START = BASE_T_MIST_START / speed;
  const T_FOG_FADE_START = BASE_T_FOG_FADE_START / speed;
  const T_FOG_FULL = BASE_T_FOG_FULL / speed;
  const T_TOTAL = BASE_T_TOTAL / speed;

  // Detect exact per-frame vertical bounds for water-sheet.png once on mount.
  const waterFrames = useMemo(() => detectWaterFrames(waterImg), [waterImg]);

  const waterW = waterImg.width();
  const whaleW = whaleImg.width() / WHALE_COLS;
  const whaleH = whaleImg.height() / WHALE_ROWS;
  const spoutW = blowoutImg.width();
  const spoutH = blowoutImg.height() / SPOUT_ROWS;

  useEffect(() => {
    elapsed.value = 0;

    const spoutTimer = setTimeout(() => {
      onSpoutStartRef.current?.();
    }, T_SPOUT_START);

    const fogFadeTimer = setTimeout(() => {
      onFogFadeStartRef.current(T_FOG_FULL - T_FOG_FADE_START);
    }, T_FOG_FADE_START);

    elapsed.value = withTiming(
      T_TOTAL,
      { duration: T_TOTAL, easing: Easing.linear },
      (finished) => {
        "worklet";
        if (finished) {
          runOnJS(notifyFogReady)();
        }
      },
    );

    return () => {
      clearTimeout(spoutTimer);
      clearTimeout(fogFadeTimer);
      cancelAnimation(elapsed);
    };
  }, [
    elapsed,
    notifyFogReady,
    T_FOG_FADE_START,
    T_FOG_FULL,
    T_SPOUT_START,
    T_TOTAL,
  ]);

  // Bottom-anchored screen layout
  const whaleScale = (screenW * 0.82) / whaleW;
  const whaleDrawW = whaleW * whaleScale;
  const whaleDrawH = whaleH * whaleScale;
  const whaleBaseX = (screenW - whaleDrawW) / 2;
  const whaleBaseY = screenH - whaleDrawH - bottomOffset;

  // Shared waterline pinned to the whale's painted waterline near the bottom edge
  const waterlineY = whaleBaseY + whaleDrawH * WHALE_WATERLINE_RATIO;

  const waterScale = (screenW * 0.96) / waterW;
  const waterDrawW = waterW * waterScale;
  const waterX = (screenW - waterDrawW) / 2;

  const nozzleX = whaleBaseX + whaleDrawW * BLOWHOLE_ANCHOR_X;
  const nozzleY = whaleBaseY + whaleDrawH * BLOWHOLE_ANCHOR_Y;

  const rippleFrameMs = 140 / speed;
  const splashFrameMs = 115 / speed;
  const spoutFrameMs = 105 / speed;
  const spritesFadeStart = T_FOG_FADE_START + 150 / speed;

  const spritesExitMult = useDerivedValue(() => {
    if (elapsed.value <= spritesFadeStart) return 1;
    if (elapsed.value >= T_FOG_FULL) return 0;
    return (
      1 - (elapsed.value - spritesFadeStart) / (T_FOG_FULL - spritesFadeStart)
    );
  });

  // 1. Whale (behind foreground water — stationary; bobbing off by default)
  const whaleSprites = useDerivedValue(() => {
    let frame = WHALE_SEQ[0];
    if (elapsed.value >= T_BREACH_START) {
      const p = Math.min(
        1,
        (elapsed.value - T_BREACH_START) / (T_HOLD_START - T_BREACH_START),
      );
      const idx = Math.min(
        WHALE_SEQ.length - 1,
        Math.floor(p * WHALE_SEQ.length),
      );
      frame = WHALE_SEQ[idx];
    }
    const col = frame % WHALE_COLS;
    const row = Math.floor(frame / WHALE_COLS);
    return [Skia.XYWHRect(col * whaleW, row * whaleH, whaleW, whaleH)];
  });

  const whaleTransforms = useDerivedValue(() => {
    let bobY = 0;
    if (enableBobbing && elapsed.value >= T_HOLD_START) {
      bobY = Math.sin((elapsed.value - T_HOLD_START) * 0.006) * 2.5;
    }
    return [Skia.RSXform(whaleScale, 0, whaleBaseX, whaleBaseY + bobY)];
  });

  const whaleOpacity = useDerivedValue(() => {
    if (elapsed.value < T_BREACH_START - 60) return 0;
    const enter =
      elapsed.value < T_BREACH_START + 100
        ? (elapsed.value - (T_BREACH_START - 60)) / 160
        : 1;
    return enter * spritesExitMult.value;
  });

  /*  // 2. Water Ripples (IN FRONT of whale; every frame bottom-pinned to waterlineY)
  const rippleSprites = useDerivedValue(() => {
    const idx = Math.floor(elapsed.value / rippleFrameMs) % RIPPLE_LOOP.length;
    const f = waterFrames[RIPPLE_LOOP[idx]];
    return [Skia.XYWHRect(0, f.y, waterW, f.h)];
  });

  const rippleTransforms = useDerivedValue(() => {
    const idx = Math.floor(elapsed.value / rippleFrameMs) % RIPPLE_LOOP.length;
    const f = waterFrames[RIPPLE_LOOP[idx]];
    const drawY = waterlineY - f.bottomInRect * waterScale;
    return [Skia.RSXform(waterScale, 0, waterX, drawY)];
  }); */
  // 2. Water Ripples — left, right, and center (out of phase, 1 Atlas draw call)
  const sideScale = waterScale * 0.94;
  const sideDrawW = waterW * sideScale;
  const sideSpread = waterDrawW * 0.46; // Lower = tighter overlap, higher = pushed further out
  const sideOffsetY = 3; // Subtle vertical stagger (dp) to break symmetry
  const leftWaveX = screenW * 0.5 - sideSpread - sideDrawW * 0.5;
  const rightWaveX = screenW * 0.5 + sideSpread - sideDrawW * 0.5;

  const rippleSprites = useDerivedValue(() => {
    const step = Math.floor(elapsed.value / rippleFrameMs);
    const len = RIPPLE_LOOP.length;
    const fLeft = waterFrames[RIPPLE_LOOP[(step + 2) % len]];
    const fRight = waterFrames[RIPPLE_LOOP[(step + 4) % len]];
    const fCenter = waterFrames[RIPPLE_LOOP[step % len]];
    return [
      Skia.XYWHRect(0, fLeft.y, waterW, fLeft.h),
      Skia.XYWHRect(0, fRight.y, waterW, fRight.h),
      Skia.XYWHRect(0, fCenter.y, waterW, fCenter.h),
    ];
  });

  const rippleTransforms = useDerivedValue(() => {
    const step = Math.floor(elapsed.value / rippleFrameMs);
    const len = RIPPLE_LOOP.length;
    const fLeft = waterFrames[RIPPLE_LOOP[(step + 2) % len]];
    const fRight = waterFrames[RIPPLE_LOOP[(step + 4) % len]];
    const fCenter = waterFrames[RIPPLE_LOOP[step % len]];
    return [
      Skia.RSXform(
        sideScale,
        0,
        leftWaveX,
        waterlineY + sideOffsetY - fLeft.bottomInRect * sideScale,
      ),
      Skia.RSXform(
        sideScale,
        0,
        rightWaveX,
        waterlineY + sideOffsetY - fRight.bottomInRect * sideScale,
      ),
      Skia.RSXform(
        waterScale,
        0,
        waterX,
        waterlineY - fCenter.bottomInRect * waterScale,
      ),
    ];
  });

  const rippleOpacity = useDerivedValue(() => {
    const enter = elapsed.value < 260 ? elapsed.value / 260 : 1;
    return enter * spritesExitMult.value;
  });

  // 3. Breach Splash (IN FRONT of whale & ripples; bottom-pinned to same waterlineY)
  const splashStart = T_BREACH_START + 120 / speed;
  const splashEnd = splashStart + SPLASH_SEQ.length * splashFrameMs;

  const splashSprites = useDerivedValue(() => {
    const localT = Math.max(0, elapsed.value - splashStart);
    const idx = Math.min(
      SPLASH_SEQ.length - 1,
      Math.floor(localT / splashFrameMs),
    );
    const f = waterFrames[SPLASH_SEQ[idx]];
    return [Skia.XYWHRect(0, f.y, waterW, f.h)];
  });

  const splashTransforms = useDerivedValue(() => {
    const localT = Math.max(0, elapsed.value - splashStart);
    const idx = Math.min(
      SPLASH_SEQ.length - 1,
      Math.floor(localT / splashFrameMs),
    );
    const f = waterFrames[SPLASH_SEQ[idx]];
    const drawY = waterlineY - f.bottomInRect * waterScale;
    return [Skia.RSXform(waterScale, 0, waterX, drawY)];
  });

  const splashOpacity = useDerivedValue(() => {
    if (elapsed.value < splashStart || elapsed.value > splashEnd) return 0;
    const fade =
      elapsed.value > splashEnd - 150
        ? Math.max(0, (splashEnd - elapsed.value) / 150)
        : 1;
    return fade * spritesExitMult.value;
  });

  // 4. Blowout Spout (01-04 initial -> loop 04, 05, 04_flip, 05_flip)
  const spoutSprites = useDerivedValue(() => {
    const localT = Math.max(0, elapsed.value - T_SPOUT_START);
    const step = Math.floor(localT / spoutFrameMs);
    const frame =
      step < SPOUT_INIT.length
        ? SPOUT_INIT[step]
        : SPOUT_LOOP[(step - SPOUT_INIT.length) % SPOUT_LOOP.length];
    return [Skia.XYWHRect(0, frame * spoutH, spoutW, spoutH)];
  });

  const spoutTransforms = useDerivedValue(() => {
    const expandP = Math.max(
      0,
      Math.min(1, (elapsed.value - T_MIST_START) / (T_FOG_FULL - T_MIST_START)),
    );
    const s = whaleScale * (1.1 + expandP * expandP * 2.6);
    const drawS = spoutH * s;
    const x = nozzleX - drawS * SPOUT_BASE_X;
    const y = nozzleY - drawS * SPOUT_BASE_Y;
    return [Skia.RSXform(s, 0, x, y)];
  });

  const spoutOpacity = useDerivedValue(() => {
    if (elapsed.value < T_SPOUT_START) return 0;
    const enter =
      elapsed.value < T_SPOUT_START + 90
        ? (elapsed.value - T_SPOUT_START) / 90
        : 1;
    return enter * spritesExitMult.value;
  });

  // 5. Soft white mist expanding from blowhole, then fading out once fog <Picture> is at 1.0
  const mistRadius = useDerivedValue(() => {
    if (elapsed.value < T_MIST_START) return 0;
    const p = Math.min(
      1,
      (elapsed.value - T_MIST_START) / (T_FOG_FULL - T_MIST_START),
    );
    return p * p * Math.hypot(screenW, screenH);
  });

  const mistOpacity = useDerivedValue(() => {
    if (elapsed.value < T_MIST_START) return 0;
    const rampEnd = T_MIST_START + 250 / speed;
    if (elapsed.value < rampEnd) {
      return ((elapsed.value - T_MIST_START) / (rampEnd - T_MIST_START)) * 0.92;
    }
    if (elapsed.value <= T_FOG_FULL) return 0.92;
    return Math.max(
      0,
      0.92 * (1 - (elapsed.value - T_FOG_FULL) / (T_TOTAL - T_FOG_FULL)),
    );
  });

  return (
    <>
      <Group opacity={whaleOpacity}>
        <Atlas
          image={whaleImg}
          sprites={whaleSprites}
          transforms={whaleTransforms}
        />
      </Group>

      <Group opacity={rippleOpacity}>
        <Atlas
          image={waterImg}
          sprites={rippleSprites}
          transforms={rippleTransforms}
        />
      </Group>

      <Group opacity={splashOpacity}>
        <Atlas
          image={waterImg}
          sprites={splashSprites}
          transforms={splashTransforms}
        />
      </Group>

      <Group opacity={spoutOpacity}>
        <Atlas
          image={blowoutImg}
          sprites={spoutSprites}
          transforms={spoutTransforms}
        />
      </Group>

      <Group opacity={mistOpacity}>
        <Circle
          cx={nozzleX}
          cy={nozzleY - 160}
          r={mistRadius}
          color="rgb(244, 248, 252)"
        >
          <BlurMask blur={44} style="normal" />
        </Circle>
      </Group>
    </>
  );
};

export const WhaleSteamIntro: React.FC<WhaleSteamIntroProps> = (props) => {
  const waterImg = useImage(WATER_SHEET_ASSET);
  const whaleImg = useImage(WHALE_SHEET_ASSET);
  const blowoutImg = useImage(BLOWOUT_SHEET_ASSET);

  if (!waterImg || !whaleImg || !blowoutImg) return null;

  return (
    <WhaleSteamIntroLoaded
      {...props}
      waterImg={waterImg}
      whaleImg={whaleImg}
      blowoutImg={blowoutImg}
    />
  );
};
