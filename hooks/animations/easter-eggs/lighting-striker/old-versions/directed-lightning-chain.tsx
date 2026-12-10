import React, { memo, useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import {
  BlurMask,
  Canvas,
  Group,
  makeImageFromView,
  Image as SkiaImage,
  Path,
  Skia,
  usePathValue,
  type SkImage,
  FillType,
} from "@shopify/react-native-skia";
import {
  cancelAnimation,
  Easing,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import type { RefObject } from "react";

import { LightningCanvas } from "./lightning-canvas";
import type { LightningPoint, LightningStrike } from "./lightning-types";
import { useLightningStrikerAudio } from "./use-lightning-striker-audio-v2";
import type { LightningAudioSources } from "./use-lightning-striker-audio-v2";
import { measureAnimationSurfaces } from "./rain-splash-surface-registry-v2";
import { generateDirectedLightningStrike } from "./directed-lightning/directed-lightning-generator";
import { selectDirectedLightningTargets } from "./directed-lightning-targets";

type CanvasRef = RefObject<View | null>;
type Rect = { x: number; y: number; width: number; height: number };

type BurnScene = {
  image: SkImage;
  x: number;
  y: number;
  width: number;
  height: number;
  impactX: number;
  impactY: number;
};

export type DirectedLightningChainController = {
  start: (firstTargetId: string) => Promise<boolean>;
  cancel: () => void;
  isRunning: () => boolean;
  overlayLayer: React.ReactNode;
};

const LEADER_DURATION_MS = 230;
const RETURN_DURATION_MS = 70;
const BURN_DURATION_MS = 420;
const BETWEEN_STRIKES_MS = 125;
const FIRST_TARGET_ID = "easter-egg:lightning_strike";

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

/**
 * The target's original pixels are captured once, then a rough circular burn
 * front expands from the actual impact coordinate. The clip path is an even-
 * odd rectangle with the consumed region cut out of it.
 */
const BurnedSurfaceCanvas = memo(function BurnedSurfaceCanvas({
  scene,
  progress,
}: {
  scene: BurnScene;
  progress: SharedValue<number>;
}) {
  const { width, height, impactX, impactY } = scene;

  const remainingClip = usePathValue((path) => {
    "worklet";
    path.reset();
    path.addRect(Skia.XYWHRect(0, 0, width, height));

    const p = clamp01(progress.value);
    if (p > 0) {
      const maxRadius = Math.sqrt(
        Math.max(impactX, width - impactX) ** 2 +
          Math.max(impactY, height - impactY) ** 2,
      );
      const radius = maxRadius * 1.18 * Math.pow(p, 0.88);
      for (let index = 0; index < 64; index += 1) {
        const angle = (index / 64) * Math.PI * 2;
        const roughness =
          1 +
          Math.sin(angle * 7 + 0.8) * 0.075 +
          Math.sin(angle * 13 + 1.7) * 0.038 +
          Math.sin(angle * 23 + 0.2) * 0.018;
        const r = radius * roughness;
        const x = impactX + Math.cos(angle) * r;
        const y = impactY + Math.sin(angle) * r;
        if (index === 0) path.moveTo(x, y);
        else path.lineTo(x, y);
      }
      path.close();
    }
    path.setFillType(FillType.EvenOdd);
  }, Skia.Path.Make());

  const burnedRegion = usePathValue((path) => {
    "worklet";
    path.reset();
    const p = clamp01(progress.value);
    if (p <= 0) return;

    const maxRadius = Math.sqrt(
      Math.max(impactX, width - impactX) ** 2 +
        Math.max(impactY, height - impactY) ** 2,
    );
    const radius = maxRadius * 1.18 * Math.pow(p, 0.88);
    for (let index = 0; index < 64; index += 1) {
      const angle = (index / 64) * Math.PI * 2;
      const roughness =
        1 +
        Math.sin(angle * 7 + 0.8) * 0.075 +
        Math.sin(angle * 13 + 1.7) * 0.038 +
        Math.sin(angle * 23 + 0.2) * 0.018;
      const r = radius * roughness;
      const x = impactX + Math.cos(angle) * r;
      const y = impactY + Math.sin(angle) * r;
      if (index === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
    path.close();
  }, Skia.Path.Make());

  const fireFront = usePathValue((path) => {
    "worklet";
    path.reset();
    const p = clamp01(progress.value);
    if (p <= 0) return;

    const maxRadius = Math.sqrt(
      Math.max(impactX, width - impactX) ** 2 +
        Math.max(impactY, height - impactY) ** 2,
    );
    const radius = maxRadius * 1.18 * Math.pow(p, 0.88);
    for (let index = 0; index <= 64; index += 1) {
      const angle = (index / 64) * Math.PI * 2;
      const roughness =
        1 +
        Math.sin(angle * 7 + 0.8) * 0.075 +
        Math.sin(angle * 13 + 1.7) * 0.038 +
        Math.sin(angle * 23 + 0.2) * 0.018;
      const r = radius * roughness;
      const x = impactX + Math.cos(angle) * r;
      const y = impactY + Math.sin(angle) * r;
      if (index === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
  }, Skia.Path.Make());

  return (
    <Canvas style={StyleSheet.absoluteFill}>
      <Group clip={remainingClip}>
        <SkiaImage
          image={scene.image}
          x={0}
          y={0}
          width={width}
          height={height}
          fit="fill"
        />
      </Group>

      <Path path={burnedRegion} color="#160b08" opacity={0.94} />
      <Path path={burnedRegion} color="#5b1d0b" opacity={0.72} />
      <Path
        path={fireFront}
        style="stroke"
        color="#ff3508"
        strokeWidth={17}
        strokeCap="round"
        strokeJoin="round"
        opacity={0.72}
      >
        <BlurMask blur={12} style="normal" />
      </Path>
      <Path
        path={fireFront}
        style="stroke"
        color="#ff8618"
        strokeWidth={9}
        strokeCap="round"
        strokeJoin="round"
      >
        <BlurMask blur={4} style="normal" />
      </Path>
      <Path
        path={fireFront}
        style="stroke"
        color="#ffe078"
        strokeWidth={3.2}
        strokeCap="round"
        strokeJoin="round"
      />
      <Path
        path={fireFront}
        style="stroke"
        color="#fff8df"
        strokeWidth={1.1}
        strokeCap="round"
        strokeJoin="round"
      />
    </Canvas>
  );
});

export function useDirectedLightningChain(
  canvasRef: CanvasRef,
  audioSources: LightningAudioSources = {},
): DirectedLightningChainController {
  const [strike, setStrike] = useState<LightningStrike | null>(null);
  const [burnScene, setBurnScene] = useState<BurnScene | null>(null);

  const activeRef = useRef(false);
  const runIdRef = useRef(0);
  const timersRef = useRef<
    Map<ReturnType<typeof setTimeout>, (finished: boolean) => void>
  >(new Map());
  const hiddenNodesRef = useRef<Set<View>>(new Set());
  const sceneRef = useRef<BurnScene | null>(null);

  const leaderProgress = useSharedValue(0);
  const returnProgress = useSharedValue(0);
  const boltOpacity = useSharedValue(1);
  const flashIntensity = useSharedValue(0);
  const burnProgress = useSharedValue(0);

  const audio = useLightningStrikerAudio(audioSources);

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

  const restoreHiddenTargets = useCallback(() => {
    hiddenNodesRef.current.forEach((node) => setSurfaceOpacity(node, 1));
    hiddenNodesRef.current.clear();
  }, []);

  const disposeScene = useCallback(() => {
    const current = sceneRef.current;
    sceneRef.current = null;
    setBurnScene(null);
    current?.image.dispose();
  }, []);

  const stopAnimations = useCallback(() => {
    cancelAnimation(leaderProgress);
    cancelAnimation(returnProgress);
    cancelAnimation(boltOpacity);
    cancelAnimation(flashIntensity);
    cancelAnimation(burnProgress);
    audio.stopAll();
  }, [
    leaderProgress,
    returnProgress,
    boltOpacity,
    flashIntensity,
    burnProgress,
    audio.stopAll,
  ]);

  const cancel = useCallback(() => {
    if (!activeRef.current && hiddenNodesRef.current.size === 0) return;

    runIdRef.current += 1;
    timersRef.current.forEach((resolve, timer) => {
      clearTimeout(timer);
      resolve(false);
    });
    timersRef.current.clear();
    stopAnimations();
    restoreHiddenTargets();
    disposeScene();
    setStrike(null);
    activeRef.current = false;
  }, [stopAnimations, restoreHiddenTargets, disposeScene]);

  const finish = useCallback(
    (runId: number) => {
      if (runId !== runIdRef.current) return;
      stopAnimations();
      restoreHiddenTargets();
      disposeScene();
      setStrike(null);
      activeRef.current = false;
    },
    [stopAnimations, restoreHiddenTargets, disposeScene],
  );

  const start = useCallback(
    async (firstTargetId: string = FIRST_TARGET_ID) => {
      if (activeRef.current) return false;

      activeRef.current = true;
      const runId = ++runIdRef.current;

      try {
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

        const targets = selectDirectedLightningTargets(surfaces, firstTargetId);
        if (targets.length === 0) {
          activeRef.current = false;
          return false;
        }

        for (const target of targets) {
          if (runId !== runIdRef.current) return false;

          // Re-measure each target immediately before its strike. The registry
          // supplies the chosen point as a position within the original bounds;
          // preserve that relative position if the screen has shifted meanwhile.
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
            duration: LEADER_DURATION_MS,
            easing: Easing.linear,
          });
          const leaderFinished = await waitFor(LEADER_DURATION_MS, runId);
          if (!leaderFinished || runId !== runIdRef.current) return false;

          returnProgress.value = withTiming(1, {
            duration: RETURN_DURATION_MS,
            easing: Easing.out(Easing.quad),
          });
          flashIntensity.value = withTiming(0.9, { duration: 30 });
          audio.playStrike(0, 0.92);
          audio.playThunder(105, 0.62);

          const returnFinished = await waitFor(RETURN_DURATION_MS, runId);
          if (!returnFinished || runId !== runIdRef.current) return false;

          // Re-measure immediately before capture so the burn overlay matches
          // the complete native view, even if a target is partially clipped.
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
          const impact: LightningPoint = {
            x: clamp(strikeImpact.x - x, 0, targetRect.width),
            y: clamp(strikeImpact.y - y, 0, targetRect.height),
          };
          const nextScene: BurnScene = {
            image,
            x,
            y,
            width: targetRect.width,
            height: targetRect.height,
            impactX: impact.x,
            impactY: impact.y,
          };

          sceneRef.current = nextScene;
          setBurnScene(nextScene);
          burnProgress.value = 0;

          // Give the captured pixels one frame to mount above the live target,
          // then hide the source view. This avoids a one-frame blank flash.
          const sceneMounted = await waitFor(16, runId);
          if (!sceneMounted || runId !== runIdRef.current) return false;
          setSurfaceOpacity(target.node, 0);
          hiddenNodesRef.current.add(target.node);
          boltOpacity.value = withTiming(0.18, {
            duration: 120,
            easing: Easing.out(Easing.quad),
          });
          const sourceHidden = await waitFor(16, runId);
          if (!sourceHidden || runId !== runIdRef.current) return false;

          burnProgress.value = withTiming(1, {
            duration: BURN_DURATION_MS,
            easing: Easing.out(Easing.quad),
          });
          const burnFinished = await waitFor(BURN_DURATION_MS, runId);
          if (!burnFinished || runId !== runIdRef.current) return false;

          // Remove the completed snapshot, but keep its original native view
          // hidden until the entire chain concludes.
          sceneRef.current = null;
          setBurnScene(null);
          await waitFor(24, runId);
          image.dispose();
          setStrike(null);

          const nextStrikeDelay = await waitFor(BETWEEN_STRIKES_MS, runId);
          if (!nextStrikeDelay || runId !== runIdRef.current) return false;
        }

        // Let the last scorched gaps register visually before restoring content.
        await waitFor(240, runId);
        if (runId !== runIdRef.current) return false;

        finish(runId);
        return true;
      } catch (error) {
        console.warn("[Directed Lightning] Chain sequence failed.", error);
        if (runId === runIdRef.current) finish(runId);
        return false;
      }
    },
    [
      canvasRef,
      leaderProgress,
      returnProgress,
      boltOpacity,
      flashIntensity,
      burnProgress,
      audio.playStrike,
      audio.playThunder,
      waitFor,
      finish,
    ],
  );

  useEffect(
    () => () => {
      runIdRef.current += 1;
      timersRef.current.forEach((resolve, timer) => {
        clearTimeout(timer);
        resolve(false);
      });
      timersRef.current.clear();
      stopAnimations();
      restoreHiddenTargets();
      sceneRef.current?.image.dispose();
      sceneRef.current = null;
    },
    [stopAnimations, restoreHiddenTargets],
  );

  const overlayLayer =
    strike || burnScene ? (
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFillObject, { zIndex: 160, elevation: 160 }]}
      >
        {strike ? (
          <LightningCanvas
            strike={strike}
            leaderProgress={leaderProgress}
            returnProgress={returnProgress}
            boltOpacity={boltOpacity}
            flashIntensity={flashIntensity}
          />
        ) : null}

        {burnScene ? (
          <View
            style={{
              position: "absolute",
              left: burnScene.x,
              top: burnScene.y,
              width: burnScene.width,
              height: burnScene.height,
            }}
          >
            <BurnedSurfaceCanvas scene={burnScene} progress={burnProgress} />
          </View>
        ) : null}
      </View>
    ) : null;

  return {
    start,
    cancel,
    isRunning: () => activeRef.current,
    overlayLayer,
  };
}
