import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { StyleSheet, View } from "react-native";
import type { AudioSource } from "expo-audio";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { ensureAppAudioMode, useAudioCuePool } from "../common-audio-cue-pool";

export type LightningPowerCutFlickerStep = {
  /** Visible brightness of the underlying interface: 0 = black, 1 = fully visible. */
  brightness: number;
  /** Portion of the complete recovery sound duration. All ratios should sum to 1. */
  durationRatio: number;
};

export type LightningPowerCutConfig = {
  enabled: boolean;
  /** Probability per lightning activation. Use 1 while testing. */
  chance: number;

  shortCircuitStartDelayMs: number;
  shortCircuitStartOffsetMs: number;
  shortCircuitClipDurationMs: number;
  /** Starts blackout.mp3 this long before the short-circuit clip's playable end. */
  shortCircuitToBlackoutOverlapMs: number;

  blackoutStartOffsetMs: number;
  blackoutClipDurationMs: number;
  /** Fully black should be reached this long before blackout.mp3's playable end. */
  darkBeforeBlackoutAudioEndsMs: number;
  darkTransitionMs: number;

  /** Random full-black hold, after the fade to black has completed. */
  blackHoldRangeMs: readonly [number, number];

  recoveryDurationMs: number;
  flickerSteps: readonly LightningPowerCutFlickerStep[];

  shortCircuitVolume: number;
  blackoutVolume: number;
  lightFlickerVolume: number;
};

export type LightningPowerCutAudioSources = {
  shortCircuit: AudioSource | null;
  blackout: AudioSource | null;
  lightFlicker: AudioSource | null;
};

export type LightningPowerCutController = {
  /** Runs the complete short-circuit → blackout → dark hold → relight sequence. */
  run: () => Promise<boolean>;
  /** Explicit cancellation only; normal visual completion does not call this. */
  cancel: () => void;
  isRunning: () => boolean;
  overlayLayer: React.ReactNode;
};

