import type { HoleDefinition } from './golf-types';

/**
 * Official hole lengths, pars and handicaps transcribed from the US NES Golf
 * instruction booklet. Geometry/terrain maps are a separate Phase 2 task.
 */
export const COURSE_HOLES: readonly HoleDefinition[] = [
  { number: 1, nine: 'out', yards: 390, par: 4, handicap: 16 },
  { number: 2, nine: 'out', yards: 395, par: 4, handicap: 11 },
  { number: 3, nine: 'out', yards: 215, par: 3, handicap: 17 },
  { number: 4, nine: 'out', yards: 388, par: 4, handicap: 13 },
  { number: 5, nine: 'out', yards: 491, par: 5, handicap: 2 },
  { number: 6, nine: 'out', yards: 398, par: 4, handicap: 8 },
  { number: 7, nine: 'out', yards: 408, par: 4, handicap: 7 },
  { number: 8, nine: 'out', yards: 494, par: 5, handicap: 9 },
  { number: 9, nine: 'out', yards: 247, par: 3, handicap: 10 },
  { number: 10, nine: 'in', yards: 395, par: 4, handicap: 12 },
  { number: 11, nine: 'in', yards: 220, par: 3, handicap: 18 },
  { number: 12, nine: 'in', yards: 410, par: 4, handicap: 4 },
  { number: 13, nine: 'in', yards: 542, par: 5, handicap: 3 },
  { number: 14, nine: 'in', yards: 174, par: 3, handicap: 14 },
  { number: 15, nine: 'in', yards: 343, par: 4, handicap: 5 },
  { number: 16, nine: 'in', yards: 400, par: 4, handicap: 6 },
  { number: 17, nine: 'in', yards: 466, par: 4, handicap: 15 },
  { number: 18, nine: 'in', yards: 513, par: 5, handicap: 1 },
] as const;

export const COURSE_TOTALS = {
  outYards: 3426,
  inYards: 3463,
  totalYards: 6889,
  outPar: 36,
  inPar: 36,
  totalPar: 72,
} as const;

export function getHole(number: number): HoleDefinition {
  const hole = COURSE_HOLES[number - 1];
  if (!hole || hole.number !== number) throw new RangeError(`Invalid hole number: ${number}`);
  return hole;
}

export function validateCourseData(): void {
  if (COURSE_HOLES.length !== 18) throw new Error('The course must contain exactly 18 holes.');
  const numbers = COURSE_HOLES.map((hole) => hole.number);
  if (new Set(numbers).size !== 18 || numbers.some((number, index) => number !== index + 1)) {
    throw new Error('Hole numbers must be unique and run from 1 through 18.');
  }
  const out = COURSE_HOLES.filter((hole) => hole.nine === 'out');
  const inside = COURSE_HOLES.filter((hole) => hole.nine === 'in');
  const sum = (holes: readonly HoleDefinition[], key: 'yards' | 'par') =>
    holes.reduce((total, hole) => total + hole[key], 0);
  if (sum(out, 'yards') !== COURSE_TOTALS.outYards || sum(inside, 'yards') !== COURSE_TOTALS.inYards) {
    throw new Error('Course yardage does not match the official scorecard totals.');
  }
  if (sum(COURSE_HOLES, 'yards') !== COURSE_TOTALS.totalYards || sum(COURSE_HOLES, 'par') !== COURSE_TOTALS.totalPar) {
    throw new Error('Course total does not match the official scorecard totals.');
  }
}
