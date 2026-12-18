import {
  CUP_RADIUS_UNITS,
  DIFFICULTY_PRESETS,
  UNITS_PER_YARD,
  YARDS_PER_UNIT,
  type BallState,
  type ClubSpec,
  type DifficultyLevel,
  type HoleDefinition,
  type Particle,
  type TerrainType,
  type WindState,
} from "./nes-golf-types";
import {
  findCollidingTree,
  sampleGreenSlopeAt,
  sampleTerrainAt,
} from "./nes-golf-courses";

export type PhysicsEvent =
  | "bounce"
  | "bunker"
  | "water"
  | "tree"
  | "pinHit"
  | "ob"
  | "cup"
  | "lipOut"
  | "stopped";

export type ShotLaunchResult = {
  quality: "NICE SHOT!" | "HOOK" | "SLICE" | "DUFF!";
  effectivePower: number;
};

const GRAVITY_YARDS_S2 = 24.5;
const TREE_CANOPY_HEIGHT_YARDS = 22.0;
const FLAGSTICK_HEIGHT_YARDS = 3.8;
const FLAGSTICK_HIT_RADIUS_UNITS = 0.72;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function generateHoleWind(
  holeNumber: number,
  difficulty: DifficultyLevel = "medium",
): WindState {
  const diff = DIFFICULTY_PRESETS[difficulty];
  const baseMax = holeNumber === 1 ? 5 : holeNumber === 14 ? 12 : 14;
  const maxSpeed = Math.min(16, Math.max(2, Math.round(baseMax * diff.windScale)));
  const speed = Math.floor(Math.random() * (maxSpeed + 1));
  const dirRad = Math.random() * Math.PI * 2;
  return { speed, dirRad };
}

export function createInitialBall(hole: HoleDefinition): BallState {
  return {
    x: hole.tee.x,
    y: hole.tee.y,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    spinAccelX: 0,
    spinAccelY: 0,
    lastSafeX: hole.tee.x,
    lastSafeY: hole.tee.y,
    lie: "tee",
    bounces: 0,
    pinClanked: false,
    trail: [],
    sideLaunchTimer: 0,
    sideLaunchVx: 0,
    sideLaunchVy: 0,
  };
}

export function estimateLandingPoint(
  ballX: number,
  ballY: number,
  aimRad: number,
  club: ClubSpec,
  lie: TerrainType,
  powerFrac = 1.0,
): { x: number; y: number; yards: number } {
  const lieMult =
    lie === "bunker"
      ? club.sandPenalty
      : lie === "rough"
        ? club.roughPenalty
        : 1.0;
  const yards = club.carryYards * lieMult * clamp(powerFrac, 0.1, 1.0);
  const distUnits = yards * UNITS_PER_YARD;
  return {
    x: ballX + Math.sin(aimRad) * distUnits,
    y: ballY - Math.cos(aimRad) * distUnits,
    yards,
  };
}

/**
 * Returns the ideal power fraction [0.12..1.0] needed for `club` to reach `distYards`
 * (before wind & green slope) for the swing-bar pin-distance marker, or null if out of reach.
 */
export function computeIdealPinPower(
  distYards: number,
  club: ClubSpec,
  lie: TerrainType,
): number | null {
  const lieMult =
    lie === "bunker"
      ? club.sandPenalty
      : lie === "rough"
        ? club.roughPenalty
        : 1.0;
  const effectiveFullYards =
    club.category === "putter"
      ? club.carryYards * lieMult
      : club.carryYards * lieMult * (1 + club.rollFactor * 0.45);
  if (effectiveFullYards <= 1) return null;
  const frac = distYards / effectiveFullYards;
  if (frac < 0.08 || frac > 1.0) return null;
  return clamp(frac, 0.12, 1.0);
}

