import type { SceneNode, SlideData, TransformData } from '@nexdeck/document-schema';
import type { Rect } from '@nexdeck/shared';
import { unionRects } from '@nexdeck/shared';
import {
  IDENTITY,
  multiply,
  rotation,
  scaling,
  skew,
  transformRect,
  translation,
  type Matrix2D,
} from './matrix';
import { getAncestors, getDescendants } from './selectors';

/**
 * The local matrix of one node, i.e. how it sits in its parent's space.
 *
 * Order matters: the node is placed at (x, y), then rotated/scaled/skewed about
 * its pivot. Doing it the other way round would make rotation shift the node,
 * which is not what a user dragging a rotation handle expects.
 */
export function localMatrix(t: TransformData): Matrix2D {
  const px = t.pivot.x * t.width;
  const py = t.pivot.y * t.height;
  let m = translation(t.x, t.y);
  if (px !== 0 || py !== 0) m = multiply(m, translation(px, py));
  if (t.rotation !== 0) m = multiply(m, rotation(t.rotation));
  if (t.skewX !== 0 || t.skewY !== 0) m = multiply(m, skew(t.skewX, t.skewY));
  if (t.scaleX !== 1 || t.scaleY !== 1) m = multiply(m, scaling(t.scaleX, t.scaleY));
  if (px !== 0 || py !== 0) m = multiply(m, translation(-px, -py));
  return m;
}

/** The matrix taking node-local coordinates to slide coordinates. */
export function worldMatrix(slide: SlideData, nodeId: string): Matrix2D {
  const node = slide.nodes[nodeId];
  if (!node) return IDENTITY;
  // Ancestors come back nearest-first; compose from the root down.
  const chain = [...getAncestors(slide, nodeId)].reverse();
  let m: Matrix2D = IDENTITY;
  for (const ancestor of chain) m = multiply(m, localMatrix(ancestor.transform));
  return multiply(m, localMatrix(node.transform));
}

/** The node's own box in slide coordinates, axis-aligned. */
export function worldBounds(slide: SlideData, nodeId: string): Rect | undefined {
  const node = slide.nodes[nodeId];
  if (!node) return undefined;
  const local: Rect = { x: 0, y: 0, width: node.transform.width, height: node.transform.height };
  return transformRect(worldMatrix(slide, nodeId), local);
}

/** Bounds covering the node and everything under it. */
export function subtreeBounds(slide: SlideData, nodeId: string): Rect | undefined {
  const own = worldBounds(slide, nodeId);
  if (!own) return undefined;
  const rects: Rect[] = [own];
  for (const child of getDescendants(slide, nodeId)) {
    const r = worldBounds(slide, child.id);
    if (r) rects.push(r);
  }
  return unionRects(rects);
}

/** Bounds of a selection, used for the transform gizmo and for align/distribute. */
export function selectionBounds(slide: SlideData, nodeIds: readonly string[]): Rect | undefined {
  const rects: Rect[] = [];
  for (const id of nodeIds) {
    const r = worldBounds(slide, id);
    if (r) rects.push(r);
  }
  return rects.length > 0 ? unionRects(rects) : undefined;
}

/**
 * Topmost node whose box contains `point`, in slide coordinates.
 *
 * Walks back-to-front so the visually topmost node wins, and skips hidden and
 * locked nodes because clicking through them is the expected behaviour.
 */
export function hitTest(
  slide: SlideData,
  point: { x: number; y: number },
  options: { includeLocked?: boolean; includeHidden?: boolean } = {},
): SceneNode | undefined {
  const root = slide.nodes[slide.rootId];
  if (!root) return undefined;

  const candidates = [root, ...getDescendants(slide, slide.rootId)];
  for (let i = candidates.length - 1; i >= 0; i--) {
    const node = candidates[i] as SceneNode;
    if (!options.includeHidden && !node.visible) continue;
    if (!options.includeLocked && node.locked) continue;
    if (isPointInNode(slide, node.id, point)) return node;
  }
  return undefined;
}

/** Precise containment test that respects rotation, unlike an AABB check. */
export function isPointInNode(
  slide: SlideData,
  nodeId: string,
  point: { x: number; y: number },
): boolean {
  const node = slide.nodes[nodeId];
  if (!node) return false;
  const m = worldMatrix(slide, nodeId);
  const det = m.a * m.d - m.b * m.c;
  if (det === 0) return false;
  // Inverse-transform the point into node-local space instead of building a
  // polygon, so the test stays a simple rectangle comparison.
  const dx = point.x - m.e;
  const dy = point.y - m.f;
  const localX = (m.d * dx - m.c * dy) / det;
  const localY = (-m.b * dx + m.a * dy) / det;
  return (
    localX >= 0 && localY >= 0 && localX <= node.transform.width && localY <= node.transform.height
  );
}
