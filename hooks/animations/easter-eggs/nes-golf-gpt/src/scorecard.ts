import { COURSE_HOLES } from './course-data';
import type { GameMode, PlayerScore, RoundState, RoundSummary } from './golf-types';

function playerCountForMode(mode: GameMode): number {
  return mode === 'one-player-stroke' ? 1 : 2;
}

export function createRoundState(mode: GameMode, playerNames?: string[]): RoundState {
  const count = playerCountForMode(mode);
  const names = playerNames?.slice(0, count) ?? (count === 1 ? ['PLAYER 1'] : ['PLAYER 1', 'PLAYER 2']);
  while (names.length < count) names.push(`PLAYER ${names.length + 1}`);
  const players: PlayerScore[] = names.map((name, index) => ({
    id: `player-${index + 1}`,
    name: name.trim() || `PLAYER ${index + 1}`,
    holeScores: Array<number | null>(18).fill(null),
  }));

  return {
    mode,
    players,
    currentHoleIndex: 0,
    activePlayerIndex: 0,
    currentHoleStrokes: Array<number>(count).fill(0),
    currentHolePenaltyStrokes: Array<number>(count).fill(0),
    holeMatchResults: [],
    status: 'in-progress',
  };
}

function assertRoundInProgress(round: RoundState): void {
  if (round.status !== 'in-progress') throw new Error('The round is already complete.');
}

export function recordStroke(round: RoundState): RoundState {
  assertRoundInProgress(round);
  const strokes = [...round.currentHoleStrokes];
  strokes[round.activePlayerIndex] += 1;
  return { ...round, currentHoleStrokes: strokes };
}

export function recordPenaltyStrokes(round: RoundState, count: number, _reason?: string): RoundState {
  assertRoundInProgress(round);
  if (!Number.isInteger(count) || count < 1) throw new RangeError('Penalty count must be a positive integer.');
  const strokes = [...round.currentHoleStrokes];
  const penalties = [...round.currentHolePenaltyStrokes];
  strokes[round.activePlayerIndex] += count;
  penalties[round.activePlayerIndex] += count;
  return { ...round, currentHoleStrokes: strokes, currentHolePenaltyStrokes: penalties };
}

/** In 2-player modes, pass the turn to the opponent if they have not holed out. */
export function passTurn(round: RoundState): RoundState {
  assertRoundInProgress(round);
  if (round.players.length === 1) return round;
  const other = round.activePlayerIndex === 0 ? 1 : 0;
  if (round.players[other].holeScores[round.currentHoleIndex] !== null) return round;
  return { ...round, activePlayerIndex: other };
}

/** Record that the active player's ball is holed and advance the round state. */
export function finishPlayerHole(round: RoundState): RoundState {
  assertRoundInProgress(round);
  const playerIndex = round.activePlayerIndex;
  if (round.currentHoleStrokes[playerIndex] < 1) {
    throw new Error('A player must record at least one stroke before finishing a hole.');
  }
  if (round.players[playerIndex].holeScores[round.currentHoleIndex] !== null) {
    throw new Error('This player has already completed the current hole.');
  }

  const players = round.players.map((player, index) => {
    if (index !== playerIndex) return player;
    const holeScores = [...player.holeScores];
    holeScores[round.currentHoleIndex] = round.currentHoleStrokes[playerIndex];
    return { ...player, holeScores };
  });

  const otherPlayerIndex = players.length === 2 ? (playerIndex === 0 ? 1 : 0) : -1;
  const otherStillPlaying = otherPlayerIndex >= 0 && players[otherPlayerIndex].holeScores[round.currentHoleIndex] === null;
  if (otherStillPlaying) return { ...round, players, activePlayerIndex: otherPlayerIndex };

  let holeMatchResults = round.holeMatchResults;
  if (round.mode === 'two-player-match') {
    const first = players[0].holeScores[round.currentHoleIndex] as number;
    const second = players[1].holeScores[round.currentHoleIndex] as number;
    holeMatchResults = [
      ...holeMatchResults,
      {
        holeNumber: round.currentHoleIndex + 1,
        result: first < second ? 'player-1' : second < first ? 'player-2' : 'halved',
      },
    ];
  }

  const nextHoleIndex = round.currentHoleIndex + 1;
  if (nextHoleIndex >= COURSE_HOLES.length) {
    return {
      ...round,
      players,
      holeMatchResults,
      status: 'complete',
      activePlayerIndex: 0,
    };
  }

  return {
    ...round,
    players,
    holeMatchResults,
    currentHoleIndex: nextHoleIndex,
    activePlayerIndex: 0,
    currentHoleStrokes: Array<number>(players.length).fill(0),
    currentHolePenaltyStrokes: Array<number>(players.length).fill(0),
  };
}

export function getRoundSummaries(round: RoundState): RoundSummary[] {
  return round.players.map((player) => {
    const completedScores = player.holeScores
      .map((score, index) => ({ score, index }))
      .filter((entry): entry is { score: number; index: number } => entry.score !== null);
    const totalStrokes = completedScores.reduce((sum, entry) => sum + entry.score, 0);
    const parForCompletedHoles = completedScores.reduce((sum, entry) => sum + COURSE_HOLES[entry.index].par, 0);
    return {
      playerId: player.id,
      playerName: player.name,
      completedHoles: completedScores.length,
      totalStrokes,
      parForCompletedHoles,
      relativeToPar: totalStrokes - parForCompletedHoles,
      holeScores: [...player.holeScores],
    };
  });
}

export function getMatchPlayStanding(round: RoundState): { player1: number; player2: number; halved: number; leader: 'player-1' | 'player-2' | 'all-square' } {
  const standing = round.holeMatchResults.reduce(
    (total, result) => {
      if (result.result === 'player-1') total.player1 += 1;
      else if (result.result === 'player-2') total.player2 += 1;
      else total.halved += 1;
      return total;
    },
    { player1: 0, player2: 0, halved: 0 },
  );
  return {
    ...standing,
    leader: standing.player1 > standing.player2 ? 'player-1' : standing.player2 > standing.player1 ? 'player-2' : 'all-square',
  };
}
