import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  BackHandler,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Canvas, Picture, Skia, type SkPicture } from "@shopify/react-native-skia";
import { useSharedValue } from "react-native-reanimated";

import {
  COURSE_H,
  COURSE_W,
  DIFFICULTY_PRESETS,
  NES_PALETTE,
  type BallState,
  type DifficultyLevel,
  type GameMode,
  type GolferReactionKind,
  type GolferReactionState,
  type GolferStyle,
  type HoleScoreEntry,
  type Particle,
  type ShotBanner,
  type SwingMeterState,
  type SwingPhase,
  type WindState,
} from "./nes-golf-types";
import { CLUBS, getClubByIndex, recommendClubIndex } from "./nes-golf-clubs";
import {
  COURSE_TOTAL_PAR,
  NES_GOLF_COURSE,
  sampleTerrainAt,
  worldDistYards,
} from "./nes-golf-courses";
import {
  aimAngleToTarget,
  createInitialBall,
  formatRelativeScore,
  formatScoreName,
  generateHoleWind,
  launchBallShot,
  stepBallPhysics,
  stepParticles,
} from "./nes-golf-physics";
import {
  bakeGreenZoomPicture,
  bakeHoleMapPicture,
  computeGreenZoomBounds,
  computeNesGolfLayout,
  createGolfRendererResources,
  renderNesGolfFrame,
  type GreenZoomBounds,
  type NesGolfLayout,
} from "./nes-golf-renderer";
import {
  useNesGolfAudio,
  type NesGolfAudioCue,
  type NesGolfAudioSources,
} from "./nes-golf-audio";
import {
  clearSavedGolfRound,
  loadSavedGolfRound,
  saveGolfRound,
  type SavedNesGolfRound,
} from "./nes-golf-storage";

export type NesGolfRoundSummary = {
  mode: GameMode;
  difficulty: DifficultyLevel;
  totalStrokes: number;
  totalPar: number;
  scoreToPar: number;
  holesPlayed: number;
};

export type PrebakedHoleMapCache = {
  holeNumber: number;
  w: number;
  h: number;
  mapPicture: SkPicture;
  greenPicture: SkPicture;
  greenBounds: GreenZoomBounds;
};

export type NesGolfGameViewProps = {
  onExit: () => void;
  /** Used only when `externalPlayCue` is not supplied (standalone mode). */
  audio?: NesGolfAudioSources;
  /** Shared audio player pre-warmed by `useNesGolfEasterEgg`. */
  externalPlayCue?: (cue: NesGolfAudioCue, volumeScale?: number) => void;
  /** Pre-loaded saved round from the loading screen. */
  initialSavedRound?: SavedNesGolfRound | null;
  /** Pre-baked hole map from the loading screen to eliminate first-frame hitch. */
  prebakedMap?: PrebakedHoleMapCache | null;
  /** True when mounted inside GlobalSearchScreen's SafeAreaView overlayLayer. */
  embedded?: boolean;
  /** Enables hardware Back handling once the loading screen fades away. */
  controlsActive?: boolean;
  onRoundComplete?: (summary: NesGolfRoundSummary) => void;
};

export type NesGolfGameProps = {
  visible: boolean;
  onClose: () => void;
  audio?: NesGolfAudioSources;
  onRoundComplete?: (summary: NesGolfRoundSummary) => void;
};

type ScreenState = "title" | "playing" | "roundOver";

function getHoleRangeForMode(
  mode: GameMode,
  practiceHoleIdx: number,
): number[] {
  if (mode === "front9") return [0, 1, 2, 3, 4, 5, 6, 7, 8];
  if (mode === "back9") return [9, 10, 11, 12, 13, 14, 15, 16, 17];
  if (mode === "practice") return [practiceHoleIdx];
  return Array.from({ length: 18 }, (_, i) => i);
}

function formatModeShort(mode: GameMode): string {
  if (mode === "front9") return "FRONT 9";
  if (mode === "back9") return "BACK 9";
  if (mode === "practice") return "PRACTICE";
  return "18 HOLES";
}

