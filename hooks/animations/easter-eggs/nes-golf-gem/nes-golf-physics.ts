import {
  CUP_RADIUS_UNITS,
  UNITS_PER_YARD,
  YARDS_PER_UNIT,
  type BallState,
  type ClubSpec,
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

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function generateHoleWind(holeNumber: number): WindState {
  // Authentic NES Golf wind: gentle on Hole 1, livelier on coastal/island holes.
  const maxSpeed = holeNumber === 1 ? 5 : holeNumber === 14 ? 12 : 14;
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
    trail: [],
    sideLaunchTimer: 0,
    sideLaunchVx: 0,
    sideLaunchVy: 0,
  };
}

/**
 * Estimates where a clean, straight full-power shot with `club` will carry to
 * (used to draw the aiming crosshair on the overhead map).
 */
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
 * Launches the ball from 3-click swing inputs:
 *   - power: [0.12..1.0] locked on Click 2
 *   - accuracy: [-0.18..0.35] locked on Click 3 (0 = dead center sweet spot;
 *               positive = stopped early -> HOOK left; negative = late -> SLICE right)
 */
export function launchBallShot(
  ball: BallState,
  aimRad: number,
  club: ClubSpec,
  power: number,
  accuracy: number,
): ShotLaunchResult {
  ball.lastSafeX = ball.x;
  ball.lastSafeY = ball.y;
  ball.bounces = 0;
  ball.trail = [{ x: ball.x, y: ball.y, z: 0 }];

  const clampedPower = clamp(power, 0.12, 1.0);
  const absAcc = Math.abs(accuracy);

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

  if (absAcc <= club.sweetSpot) {
    quality = "NICE SHOT!";
    // Dead-center perfect snap rewards +3% clean crisp strike.
    accPowerScale = absAcc <= club.sweetSpot * 0.45 ? 1.03 : 1.0;
  } else if (absAcc >= 0.155 && club.category !== "putter") {
    quality = "DUFF!";
    accPowerScale = 0.56;
    initialAngleOffsetRad = (accuracy > 0 ? -1 : 1) * 0.22;
    curveFactor = (accuracy > 0 ? -1 : 1) * 0.7;
  } else {
    const excess = (absAcc - club.sweetSpot) / Math.max(0.05, 0.18 - club.sweetSpot);
    const dir = accuracy > 0 ? -1 : 1; // positive accuracy (early/left) = hook left (-angle)
    quality = accuracy > 0 ? "HOOK" : "SLICE";
    accPowerScale = 1.0 - excess * 0.14;
    initialAngleOffsetRad = dir * excess * (club.category === "putter" ? 0.14 : 0.09);
    curveFactor = dir * excess * club.curveScale;
  }

  const launchAngle = aimRad + initialAngleOffsetRad;
  const dirX = Math.sin(launchAngle);
  const dirY = -Math.cos(launchAngle);

  // Perpendicular right-hand vector for hook (-1) / slice (+1) curve.
  const perpX = Math.cos(launchAngle);
  const perpY = Math.sin(launchAngle);

  // PUTTER: pure ground roll tuned for responsive, readable green play.
  if (club.category === "putter") {
    const targetYards = club.carryYards * clampedPower * lieMult * accPowerScale;
    const targetUnits = targetYards * UNITS_PER_YARD;
    // With green friction decel ~ 11.5 units/s^2, v0 = sqrt(2 * a * d).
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

  // FULL SWING (Wood / Iron / Wedge): 3D parabolic flight.
  const carryYards = club.carryYards * clampedPower * lieMult * accPowerScale;
  const apexYards = Math.max(
    4.0,
    /* club.apexYards * (0.45 + 0.55 * clampedPower) */
    club.apexYards * (0.14 + 0.86 * Math.pow(clampedPower, 1.35)) * (quality === "DUFF!" ? 0.45 : 1.0),
  );

  // Solve vz and total hangtime from apex height: apex = vz^2 / (2g) -> vz = sqrt(2g * apex)
  const vz = Math.sqrt(2 * GRAVITY_YARDS_S2 * apexYards);
  const hangTime = (2 * vz) / GRAVITY_YARDS_S2;
  const horizSpeedUnits = (carryYards * UNITS_PER_YARD) / Math.max(0.45, hangTime);

  ball.z = 0.05;
  ball.vx = dirX * horizSpeedUnits;
  ball.vy = dirY * horizSpeedUnits;
  ball.vz = vz;

  // Lateral curve acceleration during air flight.
  const curveAccelUnits = curveFactor * (10.5 * clampedPower);
  ball.spinAccelX = perpX * curveAccelUnits;
  ball.spinAccelY = perpY * curveAccelUnits;

  // Side-view golfer window launch visual.
  ball.sideLaunchTimer = 0.65;
  ball.sideLaunchVx = 165 * (0.55 + 0.45 * clampedPower);
  ball.sideLaunchVy = -(110 + club.apexYards * 2.2) * (0.6 + 0.4 * clampedPower);

  return { quality, effectivePower: clampedPower * accPowerScale };
}

/**
 * Advances ball physics by `dt` seconds. Returns a list of discrete audio/gameplay
 * events that occurred during this tick and spawns visual particles directly into `particles`.
 */
export function stepBallPhysics(
  ball: BallState,
  hole: HoleDefinition,
  wind: WindState,
  club: ClubSpec,
  dt: number,
  particles: Particle[],
): PhysicsEvent[] {
  const events: PhysicsEvent[] = [];

  if (ball.sideLaunchTimer > 0) {
    ball.sideLaunchTimer = Math.max(0, ball.sideLaunchTimer - dt);
  }

  const isAirborne = ball.z > 0.001 || ball.vz > 0.01;

  if (isAirborne) {
    // Wind push scales with wind speed and altitude (higher shots catch more wind).
    const windFactor = 0.36 * (0.35 + clamp(ball.z / 24, 0, 1.15));
    const windAx = Math.sin(wind.dirRad) * wind.speed * windFactor;
    const windAy = -Math.cos(wind.dirRad) * wind.speed * windFactor;

    ball.vx += (ball.spinAccelX + windAx) * dt;
    ball.vy += (ball.spinAccelY + windAy) * dt;
    ball.vz -= GRAVITY_YARDS_S2 * dt;

    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    ball.z += ball.vz * dt;

    // Sample trail periodically for crisp dotted NES flight path.
    const lastT = ball.trail[ball.trail.length - 1];
    if (!lastT || Math.hypot(ball.x - lastT.x, ball.y - lastT.y) >= 3.0) {
      ball.trail.push({ x: ball.x, y: ball.y, z: Math.max(0, ball.z) });
      if (ball.trail.length > 48) ball.trail.shift();
    }

    // Pine tree collision check if flying under tree canopy height.
    if (ball.z < TREE_CANOPY_HEIGHT_YARDS) {
      const hitTree = findCollidingTree(hole, ball.x, ball.y);
      if (hitTree) {
        events.push("tree");
        // Push out slightly & knock down momentum like NES Golf pine hits.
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

    // Ground contact!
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
        // Sand plugs the ball abruptly with a tan sand puff!
        ball.vx *= 0.14;
        ball.vy *= 0.14;
        ball.vz = 0;
        ball.spinAccelX = 0;
        ball.spinAccelY = 0;
        spawnBurst(particles, ball.x, ball.y, "#F8D8B0", "#D8A878", 10);
        events.push("bunker");
        return events;
      }

      // Check direct slam-dunk hole-in-one / holing out from the air!
      const pinDist = Math.hypot(ball.x - hole.pin.x, ball.y - hole.pin.y);
      if (pinDist <= CUP_RADIUS_UNITS * 0.95 && ball.bounces === 0) {
        ball.x = hole.pin.x;
        ball.y = hole.pin.y;
        ball.vx = 0;
        ball.vy = 0;
        ball.vz = 0;
        events.push("cup");
        return events;
      }

      // Bounce elasticity & horizontal damping based on surface + club roll.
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

  // GROUND ROLLING PHASE (Fairway, Rough, Green, Bunker trickle)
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

  // Apply green break slope while rolling on the putting green.
  if (terrain === "green") {
    const slope = sampleGreenSlopeAt(hole, ball.x, ball.y);
    ball.vx += slope.gx * 2.6 * dt;
    ball.vy += slope.gy * 2.6 * dt;
  }

  // Surface rolling friction deceleration (world units / s^2).
  const friction =
    terrain === "green"
      ? 11.5
      : terrain === "fairway" || terrain === "tee"
        ? 22.0
        : terrain === "bunker"
          ? 56.0
          : 38.0; // rough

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

  // Low-rolling tree trunk collision.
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

  // Check cup capture along the rolling segment (prev -> curr) so fast putts never tunnel.
  const pinDist = distPointToSeg(hole.pin.x, hole.pin.y, prevX, prevY, ball.x, ball.y);
  if (pinDist <= CUP_RADIUS_UNITS) {
    if (newSpeed <= 21.5) {
      // Clean drop into the cup!
      ball.x = hole.pin.x;
      ball.y = hole.pin.y;
      ball.vx = 0;
      ball.vy = 0;
      events.push("cup");
      return events;
    } else if (newSpeed <= 30.0) {
      // Dramatic lip-out deflection!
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

  // Keep subtle roll trail on short shots/putts.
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
