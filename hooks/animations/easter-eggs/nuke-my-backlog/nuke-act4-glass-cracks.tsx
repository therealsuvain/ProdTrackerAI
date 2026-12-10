import React, { useEffect, useMemo } from "react";
import { StyleSheet } from "react-native";
import {
  Canvas,
  Group,
  Picture,
  PaintStyle,
  Skia,
  StrokeCap,
  StrokeJoin,
  type SkPicture,
} from "@shopify/react-native-skia";
import Reanimated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";

/**
 * Breaking Point optical appearance constants applied to Nuke My Backlog Act 4's
 * static rocket-impact glass shatter.
 */
const GLASS_APPEARANCE = {
  strokeScale: 0.86,
  minStrokeWidth: 0.125,

  primaryWidth: 1.05,
  secondaryWidth: 0.72,
  chordWidth: 0.6,
  hairlineWidth: 0.35,
  microWidth: 0.4,

  lightDirX: -0.42,
  lightDirY: -0.907,

  occlusionOffset: 0.55,
  cleavageOffset: -0.32,
  echoOffset: 1.08,
  glintOffset: -0.16,

  occlusionColor: "#04070B",
  occlusionOpacity: 0.8,
  cleavageColor: "#C8DCF2",
  cleavageOpacity: 0.24,
  echoColor: "#D8EAFC",
  echoOpacity: 0.3,
  specularColor: "#F2F8FF",
  specularMinOpacity: 0.24,
  specularMaxOpacity: 0.92,
  hotGlintColor: "#FFFFFF",
  hotGlintThreshold: 0.56,
  hotGlintOpacity: 0.88,

  shardSheenColor: "#E4F1FF",
  shardSheenMin: 0.02,
  shardSheenMax: 0.058,

  pitShadowColor: "#05080D",
  pitShadowOpacity: 0.58,
  pitFrostColor: "#DCEAF8",
  pitFrostOpacity: 0.24,
  pitChipFillColor: "#EEF6FF",
  pitChipRimColor: "#FFFFFF",
} as const;

type Point = { x: number; y: number };
type StrokeKind = "primary" | "secondary" | "chord" | "hairline" | "micro";

type StaticCrackStroke = {
  kind: StrokeKind;
  points: Point[];
  intensity: number;
  tiltBias: number;
};

type StaticShardFacet = {
  points: Point[];
  sheen: number;
};

type StaticPitChip = {
  points: Point[];
  opacity: number;
};

type StaticFractureNetwork = {
  centre: Point;
  pitRadius: number;
  strokes: StaticCrackStroke[];
  shards: StaticShardFacet[];
  pitChips: StaticPitChip[];
};

const BASE_WIDTH_BY_KIND: Record<StrokeKind, number> = {
  primary: GLASS_APPEARANCE.primaryWidth,
  secondary: GLASS_APPEARANCE.secondaryWidth,
  chord: GLASS_APPEARANCE.chordWidth,
  hairline: GLASS_APPEARANCE.hairlineWidth,
  micro: GLASS_APPEARANCE.microWidth,
};

function createSeededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v));
}

function distToBounds(
  origin: Point,
  dx: number,
  dy: number,
  width: number,
  height: number,
) {
  const tx =
    dx > 1e-5
      ? (width - origin.x) / dx
      : dx < -1e-5
        ? -origin.x / dx
        : Infinity;
  const ty =
    dy > 1e-5
      ? (height - origin.y) / dy
      : dy < -1e-5
        ? -origin.y / dy
        : Infinity;
  return Math.max(1, Math.min(tx, ty));
}