const ReturnConfirmOverlay = memo(function ReturnConfirmOverlay({
  visible,
  holeNumber,
  shotNumber,
  onStay,
  onReturnTitle,
  onExitGame,
}: {
  visible: boolean;
  holeNumber: number;
  shotNumber: number;
  onStay: () => void;
  onReturnTitle: () => void;
  onExitGame: () => void;
}) {
  if (!visible) return null;

  return (
    <View style={styles.overlayBackdrop}>
      <View style={styles.confirmBox}>
        <Text style={styles.confirmTitle}>RETURN TO TITLE?</Text>
        <Text style={styles.confirmSub}>
          HOLE {holeNumber} · SHOT {shotNumber} WILL BE SAVED AUTOMATICALLY SO
          YOU CAN RESUME WHERE YOU LEFT OFF.
        </Text>

        <View style={styles.confirmActions}>
          <Pressable style={styles.nesBtnPrimary} onPress={onStay}>
            <Text style={styles.nesBtnPrimaryText}>KEEP PLAYING</Text>
          </Pressable>
          <Pressable style={styles.nesBtnTitleReturn} onPress={onReturnTitle}>
            <Text style={styles.nesBtnTitleReturnText}>TITLE SCREEN</Text>
          </Pressable>
          <Pressable style={styles.nesBtnDanger} onPress={onExitGame}>
            <Text style={styles.nesBtnDangerText}>EXIT GOLF</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
});

const ScorecardModal = memo(function ScorecardModal({
  visible,
  scores,
  currentHoleNumber,
  difficulty,
  isRoundOver,
  onClose,
  onRestart,
  onBackToTitle,
}: {
  visible: boolean;
  scores: readonly HoleScoreEntry[];
  currentHoleNumber: number;
  difficulty: DifficultyLevel;
  isRoundOver: boolean;
  onClose: () => void;
  onRestart: () => void;
  onBackToTitle: () => void;
}) {
  if (!visible) return null;

  const front9 = scores.slice(0, 9);
  const back9 = scores.slice(9, 18);

  const sumPar = (list: readonly HoleScoreEntry[]) =>
    list.reduce((a, b) => a + b.par, 0);
  const sumStrokes = (list: readonly HoleScoreEntry[]) => {
    let total = 0;
    let any = false;
    for (let i = 0; i < list.length; i += 1) {
      if (list[i].strokes !== null) {
        total += list[i].strokes as number;
        any = true;
      }
    }
    return any ? total : null;
  };

  let playedStrokes = 0;
  let playedPar = 0;
  for (let i = 0; i < scores.length; i += 1) {
    if (scores[i].strokes !== null) {
      playedStrokes += scores[i].strokes as number;
      playedPar += scores[i].par;
    }
  }
  const relDiff = playedStrokes - playedPar;
  const diffLabel = DIFFICULTY_PRESETS[difficulty].label;

  const renderHalfTable = (
    title: string,
    list: readonly HoleScoreEntry[],
    subtotalLabel: string,
  ) => {
    const parSum = sumPar(list);
    const strokeSum = sumStrokes(list);
    return (
      <View style={styles.cardHalf}>
        <Text style={styles.cardHalfTitle}>{title}</Text>
        <View style={styles.cardRow}>
          <Text style={[styles.cardCell, styles.cardLabelCell]}>HOLE</Text>
          {list.map((h) => (
            <Text
              key={`h-${h.holeNumber}`}
              style={[
                styles.cardCell,
                h.holeNumber === currentHoleNumber && styles.cardActiveCell,
              ]}
            >
              {h.holeNumber}
            </Text>
          ))}
          <Text style={[styles.cardCell, styles.cardTotCell]}>
            {subtotalLabel}
          </Text>
        </View>
        <View style={styles.cardRow}>
          <Text style={[styles.cardCell, styles.cardLabelCell]}>PAR</Text>
          {list.map((h) => (
            <Text key={`p-${h.holeNumber}`} style={styles.cardCell}>
              {h.par}
            </Text>
          ))}
          <Text style={[styles.cardCell, styles.cardTotCell]}>{parSum}</Text>
        </View>
        <View style={styles.cardRow}>
          <Text style={[styles.cardCell, styles.cardLabelCell]}>SCR</Text>
          {list.map((h) => {
            const s = h.strokes;
            const color =
              s === null
                ? "#667788"
                : s <= h.par - 2
                  ? "#F8D830"
                  : s === h.par - 1
                    ? "#58F898"
                    : s === h.par
                      ? "#FCFCFC"
                      : "#FC9838";
            return (
              <Text
                key={`s-${h.holeNumber}`}
                style={[styles.cardCell, { color, fontWeight: "700" }]}
              >
                {s === null ? "-" : s}
              </Text>
            );
          })}
          <Text
            style={[styles.cardCell, styles.cardTotCell, { color: "#F8D878" }]}
          >
            {strokeSum === null ? "-" : strokeSum}
          </Text>
        </View>
      </View>
    );
  };

  return (
    <View style={styles.overlayBackdrop}>
      <View style={styles.scorecardBox}>
        <Text style={styles.scorecardTitle}>
          {isRoundOver ? "ROUND COMPLETE!" : "NES GOLF SCORECARD"}
        </Text>
        <Text style={styles.scorecardSub}>
          {diffLabel} · TOTAL: {playedStrokes || "-"} (
          {playedPar > 0 ? formatRelativeScore(relDiff) : "E"}) · PAR{" "}
          {COURSE_TOTAL_PAR}
        </Text>

        <ScrollView style={{ maxHeight: 300 }}>
          {renderHalfTable("FRONT 9", front9, "OUT")}
          {renderHalfTable("BACK 9", back9, "IN")}
        </ScrollView>

        <View style={styles.scorecardActions}>
          {isRoundOver ? (
            <>
              <Pressable style={styles.nesBtnPrimary} onPress={onRestart}>
                <Text style={styles.nesBtnPrimaryText}>PLAY AGAIN</Text>
              </Pressable>
              <Pressable style={styles.nesBtnSecondary} onPress={onBackToTitle}>
                <Text style={styles.nesBtnSecondaryText}>TITLE</Text>
              </Pressable>
            </>
          ) : (
            <Pressable style={styles.nesBtnPrimary} onPress={onClose}>
              <Text style={styles.nesBtnPrimaryText}>RESUME</Text>
            </Pressable>
          )}
        </View>
      </View>
    </View>
  );
});

/**
 * Core playable NES Golf view. Mounted directly inside `useNesGolfEasterEgg`'s
 * expanding overlayLayer (no nested Modal) so it automatically respects the host
 * SafeAreaView on both gesture-nav and 3-button Android phones.
 */
export const NesGolfGameView = memo(function NesGolfGameView({
  onExit,
  audio,
  externalPlayCue,
  initialSavedRound,
  prebakedMap,
  embedded = false,
  controlsActive = true,
  onRoundComplete,
}: NesGolfGameViewProps) {
  const insets = useSafeAreaInsets();

  const [screen, setScreen] = useState<ScreenState>("title");
  const screenRef = useRef<ScreenState>("title");
  screenRef.current = screen;

  const [mode, setMode] = useState<GameMode>(
    initialSavedRound?.mode ?? "full18",
  );
  const modeRef = useRef<GameMode>(mode);
  modeRef.current = mode;

  const [difficulty, setDifficulty] = useState<DifficultyLevel>(
    initialSavedRound?.difficulty ?? "medium",
  );
  const difficultyRef = useRef<DifficultyLevel>(difficulty);
  difficultyRef.current = difficulty;

  const [golferStyle, setGolferStyle] = useState<GolferStyle>(
    initialSavedRound?.golferStyle ?? "classic",
  );
  const golferStyleRef = useRef<GolferStyle>(golferStyle);
  golferStyleRef.current = golferStyle;

  const [practiceHoleIdx, setPracticeHoleIdx] = useState(
    initialSavedRound?.practiceHoleIdx ?? 0,
  );
  const practiceHoleIdxRef = useRef(practiceHoleIdx);
  practiceHoleIdxRef.current = practiceHoleIdx;

  const [savedRound, setSavedRound] = useState<SavedNesGolfRound | null>(
    initialSavedRound ?? null,
  );
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  const [showScorecard, setShowScorecard] = useState(false);
  const showScorecardRef = useRef(showScorecard);
  showScorecardRef.current = showScorecard;

  const [showBackConfirm, setShowBackConfirm] = useState(false);
  const showBackConfirmRef = useRef(showBackConfirm);
  showBackConfirmRef.current = showBackConfirm;

  const [uiClubIdx, setUiClubIdx] = useState(0);
  const [uiPhase, setUiPhase] = useState<SwingPhase>("aiming");
  const [uiZoomGreen, setUiZoomGreen] = useState(false);
  const [uiHoleNum, setUiHoleNum] = useState(1);
  const [uiHoleName, setUiHoleName] = useState(NES_GOLF_COURSE[0].name);
  const [uiShotNum, setUiShotNum] = useState(1);
  const [scores, setScores] = useState<HoleScoreEntry[]>(() =>
    NES_GOLF_COURSE.map((h) => ({
      holeNumber: h.number,
      par: h.par,
      strokes: null,
    })),
  );
  const scoresRef = useRef<HoleScoreEntry[]>(scores);
  scoresRef.current = scores;

  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({
    w: 360,
    h: 460,
  });

  // Load saved round automatically if mounted standalone (when overlay didn't pre-load it).
  useEffect(() => {
    if (initialSavedRound !== undefined) {
      setSavedRound(initialSavedRound);
      return;
    }
    let alive = true;
    void loadSavedGolfRound().then((found) => {
      if (alive && found) setSavedRound(found);
    });
    return () => {
      alive = false;
    };
  }, [initialSavedRound]);

  // Only create an internal audio pool when no external pool was pre-warmed by the hook.
  const internalAudio = useNesGolfAudio(
    externalPlayCue ? undefined : audio,
    muted,
  );

  const play = useCallback(
    (cue: NesGolfAudioCue, volumeScale = 1.0) => {
      if (mutedRef.current) return;
      if (externalPlayCue) {
        externalPlayCue(cue, volumeScale);
        return;
      }
      internalAudio.play(cue, volumeScale);
    },
    [externalPlayCue, internalAudio],
  );

  const recorder = useMemo(() => Skia.PictureRecorder(), []);
  const rendererRes = useMemo(() => createGolfRendererResources(), []);
  const layout = useMemo<NesGolfLayout>(
    () => computeNesGolfLayout(canvasSize.w, canvasSize.h),
    [canvasSize.w, canvasSize.h],
  );
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const queueRef = useRef<number[]>(getHoleRangeForMode("full18", 0));
  const queuePosRef = useRef(0);
  const holeRef = useRef(NES_GOLF_COURSE[0]);

  const ballRef = useRef<BallState>(createInitialBall(NES_GOLF_COURSE[0]));
  const windRef = useRef<WindState>(generateHoleWind(1, "medium"));
  const clubIdxRef = useRef(0);
  const aimRadRef = useRef(0);
  const phaseRef = useRef<SwingPhase>("aiming");
  const zoomGreenRef = useRef(false);
  const shotNumberRef = useRef(1);
  const roundScoreToParRef = useRef(0);
  const swingAnimRef = useRef(0);
  const hazardTimerRef = useRef(0);
  const pendingHazardRef = useRef<"water" | "ob" | null>(null);
  const golferReactionRef = useRef<GolferReactionState>({
    kind: "none",
    timer: 0,
  });

  const meterRef = useRef<SwingMeterState>({
    cursor: 0,
    dir: 1,
    lockedPower: null,
    lockedAccuracy: null,
    lastShotQuality: null,
  });
  const particlesRef = useRef<Particle[]>([]);
  const bannerRef = useRef<ShotBanner | null>(null);
  const aimHoldDirRef = useRef(0);
  const dirtyRef = useRef(true);

  const mapCacheRef = useRef<PrebakedHoleMapCache | null>(prebakedMap ?? null);
  useEffect(() => {
    if (prebakedMap && !mapCacheRef.current) {
      mapCacheRef.current = prebakedMap;
    }
  }, [prebakedMap]);

  const ensureBakedHoleMaps = useCallback(
    (hole = holeRef.current, curLayout = layoutRef.current) => {
      const mw = Math.max(40, curLayout.mapRect.w);
      const mh = Math.max(80, curLayout.mapRect.h);
      const cached = mapCacheRef.current;
      if (
        cached &&
        cached.holeNumber === hole.number &&
        Math.abs(cached.w - mw) < 2 &&
        Math.abs(cached.h - mh) < 2
      ) {
        return cached;
      }
      const greenBounds = computeGreenZoomBounds(hole, mw / mh);
      const mapPicture = bakeHoleMapPicture(hole, mw, mh);
      const greenPicture = bakeGreenZoomPicture(hole, greenBounds, mw, mh);
      const next: PrebakedHoleMapCache = {
        holeNumber: hole.number,
        w: mw,
        h: mh,
        mapPicture,
        greenPicture,
        greenBounds,
      };
      mapCacheRef.current = next;
      return next;
    },
    [],
  );

  const emptyPicture = useMemo(() => {
    const rec = Skia.PictureRecorder();
    rec.beginRecording(Skia.XYWHRect(0, 0, 10, 10));
    return rec.finishRecordingAsPicture();
  }, []);
  const picture = useSharedValue<SkPicture>(emptyPicture);

  const showBanner = useCallback(
    (title: string, color: string, durationSec = 1.6, subtitle?: string) => {
      bannerRef.current = {
        title,
        subtitle,
        color,
        timer: durationSec,
        maxTimer: durationSec,
      };
      dirtyRef.current = true;
    },
    [],
  );

  const triggerReaction = useCallback(
    (kind: GolferReactionKind, durationSec: number) => {
      golferReactionRef.current = { kind, timer: durationSec };
      dirtyRef.current = true;
    },
    [],
  );

  /**
   * Builds a clean, resumable snapshot of the active round — safely handling
   * mid-flight, hazard pause, or post-cup states so resuming never glitches.
   */
  const persistCurrentRound = useCallback((): SavedNesGolfRound | null => {
    if (screenRef.current !== "playing") return null;

    const queue = [...queueRef.current];
    const phase = phaseRef.current;
    let queuePos = queuePosRef.current;
    let hole = holeRef.current;
    let shotNumber = shotNumberRef.current;
    let wind = { ...windRef.current };
    let clubIdx = clubIdxRef.current;
    let aimRad = aimRadRef.current;
    let zoomGreen = zoomGreenRef.current;
    const ball = ballRef.current;

    let saveBall = {
      x: ball.x,
      y: ball.y,
      lastSafeX: ball.lastSafeX,
      lastSafeY: ball.lastSafeY,
      lie: ball.lie,
    };

    if (phase === "holedOut") {
      // If the hole is finished, save at the tee of the next hole (or clear if final hole).
      if (queuePos + 1 >= queue.length) {
        setSavedRound(null);
        void clearSavedGolfRound();
        return null;
      }
      queuePos += 1;
      hole = NES_GOLF_COURSE[queue[queuePos]] ?? NES_GOLF_COURSE[0];
      shotNumber = 1;
      wind = generateHoleWind(hole.number, difficultyRef.current);
      const aimTarget = hole.initialAimTarget ?? hole.pin;
      aimRad = aimAngleToTarget(hole.tee.x, hole.tee.y, aimTarget.x, aimTarget.y);
      const distYd = worldDistYards(hole.tee.x, hole.tee.y, hole.pin.x, hole.pin.y);
      clubIdx = recommendClubIndex(distYd, "tee", true);
      zoomGreen = false;
      saveBall = {
        x: hole.tee.x,
        y: hole.tee.y,
        lastSafeX: hole.tee.x,
        lastSafeY: hole.tee.y,
        lie: "tee",
      };
    } else if (phase === "ballFlight" || phase === "ballRolling") {
      // Mid-shot pause: restore to pre-shot resting lie cleanly without losing a stroke.
      const safeLie = sampleTerrainAt(hole, ball.lastSafeX, ball.lastSafeY);
      saveBall = {
        x: ball.lastSafeX,
        y: ball.lastSafeY,
        lastSafeX: ball.lastSafeX,
        lastSafeY: ball.lastSafeY,
        lie: safeLie,
      };
      zoomGreen = safeLie === "green";
    } else if (phase === "hazardPause") {
      // Hazard already triggered: preserve +1 penalty drop on resume.
      const safeLie = sampleTerrainAt(hole, ball.lastSafeX, ball.lastSafeY);
      shotNumber += 2;
      saveBall = {
        x: ball.lastSafeX,
        y: ball.lastSafeY,
        lastSafeX: ball.lastSafeX,
        lastSafeY: ball.lastSafeY,
        lie: safeLie,
      };
      zoomGreen = safeLie === "green";
    }

    const snapshot: SavedNesGolfRound = {
      version: 1,
      savedAt: Date.now(),
      mode: modeRef.current,
      difficulty: difficultyRef.current,
      golferStyle: golferStyleRef.current,
      practiceHoleIdx: practiceHoleIdxRef.current,
      queue,
      queuePos,
      holeNumber: hole.number,
      shotNumber,
      roundScoreToPar: roundScoreToParRef.current,
      scores: scoresRef.current.map((s) => ({ ...s })),
      ball: saveBall,
      wind,
      clubIdx,
      aimRad,
      zoomGreen,
    };

    setSavedRound(snapshot);
    void saveGolfRound(snapshot);
    return snapshot;
  }, []);

  // Safety-net auto-save if unmounted while a round is actively in progress.
  useEffect(() => {
    return () => {
      if (screenRef.current === "playing") {
        // Persist synchronously to memory cache & fire AsyncStorage write.
        const queue = [...queueRef.current];
        const phase = phaseRef.current;
        if (phase === "holedOut" && queuePosRef.current + 1 >= queue.length) {
          void clearSavedGolfRound();
          return;
        }
        const hole = holeRef.current;
        const ball = ballRef.current;
        const useSafe =
          phase === "ballFlight" ||
          phase === "ballRolling" ||
          phase === "hazardPause";
        const bx = useSafe ? ball.lastSafeX : ball.x;
        const by = useSafe ? ball.lastSafeY : ball.y;
        const bLie = useSafe ? sampleTerrainAt(hole, bx, by) : ball.lie;
        const shotNum =
          phase === "hazardPause"
            ? shotNumberRef.current + 2
            : shotNumberRef.current;
        void saveGolfRound({
          version: 1,
          savedAt: Date.now(),
          mode: modeRef.current,
          difficulty: difficultyRef.current,
          golferStyle: golferStyleRef.current,
          practiceHoleIdx: practiceHoleIdxRef.current,
          queue,
          queuePos: queuePosRef.current,
          holeNumber: hole.number,
          shotNumber: shotNum,
          roundScoreToPar: roundScoreToParRef.current,
          scores: scoresRef.current.map((s) => ({ ...s })),
          ball: {
            x: bx,
            y: by,
            lastSafeX: ball.lastSafeX,
            lastSafeY: ball.lastSafeY,
            lie: bLie,
          },
          wind: { ...windRef.current },
          clubIdx: clubIdxRef.current,
          aimRad: aimRadRef.current,
          zoomGreen: bLie === "green" ? true : zoomGreenRef.current,
        });
      }
    };
  }, []);

  const setupHole = useCallback(
    (
      holeIdx: number,
      diffLevel: DifficultyLevel = difficultyRef.current,
      shouldPersist = true,
    ) => {
      const hole = NES_GOLF_COURSE[holeIdx] ?? NES_GOLF_COURSE[0];
      holeRef.current = hole;
      const ball = createInitialBall(hole);
      ballRef.current = ball;
      windRef.current = generateHoleWind(hole.number, diffLevel);
      shotNumberRef.current = 1;
      phaseRef.current = "aiming";
      zoomGreenRef.current = false;
      swingAnimRef.current = 0;
      particlesRef.current = [];
      pendingHazardRef.current = null;
      hazardTimerRef.current = 0;
      golferReactionRef.current = { kind: "none", timer: 0 };

      const aimTarget = hole.initialAimTarget ?? hole.pin;
      aimRadRef.current = aimAngleToTarget(
        ball.x,
        ball.y,
        aimTarget.x,
        aimTarget.y,
      );

      const distYd = worldDistYards(ball.x, ball.y, hole.pin.x, hole.pin.y);
      const bestClub = recommendClubIndex(distYd, "tee", true);
      clubIdxRef.current = bestClub;

      meterRef.current = {
        cursor: 0,
        dir: 1,
        lockedPower: null,
        lockedAccuracy: null,
        lastShotQuality: null,
      };

      ensureBakedHoleMaps(hole, layoutRef.current);
      setUiClubIdx(bestClub);
      setUiPhase("aiming");
      setUiZoomGreen(false);
      setUiHoleNum(hole.number);
      setUiHoleName(hole.name);
      setUiShotNum(1);

      showBanner(
        `HOLE ${hole.number}  PAR ${hole.par}`,
        NES_PALETTE.hudBorder,
        1.7,
        `${hole.name} · ${hole.yards}YD`,
      );
      dirtyRef.current = true;

      if (shouldPersist) {
        screenRef.current = "playing";
        persistCurrentRound();
      }
    },
    [ensureBakedHoleMaps, persistCurrentRound, showBanner],
  );

  const startRound = useCallback(
    (
      chosenMode = mode,
      chosenPracticeIdx = practiceHoleIdx,
      chosenDifficulty = difficulty,
    ) => {
      modeRef.current = chosenMode;
      practiceHoleIdxRef.current = chosenPracticeIdx;
      difficultyRef.current = chosenDifficulty;

      const queue = getHoleRangeForMode(chosenMode, chosenPracticeIdx);
      queueRef.current = queue;
      queuePosRef.current = 0;
      roundScoreToParRef.current = 0;
      const freshScores: HoleScoreEntry[] = NES_GOLF_COURSE.map((h) => ({
        holeNumber: h.number,
        par: h.par,
        strokes: null,
      }));
      scoresRef.current = freshScores;
      setScores(freshScores);
      setShowScorecard(false);
      setShowBackConfirm(false);
      setSavedRound(null);
      void clearSavedGolfRound();

      screenRef.current = "playing";
      setScreen("playing");
      setupHole(queue[0], chosenDifficulty, true);
      play("uiTick");
    },
    [difficulty, mode, play, practiceHoleIdx, setupHole],
  );

  const resumeSavedRound = useCallback(() => {
    if (!savedRound) return;
    const r = savedRound;

    setMode(r.mode);
    modeRef.current = r.mode;
    setDifficulty(r.difficulty);
    difficultyRef.current = r.difficulty;
    setGolferStyle(r.golferStyle);
    golferStyleRef.current = r.golferStyle;
    setPracticeHoleIdx(r.practiceHoleIdx);
    practiceHoleIdxRef.current = r.practiceHoleIdx;

    queueRef.current = [...r.queue];
    queuePosRef.current = r.queuePos;
    roundScoreToParRef.current = r.roundScoreToPar;

    const restoredScores = r.scores.map((s) => ({ ...s }));
    scoresRef.current = restoredScores;
    setScores(restoredScores);

    const holeIdx = r.queue[r.queuePos] ?? 0;
    const hole = NES_GOLF_COURSE[holeIdx] ?? NES_GOLF_COURSE[0];
    holeRef.current = hole;

    ballRef.current = {
      x: r.ball.x,
      y: r.ball.y,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      spinAccelX: 0,
      spinAccelY: 0,
      lastSafeX: r.ball.lastSafeX,
      lastSafeY: r.ball.lastSafeY,
      lie: r.ball.lie,
      bounces: 0,
      pinClanked: false,
      trail: [],
      sideLaunchTimer: 0,
      sideLaunchVx: 0,
      sideLaunchVy: 0,
    };

    windRef.current = { ...r.wind };
    clubIdxRef.current = Math.max(0, Math.min(CLUBS.length - 1, r.clubIdx));
    aimRadRef.current = r.aimRad;
    shotNumberRef.current = Math.max(1, r.shotNumber);
    zoomGreenRef.current = r.zoomGreen;
    phaseRef.current = "aiming";
    swingAnimRef.current = 0;
    particlesRef.current = [];
    pendingHazardRef.current = null;
    hazardTimerRef.current = 0;
    golferReactionRef.current = { kind: "none", timer: 0 };
    meterRef.current = {
      cursor: 0,
      dir: 1,
      lockedPower: null,
      lockedAccuracy: null,
      lastShotQuality: null,
    };

    ensureBakedHoleMaps(hole, layoutRef.current);

    setUiClubIdx(clubIdxRef.current);
    setUiPhase("aiming");
    setUiZoomGreen(r.zoomGreen);
    setUiHoleNum(hole.number);
    setUiHoleName(hole.name);
    setUiShotNum(shotNumberRef.current);
    setShowScorecard(false);
    setShowBackConfirm(false);
    screenRef.current = "playing";
    setScreen("playing");

    showBanner(
      `RESUMED · HOLE ${hole.number}`,
      NES_PALETTE.meterPinHint,
      1.6,
      `SHOT ${shotNumberRef.current} · ${hole.name}`,
    );
    play("uiTick");
    dirtyRef.current = true;
  }, [ensureBakedHoleMaps, play, savedRound, showBanner]);

  const advanceToNextHole = useCallback(() => {
    const nextPos = queuePosRef.current + 1;
    if (nextPos >= queueRef.current.length) {
      screenRef.current = "roundOver";
      setScreen("roundOver");
      setShowScorecard(true);
      setSavedRound(null);
      void clearSavedGolfRound();

      let totalStrokes = 0;
      let totalPar = 0;
      let holesPlayed = 0;
      const curScores = scoresRef.current;
      for (let i = 0; i < curScores.length; i += 1) {
        if (curScores[i].strokes !== null) {
          totalStrokes += curScores[i].strokes as number;
          totalPar += curScores[i].par;
          holesPlayed += 1;
        }
      }
      onRoundComplete?.({
        mode: modeRef.current,
        difficulty: difficultyRef.current,
        totalStrokes,
        totalPar,
        scoreToPar: totalStrokes - totalPar,
        holesPlayed,
      });
      return;
    }
    queuePosRef.current = nextPos;
    setupHole(queueRef.current[nextPos], difficultyRef.current, true);
    play("uiTick");
  }, [onRoundComplete, play, setupHole]);

  const prepareNextStroke = useCallback(() => {
    const ball = ballRef.current;
    const hole = holeRef.current;
    shotNumberRef.current += 1;
    aimRadRef.current = aimAngleToTarget(
      ball.x,
      ball.y,
      hole.pin.x,
      hole.pin.y,
    );
    const distYd = worldDistYards(ball.x, ball.y, hole.pin.x, hole.pin.y);
    const bestClub = recommendClubIndex(distYd, ball.lie, false);
    clubIdxRef.current = bestClub;

    const shouldZoom = ball.lie === "green";
    zoomGreenRef.current = shouldZoom;

    meterRef.current = {
      cursor: 0,
      dir: 1,
      lockedPower: null,
      lockedAccuracy: null,
      lastShotQuality: null,
    };
    phaseRef.current = "aiming";
    setUiClubIdx(bestClub);
    setUiZoomGreen(shouldZoom);
    setUiShotNum(shotNumberRef.current);
    setUiPhase("aiming");
    dirtyRef.current = true;
    persistCurrentRound();
  }, [persistCurrentRound]);

  const executeShotImpact = useCallback(
    (accuracy: number) => {
      const meter = meterRef.current;
      const power = meter.lockedPower ?? 0.6;
      meter.lockedAccuracy = accuracy;

      const club = getClubByIndex(clubIdxRef.current);
      const result = launchBallShot(
        ballRef.current,
        aimRadRef.current,
        club,
        power,
        accuracy,
        difficultyRef.current,
      );
      meter.lastShotQuality = result.quality;
      swingAnimRef.current = 0;
      phaseRef.current =
        club.category === "putter" ? "ballRolling" : "ballFlight";
      setUiPhase(phaseRef.current);

      if (club.category === "putter") {
        play("hitPutt");
      } else if (club.category === "wood") {
        play("swingWhoosh", 0.7);
        play("hitWood");
      } else {
        play("swingWhoosh", 0.65);
        play("hitIron");
      }

      if (result.quality === "NICE SHOT!" && club.category !== "putter") {
        showBanner("NICE SHOT!", "#58F898", 0.95);
        triggerReaction("niceShot", 1.25);
      } else if (result.quality === "DUFF!") {
        showBanner("DUFF!", NES_PALETTE.meterDanger, 0.95);
        triggerReaction("frustrated", 1.35);
      } else if (result.quality === "HOOK" || result.quality === "SLICE") {
        showBanner(result.quality, NES_PALETTE.hudAccent, 0.85);
      }

      dirtyRef.current = true;
    },
    [play, showBanner, triggerReaction],
  );

  const openBackConfirm = useCallback(() => {
    aimHoldDirRef.current = 0;
    // Safely reset an active 3-click meter so returning doesn't insta-duff.
    if (phaseRef.current === "charging" || phaseRef.current === "snapping") {
      meterRef.current = {
        cursor: 0,
        dir: 1,
        lockedPower: null,
        lockedAccuracy: null,
        lastShotQuality: null,
      };
      phaseRef.current = "aiming";
      setUiPhase("aiming");
    }
    showBackConfirmRef.current = true;
    setShowBackConfirm(true);
    play("uiTick");
    dirtyRef.current = true;
  }, [play]);

  const handleConfirmStay = useCallback(() => {
    showBackConfirmRef.current = false;
    setShowBackConfirm(false);
    play("uiTick");
  }, [play]);

  const handleConfirmReturnTitle = useCallback(() => {
    persistCurrentRound();
    showBackConfirmRef.current = false;
    setShowBackConfirm(false);
    setShowScorecard(false);
    screenRef.current = "title";
    setScreen("title");
    play("uiTick");
  }, [persistCurrentRound, play]);

  const handleConfirmExitGame = useCallback(() => {
    persistCurrentRound();
    showBackConfirmRef.current = false;
    setShowBackConfirm(false);
    play("uiTick");
    onExit();
  }, [onExit, persistCurrentRound, play]);

  // Android hardware / software Back button handling
  useEffect(() => {
    if (!controlsActive) return;

    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (showBackConfirmRef.current) {
        handleConfirmStay();
        return true;
      }
      if (showScorecardRef.current && screenRef.current === "playing") {
        setShowScorecard(false);
        play("uiTick");
        return true;
      }
      if (screenRef.current === "playing") {
        openBackConfirm();
        return true;
      }
      if (screenRef.current === "roundOver") {
        setShowScorecard(false);
        screenRef.current = "title";
        setScreen("title");
        play("uiTick");
        return true;
      }
      // On Title Screen: cleanly exit Golf back to Global Search.
      onExit();
      return true;
    });

    return () => sub.remove();
  }, [controlsActive, handleConfirmStay, onExit, openBackConfirm, play]);

  const handleSwingAction = useCallback(() => {
    if (showBackConfirmRef.current) return;
    const phase = phaseRef.current;
    if (phase === "holedOut") {
      advanceToNextHole();
      return;
    }

    if (phase === "aiming") {
      golferReactionRef.current = { kind: "none", timer: 0 };
      meterRef.current = {
        cursor: 0,
        dir: 1,
        lockedPower: null,
        lockedAccuracy: null,
        lastShotQuality: null,
      };
      phaseRef.current = "charging";
      setUiPhase("charging");
      play("meterClick");
      dirtyRef.current = true;
      return;
    }

    if (phase === "charging") {
      const pwr = Math.max(0.14, Math.min(1.0, meterRef.current.cursor));
      meterRef.current.lockedPower = pwr;
      meterRef.current.dir = -1;
      phaseRef.current = "snapping";
      setUiPhase("snapping");
      play("meterClick", 1.05);
      dirtyRef.current = true;
      return;
    }

    if (phase === "snapping") {
      play("meterClick", 1.15);
      executeShotImpact(meterRef.current.cursor);
    }
  }, [advanceToNextHole, executeShotImpact, play]);

  const changeClub = useCallback(
    (delta: -1 | 1) => {
      if (phaseRef.current !== "aiming" || showBackConfirmRef.current) return;
      const next = Math.max(
        0,
        Math.min(CLUBS.length - 1, clubIdxRef.current + delta),
      );
      if (next === clubIdxRef.current) return;
      clubIdxRef.current = next;
      setUiClubIdx(next);
      play("uiTick");
      dirtyRef.current = true;
    },
    [play],
  );

  const nudgeAim = useCallback((degDelta: number) => {
    if (phaseRef.current !== "aiming" || showBackConfirmRef.current) return;
    aimRadRef.current += (degDelta * Math.PI) / 180;
    dirtyRef.current = true;
  }, []);

  const toggleGreenZoom = useCallback(() => {
    if (
      phaseRef.current === "charging" ||
      phaseRef.current === "snapping" ||
      showBackConfirmRef.current
    ) {
      return;
    }
    const next = !zoomGreenRef.current;
    zoomGreenRef.current = next;
    setUiZoomGreen(next);
    play("uiTick");
    dirtyRef.current = true;
  }, [play]);

  const handleCanvasTouch = useCallback(
    (e: GestureResponderEvent, isInitialPress: boolean) => {
      if (showBackConfirmRef.current) return;
      const x = e.nativeEvent.locationX;
      const y = e.nativeEvent.locationY;
      const curLayout = layoutRef.current;
      const mr = curLayout.mapRect;

      if (x >= mr.x && x <= mr.x + mr.w && y >= mr.y && y <= mr.y + mr.h) {
        if (phaseRef.current !== "aiming") return;
        const localX = x - mr.x;
        const localY = y - mr.y;
        let wx: number;
        let wy: number;
        if (zoomGreenRef.current && mapCacheRef.current) {
          const gb = mapCacheRef.current.greenBounds;
          wx = gb.minX + (localX / mr.w) * gb.spanX;
          wy = gb.minY + (localY / mr.h) * gb.spanY;
        } else {
          wx = (localX / mr.w) * COURSE_W;
          wy = (localY / mr.h) * COURSE_H;
        }
        const ball = ballRef.current;
        if (Math.hypot(wx - ball.x, wy - ball.y) > 2.5) {
          aimRadRef.current = aimAngleToTarget(ball.x, ball.y, wx, wy);
          dirtyRef.current = true;
        }
        return;
      }

      if (isInitialPress && x <= curLayout.leftX + curLayout.leftW) {
        handleSwingAction();
      }
    },
    [handleSwingAction],
  );

  const handleCanvasLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 80 && height > 120) {
      setCanvasSize((prev) =>
        Math.abs(prev.w - width) > 2 || Math.abs(prev.h - height) > 2
          ? { w: Math.floor(width), h: Math.floor(height) }
          : prev,
      );
    }
  }, []);

  // Main 60fps NES Golf loop (pauses cleanly while confirmation modal is up).
  useEffect(() => {
    if (screen !== "playing") return;

    let raf = 0;
    let alive = true;
    let lastTs = Date.now();
    const startTs = lastTs;

    const loop = () => {
      if (!alive) return;
      const now = Date.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const elapsedSec = (now - startTs) / 1000;

      if (showBackConfirmRef.current) {
        raf = requestAnimationFrame(loop);
        return;
      }

      const diffSpec = DIFFICULTY_PRESETS[difficultyRef.current];

      if (phaseRef.current === "aiming" && aimHoldDirRef.current !== 0) {
        const degPerSec = Math.abs(aimHoldDirRef.current) === 2 ? 78 : 26;
        const sign = aimHoldDirRef.current > 0 ? 1 : -1;
        aimRadRef.current += (sign * degPerSec * dt * Math.PI) / 180;
        dirtyRef.current = true;
      }

      const club = getClubByIndex(clubIdxRef.current);
      const isPutter = club.category === "putter";
      const meterSpeed = (isPutter ? 0.92 : 1.38) * diffSpec.meterSpeedScale;

      if (phaseRef.current === "charging") {
        const m = meterRef.current;
        m.cursor += m.dir * meterSpeed * dt;
        if (m.cursor >= 1.0) {
          m.cursor = 1.0;
          m.dir = -1;
        } else if (m.cursor <= 0.04 && m.dir === -1) {
          m.cursor = 0;
          m.dir = 1;
          phaseRef.current = "aiming";
          setUiPhase("aiming");
        }
        dirtyRef.current = true;
      } else if (phaseRef.current === "snapping") {
        const m = meterRef.current;
        m.cursor -= meterSpeed * 1.05 * dt;
        if (m.cursor <= -0.18) {
          m.cursor = -0.18;
          executeShotImpact(-0.18);
        }
        dirtyRef.current = true;
      }

      if (
        phaseRef.current === "ballFlight" ||
        phaseRef.current === "ballRolling"
      ) {
        swingAnimRef.current = Math.min(1, swingAnimRef.current + dt * 2.2);
        const events = stepBallPhysics(
          ballRef.current,
          holeRef.current,
          windRef.current,
          club,
          dt,
          particlesRef.current,
          difficultyRef.current,
        );

        for (let i = 0; i < events.length; i += 1) {
          const ev = events[i];
          if (ev === "bounce") {
            play("bounceTurf");
          } else if (ev === "tree") {
            play("treeHit");
            triggerReaction("frustrated", 1.2);
          } else if (ev === "pinHit") {
            play("pinClank");
            showBanner("PIN HIT!", "#F8D830", 1.0);
            triggerReaction("niceShot", 1.1);
          } else if (ev === "bunker") {
            play("bunkerSand");
            showBanner("BUNKER!", NES_PALETTE.bunker, 1.1);
            triggerReaction("frustrated", 1.45);
            prepareNextStroke();
            break;
          } else if (ev === "water") {
            play("waterSplash");
            play("jingleBogey", 0.85);
            showBanner("WATER HAZARD", NES_PALETTE.water, 1.45, "+1 PENALTY");
            triggerReaction("shock", 1.6);
            phaseRef.current = "hazardPause";
            pendingHazardRef.current = "water";
            hazardTimerRef.current = 1.45;
            setUiPhase("hazardPause");
            break;
          } else if (ev === "ob") {
            play("jingleBogey", 0.9);
            showBanner(
              "OUT OF BOUNDS",
              NES_PALETTE.meterDanger,
              1.45,
              "+1 PENALTY",
            );
            triggerReaction("shock", 1.6);
            phaseRef.current = "hazardPause";
            pendingHazardRef.current = "ob";
            hazardTimerRef.current = 1.45;
            setUiPhase("hazardPause");
            break;
          } else if (ev === "lipOut") {
            play("cupDrop", 0.55);
            showBanner("LIP OUT!", NES_PALETTE.hudAccent, 0.9);
            triggerReaction("frustrated", 1.2);
          } else if (ev === "cup") {
            play("cupDrop");
            const hole = holeRef.current;
            const strokes = shotNumberRef.current;
            const info = formatScoreName(strokes, hole.par);
            if (info.jingle === "birdie") {
              play("jingleBirdie");
              play("crowdClap");
              triggerReaction("celebrate", 4.0);
            } else if (info.jingle === "par") {
              play("jinglePar");
              triggerReaction("celebrate", 2.8);
            } else {
              play("jingleBogey");
              triggerReaction("frustrated", 3.5);
            }

            roundScoreToParRef.current += strokes - hole.par;
            const updatedScores = scoresRef.current.map((entry) =>
              entry.holeNumber === hole.number
                ? { ...entry, strokes }
                : entry,
            );
            scoresRef.current = updatedScores;
            setScores(updatedScores);
            phaseRef.current = "holedOut";
            setUiPhase("holedOut");
            persistCurrentRound();
            showBanner(
              info.title,
              info.color,
              4.0,
              `${strokes} STROKES · TAP NEXT`,
            );
            break;
          } else if (ev === "stopped") {
            prepareNextStroke();
            break;
          }
        }
        dirtyRef.current = true;
      }

      if (phaseRef.current === "hazardPause") {
        hazardTimerRef.current -= dt;
        if (hazardTimerRef.current <= 0) {
          const ball = ballRef.current;
          ball.x = ball.lastSafeX;
          ball.y = ball.lastSafeY;
          ball.z = 0;
          ball.vx = 0;
          ball.vy = 0;
          ball.vz = 0;
          ball.trail = [];
          shotNumberRef.current += 1;
          pendingHazardRef.current = null;
          prepareNextStroke();
        }
        dirtyRef.current = true;
      }

      if (particlesRef.current.length > 0) {
        stepParticles(particlesRef.current, dt);
        dirtyRef.current = true;
      }
      if (bannerRef.current && bannerRef.current.timer > 0) {
        bannerRef.current.timer = Math.max(0, bannerRef.current.timer - dt);
        dirtyRef.current = true;
      }
      if (golferReactionRef.current.timer > 0) {
        golferReactionRef.current.timer = Math.max(
          0,
          golferReactionRef.current.timer - dt,
        );
        if (golferReactionRef.current.timer === 0) {
          golferReactionRef.current.kind = "none";
        }
        dirtyRef.current = true;
      }

      const cached = ensureBakedHoleMaps(holeRef.current, layoutRef.current);
      picture.value = renderNesGolfFrame(
        recorder,
        {
          layout: layoutRef.current,
          hole: holeRef.current,
          mapPicture: cached.mapPicture,
          greenPicture: cached.greenPicture,
          greenBounds: cached.greenBounds,
          zoomGreen: zoomGreenRef.current,
          golferStyle: golferStyleRef.current,
          difficulty: difficultyRef.current,
          golferReaction: golferReactionRef.current,
          ball: ballRef.current,
          club: getClubByIndex(clubIdxRef.current),
          wind: windRef.current,
          aimRad: aimRadRef.current,
          phase: phaseRef.current,
          meter: meterRef.current,
          shotNumber: shotNumberRef.current,
          roundScoreToPar: roundScoreToParRef.current,
          swingAnimProgress: swingAnimRef.current,
          elapsedSec,
          particles: particlesRef.current,
          banner: bannerRef.current,
        },
        rendererRes,
      );
      dirtyRef.current = false;

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
    };
  }, [
    ensureBakedHoleMaps,
    executeShotImpact,
    persistCurrentRound,
    picture,
    play,
    prepareNextStroke,
    recorder,
    rendererRes,
    screen,
    showBanner,
    triggerReaction,
  ]);

  // Embedded inside GlobalSearchScreen's SafeAreaView: only add subtle 6px breathing room.
  // Standalone Modal fallback: automatically honor device safe area insets (status + software nav bar).
  const rootPaddingStyle = useMemo(
    () =>
      embedded
        ? { paddingTop: 6, paddingBottom: 6 }
        : {
            paddingTop: Math.max(10, insets.top + 6),
            paddingBottom: Math.max(10, insets.bottom + 6),
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
    [embedded, insets.bottom, insets.left, insets.right, insets.top],
  );

  const activeClub = getClubByIndex(uiClubIdx);
  const swingBtnLabel =
    uiPhase === "aiming"
      ? "SWING"
      : uiPhase === "charging"
        ? "POWER!"
        : uiPhase === "snapping"
          ? "HIT!"
          : uiPhase === "holedOut"
            ? queuePosRef.current + 1 >= queueRef.current.length
              ? "SCORECARD"
              : "NEXT HOLE"
            : "...";

  const swingBtnColor =
    uiPhase === "charging"
      ? "#D8A010"
      : uiPhase === "snapping"
        ? "#E03018"
        : uiPhase === "holedOut"
          ? "#18A848"
          : "#1868D8";

  if (screen === "title") {
    const practiceHole = NES_GOLF_COURSE[practiceHoleIdx];
    return (
      <View style={[styles.root, rootPaddingStyle]}>
        <ScrollView
          contentContainerStyle={styles.titleScrollContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.titleCard}>
            <Text style={styles.titleSuper}>1984 CLASSIC EDITION</Text>
            <Text style={styles.titleLogo}>GOLF</Text>
            <Text style={styles.titleTagline}>
              18 HOLES · PAR 72 CHAMPIONSHIP
            </Text>

            <View style={styles.titleDivider} />

            {savedRound && (
              <Pressable style={styles.resumeCard} onPress={resumeSavedRound}>
                <Text style={styles.resumeTitle}>▶ RESUME SAVED ROUND</Text>
                <Text style={styles.resumeSub}>
                  H{savedRound.holeNumber} · SHOT {savedRound.shotNumber} ·{" "}
                  {formatRelativeScore(savedRound.roundScoreToPar)} ·{" "}
                  {DIFFICULTY_PRESETS[savedRound.difficulty].shortLabel} ·{" "}
                  {formatModeShort(savedRound.mode)}
                </Text>
              </Pressable>
            )}

            <Text style={styles.sectionLabel}>DIFFICULTY</Text>
            <View style={styles.optionRow}>
              {(["easy", "medium", "hard"] as const).map((lvl) => {
                const spec = DIFFICULTY_PRESETS[lvl];
                const active = difficulty === lvl;
                return (
                  <Pressable
                    key={lvl}
                    style={[
                      styles.optionChip,
                      active && styles.optionChipActive,
                    ]}
                    onPress={() => {
                      setDifficulty(lvl);
                      play("uiTick");
                    }}
                  >
                    <Text style={styles.optionChipTitle}>{spec.label}</Text>
                    <Text style={styles.optionChipSub}>{spec.subtitle}</Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.sectionLabel}>SELECT GOLFER</Text>
            <View style={styles.optionRow}>
              <Pressable
                style={[
                  styles.optionChip,
                  golferStyle === "classic" && styles.optionChipActive,
                ]}
                onPress={() => {
                  setGolferStyle("classic");
                  play("uiTick");
                }}
              >
                <Text style={styles.optionChipTitle}>CLASSIC</Text>
                <Text style={styles.optionChipSub}>WHITE & BLUE</Text>
              </Pressable>
              <Pressable
                style={[
                  styles.optionChip,
                  golferStyle === "lady" && styles.optionChipActive,
                ]}
                onPress={() => {
                  setGolferStyle("lady");
                  play("uiTick");
                }}
              >
                <Text style={styles.optionChipTitle}>PRO LADY</Text>
                <Text style={styles.optionChipSub}>VISOR & DRESS</Text>
              </Pressable>
            </View>

            <Text style={styles.sectionLabel}>COURSE MODE</Text>
            <View style={styles.modeGrid}>
              {(
                [
                  { id: "full18", label: "FULL 18", sub: "PAR 72" },
                  { id: "front9", label: "FRONT 9", sub: "HOLES 1-9" },
                  { id: "back9", label: "BACK 9", sub: "HOLES 10-18" },
                  { id: "practice", label: "PRACTICE", sub: "ANY HOLE" },
                ] as const
              ).map((item) => (
                <Pressable
                  key={item.id}
                  style={[
                    styles.modeChip,
                    mode === item.id && styles.optionChipActive,
                  ]}
                  onPress={() => {
                    setMode(item.id);
                    play("uiTick");
                  }}
                >
                  <Text style={styles.optionChipTitle}>{item.label}</Text>
                  <Text style={styles.optionChipSub}>{item.sub}</Text>
                </Pressable>
              ))}
            </View>

            {mode === "practice" && (
              <View style={styles.practicePicker}>
                <Pressable
                  style={styles.smallStepBtn}
                  onPress={() => {
                    setPracticeHoleIdx((i) => (i + 17) % 18);
                    play("uiTick");
                  }}
                >
                  <Text style={styles.smallStepText}>◀</Text>
                </Pressable>
                <View style={{ alignItems: "center", flex: 1 }}>
                  <Text style={styles.practiceHoleTitle}>
                    HOLE {practiceHole.number} · PAR {practiceHole.par}
                  </Text>
                  <Text style={styles.practiceHoleSub}>
                    {practiceHole.name} ({practiceHole.yards}YD)
                  </Text>
                </View>
                <Pressable
                  style={styles.smallStepBtn}
                  onPress={() => {
                    setPracticeHoleIdx((i) => (i + 1) % 18);
                    play("uiTick");
                  }}
                >
                  <Text style={styles.smallStepText}>▶</Text>
                </Pressable>
              </View>
            )}

            <Text style={styles.howToHint}>
              DRAG MAP OR USE ◀ ▶ TO AIM · 3-CLICK SWING: POWER → SNAP ON WHITE
            </Text>

            <View style={styles.titleActions}>
              <Pressable
                style={styles.nesBtnPrimary}
                onPress={() => startRound(mode, practiceHoleIdx, difficulty)}
              >
                <Text style={styles.nesBtnPrimaryText}>
                  {savedRound ? "NEW ROUND" : "TEE OFF!"}
                </Text>
              </Pressable>
              <Pressable style={styles.nesBtnSecondary} onPress={onExit}>
                <Text style={styles.nesBtnSecondaryText}>EXIT</Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={[styles.root, rootPaddingStyle]}>
      <View style={styles.topBar}>
        <Text style={styles.topBarTitle} numberOfLines={1}>
          H{uiHoleNum} · {uiHoleName}
        </Text>
        <View style={styles.topBarActions}>
          <View style={styles.diffBadge}>
            <Text style={styles.diffBadgeText}>
              {DIFFICULTY_PRESETS[difficulty].shortLabel}
            </Text>
          </View>
          <Pressable style={styles.topPill} onPress={toggleGreenZoom}>
            <Text style={styles.topPillText}>
              {uiZoomGreen ? "MAP" : "GREEN"}
            </Text>
          </Pressable>
          <Pressable
            style={styles.topPill}
            onPress={() => {
              setShowScorecard(true);
              play("uiTick");
            }}
          >
            <Text style={styles.topPillText}>CARD</Text>
          </Pressable>
          <Pressable
            style={styles.topPill}
            onPress={() => setMuted((m) => !m)}
          >
            <Text style={styles.topPillText}>{muted ? "MUTE" : "SFX"}</Text>
          </Pressable>
          <Pressable style={styles.topPillExit} onPress={openBackConfirm}>
            <Text style={styles.topPillText}>✕</Text>
          </Pressable>
        </View>
      </View>

      <View
        style={styles.canvasWrap}
        onLayout={handleCanvasLayout}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={(e) => handleCanvasTouch(e, true)}
        onResponderMove={(e) => handleCanvasTouch(e, false)}
      >
        <Canvas pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Picture picture={picture} />
        </Canvas>
      </View>

      <View style={styles.controlDeck}>
        <View style={styles.clubRow}>
          <Pressable
            style={[
              styles.clubStepBtn,
              uiPhase !== "aiming" && styles.btnDisabled,
            ]}
            disabled={uiPhase !== "aiming"}
            onPress={() => changeClub(-1)}
          >
            <Text style={styles.clubStepText}>◀ CLUB</Text>
          </Pressable>

          <View style={styles.clubReadout}>
            <Text style={styles.clubCode}>{activeClub.label}</Text>
            <Text style={styles.clubCarry}>
              {activeClub.category === "putter"
                ? `PUTT · ${activeClub.carryYards * 3}FT`
                : `MAX ${activeClub.carryYards}YD`}
            </Text>
          </View>

          <Pressable
            style={[
              styles.clubStepBtn,
              uiPhase !== "aiming" && styles.btnDisabled,
            ]}
            disabled={uiPhase !== "aiming"}
            onPress={() => changeClub(1)}
          >
            <Text style={styles.clubStepText}>CLUB ▶</Text>
          </Pressable>
        </View>

        <View style={styles.actionRow}>
          <View style={styles.aimGroup}>
            <Pressable
              style={[
                styles.aimBtn,
                uiPhase !== "aiming" && styles.btnDisabled,
              ]}
              onPress={() => nudgeAim(-5)}
              onPressIn={() => {
                aimHoldDirRef.current = -2;
              }}
              onPressOut={() => {
                aimHoldDirRef.current = 0;
              }}
            >
              <Text style={styles.aimBtnText}>◀◀</Text>
            </Pressable>
            <Pressable
              style={[
                styles.aimBtn,
                uiPhase !== "aiming" && styles.btnDisabled,
              ]}
              onPress={() => nudgeAim(-1.5)}
              onPressIn={() => {
                aimHoldDirRef.current = -1;
              }}
              onPressOut={() => {
                aimHoldDirRef.current = 0;
              }}
            >
              <Text style={styles.aimBtnText}>◀</Text>
            </Pressable>
            <Pressable
              style={[
                styles.aimBtn,
                uiPhase !== "aiming" && styles.btnDisabled,
              ]}
              onPress={() => nudgeAim(1.5)}
              onPressIn={() => {
                aimHoldDirRef.current = 1;
              }}
              onPressOut={() => {
                aimHoldDirRef.current = 0;
              }}
            >
              <Text style={styles.aimBtnText}>▶</Text>
            </Pressable>
            <Pressable
              style={[
                styles.aimBtn,
                uiPhase !== "aiming" && styles.btnDisabled,
              ]}
              onPress={() => nudgeAim(5)}
              onPressIn={() => {
                aimHoldDirRef.current = 2;
              }}
              onPressOut={() => {
                aimHoldDirRef.current = 0;
              }}
            >
              <Text style={styles.aimBtnText}>▶▶</Text>
            </Pressable>
          </View>

          <Pressable
            style={[
              styles.swingBtn,
              { backgroundColor: swingBtnColor },
              (uiPhase === "ballFlight" ||
                uiPhase === "ballRolling" ||
                uiPhase === "hazardPause") &&
                styles.btnDisabled,
            ]}
            disabled={
              uiPhase === "ballFlight" ||
              uiPhase === "ballRolling" ||
              uiPhase === "hazardPause"
            }
            onPress={handleSwingAction}
          >
            <Text style={styles.swingBtnText}>{swingBtnLabel}</Text>
          </Pressable>
        </View>
      </View>

      <ScorecardModal
        visible={showScorecard}
        scores={scores}
        currentHoleNumber={uiHoleNum}
        difficulty={difficulty}
        isRoundOver={screen === "roundOver"}
        onClose={() => setShowScorecard(false)}
        onRestart={() => startRound(mode, practiceHoleIdx, difficulty)}
        onBackToTitle={() => {
          setShowScorecard(false);
          screenRef.current = "title";
          setScreen("title");
        }}
      />

      <ReturnConfirmOverlay
        visible={showBackConfirm}
        holeNumber={uiHoleNum}
        shotNumber={uiShotNum}
        onStay={handleConfirmStay}
        onReturnTitle={handleConfirmReturnTitle}
        onExitGame={handleConfirmExitGame}
      />
    </View>
  );
});

/**
 * Optional standalone Modal wrapper (kept for backwards compatibility; prefer
 * `useNesGolfEasterEgg()` inside GlobalSearchScreen).
 */
export function NesGolfGame({
  visible,
  onClose,
  audio,
  onRoundComplete,
}: NesGolfGameProps) {
  return (
    <Modal
      visible={visible}
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      {visible ? (
        <NesGolfGameView
          embedded={false}
          onExit={onClose}
          audio={audio}
          onRoundComplete={onRoundComplete}
        />
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: "#000000",
  },
  titleScrollContent: {
    flexGrow: 1,
    justifyContent: "center",
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingBottom: 6,
    gap: 6,
  },
  topBarTitle: {
    color: "#F8D878",
    fontFamily: "monospace",
    fontSize: 12,
    fontWeight: "700",
    flex: 1,
  },
  topBarActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  diffBadge: {
    borderWidth: 1.5,
    borderColor: "#F8D830",
    backgroundColor: "#1E1A08",
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: 4,
  },
  diffBadgeText: {
    color: "#F8D830",
    fontFamily: "monospace",
    fontSize: 10,
    fontWeight: "800",
  },
  topPill: {
    borderWidth: 1.5,
    borderColor: "#3CBCFC",
    backgroundColor: "#0A1422",
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 4,
  },
  topPillExit: {
    borderWidth: 1.5,
    borderColor: "#F83800",
    backgroundColor: "#240A08",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 4,
  },
  topPillText: {
    color: "#FCFCFC",
    fontFamily: "monospace",
    fontSize: 10,
    fontWeight: "700",
  },
  canvasWrap: {
    flex: 1,
    backgroundColor: "#000000",
  },
  controlDeck: {
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 4,
    gap: 8,
    backgroundColor: "#080C12",
    borderTopWidth: 2,
    borderTopColor: "#3CBCFC",
  },
  clubRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  clubStepBtn: {
    backgroundColor: "#142030",
    borderWidth: 1.5,
    borderColor: "#3CBCFC",
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 6,
  },
  clubStepText: {
    color: "#FCFCFC",
    fontFamily: "monospace",
    fontSize: 12,
    fontWeight: "700",
  },
  clubReadout: {
    flex: 1,
    alignItems: "center",
    backgroundColor: "#000000",
    borderWidth: 1.5,
    borderColor: "#3CBCFC",
    paddingVertical: 5,
    borderRadius: 6,
  },
  clubCode: {
    color: "#F8D878",
    fontFamily: "monospace",
    fontSize: 15,
    fontWeight: "800",
  },
  clubCarry: {
    color: "#A8D8F8",
    fontFamily: "monospace",
    fontSize: 10,
    fontWeight: "700",
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  aimGroup: {
    flexDirection: "row",
    gap: 5,
    flex: 1.15,
  },
  aimBtn: {
    flex: 1,
    backgroundColor: "#142030",
    borderWidth: 1.5,
    borderColor: "#3CBCFC",
    paddingVertical: 14,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  aimBtnText: {
    color: "#FCFCFC",
    fontFamily: "monospace",
    fontSize: 14,
    fontWeight: "800",
  },
  swingBtn: {
    flex: 1,
    borderWidth: 2,
    borderColor: "#FCFCFC",
    paddingVertical: 14,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  swingBtnText: {
    color: "#FCFCFC",
    fontFamily: "monospace",
    fontSize: 16,
    fontWeight: "900",
    letterSpacing: 1,
  },
  btnDisabled: {
    opacity: 0.42,
  },
  titleCard: {
    marginHorizontal: 12,
    marginVertical: 6,
    padding: 15,
    backgroundColor: "#040A12",
    borderWidth: 3,
    borderColor: "#3CBCFC",
    borderRadius: 8,
    justifyContent: "center",
    gap: 10,
  },
  titleSuper: {
    color: "#3CBCFC",
    fontFamily: "monospace",
    fontSize: 11,
    fontWeight: "700",
    textAlign: "center",
    letterSpacing: 2,
  },
  titleLogo: {
    color: "#80D010",
    fontFamily: "monospace",
    fontSize: 44,
    fontWeight: "900",
    textAlign: "center",
    letterSpacing: 8,
    textShadowColor: "#005800",
    textShadowOffset: { width: 3, height: 3 },
    textShadowRadius: 0,
  },
  titleTagline: {
    color: "#F8D878",
    fontFamily: "monospace",
    fontSize: 11,
    fontWeight: "700",
    textAlign: "center",
    letterSpacing: 1.2,
  },
  titleDivider: {
    height: 2,
    backgroundColor: "#3CBCFC",
    marginVertical: 2,
  },
  resumeCard: {
    backgroundColor: "#0B2418",
    borderWidth: 2,
    borderColor: "#58F898",
    borderRadius: 6,
    paddingVertical: 11,
    paddingHorizontal: 10,
    alignItems: "center",
    gap: 3,
  },
  resumeTitle: {
    color: "#58F898",
    fontFamily: "monospace",
    fontSize: 14,
    fontWeight: "900",
    letterSpacing: 1.2,
  },
  resumeSub: {
    color: "#D8FCE8",
    fontFamily: "monospace",
    fontSize: 10,
    fontWeight: "700",
  },
  sectionLabel: {
    color: "#A8D8F8",
    fontFamily: "monospace",
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1.5,
  },
  optionRow: {
    flexDirection: "row",
    gap: 6,
  },
  optionChip: {
    flex: 1,
    borderWidth: 2,
    borderColor: "#244460",
    backgroundColor: "#0C1826",
    paddingVertical: 8,
    paddingHorizontal: 5,
    borderRadius: 6,
    alignItems: "center",
  },
  optionChipActive: {
    borderColor: "#F8D830",
    backgroundColor: "#142B44",
  },
  optionChipTitle: {
    color: "#FCFCFC",
    fontFamily: "monospace",
    fontSize: 12,
    fontWeight: "800",
  },
  optionChipSub: {
    color: "#8CC4E8",
    fontFamily: "monospace",
    fontSize: 9,
    marginTop: 2,
    textAlign: "center",
  },
  modeGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  modeChip: {
    width: "48%",
    borderWidth: 2,
    borderColor: "#244460",
    backgroundColor: "#0C1826",
    paddingVertical: 8,
    borderRadius: 6,
    alignItems: "center",
  },
  practicePicker: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#0C1826",
    borderWidth: 1.5,
    borderColor: "#3CBCFC",
    borderRadius: 6,
    padding: 8,
  },
  smallStepBtn: {
    backgroundColor: "#142B44",
    borderWidth: 1.5,
    borderColor: "#3CBCFC",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 4,
  },
  smallStepText: {
    color: "#FCFCFC",
    fontFamily: "monospace",
    fontSize: 14,
    fontWeight: "800",
  },
  practiceHoleTitle: {
    color: "#F8D878",
    fontFamily: "monospace",
    fontSize: 13,
    fontWeight: "800",
  },
  practiceHoleSub: {
    color: "#A8D8F8",
    fontFamily: "monospace",
    fontSize: 10,
    marginTop: 2,
  },
  howToHint: {
    color: "#94B4CC",
    fontFamily: "monospace",
    fontSize: 10,
    textAlign: "center",
    lineHeight: 14,
    marginTop: 2,
  },
  titleActions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 4,
  },
  nesBtnPrimary: {
    flex: 1,
    backgroundColor: "#188838",
    borderWidth: 2,
    borderColor: "#FCFCFC",
    paddingVertical: 13,
    borderRadius: 6,
    alignItems: "center",
  },
  nesBtnPrimaryText: {
    color: "#FCFCFC",
    fontFamily: "monospace",
    fontSize: 14,
    fontWeight: "900",
    letterSpacing: 1.3,
  },
  nesBtnSecondary: {
    paddingHorizontal: 18,
    backgroundColor: "#1A1F28",
    borderWidth: 2,
    borderColor: "#3CBCFC",
    paddingVertical: 13,
    borderRadius: 6,
    alignItems: "center",
  },
  nesBtnSecondaryText: {
    color: "#FCFCFC",
    fontFamily: "monospace",
    fontSize: 14,
    fontWeight: "800",
  },
  nesBtnTitleReturn: {
    backgroundColor: "#142B44",
    borderWidth: 2,
    borderColor: "#F8D830",
    paddingVertical: 12,
    borderRadius: 6,
    alignItems: "center",
  },
  nesBtnTitleReturnText: {
    color: "#F8D830",
    fontFamily: "monospace",
    fontSize: 14,
    fontWeight: "900",
    letterSpacing: 1.2,
  },
  nesBtnDanger: {
    backgroundColor: "#280C0A",
    borderWidth: 2,
    borderColor: "#F83800",
    paddingVertical: 11,
    borderRadius: 6,
    alignItems: "center",
  },
  nesBtnDangerText: {
    color: "#FF8468",
    fontFamily: "monospace",
    fontSize: 13,
    fontWeight: "800",
    letterSpacing: 1.1,
  },
  overlayBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0, 0, 0, 0.86)",
    justifyContent: "center",
    padding: 14,
  },
  confirmBox: {
    backgroundColor: "#040A12",
    borderWidth: 2.5,
    borderColor: "#3CBCFC",
    borderRadius: 8,
    padding: 16,
    gap: 12,
  },
  confirmTitle: {
    color: "#F8D830",
    fontFamily: "monospace",
    fontSize: 16,
    fontWeight: "900",
    textAlign: "center",
    letterSpacing: 1.5,
  },
  confirmSub: {
    color: "#C4DEF2",
    fontFamily: "monospace",
    fontSize: 11,
    textAlign: "center",
    lineHeight: 16,
  },
  confirmActions: {
    gap: 8,
    marginTop: 4,
  },
  scorecardBox: {
    backgroundColor: "#040A12",
    borderWidth: 2.5,
    borderColor: "#3CBCFC",
    borderRadius: 8,
    padding: 12,
    gap: 10,
  },
  scorecardTitle: {
    color: "#F8D830",
    fontFamily: "monospace",
    fontSize: 16,
    fontWeight: "900",
    textAlign: "center",
    letterSpacing: 1.5,
  },
  scorecardSub: {
    color: "#FCFCFC",
    fontFamily: "monospace",
    fontSize: 10,
    textAlign: "center",
  },
  cardHalf: {
    marginBottom: 10,
    borderWidth: 1,
    borderColor: "#244460",
    borderRadius: 4,
    padding: 6,
    backgroundColor: "#08121E",
  },
  cardHalfTitle: {
    color: "#3CBCFC",
    fontFamily: "monospace",
    fontSize: 11,
    fontWeight: "800",
    marginBottom: 4,
  },
  cardRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 2,
  },
  cardCell: {
    flex: 1,
    textAlign: "center",
    color: "#D0E4F4",
    fontFamily: "monospace",
    fontSize: 10,
  },
  cardLabelCell: {
    flex: 1.5,
    textAlign: "left",
    color: "#7FA8C8",
    fontWeight: "700",
  },
  cardTotCell: {
    flex: 1.3,
    fontWeight: "800",
    color: "#3CBCFC",
  },
  cardActiveCell: {
    color: "#F8D830",
    fontWeight: "900",
  },
  scorecardActions: {
    flexDirection: "row",
    gap: 8,
  },
});
