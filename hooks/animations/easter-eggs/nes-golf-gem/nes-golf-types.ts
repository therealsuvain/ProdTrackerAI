export type GolferStyle = "classic" | "lady";

export type GameMode = "full18" | "front9" | "back9" | "practice";

export type TerrainType =
  | "ob"
  | "rough"
  | "fairway"
  | "bunker"
  | "water"
  | "green"
  | "tee";

export type ClubId =
  | "1W"
  | "3W"
  | "4W"
  | "1I"
  | "2I"
  | "3I"
  | "4I"
  | "5I"
  | "6I"
  | "7I"
  | "8I"
  | "9I"
  | "PW"
  | "SW"
  | "PT";

export type ClubSpec = {
  id: ClubId;
  label: string;
  category: "wood" | "iron" | "wedge" | "putter";
  /** Full-power carry distance in yards on fairway with no wind. */
  carryYards: number;
  /** Peak apex height in yards (controls tree clearance & wind drift). */
  apexYards: number;
  /** Rollout factor after landing on fairway. */
  rollFactor: number;
  /** Power retained when hitting out of rough (0-1). */
  roughPenalty: number;
  /** Power retained when hitting out of sand bunker (0-1). */
  sandPenalty: number;
  /** Half-width of the straight sweet spot on the 3-click meter. */
  sweetSpot: number;
  /** Maximum lateral curve intensity (yards per unit accuracy miss). */
  curveScale: number;
};

export type ShapeBlob =
  | {
      kind: "ellipse";
      x: number;
      y: number;
      rx: number;
      ry: number;
      rotDeg?: number;
    }
  | {
      kind: "capsule";
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      r: number;
    };

export type TreeCluster = {
  x: number;
  y: number;
  r: number;
};

export type GreenSlopeZone = {
  /** Break vector in yards/sec^2 applied to rolling balls on the green. */
  gx: number;
  gy: number;
  /** Subtle secondary ripple for organic green contour. */
  rippleX: number;
  rippleY: number;
};

export type HoleDefinition = {
  number: number; // 1..18
  name: string;
  par: 3 | 4 | 5;
  yards: number;
  tee: { x: number; y: number };
  pin: { x: number; y: number };
  /** Outer playable clearing (rough); outside this is black OB. */
  rough: readonly ShapeBlob[];
  /** Vivid lime fairway shapes. */
  fairway: readonly ShapeBlob[];
  /** Sparkling blue water hazards. */
  water: readonly ShapeBlob[];
  /** Raised fairway islands/peninsulas rendered above water. */
  islands?: readonly ShapeBlob[];
  /** Tan sand traps. */
  bunkers: readonly ShapeBlob[];
  /** Dark emerald putting green shape(s). */
  green: readonly ShapeBlob[];
  /** Dense pixel pine trees along rough & doglegs. */
  trees: readonly TreeCluster[];
  /** Putting green slope parameters. */
  greenSlope: GreenSlopeZone;
  /** Default tee aim target (if omitted, aims toward pin). */
  initialAimTarget?: { x: number; y: number };
};

export type SwingPhase =
  | "aiming"
  | "charging"
  | "snapping"
  | "swinging"
  | "ballFlight"
  | "ballRolling"
  | "hazardPause"
  | "holedOut";

export type ShotBanner = {
  title: string;
  subtitle?: string;
  color: string;
  timer: number;
  maxTimer: number;
};

export type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  maxAge: number;
  size: number;
  color: string;
};

export type BallState = {
  /** World X in [0..COURSE_W]. */
  x: number;
  /** World Y in [0..COURSE_H]. */
  y: number;
  /** Height above ground in yards. */
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Side-spin curve acceleration (world units / s^2) perpendicular to flight. */
  spinAccelX: number;
  spinAccelY: number;
  /** Position before current shot (for OB / Water penalty drop). */
  lastSafeX: number;
  lastSafeY: number;
  /** Current terrain lie under the ball. */
  lie: TerrainType;
  /** Number of ground bounces during current shot. */
  bounces: number;
  /** Recent trail points in world coords for crisp 8-bit flight trail. */
  trail: { x: number; y: number; z: number }[];
  /** Side-view launch animation progress (0..1 right after impact). */
  sideLaunchTimer: number;
  sideLaunchVx: number;
  sideLaunchVy: number;
};

export type WindState = {
  /** Speed in m/s (0..15, authentic NES Golf display). */
  speed: number;
  /** Direction wind is blowing TOWARD in radians (0 = north/up, PI/2 = east/right). */
  dirRad: number;
};

export type SwingMeterState = {
  /** Cursor position on [-0.18..1.0]. 0 = sweet spot, 1 = max power (left), -0.18 = extreme slice (right). */
  cursor: number;
  /** Direction cursor is currently moving (+1 toward left/1.0, -1 toward right/-0.18). */
  dir: 1 | -1;
  /** Locked power on Click 2 (0..1), null before Click 2. */
  lockedPower: number | null;
  /** Locked accuracy on Click 3 (-0.18..0.32), null before Click 3. */
  lockedAccuracy: number | null;
  /** Quality readout for HUD/banner. */
  lastShotQuality: "NICE SHOT!" | "HOOK" | "SLICE" | "DUFF!" | null;
};

export type HoleScoreEntry = {
  holeNumber: number;
  par: 3 | 4 | 5;
  strokes: number | null;
};

/** Logical world dimensions for every hole map (1:2 vertical portrait aspect). */
export const COURSE_W = 160;
export const COURSE_H = 320;
/** Conversion factor between world coordinates and real golf yards. */
export const YARDS_PER_UNIT = 1.75;
export const UNITS_PER_YARD = 1 / YARDS_PER_UNIT;
/** Physical golf cup radius in world units (~1.45 units = readable & fair on mobile). */
export const CUP_RADIUS_UNITS = 1.45;

/** Authentic 1984 NES Golf color palette. */
export const NES_PALETTE = {
  black: "#000000",
  hudBorder: "#3CBCFC",
  hudText: "#FCFCFC",
  hudAccent: "#F8D878",
  sky: "#3CBCFC",
  skyHorizon: "#68D0FC",
  fairway: "#80D010",
  fairwayStripe: "#74C408",
  rough: "#4C9C00",
  roughDark: "#387C00",
  green: "#008800",
  greenDark: "#006800",
  greenLight: "#18A418",
  tee: "#98E028",
  bunker: "#F8D8B0",
  bunkerShadow: "#D8A878",
  bunkerRim: "#B88454",
  water: "#2098E8",
  waterDeep: "#1478CC",
  waterFoam: "#FCFCFC",
  treeDark: "#004800",
  treeMid: "#007400",
  treeLight: "#28A018",
  treeTrunk: "#5C3408",
  flagRed: "#E82818",
  flagPole: "#FCFCFC",
  cupDark: "#141414",
  ballWhite: "#FCFCFC",
  ballShadow: "rgba(0, 0, 0, 0.42)",
  meterBg: "#000000",
  meterTick: "#3CBCFC",
  meterSweet: "#FCFCFC",
  meterDanger: "#F83800",
  meterPower: "#F8D830",
  skin: "#FCB484",
  skinShade: "#D88454",
  classicShirt: "#FCFCFC",
  classicPants: "#1838D8",
  classicCap: "#FCFCFC",
  classicCapBrim: "#1838D8",
  ladyHair: "#2038EC",
  ladyDress: "#FCFCFC",
  ladyTrim: "#2038EC",
  clubShaft: "#B8B8B8",
  clubHead: "#902010",
} as const;