function intersectSegments(
  a1: Point,
  a2: Point,
  b1: Point,
  b2: Point,
): { point: Point; t: number } | null {
  const rX = a2.x - a1.x;
  const rY = a2.y - a1.y;
  const sX = b2.x - b1.x;
  const sY = b2.y - b1.y;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-6) return null;

  const qpx = b1.x - a1.x;
  const qpy = b1.y - a1.y;
  const t = (qpx * sY - qpy * sX) / denom;
  const u = (qpx * rY - qpy * rX) / denom;
  if (t > 0.02 && t <= 1.0 && u >= 0.0 && u <= 1.0) {
    return {
      point: { x: a1.x + rX * t, y: a1.y + rY * t },
      t,
    };
  }
  return null;
}

/**
 * Builds a static, deterministic, asymmetric glass-shatter network centered on
 * the rocket impact point:
 * - 13 unevenly spaced primary rays (tight double-clusters + quiet wide glass panels)
 * - Natural multi-kink irregular bends along every crack
 * - T-junction secondary forks that arrest cleanly against neighboring fractures
 * - True point-to-point tangential chord bridges between adjacent primary rays
 * - Pulverized frosted impact crater with micro-chips & subtle inner shard sheen
 */
function buildStaticAct4FractureNetwork(
  width: number,
  height: number,
): StaticFractureNetwork {
  const rand = createSeededRandom(0x4e554b45); // deterministic "NUKE" seed
  const centre: Point = { x: width * 0.5, y: height * 0.49 };
  const minDim = Math.min(width, height);
  const pitRadius = clamp(minDim * 0.029, 9.5, 13.5);

  // Hand-sculpted asymmetric ray bearings (degrees): breaks up the artificial
  // uniform starburst look while keeping CRITICAL ERROR legible and shattering all 4 edges.
  const primaryAnglesDeg = [
    -171, // left-slightly-up
    -146, // upper-left cluster A
    -133, // upper-left cluster B (tight pair)
    -98,  // steep top-left
    -67,  // top-right main
    -42,  // upper-right diagonal
    -16,  // right-slightly-up
    9,    // right-slightly-down
    38,   // lower-right diagonal
    66,   // steep bottom-right
    108,  // bottom-left main
    139,  // lower-left diagonal
    162,  // lower-left cluster pair
  ];

  const strokes: StaticCrackStroke[] = [];
  const primaryRays: Point[][] = [];
  const allObstacleSegments: Array<[Point, Point, number]> = [];

  // 1. Primary radial cracks with organic cumulative heading drift + micro-kinks
  primaryAnglesDeg.forEach((deg, rayIdx) => {
    const baseAngle = (deg * Math.PI) / 180;
    const estMaxDist = distToBounds(
      centre,
      Math.cos(baseAngle),
      Math.sin(baseAngle),
      width,
      height,
    );

    const startR = pitRadius * (0.45 + rand() * 0.35);
    const pts: Point[] = [
      {
        x: centre.x + Math.cos(baseAngle) * startR,
        y: centre.y + Math.sin(baseAngle) * startR,
      },
    ];

    let curAngle = baseAngle;
    let drift = (rand() - 0.5) * 0.055;
    let travelled = startR;
    const segCount = 11 + (rayIdx % 4);
    const baseStep = (estMaxDist * 1.08) / segCount;

    for (let step = 0; step < segCount + 4; step += 1) {
      const prev = pts[pts.length - 1];
      const stepLen = baseStep * (0.72 + rand() * 0.56);
      // Organic glass cleavage: subtle directional persistence + occasional sharp kink
      const kink =
        step > 1 && rand() < 0.28
          ? (rand() - 0.5) * 0.26
          : (rand() - 0.5) * 0.095;
      curAngle += drift + kink;
      // Gently steer back toward the macro bearing so rays don't spiral
      curAngle = curAngle * 0.86 + baseAngle * 0.14;
      drift *= 0.88;

      const next: Point = {
        x: prev.x + Math.cos(curAngle) * stepLen,
        y: prev.y + Math.sin(curAngle) * stepLen,
      };
      travelled += stepLen;

      const outX = next.x < -6 || next.x > width + 6;
      const outY = next.y < -6 || next.y > height + 6;
      pts.push({
        x: clamp(next.x, -4, width + 4),
        y: clamp(next.y, -4, height + 4),
      });
      allObstacleSegments.push([prev, pts[pts.length - 1], rayIdx]);
      if (outX || outY || travelled > estMaxDist * 1.15) break;
    }

    primaryRays.push(pts);
    strokes.push({
      kind: "primary",
      points: pts,
      intensity: 0.78 + rand() * 0.22,
      tiltBias: (rand() - 0.5) * 0.25,
    });
  });

  // Helper to sample a point along a polyline by normalized fraction 0..1
  const samplePolyline = (pts: Point[], frac: number): { p: Point; angle: number } => {
    if (pts.length < 2) return { p: pts[0] ?? centre, angle: 0 };
    const idxFloat = clamp(frac, 0.02, 0.96) * (pts.length - 1);
    const i = Math.min(pts.length - 2, Math.floor(idxFloat));
    const t = idxFloat - i;
    const a = pts[i];
    const b = pts[i + 1];
    return {
      p: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t },
      angle: Math.atan2(b.y - a.y, b.x - a.x),
    };
  };

  // Helper to grow a crack with natural bends that arrests cleanly on T-junction hits
  const growArrestingCrack = (
    origin: Point,
    initialAngle: number,
    maxLength: number,
    steps: number,
    ownerRayIdx: number,
    kind: StrokeKind,
    intensity: number,
  ) => {
    const pts: Point[] = [origin];
    let cur = origin;
    let angle = initialAngle;
    const stepLen = maxLength / Math.max(2, steps);

    for (let s = 0; s < steps; s += 1) {
      angle += (rand() - 0.5) * 0.22;
      const candidate: Point = {
        x: cur.x + Math.cos(angle) * stepLen,
        y: cur.y + Math.sin(angle) * stepLen,
      };

      // Check for T-junction arrest against existing rays
      let nearestHit: { point: Point; t: number } | null = null;
      for (let oi = 0; oi < allObstacleSegments.length; oi += 1) {
        const [b1, b2, segOwner] = allObstacleSegments[oi];
        if (s === 0 && segOwner === ownerRayIdx) continue;
        const hit = intersectSegments(cur, candidate, b1, b2);
        if (hit && (!nearestHit || hit.t < nearestHit.t)) {
          nearestHit = hit;
        }
      }

      if (nearestHit) {
        pts.push(nearestHit.point);
        allObstacleSegments.push([cur, nearestHit.point, -1]);
        break;
      }

      const clamped: Point = {
        x: clamp(candidate.x, -4, width + 4),
        y: clamp(candidate.y, -4, height + 4),
      };
      pts.push(clamped);
      allObstacleSegments.push([cur, clamped, -1]);
      cur = clamped;
      if (
        candidate.x < -4 ||
        candidate.x > width + 4 ||
        candidate.y < -4 ||
        candidate.y > height + 4
      ) {
        break;
      }
    }

    if (pts.length >= 2) {
      strokes.push({
        kind,
        points: pts,
        intensity,
        tiltBias: (rand() - 0.5) * 0.28,
      });
    }
  };

  // 2. Point-to-point tangential chord bridges between adjacent primary rays
  //    (replaces floating detached concentric arcs with real spiderweb glass chords)
  const chordRingRadii = [0.068, 0.145, 0.255, 0.41];
  const shards: StaticShardFacet[] = [];

  chordRingRadii.forEach((ringFrac, ringIdx) => {
    const targetR = minDim * ringFrac;
    const skipRate = [0.18, 0.34, 0.52, 0.72][ringIdx] ?? 0.65;

    for (let i = 0; i < primaryRays.length; i += 1) {
      if (rand() < skipRate) continue;
      const rayA = primaryRays[i];
      const rayB = primaryRays[(i + 1) % primaryRays.length];

      // Find the point on each ray closest to targetR (slightly staggered per side)
      const findPointAtRadius = (pts: Point[], r: number): Point | null => {
        for (let k = 1; k < pts.length; k += 1) {
          const d0 = Math.hypot(pts[k - 1].x - centre.x, pts[k - 1].y - centre.y);
          const d1 = Math.hypot(pts[k].x - centre.x, pts[k].y - centre.y);
          if (d1 >= r && d1 > d0 + 1e-4) {
            const t = clamp((r - d0) / (d1 - d0), 0, 1);
            return {
              x: pts[k - 1].x + (pts[k].x - pts[k - 1].x) * t,
              y: pts[k - 1].y + (pts[k].y - pts[k - 1].y) * t,
            };
          }
        }
        return null;
      };

      const pA = findPointAtRadius(rayA, targetR * (0.9 + rand() * 0.22));
      const pB = findPointAtRadius(rayB, targetR * (0.9 + rand() * 0.22));
      if (!pA || !pB) continue;

      const chordLen = Math.hypot(pB.x - pA.x, pB.y - pA.y);
      if (chordLen < 6 || chordLen > minDim * 0.48) continue;

      // Subtle inward/outward glass bow with 1-2 interior micro-kinks
      const midX = (pA.x + pB.x) * 0.5;
      const midY = (pA.y + pB.y) * 0.5;
      const perpX = -(pB.y - pA.y) / chordLen;
      const perpY = (pB.x - pA.x) / chordLen;
      const bow = (rand() - 0.45) * chordLen * 0.14;
      const mid: Point = { x: midX + perpX * bow, y: midY + perpY * bow };

      const chordPts = [pA, mid, pB];
      strokes.push({
        kind: ringIdx === 0 ? "micro" : "chord",
        points: chordPts,
        intensity: (ringIdx < 2 ? 0.72 : 0.56) + rand() * 0.22,
        tiltBias: (rand() - 0.5) * 0.3,
      });
      allObstacleSegments.push([pA, mid, -1], [mid, pB, -1]);

      // Add subtle ambient glass sheen to select inner closed triangular shards
      if (ringIdx === 0 && rand() < 0.65) {
        shards.push({
          points: [centre, pA, mid, pB],
          sheen:
            GLASS_APPEARANCE.shardSheenMin +
            rand() * (GLASS_APPEARANCE.shardSheenMax - GLASS_APPEARANCE.shardSheenMin),
        });
      }
    }
  });

  // 3. Asymmetric secondary T-junction forks + outer hairline splinters
  primaryRays.forEach((rayPts, rayIdx) => {
    // Inner-mid strong secondary branch
    const branch1 = samplePolyline(rayPts, 0.24 + rand() * 0.22);
    const sign1 = rayIdx % 2 === 0 ? 1 : -1;
    growArrestingCrack(
      branch1.p,
      branch1.angle + sign1 * (0.44 + rand() * 0.34),
      minDim * (0.2 + rand() * 0.16),
      5,
      rayIdx,
      "secondary",
      0.7 + rand() * 0.24,
    );

    // Outer secondary fork on ~70% of rays (opposite side)
    if (rand() < 0.72) {
      const branch2 = samplePolyline(rayPts, 0.54 + rand() * 0.22);
      growArrestingCrack(
        branch2.p,
        branch2.angle - sign1 * (0.4 + rand() * 0.38),
        minDim * (0.14 + rand() * 0.14),
        4,
        rayIdx,
        "secondary",
        0.58 + rand() * 0.24,
      );
    }

    // Fine hairline splinter near mid/outer fracture
    if (rand() < 0.65) {
      const hair = samplePolyline(rayPts, 0.36 + rand() * 0.4);
      growArrestingCrack(
        hair.p,
        hair.angle + (rand() < 0.5 ? 1 : -1) * (0.32 + rand() * 0.55),
        minDim * (0.075 + rand() * 0.085),
        3,
        rayIdx,
        "hairline",
        0.48 + rand() * 0.28,
      );
    }
  });

  // 4. Short micro-splinters radiating tightly from the pulverized impact crater
  for (let m = 0; m < 10; m += 1) {
    const a = (m / 10) * Math.PI * 2 + (rand() - 0.5) * 0.42;
    const r0 = pitRadius * (0.5 + rand() * 0.35);
    const r1 = pitRadius * (1.8 + rand() * 2.1);
    const midR = (r0 + r1) * 0.52;
    const midA = a + (rand() - 0.5) * 0.22;
    strokes.push({
      kind: "micro",
      points: [
        { x: centre.x + Math.cos(a) * r0, y: centre.y + Math.sin(a) * r0 },
        { x: centre.x + Math.cos(midA) * midR, y: centre.y + Math.sin(midA) * midR },
        { x: centre.x + Math.cos(a + (rand() - 0.5) * 0.15) * r1, y: centre.y + Math.sin(a + (rand() - 0.5) * 0.15) * r1 },
      ],
      intensity: 0.62 + rand() * 0.32,
      tiltBias: (rand() - 0.5) * 0.3,
    });
  }

  // 5. Pulverized glass micro-chips clustered inside the impact pit
  const pitChips: StaticPitChip[] = [];
  for (let c = 0; c < 9; c += 1) {
    const baseA = (c / 9) * Math.PI * 2 + (rand() - 0.5) * 0.45;
    const dist = pitRadius * (0.15 + rand() * 0.62);
    const cx = centre.x + Math.cos(baseA) * dist;
    const cy = centre.y + Math.sin(baseA) * dist;
    const chipSize = 1.6 + rand() * 2.8;
    const verts = 3 + (c % 2);
    const chipPts: Point[] = [];
    for (let v = 0; v < verts; v += 1) {
      const va = baseA + (v / verts) * Math.PI * 2 + (rand() - 0.5) * 0.55;
      const vr = chipSize * (0.65 + rand() * 0.6);
      chipPts.push({ x: cx + Math.cos(va) * vr, y: cy + Math.sin(va) * vr });
    }
    pitChips.push({ points: chipPts, opacity: 0.48 + rand() * 0.42 });
  }

  return { centre, pitRadius, strokes, shards, pitChips };
}

