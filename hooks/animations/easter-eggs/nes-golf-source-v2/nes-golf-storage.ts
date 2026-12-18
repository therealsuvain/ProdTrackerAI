import AsyncStorage from "@react-native-async-storage/async-storage";

import type {
  DifficultyLevel,
  GameMode,
  GolferStyle,
  HoleScoreEntry,
  TerrainType,
  WindState,
} from "./nes-golf-types";

const SAVED_ROUND_KEY = "@prodtracker/nes_golf_saved_round_v1";

export type SavedNesGolfRound = {
  version: 1;
  savedAt: number;
  mode: GameMode;
  difficulty: DifficultyLevel;
  golferStyle: GolferStyle;
  practiceHoleIdx: number;
  queue: number[];
  queuePos: number;
  holeNumber: number;
  shotNumber: number;
  roundScoreToPar: number;
  scores: HoleScoreEntry[];
  ball: {
    x: number;
    y: number;
    lastSafeX: number;
    lastSafeY: number;
    lie: TerrainType;
  };
  wind: WindState;
  clubIdx: number;
  aimRad: number;
  zoomGreen: boolean;
};

let memoryCache: SavedNesGolfRound | null | undefined;

function isValidSavedRound(raw: unknown): raw is SavedNesGolfRound {
  if (!raw || typeof raw !== "object") return false;
  const r = raw as Partial<SavedNesGolfRound>;
  if (r.version !== 1) return false;
  if (!Array.isArray(r.queue) || r.queue.length === 0) return false;
  if (
    typeof r.queuePos !== "number" ||
    r.queuePos < 0 ||
    r.queuePos >= r.queue.length
  ) {
    return false;
  }
  if (!Array.isArray(r.scores) || r.scores.length !== 18) return false;
  if (!r.ball || typeof r.ball.x !== "number" || typeof r.ball.y !== "number") {
    return false;
  }
  if (
    !r.wind ||
    typeof r.wind.speed !== "number" ||
    typeof r.wind.dirRad !== "number"
  ) {
    return false;
  }
  if (
    typeof r.holeNumber !== "number" ||
    typeof r.shotNumber !== "number" ||
    typeof r.roundScoreToPar !== "number" ||
    typeof r.clubIdx !== "number" ||
    typeof r.aimRad !== "number"
  ) {
    return false;
  }
  return true;
}

export async function loadSavedGolfRound(): Promise<SavedNesGolfRound | null> {
  if (memoryCache !== undefined) {
    return memoryCache;
  }
  try {
    const raw = await AsyncStorage.getItem(SAVED_ROUND_KEY);
    if (!raw) {
      memoryCache = null;
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!isValidSavedRound(parsed)) {
      memoryCache = null;
      return null;
    }
    memoryCache = parsed;
    return parsed;
  } catch {
    return memoryCache ?? null;
  }
}

export async function saveGolfRound(round: SavedNesGolfRound): Promise<void> {
  memoryCache = round;
  try {
    await AsyncStorage.setItem(SAVED_ROUND_KEY, JSON.stringify(round));
  } catch {
    // Non-fatal: in-memory cache still lets player resume within this session.
  }
}

export async function clearSavedGolfRound(): Promise<void> {
  memoryCache = null;
  try {
    await AsyncStorage.removeItem(SAVED_ROUND_KEY);
  } catch {
    // Non-fatal
  }
}
