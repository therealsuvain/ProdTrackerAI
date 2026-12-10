import {
  PaintStyle,
  Skia,
  StrokeCap,
  StrokeJoin,
  TileMode,
  type SkPaint,
  type SkPath,
  type SkPicture,
} from "@shopify/react-native-skia";

import { BREAKING_POINT_TUNING } from "./breaking-point-config-v2.2";
import type {
  FractureKind,
  FractureModel,
  FracturePoint,
  FractureStroke,
} from "./fracture-engine-v2.2";

type RecordingCanvas = ReturnType<ReturnType<typeof Skia.PictureRecorder>["beginRecording"]>;

const SPECULAR_BUCKETS = 6;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

function makeStrokePaint(
  color: string,
  opacity: number,
  width: number,
  cap: StrokeCap = StrokeCap.Round,
): SkPaint {
  const paint = Skia.Paint();
  paint.setAntiAlias(true);
  paint.setColor(Skia.Color(color));
  paint.setAlphaf(clamp(opacity, 0, 1));
  paint.setStyle(PaintStyle.Stroke);
  paint.setStrokeWidth(Math.max(BREAKING_POINT_TUNING.appearance.minStrokeWidth, width));
  paint.setStrokeCap(cap);
  paint.setStrokeJoin(StrokeJoin.Bevel);
  return paint;
}

function makeFillPaint(color: string, opacity: number): SkPaint {
  const paint = Skia.Paint();
  paint.setAntiAlias(true);
  paint.setColor(Skia.Color(color));
  paint.setAlphaf(clamp(opacity, 0, 1));
  paint.setStyle(PaintStyle.Fill);
  return paint;
}

function scaledWidthForKind(kind: FractureKind): number {
  const app = BREAKING_POINT_TUNING.appearance;
  const s = app.strokeScale;
  switch (kind) {
    case "primary": return app.primaryWidth * s;
    case "secondary": return app.secondaryWidth * s;
    case "chord": return app.chordWidth * s;
    case "hairline": return app.hairlineWidth * s;
    case "micro": return app.microWidth * s;
  }
}

function buildPolygonPath(points: FracturePoint[]): SkPath | null {
  if (points.length < 3) return null;
  const path = Skia.Path.Make();
  path.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) {
    path.lineTo(points[i].x, points[i].y);
  }
  path.close();
  return path;
}

function addOffsetSegment(
  path: SkPath,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  nx: number,
  ny: number,
  offset: number,
) {
  const ox = nx * offset;
  const oy = ny * offset;
  path.moveTo(ax + ox, ay + oy);
  path.lineTo(bx + ox, by + oy);
}

/**
 * Layer 1: Whisper-subtle ambient sheen on closed glass shards near impacts.
 * Simulates fractured panes tilting by a fraction of a degree and catching room light.
 */
function drawShardSheens(canvas: RecordingCanvas, model: FractureModel) {
  for (const shard of model.shards) {
    if (shard.sheen <= 0.001 || shard.points.length < 3) continue;
    const path = buildPolygonPath(shard.points);
    if (!path) continue;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of shard.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }

    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const halfSpan = Math.max(8, Math.hypot(maxX - minX, maxY - minY) * 0.52);
    const dx = Math.cos(shard.lightAngle) * halfSpan;
    const dy = Math.sin(shard.lightAngle) * halfSpan;

    const paint = Skia.Paint();
    paint.setAntiAlias(true);
    paint.setStyle(PaintStyle.Fill);
    paint.setShader(
      Skia.Shader.MakeLinearGradient(
        { x: cx - dx, y: cy - dy },
        { x: cx + dx, y: cy + dy },
        [
          Skia.Color(`rgba(228, 241, 255, ${shard.sheen.toFixed(4)})`),
          Skia.Color(`rgba(228, 241, 255, ${(shard.sheen * 0.18).toFixed(4)})`),
          Skia.Color("rgba(228, 241, 255, 0)"),
        ],
        [0, 0.45, 1],
        TileMode.Clamp,
      ),
    );
    canvas.drawPath(path, paint);
  }
}

