// // // import React, { useEffect } from "react";
// // // import { useWindowDimensions } from "react-native";
// // // import {
// // //   Atlas,
// // //   BlurMask,
// // //   Circle,
// // //   Group,
// // //   Rect,
// // //   Skia,
// // //   useImage,
// // // } from "@shopify/react-native-skia";
// // // import {
// // //   Easing,
// // //   runOnJS,
// // //   useDerivedValue,
// // //   useSharedValue,
// // //   withTiming,
// // // } from "react-native-reanimated";

// // // // --- Exact sprite cell sizes ---
// // // const WATER_W = 386;
// // // const WATER_H = 146;
// // // const WHALE_SIZE = 256;
// // // const WHALE_COLS = 4;
// // // const SPOUT_SIZE = 258;

// // // // Pre-allocate SkRects once so worklets do zero object allocations per frame
// // // const WATER_RECTS = Array.from({ length: 14 }, (_, i) =>
// // //   Skia.XYWHRect(0, i * WATER_H, WATER_W, WATER_H),
// // // );

// // // const WHALE_RECTS = Array.from({ length: 8 }, (_, i) =>
// // //   Skia.XYWHRect(
// // //     (i % WHALE_COLS) * WHALE_SIZE,
// // //     Math.floor(i / WHALE_COLS) * WHALE_SIZE,
// // //     WHALE_SIZE,
// // //     WHALE_SIZE,
// // //   ),
// // // );

// // // const SPOUT_RECTS = Array.from({ length: 7 }, (_, i) =>
// // //   Skia.XYWHRect(0, i * SPOUT_SIZE, SPOUT_SIZE, SPOUT_SIZE),
// // // );

// // // // --- Playback sequences ---
// // // const RIPPLE_LOOP = [0, 1, 2, 3, 2, 1];
// // // const SPLASH_SEQ = [7, 8, 9, 10, 11, 12];
// // // const WHALE_SEQ = [0, 1, 2, 3, 4, 5, 6, 7];
// // // const SPOUT_INIT = [0, 1, 2, 3];
// // // const SPOUT_LOOP = [3, 4, 5, 6]; // 04 -> 05 -> 04_flip -> 05_flip

// // // // --- Blowhole & spout nozzle alignment (normalized inside 256x256 cell) ---
// // // const BLOWHOLE_ANCHOR_X = 0.44;
// // // const BLOWHOLE_ANCHOR_Y = 0.23;
// // // const SPOUT_BASE_X = 0.5;
// // // const SPOUT_BASE_Y = 0.94;

// // // // --- Timeline (ms) ---
// // // const T_BREACH_START = 650;
// // // const T_HOLD_START = 1200;
// // // const T_SPOUT_START = 1500;
// // // const T_WHITEOUT_START = 1950;
// // // const T_TOTAL = 2650;

// // // interface WhaleSteamIntroProps {
// // //   /** Called once screen is fully fogged so you can unmount this intro & show wipe layer */
// // //   onFogReady: () => void;
// // //   /** Progress (0 -> 1) used to fade in your existing full-screen fog/droplet layer underneath */
// // //   fogRevealProgress?: { value: number };
// // // }

// // // export const WhaleSteamIntro: React.FC<WhaleSteamIntroProps> = ({
// // //   onFogReady,
// // //   fogRevealProgress,
// // // }) => {
// // //   const { width: screenW, height: screenH } = useWindowDimensions();

// // //   const waterImg = useImage(
// // //     require("../../../../assets/easter-eggs/steam-fog/water sheet.png"),
// // //   );
// // //   const whaleImg = useImage(
// // //     require("../../../../assets/easter-eggs/steam-fog/whale-rise-spritesheet-4x2.png"),
// // //   );
// // //   const blowoutImg = useImage(
// // //     require("../../../../assets/easter-eggs/steam-fog/blowout sheet.png"),
// // //   );

// // //   const elapsed = useSharedValue(0);
// // //   const allLoaded = Boolean(waterImg && whaleImg && blowoutImg);

// // //   useEffect(() => {
// // //     if (!allLoaded) return;
// // //     elapsed.value = 0;
// // //     elapsed.value = withTiming(
// // //       T_TOTAL,
// // //       { duration: T_TOTAL, easing: Easing.linear },
// // //       (finished) => {
// // //         if (finished) {
// // //           runOnJS(onFogReady)();
// // //         }
// // //       },
// // //     );
// // //   }, [allLoaded, elapsed, onFogReady]);

// // //   // Layout anchors on phone screen
// // //   const whaleScale = (screenW * 0.72) / WHALE_SIZE;
// // //   const whaleDrawSize = WHALE_SIZE * whaleScale;
// // //   const whaleBaseX = (screenW - whaleDrawSize) / 2;
// // //   const whaleBaseY = screenH * 0.58 - whaleDrawSize * 0.5;

// // //   const waterScale = (screenW * 0.88) / WATER_W;
// // //   const waterX = (screenW - WATER_W * waterScale) / 2;
// // //   const waterY = whaleBaseY + whaleDrawSize * 0.68;

// // //   // Blowhole world coordinates on screen (at final raised pose)
// // //   const nozzleX = whaleBaseX + whaleDrawSize * BLOWHOLE_ANCHOR_X;
// // //   const nozzleY = whaleBaseY + whaleDrawSize * BLOWHOLE_ANCHOR_Y;

// // //   // 1. Water Ripples (ping-pong loop from t = 0)
// // //   const rippleSprites = useDerivedValue(() => {
// // //     const idx = Math.floor(elapsed.value / 110) % RIPPLE_LOOP.length;
// // //     return [WATER_RECTS[RIPPLE_LOOP[idx]]];
// // //   });

// // //   const rippleTransforms = useDerivedValue(() => {
// // //     const driftX = Math.sin(elapsed.value * 0.004) * 4;
// // //     return [Skia.RSXform(waterScale, 0, waterX + driftX, waterY)];
// // //   });

// // //   const rippleOpacity = useDerivedValue(() => {
// // //     if (elapsed.value < 220) return elapsed.value / 220;
// // //     if (elapsed.value > T_WHITEOUT_START + 250) {
// // //       return Math.max(0, 1 - (elapsed.value - (T_WHITEOUT_START + 250)) / 300);
// // //     }
// // //     return 0.95;
// // //   });

