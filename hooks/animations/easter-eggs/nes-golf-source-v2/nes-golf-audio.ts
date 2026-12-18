import { useCallback, useEffect, useRef } from "react";
import type { AudioSource } from "expo-audio";

import { ensureAppAudioMode, useAudioCuePool } from "../common-audio-cue-pool";

export type NesGolfAudioCue =
  | "swingWhoosh"
  | "hitWood"
  | "hitIron"
  | "hitPutt"
  | "bounceTurf"
  | "bunkerSand"
  | "waterSplash"
  | "treeHit"
  | "pinClank"
  | "cupDrop"
  | "crowdClap"
  | "jingleBirdie"
  | "jinglePar"
  | "jingleBogey"
  | "uiTick"
  | "meterClick";

export type NesGolfAudioSources = Partial<Record<NesGolfAudioCue, AudioSource>>;

/**
 * Drop the unzipped `nes-golf-sfx-v2.zip` WAV files (all 16 clips) into:
 *   assets/easter-eggs/nes-golf/sfx/
 * and pass `loadBundledNesGolfAudio()` into `<NesGolfGame audio={...} />`.
 */
export function loadBundledNesGolfAudio(): NesGolfAudioSources {
  return {
    swingWhoosh: require("./sfx/swing_whoosh.wav"),
    hitWood: require("./sfx/hit_wood.wav"),
    hitIron: require("./sfx/hit_iron.wav"),
    hitPutt: require("./sfx/hit_putt.wav"),
    bounceTurf: require("./sfx/bounce_turf.wav"),
    bunkerSand: require("./sfx/bunker_sand.wav"),
    waterSplash: require("./sfx/water_splash.wav"),
    treeHit: require("./sfx/tree_hit.wav"),
    pinClank: require("./sfx/pin_clank.wav"),
    cupDrop: require("./sfx/cup_drop.wav"),
    crowdClap: require("./sfx/crowd_clap.wav"),
    jingleBirdie: require("./sfx/jingle_birdie.wav"),
    jinglePar: require("./sfx/jingle_par.wav"),
    jingleBogey: require("./sfx/jingle_bogey.wav"),
    uiTick: require("./sfx/ui_tick.wav"),
    meterClick: require("./sfx/meter_click.wav"),
  };
}

const CUE_VOLUMES: Record<NesGolfAudioCue, number> = {
  swingWhoosh: 0.65,
  hitWood: 0.85,
  hitIron: 0.8,
  hitPutt: 0.72,
  bounceTurf: 0.45,
  bunkerSand: 0.72,
  waterSplash: 0.78,
  treeHit: 0.78,
  pinClank: 0.88,
  cupDrop: 0.85,
  crowdClap: 0.55,
  jingleBirdie: 0.75,
  jinglePar: 0.68,
  jingleBogey: 0.7,
  uiTick: 0.35,
  meterClick: 0.52,
};

export function useNesGolfAudio(
  sources: NesGolfAudioSources | undefined,
  muted: boolean,
) {
  const pool = useAudioCuePool<NesGolfAudioCue>();
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const sourcesRef = useRef<NesGolfAudioSources>(sources ?? {});
  sourcesRef.current = sources ?? {};

  useEffect(() => {
    let alive = true;
    void ensureAppAudioMode().then(() => {
      if (!alive) return;
      const map = sourcesRef.current;
      (Object.keys(map) as NesGolfAudioCue[]).forEach((cue) => {
        const src = map[cue];
        if (src) pool.getOrCreate(cue, src);
      });
    });
    return () => {
      alive = false;
      pool.releaseAll();
    };
  }, [pool]);

  const play = useCallback(
    (cue: NesGolfAudioCue, volumeScale = 1.0) => {
      if (mutedRef.current) return;
      const src = sourcesRef.current[cue];
      if (!src) return;
      const vol = Math.max(0, Math.min(1, CUE_VOLUMES[cue] * volumeScale));
      void pool.playOneShot(cue, src, vol);
    },
    [pool],
  );

  return { play };
}