/**
 * Records the complete static fracture network once into an immutable SkPicture
 * using Breaking Point's exact 5-pass optical glass rendering pipeline.
 */
function createStaticAct4CrackPicture(width: number, height: number): SkPicture {
  const network = buildStaticAct4FractureNetwork(width, height);
  const A = GLASS_APPEARANCE;
  const s = A.strokeScale;
  const minW = A.minStrokeWidth;

  const recorder = Skia.PictureRecorder();
  const canvas = recorder.beginRecording(Skia.XYWHRect(0, 0, width, height));
  {
    const fillPaint = Skia.Paint();
    fillPaint.setAntiAlias(true);
    fillPaint.setStyle(PaintStyle.Fill);

    const strokePaint = Skia.Paint();
    strokePaint.setAntiAlias(true);
    strokePaint.setStyle(PaintStyle.Stroke);
    strokePaint.setStrokeCap(StrokeCap.Round);
    strokePaint.setStrokeJoin(StrokeJoin.Miter);

    // 0. Whisper-subtle tilted-glass ambient sheen on inner closed shards
    fillPaint.setColor(Skia.Color(A.shardSheenColor));
    for (const shard of network.shards) {
      if (shard.points.length < 3) continue;
      const path = Skia.Path.Make();
      path.moveTo(shard.points[0].x, shard.points[0].y);
      for (let i = 1; i < shard.points.length; i += 1) {
        path.lineTo(shard.points[i].x, shard.points[i].y);
      }
      path.close();
      fillPaint.setAlphaf(shard.sheen);
      canvas.drawPath(path, fillPaint);
    }

    // Helper to build an offset SkPath shifted along a stroke's average normal
    const drawOffsetSegmentPass = (
      a: Point,
      b: Point,
      nx: number,
      ny: number,
      offset: number,
      strokeWidth: number,
      colorHex: string,
      alpha: number,
    ) => {
      if (alpha <= 0.01) return;
      strokePaint.setStrokeWidth(Math.max(minW, strokeWidth));
      strokePaint.setColor(Skia.Color(colorHex));
      strokePaint.setAlphaf(clamp(alpha, 0, 1));
      canvas.drawLine(
        a.x + nx * offset,
        a.y + ny * offset,
        b.x + nx * offset,
        b.y + ny * offset,
        strokePaint,
      );
    };

    // 5-pass laminated glass optical pipeline (occlusion -> echo -> cleavage -> specular -> hot glint)
    for (const stroke of network.strokes) {
      const pts = stroke.points;
      if (pts.length < 2) continue;

      const baseW = BASE_WIDTH_BY_KIND[stroke.kind] * s;
      const isMajor = stroke.kind === "primary" || stroke.kind === "secondary";

      for (let i = 0; i < pts.length - 1; i += 1) {
        const a = pts[i];
        const b = pts[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy);
        if (len < 0.5) continue;

        const nx = -dy / len;
        const ny = dx / len;

        // Taper outer segments delicately toward the screen edges
        const progressAlong = i / Math.max(1, pts.length - 1);
        const taper =
          stroke.kind === "primary"
            ? 1 - progressAlong * 0.34
            : 1 - progressAlong * 0.25;
        const w = Math.max(minW, baseW * taper);

        // Directional specular response against overhead-left light vector
        const rawDot = Math.abs(nx * A.lightDirX + ny * A.lightDirY);
        const lightFactor = clamp(rawDot + stroke.tiltBias, 0, 1);

        // Pass 1 — Dark refractive occlusion edge
        drawOffsetSegmentPass(
          a,
          b,
          nx,
          ny,
          A.occlusionOffset * s,
          w * 1.18,
          A.occlusionColor,
          A.occlusionOpacity * stroke.intensity * (isMajor ? 1 : 0.72),
        );

        // Pass 2 — Subtle internal glass-thickness echo on primary/secondary/chord cracks
        if (stroke.kind !== "hairline") {
          drawOffsetSegmentPass(
            a,
            b,
            nx,
            ny,
            A.echoOffset * s,
            w * 0.52,
            A.echoColor,
            A.echoOpacity * stroke.intensity * (0.4 + 0.6 * lightFactor),
          );
        }

        // Pass 3 — Cool blue-ice cleavage face
        drawOffsetSegmentPass(
          a,
          b,
          nx,
          ny,
          A.cleavageOffset * s,
          w * 0.92,
          A.cleavageColor,
          A.cleavageOpacity * stroke.intensity,
        );

        // Pass 4 — Directional specular highlight
        const specAlpha =
          (A.specularMinOpacity +
            (A.specularMaxOpacity - A.specularMinOpacity) * lightFactor) *
          stroke.intensity;
        drawOffsetSegmentPass(
          a,
          b,
          nx,
          ny,
          0,
          w * 0.62,
          A.specularColor,
          specAlpha,
        );

        // Pass 5 — Razor-sharp hot glint on facets catching overhead-left light
        if (lightFactor >= A.hotGlintThreshold) {
          const glintStrength =
            (lightFactor - A.hotGlintThreshold) / (1 - A.hotGlintThreshold);
          drawOffsetSegmentPass(
            a,
            b,
            nx,
            ny,
            A.glintOffset * s,
            Math.max(minW, w * 0.3),
            A.hotGlintColor,
            A.hotGlintOpacity * stroke.intensity * (0.45 + 0.55 * glintStrength),
          );
        }
      }
    }

    // 6. Pulverized frosted-glass impact crater at the rocket impact centre
    const { centre, pitRadius, pitChips } = network;

    // Dark recessed pit shadow
    fillPaint.setColor(Skia.Color(A.pitShadowColor));
    fillPaint.setAlphaf(A.pitShadowOpacity);
    canvas.drawCircle(centre.x + 1.2, centre.y + 1.4, pitRadius * 0.92, fillPaint);

    // Outer frosted pulverized halo
    fillPaint.setColor(Skia.Color(A.pitFrostColor));
    fillPaint.setAlphaf(A.pitFrostOpacity);
    canvas.drawCircle(centre.x, centre.y, pitRadius * 1.18, fillPaint);
    fillPaint.setAlphaf(A.pitFrostOpacity * 1.35);
    canvas.drawCircle(centre.x, centre.y, pitRadius * 0.64, fillPaint);

    // Bright crushed-glass micro-chips & crisp white rims
    strokePaint.setColor(Skia.Color(A.pitChipRimColor));
    strokePaint.setStrokeWidth(Math.max(minW, 0.45 * s));
    fillPaint.setColor(Skia.Color(A.pitChipFillColor));

    for (const chip of pitChips) {
      if (chip.points.length < 3) continue;
      const path = Skia.Path.Make();
      path.moveTo(chip.points[0].x, chip.points[0].y);
      for (let i = 1; i < chip.points.length; i += 1) {
        path.lineTo(chip.points[i].x, chip.points[i].y);
      }
      path.close();
      fillPaint.setAlphaf(chip.opacity * 0.72);
      canvas.drawPath(path, fillPaint);
      strokePaint.setAlphaf(chip.opacity * 0.92);
      canvas.drawPath(path, strokePaint);
    }

    // Tiny specular core pinpoint
    fillPaint.setColor(Skia.Color(A.hotGlintColor));
    fillPaint.setAlphaf(0.88);
    canvas.drawCircle(centre.x - 0.6, centre.y - 0.6, pitRadius * 0.22, fillPaint);
  }
  return recorder.finishRecordingAsPicture();
}