// // //   // 2. Breach Splash (plays once as whale breaks surface)
// // //   const splashSprites = useDerivedValue(() => {
// // //     const localT = Math.max(0, elapsed.value - (T_BREACH_START + 80));
// // //     const idx = Math.min(SPLASH_SEQ.length - 1, Math.floor(localT / 85));
// // //     return [WATER_RECTS[SPLASH_SEQ[idx]]];
// // //   });

// // //   const splashTransforms = useDerivedValue(() => {
// // //     return [
// // //       Skia.RSXform(waterScale * 1.05, 0, waterX - 8, waterY - 14 * waterScale),
// // //     ];
// // //   });

// // //   const splashOpacity = useDerivedValue(() => {
// // //     const start = T_BREACH_START + 80;
// // //     const end = start + SPLASH_SEQ.length * 85;
// // //     if (elapsed.value < start || elapsed.value > end) return 0;
// // //     if (elapsed.value > end - 120) return (end - elapsed.value) / 120;
// // //     return 1;
// // //   });

// // //   // 3. Whale Breach + Alive Hold
// // //   const whaleSprites = useDerivedValue(() => {
// // //     if (elapsed.value < T_BREACH_START) return [WHALE_RECTS[0]];
// // //     const breachT = Math.min(
// // //       1,
// // //       (elapsed.value - T_BREACH_START) / (T_HOLD_START - T_BREACH_START),
// // //     );
// // //     const idx = Math.min(
// // //       WHALE_SEQ.length - 1,
// // //       Math.floor(breachT * WHALE_SEQ.length),
// // //     );
// // //     return [WHALE_RECTS[WHALE_SEQ[idx]]];
// // //   });

// // //   const whaleTransforms = useDerivedValue(() => {
// // //     const t = elapsed.value;
// // //     let offsetY = 26;
// // //     if (t >= T_BREACH_START && t < T_HOLD_START) {
// // //       const p = (t - T_BREACH_START) / (T_HOLD_START - T_BREACH_START);
// // //       offsetY = 26 * (1 - p) * (1 - p);
// // //     } else if (t >= T_HOLD_START) {
// // //       offsetY = Math.sin((t - T_HOLD_START) * 0.008) * 3;
// // //     }
// // //     return [Skia.RSXform(whaleScale, 0, whaleBaseX, whaleBaseY + offsetY)];
// // //   });

// // //   const whaleOpacity = useDerivedValue(() => {
// // //     if (elapsed.value < T_BREACH_START - 80) return 0;
// // //     if (elapsed.value < T_BREACH_START + 80) {
// // //       return (elapsed.value - (T_BREACH_START - 80)) / 160;
// // //     }
// // //     if (elapsed.value > T_WHITEOUT_START + 250) {
// // //       return Math.max(0, 1 - (elapsed.value - (T_WHITEOUT_START + 250)) / 300);
// // //     }
// // //     return 1;
// // //   });

// // //   // 4. Blowout Spout (01-04 initial -> loop 04, 05, 04_flip, 05_flip)
// // //   const spoutSprites = useDerivedValue(() => {
// // //     const localT = Math.max(0, elapsed.value - T_SPOUT_START);
// // //     const step = Math.floor(localT / 75);
// // //     if (step < SPOUT_INIT.length) {
// // //       return [SPOUT_RECTS[SPOUT_INIT[step]]];
// // //     }
// // //     const loopIdx = (step - SPOUT_INIT.length) % SPOUT_LOOP.length;
// // //     return [SPOUT_RECTS[SPOUT_LOOP[loopIdx]]];
// // //   });

// // //   const spoutTransforms = useDerivedValue(() => {
// // //     const localT = Math.max(0, elapsed.value - T_SPOUT_START);
// // //     const expandP = Math.max(
// // //       0,
// // //       (elapsed.value - (T_WHITEOUT_START - 120)) / 650,
// // //     );
// // //     const s = whaleScale * (1.05 + expandP * expandP * 2.4);
// // //     const drawS = SPOUT_SIZE * s;
// // //     const x = nozzleX - drawS * SPOUT_BASE_X;
// // //     const y = nozzleY - drawS * SPOUT_BASE_Y - Math.min(24, localT * 0.03);
// // //     return [Skia.RSXform(s, 0, x, y)];
// // //   });

// // //   const spoutOpacity = useDerivedValue(() => {
// // //     if (elapsed.value < T_SPOUT_START) return 0;
// // //     if (elapsed.value < T_SPOUT_START + 60)
// // //       return (elapsed.value - T_SPOUT_START) / 60;
// // //     return 1;
// // //   });

// // //   // 5. Radial Mist Expansion -> Full-Screen White/Foggy Handoff
// // //   const mistRadius = useDerivedValue(() => {
// // //     if (elapsed.value < T_WHITEOUT_START) return 0;
// // //     const p = Math.min(
// // //       1,
// // //       (elapsed.value - T_WHITEOUT_START) / (T_TOTAL - T_WHITEOUT_START),
// // //     );
// // //     const maxR = Math.hypot(screenW, screenH);
// // //     return p * p * maxR;
// // //   });

// // //   const fullFogOpacity = useDerivedValue(() => {
// // //     if (elapsed.value < T_WHITEOUT_START + 180) return 0;
// // //     const p = Math.min(
// // //       1,
// // //       (elapsed.value - (T_WHITEOUT_START + 180)) /
// // //         (T_TOTAL - (T_WHITEOUT_START + 180)),
// // //     );
// // //     if (fogRevealProgress) {
// // //       fogRevealProgress.value = p;
// // //     }
// // //     return p;
// // //   });

// // //   if (!allLoaded) return null;

// // //   return (
// // //     <>
// // //       <Group opacity={rippleOpacity}>
// // //         <Atlas
// // //           image={waterImg}
// // //           sprites={rippleSprites}
// // //           transforms={rippleTransforms}
// // //         />
// // //       </Group>

// // //       <Group opacity={whaleOpacity}>
// // //         <Atlas
// // //           image={whaleImg}
// // //           sprites={whaleSprites}
// // //           transforms={whaleTransforms}
// // //         />
// // //       </Group>

// // //       <Group opacity={splashOpacity}>
// // //         <Atlas
// // //           image={waterImg}
// // //           sprites={splashSprites}
// // //           transforms={splashTransforms}
// // //         />
// // //       </Group>

// // //       <Group opacity={spoutOpacity}>
// // //         <Atlas
// // //           image={blowoutImg}
// // //           sprites={spoutSprites}
// // //           transforms={spoutTransforms}
// // //         />
// // //       </Group>

