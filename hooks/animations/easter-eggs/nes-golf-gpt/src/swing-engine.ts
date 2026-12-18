import type { SwingState } from './golf-types';
import { GOLF_TUNING } from './golf-tuning';

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

export function createSwingState(): SwingState {
  return {
    phase: 'ready',
    markerPosition: 1,
    phaseElapsedMs: 0,
    backswingStopPosition: null,
    downswingStartPosition: null,
    powerFactor: null,
    impactError: null,
  };
}

/** Advance the meter by elapsed time. Call from requestAnimationFrame or a game loop. */
export function advanceSwing(state: SwingState, deltaMs: number): SwingState {
  if (!Number.isFinite(deltaMs) || deltaMs < 0) throw new RangeError('deltaMs must be a non-negative finite number.');
  if (state.phase === 'ready' || state.phase === 'complete' || deltaMs === 0) return state;

  const phaseElapsedMs = state.phaseElapsedMs + deltaMs;
  if (state.phase === 'backswing') {
    const progress = Math.min(1, phaseElapsedMs / GOLF_TUNING.swing.backswingDurationMs);
    return { ...state, phaseElapsedMs, markerPosition: clamp01(1 - progress) };
  }

  const start = state.downswingStartPosition ?? state.markerPosition;
  const availableDistance = 1 - start;
  const progress = Math.min(1, phaseElapsedMs / GOLF_TUNING.swing.downswingDurationMs);
  return { ...state, phaseElapsedMs, markerPosition: clamp01(start + availableDistance * progress) };
}

/**
 * Press A. Press 1 starts the backswing, press 2 locks power and starts the
 * downswing, and press 3 locks impact/curve. This is the manual's three-press flow.
 */
export function pressSwingButton(state: SwingState): SwingState {
  if (state.phase === 'ready') {
    return { ...createSwingState(), phase: 'backswing', markerPosition: 1 };
  }

  if (state.phase === 'backswing') {
    const stopPosition = clamp01(state.markerPosition);
    const rawPower = Math.pow(1 - stopPosition, GOLF_TUNING.swing.powerExponent);
    const powerFactor = GOLF_TUNING.swing.minimumPower +
      (1 - GOLF_TUNING.swing.minimumPower) * rawPower;
    return {
      ...state,
      phase: 'downswing',
      phaseElapsedMs: 0,
      backswingStopPosition: stopPosition,
      downswingStartPosition: stopPosition,
      powerFactor,
    };
  }

  if (state.phase === 'downswing') {
    return {
      ...state,
      phase: 'complete',
      impactError: state.markerPosition - GOLF_TUNING.swing.straightImpactPosition,
    };
  }

  // Ignore extra A presses until the shot result has been consumed and reset.
  return state;
}

export function isSwingReadyToResolve(state: SwingState): boolean {
  return state.phase === 'complete' && state.powerFactor !== null && state.impactError !== null;
}
