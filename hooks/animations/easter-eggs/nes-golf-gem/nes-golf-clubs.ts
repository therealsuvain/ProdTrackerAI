import type { ClubId, ClubSpec, TerrainType } from "./nes-golf-types";

/**
 * Full authentic 14-club NES Golf bag (1W, 3W, 4W, 1I-9I, PW, SW, PT).
 * Distances & lofts are tuned so 18-hole strategy mirrors the 1984 original:
 *   - Woods & long irons cover distance but roll more and struggle in sand/rough.
 *   - Mid/short irons loft high enough to clear pine trees (canopy ~22 yd).
 *   - SW blasts reliably out of bunkers; PT unlocks precision putting on greens.
 */
export const CLUBS: readonly ClubSpec[] = [
  {
    id: "1W",
    label: "1W",
    category: "wood",
    carryYards: 245,
    apexYards: 28,//25,
    rollFactor: 0.17,
    roughPenalty: 0.62,
    sandPenalty: 0.35,
    sweetSpot: 0.048,
    curveScale: 1.25,
  },
  {
    id: "3W",
    label: "3W",
    category: "wood",
    carryYards: 220,
    apexYards: 26,
    rollFactor: 0.15,
    roughPenalty: 0.72,
    sandPenalty: 0.42,
    sweetSpot: 0.052,
    curveScale: 1.12,
  },
  {
    id: "4W",
    label: "4W",
    category: "wood",
    carryYards: 202,
    apexYards: 27,
    rollFactor: 0.14,
    roughPenalty: 0.78,
    sandPenalty: 0.48,
    sweetSpot: 0.056,
    curveScale: 1.02,
  },
  {
    id: "1I",
    label: "1I",
    category: "iron",
    carryYards: 192,
    apexYards: 23,
    rollFactor: 0.15,
    roughPenalty: 0.72,
    sandPenalty: 0.45,
    sweetSpot: 0.052,
    curveScale: 1.05,
  },
  {
    id: "2I",
    label: "2I",
    category: "iron",
    carryYards: 182,
    apexYards: 25,
    rollFactor: 0.14,
    roughPenalty: 0.76,
    sandPenalty: 0.48,
    sweetSpot: 0.055,
    curveScale: 0.98,
  },
  {
    id: "3I",
    label: "3I",
    category: "iron",
    carryYards: 172,
    apexYards: 27,
    rollFactor: 0.13,
    roughPenalty: 0.8,
    sandPenalty: 0.52,
    sweetSpot: 0.058,
    curveScale: 0.92,
  },
  {
    id: "4I",
    label: "4I",
    category: "iron",
    carryYards: 160,
    apexYards: 29,
    rollFactor: 0.12,
    roughPenalty: 0.84,
    sandPenalty: 0.56,
    sweetSpot: 0.06,
    curveScale: 0.86,
  },
  {
    id: "5I",
    label: "5I",
    category: "iron",
    carryYards: 148,
    apexYards: 31,
    rollFactor: 0.11,
    roughPenalty: 0.87,
    sandPenalty: 0.62,
    sweetSpot: 0.064,
    curveScale: 0.8,
  },
  {
    id: "6I",
    label: "6I",
    category: "iron",
    carryYards: 136,
    apexYards: 33,
    rollFactor: 0.1,
    roughPenalty: 0.9,
    sandPenalty: 0.68,
    sweetSpot: 0.066,
    curveScale: 0.74,
  },
  {
    id: "7I",
    label: "7I",
    category: "iron",
    carryYards: 124,
    apexYards: 35,
    rollFactor: 0.09,
    roughPenalty: 0.92,
    sandPenalty: 0.74,
    sweetSpot: 0.07,
    curveScale: 0.68,
  },
  {
    id: "8I",
    label: "8I",
    category: "iron",
    carryYards: 112,
    apexYards: 37,
    rollFactor: 0.075,
    roughPenalty: 0.94,
    sandPenalty: 0.8,
    sweetSpot: 0.074,
    curveScale: 0.62,
  },
  {
    id: "9I",
    label: "9I",
    category: "iron",
    carryYards: 98,
    apexYards: 28,//39,
    rollFactor: 0.06,
    roughPenalty: 0.96,
    sandPenalty: 0.86,
    sweetSpot: 0.078,
    curveScale: 0.55,
  },
  {
    id: "PW",
    label: "PW",
    category: "wedge",
    carryYards: 82,
    apexYards: 29,//40,
    rollFactor: 0.045,
    roughPenalty: 0.98,
    sandPenalty: 0.92,
    sweetSpot: 0.084,
    curveScale: 0.45,
  },
  {
    id: "SW",
    label: "SW",
    category: "wedge",
    carryYards: 62,
    apexYards: 30,//42,
    rollFactor: 0.03,
    roughPenalty: 1.0,
    sandPenalty: 1.0,
    sweetSpot: 0.09,
    curveScale: 0.35,
  },
  {
    id: "PT",
    label: "PT",
    category: "putter",
    carryYards: 36,
    apexYards: 0,
    rollFactor: 1.0,
    roughPenalty: 0.5,
    sandPenalty: 0.25,
    sweetSpot: 0.11,
    curveScale: 0.12,
  },
];

export const CLUB_INDEX_BY_ID: Record<ClubId, number> = CLUBS.reduce(
  (acc, club, idx) => {
    acc[club.id] = idx;
    return acc;
  },
  {} as Record<ClubId, number>,
);

export const PUTTER_INDEX = CLUB_INDEX_BY_ID.PT;

export function getClubByIndex(idx: number): ClubSpec {
  const safe = Math.max(0, Math.min(CLUBS.length - 1, idx));
  return CLUBS[safe];
}

/**
 * Smart NES-style caddie: picks the best club for the current distance & lie.
 */
export function recommendClubIndex(
  distYards: number,
  lie: TerrainType,
  isTeeShot: boolean,
): number {
  if (lie === "green") return PUTTER_INDEX;
  if (lie === "bunker") {
    if (distYards <= 64) return CLUB_INDEX_BY_ID.SW;
    if (distYards <= 90) return CLUB_INDEX_BY_ID.PW;
    return CLUB_INDEX_BY_ID["8I"];
  }
  if (isTeeShot && distYards >= 235) return CLUB_INDEX_BY_ID["1W"];

  // Account for rough power penalty when selecting an iron/wood.
  const lieScale = lie === "rough" ? 0.88 : 1.0;

  // Pick the shortest club whose total reach (carry + modest roll) covers distYards.
  for (let i = CLUBS.length - 2; i >= 0; i -= 1) {
    const c = CLUBS[i];
    // Never recommend driver off the deck in rough/fairway.
    if (!isTeeShot && c.id === "1W") continue;
    const effective = c.carryYards * lieScale * (1 + c.rollFactor * 0.65);
    if (effective >= distYards * 0.96) {
      return i;
    }
  }
  return isTeeShot ? CLUB_INDEX_BY_ID["1W"] : CLUB_INDEX_BY_ID["3W"];
}