// // //       {/* Expanding steam cloud originating from blowhole */}
// // //       <Circle
// // //         cx={nozzleX}
// // //         cy={nozzleY - 40}
// // //         r={mistRadius}
// // //         color="rgba(245, 249, 252, 0.92)"
// // //       >
// // //         <BlurMask blur={42} style="normal" />
// // //       </Circle>

// // //       {/* Solidifies into your existing full-screen fog layer */}
// // //       <Rect
// // //         x={0}
// // //         y={0}
// // //         width={screenW}
// // //         height={screenH}
// // //         color="rgba(242, 247, 250, 0.96)"
// // //         opacity={fullFogOpacity}
// // //       />
// // //     </>
// // //   );
// // // };

// // import React, { useEffect, useMemo, useRef } from "react";
// // import { useWindowDimensions } from "react-native";
// // import {
// //   Atlas,
// //   BlurMask,
// //   Circle,
// //   Group,
// //   Skia,
// //   useImage,
// // } from "@shopify/react-native-skia";
// // import {
// //   cancelAnimation,
// //   Easing,
// //   runOnJS,
// //   SharedValue,
// //   useDerivedValue,
// //   useSharedValue,
// //   withDelay,
// //   withTiming,
// // } from "react-native-reanimated";

// // // --- Grid definitions matching your 3 sprite sheets ---
// // const WATER_ROWS = 14; // 386 x 2044 -> 386 x 146 per cell
// // const WHALE_COLS = 4; // 1024 x 512 -> 256 x 256 per cell
// // const WHALE_ROWS = 2;
// // const SPOUT_ROWS = 7; // 258 x 1806 -> 258 x 258 per cell

// // // --- Frame sequences ---
// // const RIPPLE_LOOP = [0, 1, 2, 3, 2, 1];
// // const SPLASH_SEQ = [7, 8, 9, 10, 11, 12];
// // const WHALE_SEQ = [0, 1, 2, 3, 4, 5, 6, 7];
// // const SPOUT_INIT = [0, 1, 2, 3];
// // const SPOUT_LOOP = [3, 4, 5, 6]; // 04 -> 05 -> 04_flip -> 05_flip

// // // --- Alignment ratios inside each sprite cell ---
// // const WHALE_WATERLINE_RATIO = 0.9; // Where the whale's painted waterline sits in its 256px cell
// // const WATER_RIPPLE_LINE_RATIO = 0.58;
// // const WATER_SPLASH_LINE_RATIO = 0.66;
// // const BLOWHOLE_ANCHOR_X = 0.46;
// // const BLOWHOLE_ANCHOR_Y = 0.3;
// // const SPOUT_BASE_X = 0.5;
// // const SPOUT_BASE_Y = 0.84;

// // // --- Base timeline (ms) — scaled by speedMultiplier ---
// // const BASE_T_BREACH_START = 1000;
// // const BASE_T_HOLD_START = 1960; // 8 frames x 120ms
// // const BASE_T_SPOUT_START = 2450; // ~490ms hold on final pose
// // const BASE_T_MIST_START = 3200; // Spout blooms into screen-wide mist
// // const BASE_T_FOG_FADE_START = 3400;
// // const BASE_T_TOTAL = 4200;

// // export interface WhaleSteamIntroProps {
// //   /** Fires at end of intro so parent unmounts this component and enables wiping */
// //   onFogReady: () => void;
// //   /** SharedValue (0 -> 1) controlling your existing fog <Picture> Group opacity */
// //   fogRevealProgress: SharedValue<number>;
// //   /** Keep false while dialing in alignment/timing; toggle true later to test subtle hold bobbing */
// //   enableBobbing?: boolean;
// //   /** Distance from bottom of screen in logical px (default 0 = flush with bottom edge) */
// //   bottomOffset?: number;
// //   /** 1.0 = default 4.2s, 0.8 = 20% slower, 1.25 = 25% faster */
// //   speedMultiplier?: number;
// // }

// // export const WhaleSteamIntro: React.FC<WhaleSteamIntroProps> = ({
// //   onFogReady,
// //   fogRevealProgress,
// //   enableBobbing = false,
// //   bottomOffset = 0,
// //   speedMultiplier = 1,
// // }) => {
// //   const { width: screenW, height: screenH } = useWindowDimensions();

// //   const waterImg = useImage(
// //     require("../../../../assets/easter-eggs/steam-fog/water sheet.png"),
// //   );
// //   const whaleImg = useImage(
// //     require("../../../../assets/easter-eggs/steam-fog/whale-rise-spritesheet-4x2.png"),
// //   );
// //   const blowoutImg = useImage(
// //     require("../../../../assets/easter-eggs/steam-fog/blowout sheet.png"),
// //   );

// //   const onFogReadyRef = useRef(onFogReady);
// //   onFogReadyRef.current = onFogReady;

// //   const elapsed = useSharedValue(0);
// //   const allLoaded = Boolean(waterImg && whaleImg && blowoutImg);

// //   const speed = Math.max(0.25, speedMultiplier);
// //   const T_BREACH_START = BASE_T_BREACH_START / speed;
// //   const T_HOLD_START = BASE_T_HOLD_START / speed;
// //   const T_SPOUT_START = BASE_T_SPOUT_START / speed;
// //   const T_MIST_START = BASE_T_MIST_START / speed;
// //   const T_FOG_FADE_START = BASE_T_FOG_FADE_START / speed;
// //   const T_TOTAL = BASE_T_TOTAL / speed;

// //   // Derive cell sizes from loaded textures so pixel rects never drift
// //   const spriteData = useMemo(() => {
// //     if (!waterImg || !whaleImg || !blowoutImg) return null;

// //     const waterW = waterImg.width();
// //     const waterH = waterImg.height() / WATER_ROWS;
// //     const whaleW = whaleImg.width() / WHALE_COLS;
// //     const whaleH = whaleImg.height() / WHALE_ROWS;
// //     const spoutW = blowoutImg.width();
// //     const spoutH = blowoutImg.height() / SPOUT_ROWS;