type Props = {
  width: number;
  height: number;
  startDelayMs: number;
  revealDurationMs: number;
};

/**
 * Single-surface Skia static glass fracture overlay for Nuke My Backlog Act 4.
 * Pre-records the entire 5-pass optical crack network once into an SkPicture,
 * then reveals it radially outward on the UI thread via a zero-allocation SkRRect clip.
 */
export default function NukeAct4GlassCracks({
  width,
  height,
  startDelayMs,
  revealDurationMs,
}: Props) {
  const revealProgress = useSharedValue(0);

  const picture = useMemo(() => {
    if (width <= 0 || height <= 0) return null;
    return createStaticAct4CrackPicture(width, height);
  }, [width, height]);

  const centreX = width * 0.5;
  const centreY = height * 0.49;
  const maxRadius = Math.hypot(width, height) * 0.78;

  useEffect(() => {
    cancelAnimation(revealProgress);
    revealProgress.value = 0;

    if (width <= 0 || height <= 0) return;

    revealProgress.value = withDelay(
      Math.max(0, startDelayMs),
      withTiming(1, {
        duration: Math.max(1, revealDurationMs),
        easing: Easing.out(Easing.cubic),
      }),
    );

    return () => {
      cancelAnimation(revealProgress);
    };
  }, [width, height, startDelayMs, revealDurationMs, revealProgress]);

  const revealClip = useDerivedValue(() => {
    const r = Math.max(0.5, revealProgress.value * maxRadius);
    return {
      rect: {
        x: centreX - r,
        y: centreY - r,
        width: r * 2,
        height: r * 2,
      },
      rx: r,
      ry: r,
    };
  }, [centreX, centreY, maxRadius]);

  const containerStyle = useAnimatedStyle(() => ({
    opacity: revealProgress.value > 0.001 ? 1 : 0,
  }));

  if (!picture || width <= 0 || height <= 0) return null;

  return (
    <Reanimated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFillObject, containerStyle]}
    >
      <Canvas pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Group clip={revealClip}>
          <Picture picture={picture} />
        </Group>
      </Canvas>
    </Reanimated.View>
  );
}
