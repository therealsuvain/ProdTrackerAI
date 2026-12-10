// import { useCallback, useEffect, useMemo, useRef } from "react";
// import { useAudioPlayer, type AudioSource } from "expo-audio";
// import { useAudioCuePool } from "../common-audio-cue-pool";

// export type LightningAudioSources = {
//   /** Sharp electrical crack / strike transient. */
//   strike?: AudioSource | null;
//   /** Lower, delayed thunder rumble. */
//   thunder?: AudioSource | null;
// };

// /**
//  * Audio is optional until final recordings are selected. Pass static Metro
//  * require() values when the assets are ready; null sources safely remain silent.
//  */
// export function useLightningStrikerAudio(sources: LightningAudioSources = {}) {
//   const strikeSource = sources.strike ?? null;
//   const thunderSource = sources.thunder ?? null;
//   const {getOrCreate} = useAudioCuePool();
//   const strikePlayer = getOrCreate('a',strikeSource);
//   const thunderPlayer = getOrCreate('b',thunderSource);
//   const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

//   const schedule = useCallback(
//     (
//       player: typeof strikePlayer,
//       source: AudioSource | null,
//       delayMs: number,
//       volume: number,
//     ) => {
//       if (!source) return;

//       const timer = setTimeout(() => {
//         timersRef.current.delete(timer);
//         try {
//           player.volume = Math.max(0, Math.min(1, volume));
//           void player.seekTo(0).then(() => player.play()).catch(() => player.play());
//         } catch {
//           // Audio is decorative; a playback failure must not interrupt the egg.
//         }
//       }, Math.max(0, delayMs));

//       timersRef.current.add(timer);
//     },
//     [],
//   );

//   const playStrike = useCallback(
//     (delayMs: number, volume = 0.9) =>
//       schedule(strikePlayer, strikeSource, delayMs, volume),
//     [schedule, strikePlayer, strikeSource],
//   );

//   const playThunder = useCallback(
//     (delayMs: number, volume = 0.65) =>
//       schedule(thunderPlayer, thunderSource, delayMs, volume),
//     [schedule, thunderPlayer, thunderSource],
//   );

//   /**
//    * Returns the latest scheduled end time (relative to now) for both
//    * lightning audio tracks. expo-audio exposes AudioPlayer.duration in seconds.
//    */
//   const getEffectsEndDelayMs = useCallback(
//     (strikeDelayMs: number, thunderDelayMs: number) => {
//       const durationMs = (seconds: number) =>
//         Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0;

//       const strikeEnd = strikeSource
//         ? Math.max(0, strikeDelayMs) + durationMs(strikePlayer.duration)
//         : 0;
//       const thunderEnd = thunderSource
//         ? Math.max(0, thunderDelayMs) + durationMs(thunderPlayer.duration)
//         : 0;

//       return Math.max(strikeEnd, thunderEnd);
//     },
//     [strikePlayer, thunderPlayer, strikeSource, thunderSource],
//   );

//   const stopAll = useCallback(() => {
//     timersRef.current.forEach(clearTimeout);
//     timersRef.current.clear();
//     try {
//       strikePlayer.pause();
//       thunderPlayer.pause();
//       void strikePlayer.seekTo(0).catch(() => undefined);
//       void thunderPlayer.seekTo(0).catch(() => undefined);
//     } catch {
//       // Ignore cleanup errors from players without a loaded source.
//     }
//   }, [strikePlayer, thunderPlayer]);

//   useEffect(() => stopAll, [stopAll]);

//   return useMemo(
//     () => ({ playStrike, playThunder, getEffectsEndDelayMs, stopAll }),
//     [playStrike, playThunder, getEffectsEndDelayMs, stopAll],
//   );
// }

import { useCallback, useEffect, useMemo, useRef } from "react";
import type { AudioSource } from "expo-audio";

import { useAudioCuePool } from "../common-audio-cue-pool"; // adjust import path

export type LightningAudioSources = {
  /** Sharp electrical crack / strike transient. */
  strike?: AudioSource | null;
  /** Lower, delayed thunder rumble. */
  thunder?: AudioSource | null;
};

type LightningCue = "strike" | "thunder";

export function useLightningStrikerAudio(sources: LightningAudioSources = {}) {
  const strikeSource = sources.strike ?? null;
  const thunderSource = sources.thunder ?? null;

  const {
    get,
    getOrCreate,
    playOneShot,
    stopAll: stopPool,
  } = useAudioCuePool<LightningCue>();
  const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  const schedule = useCallback(
    (
      key: LightningCue,
      source: AudioSource | null,
      delayMs: number,
      volume: number,
    ) => {
      if (!source) return;

      // Warm up the player during delayMs so playback starts on time
      getOrCreate(key, source);

      const timer = setTimeout(() => {
        timersRef.current.delete(timer);
        void playOneShot(key, source, volume);
      }, Math.max(0, delayMs));

      timersRef.current.add(timer);
    },
    [getOrCreate, playOneShot],
  );

  const playStrike = useCallback(
    (delayMs: number, volume = 0.9) =>
      schedule("strike", strikeSource, delayMs, volume),
    [schedule, strikeSource],
  );

  const playThunder = useCallback(
    (delayMs: number, volume = 0.65) =>
      schedule("thunder", thunderSource, delayMs, volume),
    [schedule, thunderSource],
  );

  const getEffectsEndDelayMs = useCallback(
    (strikeDelayMs: number, thunderDelayMs: number) => {
      const durationMs = (seconds: number | undefined) =>
        typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0
          ? seconds * 1000
          : 0;

      const strikeEnd = strikeSource
        ? Math.max(0, strikeDelayMs) + durationMs(get("strike")?.duration)
        : 0;
      const thunderEnd = thunderSource
        ? Math.max(0, thunderDelayMs) + durationMs(get("thunder")?.duration)
        : 0;

      return Math.max(strikeEnd, thunderEnd);
    },
    [get, strikeSource, thunderSource],
  );

  const stopAll = useCallback(() => {
    timersRef.current.forEach(clearTimeout);
    timersRef.current.clear();
    stopPool();
  }, [stopPool]);

  // Pool handles native release on unmount; only clear JS timers here
  useEffect(() => {
    return () => {
      timersRef.current.forEach(clearTimeout);
      timersRef.current.clear();
    };
  }, []);

  return useMemo(
    () => ({ playStrike, playThunder, getEffectsEndDelayMs, stopAll }),
    [playStrike, playThunder, getEffectsEndDelayMs, stopAll],
  );
}