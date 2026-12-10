import React, { useEffect } from "react";
import { Image as ExpoImage, type ImageRef } from "expo-image";
import { PixelRatio, StyleSheet, View } from "react-native";
import Reanimated, {
  Easing,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

// Pre-rendered, seamless-in-motion streak fields (300 white streaks per stage).
const STREAK_SOURCES = [
  require("@/assets/easter-eggs/nuke-backlog-assets/launch-streaks/streaks_stage_1.png"),
  require("@/assets/easter-eggs/nuke-backlog-assets/launch-streaks/streaks_stage_2.png"),
  require("@/assets/easter-eggs/nuke-backlog-assets/launch-streaks/streaks_stage_3.png"),
  require("@/assets/easter-eggs/nuke-backlog-assets/launch-streaks/streaks_stage_4.png"),
] as const;

const ACCELERATION_CYCLES = 9;
const ACCELERATION_DURATION_MS = 7245;
const FASTEST_LOOP_MS = 235;
// Extra constant-speed runway (120 cycles = 28.2s) far exceeds the hold + fade-out,
// so the UI thread never needs a repeat reset or JS bridge callback.
const CONSTANT_RUNWAY_CYCLES = 120;
const CONSTANT_RUNWAY_MS = CONSTANT_RUNWAY_CYCLES * FASTEST_LOOP_MS;

export const NUKE_LAUNCH_STREAK_TUNING = {
  streakCount: 300,
  accelerationDurationMs: ACCELERATION_DURATION_MS,
  fastestLoopMs: FASTEST_LOOP_MS,
  rootFadeInMs: 140,
  linesFadeOutMs: 850,
  whiteWashFadeOutMs: 1100,
  maximumWhiteWashOpacity: 0.24,
} as const;

// Module-level preloaded cache so the 4 full-screen PNGs are already GPU-decoded
// before Stage 1's boost begins (zero mid-boost decode hitches on Android).
let cachedStreakRefs: Array<ImageRef | null> | null = null;
let streakPreloadPromise: Promise<Array<ImageRef | null>> | null = null;

/**
 * Gently pre-decodes the 4 streak PNGs sequentially during liftoff (8 seconds
 * before Stage 1.3 begins) so no full-screen bitmap decodes happen mid-boost.
 */
export function preloadNukeLaunchSpeedStreaks(
  width: number,
  height: number,
): Promise<Array<ImageRef | null>> {
  if (cachedStreakRefs) return Promise.resolve(cachedStreakRefs);
  if (streakPreloadPromise) return streakPreloadPromise;

  const scale = Math.min(PixelRatio.get(), 2);
  const options =
    width > 0 && height > 0
      ? {
          maxWidth: Math.max(1, Math.round(width * scale)),
          maxHeight: Math.max(1, Math.round(height * scale)),
        }
      : undefined;

  streakPreloadPromise = (async () => {
    const refs: Array<ImageRef | null> = [null, null, null, null];
    for (let i = 0; i < STREAK_SOURCES.length; i += 1) {
      try {
        refs[i] = await ExpoImage.loadAsync(STREAK_SOURCES[i], options);
      } catch (error) {
        console.warn(
          `[Nuke My Backlog] Streak stage ${i + 1} preload failed.`,
          error,
        );
        refs[i] = null;
      }
      if (i < STREAK_SOURCES.length - 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 45));
      }
    }
    cachedStreakRefs = refs;
    return refs;
  })();

  return streakPreloadPromise;
}

const STAGE_CURVES: ReadonlyArray<{
  input: readonly number[];
  output: readonly number[];
}> = [
  { input: [0, 0.18, 0.46, 0.72, 1], output: [1, 0.92, 0.48, 0.1, 0] },
  { input: [0, 0.16, 0.38, 0.66, 0.9, 1], output: [0, 0.18, 0.78, 0.92, 0.28, 0] },
  { input: [0, 0.34, 0.56, 0.78, 1], output: [0, 0, 0.56, 0.92, 0.34] },
  { input: [0, 0.58, 0.82, 1], output: [0, 0, 0.42, 1] },
];

const StreakStageLayer = React.memo(function StreakStageLayer({
  stageIndex,
  source,
  width,
  height,
  acceleration,
}: {
  stageIndex: number;
  source: ImageRef | number;
  width: number;
  height: number;
  acceleration: SharedValue<number>;
}) {
  const curve = STAGE_CURVES[stageIndex];

  const animStyle = useAnimatedStyle(() => {
    const a = acceleration.value;
    const op = interpolate(
      a,
      curve.input as unknown as number[],
      curve.output as unknown as number[],
      "clamp",
    );
    return { opacity: op };
  }, [stageIndex]);

  return (
    <Reanimated.View
      pointerEvents="none"
      style={[{ position: "absolute", left: 0, top: 0, width, height }, animStyle]}
    >
      <ExpoImage
        source={source}
        contentFit="fill"
        transition={0}
        cachePolicy="memory"
        style={{ width, height }}
      />
    </Reanimated.View>
  );
});

type Props = {
  active: boolean;
  fadeOut?: boolean;
  width: number;
  height: number;
};

/**
 * UI-thread Reanimated speed-streak field.
 * Replaces bridge-bouncing Animated.sequence + 1ms reset frames with a single
 * continuous `scrollCycles` SharedValue wrapped via modulo in useAnimatedStyle.
 */
