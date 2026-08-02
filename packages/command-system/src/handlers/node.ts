import {
  cloneSubtree,
  insertNode,
  removeSubtree,
  reparentNode,
  replaceNodes,
  restoreSubtree,
  withSlide,
} from '@nexdeck/document-core';
import type { SceneNode } from '@nexdeck/document-schema';
import { baseNodeSchema } from '@nexdeck/document-schema';
import { createId, fail, ok, type Result } from '@nexdeck/shared';
import { z } from 'zod';
import { ChangeRecorder } from '../changes';
import { defineCommand } from '../registry';
import type { CommandHandler, CommandInput, CommandOutput } from '../types';
import {
  applyPropertyChanges,
  propertyChangesSchema,
  requireNode,
  requireSlide,
  roundTo,
} from './helpers';

/* ------------------------------------------------------------------ *
 * node.create
 * ------------------------------------------------------------------ */

const nodeCreatePayload = z
  .object({
    slideId: z.string().min(1),
    parentId: z.string().min(1),
    index: z.number().int().min(0).optional(),
    /** Pre-assigned id. Supplied by undo so a re-created node keeps its bindings. */
    nodeId: z.string().min(1).optional(),
    type: z.string().min(1),
    name: z.string().optional(),
    props: z.record(z.string(), z.unknown()).optional(),
    transform: z.record(z.string(), z.unknown()).optional(),
    style: z.record(z.string(), z.unknown()).optional(),
    layout: z.record(z.string(), z.unknown()).optional(),
    /** Select the new node after creating it. */
    select: z.boolean().default(true),
  })
  .strict();

export const nodeCreate = defineCommand({
  type: 'node.create',
  schema: nodeCreatePayload,
  describe: (p) => `Create ${p.type}`,
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;

    const def = ctx.nodeTypes.get(payload.type);
    if (!def) return fail('COMMAND_INVALID_PAYLOAD', `Unknown node type "${payload.type}".`);

    const propsResult = def.propsSchema.safeParse(payload.props ?? {});
    if (!propsResult.success) {
      return fail(
        'COMMAND_INVALID_PAYLOAD',
        `Invalid props for "${payload.type}": ${propsResult.error.issues.map((i) => i.message).join('; ')}`,
        { details: { issues: propsResult.error.issues } },
      );
    }

    const draft = {
      ...(def.defaults?.() ?? {}),
      ...(payload.nodeId !== undefined ? { id: payload.nodeId } : {}),
      type: payload.type,
      ...(payload.name !== undefined ? { name: payload.name } : {}),
      props: propsResult.data as Record<string, unknown>,
      ...(payload.transform !== undefined ? { transform: payload.transform } : {}),
      ...(payload.style !== undefined ? { style: payload.style } : {}),
      ...(payload.layout !== undefined ? { layout: payload.layout } : {}),
    };

    const parsed = baseNodeSchema.safeParse({ id: payload.nodeId ?? createId(), ...draft });
    if (!parsed.success) {
      return fail(
        'COMMAND_INVALID_PAYLOAD',
        `The node could not be created: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`,
        { details: { issues: parsed.error.issues } },
      );
    }
    const node = parsed.data;

    const inserted = insertNode(slide, node, payload.parentId, {
      ...(payload.index !== undefined ? { index: payload.index } : {}),
      registry: ctx.nodeTypes,
    });
    if (!inserted.ok) return inserted;

    const changes = new ChangeRecorder().node(slide.id, node.id, payload.parentId).build();

    return ok({
      document: withSlide(ctx.document, inserted.value),
      ...(payload.select
        ? { editor: { ...ctx.editor, activeSlideId: slide.id, selection: [node.id] } }
        : {}),
      inverse: [{ type: 'node.delete', payload: { slideId: slide.id, nodeIds: [node.id] } }],
      // Pin the generated id so redo recreates *this* node, not a new one.
      forward: [{ type: 'node.create', payload: { ...payload, nodeId: node.id } }],
      changes,
    });
  },
});

/* ------------------------------------------------------------------ *
 * node.update
 * ------------------------------------------------------------------ */

const nodeUpdatePayload = z
  .object({
    slideId: z.string().min(1),
    /** Same edits applied to each node; used by "set fill on the selection". */
    nodeIds: z.array(z.string().min(1)).min(1),
    changes: propertyChangesSchema,
    /** Collapses consecutive updates into one undo step, e.g. while dragging a slider. */
    mergeKey: z.string().optional(),
  })
  .strict();