export function launchBallShot(
  ball: BallState,
  aimRad: number,
  club: ClubSpec,
  power: number,
  accuracy: number,
  difficulty: DifficultyLevel = "medium",
): ShotLaunchResult {
  const diff = DIFFICULTY_PRESETS[difficulty];

  ball.lastSafeX = ball.x;
  ball.lastSafeY = ball.y;
  ball.bounces = 0;
  ball.pinClanked = false;
  ball.trail = [{ x: ball.x, y: ball.y, z: 0 }];

  const clampedPower = clamp(power, 0.12, 1.0);
  const absAcc = Math.abs(accuracy);
  const effectiveSweetSpot = club.sweetSpot * diff.sweetSpotScale;

  const lieMult =
    ball.lie === "bunker"
      ? club.sandPenalty
      : ball.lie === "rough"
        ? club.roughPenalty
        : 1.0;

  let quality: ShotLaunchResult["quality"] = "NICE SHOT!";
  let accPowerScale = 1.0;
  let initialAngleOffsetRad = 0;
  let curveFactor = 0;

  if (absAcc <= effectiveSweetSpot) {
    quality = "NICE SHOT!";
    accPowerScale = absAcc <= effectiveSweetSpot * 0.45 ? 1.03 : 1.0;
  } else if (absAcc >= diff.duffThreshold && club.category !== "putter") {
    quality = "DUFF!";
    accPowerScale = 0.56;
    initialAngleOffsetRad = (accuracy > 0 ? -1 : 1) * 0.22;
    curveFactor = (accuracy > 0 ? -1 : 1) * 0.7 * diff.curveScale;
  } else {
    const excess =
      (absAcc - effectiveSweetSpot) /
      Math.max(0.05, 0.2 - effectiveSweetSpot);
    const dir = accuracy > 0 ? -1 : 1;
    quality = accuracy > 0 ? "HOOK" : "SLICE";
    accPowerScale = 1.0 - excess * 0.14;
    initialAngleOffsetRad =
      dir * excess * (club.category === "putter" ? 0.13 : 0.085) * diff.curveScale;
    curveFactor = dir * excess * club.curveScale * diff.curveScale;
  }

  const launchAngle = aimRad + initialAngleOffsetRad;
  const dirX = Math.sin(launchAngle);
  const dirY = -Math.cos(launchAngle);
  const perpX = Math.cos(launchAngle);
  const perpY = Math.sin(launchAngle);

  if (club.category === "putter") {
    const targetYards = club.carryYards * clampedPower * lieMult * accPowerScale;
    const targetUnits = targetYards * UNITS_PER_YARD;
    const greenDecel = 11.5;
    const speed = Math.sqrt(Math.max(1.2, 2 * greenDecel * targetUnits));
    ball.z = 0;
    ball.vx = dirX * speed;
    ball.vy = dirY * speed;
    ball.vz = 0;
    ball.spinAccelX = 0;
    ball.spinAccelY = 0;
    ball.sideLaunchTimer = 0.35;
    ball.sideLaunchVx = 95 * clampedPower;
    ball.sideLaunchVy = 0;
    return { quality, effectivePower: clampedPower * accPowerScale };
  }

  const carryYards = club.carryYards * clampedPower * lieMult * accPowerScale;
  const powerLoftCurve = 0.14 + 0.86 * Math.pow(clampedPower, 1.35);
  const apexYards = Math.max(
    2.4,
    club.apexYards * powerLoftCurve * (quality === "DUFF!" ? 0.45 : 1.0),
  );

  const vz = Math.sqrt(2 * GRAVITY_YARDS_S2 * apexYards);
  const hangTime = (2 * vz) / GRAVITY_YARDS_S2;
  const horizSpeedUnits = (carryYards * UNITS_PER_YARD) / Math.max(0.45, hangTime);

  ball.z = 0.05;
  ball.vx = dirX * horizSpeedUnits;
  ball.vy = dirY * horizSpeedUnits;
  ball.vz = vz;

  const curveAccelUnits = curveFactor * (10.5 * clampedPower);
  ball.spinAccelX = perpX * curveAccelUnits;
  ball.spinAccelY = perpY * curveAccelUnits;

  ball.sideLaunchTimer = 0.65;
  ball.sideLaunchVx = 165 * (0.55 + 0.45 * clampedPower);
  ball.sideLaunchVy = -(105 + apexYards * 2.5) * (0.62 + 0.38 * clampedPower);

  return { quality, effectivePower: clampedPower * accPowerScale };
}

