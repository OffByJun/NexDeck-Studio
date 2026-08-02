import { getDescendants } from '@nexdeck/document-core';
import type { DataSourceData, SceneNode, SlideData } from '@nexdeck/document-schema';
import { deepClone, setPath } from '@nexdeck/shared';
import { resolveNodeBindings, resolveRepeaterRows, resolveSources } from './runtime.js';

/**
 * Data binding as a derivation.
 *
 * The fourth derived layer, and it runs *first* — before component expansion,
 * layout and animation — because a repeater changes how many nodes exist, and
 * everything downstream needs the final node set. Binding a value is cheap;
 * discovering halfway through layout that there are suddenly twelve cards is
 * not.
 *
 * As with every other derivation, nothing here is ever written to the document:
 * the authored slide keeps one card, and the twelve are made on the way to the
 * screen.
 */

export const REPEAT_SEPARATOR = '~';

/** The id a repeated copy gets. Deterministic, so React keys stay stable. */
export function repeatedNodeId(nodeId: string, index: number): string {
  return `${nodeId}${REPEAT_SEPARATOR}${index}`;
}

export function parseRepeatedNodeId(id: string): { nodeId: string; index: number } | undefined {
  const at = id.lastIndexOf(REPEAT_SEPARATOR);
  if (at <= 0) return undefined;
  const index = Number(id.slice(at + REPEAT_SEPARATOR.length));
  if (!Number.isInteger(index)) return undefined;
  return { nodeId: id.slice(0, at), index };
}

export function isRepeatedNodeId(id: string): boolean {
  return parseRepeatedNodeId(id) !== undefined;
}

interface ApplyResult {
  readonly slide: SlideData;
  readonly changed: boolean;
}

/** Writes bound values onto one node, refusing identity and hierarchy paths. */
function bindNode(node: SceneNode, values: Record<string, unknown>): SceneNode {
  let next = node;
  for (const [path, value] of Object.entries(values)) {
    if (path === 'id' || path === 'parentId' || path === 'childIds' || path === 'type') continue;
    next = setPath(next, path, value);
  }
  return next;
}

/**
 * Expands repeaters and applies bindings.
 *
 * A repeated node's whole subtree is copied per row, and every binding inside
 * that subtree reads from the row — so a card containing a title and a number
 * repeats as a whole, not as a title that repeats and a number that does not.
 */
export function applyData(slide: SlideData, sources: readonly DataSourceData[]): ApplyResult {
  const resolved = resolveSources(sources);

  const nodes: Record<string, SceneNode> = { ...slide.nodes };
  let changed = false;

  // Repeaters first: they decide which nodes exist at all.
  for (const node of Object.values(slide.nodes)) {
    if (!node.repeater || node.parentId === null) continue;

    const rows = resolveRepeaterRows(node.repeater, resolved);
    const parent = nodes[node.parentId];
    if (!parent) continue;

    const subtree = [node, ...getDescendants(slide, node.id)];
    const copyIds: string[] = [];
    const gap = node.repeater.gap;
    const vertical = node.repeater.direction === 'column';

    rows.forEach((row, index) => {
      const idMap = new Map<string, string>();
      for (const original of subtree) idMap.set(original.id, repeatedNodeId(original.id, index));

      for (const original of subtree) {
        const copyId = idMap.get(original.id) as string;
        const bound = bindNode(deepClone(original), resolveNodeBindings(original, resolved, row));

        nodes[copyId] = {
          ...bound,
          id: copyId,
          // The copy's own repeater is cleared, or expansion would recurse.
          repeater: undefined,
          parentId:
            original.id === node.id ? node.parentId : (idMap.get(original.parentId ?? '') ?? null),
          childIds: original.childIds.map((child) => idMap.get(child) ?? child),
          ...(original.id === node.id
            ? {
                transform: {
                  ...original.transform,
                  x: vertical
                    ? original.transform.x
                    : original.transform.x + index * (original.transform.width + gap),
                  y: vertical
                    ? original.transform.y + index * (original.transform.height + gap)
                    : original.transform.y,
                },
              }
            : {}),
        };
      }
      copyIds.push(idMap.get(node.id) as string);
    });

    // The authored node is replaced by its copies in the parent's child list.
    delete nodes[node.id];
    for (const descendant of getDescendants(slide, node.id)) delete nodes[descendant.id];

    const childIds: string[] = [];
    for (const childId of parent.childIds) {
      if (childId === node.id) childIds.push(...copyIds);
      else childIds.push(childId);
    }
    nodes[parent.id] = { ...parent, childIds };
    changed = true;
  }

  // Then plain bindings on everything that was not repeated.
  for (const node of Object.values(nodes)) {
    if (node.dataBindings.length === 0) continue;
    if (isRepeatedNodeId(node.id)) continue; // already bound to its row
    const values = resolveNodeBindings(node, resolved);
    if (Object.keys(values).length === 0) continue;
    const bound = bindNode(node, values);
    if (bound !== node) {
      nodes[node.id] = bound;
      changed = true;
    }
  }

  return changed ? { slide: { ...slide, nodes }, changed: true } : { slide, changed: false };
}

/** Whether a slide uses data at all, so the canvas can skip the work. */
export function usesData(slide: SlideData): boolean {
  return Object.values(slide.nodes).some(
    (node) => node.repeater !== undefined || node.dataBindings.length > 0,
  );
}
