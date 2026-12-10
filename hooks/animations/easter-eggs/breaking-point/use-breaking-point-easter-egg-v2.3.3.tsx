import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { StyleSheet, View, type GestureResponderEvent } from "react-native";
import {
  Canvas,
  Picture,
  makeImageFromView,
  type SkImage,
} from "@shopify/react-native-skia";
import {
  Easing,
  cancelAnimation,
  runOnJS,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { BREAKING_POINT_TUNING } from "./breaking-point-config-v2.2";
import {
  createFractureModel,
  extendFractureModel,
  type FractureModel,
} from "./fracture-engine-v2.2";
import { createFracturePicture } from "./fracture-skia-renderer-v2.2";
import {
  ShatterRestoreOverlay,
  ShatterSkiaScene,
  rasterizeCrackPicture,
  useMotherboardImage,
} from "./shatter-skia-layer-v2.3.3";
import {
  SHATTER_TIMING,
  buildShatterPlan,
  type ShatterPlan,
} from "./shatter-topology-v2.3";
import { useBreakingPointAudio } from "./use-breaking-point-audio-v2.3";

type RowRef = React.RefObject<View | null>;
type CanvasRef = React.RefObject<View | null>;
type Rect = { x: number; y: number; width: number; height: number };
type CanvasSize = { width: number; height: number };

type ShatterPhase = "idle" | "capturing" | "falling" | "holding" | "reversing";

interface ShatterSession {
  id: number;
  plan: ShatterPlan;
  screenTexture: SkImage;
  crackImage: SkImage | null;
}

function safeDisposeImage(img: SkImage | null | undefined) {
  if (!img) return;
  setTimeout(() => {
    try {
      const disposable = img as SkImage & { dispose?: () => void };
      disposable.dispose?.();
    } catch {
      // Ignore already-disposed native handles
    }
  }, 250);
}

function waitFrames(count = 2): Promise<void> {
  return new Promise((resolve) => {
    let remaining = count;
    const step = () => {
      if (--remaining <= 0) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

function measureRowInCanvas(
  rowRef: RowRef,
  canvasRef: CanvasRef,
): Promise<Rect | null> {
  return new Promise((resolve) => {
    const row = rowRef.current as
      | (View & {
          measureLayout?: (
            relativeTo: View,
            onSuccess: (
              x: number,
              y: number,
              width: number,
              height: number,
            ) => void,
            onFail: () => void,
          ) => void;
        })
      | null;
    const canvas = canvasRef.current;

    if (!row || !canvas || typeof row.measureLayout !== "function") {
      resolve(null);
      return;
    }

    let settled = false;
    let timeout: ReturnType<typeof setTimeout> | null = null;
    const finish = (rect: Rect | null) => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);
      resolve(rect);
    };
    timeout = setTimeout(() => finish(null), 450);

    try {
      row.measureLayout(
        canvas,
        (x, y, width, height) => finish({ x, y, width, height }),
        () => finish(null),
      );
    } catch {
      finish(null);
    }
  });
}

export interface BreakingPointPressOptions {
  /** Called once, on the first accepted impact in the sequence. */
  onFirstAccepted?: () => void;
  /** Called when the full 4-stage sequence finishes restoring (or is cancelled). */
  onFinished?: () => void;
}

export interface BreakingPointEasterEggController {
  /** Initiates Stage 1 impact at the horizontal point touched on the result row. */
  press: (
    rowRef: RowRef,
    canvasRef: CanvasRef,
    normalizedX: number,
    options?: BreakingPointPressOptions,
  ) => Promise<boolean>;
  /** Clears the sequence cleanly (e.g., when the search modal is dismissed). */
  cancel: () => void;
  /** Single shared Skia overlay hosting Stages 1-3 cracks and Stage 4 shatter. */
  overlayLayer: React.ReactNode;
  playShatterSound: () => void;
  /** 0 = idle, 1-3 = cumulative cracks, 4 = full screen shatter / reveal / restore. */
  stage: number;
}

/**
 * Breaking Point v2.3.2 full 4-phase controller.
 * Pass `theme.background` (e.g. `useBreakingPointEasterEgg(theme.background)`)
 * so captured transparent containers render opaque UI shards cleanly.
 */
export function useBreakingPointEasterEgg(
  backgroundColor = "#121212",
): BreakingPointEasterEggController {
  const { playSmallCrack, playShatter, playReverseShatter } =
    useBreakingPointAudio();
  const motherboardImage = useMotherboardImage();

  const [model, setModel] = useState<FractureModel | null>(null);
  const [canvasSize, setCanvasSize] = useState<CanvasSize>({
    width: 0,
    height: 0,
  });
  const [shatterSession, setShatterSession] = useState<ShatterSession | null>(
    null,
  );
  const [shatterPhase, setShatterPhase] = useState<ShatterPhase>("idle");
  const [showRestoreButton, setShowRestoreButton] = useState(false);
  const [warmingCanvas, setWarmingCanvas] = useState(false);

  /* const canvasSizeRef = useRef<CanvasSize>({ width: 0, height: 0 });
  const captureTargetRef = useRef<CanvasRef | null>(null);
  const modelRef = useRef<FractureModel | null>(null); */
  const canvasSizeRef = useRef<CanvasSize>({ width: 0, height: 0 });
  const captureTargetRef = useRef<CanvasRef | null>(null);
  const cleanSnapshotRef = useRef<SkImage | null>(null);
  const modelRef = useRef<FractureModel | null>(null);
  const stageRef = useRef(0);
  const shatterPhaseRef = useRef<ShatterPhase>("idle");
  const shatterSessionRef = useRef<ShatterSession | null>(null);
  const onFinishedRef = useRef<(() => void) | undefined>(undefined);
  const busyRef = useRef(false);
  const runIdRef = useRef(0);
  const sessionCounterRef = useRef(0);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const canvasReadyRef = useRef(false);
  const canvasReadyResolversRef = useRef<(() => void)[]>([]);

  const handleSkiaCanvasLayout = useCallback(() => {
    canvasReadyRef.current = true;
    const resolvers = canvasReadyResolversRef.current;
    canvasReadyResolversRef.current = [];
    resolvers.forEach((resolve) => resolve());
  }, []);

  /* const waitForCanvasReady = useCallback(async () => {
    if (!canvasReadyRef.current) {
      await new Promise<void>((resolve) => {
        canvasReadyResolversRef.current.push(resolve);
      });
    }
    await waitFrames(2);
  }, []); */
  const waitForCanvasReady = useCallback(async () => {
    if (!canvasReadyRef.current) {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(done, 500);
        canvasReadyResolversRef.current.push(done);
      });
    }
    await waitFrames(2);
  }, []);
  // Single UI-thread progress driver: 0 = intact, 1 = all 13 shards off-screen
  const progress = useSharedValue(0);
  const bgOpacity = useSharedValue(0);
  const isReversing = useSharedValue(0);

  const clearHoldTimer = useCallback(() => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }, []);

  const picture = useMemo(
    () => (model ? createFracturePicture(model) : null),
    [model],
  );
  const pictureRef = useRef(picture);
  pictureRef.current = picture;

  const resetAll = useCallback(
    (notifyFinished = false) => {
      runIdRef.current++;
      clearHoldTimer();
      cancelAnimation(progress);
      cancelAnimation(bgOpacity);

      /* // Keep motherboard hidden (0) and progress at 0 BEFORE React unmounts the scene
      bgOpacity.value = 0;
      progress.value = 0;
      isReversing.value = 0; */
      // Keep motherboard hidden (0) and cracks hidden (isReversing = 1) BEFORE React unmounts the scene
      bgOpacity.value = 0;
      progress.value = 0;
      isReversing.value = 1;

      /* const prevSession = shatterSessionRef.current;
      shatterSessionRef.current = null;
      safeDisposeImage(prevSession?.screenTexture);
      safeDisposeImage(prevSession?.crackImage); */

      const prevSession = shatterSessionRef.current;
      shatterSessionRef.current = null;
      safeDisposeImage(prevSession?.screenTexture);
      safeDisposeImage(prevSession?.crackImage);

      const staleClean = cleanSnapshotRef.current;
      cleanSnapshotRef.current = null;
      safeDisposeImage(staleClean);

      const finishCb = onFinishedRef.current;
      onFinishedRef.current = undefined;

      busyRef.current = false;
      canvasReadyRef.current = false;
      canvasReadyResolversRef.current.splice(0).forEach((resolve) => resolve());
      stageRef.current = 0;
      shatterPhaseRef.current = "idle";
      modelRef.current = null;

      setShowRestoreButton(false);
      setShatterPhase("idle");
      setShatterSession(null);
      setModel(null);
      setWarmingCanvas(false);

      if (notifyFinished) finishCb?.();
    },
    [clearHoldTimer, progress, bgOpacity, isReversing],
  );

  const cancel = useCallback(() => resetAll(true), [resetAll]);

  useEffect(() => {
    return () => {
      clearHoldTimer();
      cancelAnimation(progress);
      cancelAnimation(bgOpacity);
      /* safeDisposeImage(shatterSessionRef.current?.screenTexture);
      safeDisposeImage(shatterSessionRef.current?.crackImage); */
      safeDisposeImage(shatterSessionRef.current?.screenTexture);
      safeDisposeImage(shatterSessionRef.current?.crackImage);
      safeDisposeImage(cleanSnapshotRef.current);
      canvasReadyRef.current = false;
      canvasReadyResolversRef.current.splice(0).forEach((resolve) => resolve());
      cleanSnapshotRef.current = null;
    };
  }, [clearHoldTimer, progress, bgOpacity]);

  const handleCanvasLayout = useCallback((width: number, height: number) => {
    const next = { width, height };
    canvasSizeRef.current = next;
    setCanvasSize((previous) =>
      previous.width === width && previous.height === height ? previous : next,
    );
  }, []);

  const handleFallComplete = useCallback(
    (runId: number) => {
      if (runId !== runIdRef.current) return;
      shatterPhaseRef.current = "holding";
      setShatterPhase("holding");
      clearHoldTimer();
      holdTimerRef.current = setTimeout(() => {
        if (runId !== runIdRef.current) return;
        setShowRestoreButton(true);
      }, SHATTER_TIMING.motherboardHoldMs);
    },
    [clearHoldTimer],
  );

  const handleReverseComplete = useCallback(
    (runId: number) => {
      if (runId !== runIdRef.current) return;
      // Cracks already healed to 0% during the final 11% of reassembly and the
      // shards sit flush at (0,0,0), so handing back to live UI is instant & seamless.
      resetAll(true);
    },
    [resetAll],
  );

  // Kick off UI-thread shatter fall once ShatterSkiaScene has painted frame 0
  useEffect(() => {
    if (!shatterSession || shatterPhaseRef.current !== "falling") return;
    const runId = runIdRef.current;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        if (runId !== runIdRef.current) return;
        playShatter();
        progress.value = withTiming(
          1,
          { duration: SHATTER_TIMING.fallDurationMs, easing: Easing.linear },
          (finished) => {
            if (finished) runOnJS(handleFallComplete)(runId);
          },
        );
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [shatterSession, playShatter, progress, handleFallComplete]);

  /** Stage 1 only: anchored to the tapped position on the search result row. */
  const press = useCallback(
    async (
      rowRef: RowRef,
      canvasRef: CanvasRef,
      normalizedX: number,
      options?: BreakingPointPressOptions,
    ) => {
      if (
        busyRef.current ||
        stageRef.current >= 1 ||
        shatterPhaseRef.current !== "idle"
      ) {
        return false;
      }

      captureTargetRef.current = canvasRef;
      onFinishedRef.current = options?.onFinished;
      busyRef.current = true;
      const runId = runIdRef.current;
      /*  try {
        const rowRect = await measureRowInCanvas(rowRef, canvasRef);
        if (runId !== runIdRef.current) return false;

        const size = canvasSizeRef.current;
        if (!rowRect || size.width <= 0 || size.height <= 0) {
          console.warn(
            "[Breaking Point] Could not measure the search row or animation canvas.",
          );
          onFinishedRef.current = undefined;
          return false;
        }

        const anchor = {
          x: rowRect.x + rowRect.width * Math.max(0, Math.min(1, normalizedX)),
          y: rowRect.y + rowRect.height * 0.5,
        };

        const nextModel = createFractureModel(size.width, size.height, anchor);
        if (runId !== runIdRef.current) return false;

        modelRef.current = nextModel; */
      try {
        const initialSize = canvasSizeRef.current;
        if (initialSize.width <= 0 || initialSize.height <= 0) {
          console.warn(
            "[Breaking Point] Animation canvas has not laid out yet.",
          );
          onFinishedRef.current = undefined;
          return false;
        }
        setWarmingCanvas(true);
        await waitForCanvasReady();
        if (runId !== runIdRef.current) return false;
        // Capture clean UI snapshot in parallel with row measurement BEFORE Stage 1 cracks mount
        const [rowRect, cleanSnapshot] = await Promise.all([
          measureRowInCanvas(rowRef, canvasRef),
          makeImageFromView(canvasRef).catch(() => null),
        ]);
        if (runId !== runIdRef.current) {
          safeDisposeImage(cleanSnapshot);
          return false;
        }

        const size = canvasSizeRef.current;
        if (!rowRect || size.width <= 0 || size.height <= 0) {
          console.warn(
            "[Breaking Point] Could not measure the search row or animation canvas.",
          );
          safeDisposeImage(cleanSnapshot);
          onFinishedRef.current = undefined;
          return false;
        }

        const anchor = {
          x: rowRect.x + rowRect.width * Math.max(0, Math.min(1, normalizedX)),
          y: rowRect.y + rowRect.height * 0.5,
        };

        const nextModel = createFractureModel(size.width, size.height, anchor);
        if (runId !== runIdRef.current) {
          safeDisposeImage(cleanSnapshot);
          return false;
        }

        safeDisposeImage(cleanSnapshotRef.current);
        cleanSnapshotRef.current = cleanSnapshot;
        modelRef.current = nextModel;
        stageRef.current = nextModel.stage;
        setModel(nextModel);

        playSmallCrack();
        options?.onFirstAccepted?.();
        return true;
      } finally {
        if (runId === runIdRef.current) {
          setWarmingCanvas(false);
          busyRef.current = false;
          if (!modelRef.current && !shatterSessionRef.current) {
            canvasReadyRef.current = false;
            canvasReadyResolversRef.current
              .splice(0)
              .forEach((resolve) => resolve());
          }
        }
      }
    },
    [playSmallCrack, waitForCanvasReady],
  );

  /** Stage 4: capture UI once, pre-rasterize cracks once, partition into 13 shards & shatter. */
  const triggerShatter = useCallback(
    async (tapX: number, tapY: number) => {
      const currentModel = modelRef.current;
      const captureTarget = captureTargetRef.current;
      const size = canvasSizeRef.current;

      if (
        !currentModel ||
        !captureTarget?.current ||
        size.width <= 0 ||
        size.height <= 0
      ) {
        console.warn(
          "[Breaking Point] Cannot start Phase 4 without capture target.",
        );
        return;
      }

      busyRef.current = true;
      shatterPhaseRef.current = "capturing";
      setShatterPhase("capturing");
      const runId = runIdRef.current;

      /*  try {
        const rawSnapshot = await makeImageFromView(captureTarget);
        if (runId !== runIdRef.current) {
          safeDisposeImage(rawSnapshot);
          return;
        } */
      try {
        // Reuse the pre-crack UI snapshot grabbed on Tap 1 (fallback to live capture if missing)
        let rawSnapshot = cleanSnapshotRef.current;
        cleanSnapshotRef.current = null;
        if (!rawSnapshot) {
          rawSnapshot = await makeImageFromView(captureTarget);
        }
        if (runId !== runIdRef.current) {
          safeDisposeImage(rawSnapshot);
          return;
        }
        if (!rawSnapshot) {
          console.warn("[Breaking Point] Screen snapshot returned null.");
          shatterPhaseRef.current = "idle";
          setShatterPhase("idle");
          return;
        }

        // Rasterize the Stage 3 vector SkPicture ONCE into a single context-safe SkImage
        const crackImage = rasterizeCrackPicture(
          pictureRef.current,
          size.width,
          size.height,
        );

        const plan = buildShatterPlan(currentModel, {
          x: Math.max(0, Math.min(size.width, tapX)),
          y: Math.max(0, Math.min(size.height, tapY)),
        });

        if (runId !== runIdRef.current) {
          safeDisposeImage(rawSnapshot);
          safeDisposeImage(crackImage);
          return;
        }

        cancelAnimation(progress);
        cancelAnimation(bgOpacity);
        progress.value = 0;
        bgOpacity.value = 1;
        isReversing.value = 0;

        const nextSession: ShatterSession = {
          id: ++sessionCounterRef.current,
          plan,
          screenTexture: rawSnapshot,
          crackImage,
        };
        /* shatterSessionRef.current = nextSession;
        stageRef.current = 4;
        shatterPhaseRef.current = "falling";
        setShatterPhase("falling");
        setShatterSession(nextSession); */
        shatterSessionRef.current = nextSession;
        stageRef.current = 4;
        shatterPhaseRef.current = "falling";
        setShatterPhase("falling");
        setShatterSession(nextSession);
        setModel(null);
      } catch (error) {
        console.warn("[Breaking Point] Phase 4 shatter capture failed.", error);
        if (runId === runIdRef.current) {
          shatterPhaseRef.current = "idle";
          setShatterPhase("idle");
        }
      } finally {
        if (runId === runIdRef.current) busyRef.current = false;
      }
    },
    [progress, bgOpacity, isReversing],
  );

  /** Handles taps anywhere on screen for Stages 2, 3, and 4. */
  const handleScreenTap = useCallback(
    (event: GestureResponderEvent) => {
      if (busyRef.current || shatterPhaseRef.current !== "idle") return;
      const currentModel = modelRef.current;
      if (!currentModel) return;

      const { locationX, locationY } = event.nativeEvent;
      const size = canvasSizeRef.current;
      if (size.width <= 0 || size.height <= 0) return;

      const maxCracks = BREAKING_POINT_TUNING.sequence.maxImpactStages;

      if (stageRef.current >= 1 && stageRef.current < maxCracks) {
        const anchor = {
          x: Math.max(0, Math.min(size.width, locationX)),
          y: Math.max(0, Math.min(size.height, locationY)),
        };
        const nextModel = extendFractureModel(currentModel, anchor);
        modelRef.current = nextModel;
        stageRef.current = nextModel.stage;
        setModel(nextModel);
        playSmallCrack();
      } else if (stageRef.current === maxCracks) {
        void triggerShatter(locationX, locationY);
      }
    },
    [playSmallCrack, triggerShatter],
  );

  /** Reverses exact original fragment trajectories & plays reversed shatter audio. */
  const handleRestore = useCallback(() => {
    if (shatterPhaseRef.current !== "holding" || !shatterSessionRef.current) {
      return;
    }
    const runId = runIdRef.current;
    clearHoldTimer();
    setShowRestoreButton(false);
    shatterPhaseRef.current = "reversing";
    setShatterPhase("reversing");

    isReversing.value = 1;
    playReverseShatter();
    progress.value = withTiming(
      0,
      { duration: SHATTER_TIMING.restoreDurationMs, easing: Easing.linear },
      (finished) => {
        if (finished) {
          bgOpacity.value = 0;
          runOnJS(handleReverseComplete)(runId);
        }
      },
    );
  }, [
    clearHoldTimer,
    playReverseShatter,
    progress,
    bgOpacity,
    isReversing,
    handleReverseComplete,
  ]);

  const stage =
    shatterSession || shatterPhase !== "idle" ? 4 : (model?.stage ?? 0);

  const awaitingScreenTap =
    shatterPhase === "idle" &&
    stage >= 1 &&
    stage <= BREAKING_POINT_TUNING.sequence.maxImpactStages;

  const isShatterActive = shatterPhase !== "idle";
  const showCanvas =
    canvasSize.width > 0 &&
    canvasSize.height > 0 &&
    (warmingCanvas || Boolean(picture) || Boolean(shatterSession));

  const overlayLayer = (
    <View
      pointerEvents={
        isShatterActive ? "auto" : awaitingScreenTap ? "box-none" : "none"
      }
      style={[
        StyleSheet.absoluteFill,
        {
          zIndex: 100,
          elevation: 100,
        },
      ]}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        handleCanvasLayout(width, height);
      }}
    >
      {/* Single persistent Skia <Canvas> across Stages 1-4 (zero remount flash) */}
      {showCanvas && (
        <View
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
          onLayout={handleSkiaCanvasLayout}
        >
          <Canvas pointerEvents="none" style={StyleSheet.absoluteFill}>
            {shatterSession ? (
              <ShatterSkiaScene
                plan={shatterSession.plan}
                screenTexture={shatterSession.screenTexture}
                crackImage={shatterSession.crackImage}
                backgroundColor={backgroundColor}
                motherboardImage={motherboardImage}
                progress={progress}
                bgOpacity={bgOpacity}
                isReversing={isReversing}
              />
            ) : (
              picture && <Picture picture={picture} />
            )}
          </Canvas>
        </View>
      )}

      {/* Full-screen tap catcher for Stages 2, 3, and 4 */}
      {awaitingScreenTap && (
        <View
          collapsable={false}
          style={[StyleSheet.absoluteFill, { backgroundColor: "transparent" }]}
          onStartShouldSetResponder={() => true}
          onResponderTerminationRequest={() => false}
          onResponderGrant={handleScreenTap}
        />
      )}

      {/* Post-hold Restore Screen CTA */}
      <ShatterRestoreOverlay
        visible={showRestoreButton}
        onRestore={handleRestore}
      />
    </View>
  );

  return {
    press,
    cancel,
    overlayLayer,
    playShatterSound: playShatter,
    stage,
  };
}
