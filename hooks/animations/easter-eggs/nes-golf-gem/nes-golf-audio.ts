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
  | "cupDrop"
  | "jingleBirdie"
  | "jinglePar"
  | "jingleBogey"
  | "uiTick"
  | "meterClick";

export type NesGolfAudioSources = Partial<Record<NesGolfAudioCue, AudioSource>>;

/**
 * Drop the unzipped `nes-golf-sfx.zip` WAV files into:
 *   assets/easter-eggs/nes-golf/sfx/
 * and pass `DEFAULT_NES_GOLF_AUDIO` (or import it) into `<NesGolfGame audio={...} />`.
 *
 * Keeping the `require` map in a helper function ensures the game still compiles
 * cleanly even if you test without audio first.
 */
export function loadBundledNesGolfAudio(): NesGolfAudioSources {
  return {
    swingWhoosh: require("./nes-golf-sfx/swing_whoosh.wav"),
    hitWood: require("./nes-golf-sfx/hit_wood.wav"),
    hitIron: require("./nes-golf-sfx/hit_iron.wav"),
    hitPutt: require("./nes-golf-sfx/hit_putt.wav"),
    bounceTurf: require("./nes-golf-sfx/bounce_turf.wav"),
    bunkerSand: require("./nes-golf-sfx/bunker_sand.wav"),
    waterSplash: require("./nes-golf-sfx/water_splash.wav"),
    treeHit: require("./nes-golf-sfx/tree_hit.wav"),
    cupDrop: require("./nes-golf-sfx/cup_drop.wav"),
    jingleBirdie: require("./nes-golf-sfx/jingle_birdie.wav"),
    jinglePar: require("./nes-golf-sfx/jingle_par.wav"),
    jingleBogey: require("./nes-golf-sfx/jingle_bogey.wav"),
    uiTick: require("./nes-golf-sfx/ui_tick.wav"),
    meterClick: require("./nes-golf-sfx/meter_click.wav"),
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
  cupDrop: 0.85,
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