// //     return {
// //       waterW,
// //       waterH,
// //       whaleW,
// //       whaleH,
// //       spoutW,
// //       spoutH,
// //       waterRects: Array.from({ length: WATER_ROWS }, (_, i) =>
// //         Skia.XYWHRect(0, i * waterH, waterW, waterH),
// //       ),
// //       whaleRects: Array.from({ length: WHALE_COLS * WHALE_ROWS }, (_, i) =>
// //         Skia.XYWHRect(
// //           (i % WHALE_COLS) * whaleW,
// //           Math.floor(i / WHALE_COLS) * whaleH,
// //           whaleW,
// //           whaleH,
// //         ),
// //       ),
// //       spoutRects: Array.from({ length: SPOUT_ROWS }, (_, i) =>
// //         Skia.XYWHRect(0, i * spoutH, spoutW, spoutH),
// //       ),
// //     };
// //   }, [waterImg, whaleImg, blowoutImg]);

// //   useEffect(() => {
// //     if (!allLoaded) return;

// //     elapsed.value = 0;
// //     fogRevealProgress.value = 0;

// //     elapsed.value = withTiming(
// //       T_TOTAL,
// //       { duration: T_TOTAL, easing: Easing.linear },
// //       (finished) => {
// //         if (finished) {
// //           runOnJS(() => onFogReadyRef.current())();
// //         }
// //       },
// //     );

// //     fogRevealProgress.value = withDelay(
// //       T_FOG_FADE_START,
// //       withTiming(1, {
// //         duration: T_TOTAL - T_FOG_FADE_START,
// //         easing: Easing.out(Easing.quad),
// //       }),
// //     );

// //     return () => {
// //       cancelAnimation(elapsed);
// //     };
// //   }, [allLoaded, elapsed, fogRevealProgress, T_FOG_FADE_START, T_TOTAL]);

// //   // Bottom-anchored screen layout
// //   const whaleW = spriteData?.whaleW ?? 256;
// //   const whaleH = spriteData?.whaleH ?? 256;
// //   const waterW = spriteData?.waterW ?? 386;
// //   const waterH = spriteData?.waterH ?? 146;
// //   const spoutH = spriteData?.spoutH ?? 258;

// //   const whaleScale = (screenW * 0.82) / whaleW;
// //   const whaleDrawW = whaleW * whaleScale;
// //   const whaleDrawH = whaleH * whaleScale;
// //   const whaleBaseX = (screenW - whaleDrawW) / 2;
// //   const whaleBaseY = screenH - whaleDrawH - bottomOffset;

// //   // Shared waterline pinned near the bottom of the screen
// //   const waterlineY = whaleBaseY + whaleDrawH * WHALE_WATERLINE_RATIO;

// //   const waterScale = (screenW * 0.96) / waterW;
// //   const waterDrawW = waterW * waterScale;
// //   const waterDrawH = waterH * waterScale;
// //   const waterX = (screenW - waterDrawW) / 2;
// //   const rippleY = waterlineY - waterDrawH * WATER_RIPPLE_LINE_RATIO;
// //   const splashY = waterlineY - waterDrawH * WATER_SPLASH_LINE_RATIO;

// //   // Blowhole nozzle anchor on the raised whale
// //   const nozzleX = whaleBaseX + whaleDrawW * BLOWHOLE_ANCHOR_X;
// //   const nozzleY = whaleBaseY + whaleDrawH * BLOWHOLE_ANCHOR_Y;

// //   const rippleFrameMs = 140 / speed;
// //   const splashFrameMs = 115 / speed;
// //   const spoutFrameMs = 105 / speed;

// //   // 1. Whale (behind foreground water — no lift slide; bobbing off by default)
// //   const whaleSprites = useDerivedValue(() => {
// //     if (!spriteData) return [];
// //     if (elapsed.value < T_BREACH_START) return [spriteData.whaleRects[0]];
// //     const p = Math.min(
// //       1,
// //       (elapsed.value - T_BREACH_START) / (T_HOLD_START - T_BREACH_START),
// //     );
// //     const idx = Math.min(
// //       WHALE_SEQ.length - 1,
// //       Math.floor(p * WHALE_SEQ.length),
// //     );
// //     return [spriteData.whaleRects[WHALE_SEQ[idx]]];
// //   });

// //   const whaleTransforms = useDerivedValue(() => {
// //     let bobY = 0;
// //     if (enableBobbing && elapsed.value >= T_HOLD_START) {
// //       bobY = Math.sin((elapsed.value - T_HOLD_START) * 0.006) * 2.5;
// //     }
// //     return [Skia.RSXform(whaleScale, 0, whaleBaseX, whaleBaseY + bobY)];
// //   });

// //   const whaleOpacity = useDerivedValue(() => {
// //     if (elapsed.value < T_BREACH_START - 60) return 0;
// //     if (elapsed.value < T_BREACH_START + 100) {
// //       return (elapsed.value - (T_BREACH_START - 60)) / 160;
// //     }
// //     return 1;
// //   });

// //   // 2. Water Ripples (IN FRONT of whale, completely stationary)
// //   const rippleSprites = useDerivedValue(() => {
// //     if (!spriteData) return [];
// //     const idx = Math.floor(elapsed.value / rippleFrameMs) % RIPPLE_LOOP.length;
// //     return [spriteData.waterRects[RIPPLE_LOOP[idx]]];
// //   });

// //   const rippleTransforms = useDerivedValue(() => {
// //     return [Skia.RSXform(waterScale, 0, waterX, rippleY)];
// //   });

// //   const rippleOpacity = useDerivedValue(() => {
// //     if (elapsed.value < 260) return elapsed.value / 260;
// //     return 1;
// //   });

// //   // 3. Breach Splash (IN FRONT of whale & ripples, completely stationary)
// //   const splashStart = T_BREACH_START + 120 / speed;
// //   const splashEnd = splashStart + SPLASH_SEQ.length * splashFrameMs;

// //   const splashSprites = useDerivedValue(() => {
// //     if (!spriteData) return [];
// //     const localT = Math.max(0, elapsed.value - splashStart);
// //     const idx = Math.min(
// //       SPLASH_SEQ.length - 1,
// //       Math.floor(localT / splashFrameMs),
// //     );
// //     return [spriteData.waterRects[SPLASH_SEQ[idx]]];
// //   });

// //   const splashTransforms = useDerivedValue(() => {
// //     return [Skia.RSXform(waterScale, 0, waterX, splashY)];
// //   });

// //   const splashOpacity = useDerivedValue(() => {
// //     if (elapsed.value < splashStart || elapsed.value > splashEnd) return 0;
// //     if (elapsed.value > splashEnd - 150) {
// //       return Math.max(0, (splashEnd - elapsed.value) / 150);
// //     }
// //     return 1;
// //   });

