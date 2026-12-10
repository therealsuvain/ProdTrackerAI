import React, { useEffect, useMemo } from "react";
import { PixelRatio, Pressable, StyleSheet, Text, View } from "react-native";
import {
  Group,
  Image as SkiaImage,
  Path,
  Rect,
  Skia,
  useImage,
  type SkImage,
  type SkPicture,
  type Transforms3d,
} from "@shopify/react-native-skia";
import Reanimated, {
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import type { ShatterPlan, ShatterShard } from "./shatter-topology-v2.3";

const MOTHERBOARD_SOURCE = require("@/assets/easter-eggs/breaking-point/motherboard.jpg");
const SHADOW_OFFSET: Transforms3d = [{ translateX: 5 }, { translateY: 10 }];

/** Preloads the static motherboard image into GPU memory before Tap 4. */
export function useMotherboardImage(): SkImage | null {
  return useImage(MOTHERBOARD_SOURCE);
}

/**
 * Rasterizes the complex ~500-stroke Stage 3 SkPicture ONCE into a single
 * thread-safe CPU-backed SkImage so all 13 falling shards sample a fast GPU
 * texture quad instead of re-tessellating thousands of vector strokes per frame.
 */
export function rasterizeCrackPicture(
  crackPicture: SkPicture | null,
  layoutWidth: number,
  layoutHeight: number,
): SkImage | null {
  if (!crackPicture || layoutWidth <= 0 || layoutHeight <= 0) return null;

  // Cap raster density at 2x: crisp on high-DPI OLEDs while keeping upload & sampling fast
  const scale = Math.min(PixelRatio.get(), 2);
  const pxW = Math.max(1, Math.round(layoutWidth * scale));
  const pxH = Math.max(1, Math.round(layoutHeight * scale));

  try {
    let surface = Skia.Surface.Make(pxW, pxH);
    let fromOffscreen = false;
    if (!surface) {
      surface = Skia.Surface.MakeOffscreen(pxW, pxH);
      fromOffscreen = true;
    }
    if (!surface) return null;

    const canvas = surface.getCanvas();
    canvas.clear(Skia.Color("rgba(0, 0, 0, 0)"));
    canvas.save();
    canvas.scale(scale, scale);
    canvas.drawPicture(crackPicture);
    canvas.restore();
    surface.flush();

    const snapshot = surface.makeImageSnapshot();
    if (!snapshot) return null;

    if (fromOffscreen) {
      const nonTex = (
        snapshot as SkImage & { makeNonTextureImage?: () => SkImage | null }
      ).makeNonTextureImage?.();
      return nonTex ?? snapshot;
    }
    return snapshot;
  } catch (error) {
    console.warn("[Breaking Point] Crack picture rasterization failed.", error);
    return null;
  }
}

/**
 * One GPU-clipped glass fragment animated strictly on the UI thread from the shared
 * `progress` SharedValue (0 = intact, 1 = fallen off-screen).
 *
 * Performance architecture:
 * - Zero `<Picture>` vector re-rasterization per frame (samples pre-baked `crackImage`)
 * - Zero `<Group opacity={...}>` offscreen `saveLayer` FBO allocations (all opacities on leaves)
 * - Shares one `shardTransform` derived value between the fragment and its cast shadow
 * - Reversing `progress` from 1 -> 0 replays the exact inverse trajectory automatically
 */
const ShatterShardNode = React.memo(function ShatterShardNode({
  shard,
  texture,
  crackImage,
  crackOpacity,
  backgroundColor,
  width,
  height,
  durationSec,
  progress,
}: {
  shard: ShatterShard;
  texture: SkImage;
  crackImage: SkImage | null;
  crackOpacity: SharedValue<number>;
  backgroundColor: string;
  width: number;
  height: number;
  durationSec: number;
  progress: SharedValue<number>;
}) {
  // Capture only plain numeric primitives for Reanimated UI-thread worklets
  const { cx, cy, delay, vx, ax, vy0, gravity, omega, alphaRot } = shard;

  const origin = useMemo(() => ({ x: cx, y: cy }), [cx, cy]);

  // Tight bounding rect for the opaque backing fill inside this shard's clip
  const bounds = useMemo(() => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of shard.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    return {
      x: Math.max(0, minX - 1),
      y: Math.max(0, minY - 1),
      w: Math.min(width, maxX - minX + 2),
      h: Math.min(height, maxY - minY + 2),
    };
  }, [shard.points, width, height]);

  const shardTransform = useDerivedValue(() => {
    const t = progress.value * durationSec;
    const tau = t > delay ? t - delay : 0;
    if (tau <= 0) {
      return [{ translateX: 0 }, { translateY: 0 }, { rotate: 0 }];
    }
    const tau2 = tau * tau;
    const tx = vx * tau + 0.5 * ax * tau2;
    const ty = vy0 * tau + 0.5 * gravity * tau2;
    const rot = omega * tau + 0.5 * alphaRot * tau2;
    return [{ translateX: tx }, { translateY: ty }, { rotate: rot }];
  }, [durationSec, delay, vx, ax, vy0, gravity, omega, alphaRot]);

  const detachedAlpha = useDerivedValue(() => {
    const t = progress.value * durationSec;
    const tau = t > delay ? t - delay : 0;
    if (tau <= 0) return 0;
    return Math.min(1, tau / 0.055);
  }, [durationSec, delay]);

  return (
    <>
      {/* Cast shadow sharing shardTransform + leaf opacity (zero saveLayer FBO) */}
      <Group transform={SHADOW_OFFSET}>
        <Group origin={origin} transform={shardTransform}>
          <Path
            path={shard.path}
            color="rgba(0, 0, 0, 0.52)"
            style="fill"
            opacity={detachedAlpha}
          />
        </Group>
      </Group>

      {/* Opaque clipped UI shard + pre-rasterized cracks + cut-glass bevel rim */}
      <Group origin={origin} transform={shardTransform}>
        <Group clip={shard.path}>
          <Rect
            x={bounds.x}
            y={bounds.y}
            width={bounds.w}
            height={bounds.h}
            color={backgroundColor}
          />
          <SkiaImage
            image={texture}
            x={0}
            y={0}
            width={width}
            height={height}
            fit="fill"
          />
          {crackImage && (
            <SkiaImage
              image={crackImage}
              x={0}
              y={0}
              width={width}
              height={height}
              fit="fill"
              opacity={crackOpacity}
            />
          )}
        </Group>

        {/* Glass thickness bevel along the cut perimeter once separated (leaf opacities) */}
        <Path
          path={shard.path}
          style="stroke"
          strokeWidth={1.15}
          strokeJoin="bevel"
          color="rgba(6, 10, 16, 0.80)"
          opacity={detachedAlpha}
        />
        <Path
          path={shard.path}
          style="stroke"
          strokeWidth={0.55}
          strokeJoin="bevel"
          color="rgba(235, 246, 255, 0.72)"
          opacity={detachedAlpha}
        />
      </Group>
    </>
  );
});