export const nodeUpdate = defineCommand({
  type: 'node.update',
  schema: nodeUpdatePayload,
  describe: (p) => (p.nodeIds.length === 1 ? 'Edit layer' : `Edit ${p.nodeIds.length} layers`),
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;

    const updated: SceneNode[] = [];
    const inverse: CommandInput[] = [];

    for (const nodeId of payload.nodeIds) {
      const nodeResult = requireNode(slide, nodeId);
      if (!nodeResult.ok) return nodeResult;
      const applied = applyPropertyChanges(nodeResult.value, payload.changes);
      if (!applied.ok) return applied;
      if (!applied.value.changed) continue;
      updated.push(applied.value.node);
      inverse.push({
        type: 'node.update',
        payload: { slideId: slide.id, nodeIds: [nodeId], changes: applied.value.inverse },
      });
    }

    if (updated.length === 0) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    const recorder = new ChangeRecorder();
    recorder.node(slide.id, ...updated.map((n) => n.id));

    return ok({
      document: withSlide(ctx.document, replaceNodes(slide, updated)),
      inverse,
      changes: recorder.build(),
      ...(payload.mergeKey !== undefined ? { mergeKey: payload.mergeKey } : {}),
    });
  },
});

/* ------------------------------------------------------------------ *
 * node.delete / node.restore
 * ------------------------------------------------------------------ */

const nodeDeletePayload = z
  .object({
    slideId: z.string().min(1),
    nodeIds: z.array(z.string().min(1)).min(1),
  })
  .strict();

export const nodeDelete = defineCommand({
  type: 'node.delete',
  schema: nodeDeletePayload,
  describe: (p) => (p.nodeIds.length === 1 ? 'Delete layer' : `Delete ${p.nodeIds.length} layers`),
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    let slide = slideResult.value;

    const recorder = new ChangeRecorder();
    const inverse: CommandInput[] = [];

    for (const nodeId of payload.nodeIds) {
      // Ids may have been removed already as part of an ancestor's subtree.
      if (!slide.nodes[nodeId]) continue;
      const removal = removeSubtree(slide, nodeId);
      if (!removal.ok) return removal;
      slide = removal.value.slide;
      recorder.node(slide.id, removal.value.parentId, ...removal.value.removed.map((n) => n.id));
      // Restores are unshifted so that undoing several deletions puts the nodes
      // back in the order they were removed, preserving sibling positions.
      inverse.unshift({
        type: 'node.restore',
        payload: {
          slideId: slide.id,
          nodes: removal.value.removed,
          parentId: removal.value.parentId,
          index: removal.value.index,
        },
      });
    }

    if (inverse.length === 0) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    const remainingSelection = ctx.editor.selection.filter((id) => slide.nodes[id] !== undefined);

    return ok({
      document: withSlide(ctx.document, slide),
      editor: { ...ctx.editor, selection: remainingSelection, editingNodeId: null },
      inverse,
      changes: recorder.build(),
    });
  },
});

const nodeRestorePayload = z
  .object({
    slideId: z.string().min(1),
    nodes: z.array(baseNodeSchema).min(1),
    parentId: z.string().min(1),
    index: z.number().int().min(0),
  })
  .strict();

/**
 * Puts a deleted subtree back exactly as it was, ids included.
 *
 * This exists as a real command (rather than a special case inside undo) so
 * that undo is nothing more than "run these commands" — which is what lets the
 * AI preview, the CLI and the test suite exercise the same code path the UI
 * uses.
 */
export const nodeRestore = defineCommand({
  type: 'node.restore',
  schema: nodeRestorePayload,
  describe: () => 'Restore layer',
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;

    const restored = restoreSubtree(
      slideResult.value,
      payload.nodes,
      payload.parentId,
      payload.index,
    );
    if (!restored.ok) return restored;

    const recorder = new ChangeRecorder().node(
      payload.slideId,
      payload.parentId,
      ...payload.nodes.map((n) => n.id),
    );

    const rootId = payload.nodes[0]?.id;
    return ok({
      document: withSlide(ctx.document, restored.value),
      inverse: [
        {
          type: 'node.delete',
          payload: { slideId: payload.slideId, nodeIds: rootId ? [rootId] : [] },
        },
      ],
      changes: recorder.build(),
    });
  },
});

/* ------------------------------------------------------------------ *
 * node.move / node.resize / node.rotate
 * ------------------------------------------------------------------ */

const nodeMovePayload = z
  .object({
    slideId: z.string().min(1),
    nodeIds: z.array(z.string().min(1)).min(1),
    dx: z.number(),
    dy: z.number(),
    mergeKey: z.string().optional(),
  })
  .strict();