export function stepBallPhysics(
  ball: BallState,
  hole: HoleDefinition,
  wind: WindState,
  club: ClubSpec,
  dt: number,
  particles: Particle[],
  difficulty: DifficultyLevel = "medium",
): PhysicsEvent[] {
  const events: PhysicsEvent[] = [];
  const diff = DIFFICULTY_PRESETS[difficulty];
  const cupRadius = CUP_RADIUS_UNITS * diff.cupRadiusScale;

  if (ball.sideLaunchTimer > 0) {
    ball.sideLaunchTimer = Math.max(0, ball.sideLaunchTimer - dt);
  }

  const isAirborne = ball.z > 0.001 || ball.vz > 0.01;

  if (isAirborne) {
    const prevX = ball.x;
    const prevY = ball.y;

    const windFactor = 0.13 * (0.35 + clamp(ball.z / 24, 0, 1.15));
    const windAx = Math.sin(wind.dirRad) * wind.speed * windFactor;
    const windAy = -Math.cos(wind.dirRad) * wind.speed * windFactor;

    ball.vx += (ball.spinAccelX + windAx) * dt;
    ball.vy += (ball.spinAccelY + windAy) * dt;
    ball.vz -= GRAVITY_YARDS_S2 * dt;

    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    ball.z += ball.vz * dt;

    const lastT = ball.trail[ball.trail.length - 1];
    if (!lastT || Math.hypot(ball.x - lastT.x, ball.y - lastT.y) >= 3.0) {
      ball.trail.push({ x: ball.x, y: ball.y, z: Math.max(0, ball.z) });
      if (ball.trail.length > 48) ball.trail.shift();
    }

    // Metallic flagstick clank on direct approach/chip strike
    if (
      !ball.pinClanked &&
      ball.z > 0.25 &&
      ball.z <= FLAGSTICK_HEIGHT_YARDS
    ) {
      const stickDist = distPointToSeg(
        hole.pin.x,
        hole.pin.y,
        prevX,
        prevY,
        ball.x,
        ball.y,
      );
      if (stickDist <= FLAGSTICK_HIT_RADIUS_UNITS) {
        ball.pinClanked = true;
        events.push("pinHit");
        spawnBurst(particles, hole.pin.x, hole.pin.y, "#FCFCFC", "#F8D830", 10);

        if (ball.z < 1.85 && Math.random() < 0.25) {
          ball.x = hole.pin.x;
          ball.y = hole.pin.y;
          ball.z = 0;
          ball.vx = 0;
          ball.vy = 0;
          ball.vz = 0;
          events.push("cup");
          return events;
        }

        const deflect = (Math.random() < 0.5 ? -1 : 1) * (0.45 + Math.random() * 0.55);
        const c = Math.cos(deflect);
        const s = Math.sin(deflect);
        const nvx = (ball.vx * c - ball.vy * s) * 0.26;
        const nvy = (ball.vx * s + ball.vy * c) * 0.26;
        ball.vx = nvx;
        ball.vy = nvy;
        ball.vz = Math.min(ball.vz * 0.25, 1.5);
        ball.spinAccelX = 0;
        ball.spinAccelY = 0;
      }
    }

    if (ball.z < TREE_CANOPY_HEIGHT_YARDS) {
      const hitTree = findCollidingTree(hole, ball.x, ball.y);
      if (hitTree) {
        events.push("tree");
        const nx = ball.x - hitTree.x;
        const ny = ball.y - hitTree.y;
        const nLen = Math.max(0.01, Math.hypot(nx, ny));
        ball.x = hitTree.x + (nx / nLen) * (hitTree.r + 0.6);
        ball.y = hitTree.y + (ny / nLen) * (hitTree.r + 0.6);
        ball.vx = ball.vx * -0.22 + (nx / nLen) * 4.5;
        ball.vy = ball.vy * -0.22 + (ny / nLen) * 4.5;
        ball.vz = Math.min(ball.vz * 0.25, 2.0);
        ball.spinAccelX = 0;
        ball.spinAccelY = 0;
        spawnBurst(particles, ball.x, ball.y, "#28A018", "#005800", 8);
      }
    }

    if (ball.z <= 0) {
      ball.z = 0;
      const terrain = sampleTerrainAt(hole, ball.x, ball.y);
      ball.lie = terrain;

      if (terrain === "water") {
        ball.vx = 0;
        ball.vy = 0;
        ball.vz = 0;
        spawnBurst(particles, ball.x, ball.y, "#FCFCFC", "#68D0FC", 14);
        events.push("water");
        return events;
      }

      if (terrain === "ob") {
        ball.vx = 0;
        ball.vy = 0;
        ball.vz = 0;
        events.push("ob");
        return events;
      }

      if (terrain === "bunker") {
        ball.vx *= 0.14;
        ball.vy *= 0.14;
        ball.vz = 0;
        ball.spinAccelX = 0;
        ball.spinAccelY = 0;
        spawnBurst(particles, ball.x, ball.y, "#F8D8B0", "#D8A878", 10);
        events.push("bunker");
        return events;
      }

      const pinDist = Math.hypot(ball.x - hole.pin.x, ball.y - hole.pin.y);
      if (pinDist <= cupRadius * 0.95 && ball.bounces === 0) {
        ball.x = hole.pin.x;
        ball.y = hole.pin.y;
        ball.vx = 0;
        ball.vy = 0;
        ball.vz = 0;
        events.push("cup");
        return events;
      }

      ball.bounces += 1;
      const bounceRestitution =
        terrain === "green"
          ? 0.26
          : terrain === "rough"
            ? 0.2
            : 0.34;
      const horizKeep =
        terrain === "rough"
          ? 0.38
          : terrain === "green"
            ? 0.42 + club.rollFactor * 0.65
            : 0.52 + club.rollFactor * 0.85;

      ball.vx *= clamp(horizKeep, 0.25, 0.78);
      ball.vy *= clamp(horizKeep, 0.25, 0.78);
      ball.spinAccelX *= 0.2;
      ball.spinAccelY *= 0.2;

      const impactVz = Math.abs(ball.vz);
      if (impactVz * bounceRestitution > 2.6 && ball.bounces <= 2) {
        ball.vz = impactVz * bounceRestitution;
        events.push("bounce");
      } else {
        ball.vz = 0;
        events.push("bounce");
      }
    }

    return events;
  }

  const terrain = sampleTerrainAt(hole, ball.x, ball.y);
  ball.lie = terrain;

  if (terrain === "water") {
    ball.vx = 0;
    ball.vy = 0;
    spawnBurst(particles, ball.x, ball.y, "#FCFCFC", "#68D0FC", 12);
    events.push("water");
    return events;
  }

  if (terrain === "ob") {
    ball.vx = 0;
    ball.vy = 0;
    events.push("ob");
    return events;
  }

  if (terrain === "green") {
    const slope = sampleGreenSlopeAt(hole, ball.x, ball.y);
    ball.vx += slope.gx * 2.6 * dt;
    ball.vy += slope.gy * 2.6 * dt;
  }

  const friction =
    terrain === "green"
      ? 11.5
      : terrain === "fairway" || terrain === "tee"
        ? 22.0
        : terrain === "bunker"
          ? 56.0
          : 38.0;

  const speed = Math.hypot(ball.vx, ball.vy);
  const newSpeed = Math.max(0, speed - friction * dt);
  if (speed > 0.001) {
    const scale = newSpeed / speed;
    ball.vx *= scale;
    ball.vy *= scale;
  }

  const prevX = ball.x;
  const prevY = ball.y;
  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;

  const hitTree = findCollidingTree(hole, ball.x, ball.y);
  if (hitTree) {
    const nx = ball.x - hitTree.x;
    const ny = ball.y - hitTree.y;
    const nLen = Math.max(0.01, Math.hypot(nx, ny));
    ball.x = hitTree.x + (nx / nLen) * (hitTree.r + 0.5);
    ball.y = hitTree.y + (ny / nLen) * (hitTree.r + 0.5);
    ball.vx = (nx / nLen) * newSpeed * 0.35;
    ball.vy = (ny / nLen) * newSpeed * 0.35;
    events.push("tree");
  }

  const pinDist = distPointToSeg(hole.pin.x, hole.pin.y, prevX, prevY, ball.x, ball.y);
  if (pinDist <= cupRadius) {
    if (newSpeed <= 21.5) {
      ball.x = hole.pin.x;
      ball.y = hole.pin.y;
      ball.vx = 0;
      ball.vy = 0;
      events.push("cup");
      return events;
    } else if (newSpeed <= 30.0) {
      const deflect = (Math.random() < 0.5 ? -1 : 1) * 0.55;
      const c = Math.cos(deflect);
      const s = Math.sin(deflect);
      const nvx = (ball.vx * c - ball.vy * s) * 0.52;
      const nvy = (ball.vx * s + ball.vy * c) * 0.52;
      ball.vx = nvx;
      ball.vy = nvy;
      events.push("lipOut");
    }
  }

  const lastT = ball.trail[ball.trail.length - 1];
  if (!lastT || Math.hypot(ball.x - lastT.x, ball.y - lastT.y) >= 2.2) {
    ball.trail.push({ x: ball.x, y: ball.y, z: 0 });
    if (ball.trail.length > 56) ball.trail.shift();
  }

  if (newSpeed <= 0.42) {
    ball.vx = 0;
    ball.vy = 0;
    ball.lie = sampleTerrainAt(hole, ball.x, ball.y);
    events.push("stopped");
  }

  return events;
}

