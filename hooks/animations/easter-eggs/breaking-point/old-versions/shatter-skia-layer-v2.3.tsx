import React, { useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  Group,
  Image as SkiaImage,
  Path,
  Skia,
  useImage,
  type SkImage,
  type SkPicture,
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

/** Preloads the static motherboard image into GPU memory before Tap 4. */
export function useMotherboardImage(): SkImage | null {
  return useImage(MOTHERBOARD_SOURCE);
}

/**
 * Composites the captured live UI snapshot + Stage 3 fracture SkPicture once into
 * a single shared SkImage texture reused by all 13 falling shards.
 *
 * Returns `{ texture, ownsTexture }` so temporary snapshots can be safely disposed
 * after reconstruction finishes.
 */
export function bakeCrackedScreenTexture(
  rawSnapshot: SkImage,
  crackPicture: SkPicture | null,
  layoutWidth: number,
  layoutHeight: number,
): { texture: SkImage; disposeRaw: boolean } {
  if (!crackPicture || layoutWidth <= 0 || layoutHeight <= 0) {
    return { texture: rawSnapshot, disposeRaw: false };
  }

  const imgW = rawSnapshot.width();
  const imgH = rawSnapshot.height();
  if (imgW <= 0 || imgH <= 0) {
    return { texture: rawSnapshot, disposeRaw: false };
  }

  try {
    const surface = Skia.Surface.MakeOffscreen(imgW, imgH);
    if (!surface) {
      return { texture: rawSnapshot, disposeRaw: false };
    }
    const canvas = surface.getCanvas();
    canvas.drawImage(rawSnapshot, 0, 0);
    canvas.save();
    canvas.scale(imgW / layoutWidth, imgH / layoutHeight);
    canvas.drawPicture(crackPicture);
    canvas.restore();
    surface.flush();
    const baked = surface.makeImageSnapshot();
    if (!baked) {
      return { texture: rawSnapshot, disposeRaw: false };
    }
    return { texture: baked, disposeRaw: true };
  } catch (error) {
    console.warn("[Breaking Point] Offscreen fracture composite failed; using raw snapshot.", error);
    return { texture: rawSnapshot, disposeRaw: false };
  }
}

/**
 * One GPU-clipped glass fragment animated strictly on the UI thread from the shared
 * `progress` SharedValue (0 = intact, 1 = fallen off-screen).
 * Reversing `progress` from 1 -> 0 replays the exact inverse trajectory automatically.
 */
const ShatterShardNode = React.memo(function ShatterShardNode({
  shard,
  texture,
  width,
  height,
  durationSec,
  progress,
}: {
  shard: ShatterShard;
  texture: SkImage;
  width: number;
  height: number;
  durationSec: number;
  progress: SharedValue<number>;
}) {
  // Capture only plain numeric primitives for Reanimated UI-thread worklets
  const {
    cx,
    cy,
    delay,
    vx,
    ax,
    vy0,
    gravity,
    omega,
    alphaRot,
  } = shard;

  const origin = React.useMemo(() => ({ x: cx, y: cy }), [cx, cy]);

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

  const shadowTransform = useDerivedValue(() => {
    const t = progress.value * durationSec;
    const tau = t > delay ? t - delay : 0;
    if (tau <= 0) {
      return [{ translateX: 0 }, { translateY: 0 }, { rotate: 0 }];
    }
    const tau2 = tau * tau;
    const tx = vx * tau + 0.5 * ax * tau2;
    const ty = vy0 * tau + 0.5 * gravity * tau2;
    const rot = omega * tau + 0.5 * alphaRot * tau2;
    // Shadow separates subtly deeper as the glass lifts away from the motherboard
    const lift = Math.min(1, tau / 0.14);
    return [
      { translateX: tx + 5 * lift },
      { translateY: ty + 10 * lift },
      { rotate: rot },
    ];
  }, [durationSec, delay, vx, ax, vy0, gravity, omega, alphaRot]);

  const detachedAlpha = useDerivedValue(() => {
    const t = progress.value * durationSec;
    const tau = t > delay ? t - delay : 0;
    if (tau <= 0) return 0;
    return Math.min(1, tau / 0.055);
  }, [durationSec, delay]);

  return (
    <>
      {/* Soft cast shadow onto the motherboard once this shard separates */}
      <Group origin={origin} transform={shadowTransform} opacity={detachedAlpha}>
        <Path path={shard.path} color="rgba(0, 0, 0, 0.52)" style="fill" />
      </Group>

      {/* Clipped UI glass fragment + cut-glass bevel rim */}
      <Group origin={origin} transform={shardTransform}>
        <Group clip={shard.path}>
          <SkiaImage
            image={texture}
            x={0}
            y={0}
            width={width}
            height={height}
            fit="fill"
          />
        </Group>

        {/* Glass thickness bevel along the cut perimeter once separated */}
        <Group opacity={detachedAlpha}>
          <Path
            path={shard.path}
            style="stroke"
            strokeWidth={1.15}
            strokeJoin="bevel"
            color="rgba(6, 10, 16, 0.78)"
          />
          <Path
            path={shard.path}
            style="stroke"
            strokeWidth={0.55}
            strokeJoin="bevel"
            color="rgba(235, 246, 255, 0.72)"
          />
        </Group>
      </Group>
    </>
  );
});

export interface ShatterSkiaSceneProps {
  plan: ShatterPlan;
  screenTexture: SkImage;
  motherboardImage: SkImage | null;
  progress: SharedValue<number>;
  bgOpacity: SharedValue<number>;
  dissolveOpacity: SharedValue<number>;
}

/**
 * Renders inside the hook's single shared Skia <Canvas>:
 * 1) Static motherboard backdrop
 * 2) 13 clipped glass fragments sharing one captured UI texture
 * 3) Seam-free intact cover strictly at progress === 0 (and during final crack dissolve)
 */
export const ShatterSkiaScene = React.memo(function ShatterSkiaScene({
  plan,
  screenTexture,
  motherboardImage,
  progress,
  bgOpacity,
  dissolveOpacity,
}: ShatterSkiaSceneProps) {
  const { width, height, durationSec, shards } = plan;

  // Eliminates any sub-pixel anti-aliasing seam on frame 0 and during post-reassembly dissolve
  const intactOpacity = useDerivedValue(() => {
    return progress.value <= 0.0005 ? dissolveOpacity.value : 0;
  });

  const shardsOpacity = useDerivedValue(() => {
    return progress.value > 0.0005 ? dissolveOpacity.value : 0;
  });

  return (
    <>
      {motherboardImage && (
        <Group opacity={bgOpacity}>
          <SkiaImage
            image={motherboardImage}
            x={0}
            y={0}
            width={width}
            height={height}
            fit="cover"
          />
        </Group>
      )}

      <Group opacity={shardsOpacity}>
        {shards.map((shard) => (
          <ShatterShardNode
            key={shard.id}
            shard={shard}
            texture={screenTexture}
            width={width}
            height={height}
            durationSec={durationSec}
            progress={progress}
          />
        ))}
      </Group>

      <Group opacity={intactOpacity}>
        <SkiaImage
          image={screenTexture}
          x={0}
          y={0}
          width={width}
          height={height}
          fit="fill"
        />
      </Group>
    </>
  );
});

/**
 * Minimal glassmorphic Restore Screen CTA shown over the matte-black battery zone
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
    backgroundColor: "rgba(18, 22, 28, 0.86)",
    borderWidth: 1,
    borderColor: "rgba(220, 236, 255, 0.34)",
    alignItems: "center",
    shadowColor: "#000000",
    shadowOpacity: 0.55,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 10,
  },
  restoreButtonPressed: {
    backgroundColor: "rgba(32, 40, 50, 0.94)",
    transform: [{ scale: 0.97 }],
  },
  restoreLabel: {
    color: "#F3F8FF",
    fontSize: 16,
    fontWeight: "700",
    letterSpacing: 0.4,
  },
  restoreSub: {
    color: "rgba(210, 226, 245, 0.72)",
    fontSize: 11,
    marginTop: 2,
    letterSpacing: 0.3,
  },
});
