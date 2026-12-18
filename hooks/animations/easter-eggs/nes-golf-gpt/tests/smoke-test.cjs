const assert = require('node:assert/strict');
const game = require('../dist/index.js');

game.validateCourseData();
assert.equal(game.COURSE_HOLES.length, 18);
assert.equal(game.COURSE_TOTALS.totalYards, 6889);
assert.equal(game.COURSE_TOTALS.totalPar, 72);
assert.equal(game.CLUBS.length, 14);
assert.equal(game.getClub('1W').fairwayYards, 262);
assert.equal(game.getClub('1W').bunkerYards, 131);
assert.equal(game.snapAimToOriginalDirection(23), 22.5);
assert.equal(game.adjustAim(0, -1), 337.5);
assert.deepEqual(game.generateHoleWind(() => 0.5), { direction: 'S', speedMph: 8 });
assert.deepEqual(game.resolveHazard('pond', 5), { hazard: 'pond', penaltyStrokes: 2, action: 'replay-from-previous-position' });
assert.deepEqual(game.resolveHazard('pond', 4), { hazard: 'pond', penaltyStrokes: 1, action: 'drop-at-designated-location' });

let swing = game.createSwingState();
swing = game.pressSwingButton(swing);
swing = game.advanceSwing(swing, 1050);
assert.equal(swing.markerPosition, 0);
swing = game.pressSwingButton(swing);
swing = game.advanceSwing(swing, 516.8);
swing = game.pressSwingButton(swing);
assert.equal(game.isSwingReadyToResolve(swing), true);
const shot = game.calculateShot({ club: '1W', lie: 'tee', swing, aimDegrees: 0, wind: { direction: null, speedMph: 0 } });
assert.equal(shot.isSuperShot, true);
assert.equal(shot.carryYards, 306);
const bunkerShot = game.calculateShot({ club: '1W', lie: 'bunker', swing, aimDegrees: 0, wind: { direction: null, speedMph: 0 } });
assert.equal(bunkerShot.nominalCarryYards, 131);
assert.equal(bunkerShot.isSuperShot, false);
const slice = game.calculateShot({ club: '7I', lie: 'fairway', swing: { ...swing, impactError: -0.12 }, aimDegrees: 0, wind: { direction: null, speedMph: 0 } });
const hook = game.calculateShot({ club: '7I', lie: 'fairway', swing: { ...swing, impactError: 0.12 }, aimDegrees: 0, wind: { direction: null, speedMph: 0 } });
assert.equal(slice.curve, 'slice');
assert.equal(hook.curve, 'hook');

const putt = game.calculatePutt({ downswingStartPosition: 0, targetDistanceYards: 20, aimDegrees: 0, grainDirectionDegrees: 0, grainStrength: 0 });
assert.equal(putt.baseRollYards, 33);
assert.equal(putt.overshootYards, 13);
assert.equal(putt.remainingDistanceYards, 0);

let round = game.createRoundState('two-player-match', ['A', 'B']);
round = game.recordStroke(round);
round = game.finishPlayerHole(round);
assert.equal(round.activePlayerIndex, 1);
round = game.recordStroke(round);
round = game.recordPenaltyStrokes(round, 1, 'water');
round = game.finishPlayerHole(round);
assert.equal(round.currentHoleIndex, 1);
assert.equal(round.holeMatchResults[0].result, 'player-1');
assert.deepEqual(game.getMatchPlayStanding(round), { player1: 1, player2: 0, halved: 0, leader: 'player-1' });

for (const mode of ['one-player-stroke', 'two-player-stroke', 'two-player-match']) {
  let completeRound = game.createRoundState(mode);
  while (completeRound.status !== 'complete') {
    completeRound = game.recordStroke(completeRound);
    completeRound = game.finishPlayerHole(completeRound);
  }
  assert.equal(game.getRoundSummaries(completeRound)[0].completedHoles, 18);
  if (mode !== 'one-player-stroke') assert.equal(game.getRoundSummaries(completeRound)[1].completedHoles, 18);
}

console.log('NES Golf Phase 1 smoke tests passed.');