export function stepParticles(particles: Particle[], dt: number): void {
  for (let i = particles.length - 1; i >= 0; i -= 1) {
    const pt = particles[i];
    pt.age += dt;
    if (pt.age >= pt.maxAge) {
      particles.splice(i, 1);
      continue;
    }
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    pt.vy += 28 * dt;
  }
}

function spawnBurst(
  particles: Particle[],
  x: number,
  y: number,
  c1: string,
  c2: string,
  count: number,
): void {
  for (let i = 0; i < count; i += 1) {
    const a = (i / count) * Math.PI * 2 + Math.random() * 0.4;
    const spd = 8 + Math.random() * 18;
    particles.push({
      x,
      y,
      vx: Math.cos(a) * spd,
      vy: Math.sin(a) * spd - 10,
      age: 0,
      maxAge: 0.35 + Math.random() * 0.25,
      size: 1.6 + Math.random() * 1.4,
      color: i % 2 === 0 ? c1 : c2,
    });
  }
}

function distPointToSeg(
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  const vx = x1 - x0;
  const vy = y1 - y0;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 0.0001) return Math.hypot(px - x0, py - y0);
  const t = clamp(((px - x0) * vx + (py - y0) * vy) / lenSq, 0, 1);
  return Math.hypot(px - (x0 + vx * t), py - (y0 + vy * t));
}

