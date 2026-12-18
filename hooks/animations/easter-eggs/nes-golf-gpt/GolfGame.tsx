import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  SafeAreaView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  CLUBS,
  adjustAim,
  advanceSwing,
  calculatePutt,
  calculateShot,
  classifyHoleOneLie,
  createRoundState,
  createSwingState,
  finishPlayerHole,
  getClub,
  getDistanceToHoleOneCup,
  getHoleOneMapPoint,
  getNextClub,
  generateHoleWind,
  applyPuttMovement,
  recordPenaltyStrokes,
  recordStroke,
  resolveHoleOneShot,
  pressSwingButton,
} from './src';
import type { ClubId, Lie, RoundState, ShotResult, SwingState } from './src/golf-types';
import {
  HOLE_ONE_GRAIN_DIRECTION_DEGREES,
  HOLE_ONE_GRAIN_STRENGTH,
  HOLE_ONE_LENGTH_YARDS,
  HOLE_ONE_PAR,
  type HolePosition,
  type MapPoint,
} from './src/simulation/hole-one';
import { GOLF_PRESENTATION_TUNING } from './src/presentation-tuning';
import { NesGolfScreenRenderer } from './src/renderer/NesGolfScreenRenderer';
import type { GolfFlightAnimation } from './src/renderer/NesGolfCourseCanvas';
import { SwingMeter } from './src/renderer/SwingMeter';

export interface GolfGameProps {
  onExit?: () => void;
}

interface PuttingMeterState {
  marker: number;
  startedAt: number;
}

interface PendingFlight extends GolfFlightAnimation {
  isPutt: boolean;
  curve?: 'straight' | 'slice' | 'hook';
  finalPosition: HolePosition;
  finalMapPoint: MapPoint;
  finalLie: Lie;
  message: string;
  holeOut: boolean;
}

const TEE_POSITION: HolePosition = { progressYards: 0, lateralYards: 0 };
const CUP_POSITION: HolePosition = { progressYards: HOLE_ONE_LENGTH_YARDS, lateralYards: 0 };

function getRecommendedClub(distanceYards: number, nextLie: Lie): ClubId {
  if (distanceYards <= GOLF_PRESENTATION_TUNING.gameplay.puttingAutoSelectDistanceYards &&
      (nextLie === 'green' || nextLie === 'fringe')) return 'PT';
  const usable = CLUBS.filter((club) => club.id !== 'PT');
  const underDistance = usable.filter((club) => club.fairwayYards <= distanceYards);
  if (underDistance.length) return underDistance.reduce((best, club) => club.fairwayYards > best.fairwayYards ? club : best).id;
  return usable.reduce((best, club) => Math.abs(club.fairwayYards - distanceYards) < Math.abs(best.fairwayYards - distanceYards) ? club : best).id;
}

function getWindArrow(direction: string | null): string {
  switch (direction) {
    case 'N': return '↑';
    case 'NE': return '↗';
    case 'E': return '→';
    case 'SE': return '↘';
    case 'S': return '↓';
    case 'SW': return '↙';
    case 'W': return '←';
    case 'NW': return '↖';
    default: return '·';
  }
}

function getScoreLabel(strokes: number, par: number): string {
  const difference = strokes - par;
  if (difference <= -3) return 'ALBATROSS';
  if (difference === -2) return 'EAGLE';
  if (difference === -1) return 'BIRDIE';
  if (difference === 0) return 'PAR';
  if (difference === 1) return 'BOGEY';
  if (difference === 2) return 'DOUBLE BOGEY';
  return `+${difference}`;
}

const lieLabel: Record<Lie, string> = {
  tee: 'TEE', fairway: 'FAIRWAY', rough: 'ROUGH', bunker: 'BUNKER', fringe: 'FRINGE', green: 'GREEN',
};

