import { getChildren, worldBounds } from '@nexdeck/document-core';
import type { SlideData } from '@nexdeck/document-schema';
import type { Rect } from '@nexdeck/shared';

/**
 * Alignment snapping.
 *
 * Snapping is computed against the *world* bounds of sibling nodes, which is
 * what the user sees, and returns both the correction to apply and the guides
 * to draw. Returning the guides from the same pass is deliberate: a guide that
 * is computed separately from the snap can disagree with it, and a guide that
 * lies is worse than no guide.
 */

export interface SnapGuide {
  readonly axis: 'x' | 'y';
  /** Position in slide coordinates. */
  readonly position: number;
  /** Extent of the guide line, so it spans only the nodes it relates. */
  readonly from: number;
  readonly to: number;
}

export interface SnapResult {
  readonly dx: number;
  readonly dy: number;
  readonly guides: readonly SnapGuide[];
}

const NO_SNAP: SnapResult = { dx: 0, dy: 0, guides: [] };

interface Candidate {
  readonly value: number;
  readonly rect: Rect;
}

function edgesX(rect: Rect): number[] {
  return [rect.x, rect.x + rect.width / 2, rect.x + rect.width];
}

function edgesY(rect: Rect): number[] {
  return [rect.y, rect.y + rect.height / 2, rect.y + rect.height];
}

/**
 * Finds the smallest correction that lands `moving` on a sibling edge or on the
 * slide's own edges and centre.
 *
 * `threshold` is in slide units and is scaled by the caller to stay a constant
 * distance on screen — snapping that gets stickier as you zoom in would make
 * fine positioning impossible.
 */
export function computeSnap(
  slide: SlideData,
  moving: Rect,
  excludeIds: ReadonlySet<string>,
  threshold: number,
  viewport: { width: number; height: number },
): SnapResult {
  if (threshold <= 0) return NO_SNAP;

  const targets: Rect[] = [{ x: 0, y: 0, width: viewport.width, height: viewport.height }];
  for (const child of getChildren(slide, slide.rootId)) {
    if (excludeIds.has(child.id) || !child.visible) continue;
    const bounds = worldBounds(slide, child.id);
    if (bounds) targets.push(bounds);
  }

  let bestX: { delta: number; candidate: Candidate; movingValue: number } | null = null;
  let bestY: { delta: number; candidate: Candidate; movingValue: number } | null = null;

  for (const target of targets) {
    for (const targetValue of edgesX(target)) {
      for (const movingValue of edgesX(moving)) {
        const delta = targetValue - movingValue;
        if (Math.abs(delta) > threshold) continue;
        if (bestX === null || Math.abs(delta) < Math.abs(bestX.delta)) {
          bestX = { delta, candidate: { value: targetValue, rect: target }, movingValue };
        }
      }
    }
    for (const targetValue of edgesY(target)) {
      for (const movingValue of edgesY(moving)) {
        const delta = targetValue - movingValue;
        if (Math.abs(delta) > threshold) continue;
        if (bestY === null || Math.abs(delta) < Math.abs(bestY.delta)) {
          bestY = { delta, candidate: { value: targetValue, rect: target }, movingValue };
        }
      }
    }
  }

  const guides: SnapGuide[] = [];
  if (bestX) {
    const other = bestX.candidate.rect;
    guides.push({
      axis: 'x',
      position: bestX.candidate.value,
      from: Math.min(moving.y, other.y),
      to: Math.max(moving.y + moving.height, other.y + other.height),
    });
  }
  if (bestY) {
    const other = bestY.candidate.rect;
    guides.push({
      axis: 'y',
      position: bestY.candidate.value,
      from: Math.min(moving.x, other.x),
      to: Math.max(moving.x + moving.width, other.x + other.width),
    });
  }

  return { dx: bestX?.delta ?? 0, dy: bestY?.delta ?? 0, guides };
}

/** Rounds a delta so the moved node lands on the grid. */
export function snapToGrid(value: number, gridSize: number): number {
  if (gridSize <= 0) return value;
  return Math.round(value / gridSize) * gridSize;
}