export const nodeMove = defineCommand({
  type: 'node.move',
  schema: nodeMovePayload,
  describe: (p) => (p.nodeIds.length === 1 ? 'Move layer' : `Move ${p.nodeIds.length} layers`),
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;
    if (payload.dx === 0 && payload.dy === 0) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    const moved: SceneNode[] = [];
    for (const nodeId of payload.nodeIds) {
      const nodeResult = requireNode(slide, nodeId);
      if (!nodeResult.ok) return nodeResult;
      const node = nodeResult.value;
      if (node.locked) continue;
      moved.push({
        ...node,
        transform: {
          ...node.transform,
          x: roundTo(node.transform.x + payload.dx),
          y: roundTo(node.transform.y + payload.dy),
        },
      });
    }

    if (moved.length === 0) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    return ok({
      document: withSlide(ctx.document, replaceNodes(slide, moved)),
      inverse: [
        {
          type: 'node.move',
          payload: {
            slideId: slide.id,
            nodeIds: moved.map((n) => n.id),
            dx: -payload.dx,
            dy: -payload.dy,
          },
        },
      ],
      changes: new ChangeRecorder().node(slide.id, ...moved.map((n) => n.id)).build(),
      mergeKey: payload.mergeKey ?? `node.move:${payload.nodeIds.join(',')}`,
    });
  },
});

const boxSchema = z
  .object({
    nodeId: z.string().min(1),
    x: z.number().optional(),
    y: z.number().optional(),
    width: z.number().min(0).optional(),
    height: z.number().min(0).optional(),
    rotation: z.number().optional(),
  })
  .strict();

const nodeTransformPayload = z
  .object({
    slideId: z.string().min(1),
    /** Absolute values per node; omitted fields are left alone. */
    boxes: z.array(boxSchema).min(1),
    mergeKey: z.string().optional(),
  })
  .strict();

/**
 * Sets absolute transform values.
 *
 * Resize and rotate use absolute values rather than deltas because a drag
 * gesture recomputes the box from the pointer position every frame; sending
 * deltas would accumulate rounding error over a long drag.
 */
function applyTransformBoxes(
  type: 'node.resize' | 'node.rotate',
): CommandHandler<z.infer<typeof nodeTransformPayload>> {
  return defineCommand({
    type,
    schema: nodeTransformPayload,
    describe: (p) =>
      type === 'node.resize'
        ? p.boxes.length === 1
          ? 'Resize layer'
          : `Resize ${p.boxes.length} layers`
        : p.boxes.length === 1
          ? 'Rotate layer'
          : `Rotate ${p.boxes.length} layers`,
    apply: (ctx, payload): Result<CommandOutput> => {
      const slideResult = requireSlide(ctx.document, payload.slideId);
      if (!slideResult.ok) return slideResult;
      const slide = slideResult.value;

      const updated: SceneNode[] = [];
      const inverseBoxes: z.infer<typeof boxSchema>[] = [];

      for (const box of payload.boxes) {
        const nodeResult = requireNode(slide, box.nodeId);
        if (!nodeResult.ok) return nodeResult;
        const node = nodeResult.value;
        if (node.locked) continue;

        const t = node.transform;
        const next = {
          ...t,
          ...(box.x !== undefined ? { x: roundTo(box.x) } : {}),
          ...(box.y !== undefined ? { y: roundTo(box.y) } : {}),
          ...(box.width !== undefined ? { width: roundTo(Math.max(0, box.width)) } : {}),
          ...(box.height !== undefined ? { height: roundTo(Math.max(0, box.height)) } : {}),
          ...(box.rotation !== undefined ? { rotation: roundTo(box.rotation) } : {}),
        };
        if (
          next.x === t.x &&
          next.y === t.y &&
          next.width === t.width &&
          next.height === t.height &&
          next.rotation === t.rotation
        ) {
          continue;
        }

        updated.push({ ...node, transform: next });
        inverseBoxes.push({
          nodeId: node.id,
          ...(box.x !== undefined ? { x: t.x } : {}),
          ...(box.y !== undefined ? { y: t.y } : {}),
          ...(box.width !== undefined ? { width: t.width } : {}),
          ...(box.height !== undefined ? { height: t.height } : {}),
          ...(box.rotation !== undefined ? { rotation: t.rotation } : {}),
        });
      }

      if (updated.length === 0) {
        return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
      }

      return ok({
        document: withSlide(ctx.document, replaceNodes(slide, updated)),
        inverse: [{ type, payload: { slideId: slide.id, boxes: inverseBoxes } }],
        changes: new ChangeRecorder().node(slide.id, ...updated.map((n) => n.id)).build(),
        mergeKey: payload.mergeKey ?? `${type}:${payload.boxes.map((b) => b.nodeId).join(',')}`,
      });
    },
  });
}

export const nodeResize = applyTransformBoxes('node.resize');
export const nodeRotate = applyTransformBoxes('node.rotate');

