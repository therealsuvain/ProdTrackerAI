import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Animated, BackHandler, Easing, StyleSheet, View } from "react-native";
import Reanimated, {
  Easing as REasing,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { ensureAppAudioMode, useAudioCuePool } from "../common-audio-cue-pool";
import { NES_GOLF_COURSE } from "./nes-golf-courses";
import {
  bakeGreenZoomPicture,
  bakeHoleMapPicture,
  computeGreenZoomBounds,
  computeNesGolfLayout,
} from "./nes-golf-renderer";
import {
  loadBundledNesGolfAudio,
  type NesGolfAudioCue,
  type NesGolfAudioSources,
} from "./nes-golf-audio";
import { loadSavedGolfRound, type SavedNesGolfRound } from "./nes-golf-storage";
import { NesGolfLoadingScreen } from "./nes-golf-loading-screen";
import {
  NesGolfGameView,
  type NesGolfRoundSummary,
  type PrebakedHoleMapCache,
} from "./NesGolfGame";

export type { NesGolfRoundSummary } from "./NesGolfGame-backup";

type RowRef = React.RefObject<View | null>;
type Rect = { x: number; y: number; w: number; h: number };

export interface NesGolfStartOptions {
  onFinished?: () => void;
}

export interface UseNesGolfOptions {
  /** Optional custom SFX map; omits safely and defaults to bundled 8-bit WAVs. */
  audio?: NesGolfAudioSources;
  onRoundComplete?: (summary: NesGolfRoundSummary) => void;
}

const MIN_STEP_MS = 200;

const CUE_VOLUMES: Record<NesGolfAudioCue, number> = {
  swingWhoosh: 0.65,
  hitWood: 0.85,
  hitIron: 0.8,
  hitPutt: 0.72,
  bounceTurf: 0.45,
  bunkerSand: 0.72,
  waterSplash: 0.78,
  treeHit: 0.78,
  pinClank: 0.88,
  cupDrop: 0.85,
  crowdClap: 0.55,
  jingleBirdie: 0.75,
  jinglePar: 0.68,
  jingleBogey: 0.7,
  uiTick: 0.35,
  meterClick: 0.52,
};

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const nextFrame = () =>
  new Promise<void>((r) => requestAnimationFrame(() => r()));

function measureRowInCanvas(
  rowRef: RowRef,
  canvasRef: RowRef,
): Promise<Rect | null> {
  return new Promise((resolve) => {
    const row = rowRef.current as any;
    const canvas = canvasRef.current as any;
    if (!row || !canvas || typeof row.measureLayout !== "function") {
      resolve(null);
      return;
    }
    let done = false;
    const settle = (rect: Rect | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(rect);
    };
    const timer = setTimeout(() => settle(null), 400);
    try {
      row.measureLayout(
        canvas,
        (x: number, y: number, w: number, h: number) => settle({ x, y, w, h }),
        () => settle(null),
      );
    } catch {
      settle(null);
    }
  });
}

// ---- Overlay: row-expand transition -> NES Golf loading screen -> game ----
function NesGolfOverlay({
  origin,
  customAudio,
  onExit,
  onRoundComplete,
}: {
  origin: Rect | null;
  customAudio?: NesGolfAudioSources;
  onExit: () => void;
  onRoundComplete?: (summary: NesGolfRoundSummary) => void;
}) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [mountGame, setMountGame] = useState(false);
  const [gameReady, setGameReady] = useState(false);
  const [showLoading, setShowLoading] = useState(true);
  const [progress, setProgress] = useState(0);
  const [label, setLabel] = useState("Booting 1984 cartridge");
  const [savedRound, setSavedRound] = useState<SavedNesGolfRound | null>(null);
  const [prebakedMap, setPrebakedMap] = useState<PrebakedHoleMapCache | null>(
    null,
  );

  // Audio pool mounts ONLY while Golf is open; automatically releases on exit.
  const { getOrCreate, playOneShot } = useAudioCuePool<NesGolfAudioCue>();
  const audioMapRef = useRef<NesGolfAudioSources>({});

  const playCue = useCallback(
    (cue: NesGolfAudioCue, volumeScale = 1.0) => {
      const src = audioMapRef.current[cue];
      if (!src) return;
      const vol = Math.max(0, Math.min(1, CUE_VOLUMES[cue] * volumeScale));
      void playOneShot(cue, src, vol);
    },
    [playOneShot],
  );

  const expand = useSharedValue(0);
  const fade = useRef(new Animated.Value(1)).current;
  const progressAnim = useRef(new Animated.Value(0)).current;
  const aliveRef = useRef(true);
  const sizeRef = useRef<{ w: number; h: number } | null>(null);
  sizeRef.current = size;

  useEffect(
    () => () => {
      aliveRef.current = false;
    },
    [],
  );

  // While the loading screen is active, hardware Back cleanly exits Golf
  // rather than dismissing GlobalSearchScreen underneath.
  useEffect(() => {
    if (gameReady) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onExit();
      return true;
    });
    return () => sub.remove();
  }, [gameReady, onExit]);

  useEffect(() => {
    const id = progressAnim.addListener(({ value }) => {
      setProgress(Math.min(100, Math.round(value)));
    });
    return () => progressAnim.removeListener(id);
  }, [progressAnim]);

  const onExpanded = useCallback(() => {
    if (aliveRef.current) setExpanded(true);
  }, []);

  // 1) Grow smoothly from the tapped search result row to full safe-area canvas.
  const hasSize = size !== null;
  useEffect(() => {
    if (!hasSize) return;
    expand.value = withTiming(
      1,
      { duration: origin ? 420 : 300, easing: REasing.out(REasing.cubic) },
      (finished) => {
        if (finished) runOnJS(onExpanded)();
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSize]);

  // 2) Loading screen performs real warm-up (audio pool, saved round, baked maps).
  useEffect(() => {
    if (!expanded) return;
    let cancelled = false;

    (async () => {
      const s = sizeRef.current;
      if (!s) return;

      let loadedRound: SavedNesGolfRound | null = null;
      let holeToBake = NES_GOLF_COURSE[0];
      let bakedMapPic: PrebakedHoleMapCache["mapPicture"] | null = null;
      let bakedGreenPic: PrebakedHoleMapCache["greenPicture"] | null = null;
      let bakedGreenBounds: PrebakedHoleMapCache["greenBounds"] | null = null;

      // Estimate gameplay canvas size inside NesGolfGameView (minus top bar & control deck)
      const estCanvasW = Math.max(240, Math.floor(s.w));
      const estCanvasH = Math.max(220, Math.floor(s.h - 178));
      const estLayout = computeNesGolfLayout(estCanvasW, estCanvasH);
      const mw = Math.max(40, estLayout.mapRect.w);
      const mh = Math.max(80, estLayout.mapRect.h);

      const steps: { label: string; run: () => void | Promise<void> }[] = [
        {
          label: "Tuning 2A03 audio chip",
          run: async () => {
            await ensureAppAudioMode();
            if (cancelled || !aliveRef.current) return;
            let resolved: NesGolfAudioSources = customAudio ?? {};
            if (!customAudio) {
              try {
                resolved = loadBundledNesGolfAudio();
              } catch {
                resolved = {};
              }
            }
            audioMapRef.current = resolved;
            (Object.keys(resolved) as NesGolfAudioCue[]).forEach((cue) => {
              const src = resolved[cue];
              if (src) getOrCreate(cue, src);
            });
          },
        },
        {
          label: "Checking saved scorecard",
          run: async () => {
            loadedRound = await loadSavedGolfRound();
            if (cancelled || !aliveRef.current) return;
            setSavedRound(loadedRound);
            if (loadedRound) {
              const idx = loadedRound.queue[loadedRound.queuePos] ?? 0;
              holeToBake = NES_GOLF_COURSE[idx] ?? NES_GOLF_COURSE[0];
            }
          },
        },
        {
          label: "Mowing the 18 fairways",
          run: async () => {
            await nextFrame();
            if (cancelled || !aliveRef.current) return;
            bakedMapPic = bakeHoleMapPicture(holeToBake, mw, mh);
          },
        },
        {
          label: "Reading green contours",
          run: async () => {
            await nextFrame();
            if (cancelled || !aliveRef.current) return;
            bakedGreenBounds = computeGreenZoomBounds(holeToBake, mw / mh);
            bakedGreenPic = bakeGreenZoomPicture(
              holeToBake,
              bakedGreenBounds,
              mw,
              mh,
            );
          },
        },
        {
          label: "Polishing the 14 clubs",
          run: async () => {
            if (
              !cancelled &&
              aliveRef.current &&
              bakedMapPic &&
              bakedGreenPic &&
              bakedGreenBounds
            ) {
              setPrebakedMap({
                holeNumber: holeToBake.number,
                w: mw,
                h: mh,
                mapPicture: bakedMapPic,
                greenPicture: bakedGreenPic,
                greenBounds: bakedGreenBounds,
              });
            }
            if (!cancelled && aliveRef.current) {
              setMountGame(true);
            }
            await nextFrame();
            await nextFrame();
          },
        },
        {
          label: "Ready to tee off!",
          run: () => nextFrame(),
        },
      ];

      for (let i = 0; i < steps.length; i += 1) {
        if (cancelled || !aliveRef.current) return;
        const started = Date.now();
        setLabel(steps[i].label);
        await nextFrame();
        await steps[i].run();
        const elapsed = Date.now() - started;
        await sleep(Math.max(0, MIN_STEP_MS - elapsed));
        Animated.timing(progressAnim, {
          toValue: ((i + 1) / steps.length) * 100,
          duration: 210,
          easing: Easing.out(Easing.quad),
          useNativeDriver: false,
        }).start();
      }

      await sleep(340);
      if (cancelled || !aliveRef.current) return;

      // 3) Hand off control to NesGolfGameView and fade loader cleanly out.
      setGameReady(true);
      Animated.timing(fade, {
        toValue: 0,
        duration: 320,
        useNativeDriver: true,
      }).start(() => {
        if (aliveRef.current) setShowLoading(false);
      });
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded]);

  const sw = size?.w ?? 0;
  const sh = size?.h ?? 0;
  const o = useMemo<Rect>(
    () => origin ?? { x: sw / 2 - 80, y: sh / 2 - 30, w: 160, h: 60 },
    [origin, sw, sh],
  );

  const shellStyle = useAnimatedStyle(
    () => ({
      left: interpolate(expand.value, [0, 1], [o.x, 0]),
      top: interpolate(expand.value, [0, 1], [o.y, 0]),
      width: interpolate(expand.value, [0, 1], [o.w, sw]),
      height: interpolate(expand.value, [0, 1], [o.h, sh]),
      borderRadius: interpolate(expand.value, [0, 1], [14, 0]),
    }),
    [o, sw, sh],
  );

  const contentStyle = useAnimatedStyle(
    () => ({
      left: -interpolate(expand.value, [0, 1], [o.x, 0]),
      top: -interpolate(expand.value, [0, 1], [o.y, 0]),
      opacity: interpolate(expand.value, [0, 0.45, 1], [0, 0, 1]),
    }),
    [o],
  );

  return (
    <View
      style={styles.root}
      pointerEvents="box-none"
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        setSize((prev) =>
          prev && prev.w === width && prev.h === height
            ? prev
            : { w: width, h: height },
        );
      }}
    >
      {size && (
        <Reanimated.View
          style={[
            {
              position: "absolute",
              overflow: "hidden",
              backgroundColor: "#000000",
              borderWidth: 1,
              borderColor: "rgba(60, 188, 252, 0.65)",
            },
            shellStyle,
          ]}
        >
          <Reanimated.View
            style={[
              { position: "absolute", width: size.w, height: size.h },
              contentStyle,
            ]}
          >
            {mountGame && (
              <NesGolfGameView
                embedded
                controlsActive={gameReady}
                initialSavedRound={savedRound}
                prebakedMap={prebakedMap}
                externalPlayCue={playCue}
                onExit={onExit}
                onRoundComplete={onRoundComplete}
              />
            )}
            {showLoading && (
              <Animated.View
                style={[StyleSheet.absoluteFill, { opacity: fade }]}
                pointerEvents={gameReady ? "none" : "auto"}
              >
                <NesGolfLoadingScreen
                  progress={progress}
                  label={label}
                  width={size.w}
                  height={size.h}
                  savedRound={savedRound}
                />
              </Animated.View>
            )}
          </Reanimated.View>
        </Reanimated.View>
      )}
    </View>
  );
}

// ---- Hook (exact same shape as Snake / Pac-Man / Space Invaders) ----------
export function useNesGolfEasterEgg(options: UseNesGolfOptions = {}) {
  const [session, setSession] = useState<{
    id: number;
    origin: Rect | null;
  } | null>(null);
  const activeRef = useRef(false);
  const idRef = useRef(0);
  const resolveRef = useRef<((completed: boolean) => void) | null>(null);
  const onFinishedRef = useRef<(() => void) | undefined>(undefined);
  const onRoundCompleteRef = useRef(options.onRoundComplete);
  onRoundCompleteRef.current = options.onRoundComplete;
  const audioRef = useRef(options.audio);
  audioRef.current = options.audio;

  const finish = useCallback((completed: boolean) => {
    if (!activeRef.current) return;
    activeRef.current = false;
    setSession(null);
    const resolve = resolveRef.current;
    const onFinished = onFinishedRef.current;
    resolveRef.current = null;
    onFinishedRef.current = undefined;
    onFinished?.();
    resolve?.(completed);
  }, []);

  /** Resolves `true` once the player exits Golf, `false` if cancelled / not started. */
  const start = useCallback(
    async (
      rowRef: RowRef,
      canvasRef: RowRef,
      opts?: NesGolfStartOptions,
    ): Promise<boolean> => {
      if (activeRef.current) return false;
      activeRef.current = true;
      onFinishedRef.current = opts?.onFinished;

      const origin = await measureRowInCanvas(rowRef, canvasRef);
      if (!activeRef.current) return false;

      return new Promise<boolean>((resolve) => {
        resolveRef.current = resolve;
        setSession({ id: ++idRef.current, origin });
      });
    },
    [],
  );

  const cancel = useCallback(() => finish(false), [finish]);
  const handleExit = useCallback(() => finish(true), [finish]);
  const handleRoundComplete = useCallback((summary: NesGolfRoundSummary) => {
    onRoundCompleteRef.current?.(summary);
  }, []);

  const overlayLayer = session ? (
    <NesGolfOverlay
      key={session.id}
      origin={session.origin}
      customAudio={audioRef.current}
      onExit={handleExit}
      onRoundComplete={handleRoundComplete}
    />
  ) : null;

  return { start, cancel, active: session !== null, overlayLayer };
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 9999,
    elevation: 9999,
  },
});