// //   // 4. Blowout Spout (01-04 initial -> loop 04, 05, 04_flip, 05_flip)
// //   const spoutSprites = useDerivedValue(() => {
// //     if (!spriteData) return [];
// //     const localT = Math.max(0, elapsed.value - T_SPOUT_START);
// //     const step = Math.floor(localT / spoutFrameMs);
// //     if (step < SPOUT_INIT.length) {
// //       return [spriteData.spoutRects[SPOUT_INIT[step]]];
// //     }
// //     const loopIdx = (step - SPOUT_INIT.length) % SPOUT_LOOP.length;
// //     return [spriteData.spoutRects[SPOUT_LOOP[loopIdx]]];
// //   });

// //   const spoutTransforms = useDerivedValue(() => {
// //     const expandP = Math.max(
// //       0,
// //       Math.min(1, (elapsed.value - T_MIST_START) / (T_TOTAL - T_MIST_START)),
// //     );
// //     const s = whaleScale * (1.1 + expandP * expandP * 2.6);
// //     const drawS = spoutH * s;
// //     const x = nozzleX - drawS * SPOUT_BASE_X;
// //     const y = nozzleY - drawS * SPOUT_BASE_Y;
// //     return [Skia.RSXform(s, 0, x, y)];
// //   });

// //   const spoutOpacity = useDerivedValue(() => {
// //     if (elapsed.value < T_SPOUT_START) return 0;
// //     if (elapsed.value < T_SPOUT_START + 90) {
// //       return (elapsed.value - T_SPOUT_START) / 90;
// //     }
// //     return 1;
// //   });

// //   // 5. Soft mist cloud expanding from blowhole right before <Picture> fades in on top
// //   const mistRadius = useDerivedValue(() => {
// //     if (elapsed.value < T_MIST_START) return 0;
// //     const p = Math.min(
// //       1,
// //       (elapsed.value - T_MIST_START) / (T_TOTAL - T_MIST_START),
// //     );
// //     return p * p * Math.hypot(screenW, screenH);
// //   });

// //   if (!spriteData || !waterImg || !whaleImg || !blowoutImg) return null;

// //   return (
// //     <>
// //       {/* Layer 1 (Back): Whale */}
// //       <Group opacity={whaleOpacity}>
// //         <Atlas
// //           image={whaleImg}
// //           sprites={whaleSprites}
// //           transforms={whaleTransforms}
// //         />
// //       </Group>

// //       {/* Layer 2 (Front of whale): Stationary water ripples */}
// //       <Group opacity={rippleOpacity}>
// //         <Atlas
// //           image={waterImg}
// //           sprites={rippleSprites}
// //           transforms={rippleTransforms}
// //         />
// //       </Group>

// //       {/* Layer 3 (Front of ripples): Stationary breach splash */}
// //       <Group opacity={splashOpacity}>
// //         <Atlas
// //           image={waterImg}
// //           sprites={splashSprites}
// //           transforms={splashTransforms}
// //         />
// //       </Group>

// //       {/* Layer 4: Blowout spout */}
// //       <Group opacity={spoutOpacity}>
// //         <Atlas
// //           image={blowoutImg}
// //           sprites={spoutSprites}
// //           transforms={spoutTransforms}
// //         />
// //       </Group>

// //       {/* Layer 5: Expanding white steam cloud leading into your fog <Picture> */}
// //       <Circle
// //         cx={nozzleX}
// //         cy={nozzleY - 40}
// //         r={mistRadius}
// //         color="rgba(244, 248, 252, 0.9)"
// //       >
// //         <BlurMask blur={44} style="normal" />
// //       </Circle>
// //     </>
// //   );
// // };

// import React, { useCallback, useEffect, useMemo, useRef } from "react";
// import {
//   Atlas,
//   BlurMask,
//   Circle,
//   Group,
//   Skia,
//   useImage,
// } from "@shopify/react-native-skia";
// import {
//   cancelAnimation,
//   Easing,
//   runOnJS,
//   type SharedValue,
//   useDerivedValue,
//   useSharedValue,
//   withDelay,
//   withTiming,
// } from "react-native-reanimated";

// // --- Grid definitions matching your 3 sprite sheets ---
// const WATER_ROWS = 14; // 386 x 2044 -> 386 x 146 per cell
// const WHALE_COLS = 4; // 1024 x 512 -> 256 x 256 per cell
// const WHALE_ROWS = 2;
// const SPOUT_ROWS = 7; // 258 x 1806 -> 258 x 258 per cell

// // --- Frame sequences ---
// const RIPPLE_LOOP = [0, 1, 2, 3, 2, 1];
// const SPLASH_SEQ = [7, 8, 9, 10, 11, 12];
// const WHALE_SEQ = [0, 1, 2, 3, 4, 5, 6, 7];
// const SPOUT_INIT = [0, 1, 2, 3];
// const SPOUT_LOOP = [3, 4, 5, 6]; // 04 -> 05 -> 04_flip -> 05_flip

// // --- Alignment ratios inside each sprite cell ---
// const WHALE_WATERLINE_RATIO = 0.9;
// const WATER_RIPPLE_LINE_RATIO = 0.58;
// const WATER_SPLASH_LINE_RATIO = 0.66;
// const BLOWHOLE_ANCHOR_X = 0.46;
// const BLOWHOLE_ANCHOR_Y = 0.3;
// const SPOUT_BASE_X = 0.5;
// const SPOUT_BASE_Y = 0.84;

// // --- Base timeline (ms) — scaled by speedMultiplier ---
// const BASE_T_BREACH_START = 1000;
// const BASE_T_HOLD_START = 1960; // 8 frames x 120ms
// const BASE_T_SPOUT_START = 2450; // ~490ms hold on raised pose
// const BASE_T_MIST_START = 3100; // Spout expands into mist
// const BASE_T_FOG_FADE_START = 3350; // Photographic fog <Picture> fades 0 -> 1
// const BASE_T_FOG_FULL = 4000; // Fog hits full opacity; whale/water fully hidden
// const BASE_T_TOTAL = 4350; // Temp mist fades out cleanly -> unmount

// export interface WhaleSteamIntroProps {
//   width: number;
//   height: number;
//   fogRevealProgress: SharedValue<number>;
//   onFogReady: () => void;
//   onSpoutStart?: () => void;
//   enableBobbing?: boolean;
//   bottomOffset?: number;
//   speedMultiplier?: number;
// }

