import type { NexDeckDocument, SceneNode, SlideData } from '@nexdeck/document-schema';

/**
 * Read-only accessors over the document.
 *
 * Every one of these is a pure function of the document, not a method on a
 * store, so the exporters, the CLI and the AI tools can use them against a
 * scratch document that was never loaded into the editor.
 */

export function getSlide(doc: NexDeckDocument, slideId: string): SlideData | undefined {
  return doc.slides[slideId];
}

/** Slides in presentation order, skipping ids that no longer resolve. */
export function getOrderedSlides(doc: NexDeckDocument): SlideData[] {
  const out: SlideData[] = [];
  for (const id of doc.project.slideOrder) {
    const slide = doc.slides[id];
    if (slide) out.push(slide);
  }
  return out;
}

export function getSlideIndex(doc: NexDeckDocument, slideId: string): number {
  return doc.project.slideOrder.indexOf(slideId);
}

export function getNode(slide: SlideData, nodeId: string): SceneNode | undefined {
  return slide.nodes[nodeId];
}

/** Finds which slide a node belongs to. O(slides); used by AI tools that get a bare node id. */
export function findSlideOfNode(doc: NexDeckDocument, nodeId: string): SlideData | undefined {
  for (const slide of Object.values(doc.slides)) {
    if (slide.nodes[nodeId]) return slide;
  }
  return undefined;
}

export function getParent(slide: SlideData, nodeId: string): SceneNode | undefined {
  const node = slide.nodes[nodeId];
  if (!node || node.parentId === null) return undefined;
  return slide.nodes[node.parentId];
}

/** Ancestors from the immediate parent up to the root. */
export function getAncestors(slide: SlideData, nodeId: string): SceneNode[] {
  const out: SceneNode[] = [];
  const seen = new Set<string>([nodeId]);
  let current = slide.nodes[nodeId];
  while (current && current.parentId !== null) {
    if (seen.has(current.parentId)) break; // defensive: a cycle must not hang the UI
    const parent = slide.nodes[current.parentId];
    if (!parent) break;
    out.push(parent);
    seen.add(parent.id);
    current = parent;
  }
  return out;
}

export function getChildren(slide: SlideData, nodeId: string): SceneNode[] {
  const node = slide.nodes[nodeId];
  if (!node) return [];
  const out: SceneNode[] = [];
  for (const id of node.childIds) {
    const child = slide.nodes[id];
    if (child) out.push(child);
  }
  return out;
}

/** All descendants in depth-first, document order. Excludes `nodeId` itself. */
export function getDescendants(slide: SlideData, nodeId: string): SceneNode[] {
  const out: SceneNode[] = [];
  const visited = new Set<string>([nodeId]);
  const walk = (id: string): void => {
    const node = slide.nodes[id];
    if (!node) return;
    for (const childId of node.childIds) {
      if (visited.has(childId)) continue;
      visited.add(childId);
      const child = slide.nodes[childId];
      if (!child) continue;
      out.push(child);
      walk(childId);
    }
  };
  walk(nodeId);
  return out;
}

/** Depth-first walk of the whole slide, root first. */
export function walkSlide(slide: SlideData): SceneNode[] {
  const root = slide.nodes[slide.rootId];
  if (!root) return [];
  return [root, ...getDescendants(slide, slide.rootId)];
}

export function isAncestorOf(slide: SlideData, ancestorId: string, nodeId: string): boolean {
  return getAncestors(slide, nodeId).some((n) => n.id === ancestorId);
}

export function getDepth(slide: SlideData, nodeId: string): number {
  return getAncestors(slide, nodeId).length;
}

/**
 * Reduces a selection to its topmost members.
 *
 * When a parent and its child are both selected, operations like move, delete
 * or group must act on the parent only — otherwise the child gets transformed
 * twice, once on its own and once through its parent.
 */
export function topmostSelection(slide: SlideData, nodeIds: readonly string[]): string[] {
  const set = new Set(nodeIds);
  return nodeIds.filter((id) => !getAncestors(slide, id).some((a) => set.has(a.id)));
}

/**
 * Orders node ids the way they stack on the canvas, back to front.
 *
 * Paint order is document order: a node's children paint in `childIds` order,
 * later siblings on top. There is no separate z-index property to keep in sync.
 */
export function sortByPaintOrder(slide: SlideData, nodeIds: readonly string[]): string[] {
  const order = new Map<string, number>();
  walkSlide(slide).forEach((node, index) => order.set(node.id, index));
  return [...nodeIds].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
}

/** Node ids matching a predicate, across the whole slide. */
export function findNodes(slide: SlideData, predicate: (node: SceneNode) => boolean): SceneNode[] {
  return walkSlide(slide).filter(predicate);
}
