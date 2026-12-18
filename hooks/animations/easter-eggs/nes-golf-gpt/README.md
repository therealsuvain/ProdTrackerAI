# NES Golf – Phase 1: Gameplay foundation

A standalone TypeScript gameplay/domain module. It has no React, React Native, Skia, Expo or audio dependencies, so it can be imported by the eventual game renderer without coupling the simulation to UI code.

## What's included

- Official 18-hole metadata (yardage, par and handicap), with a runtime integrity check.
- Original club set and manual yardage references.
- 16-direction aim adjustment/snapping (22.5° per step).
- Per-hole, eight-direction wind generation with the original 0–15 MPH range.
- Three-press full-swing state machine: backswing, downswing/power, impact/curve.
- The documented 1W super-shot condition (306 yards).
- Lie modifiers, bunker half-distance rule, shot distance, roll, curve and wind projections.
- Two-press putting resolution with a tunable green-grain effect.
- Manual-specific hazard resolutions: out-of-bounds/woods, water drops, and the three pond-as-OB holes.
- Scorecard and round progression helpers for all three original modes.
- Centralized tuning values for all simulation approximations.

## Source-grounded facts vs. approximations

The hole data, club distance table, game modes, swing-button sequence, aiming increments, wind ranges, bunker distance rule and 1W super-shot distance follow the US NES Golf instruction booklet. The actual original game uses pixel/sub-pixel ball coordinates and frame-by-frame flight logic; this Phase 1 simulation is not yet a ROM-exact implementation.

Values in `golf-tuning.ts` for swing durations, power curve, rough/fringe modifiers, post-flight roll, wind-to-yard conversion, curve magnitude and grain force are implementation starting points. They are deliberately centralized so playtesting can tune them. Phase 2 will connect them to actual course geometry and ball-flight animation.

## Add to the app

Copy `src/nes-golf/` into your project's hooks/animations/easter-eggs or feature-module location. Keep it separate from the Easter egg matcher/registry. The existing Easter egg should only launch the future `GolfGame` screen/component; the engine itself must not know how it was opened.

Suggested eventual structure:

```text
nes-golf/
  GolfGame.tsx             # Phase 2+ screen/container
  src/
    course-data.ts
    club-data.ts
    golf-types.ts
    golf-tuning.ts
    swing-engine.ts
    shot-engine.ts
    putting-engine.ts
    scorecard.ts
    index.ts
  renderer/                 # Phase 2
  audio/                    # Phase 3/4
```

## Basic use

```ts
import {
  createSwingState,
  advanceSwing,
  pressSwingButton,
  calculateShot,
  createRoundState,
  recordStroke,
  finishPlayerHole,
} from './src';

let swing = createSwingState();
swing = pressSwingButton(swing);       // A: start backswing
swing = advanceSwing(swing, 900);      // let meter travel
swing = pressSwingButton(swing);       // A: lock power / start downswing
swing = advanceSwing(swing, 300);      // let meter move toward impact
swing = pressSwingButton(swing);       // A: lock impact

const shot = calculateShot({
  club: '1W', lie: 'tee', swing, aimDegrees: 0,
  wind: { direction: 'NE', speedMph: 4 },
});

let round = createRoundState('one-player-stroke', ['PLAYER 1']);
round = recordStroke(round);
// Call finishPlayerHole(round) when the renderer/ball simulation confirms the ball is holed.
```

## Scorekeeping flow

- Call `recordStroke()` after each actual club strike.
- Call `recordPenaltyStrokes()` for rule penalties.
- In two-player modes, call `passTurn()` after a player's shot if the opponent should play next.
- Call `finishPlayerHole()` when that player's ball is holed. It records the score and moves to the opponent or next hole.
- Use `getRoundSummaries()` and `getMatchPlayStanding()` for score UI.

The engine does not yet decide whether the ball reaches a hazard or cup. That requires the per-hole terrain maps being authored in Phase 2; this is intentional rather than inventing hole geometry from yardage alone.
