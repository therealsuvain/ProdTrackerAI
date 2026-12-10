// import { AudioSource, useAudioPlayer } from "expo-audio";
// import { useEffect } from "react";

// export const usePlaySound = (
//   source: AudioSource,
//   volume = 1,
//   loop = false,
// ) => {

//   const audioPlayer = useAudioPlayer(source);

//   useEffect(() => {
//     audioPlayer.volume = volume;
//     audioPlayer.loop = loop;
//   }, [volume, loop]);

//   return audioPlayer;
// };
import { useEffect, useMemo, useRef } from "react";
import {
  createAudioPlayer,
  type AudioPlayer,
  type AudioSource,
} from "expo-audio";
import { disposeAudioPlayer, ensureAppAudioMode } from "./animations/easter-eggs/common-audio-cue-pool";


export const usePlaySound = (
  source: AudioSource,
  volume = 1,
  loop = false,
) => {
  const playerRef = useRef<AudioPlayer | null>(null);
  const cfgRef = useRef({ source, volume, loop });
  cfgRef.current = { source, volume, loop };

  useEffect(() => {
    if (!playerRef.current) return;
    playerRef.current.volume = volume;
    playerRef.current.loop = loop;
  }, [volume, loop]);

  useEffect(() => {
    return () => {
      disposeAudioPlayer(playerRef.current);
      playerRef.current = null;
    };
  }, [source]);

  return useMemo(() => {
    const get = () => {
      if (!playerRef.current) {
        void ensureAppAudioMode();
        playerRef.current = createAudioPlayer(cfgRef.current.source);
      }
      playerRef.current.volume = cfgRef.current.volume;
      playerRef.current.loop = cfgRef.current.loop;
      return playerRef.current;
    };

    return {
      play: () => {
        try {
          get().play();
        } catch { }
      },
      pause: () => {
        try {
          playerRef.current?.pause();
        } catch { }
      },
      seekTo: async (seconds: number) => {
        if (seconds === 0 && !playerRef.current) return;
        try {
          await get().seekTo(seconds);
        } catch { }
      },
    };
  }, []);
};