interface KindPathSet {
  kind: FractureKind;
  occlusion: SkPath[]; // 3 taper/intensity tiers
  cleavage: SkPath[];  // 3 light tiers
  echo: SkPath;        // bottom-surface refraction echo (primary & strong secondary)
  specular: SkPath[];  // SPECULAR_BUCKETS directional brightness buckets
  hotGlint: SkPath;    // crisp white flash on light-catching segments
}

function createKindPathSet(kind: FractureKind): KindPathSet {
  return {
    kind,
    occlusion: [Skia.Path.Make(), Skia.Path.Make(), Skia.Path.Make()],
    cleavage: [Skia.Path.Make(), Skia.Path.Make(), Skia.Path.Make()],
    echo: Skia.Path.Make(),
    specular: Array.from({ length: SPECULAR_BUCKETS }, () => Skia.Path.Make()),
    hotGlint: Skia.Path.Make(),
  };
}

/**
 * Layer 2: Multi-pass tempered-glass cleavage optics.
 * Tight cleavage offsets scale proportionally with `appearance.strokeScale` so thinner
 * cracks stay crisp and unified instead of splitting into parallel lines.
 */
function drawFractureNetwork(canvas: RecordingCanvas, strokes: FractureStroke[]) {
  const app = BREAKING_POINT_TUNING.appearance;
  const s = app.strokeScale;
  const occBase = app.occlusionOffset * s;
  const cleavBase = app.cleavageOffset * s;
  const glintBase = app.glintOffset * s;
  // Physical glass thickness scales gently (half-weight) to keep 3D double-edge subtle
  const echoBase = app.echoOffset * (0.5 + 0.5 * s);
  const lx = app.lightDirX;
  const ly = app.lightDirY;

  const kinds: FractureKind[] = ["hairline", "micro", "chord", "secondary", "primary"];
  const sets = new Map<FractureKind, KindPathSet>();
  for (const k of kinds) sets.set(k, createKindPathSet(k));

  for (const stroke of strokes) {
    const pts = stroke.points;
    if (pts.length < 2) continue;
    const set = sets.get(stroke.kind);
    if (!set) continue;

    const segCount = pts.length - 1;
    const isMajor = stroke.kind === "primary";
    const isMedium = stroke.kind === "secondary" || stroke.kind === "chord";

    for (let i = 0; i < segCount; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 0.25) continue;

      let nx = -dy / len;
      let ny = dx / len;
      if (nx * lx + ny * ly < 0) {
        nx = -nx;
        ny = -ny;
      }

      let taper = 1;
      if (stroke.taperEnd && segCount >= 2) {
        const fromEnd = segCount - 1 - i;
        if (fromEnd === 0) taper = 0.36;
        else if (fromEnd === 1) taper = 0.68;
      }

      const align = Math.abs(nx * lx + ny * ly);
      const shimmer = 0.78 + 0.22 * Math.sin(i * 1.9 + stroke.id * 2.7);
      const tiltBoost = 0.88 + 0.12 * stroke.tilt;
      const lightCatch = clamp((0.20 + 0.80 * align) * shimmer * tiltBoost * stroke.intensity * taper, 0, 1);

      const depthTier = taper < 0.5 ? 0 : stroke.intensity < 0.68 ? 1 : 2;
      const occOffset = isMajor ? occBase : isMedium ? occBase * 0.72 : occBase * 0.45;
      addOffsetSegment(set.occlusion[depthTier], a.x, a.y, b.x, b.y, nx, ny, occOffset);

      if (isMajor || isMedium) {
        const cleavTier = lightCatch < 0.35 ? 0 : lightCatch < 0.66 ? 1 : 2;
        addOffsetSegment(set.cleavage[cleavTier], a.x, a.y, b.x, b.y, nx, ny, cleavBase);
      }

      if (
        (isMajor && taper > 0.55) ||
        (stroke.kind === "secondary" && stroke.intensity > 0.76 && lightCatch > 0.45 && taper > 0.65)
      ) {
        const echoGap = echoBase * (0.78 + 0.35 * align) * (isMajor ? 1 : 0.75);
        addOffsetSegment(set.echo, a.x, a.y, b.x, b.y, nx, ny, echoGap);
      }

      const specBucket = Math.min(SPECULAR_BUCKETS - 1, Math.floor(lightCatch * SPECULAR_BUCKETS));
      set.specular[specBucket].moveTo(a.x, a.y);
      set.specular[specBucket].lineTo(b.x, b.y);

      if ((isMajor || isMedium) && lightCatch >= app.hotGlintThreshold && taper > 0.5) {
        addOffsetSegment(set.hotGlint, a.x, a.y, b.x, b.y, nx, ny, glintBase);
      }
    }
  }

  // Pass A: Dark internal occlusion cut
  const tierScale = [0.55, 0.82, 1.0] as const;
  for (const kind of kinds) {
    const set = sets.get(kind)!;
    const w = scaledWidthForKind(kind);
    const kindOccAlpha = kind === "primary" ? 1.0 : kind === "secondary" ? 0.82 : kind === "chord" ? 0.76 : 0.55;
    for (let t = 0; t < 3; t++) {
      canvas.drawPath(
        set.occlusion[t],
        makeStrokePaint(app.occlusionColor, app.occlusionOpacity * kindOccAlpha * tierScale[t], w * 1.48 * tierScale[t]),
      );
    }
  }

  // Pass B: Translucent glass-thickness cleavage wall
  const cleavAlpha = [0.42, 0.72, 1.0] as const;
  for (const kind of kinds) {
    if (kind === "hairline" || kind === "micro") continue;
    const set = sets.get(kind)!;
    const w = scaledWidthForKind(kind);
    const mult = kind === "primary" ? 1.0 : 0.72;
    for (let t = 0; t < 3; t++) {
      canvas.drawPath(
        set.cleavage[t],
        makeStrokePaint(app.cleavageColor, app.cleavageOpacity * mult * cleavAlpha[t], w * 1.32),
      );
    }
  }

  // Pass C: Faint parallel bottom-surface refraction echo
  for (const kind of ["secondary", "primary"] as const) {
    const set = sets.get(kind)!;
    const w = scaledWidthForKind(kind);
    canvas.drawPath(
      set.echo,
      makeStrokePaint(
        app.echoColor,
        app.echoOpacity * (kind === "primary" ? 1.0 : 0.65),
        w * 0.42,
      ),
    );
  }

  // Pass D: Directional top-surface specular cleavage highlight
  for (const kind of kinds) {
    const set = sets.get(kind)!;
    const w = scaledWidthForKind(kind);
    const widthMult = kind === "primary" ? 0.64 : kind === "secondary" ? 0.62 : kind === "chord" ? 0.60 : 0.74;
    const kindAlpha = kind === "hairline" ? 0.68 : kind === "micro" ? 0.86 : 1.0;

    for (let b = 0; b < SPECULAR_BUCKETS; b++) {
      const f = (b + 0.5) / SPECULAR_BUCKETS;
      const opacity = (app.specularMinOpacity + (app.specularMaxOpacity - app.specularMinOpacity) * Math.pow(f, 1.15)) * kindAlpha;
      const segWidth = w * widthMult * (0.76 + 0.34 * f);
      canvas.drawPath(
        set.specular[b],
        makeStrokePaint(app.specularColor, opacity, segWidth),
      );
    }
  }

  // Pass E: Razor white specular hot-spots on overhead-light-catching segments
  for (const kind of ["chord", "secondary", "primary"] as const) {
    const set = sets.get(kind)!;
    const w = scaledWidthForKind(kind);
    canvas.drawPath(
      set.hotGlint,
      makeStrokePaint(
        app.hotGlintColor,
        app.hotGlintOpacity * (kind === "primary" ? 1.0 : 0.76),
        w * 0.32,
      ),
    );
  }
}

