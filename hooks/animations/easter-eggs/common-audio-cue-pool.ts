import { useCallback, useEffect, useMemo, useRef } from "react";
import { AppState } from "react-native";
import {
    createAudioPlayer,
    setAudioModeAsync,
    type AudioPlayer,
    type AudioSource,
} from "expo-audio";

let audioModeConfigured = false;

export async function ensureAppAudioMode() {
    if (audioModeConfigured) return;
    try {
        await setAudioModeAsync({
            playsInSilentMode: true,
            interruptionMode: "mixWithOthers",
        });
        audioModeConfigured = true;
    } catch (error) {
        console.warn("[Audio] Could not configure audio mode.", error);
    }
}

export function disposeAudioPlayer(player: AudioPlayer | null | undefined) {
    if (!player) return;
    try {
        player.pause();
    } catch { }
    try {
        // Android requires BOTH remove() and release() to free native AudioTracks
        player.remove();
    } catch { }
    try {
        player.release();
    } catch { }
}

export function useAudioCuePool<K extends string>() {
    const poolRef = useRef(new Map<K, AudioPlayer>());
    const playedRef = useRef(new WeakSet<AudioPlayer>());
    const mountedRef = useRef(true);

    const isMounted = useCallback(() => mountedRef.current, []);

    const get = useCallback((key: K) => poolRef.current.get(key), []);

    const getOrCreate = useCallback(
        (key: K, source: AudioSource | null | undefined): AudioPlayer | null => {
            if (!mountedRef.current || !source) return null;
            const existing = poolRef.current.get(key);
            if (existing) return existing;
            const player = createAudioPlayer(source);
            poolRef.current.set(key, player);
            return player;
        },
        [],
    );

    const stopAll = useCallback(() => {
        poolRef.current.forEach((player) => {
            try {
                player.pause();
                if (playedRef.current.has(player)) {
                    void player.seekTo(0).catch(() => undefined);
                }
            } catch { }
        });
    }, []);

    const releaseAll = useCallback(() => {
        poolRef.current.forEach((player) => disposeAudioPlayer(player));
        poolRef.current.clear();
    }, []);

    const playOneShot = useCallback(
        async (
            key: K,
            source: AudioSource | null | undefined,
            volume = 1,
            loop = false,
        ): Promise<AudioPlayer | null> => {
            await ensureAppAudioMode();
            if (!mountedRef.current) return null;

            const player = getOrCreate(key, source);
            if (!player) return null;

            try {
                if (playedRef.current.has(player)) {
                    player.pause();
                    try {
                        await player.seekTo(0);
                    } catch { }
                    if (!mountedRef.current || poolRef.current.get(key) !== player) {
                        return null;
                    }
                }
                player.loop = loop;
                player.volume = Math.max(0, Math.min(1, volume));
                player.play();
                playedRef.current.add(player);
                return player;
            } catch (error) {
                console.warn(`[Audio] Playback failed for "${key}".`, error);
                disposeAudioPlayer(player);
                poolRef.current.delete(key);
                return null;
            }
        },
        [getOrCreate],
    );

    useEffect(() => {
        mountedRef.current = true;
        const sub = AppState.addEventListener("change", (nextState) => {
            if (nextState !== "active") {
                stopAll();
            }
        });
        return () => {
            mountedRef.current = false;
            sub.remove();
            releaseAll();
        };
    }, [releaseAll, stopAll]);

    return useMemo(
        () => ({ get, getOrCreate, playOneShot, stopAll, releaseAll, isMounted }),
        [get, getOrCreate, playOneShot, stopAll, releaseAll, isMounted],
    );
}