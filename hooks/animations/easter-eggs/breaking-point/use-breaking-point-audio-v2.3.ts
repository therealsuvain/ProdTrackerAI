import { useCallback, useEffect, useMemo, useRef } from "react";
import { useAudioCuePool } from "../common-audio-cue-pool"; // adjust import path

import { BREAKING_POINT_TUNING } from "./breaking-point-config-v2.2";

const CRACK_SOURCES = [
  require("@/assets/easter-eggs/breaking-point/crack-01.mp3"),
  require("@/assets/easter-eggs/breaking-point/crack-02.mp3"),
  require("@/assets/easter-eggs/breaking-point/crack-03.mp3"),
  require("@/assets/easter-eggs/breaking-point/crack-04.mp3"),
  require("@/assets/easter-eggs/breaking-point/crack-05.mp3"),
] as const;

const SHATTER_SOURCE = require("@/assets/easter-eggs/breaking-point/shatter.mp3");
/**
 * Reversed shatter clip for Phase 4 screen reconstruction.
 * Generate once from shatter.mp3:
 *   ffmpeg -i shatter.mp3 -af areverse shatter-reverse.mp3
 */
const REVERSE_SHATTER_SOURCE = require("@/assets/easter-eggs/breaking-point/shatter-reverse.mp3");
type BreakingPointCue =
  | `crack-${number}`
  | "shatter"
  | "reverseShatter";
/**
 * Keeps all seven short clips loaded while the search screen is mounted, so a
 * tap does not have to create/load a native audio player at playback time.
 * Expo Audio owns player cleanup when this hook's component unmounts.
 */
export function useBreakingPointAudio() {
  /* const crack01 = useAudioPlayer(CRACK_SOURCES[0]);
  const crack02 = useAudioPlayer(CRACK_SOURCES[1]);
  const crack03 = useAudioPlayer(CRACK_SOURCES[2]);
  const crack04 = useAudioPlayer(CRACK_SOURCES[3]);
  const crack05 = useAudioPlayer(CRACK_SOURCES[4]);
  const shatter = useAudioPlayer(SHATTER_SOURCE);
  const reverseShatter = useAudioPlayer(REVERSE_SHATTER_SOURCE);

  const previousCrackIndexRef = useRef(-1);

  useEffect(() => {
    const smallCrackVolume = BREAKING_POINT_TUNING.audio.smallCrackVolume;
    const shatterVolume = BREAKING_POINT_TUNING.audio.shatterVolume;
    crack01.volume = smallCrackVolume;
    crack02.volume = smallCrackVolume;
    crack03.volume = smallCrackVolume;
    crack04.volume = smallCrackVolume;
    crack05.volume = smallCrackVolume;
    shatter.volume = shatterVolume;
    reverseShatter.volume = shatterVolume;
  }, [crack01, crack02, crack03, crack04, crack05, shatter, reverseShatter]);

  const replay = useCallback(async (player: ReturnType<typeof useAudioPlayer>) => {
    try {
      await player.seekTo(0);
      player.play();
    } catch (error) {
      console.warn("[Breaking Point] Audio playback failed.", error);
    }
  }, []);

  const playSmallCrack = useCallback(() => {
    const players = [crack01, crack02, crack03, crack04, crack05] as const;
    let index = Math.floor(Math.random() * players.length);
    // Avoid hearing the same variation twice in a row when possible.
    if (index === previousCrackIndexRef.current) {
      index =
        (index + 1 + Math.floor(Math.random() * (players.length - 1))) %
        players.length;
    }
    previousCrackIndexRef.current = index;
    void replay(players[index]);
  }, [crack01, crack02, crack03, crack04, crack05, replay]);

  const playShatter = useCallback(() => {
    void replay(shatter);
  }, [replay, shatter]);

  const playReverseShatter = useCallback(() => {
    void replay(reverseShatter);
  }, [replay, reverseShatter]);

  return { playSmallCrack, playShatter, playReverseShatter }; */
  const { playOneShot } = useAudioCuePool<BreakingPointCue>();
  const previousCrackIndexRef = useRef(-1);

  const playSmallCrack = useCallback(() => {
    let index = Math.floor(Math.random() * CRACK_SOURCES.length);
    if (index === previousCrackIndexRef.current) {
      index =
        (index + 1 + Math.floor(Math.random() * (CRACK_SOURCES.length - 1))) %
        CRACK_SOURCES.length;
    }
    previousCrackIndexRef.current = index;
    void playOneShot(
      `crack-${index}`,
      CRACK_SOURCES[index],
      BREAKING_POINT_TUNING.audio.smallCrackVolume,
    );
  }, [playOneShot]);

  const playShatter = useCallback(() => {
    void playOneShot(
      "shatter",
      SHATTER_SOURCE,
      BREAKING_POINT_TUNING.audio.shatterVolume,
    );
  }, [playOneShot]);

  const playReverseShatter = useCallback(() => {
    void playOneShot(
      "reverseShatter",
      REVERSE_SHATTER_SOURCE,
      BREAKING_POINT_TUNING.audio.shatterVolume,
    );
  }, [playOneShot]);

  return useMemo(
    () => ({ playSmallCrack, playShatter, playReverseShatter }),
    [playSmallCrack, playShatter, playReverseShatter],
  );
}
