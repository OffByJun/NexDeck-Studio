import type { NexDeckDocument, SceneNode, SlideData } from '@nexdeck/document-schema';
import { nodeTypes, type NodeTypeRegistry } from '@nexdeck/document-schema';
import { createId, deepClone, fail, ok, type Result } from '@nexdeck/shared';
import { getDescendants, isAncestorOf } from './selectors';

/**
 * Pure, immutable edits to a slide's node tree.
 *
 * These are the only functions allowed to reshape the hierarchy. Command
 * handlers call them; nothing else does. Each returns a new slide and leaves
 * the input untouched, so the previous document stays valid as an undo target
 * and as the "before" side of a diff.
 *
 * They enforce the tree invariants (single root, symmetric parent/child links,
 * no cycles) at the point of edit rather than relying on validation to catch a
 * broken tree afterwards.
 */

export function replaceNode(slide: SlideData, node: SceneNode): SlideData {
  return { ...slide, nodes: { ...slide.nodes, [node.id]: node } };
}

export function replaceNodes(slide: SlideData, nodes: readonly SceneNode[]): SlideData {
  if (nodes.length === 0) return slide;
  const next = { ...slide.nodes };
  for (const node of nodes) next[node.id] = node;
  return { ...slide, nodes: next };
}

/** Applies a partial update to one node. Envelope fields only; see `setNodeProps` for `props`. */
export function patchNode(
  slide: SlideData,
  nodeId: string,
  patch: Partial<Omit<SceneNode, 'id' | 'childIds' | 'parentId'>>,
): Result<SlideData> {
  const node = slide.nodes[nodeId];
  if (!node) return fail('NODE_NOT_FOUND', `No node with id ${nodeId} on this slide.`);
  return ok(replaceNode(slide, { ...node, ...patch }));
}

export interface InsertOptions {
  /** Index within the parent's children; appended when omitted or out of range. */
  index?: number;
  registry?: NodeTypeRegistry;
}

/**
 * Inserts a node (and optionally its already-built subtree) under `parentId`.
 *
 * `subtree` must contain every descendant of `node`, keyed by id, with their
 * links already consistent — this is how duplicate and component instantiation
 * insert a whole branch atomically instead of node by node.
 */
export function insertNode(
  slide: SlideData,
  node: SceneNode,
  parentId: string,
  options: InsertOptions = {},
  subtree: readonly SceneNode[] = [],
): Result<SlideData> {
  const parent = slide.nodes[parentId];
  if (!parent) return fail('NODE_NOT_FOUND', `Cannot insert: parent ${parentId} does not exist.`);

  const registry = options.registry ?? nodeTypes;
  const parentDef = registry.get(parent.type);
  if (parentDef && !parentDef.canHaveChildren) {
    return fail('ILLEGAL_HIERARCHY', `A "${parent.type}" node cannot contain children.`);
  }
  if (parentDef?.allowedChildTypes && !parentDef.allowedChildTypes.includes(node.type)) {
    return fail('ILLEGAL_HIERARCHY', `A "${parent.type}" node cannot contain a "${node.type}".`);
  }
  if (slide.nodes[node.id]) {
    return fail('ILLEGAL_HIERARCHY', `A node with id ${node.id} already exists on this slide.`);
  }

  const childIds = [...parent.childIds];
  const index =
    options.index === undefined || options.index < 0 || options.index > childIds.length
      ? childIds.length
      : options.index;
  childIds.splice(index, 0, node.id);

  const nodes = { ...slide.nodes };
  nodes[parent.id] = { ...parent, childIds };
  nodes[node.id] = { ...node, parentId };
  for (const descendant of subtree) {
    if (descendant.id === node.id) continue;
    nodes[descendant.id] = descendant;
  }

  return ok({ ...slide, nodes });
}

/**
 * Removes a node and everything under it.
 *
 * Returns the removed nodes alongside the new slide so the caller can build the
 * inverse command — undoing a delete has to restore the exact subtree,
 * including ids, so that animation and interaction bindings still resolve.
 */
export interface RemoveResult {
  readonly slide: SlideData;
  readonly removed: readonly SceneNode[];
  /** Where the node sat, so undo can put it back in the same place. */
  readonly parentId: string;
  readonly index: number;
}

export function removeSubtree(slide: SlideData, nodeId: string): Result<RemoveResult> {
  const node = slide.nodes[nodeId];
  if (!node) return fail('NODE_NOT_FOUND', `No node with id ${nodeId} on this slide.`);
  if (nodeId === slide.rootId) {
    return fail('ILLEGAL_HIERARCHY', 'The slide root cannot be deleted.');
  }
  const parentId = node.parentId;
  if (parentId === null)
    return fail('ILLEGAL_HIERARCHY', 'Only the slide root may have no parent.');
  const parent = slide.nodes[parentId];
  if (!parent) return fail('NODE_NOT_FOUND', `Parent ${parentId} of ${nodeId} does not exist.`);

  const removed = [node, ...getDescendants(slide, nodeId)];
  const nodes = { ...slide.nodes };
  for (const r of removed) delete nodes[r.id];

  const index = parent.childIds.indexOf(nodeId);
  nodes[parent.id] = { ...parent, childIds: parent.childIds.filter((id) => id !== nodeId) };

  return ok({
    slide: { ...slide, nodes },
    removed,
    parentId,
    index: index < 0 ? parent.childIds.length : index,
  });
}