export function formatScoreName(
  strokes: number,
  par: number,
): { title: string; color: string; jingle: "birdie" | "par" | "bogey" } {
  if (strokes === 1) {
    return { title: "HOLE IN ONE!", color: "#F8D830", jingle: "birdie" };
  }
  const diff = strokes - par;
  if (diff <= -3) {
    return { title: "ALBATROSS!", color: "#F8D830", jingle: "birdie" };
  }
  if (diff === -2) {
    return { title: "EAGLE!", color: "#F8D830", jingle: "birdie" };
  }
  if (diff === -1) {
    return { title: "BIRDIE!", color: "#58F898", jingle: "birdie" };
  }
  if (diff === 0) {
    return { title: "PAR", color: "#3CBCFC", jingle: "par" };
  }
  if (diff === 1) {
    return { title: "BOGEY", color: "#FC9838", jingle: "bogey" };
  }
  if (diff === 2) {
    return { title: "DOUBLE BOGEY", color: "#F83800", jingle: "bogey" };
  }
  return { title: `+${diff} OVER`, color: "#F83800", jingle: "bogey" };
}

export function formatDistanceLabel(yards: number, lie: TerrainType): string {
  if (lie === "green" || yards < 16) {
    const feet = Math.max(1, Math.round(yards * 3));
    return `${feet}FT`;
  }
  return `${Math.round(yards)}YD`;
}

export function formatRelativeScore(diff: number): string {
  if (diff === 0) return "E";
  return diff > 0 ? `+${diff}` : `${diff}`;
}

export function aimAngleToTarget(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
): number {
  return Math.atan2(toX - fromX, fromY - toY);
}

export { YARDS_PER_UNIT };