// export const WhaleSteamIntro: React.FC<WhaleSteamIntroProps> = ({
//   width: screenW,
//   height: screenH,
//   fogRevealProgress,
//   onFogReady,
//   onSpoutStart,
//   enableBobbing = false,
//   bottomOffset = 0,
//   speedMultiplier = 1,
// }) => {
//   // Update these paths to match your local assets folder if needed
//   const waterImg = useImage(
//     require("../../../../assets/easter-eggs/steam-fog/water sheet.png"),
//   );
//   const whaleImg = useImage(
//     require("../../../../assets/easter-eggs/steam-fog/whale-rise-spritesheet-4x2.png"),
//   );
//   const blowoutImg = useImage(
//     require("../../../../assets/easter-eggs/steam-fog/blowout sheet.png"),
//   );

//   const onFogReadyRef = useRef(onFogReady);
//   onFogReadyRef.current = onFogReady;
//   const onSpoutStartRef = useRef(onSpoutStart);
//   onSpoutStartRef.current = onSpoutStart;

//   const notifyFogReady = useCallback(() => {
//     onFogReadyRef.current();
//   }, []);

//   const elapsed = useSharedValue(0);
//   const allLoaded = Boolean(waterImg && whaleImg && blowoutImg);

//   const speed = Math.max(0.25, speedMultiplier);
//   const T_BREACH_START = BASE_T_BREACH_START / speed;
//   const T_HOLD_START = BASE_T_HOLD_START / speed;
//   const T_SPOUT_START = BASE_T_SPOUT_START / speed;
//   const T_MIST_START = BASE_T_MIST_START / speed;
//   const T_FOG_FADE_START = BASE_T_FOG_FADE_START / speed;
//   const T_FOG_FULL = BASE_T_FOG_FULL / speed;
//   const T_TOTAL = BASE_T_TOTAL / speed;

//   const spriteData = useMemo(() => {
//     if (!waterImg || !whaleImg || !blowoutImg) return null;

//     const waterW = waterImg.width();
//     const waterH = waterImg.height() / WATER_ROWS;
//     const whaleW = whaleImg.width() / WHALE_COLS;
//     const whaleH = whaleImg.height() / WHALE_ROWS;
//     const spoutW = blowoutImg.width();
//     const spoutH = blowoutImg.height() / SPOUT_ROWS;

//     return {
//       waterW,
//       waterH,
//       whaleW,
//       whaleH,
//       spoutW,
//       spoutH,
//       waterRects: Array.from({ length: WATER_ROWS }, (_, i) =>
//         Skia.XYWHRect(0, i * waterH, waterW, waterH),
//       ),
//       whaleRects: Array.from({ length: WHALE_COLS * WHALE_ROWS }, (_, i) =>
//         Skia.XYWHRect(
//           (i % WHALE_COLS) * whaleW,
//           Math.floor(i / WHALE_COLS) * whaleH,
//           whaleW,
//           whaleH,
//         ),
//       ),
//       spoutRects: Array.from({ length: SPOUT_ROWS }, (_, i) =>
//         Skia.XYWHRect(0, i * spoutH, spoutW, spoutH),
//       ),
//     };
//   }, [waterImg, whaleImg, blowoutImg]);

//   useEffect(() => {
//     if (!allLoaded) return;

//     elapsed.value = 0;
//     fogRevealProgress.value = 0;

//     const spoutTimer = setTimeout(() => {
//       onSpoutStartRef.current?.();
//     }, T_SPOUT_START);

//     elapsed.value = withTiming(
//       T_TOTAL,
//       { duration: T_TOTAL, easing: Easing.linear },
//       (finished) => {
//         "worklet";
//         if (finished) {
//           runOnJS(notifyFogReady)();
//         }
//       },
//     );

//     fogRevealProgress.value = withDelay(
//       T_FOG_FADE_START,
//       withTiming(1, {
//         duration: T_FOG_FULL - T_FOG_FADE_START,
//         easing: Easing.out(Easing.quad),
//       }),
//     );

//     return () => {
//       clearTimeout(spoutTimer);
//       cancelAnimation(elapsed);
//       cancelAnimation(fogRevealProgress);
//     };
//   }, [
//     allLoaded,
//     elapsed,
//     fogRevealProgress,
//     notifyFogReady,
//     T_FOG_FADE_START,
//     T_FOG_FULL,
//     T_SPOUT_START,
//     T_TOTAL,
//   ]);

//   // Bottom-anchored screen layout
//   const whaleW = spriteData?.whaleW ?? 256;
//   const whaleH = spriteData?.whaleH ?? 256;
//   const waterW = spriteData?.waterW ?? 386;
//   const waterH = spriteData?.waterH ?? 146;
//   const spoutH = spriteData?.spoutH ?? 258;

//   const whaleScale = (screenW * 0.82) / whaleW;
//   const whaleDrawW = whaleW * whaleScale;
//   const whaleDrawH = whaleH * whaleScale;
//   const whaleBaseX = (screenW - whaleDrawW) / 2;
//   const whaleBaseY = screenH - whaleDrawH - bottomOffset;

//   const waterlineY = whaleBaseY + whaleDrawH * WHALE_WATERLINE_RATIO;

//   const waterScale = (screenW * 0.96) / waterW;
//   const waterDrawW = waterW * waterScale;
//   const waterDrawH = waterH * waterScale;
//   const waterX = (screenW - waterDrawW) / 2;
//   const rippleY = waterlineY - waterDrawH * WATER_RIPPLE_LINE_RATIO;
//   const splashY = waterlineY - waterDrawH * WATER_SPLASH_LINE_RATIO;

//   const nozzleX = whaleBaseX + whaleDrawW * BLOWHOLE_ANCHOR_X;
//   const nozzleY = whaleBaseY + whaleDrawH * BLOWHOLE_ANCHOR_Y;

//   const rippleFrameMs = 140 / speed;
//   const splashFrameMs = 115 / speed;
//   const spoutFrameMs = 105 / speed;
//   const spritesFadeStart = T_FOG_FADE_START + 150 / speed;

//   // Shared exit fade for whale/water/spout while covered by mist + incoming fog
//   const spritesExitMult = useDerivedValue(() => {
//     if (elapsed.value <= spritesFadeStart) return 1;
//     if (elapsed.value >= T_FOG_FULL) return 0;
//     return (
//       1 - (elapsed.value - spritesFadeStart) / (T_FOG_FULL - spritesFadeStart)
//     );
//   });