export interface ShatterSkiaSceneProps {
  plan: ShatterPlan;
  screenTexture: SkImage;
  crackImage: SkImage | null;
  backgroundColor: string;
  motherboardImage: SkImage | null;
  progress: SharedValue<number>;
  bgOpacity: SharedValue<number>;
  isReversing: SharedValue<number>;
}

/**
 * Renders inside the hook's single shared Skia <Canvas>:
 * 1) Static motherboard backdrop (strictly hidden at progress === 0 and faded cleanly
 *    right before reverse lock-in so zero motherboard flicker can occur).
 * 2) 13 opaque clipped UI glass fragments sharing one captured UI SkImage and one
 *    pre-rasterized crack SkImage (zero static cracks over the motherboard, and cracks
 *    smoothly heal away during the final 10% of reconstruction so restored UI is clean).
 */
export const ShatterSkiaScene = React.memo(function ShatterSkiaScene({
  plan,
  screenTexture,
  crackImage,
  backgroundColor,
  motherboardImage,
  progress,
  bgOpacity,
  isReversing,
}: ShatterSkiaSceneProps) {
  const { width, height, durationSec, shards } = plan;

  // Motherboard is never drawn at progress === 0 and hides smoothly as shards lock back
  const effectiveBgOpacity = useDerivedValue(() => {
    const p = progress.value;
    if (p <= 0.0005) return 0;
    if (isReversing.value > 0.5 && p < 0.025) {
      return bgOpacity.value * (p / 0.025);
    }
    return bgOpacity.value;
  });

  // Full cracks during shatter & reverse flight; heal cleanly in the final 10% as shards seat
  /* const crackOpacity = useDerivedValue(() => {
    if (isReversing.value < 0.5) return 1;
    const p = progress.value;
    if (p >= 0.11) return 1;
    return Math.max(0, p / 0.11);
  }); */
  // Full cracks while breaking & falling; completely healed as shards return from off-screen
  const crackOpacity = useDerivedValue<number>(() => {
    return isReversing.value < 0.5 ? 1 : 0;
  });

  return (
    <>
      {motherboardImage && (
        <SkiaImage
          image={motherboardImage}
          x={0}
          y={0}
          width={width}
          height={height}
          fit="cover"
          opacity={effectiveBgOpacity}
        />
      )}

      {shards.map((shard) => (
        <ShatterShardNode
          key={shard.id}
          shard={shard}
          texture={screenTexture}
          crackImage={crackImage}
          crackOpacity={crackOpacity}
          backgroundColor={backgroundColor}
          width={width}
          height={height}
          durationSec={durationSec}
          progress={progress}
        />
      ))}
    </>
  );
});

