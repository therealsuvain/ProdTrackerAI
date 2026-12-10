import React, { useCallback, useMemo, useRef, useState } from "react";
import { StyleSheet, View, type GestureResponderEvent } from "react-native";
import { Canvas, Picture } from "@shopify/react-native-skia";

import { BREAKING_POINT_TUNING } from "../breaking-point-config-v2.2";
import {
  createFractureModel,
  extendFractureModel,
  type FractureModel,
} from "../fracture-engine-v2.2";
import { createFracturePicture } from "../fracture-skia-renderer-v2.2";
import { useBreakingPointAudio } from "./use-breaking-point-audio-v0";

type RowRef = React.RefObject<View | null>;
type CanvasRef = React.RefObject<View | null>;
type Rect = { x: number; y: number; width: number; height: number };
type CanvasSize = { width: number; height: number };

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
}

export interface BreakingPointEasterEggController {
  /** Initiates Stage 1 impact at the horizontal point touched on the result row. */
  press: (
    rowRef: RowRef,
    canvasRef: CanvasRef,
    normalizedX: number,
    options?: BreakingPointPressOptions,
  ) => Promise<boolean>;
  /** Clears this test sequence. Call when the search modal is dismissed. */
  cancel: () => void;
  /** Full-screen crack layer; intercepts taps anywhere on screen for Stages 2 & 3. */
  overlayLayer: React.ReactNode;
  /** Reserved for the final shatter phase, which is not implemented yet. */
  playShatterSound: () => void;
  stage: number;
}

/**
 * Breaking Point v2.2.1 cumulative laminated tempered-glass fracture controller.
 * - Stage 1 is triggered strictly by pressing the search result row (`press`).
 * - Stages 2 & 3 are triggered by tapping anywhere on the screen via a temporary
 *   full-screen touch-catcher inside `overlayLayer`, which unmounts after Stage 3.
 * - The 4th / final shatter phase remains reserved for a later step.
 */
export function useBreakingPointEasterEgg(): BreakingPointEasterEggController {
  const { playSmallCrack, playShatter } = useBreakingPointAudio();
  const [model, setModel] = useState<FractureModel | null>(null);
  const [canvasSize, setCanvasSize] = useState<CanvasSize>({
    width: 0,
    height: 0,
  });
  const canvasSizeRef = useRef<CanvasSize>({ width: 0, height: 0 });
  const modelRef = useRef<FractureModel | null>(null);
  const stageRef = useRef(0);
  const busyRef = useRef(false);
  const runIdRef = useRef(0);

  const handleCanvasLayout = useCallback((width: number, height: number) => {
    const next = { width, height };
    canvasSizeRef.current = next;
    setCanvasSize((previous) =>
      previous.width === width && previous.height === height ? previous : next,
    );
  }, []);

  /** Stage 1 only: anchored to the tapped position on the search result row. */
  const press = useCallback(
    async (
      rowRef: RowRef,
      canvasRef: CanvasRef,
      normalizedX: number,
      options?: BreakingPointPressOptions,
    ) => {
      if (busyRef.current || stageRef.current >= 1) {
        return false;
      }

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

  /** Stages 2 & 3: anchored directly to any tapped point on the screen. */
  const pressAtPoint = useCallback(
    (x: number, y: number) => {
      if (
        busyRef.current ||
        !modelRef.current ||
        stageRef.current < 1 ||
        stageRef.current >= BREAKING_POINT_TUNING.sequence.maxImpactStages
      ) {
        return;
      }

      const size = canvasSizeRef.current;
      if (size.width <= 0 || size.height <= 0) return;

      const anchor = {
        x: Math.max(0, Math.min(size.width, x)),
        y: Math.max(0, Math.min(size.height, y)),
      };

      const nextModel = extendFractureModel(modelRef.current, anchor);
      modelRef.current = nextModel;
      stageRef.current = nextModel.stage;
      setModel(nextModel);
      playSmallCrack();
    },
    [playSmallCrack],
  );

  const handleScreenTap = useCallback(
    (event: GestureResponderEvent) => {
      const { locationX, locationY } = event.nativeEvent;
      pressAtPoint(locationX, locationY);
    },
    [pressAtPoint],
  );

  const cancel = useCallback(() => {
    runIdRef.current++;
    busyRef.current = false;
    stageRef.current = 0;
    modelRef.current = null;
    setModel(null);
  }, []);

  const picture = useMemo(
    () => (model ? createFracturePicture(model) : null),
    [model],
  );

  const stage = model?.stage ?? 0;
  const awaitingScreenTap =
    stage >= 1 && stage < BREAKING_POINT_TUNING.sequence.maxImpactStages;

  const overlayLayer = (
    <View
      pointerEvents={awaitingScreenTap ? "box-none" : "none"}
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
      {picture && canvasSize.width > 0 && canvasSize.height > 0 && (
        <Canvas pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Picture picture={picture} />
        </Canvas>
      )}
      {awaitingScreenTap && (
        <View
          collapsable={false}
          style={[StyleSheet.absoluteFill, { backgroundColor: "transparent" }]}
          onStartShouldSetResponder={() => true}
          onResponderTerminationRequest={() => false}
          onResponderGrant={handleScreenTap}
        />
      )}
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