//   // 1. Whale (behind foreground water — stationary; bobbing off by default)
//   const whaleSprites = useDerivedValue(() => {
//     if (!spriteData) return [];
//     if (elapsed.value < T_BREACH_START) return [spriteData.whaleRects[0]];
//     const p = Math.min(
//       1,
//       (elapsed.value - T_BREACH_START) / (T_HOLD_START - T_BREACH_START),
//     );
//     const idx = Math.min(
//       WHALE_SEQ.length - 1,
//       Math.floor(p * WHALE_SEQ.length),
//     );
//     return [spriteData.whaleRects[WHALE_SEQ[idx]]];
//   });

//   const whaleTransforms = useDerivedValue(() => {
//     let bobY = 0;
//     if (enableBobbing && elapsed.value >= T_HOLD_START) {
//       bobY = Math.sin((elapsed.value - T_HOLD_START) * 0.006) * 2.5;
//     }
//     return [Skia.RSXform(whaleScale, 0, whaleBaseX, whaleBaseY + bobY)];
//   });

//   const whaleOpacity = useDerivedValue(() => {
//     if (elapsed.value < T_BREACH_START - 60) return 0;
//     const enter =
//       elapsed.value < T_BREACH_START + 100
//         ? (elapsed.value - (T_BREACH_START - 60)) / 160
//         : 1;
//     return enter * spritesExitMult.value;
//   });

//   // 2. Water Ripples (IN FRONT of whale, completely stationary)
//   const rippleSprites = useDerivedValue(() => {
//     if (!spriteData) return [];
//     const idx = Math.floor(elapsed.value / rippleFrameMs) % RIPPLE_LOOP.length;
//     return [spriteData.waterRects[RIPPLE_LOOP[idx]]];
//   });

//   const rippleTransforms = useDerivedValue(() => {
//     return [Skia.RSXform(waterScale, 0, waterX, rippleY)];
//   });

//   const rippleOpacity = useDerivedValue(() => {
//     const enter = elapsed.value < 260 ? elapsed.value / 260 : 1;
//     return enter * spritesExitMult.value;
//   });

//   // 3. Breach Splash (IN FRONT of whale & ripples, completely stationary)
//   const splashStart = T_BREACH_START + 120 / speed;
//   const splashEnd = splashStart + SPLASH_SEQ.length * splashFrameMs;

//   const splashSprites = useDerivedValue(() => {
//     if (!spriteData) return [];
//     const localT = Math.max(0, elapsed.value - splashStart);
//     const idx = Math.min(
//       SPLASH_SEQ.length - 1,
//       Math.floor(localT / splashFrameMs),
//     );
//     return [spriteData.waterRects[SPLASH_SEQ[idx]]];
//   });

//   const splashTransforms = useDerivedValue(() => {
//     return [Skia.RSXform(waterScale, 0, waterX, splashY)];
//   });

//   const splashOpacity = useDerivedValue(() => {
//     if (elapsed.value < splashStart || elapsed.value > splashEnd) return 0;
//     const fade =
//       elapsed.value > splashEnd - 150
//         ? Math.max(0, (splashEnd - elapsed.value) / 150)
//         : 1;
//     return fade * spritesExitMult.value;
//   });

//   // 4. Blowout Spout (01-04 initial -> loop 04, 05, 04_flip, 05_flip)
//   const spoutSprites = useDerivedValue(() => {
//     if (!spriteData) return [];
//     const localT = Math.max(0, elapsed.value - T_SPOUT_START);
//     const step = Math.floor(localT / spoutFrameMs);
//     if (step < SPOUT_INIT.length) {
//       return [spriteData.spoutRects[SPOUT_INIT[step]]];
//     }
//     const loopIdx = (step - SPOUT_INIT.length) % SPOUT_LOOP.length;
//     return [spriteData.spoutRects[SPOUT_LOOP[loopIdx]]];
//   });

//   const spoutTransforms = useDerivedValue(() => {
//     const expandP = Math.max(
//       0,
//       Math.min(1, (elapsed.value - T_MIST_START) / (T_FOG_FULL - T_MIST_START)),
//     );
//     const s = whaleScale * (1.1 + expandP * expandP * 2.6);
//     const drawS = spoutH * s;
//     const x = nozzleX - drawS * SPOUT_BASE_X;
//     const y = nozzleY - drawS * SPOUT_BASE_Y;
//     return [Skia.RSXform(s, 0, x, y)];
//   });

//   const spoutOpacity = useDerivedValue(() => {
//     if (elapsed.value < T_SPOUT_START) return 0;
//     const enter =
//       elapsed.value < T_SPOUT_START + 90
//         ? (elapsed.value - T_SPOUT_START) / 90
//         : 1;
//     return enter * spritesExitMult.value;
//   });

//   // 5. Soft white mist expanding from blowhole, then fading out once fog <Picture> is at 1.0
//   const mistRadius = useDerivedValue(() => {
//     if (elapsed.value < T_MIST_START) return 0;
//     const p = Math.min(
//       1,
//       (elapsed.value - T_MIST_START) / (T_FOG_FULL - T_MIST_START),
//     );
//     return p * p * Math.hypot(screenW, screenH);
//   });

//   const mistOpacity = useDerivedValue(() => {
//     if (elapsed.value < T_MIST_START) return 0;
//     const rampEnd = T_MIST_START + 250 / speed;
//     if (elapsed.value < rampEnd) {
//       return ((elapsed.value - T_MIST_START) / (rampEnd - T_MIST_START)) * 0.92;
//     }
//     if (elapsed.value <= T_FOG_FULL) return 0.92;
//     return Math.max(
//       0,
//       0.92 * (1 - (elapsed.value - T_FOG_FULL) / (T_TOTAL - T_FOG_FULL)),
//     );
//   });

//   if (!spriteData || !waterImg || !whaleImg || !blowoutImg) return null;

//   return (
//     <>
//       <Group opacity={whaleOpacity}>
//         <Atlas
//           image={whaleImg}
//           sprites={whaleSprites}
//           transforms={whaleTransforms}
//         />
//       </Group>

//       <Group opacity={rippleOpacity}>
//         <Atlas
//           image={waterImg}
//           sprites={rippleSprites}
//           transforms={rippleTransforms}
//         />
//       </Group>

