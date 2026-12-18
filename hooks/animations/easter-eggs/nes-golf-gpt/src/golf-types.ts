/** Core domain types for the NES Golf-inspired game. No React Native dependencies. */

export type GameMode = 'one-player-stroke' | 'two-player-stroke' | 'two-player-match';
export type Nine = 'out' | 'in';
export type Lie = 'tee' | 'fairway' | 'rough' | 'bunker' | 'fringe' | 'green';
export type ClubId =
  | '1W' | '3W' | '4W'
  | '1I' | '3I' | '4I' | '5I' | '6I' | '7I' | '8I' | '9I'
  | 'PW' | 'SW' | 'PT';

export type CompassDirection = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW';

/** Wind direction describes the direction the wind is blowing TOWARD. */
export interface Wind {
  direction: CompassDirection | null;
  speedMph: number;
}

export interface HoleDefinition {
  number: number;
  nine: Nine;
  yards: number;
  par: 3 | 4 | 5;
  handicap: number;
}

export interface ClubDefinition {
  id: ClubId;
  label: string;
  type: 'wood' | 'iron' | 'wedge' | 'putter';
  fairwayYards: number;
  bunkerYards: number;
}

export type SwingPhase = 'ready' | 'backswing' | 'downswing' | 'complete';

export interface SwingState {
  phase: SwingPhase;
  /** Normalized meter coordinate: 0 = far left, 1 = far right. */
  markerPosition: number;
  phaseElapsedMs: number;
  backswingStopPosition: number | null;
  downswingStartPosition: number | null;
  powerFactor: number | null;
  impactError: number | null;
}

export type ShotCurve = 'straight' | 'slice' | 'hook';

export interface ShotInput {
  club: ClubId;
  lie: Lie;
  swing: SwingState;
  aimDegrees: number;
  wind: Wind;
}

export interface ShotResult {
  club: ClubId;
  lie: Lie;
  aimDegrees: number;
  curve: ShotCurve;
  /** Absolute impact timing error relative to the straight-shot line. */
  impactError: number;
  impactQuality: number;
  powerFactor: number;
  isSuperShot: boolean;
  nominalCarryYards: number;
  carryYards: number;
  rollYards: number;
  totalDistanceYards: number;
  windCarryAdjustmentYards: number;
  lateralDriftYards: number;
}

export interface PuttInput {
  /** Position where the second A press starts the putting downswing, 0..1. */
  downswingStartPosition: number;
  targetDistanceYards: number;
  aimDegrees: number;
  grainDirectionDegrees: number;
  grainStrength: number;
}

export interface PuttResult {
  powerFactor: number;
  baseRollYards: number;
  grainAdjustmentYards: number;
  finalRollYards: number;
  lateralBreakYards: number;
  remainingDistanceYards: number;
  overshootYards: number;
}

export type HazardType = 'woods' | 'out-of-bounds' | 'off-screen' | 'pond' | 'water' | 'river' | 'ocean';
export interface HazardResolution {
  hazard: HazardType;
  penaltyStrokes: 1 | 2;
  action: 'replay-from-previous-position' | 'drop-at-designated-location';
}

export interface PlayerScore {
  id: string;
  name: string;
  holeScores: Array<number | null>;
}

export interface HoleMatchResult {
  holeNumber: number;
  result: 'player-1' | 'player-2' | 'halved';
}

export interface RoundState {
  mode: GameMode;
  players: PlayerScore[];
  currentHoleIndex: number;
  activePlayerIndex: number;
  currentHoleStrokes: number[];
  currentHolePenaltyStrokes: number[];
  holeMatchResults: HoleMatchResult[];
  status: 'in-progress' | 'complete';
}

export interface RoundSummary {
  playerId: string;
  playerName: string;
  completedHoles: number;
  totalStrokes: number;
  parForCompletedHoles: number;
  relativeToPar: number;
  holeScores: Array<number | null>;
}
