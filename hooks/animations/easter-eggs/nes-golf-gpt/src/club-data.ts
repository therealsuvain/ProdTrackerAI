import type { ClubDefinition, ClubId } from './golf-types';

/** Club carry figures (yards) from the original instruction booklet. */
export const CLUBS: readonly ClubDefinition[] = [
  { id: '1W', label: '1 WOOD', type: 'wood', fairwayYards: 262, bunkerYards: 131 },
  { id: '3W', label: '3 WOOD', type: 'wood', fairwayYards: 240, bunkerYards: 120 },
  { id: '4W', label: '4 WOOD', type: 'wood', fairwayYards: 230, bunkerYards: 115 },
  { id: '1I', label: '1 IRON', type: 'iron', fairwayYards: 213, bunkerYards: 106.5 },
  { id: '3I', label: '3 IRON', type: 'iron', fairwayYards: 191, bunkerYards: 95.5 },
  { id: '4I', label: '4 IRON', type: 'iron', fairwayYards: 180, bunkerYards: 90 },
  { id: '5I', label: '5 IRON', type: 'iron', fairwayYards: 170, bunkerYards: 85 },
  { id: '6I', label: '6 IRON', type: 'iron', fairwayYards: 159, bunkerYards: 79.5 },
  { id: '7I', label: '7 IRON', type: 'iron', fairwayYards: 142, bunkerYards: 71 },
  { id: '8I', label: '8 IRON', type: 'iron', fairwayYards: 126, bunkerYards: 63 },
  { id: '9I', label: '9 IRON', type: 'iron', fairwayYards: 109, bunkerYards: 54.5 },
  { id: 'PW', label: 'PITCHING WEDGE', type: 'wedge', fairwayYards: 87, bunkerYards: 43.5 },
  { id: 'SW', label: 'SAND WEDGE', type: 'wedge', fairwayYards: 66, bunkerYards: 33 },
  { id: 'PT', label: 'PUTTER', type: 'putter', fairwayYards: 33, bunkerYards: 16.5 },
] as const;

const CLUB_MAP = new Map<ClubId, ClubDefinition>(CLUBS.map((club) => [club.id, club]));

export function getClub(id: ClubId): ClubDefinition {
  const club = CLUB_MAP.get(id);
  if (!club) throw new RangeError(`Unknown club: ${id}`);
  return club;
}

export function getNextClub(current: ClubId, direction: -1 | 1): ClubId {
  const currentIndex = CLUBS.findIndex((club) => club.id === current);
  const nextIndex = (currentIndex + direction + CLUBS.length) % CLUBS.length;
  return CLUBS[nextIndex].id;
}