//       <Group opacity={splashOpacity}>
//         <Atlas
//           image={waterImg}
//           sprites={splashSprites}
//           transforms={splashTransforms}
//         />
//       </Group>

//       <Group opacity={spoutOpacity}>
//         <Atlas
//           image={blowoutImg}
//           sprites={spoutSprites}
//           transforms={spoutTransforms}
//         />
//       </Group>

//       <Group opacity={mistOpacity}>
//         <Circle
//           cx={nozzleX}
//           cy={nozzleY - 40}
//           r={mistRadius}
//           color="rgb(244, 248, 252)"
//         >
//           <BlurMask blur={44} style="normal" />
//         </Circle>
//       </Group>
//     </>
//   );
// };

import React, { useCallback, useEffect, useRef } from "react";
import {
  Atlas,
  BlurMask,
  Circle,
  Group,
  Skia,
  useImage,
  type SkImage,
} from "@shopify/react-native-skia";
import {
  cancelAnimation,
  Easing,
  runOnJS,
  type SharedValue,
  useDerivedValue,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";

// --- Grid definitions matching your 3 sprite sheets ---
const WATER_ROWS = 14; // 386 x 2044 -> 386 x 146 per cell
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
const WHALE_WATERLINE_RATIO = 0.9;
const WATER_RIPPLE_LINE_RATIO = 0.58;
const WATER_SPLASH_LINE_RATIO = 0.66;
const BLOWHOLE_ANCHOR_X = 0.46;
const BLOWHOLE_ANCHOR_Y = 0.3;
const SPOUT_BASE_X = 0.5;
const SPOUT_BASE_Y = 0.84;

// --- Base timeline (ms) — scaled by speedMultiplier ---
const BASE_T_BREACH_START = 1000;
const BASE_T_HOLD_START = 1960; // 8 frames x 120ms
const BASE_T_SPOUT_START = 2450; // ~490ms hold on raised pose
const BASE_T_MIST_START = 3100; // Spout expands into mist
const BASE_T_FOG_FADE_START = 3350; // Photographic fog <Picture> fades 0 -> 1
const BASE_T_FOG_FULL = 4000; // Fog hits full opacity; whale/water fully hidden
const BASE_T_TOTAL = 4350; // Temp mist fades out cleanly -> unmount

export interface WhaleSteamIntroProps {
  width: number;
  height: number;
  fogRevealProgress: SharedValue<number>;
  onFogReady: () => void;
  onSpoutStart?: () => void;
  enableBobbing?: boolean;
  bottomOffset?: number;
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
  fogRevealProgress,
  onFogReady,
  onSpoutStart,
  enableBobbing = false,
  bottomOffset = 0,
  speedMultiplier = 1,
  waterImg,
  whaleImg,
  blowoutImg,
}) => {
  const onFogReadyRef = useRef(onFogReady);
  onFogReadyRef.current = onFogReady;
  const onSpoutStartRef = useRef(onSpoutStart);
  onSpoutStartRef.current = onSpoutStart;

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

  // Plain numeric cell sizes from loaded textures (100% worklet-safe)
  const waterW = waterImg.width();
  const waterH = waterImg.height() / WATER_ROWS;
  const whaleW = whaleImg.width() / WHALE_COLS;
  const whaleH = whaleImg.height() / WHALE_ROWS;
  const spoutW = blowoutImg.width();
  const spoutH = blowoutImg.height() / SPOUT_ROWS;

  useEffect(() => {
    elapsed.value = 0;
    fogRevealProgress.value = 0;

    const spoutTimer = setTimeout(() => {
      onSpoutStartRef.current?.();
    }, T_SPOUT_START);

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

    fogRevealProgress.value = withDelay(
      T_FOG_FADE_START,
      withTiming(1, {
        duration: T_FOG_FULL - T_FOG_FADE_START,
        easing: Easing.out(Easing.quad),
      }),
    );

    return () => {
      clearTimeout(spoutTimer);
      cancelAnimation(elapsed);
      cancelAnimation(fogRevealProgress);
    };
  }, [
    elapsed,
    fogRevealProgress,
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

  const waterlineY = whaleBaseY + whaleDrawH * WHALE_WATERLINE_RATIO;

  const waterScale = (screenW * 0.96) / waterW;
  const waterDrawW = waterW * waterScale;
  const waterDrawH = waterH * waterScale;
  const waterX = (screenW - waterDrawW) / 2;
  const rippleY = waterlineY - waterDrawH * WATER_RIPPLE_LINE_RATIO;
  const splashY = waterlineY - waterDrawH * WATER_SPLASH_LINE_RATIO;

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

  // 2. Water Ripples (IN FRONT of whale, completely stationary)
  const rippleSprites = useDerivedValue(() => {
    const idx = Math.floor(elapsed.value / rippleFrameMs) % RIPPLE_LOOP.length;
    const frame = RIPPLE_LOOP[idx];
    return [Skia.XYWHRect(0, frame * waterH, waterW, waterH)];
  });

  const rippleTransforms = useDerivedValue(() => {
    return [Skia.RSXform(waterScale, 0, waterX, rippleY)];
  });

  const rippleOpacity = useDerivedValue(() => {
    const enter = elapsed.value < 260 ? elapsed.value / 260 : 1;
    return enter * spritesExitMult.value;
  });

  // 3. Breach Splash (IN FRONT of whale & ripples, completely stationary)
  const splashStart = T_BREACH_START + 120 / speed;
  const splashEnd = splashStart + SPLASH_SEQ.length * splashFrameMs;

  const splashSprites = useDerivedValue(() => {
    const localT = Math.max(0, elapsed.value - splashStart);
    const idx = Math.min(
      SPLASH_SEQ.length - 1,
      Math.floor(localT / splashFrameMs),
    );
    const frame = SPLASH_SEQ[idx];
    return [Skia.XYWHRect(0, frame * waterH, waterW, waterH)];
  });

  const splashTransforms = useDerivedValue(() => {
    return [Skia.RSXform(waterScale, 0, waterX, splashY)];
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
          cy={nozzleY - 40}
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
  // Update these paths to match your local assets folder if needed
  const waterImg = useImage(
    require("../../../../assets/easter-eggs/steam-fog/water sheet.png"),
  );
  const whaleImg = useImage(
    require("../../../../assets/easter-eggs/steam-fog/whale-rise-spritesheet-4x2.png"),
  );
  const blowoutImg = useImage(
    require("../../../../assets/easter-eggs/steam-fog/blowout sheet.png"),
  );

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