/** Re-inserts a subtree previously produced by `removeSubtree`. Used by undo. */
export function restoreSubtree(
  slide: SlideData,
  removed: readonly SceneNode[],
  parentId: string,
  index: number,
): Result<SlideData> {
  const root = removed[0];
  if (!root) return fail('COMMAND_INVALID_PAYLOAD', 'Nothing to restore.');
  const parent = slide.nodes[parentId];
  if (!parent)
    return fail('NODE_NOT_FOUND', `Cannot restore: parent ${parentId} no longer exists.`);

  const nodes = { ...slide.nodes };
  for (const node of removed) nodes[node.id] = node;

  const childIds = [...parent.childIds];
  const at = index < 0 || index > childIds.length ? childIds.length : index;
  childIds.splice(at, 0, root.id);
  nodes[parent.id] = { ...parent, childIds };

  return ok({ ...slide, nodes });
}

/**
 * Moves a node to a new parent and/or position.
 *
 * Refuses to reparent a node into its own subtree; that is the one operation
 * that would turn the tree into a cycle, and it is easy to trigger by dragging
 * a layer onto one of its descendants.
 */
export function reparentNode(
  slide: SlideData,
  nodeId: string,
  newParentId: string,
  index?: number,
  registry: NodeTypeRegistry = nodeTypes,
): Result<SlideData> {
  const node = slide.nodes[nodeId];
  if (!node) return fail('NODE_NOT_FOUND', `No node with id ${nodeId} on this slide.`);
  if (nodeId === slide.rootId) return fail('ILLEGAL_HIERARCHY', 'The slide root cannot be moved.');

  const newParent = slide.nodes[newParentId];
  if (!newParent) return fail('NODE_NOT_FOUND', `No node with id ${newParentId} on this slide.`);
  if (newParentId === nodeId || isAncestorOf(slide, nodeId, newParentId)) {
    return fail('ILLEGAL_HIERARCHY', 'A node cannot be moved inside itself.');
  }
  const parentDef = registry.get(newParent.type);
  if (parentDef && !parentDef.canHaveChildren) {
    return fail('ILLEGAL_HIERARCHY', `A "${newParent.type}" node cannot contain children.`);
  }

  const oldParentId = node.parentId;
  if (oldParentId === null)
    return fail('ILLEGAL_HIERARCHY', 'Only the slide root may have no parent.');
  const oldParent = slide.nodes[oldParentId];
  if (!oldParent)
    return fail('NODE_NOT_FOUND', `Parent ${oldParentId} of ${nodeId} does not exist.`);

  const nodes = { ...slide.nodes };
  const detached = oldParent.childIds.filter((id) => id !== nodeId);
  nodes[oldParent.id] = { ...oldParent, childIds: detached };

  // Read the target's children *after* detaching, so an index computed against
  // the visible list stays correct when moving within the same parent.
  const targetParent = nodes[newParentId] as SceneNode;
  const childIds = [...targetParent.childIds];
  const at = index === undefined || index < 0 || index > childIds.length ? childIds.length : index;
  childIds.splice(at, 0, nodeId);
  nodes[newParentId] = { ...targetParent, childIds };
  nodes[nodeId] = { ...node, parentId: newParentId };

  return ok({ ...slide, nodes });
}

/** Moves a node to a different index under the same parent (z-order change). */
export function reorderChild(slide: SlideData, nodeId: string, index: number): Result<SlideData> {
  const node = slide.nodes[nodeId];
  if (!node) return fail('NODE_NOT_FOUND', `No node with id ${nodeId} on this slide.`);
  if (node.parentId === null) return fail('ILLEGAL_HIERARCHY', 'The slide root has no siblings.');
  return reparentNode(slide, nodeId, node.parentId, index);
}

/**
 * Deep-copies a subtree with fresh ids.
 *
 * Returns the new root plus every new node. Ids are regenerated because two
 * nodes sharing an id would make every id-keyed binding ambiguous; the mapping
 * is returned so callers can remap animation and interaction bindings.
 */
export interface CloneResult {
  readonly root: SceneNode;
  readonly nodes: readonly SceneNode[];
  /** old id -> new id */
  readonly idMap: ReadonlyMap<string, string>;
}

export function cloneSubtree(slide: SlideData, nodeId: string): Result<CloneResult> {
  const source = slide.nodes[nodeId];
  if (!source) return fail('NODE_NOT_FOUND', `No node with id ${nodeId} on this slide.`);

  const originals = [source, ...getDescendants(slide, nodeId)];
  const idMap = new Map<string, string>();
  for (const node of originals) idMap.set(node.id, createId());

  const nodes = originals.map((node) => {
    const copy = deepClone(node);
    return {
      ...copy,
      id: idMap.get(node.id) as string,
      parentId:
        node.parentId !== null && idMap.has(node.parentId)
          ? (idMap.get(node.parentId) as string)
          : node.parentId,
      childIds: node.childIds.map((id) => idMap.get(id) ?? id),
      // Bindings point at ids in registries the caller owns; it remaps them.
      animationBindings: [...copy.animationBindings],
      interactionBindings: [...copy.interactionBindings],
    } satisfies SceneNode;
  });

  const root = nodes[0] as SceneNode;
  return ok({ root, nodes, idMap });
}

/* ------------------------------------------------------------------ *
 * Document-level helpers
 * ------------------------------------------------------------------ */

/** Replaces one slide inside the document, leaving every other slide identical. */
export function withSlide(doc: NexDeckDocument, slide: SlideData): NexDeckDocument {
  return { ...doc, slides: { ...doc.slides, [slide.id]: slide } };
}

/** Applies a slide-level edit, propagating failure. */
export function updateSlide(
  doc: NexDeckDocument,
  slideId: string,
  edit: (slide: SlideData) => Result<SlideData>,
): Result<NexDeckDocument> {
  const slide = doc.slides[slideId];
  if (!slide) return fail('SLIDE_NOT_FOUND', `No slide with id ${slideId} in this project.`);
  const result = edit(slide);
  if (!result.ok) return result;
  return ok(withSlide(doc, result.value));
}