/**
 * Glassmorphic Restore Screen CTA shown over the matte-black battery zone
 * after the 3-4 second motherboard reveal interval.
 */
export const ShatterRestoreOverlay = React.memo(function ShatterRestoreOverlay({
  visible,
  onRestore,
}: {
  visible: boolean;
  onRestore: () => void;
}) {
  const opacity = useSharedValue(0);
  const translateY = useSharedValue(12);

  useEffect(() => {
    if (visible) {
      opacity.value = withTiming(1, { duration: 300 });
      translateY.value = withTiming(0, { duration: 300 });
    } else {
      opacity.value = 0;
      translateY.value = 12;
    }
  }, [visible, opacity, translateY]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: translateY.value }],
  }));

  if (!visible) return null;

  return (
    <View style={styles.restoreContainer} pointerEvents="box-none">
      <Reanimated.View style={animStyle}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Restore screen"
          onPress={onRestore}
          style={({ pressed }) => [
            styles.restoreButton,
            pressed && styles.restoreButtonPressed,
          ]}
        >
          <Text style={styles.restoreLabel}>Restore Screen</Text>
          <Text style={styles.restoreSub}>Tap to reassemble</Text>
        </Pressable>
      </Reanimated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  restoreContainer: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "flex-end",
    paddingBottom: "22%",
  },
  restoreButton: {
    paddingHorizontal: 28,
    paddingVertical: 14,
    borderRadius: 999,
    backgroundColor: "rgba(22, 27, 35, 0.90)",
    borderWidth: 1,
    borderColor: "rgba(226, 240, 255, 0.42)",
    alignItems: "center",
    shadowColor: "#000000",
    shadowOpacity: 0.65,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 10,
  },
  restoreButtonPressed: {
    backgroundColor: "rgba(38, 46, 58, 0.96)",
    transform: [{ scale: 0.97 }],
  },
  restoreLabel: {
    color: "#F5F9FF",
    fontSize: 16,
    fontWeight: "700",
    letterSpacing: 0.4,
  },
  restoreSub: {
    color: "rgba(218, 232, 248, 0.78)",
    fontSize: 11,
    marginTop: 2,
    letterSpacing: 0.3,
  },
});
