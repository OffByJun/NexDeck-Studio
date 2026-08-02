import type { SceneNode, SlideData } from '@nexdeck/document-schema';
import { computeLayout } from './compute';
import type { LayoutMap, LayoutOptions } from './types';

/**
 * Produces a *derived* slide whose transforms carry the computed boxes.
 *
 * Everything that asks "where is this node on screen" — the canvas, hit
 * testing, bounds, the exporters, the AI's context report — reads the derived
 * slide. Everything that *changes* the document keeps writing to the authored
 * slide. Two slides, one direction of flow: layout results can never leak back
 * into the file.
 *
 * The alternative would have been to thread a layout map through every geometry
 * function in `document-core`. Deriving a slide instead keeps those functions
 * ignorant of layout, which is what lets them stay pure and cheap.
 */
export function deriveLayout(
  slide: SlideData,
  options: LayoutOptions,
): { slide: SlideData; layout: LayoutMap } {
  const layout = computeLayout(slide, options);

  let changed = false;
  const nodes: Record<string, SceneNode> = {};

  for (const [id, node] of Object.entries(slide.nodes)) {
    const box = layout.get(id);
    if (!box) {
      nodes[id] = node;
      continue;
    }
    const t = node.transform;
    if (t.x === box.x && t.y === box.y && t.width === box.width && t.height === box.height) {
      nodes[id] = node;
      continue;
    }
    changed = true;
    nodes[id] = {
      ...node,
      transform: { ...t, x: box.x, y: box.y, width: box.width, height: box.height },
    };
  }

  // Returning the same object when nothing moved keeps React's memoized node
  // views from re-rendering on every keystroke in an absolute-layout deck.
  return { slide: changed ? { ...slide, nodes } : slide, layout };
}

/**
 * Whether a node's position is owned by its parent's layout.
 *
 * Dragging such a node on the canvas would write an authored `x`/`y` the engine
 * then ignores — the node would snap back, which reads as a bug. The canvas
 * uses this to refuse the drag and say why instead.
 */
export function isPositionManaged(slide: SlideData, nodeId: string): boolean {
  const node = slide.nodes[nodeId];
  if (!node || node.parentId === null) return false;
  const parent = slide.nodes[node.parentId];
  return parent !== undefined && parent.layout.mode !== 'absolute';
}

/** Whether a node's size is decided by the engine rather than by the user. */
export function isSizeManaged(slide: SlideData, nodeId: string): boolean {
  const node = slide.nodes[nodeId];
  if (!node) return false;
  if (node.layout.widthMode !== 'fixed' || node.layout.heightMode !== 'fixed') return true;
  return isPositionManaged(slide, nodeId);
}
