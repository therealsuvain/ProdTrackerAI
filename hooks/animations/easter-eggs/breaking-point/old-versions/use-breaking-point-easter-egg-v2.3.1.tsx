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
  type SkPicture,
} from "@shopify/react-native-skia";
import {
  Easing,
  cancelAnimation,
  runOnJS,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { BREAKING_POINT_TUNING } from "../breaking-point-config-v2.2";
import {
  createFractureModel,
  extendFractureModel,
  type FractureModel,
} from "../fracture-engine-v2.2";
import { createFracturePicture } from "../fracture-skia-renderer-v2.2";
import {
  ShatterRestoreOverlay,
  ShatterSkiaScene,
  useMotherboardImage,
} from "./shatter-skia-layer-v2.3.1";
import {
  SHATTER_TIMING,
  buildShatterPlan,
  type ShatterPlan,
} from "../shatter-topology-v2.3";
import { useBreakingPointAudio } from "../use-breaking-point-audio-v2.3";

type RowRef = React.RefObject<View | null>;
type CanvasRef = React.RefObject<View | null>;
type Rect = { x: number; y: number; width: number; height: number };
type CanvasSize = { width: number; height: number };

type ShatterPhase =
  | "idle"
  | "capturing"
  | "falling"
  | "holding"
  | "reversing"
  | "dissolving";

interface ShatterSession {
  id: number;
  plan: ShatterPlan;
  screenTexture: SkImage;
  crackPicture: SkPicture | null;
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
 * Breaking Point v2.3.1 full 4-phase controller.
 * Pass `theme.background` (e.g. `useBreakingPointEasterEgg(theme.background)`)
 * so captured transparent containers render opaque UI shards with zero motherboard bleed.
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

  const canvasSizeRef = useRef<CanvasSize>({ width: 0, height: 0 });
  const captureTargetRef = useRef<CanvasRef | null>(null);
  const modelRef = useRef<FractureModel | null>(null);
  const stageRef = useRef(0);
  const shatterPhaseRef = useRef<ShatterPhase>("idle");
  const shatterSessionRef = useRef<ShatterSession | null>(null);
  const onFinishedRef = useRef<(() => void) | undefined>(undefined);
  const busyRef = useRef(false);
  const runIdRef = useRef(0);
  const sessionCounterRef = useRef(0);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Single UI-thread progress driver: 0 = intact, 1 = all 13 shards off-screen
  const progress = useSharedValue(0);
  // Start hidden (0); only raised to 1 when a new fall starts, never on reset!
  const bgOpacity = useSharedValue(0);
  const dissolveOpacity = useSharedValue(1);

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
      cancelAnimation(dissolveOpacity);

      // Keep motherboard hidden (0) and progress at 0 BEFORE React unmounts the scene
      // so the motherboard can never flicker back in for a frame during teardown.
      bgOpacity.value = 0;
      progress.value = 0;
      dissolveOpacity.value = 0;

      const prevSession = shatterSessionRef.current;
      shatterSessionRef.current = null;
      safeDisposeImage(prevSession?.screenTexture);

      const finishCb = onFinishedRef.current;
      onFinishedRef.current = undefined;

      busyRef.current = false;
      stageRef.current = 0;
      shatterPhaseRef.current = "idle";
      modelRef.current = null;

      setShowRestoreButton(false);
      setShatterPhase("idle");
      setShatterSession(null);
      setModel(null);

      if (notifyFinished) finishCb?.();
    },
    [clearHoldTimer, progress, bgOpacity, dissolveOpacity],
  );

  const cancel = useCallback(() => resetAll(true), [resetAll]);

  useEffect(() => {
    return () => {
      clearHoldTimer();
      cancelAnimation(progress);
      cancelAnimation(bgOpacity);
      cancelAnimation(dissolveOpacity);
      safeDisposeImage(shatterSessionRef.current?.screenTexture);
    };
  }, [clearHoldTimer, progress, bgOpacity, dissolveOpacity]);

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

  const handleDissolveComplete = useCallback(
    (runId: number) => {
      if (runId !== runIdRef.current) return;
      resetAll(true);
    },
    [resetAll],
  );

  const handleReverseComplete = useCallback(
    (runId: number) => {
      if (runId !== runIdRef.current) return;
      shatterPhaseRef.current = "dissolving";
      setShatterPhase("dissolving");
      dissolveOpacity.value = withTiming(
        0,
        {
          duration: SHATTER_TIMING.dissolveDurationMs,
          easing: Easing.out(Easing.quad),
        },
        (finished) => {
          if (finished) runOnJS(handleDissolveComplete)(runId);
        },
      );
    },
    [dissolveOpacity, handleDissolveComplete],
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
      try {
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

        modelRef.current = nextModel;
        stageRef.current = nextModel.stage;
        setModel(nextModel);
        playSmallCrack();
        options?.onFirstAccepted?.();
        return true;
      } finally {
        if (runId === runIdRef.current) busyRef.current = false;
      }
    },
    [playSmallCrack],
  );

  /** Stage 4: capture live UI once, partition into 13 shards & shatter on the shared <Canvas>. */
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

      try {
        const rawSnapshot = await makeImageFromView(captureTarget);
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

        const plan = buildShatterPlan(currentModel, {
          x: Math.max(0, Math.min(size.width, tapX)),
          y: Math.max(0, Math.min(size.height, tapY)),
        });

        if (runId !== runIdRef.current) {
          safeDisposeImage(rawSnapshot);
          return;
        }

        // Prime UI-thread animation state before swapping into the shared <Canvas>.
        // Note: ShatterSkiaScene hides motherboard at progress === 0 automatically.
        cancelAnimation(progress);
        cancelAnimation(bgOpacity);
        cancelAnimation(dissolveOpacity);
        progress.value = 0;
        bgOpacity.value = 1;
        dissolveOpacity.value = 1;

        const nextSession: ShatterSession = {
          id: ++sessionCounterRef.current,
          plan,
          screenTexture: rawSnapshot,
          crackPicture: pictureRef.current,
        };
        shatterSessionRef.current = nextSession;
        stageRef.current = 4;
        shatterPhaseRef.current = "falling";
        setShatterPhase("falling");
        setShatterSession(nextSession);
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
    [progress, bgOpacity, dissolveOpacity],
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

    playReverseShatter();
    progress.value = withTiming(
      0,
      { duration: SHATTER_TIMING.restoreDurationMs, easing: Easing.linear },
      (finished) => {
        if (finished) {
          // Hide motherboard synchronously on the UI thread the instant shards lock back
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
    (Boolean(picture) || Boolean(shatterSession));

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
        <Canvas pointerEvents="none" style={StyleSheet.absoluteFill}>
          {shatterSession ? (
            <ShatterSkiaScene
              plan={shatterSession.plan}
              screenTexture={shatterSession.screenTexture}
              crackPicture={shatterSession.crackPicture}
              backgroundColor={backgroundColor}
              motherboardImage={motherboardImage}
              progress={progress}
              bgOpacity={bgOpacity}
              dissolveOpacity={dissolveOpacity}
            />
          ) : (
            picture && <Picture picture={picture} />
          )}
        </Canvas>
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
