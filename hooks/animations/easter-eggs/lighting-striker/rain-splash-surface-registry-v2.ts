import type { RefObject } from "react";
import type { View } from "react-native";

/**
 * A registered native view measured in the shared animation canvas' coordinate
 * space. The node is retained so effects can snapshot the real component.
 */
export type AnimationSurface = {
  id: string;
  node: View;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Optional corner radius (e.g. 999 for pill chips, 14 for cards). */
  borderRadius?: number;
};

export type RainSplashSurface = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  edge: "top" | "bottom";
};

export type AnimationSurfaceRegistrationOptions = {
  /** Edge used by rain only. Generic lightning targeting uses the full rect. */
  edge?: RainSplashSurface["edge"];
  /** Generic visual targets do not become rain targets unless explicitly opted in. */
  rainSplash?: boolean;
  /** Visual corner radius for effects like chain-strike burn masks. */
  borderRadius?: number;
};

type RegisteredSurface = {
  node: View;
  edge: RainSplashSurface["edge"];
  rainSplash: boolean;
  borderRadius?: number;
};

type MeasuredRect = { x: number; y: number; width: number; height: number };

type RegisteredMeasurement = {
  id: string;
  node: View;
  /** Unclipped coordinates, relative to the animation canvas. */
  rawX: number;
  rawY: number;
  rawWidth: number;
  rawHeight: number;
  /** Bounds clipped to the animation canvas. */
  x: number;
  y: number;
  width: number;
  height: number;
  edge: RainSplashSurface["edge"];
  borderRadius: number | undefined;
  canvasWidth: number;
  canvasHeight: number;
};

const registeredSurfaces = new Map<string, RegisteredSurface>();

/** Register/unregister a native view that can receive visual effects. */
export function setAnimationSurface(
  id: string,
  node: View | null,
  options: AnimationSurfaceRegistrationOptions = {},
): void {
  if (!node) {
    registeredSurfaces.delete(id);
    return;
  }
  registeredSurfaces.set(id, {
    node,
    edge: options.edge ?? "top",
    rainSplash: options.rainSplash ?? false,
    borderRadius: options.borderRadius,
  });
}

/**
 * Backwards-compatible rain registration API. Existing search-screen callers
 * keep their current behavior without any component changes.
 */
export function setRainSplashSurface(
  id: string,
  node: View | null,
  edge: RainSplashSurface["edge"] = "top",
  borderRadius?: number,
): void {
  setAnimationSurface(id, node, { edge, rainSplash: true, borderRadius });
}

function measureInWindow(node: View): Promise<MeasuredRect | null> {
  return new Promise((resolve) => {
    node.measureInWindow((x, y, width, height) => {
      if (width <= 0 || height <= 0) {
        resolve(null);
        return;
      }
      resolve({ x, y, width, height });
    });
  });
}

/**
 * Measure all currently mounted registrations once, in animation-canvas
 * coordinates. Both generic effects and rain splashes derive their geometry
 * from this common measurement pass.
 */
async function measureRegisteredSurfaces(
  canvasRef: RefObject<View | null>,
): Promise<RegisteredMeasurement[]> {
  const canvasNode = canvasRef.current;
  if (!canvasNode) return [];

  const canvasRect = await measureInWindow(canvasNode);
  if (!canvasRect) return [];

  const entries = [...registeredSurfaces.entries()];
  const measured = await Promise.all(
    entries.map(async ([id, registered]) => {
      const rect = await measureInWindow(registered.node);
      if (!rect) return null;

      const rawX = rect.x - canvasRect.x;
      const rawY = rect.y - canvasRect.y;
      const left = Math.max(0, rawX);
      const top = Math.max(0, rawY);
      const right = Math.min(canvasRect.width, rawX + rect.width);
      const bottom = Math.min(canvasRect.height, rawY + rect.height);
      const clippedWidth = right - left;
      const clippedHeight = bottom - top;

      // Preserve the original rain registry's horizontal visibility threshold.
      // Generic lightning target selection applies its own size threshold.
      if (clippedWidth < 18 || clippedHeight <= 0) return null;

      return {
        id,
        node: registered.node,
        rawX,
        rawY,
        rawWidth: rect.width,
        rawHeight: rect.height,
        x: left,
        y: top,
        width: clippedWidth,
        height: clippedHeight,
        edge: registered.edge,
        borderRadius: registered.borderRadius,
        canvasWidth: canvasRect.width,
        canvasHeight: canvasRect.height,
      } satisfies RegisteredMeasurement;
    }),
  );

  return measured.filter(
    (surface): surface is RegisteredMeasurement => surface !== null,
  );
}

/**
 * Resolve registered views into full visible rectangles in animation-canvas
 * coordinates. Measuring at activation time accounts for scrolling, wrapping,
 * keyboard reflow and changing result positions.
 */
export async function measureAnimationSurfaces(
  canvasRef: RefObject<View | null>,
): Promise<AnimationSurface[]> {
  const measured = await measureRegisteredSurfaces(canvasRef);

  return measured.map(({ id, node, x, y, width, height, borderRadius }) => ({
    id,
    node,
    x,
    y,
    width,
    height,
    borderRadius,
  }));
}

/**
 * Preserve the existing rain contract: rain hits a registered top/bottom edge,
 * not the centre of the whole component.
 */
export async function measureRainSplashSurfaces(
  canvasRef: RefObject<View | null>,
): Promise<RainSplashSurface[]> {
  const measured = await measureRegisteredSurfaces(canvasRef);

  return measured.flatMap((surface) => {
    if (!registeredSurfaces.get(surface.id)?.rainSplash) return [];

    const edgeY =
      surface.edge === "top"
        ? surface.rawY
        : surface.rawY + surface.rawHeight;

    // Rain only splashes when the registered edge itself is in the viewport.
    if (edgeY < 0 || edgeY > surface.canvasHeight) return [];

    return [
      {
        id: surface.id,
        x: surface.x,
        y: edgeY,
        width: surface.width,
        height: surface.rawHeight,
        edge: surface.edge,
      },
    ];
  });
}