type Timer = ReturnType<typeof setTimeout>;
type PowerCutCue = "shortCircuit" | "blackout" | "lightFlicker";

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function randomBetween(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

export function useLightningPowerCut(
  sources: LightningPowerCutAudioSources,
  config: LightningPowerCutConfig,
): LightningPowerCutController {
  const { getOrCreate, stopAll, isMounted } = useAudioCuePool<PowerCutCue>();

  const [overlayVisible, setOverlayVisible] = useState(false);
  const blackOpacity = useSharedValue(0);

  const activeRef = useRef(false);
  const runIdRef = useRef(0);
  const timersRef = useRef<Map<any, any>>(new Map());

  const blackoutStyle = useAnimatedStyle(() => ({
    opacity: blackOpacity.value,
  }));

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

  const clearWaiters = useCallback(() => {
    timersRef.current.forEach((resolve, timer) => {
      clearTimeout(timer);
      resolve(false);
    });
    timersRef.current.clear();
  }, []);

  const playFromOffset = useCallback(
    async (
      key: PowerCutCue,
      source: AudioSource | null,
      offsetMs: number,
      volume: number,
      runId: number,
    ) => {
      if (!source) return;
      await ensureAppAudioMode();
      if (!isMounted() || runId !== runIdRef.current) return;

      const player = getOrCreate(key, source);
      if (!player) return;

      try {
        player.pause();
        player.volume = clamp01(volume);
        await player.seekTo(Math.max(0, offsetMs) / 1000);
        if (!isMounted() || runId !== runIdRef.current) return;
        player.play();
      } catch (error) {
        // Audio is decorative. A player/seek failure must not block the visuals.
        if (!isMounted() || runId !== runIdRef.current) return;
        try {
          player.volume = clamp01(volume);
          player.play();
        } catch {
          console.warn("[Lightning Power Cut] Audio playback failed.", error);
        }
      }
    },
    [getOrCreate, isMounted],
  );

  const cancel = useCallback(() => {
    if (!activeRef.current && !overlayVisible) {
      stopAll();
      return;
    }

    runIdRef.current += 1;
    clearWaiters();
    cancelAnimation(blackOpacity);
    blackOpacity.value = 0;
    activeRef.current = false;
    setOverlayVisible(false);
    stopAll();
  }, [overlayVisible, clearWaiters, blackOpacity, stopAll]);

  const run = useCallback(async (): Promise<boolean> => {
    if (activeRef.current) return false;

    activeRef.current = true;
    const runId = ++runIdRef.current;
    blackOpacity.value = 0;

    // Lazily warm up only when this event actually triggers (never on mount)
    getOrCreate("shortCircuit", sources.shortCircuit);
    getOrCreate("blackout", sources.blackout);
    getOrCreate("lightFlicker", sources.lightFlicker);

    try {
      // Phase 1: electrical short-circuit.
      const started = await waitFor(config.shortCircuitStartDelayMs, runId);
      if (!started || runId !== runIdRef.current) return false;

      await playFromOffset(
        "shortCircuit",
        sources.shortCircuit,
        config.shortCircuitStartOffsetMs,
        config.shortCircuitVolume,
        runId,
      );
      if (runId !== runIdRef.current) return false;

      // Phase 2: overlap blackout recording with the tail of short-circuit.
      const shortCircuitPlayableMs = Math.max(
        0,
        config.shortCircuitClipDurationMs - config.shortCircuitStartOffsetMs,
      );
      const blackoutStartDelay = Math.max(
        0,
        shortCircuitPlayableMs - config.shortCircuitToBlackoutOverlapMs,
      );

      const blackoutStarted = await waitFor(blackoutStartDelay, runId);
      if (!blackoutStarted || runId !== runIdRef.current) return false;

      await playFromOffset(
        "blackout",
        sources.blackout,
        config.blackoutStartOffsetMs,
        config.blackoutVolume,
        runId,
      );
      if (runId !== runIdRef.current) return false;

      // Phase 3: darken just before the blackout sound reaches its end.
      const blackoutPlayableMs = Math.max(
        0,
        config.blackoutClipDurationMs - config.blackoutStartOffsetMs,
      );
      const darkenStartDelay = Math.max(
        0,
        blackoutPlayableMs -
          config.darkBeforeBlackoutAudioEndsMs -
          config.darkTransitionMs,
      );

      const darkenStarted = await waitFor(darkenStartDelay, runId);
      if (!darkenStarted || runId !== runIdRef.current) return false;

      setOverlayVisible(true);
      blackOpacity.value = withTiming(1, {
        duration: config.darkTransitionMs,
        easing: Easing.in(Easing.quad),
      });

      const fullyDark = await waitFor(config.darkTransitionMs, runId);
      if (!fullyDark || runId !== runIdRef.current) return false;

      // Phase 4: hold full black for the configured random range.
      const holdDuration = Math.round(
        randomBetween(config.blackHoldRangeMs[0], config.blackHoldRangeMs[1]),
      );
      const holdFinished = await waitFor(holdDuration, runId);
      if (!holdFinished || runId !== runIdRef.current) return false;

      // Phase 5: start relight audio and visual flicker on the same boundary.
      await playFromOffset(
        "lightFlicker",
        sources.lightFlicker,
        0,
        config.lightFlickerVolume,
        runId,
      );
      if (runId !== runIdRef.current) return false;

      const flickerAnimations = config.flickerSteps.map((step) =>
        withTiming(1 - clamp01(step.brightness), {
          duration: Math.max(
            1,
            Math.round(config.recoveryDurationMs * step.durationRatio),
          ),
          easing: Easing.inOut(Easing.quad),
        }),
      );

      blackOpacity.value = withSequence(...flickerAnimations);

      const recoveryFinished = await waitFor(config.recoveryDurationMs, runId);
      if (!recoveryFinished || runId !== runIdRef.current) return false;

      blackOpacity.value = 0;
      setOverlayVisible(false);
      activeRef.current = false;
      return true;
    } catch (error) {
      console.warn("[Lightning Power Cut] Event failed.", error);
      if (runId === runIdRef.current) {
        clearWaiters();
        cancelAnimation(blackOpacity);
        blackOpacity.value = 0;
        activeRef.current = false;
        setOverlayVisible(false);
        stopAll();
      }
      return false;
    }
  }, [
    blackOpacity,
    config,
    sources.shortCircuit,
    sources.blackout,
    sources.lightFlicker,
    getOrCreate,
    waitFor,
    playFromOffset,
    clearWaiters,
    stopAll,
  ]);

  // Pool handles native remove() + release() on unmount; only clear JS state/timers here.
  useEffect(
    () => () => {
      runIdRef.current += 1;
      clearWaiters();
      cancelAnimation(blackOpacity);
      activeRef.current = false;
    },
    [clearWaiters, blackOpacity],
  );

  const overlayLayer = overlayVisible ? (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFillObject,
        styles.blackoutOverlay,
        blackoutStyle,
      ]}
    />
  ) : null;

  return useMemo(
    () => ({
      run,
      cancel,
      isRunning: () => activeRef.current,
      overlayLayer,
    }),
    [run, cancel, overlayLayer],
  );
}

const styles = StyleSheet.create({
  blackoutOverlay: {
    backgroundColor: "#000000",
    zIndex: 1000,
    elevation: 1000,
  },
});