/**
 * Layer 3: Tiny micro-chip glints where fractures meet at T-junctions, step-overs, & Y-forks.
 */
function drawJunctionGlints(canvas: RecordingCanvas, model: FractureModel) {
  const glintPaint = makeFillPaint("#FFFFFF", 0.78);
  const softPaint = makeFillPaint("#DCEEFF", 0.32);
  const s = BREAKING_POINT_TUNING.appearance.strokeScale;
  for (const g of model.glints) {
    const sz = g.size * (0.5 + 0.5 * s);
    softPaint.setAlphaf(clamp(g.intensity * 0.38, 0, 1));
    canvas.drawCircle(g.x, g.y, sz * 1.55, softPaint);
    glintPaint.setAlphaf(clamp(g.intensity * 0.92, 0, 1));
    canvas.drawCircle(g.x, g.y, sz * 0.62, glintPaint);
  }
}

/**
 * Layer 4: Frosted crushed-glass impact crater.
 */
function drawImpactPits(canvas: RecordingCanvas, model: FractureModel) {
  const app = BREAKING_POINT_TUNING.appearance;
  const chipRimWidth = 0.36 * app.strokeScale;

  for (const impact of model.impacts) {
    const pitPath = buildPolygonPath(impact.centre);
    if (pitPath) {
      canvas.drawPath(pitPath, makeFillPaint(app.pitShadowColor, app.pitShadowOpacity));
    }

    const haloPaint = Skia.Paint();
    haloPaint.setAntiAlias(true);
    haloPaint.setStyle(PaintStyle.Fill);
    haloPaint.setShader(
      Skia.Shader.MakeRadialGradient(
        { x: impact.x, y: impact.y },
        impact.radius * 1.45,
        [
          Skia.Color(`rgba(232, 243, 255, ${(app.pitFrostOpacity * 1.35).toFixed(3)})`),
          Skia.Color(`rgba(210, 228, 248, ${(app.pitFrostOpacity * 0.45).toFixed(3)})`),
          Skia.Color("rgba(210, 228, 248, 0)"),
        ],
        [0, 0.52, 1],
        TileMode.Clamp,
      ),
    );
    canvas.drawCircle(impact.x, impact.y, impact.radius * 1.45, haloPaint);

    for (const chip of impact.chips) {
      const chipPath = buildPolygonPath(chip.points);
      if (!chipPath) continue;

      const fillAlpha = chip.frosted
        ? 0.24 + chip.brightness * 0.42
        : 0.08 + chip.brightness * 0.16;
      canvas.drawPath(chipPath, makeFillPaint(app.pitChipFillColor, fillAlpha));
      canvas.drawPath(
        chipPath,
        makeStrokePaint(app.pitChipRimColor, 0.48 + chip.brightness * 0.44, chipRimWidth),
      );
    }

    canvas.drawCircle(impact.x, impact.y, Math.max(1.0, impact.radius * 0.15), makeFillPaint("#FFFFFF", 0.86));

    const dustPaint = makeFillPaint("#FFFFFF", 0.75);
    for (const d of impact.dust) {
      dustPaint.setAlphaf(clamp(d.alpha, 0, 1));
      canvas.drawCircle(d.x, d.y, d.radius, dustPaint);
    }
  }
}

/**
 * Records the complete cumulative laminated-glass fracture network into one static SkPicture.
 * Invoked only on tap (stage 1 -> 2 -> 3), never per frame.
 */
export function createFracturePicture(model: FractureModel): SkPicture {
  const recorder = Skia.PictureRecorder();
  const canvas = recorder.beginRecording(
    Skia.XYWHRect(0, 0, model.width, model.height),
  );

  drawShardSheens(canvas, model);
  drawFractureNetwork(canvas, model.strokes);
  drawJunctionGlints(canvas, model);
  drawImpactPits(canvas, model);

  return recorder.finishRecordingAsPicture();
}
