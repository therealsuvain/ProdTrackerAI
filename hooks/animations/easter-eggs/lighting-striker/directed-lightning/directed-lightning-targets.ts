import type { AnimationSurface } from "../rain-splash-surface-registry-v2";
import type { LightningPoint } from "../lightning-types";

export type DirectedLightningTarget = AnimationSurface & {
  impactPoint: LightningPoint;
};

function randomBetween(random: () => number, min: number, max: number): number {
  return min + random() * Math.max(0, max - min);
}

function getImpactPoint(
  surface: AnimationSurface,
  random: () => number,
): LightningPoint {
  // Keep the strike comfortably inside the visible surface, while still
  // allowing the impact location to vary from one chain event to the next.
  const insetX = Math.min(14, surface.width * 0.18);
  const insetY = Math.min(8, surface.height * 0.22);

  return {
    x: randomBetween(
      random,
      surface.x + insetX,
      surface.x + surface.width - insetX,
    ),
    y: randomBetween(
      random,
      surface.y + insetY,
      surface.y + surface.height - insetY,
    ),
  };
}

/**
 * Build an ordered chain: the requested first target is guaranteed to be first,
 * followed by four or five unique, currently mounted targets selected from the
 * same shared registry. Returns an empty list if the first target is absent.
 * A random function can be injected for deterministic tests.
 */
export function selectDirectedLightningTargets(
  surfaces: AnimationSurface[],
  firstTargetId: string,
  random: () => number = Math.random,
  additionalTargetCountRange: readonly [number, number] = [4, 5],
): DirectedLightningTarget[] {
  const first = surfaces.find((surface) => surface.id === firstTargetId);
  if (!first) return [];

  const candidates = surfaces.filter(
    (surface) =>
      surface.id !== firstTargetId &&
      surface.width >= 32 &&
      surface.height >= 20,
  );

  // Fisher-Yates shuffle avoids repeatedly favoring the same screen elements.
  for (let index = candidates.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [candidates[index], candidates[swapIndex]] = [
      candidates[swapIndex],
      candidates[index],
    ];
  }

  const minExtra = Math.max(0, Math.floor(additionalTargetCountRange[0]));
  const maxExtra = Math.max(minExtra, Math.floor(additionalTargetCountRange[1]));
  const extraCount = minExtra + Math.floor(random() * (maxExtra - minExtra + 1));
  return [first, ...candidates.slice(0, extraCount)].map((surface) => ({
    ...surface,
    impactPoint: getImpactPoint(surface, random),
  }));
}