export default function NukeLaunchSpeedStreaks({
  active,
  fadeOut = false,
  width,
  height,
}: Props) {
  const acceleration = useSharedValue(0);
  const scrollCycles = useSharedValue(0);
  const rootOpacity = useSharedValue(0);
  const linesOpacity = useSharedValue(1);
  const whiteWashOpacity = useSharedValue(0);

  useEffect(() => {
    cancelAnimation(acceleration);
    cancelAnimation(scrollCycles);
    cancelAnimation(rootOpacity);
    cancelAnimation(linesOpacity);
    cancelAnimation(whiteWashOpacity);

    if (!active || width <= 0 || height <= 0) {
      rootOpacity.value = 0;
      linesOpacity.value = 0;
      whiteWashOpacity.value = 0;
      acceleration.value = 0;
      scrollCycles.value = 0;
      return;
    }

    // Ensure images are cached if caller didn't prewarm earlier
    if (!cachedStreakRefs) {
      void preloadNukeLaunchSpeedStreaks(width, height);
    }

    acceleration.value = 0;
    scrollCycles.value = 0;
    rootOpacity.value = 0;
    linesOpacity.value = 1;
    whiteWashOpacity.value = 0;

    rootOpacity.value = withTiming(1, {
      duration: NUKE_LAUNCH_STREAK_TUNING.rootFadeInMs,
      easing: Easing.out(Easing.quad),
    });

    acceleration.value = withTiming(1, {
      duration: ACCELERATION_DURATION_MS,
      easing: Easing.linear,
    });

    whiteWashOpacity.value = withTiming(
      NUKE_LAUNCH_STREAK_TUNING.maximumWhiteWashOpacity,
      {
        duration: ACCELERATION_DURATION_MS,
        easing: Easing.out(Easing.quad),
      },
    );

    // Smooth C1-continuous acceleration (0.52 -> 4.25 screens/sec over 9 cycles in 7245ms)
    // seamlessly handing off into constant 235ms/cycle max speed on the UI thread.
    scrollCycles.value = withSequence(
      withTiming(ACCELERATION_CYCLES, {
        duration: ACCELERATION_DURATION_MS,
        easing: Easing.bezier(0.72, 0.3, 0.88, 0.59),
      }),
      withTiming(ACCELERATION_CYCLES + CONSTANT_RUNWAY_CYCLES, {
        duration: CONSTANT_RUNWAY_MS,
        easing: Easing.linear,
      }),
    );

    return () => {
      cancelAnimation(acceleration);
      cancelAnimation(scrollCycles);
      cancelAnimation(rootOpacity);
      cancelAnimation(linesOpacity);
      cancelAnimation(whiteWashOpacity);
    };
  }, [
    active,
    width,
    height,
    acceleration,
    scrollCycles,
    rootOpacity,
    linesOpacity,
    whiteWashOpacity,
  ]);

  useEffect(() => {
    if (!active || !fadeOut) return;
    linesOpacity.value = withTiming(0, {
      duration: NUKE_LAUNCH_STREAK_TUNING.linesFadeOutMs,
      easing: Easing.out(Easing.quad),
    });
    whiteWashOpacity.value = withTiming(0, {
      duration: NUKE_LAUNCH_STREAK_TUNING.whiteWashFadeOutMs,
      easing: Easing.out(Easing.quad),
    });
  }, [active, fadeOut, linesOpacity, whiteWashOpacity]);

  const rootStyle = useAnimatedStyle(() => ({
    opacity: rootOpacity.value,
  }));

  const washStyle = useAnimatedStyle(() => ({
    opacity: whiteWashOpacity.value,
  }));

  const linesStyle = useAnimatedStyle(() => ({
    opacity: linesOpacity.value,
  }));

  const fieldStyle = useAnimatedStyle(() => {
    const frac = scrollCycles.value - Math.floor(scrollCycles.value);
    return {
      transform: [{ translateY: (frac - 1) * height }],
    };
  }, [height]);

  if (!active || width <= 0 || height <= 0) return null;

  const sources = STREAK_SOURCES.map(
    (fallback, idx) => cachedStreakRefs?.[idx] ?? fallback,
  );

  const renderTile = (tileKey: string, tileTop: number) => (
    <View
      key={tileKey}
      pointerEvents="none"
      style={{ position: "absolute", left: 0, top: tileTop, width, height }}
    >
      {sources.map((src, index) => (
        <StreakStageLayer
          key={`${tileKey}-stage-${index}`}
          stageIndex={index}
          source={src}
          width={width}
          height={height}
          acceleration={acceleration}
        />
      ))}
    </View>
  );

  return (
    <Reanimated.View
      pointerEvents="none"
      accessible={false}
      style={[StyleSheet.absoluteFillObject, styles.root, rootStyle]}
    >
      <Reanimated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFillObject,
          { backgroundColor: "#F8FCFF" },
          washStyle,
        ]}
      />
      <Reanimated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFillObject, linesStyle]}
      >
        <Reanimated.View
          pointerEvents="none"
          style={[
            {
              position: "absolute",
              left: 0,
              top: 0,
              width,
              height: height * 2,
            },
            fieldStyle,
          ]}
        >
          {renderTile("tile-a", 0)}
          {renderTile("tile-b", height)}
        </Reanimated.View>
      </Reanimated.View>
    </Reanimated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    overflow: "hidden",
    zIndex: 0,
  },
});