/* ------------------------------------------------------------------ *
 * node.reparent / node.duplicate
 * ------------------------------------------------------------------ */

const nodeReparentPayload = z
  .object({
    slideId: z.string().min(1),
    nodeId: z.string().min(1),
    parentId: z.string().min(1),
    index: z.number().int().min(0).optional(),
  })
  .strict();

export const nodeReparent = defineCommand({
  type: 'node.reparent',
  schema: nodeReparentPayload,
  describe: () => 'Move layer in hierarchy',
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;

    const nodeResult = requireNode(slide, payload.nodeId);
    if (!nodeResult.ok) return nodeResult;
    const node = nodeResult.value;
    const previousParentId = node.parentId;
    if (previousParentId === null) {
      return fail('ILLEGAL_HIERARCHY', 'The slide root cannot be reparented.');
    }
    const previousIndex = slide.nodes[previousParentId]?.childIds.indexOf(payload.nodeId) ?? 0;

    const moved = reparentNode(
      slide,
      payload.nodeId,
      payload.parentId,
      payload.index,
      ctx.nodeTypes,
    );
    if (!moved.ok) return moved;

    return ok({
      document: withSlide(ctx.document, moved.value),
      inverse: [
        {
          type: 'node.reparent',
          payload: {
            slideId: slide.id,
            nodeId: payload.nodeId,
            parentId: previousParentId,
            index: previousIndex,
          },
        },
      ],
      changes: new ChangeRecorder()
        .node(slide.id, payload.nodeId, payload.parentId, previousParentId)
        .build(),
    });
  },
});

const nodeDuplicatePayload = z
  .object({
    slideId: z.string().min(1),
    nodeIds: z.array(z.string().min(1)).min(1),
    /** Offset applied to each copy so it does not sit exactly on the original. */
    offsetX: z.number().default(24),
    offsetY: z.number().default(24),
  })
  .strict();

export const nodeDuplicate = defineCommand({
  type: 'node.duplicate',
  schema: nodeDuplicatePayload,
  describe: (p) =>
    p.nodeIds.length === 1 ? 'Duplicate layer' : `Duplicate ${p.nodeIds.length} layers`,
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    let slide = slideResult.value;

    const recorder = new ChangeRecorder();
    const newRootIds: string[] = [];
    const restoreForward: CommandInput[] = [];

    for (const nodeId of payload.nodeIds) {
      const original = slide.nodes[nodeId];
      if (!original) return fail('NODE_NOT_FOUND', `No node with id ${nodeId} on this slide.`);
      if (original.parentId === null) {
        return fail('ILLEGAL_HIERARCHY', 'The slide root cannot be duplicated.');
      }

      const cloned = cloneSubtree(slide, nodeId);
      if (!cloned.ok) return cloned;

      const root: SceneNode = {
        ...cloned.value.root,
        name: original.name ? `${original.name} copy` : '',
        transform: {
          ...cloned.value.root.transform,
          x: roundTo(cloned.value.root.transform.x + payload.offsetX),
          y: roundTo(cloned.value.root.transform.y + payload.offsetY),
        },
      };
      const subtree = cloned.value.nodes.map((n) => (n.id === root.id ? root : n));

      const index = slide.nodes[original.parentId]?.childIds.indexOf(nodeId);
      const inserted = insertNode(
        slide,
        root,
        original.parentId,
        {
          index: index === undefined || index < 0 ? undefined : index + 1,
          registry: ctx.nodeTypes,
        },
        subtree,
      );
      if (!inserted.ok) return inserted;

      slide = inserted.value;
      newRootIds.push(root.id);
      recorder.node(slide.id, original.parentId, ...subtree.map((n) => n.id));
      restoreForward.push({
        type: 'node.restore',
        payload: {
          slideId: slide.id,
          nodes: subtree.map((n) => slide.nodes[n.id] ?? n),
          parentId: original.parentId,
          index: slide.nodes[original.parentId]?.childIds.indexOf(root.id) ?? 0,
        },
      });
    }

    return ok({
      document: withSlide(ctx.document, slide),
      editor: { ...ctx.editor, selection: newRootIds },
      inverse: [{ type: 'node.delete', payload: { slideId: slide.id, nodeIds: newRootIds } }],
      // The copies' ids are minted here, so redo replays the exact subtrees
      // rather than duplicating again and producing a third set of ids.
      forward: restoreForward,
      changes: recorder.build(),
    });
  },
});

export const nodeHandlers = [
  nodeCreate,
  nodeUpdate,
  nodeDelete,
  nodeRestore,
  nodeMove,
  nodeResize,
  nodeRotate,
  nodeReparent,
  nodeDuplicate,
] as unknown as CommandHandler<never>[];