export default function GolfGame({ onExit }: GolfGameProps) {
  const [round, setRound] = useState<RoundState>(() => createRoundState('one-player-stroke', ['PLAYER 1']));
  const roundRef = useRef(round);
  const [ballWorld, setBallWorld] = useState<HolePosition>(TEE_POSITION);
  const [ballMap, setBallMap] = useState<MapPoint>(() => getHoleOneMapPoint(TEE_POSITION));
  const [lie, setLie] = useState<Lie>('tee');
  const [club, setClub] = useState<ClubId>('1W');
  const [aimDegrees, setAimDegrees] = useState(0);
  const [wind] = useState(() => generateHoleWind());
  const [swing, setSwing] = useState<SwingState>(() => createSwingState());
  const swingRef = useRef(swing);
  const [puttingMeter, setPuttingMeter] = useState<PuttingMeterState | null>(null);
  const [flight, setFlight] = useState<PendingFlight | null>(null);
  const flightRef = useRef<PendingFlight | null>(null);
  const flightIdRef = useRef(0);
  const [statusText, setStatusText] = useState('READY TO PLAY');
  const [lastShot, setLastShot] = useState<ShotResult | null>(null);
  const [holeComplete, setHoleComplete] = useState(false);
  const [completedHoleScore, setCompletedHoleScore] = useState<number | null>(null);

  const strokes = round.currentHoleStrokes[0] ?? 0;
  const distanceToCup = useMemo(() => getDistanceToHoleOneCup(ballWorld), [ballWorld]);
  const clubDefinition = getClub(club);
  const isPutting = club === 'PT';
  const actionDisabled = !!flight || holeComplete;
  const controlsDisabled = actionDisabled || swing.phase !== 'ready' || puttingMeter !== null;

  const updateRound = useCallback((next: RoundState) => {
    roundRef.current = next;
    setRound(next);
  }, []);

  const updateSwing = useCallback((next: SwingState) => {
    swingRef.current = next;
    setSwing(next);
  }, []);

  useEffect(() => {
    if (swing.phase !== 'backswing' && swing.phase !== 'downswing') return;
    let previousTime = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      const delta = now - previousTime;
      previousTime = now;
      const next = advanceSwing(swingRef.current, delta);
      swingRef.current = next;
      setSwing(next);
    }, 16);
    return () => clearInterval(timer);
  }, [swing.phase]);

  useEffect(() => {
    if (!puttingMeter) return;
    const start = puttingMeter.startedAt;
    const timer = setInterval(() => {
      const marker = Math.max(0, 1 - (Date.now() - start) / GOLF_PRESENTATION_TUNING.swing.puttingMeterDurationMs);
      setPuttingMeter((current) => current && current.startedAt === start ? { ...current, marker } : current);
    }, 16);
    return () => clearInterval(timer);
  }, [puttingMeter?.startedAt]);

  const beginFlight = useCallback((input: Omit<PendingFlight, 'id'>) => {
    const pending: PendingFlight = { ...input, id: ++flightIdRef.current };
    flightRef.current = pending;
    setFlight(pending);
    setStatusText('BALL IN FLIGHT');
  }, []);

  const handleFlightComplete = useCallback((id: number) => {
    const pending = flightRef.current;
    if (!pending || pending.id !== id) return;
    flightRef.current = null;
    setFlight(null);
    setBallWorld(pending.finalPosition);
    setBallMap(pending.finalMapPoint);
    setLie(pending.finalLie);
    setStatusText(pending.message);

    if (pending.holeOut) {
      const finalScore = roundRef.current.currentHoleStrokes[0] ?? 0;
      const completedRound = finishPlayerHole(roundRef.current);
      updateRound(completedRound);
      setCompletedHoleScore(finalScore);
      setHoleComplete(true);
      setStatusText('BALL IN THE CUP! HOLE COMPLETE.');
    }
  }, [updateRound]);

  const resolveFullShot = useCallback((completedSwing: SwingState) => {
    try {
      const shot = calculateShot({
        club,
        lie,
        swing: completedSwing,
        aimDegrees,
        wind,
      });
      let nextRound = recordStroke(roundRef.current);
      const landing = resolveHoleOneShot(ballWorld, shot);
      if (landing.penaltyStrokes > 0) {
        nextRound = recordPenaltyStrokes(nextRound, landing.penaltyStrokes, landing.hazard ?? undefined);
      }
      updateRound(nextRound);
      setLastShot(shot);

      const holeOut = landing.hazard === null &&
        getDistanceToHoleOneCup(landing.finalPosition) <= GOLF_PRESENTATION_TUNING.gameplay.holeOutRadiusYards;
      const finalPosition = holeOut ? CUP_POSITION : landing.finalPosition;
      const finalMapPoint = holeOut ? getHoleOneMapPoint(CUP_POSITION) : landing.finalMapPoint;
      const distanceAfterShot = getDistanceToHoleOneCup(finalPosition);
      const nextLie = holeOut ? 'green' : landing.lie;

      beginFlight({
        from: ballMap,
        to: landing.impactMapPoint,
        durationMs: GOLF_PRESENTATION_TUNING.swing.fullShotFlightDurationMs,
        arcHeightPx: GOLF_PRESENTATION_TUNING.swing.ballArcHeightPx,
        isPutt: false,
        curve: shot.curve,
        finalPosition,
        finalMapPoint,
        finalLie: nextLie,
        message: holeOut ? 'HOLED OUT!' : landing.message,
        holeOut,
      });
      if (!holeOut && landing.hazard === null) setClub(getRecommendedClub(distanceAfterShot, nextLie));
    } catch (error) {
      setStatusText(error instanceof Error ? error.message.toUpperCase() : 'SHOT ERROR');
    } finally {
      updateSwing(createSwingState());
    }
  }, [aimDegrees, ballMap, ballWorld, beginFlight, club, lie, updateRound, updateSwing, wind]);

  const resolvePutt = useCallback((markerPosition: number) => {
    const targetDistance = getDistanceToHoleOneCup(ballWorld);
    const result = calculatePutt({
      downswingStartPosition: markerPosition,
      targetDistanceYards: targetDistance,
      aimDegrees: 0,
      grainDirectionDegrees: HOLE_ONE_GRAIN_DIRECTION_DEGREES,
      grainStrength: HOLE_ONE_GRAIN_STRENGTH,
    });
    const movedPosition = applyPuttMovement(ballWorld, result.finalRollYards, result.lateralBreakYards);
    const holeOut = getDistanceToHoleOneCup(movedPosition) <= GOLF_PRESENTATION_TUNING.gameplay.holeOutRadiusYards;
    const finalPosition = holeOut ? CUP_POSITION : movedPosition;
    const finalLie: Lie = holeOut ? 'green' : classifyHoleOneLie(finalPosition);

    const nextRound = recordStroke(roundRef.current);
    updateRound(nextRound);
    setLastShot(null);
    setPuttingMeter(null);
    beginFlight({
      from: ballMap,
      to: getHoleOneMapPoint(movedPosition),
      durationMs: GOLF_PRESENTATION_TUNING.swing.puttFlightDurationMs,
      arcHeightPx: 3,
      isPutt: true,
      finalPosition,
      finalMapPoint: getHoleOneMapPoint(finalPosition),
      finalLie,
      message: holeOut ? 'PUTT MADE!' : result.overshootYards > 0.05 ? 'PAST THE CUP.' : 'PUTT COMPLETE.',
      holeOut,
    });
  }, [ballMap, ballWorld, beginFlight, updateRound]);

  const pressAction = useCallback(() => {
    if (actionDisabled) return;
    if (isPutting) {
      if (!puttingMeter) {
        setPuttingMeter({ marker: 1, startedAt: Date.now() });
        setStatusText('PUTT BACKSWING · SET DISTANCE');
      } else {
        resolvePutt(puttingMeter.marker);
      }
      return;
    }

    const next = pressSwingButton(swingRef.current);
    updateSwing(next);
    if (next.phase === 'backswing') setStatusText('BACKSWING · SET POWER');
    else if (next.phase === 'downswing') setStatusText('DOWNSWING · TIME THE IMPACT');
    else if (next.phase === 'complete') resolveFullShot(next);
  }, [actionDisabled, isPutting, puttingMeter, resolveFullShot, resolvePutt, updateSwing]);

  const changeClub = useCallback((direction: -1 | 1) => {
    if (controlsDisabled) return;
    setClub((current) => getNextClub(current, direction));
    setPuttingMeter(null);
    updateSwing(createSwingState());
  }, [controlsDisabled, updateSwing]);

  const adjustHeading = useCallback((direction: -1 | 1) => {
    if (controlsDisabled) return;
    setAimDegrees((current) => adjustAim(current, direction));
  }, [controlsDisabled]);

  const restartHole = useCallback(() => {
    const freshRound = createRoundState('one-player-stroke', ['PLAYER 1']);
    updateRound(freshRound);
    setBallWorld(TEE_POSITION);
    setBallMap(getHoleOneMapPoint(TEE_POSITION));
    setLie('tee');
    setClub('1W');
    setAimDegrees(0);
    updateSwing(createSwingState());
    setPuttingMeter(null);
    setFlight(null);
    flightRef.current = null;
    setStatusText('READY TO PLAY');
    setLastShot(null);
    setHoleComplete(false);
    setCompletedHoleScore(null);
  }, [updateRound, updateSwing]);

  const actionLabel = holeComplete
    ? 'HOLE COMPLETE'
    : isPutting
      ? puttingMeter ? 'A  ·  PUTT' : 'A  ·  START PUTT'
      : swing.phase === 'ready'
        ? 'A  ·  START SWING'
        : swing.phase === 'backswing'
          ? 'A  ·  LOCK POWER'
          : swing.phase === 'downswing'
            ? 'A  ·  HIT'
            : 'SHOT LOCKED';

  const displayedStrokes = holeComplete ? (completedHoleScore ?? strokes) : strokes;
  const scoreDifference = displayedStrokes - HOLE_ONE_PAR;
  const scoreDisplay = displayedStrokes === 0 ? '—' : scoreDifference === 0 ? 'E' : scoreDifference > 0 ? `+${scoreDifference}` : `${scoreDifference}`;

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar hidden />
      <View style={styles.screen}>
        <View style={styles.header}>
          <View>
            <Text style={styles.logo}>GOLF</Text>
            <Text style={styles.subtitle}>ENTERTAINMENT SYSTEM</Text>
          </View>
          <View style={styles.holeHeader}>
            <Text style={styles.holeNumber}>HOLE 1</Text>
            <Text style={styles.holeMeta}>PAR {HOLE_ONE_PAR}  ·  {HOLE_ONE_LENGTH_YARDS} YD</Text>
          </View>
          {onExit ? (
            <Pressable onPress={onExit} style={styles.exitButton} accessibilityRole="button">
              <Text style={styles.exitText}>EXIT</Text>
            </Pressable>
          ) : <View style={styles.exitPlaceholder} />}
        </View>

        <View style={styles.mapWrap}>
          <NesGolfScreenRenderer
            ballPosition={ballMap}
            ballWorldPosition={ballWorld}
            aimDegrees={aimDegrees}
            strokes={displayedStrokes}
            score={scoreDisplay}
            flight={flight}
            onFlightComplete={handleFlightComplete}
          />
        </View>

        <View style={styles.statusRow}>
          <View style={styles.statusPanel}>
            <Text style={styles.smallLabel}>SHOT / SCORE</Text>
            <Text style={styles.statusValue}>{displayedStrokes || '—'}  /  {scoreDisplay}</Text>
          </View>
          <View style={styles.statusPanel}>
            <Text style={styles.smallLabel}>WIND</Text>
            <Text style={styles.statusValue}>{getWindArrow(wind.direction)} {wind.speedMph} MPH</Text>
          </View>
          <View style={styles.statusPanel}>
            <Text style={styles.smallLabel}>LIE</Text>
            <Text style={styles.statusValue}>{lieLabel[lie]}</Text>
          </View>
        </View>

        <View style={styles.statusMessage}>
          <Text numberOfLines={1} style={styles.messageText}>{statusText}</Text>
          <Text style={styles.distanceText}>{Math.max(0, distanceToCup).toFixed(1)} YD TO CUP</Text>
        </View>

        <View style={styles.clubRow}>
          <Pressable disabled={controlsDisabled} onPress={() => changeClub(-1)} style={[styles.clubArrow, controlsDisabled && styles.disabled]}>
            <Text style={styles.controlText}>◀</Text>
          </Pressable>
          <View style={styles.clubCenter}>
            <Text style={styles.smallLabel}>CLUB SELECT</Text>
            <Text style={styles.clubName}>{clubDefinition.id}  ·  {clubDefinition.label}</Text>
          </View>
          <Pressable disabled={controlsDisabled} onPress={() => changeClub(1)} style={[styles.clubArrow, controlsDisabled && styles.disabled]}>
            <Text style={styles.controlText}>▶</Text>
          </Pressable>
          <View style={styles.clubDistance}>
            <Text style={styles.smallLabel}>REF.</Text>
            <Text style={styles.clubYards}>{clubDefinition.fairwayYards} YD</Text>
          </View>
        </View>

        <SwingMeter swing={swing} putting={isPutting} puttingMarker={puttingMeter?.marker ?? null} />

        {holeComplete ? (
          <View style={styles.completePanel}>
            <View style={styles.completeCopy}>
              <Text style={styles.completeTitle}>HOLE 1 COMPLETE</Text>
              <Text style={styles.completeSub}>{completedHoleScore ?? strokes} STROKES  ·  {getScoreLabel(completedHoleScore ?? strokes, HOLE_ONE_PAR)}</Text>
            </View>
            <Pressable onPress={restartHole} style={styles.restartButton}>
              <Text style={styles.restartText}>PLAY AGAIN</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.controlsRow}>
            <Pressable disabled={controlsDisabled} onPress={() => adjustHeading(-1)} style={[styles.directionButton, controlsDisabled && styles.disabled]}>
              <Text style={styles.controlText}>◀ AIM</Text>
            </Pressable>
            <View style={styles.aimReadout}>
              <Text style={styles.smallLabel}>AIM</Text>
              <Text style={styles.aimValue}>{aimDegrees.toFixed(1)}°</Text>
            </View>
            <Pressable disabled={actionDisabled} onPress={pressAction} style={[styles.actionButton, actionDisabled && styles.disabled]}>
              <Text style={styles.actionButtonText}>{actionLabel}</Text>
            </Pressable>
            <Pressable disabled={controlsDisabled} onPress={() => adjustHeading(1)} style={[styles.directionButton, controlsDisabled && styles.disabled]}>
              <Text style={styles.controlText}>AIM ▶</Text>
            </Pressable>
          </View>
        )}

        {lastShot ? (
          <Text style={styles.lastShotText}>
            {lastShot.isSuperShot ? 'SUPER SHOT!  ' : ''}
            {lastShot.totalDistanceYards.toFixed(0)} YD  ·  {lastShot.curve.toUpperCase()}
          </Text>
        ) : (
          <Text style={styles.footerText}>3-PRESS SWING  ·  2-PRESS PUTT  ·  16-WAY AIM</Text>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, width: '100%', backgroundColor: '#07090c' },
  screen: { flex: 1, width: '100%', minHeight: 0, backgroundColor: '#07090c', paddingHorizontal: 10, paddingTop: 5, paddingBottom: 8, gap: 7 },
  header: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 2, borderBottomColor: '#285d91', paddingBottom: 5 },
  logo: { color: '#f5edbc', fontSize: 22, fontWeight: '900', letterSpacing: 2, lineHeight: 23 },
  subtitle: { color: '#f4cb4f', fontSize: 7, fontWeight: '900', letterSpacing: 1.1 },
  holeHeader: { alignItems: 'center', flex: 1 },
  holeNumber: { color: '#70d5f8', fontSize: 15, fontWeight: '900', letterSpacing: 1 },
  holeMeta: { color: '#ecedcf', fontSize: 9, fontWeight: '800', letterSpacing: 0.7 },
  exitButton: { borderWidth: 2, borderColor: '#507e9f', paddingVertical: 6, paddingHorizontal: 10 },
  exitText: { color: '#f5edbc', fontSize: 10, fontWeight: '900' },
  exitPlaceholder: { width: 43 },
  // Take all vertical space left between the header and the controls.
  // The previous aspect-ratio-sized child left a large unused band on phones.
  mapWrap: { flex: 1, width: '100%', minHeight: 0 },
  statusRow: { flexDirection: 'row', gap: 5 },
  statusPanel: { flex: 1, minHeight: 42, paddingHorizontal: 7, paddingVertical: 5, backgroundColor: '#101a28', borderWidth: 1, borderColor: '#2a659b', alignItems: 'center', justifyContent: 'center' },
  smallLabel: { color: '#8eacb8', fontSize: 8, fontWeight: '900', letterSpacing: 0.8 },
  statusValue: { color: '#f3f0da', fontSize: 12, fontWeight: '900', marginTop: 2 },
  statusRowText: { color: '#fff' },
  statusMessage: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 3, minHeight: 18 },
  messageText: { color: '#f2d96f', fontSize: 9, fontWeight: '900', flex: 1 },
  distanceText: { color: '#8fdcf2', fontSize: 9, fontWeight: '900', marginLeft: 8 },
  clubRow: { minHeight: 39, flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderBottomWidth: 1, borderColor: '#2b5f86', backgroundColor: '#0c1420' },
  clubArrow: { width: 38, height: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: '#142a3c' },
  clubCenter: { flex: 1, alignItems: 'center' },
  clubName: { color: '#f5edbc', fontSize: 11, fontWeight: '900', marginTop: 2 },
  clubDistance: { minWidth: 53, alignItems: 'center', borderLeftWidth: 1, borderColor: '#2b5f86', paddingHorizontal: 4 },
  clubYards: { color: '#91def6', fontSize: 9, fontWeight: '900', marginTop: 3 },
  disabled: { opacity: 0.4 },
  controlText: { color: '#f4edc7', fontSize: 10, fontWeight: '900' },
  controlsRow: { minHeight: 43, flexDirection: 'row', alignItems: 'stretch', gap: 5 },
  directionButton: { flex: 1, backgroundColor: '#12283b', borderWidth: 2, borderColor: '#4c7892', justifyContent: 'center', alignItems: 'center' },
  aimReadout: { width: 42, justifyContent: 'center', alignItems: 'center', backgroundColor: '#101a28' },
  aimValue: { color: '#f5edbc', fontSize: 10, fontWeight: '900' },
  actionButton: { flex: 1.35, backgroundColor: '#087ed0', borderWidth: 2, borderColor: '#86dcff', justifyContent: 'center', alignItems: 'center', paddingHorizontal: 3 },
  actionButtonText: { color: '#fffbe5', fontSize: 10, fontWeight: '900', textAlign: 'center' },
  footerText: { textAlign: 'center', color: '#607b8d', fontSize: 8, fontWeight: '900', letterSpacing: 0.9 },
  lastShotText: { textAlign: 'center', color: '#f4d55e', fontSize: 9, fontWeight: '900' },
  completePanel: { minHeight: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#0e261b', borderWidth: 2, borderColor: '#5e9b42', paddingHorizontal: 9 },
  completeCopy: { flex: 1 },
  completeTitle: { color: '#b6ed7a', fontSize: 11, fontWeight: '900', letterSpacing: 0.8 },
  completeSub: { color: '#f5edbc', fontSize: 9, fontWeight: '800', marginTop: 2 },
  restartButton: { backgroundColor: '#247d36', borderWidth: 2, borderColor: '#a1db69', paddingHorizontal: 10, paddingVertical: 9 },
  restartText: { color: '#fffbe5', fontSize: 10, fontWeight: '900' },
});
