import {
  getChildren,
  insertNode,
  invert,
  replaceNodes,
  reparentNode,
  selectionBounds,
  topmostSelection,
  withSlide,
  worldBounds,
  worldMatrix,
} from '@nexdeck/document-core';
import type { SceneNode, SlideData } from '@nexdeck/document-schema';
import { createNode } from '@nexdeck/document-schema';
import type { Rect } from '@nexdeck/shared';
import { fail, ok, rotatedBounds, unionRects, type Result } from '@nexdeck/shared';
import { z } from 'zod';
import { ChangeRecorder } from '../changes';
import { defineCommand } from '../registry';
import type { CommandHandler, CommandInput, CommandOutput } from '../types';
import { requireNode, requireSlide, roundTo } from './helpers';

/**
 * Converts a translation expressed in slide (world) space into the node's own
 * parent space.
 *
 * Align and distribute are computed from world bounds — that is what the user
 * sees — but a node is positioned relative to its parent. When an ancestor is
 * rotated or scaled, applying the world delta directly to `transform.x` would
 * move the node in the wrong direction, so the delta is mapped through the
 * inverse of the parent's world matrix.
 */
function worldDeltaToLocal(
  slide: SlideData,
  node: SceneNode,
  dx: number,
  dy: number,
): { dx: number; dy: number } {
  if (node.parentId === null) return { dx, dy };
  const parentMatrix = worldMatrix(slide, node.parentId);
  const inverse = invert(parentMatrix);
  if (!inverse) return { dx, dy };
  // Only the linear part applies to a delta; the translation cancels out.
  return {
    dx: inverse.a * dx + inverse.c * dy,
    dy: inverse.b * dx + inverse.d * dy,
  };
}

/** Local-space bounding box of a node inside its parent, respecting rotation. */
function localBounds(node: SceneNode): Rect {
  return rotatedBounds(
    {
      x: node.transform.x,
      y: node.transform.y,
      width: node.transform.width,
      height: node.transform.height,
    },
    node.transform.rotation,
  );
}

/* ------------------------------------------------------------------ *
 * layout.align
 * ------------------------------------------------------------------ */

const alignPayload = z
  .object({
    slideId: z.string().min(1),
    nodeIds: z.array(z.string().min(1)).min(1),
    alignment: z.enum(['left', 'center-x', 'right', 'top', 'center-y', 'bottom']),
    /**
     * What to align against. `selection` uses the combined bounding box (and
     * needs two or more nodes); `parent` uses each node's own parent box, which
     * is what "center this on the slide" means for a single node.
     */
    relativeTo: z.enum(['selection', 'parent']).default('selection'),
  })
  .strict();

export const layoutAlign = defineCommand({
  type: 'layout.align',
  schema: alignPayload,
  describe: (p) => `Align ${p.alignment}`,
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;

    const targets = topmostSelection(slide, payload.nodeIds);
    if (payload.relativeTo === 'selection' && targets.length < 2) {
      return fail(
        'COMMAND_FAILED',
        'Aligning to the selection needs at least two layers. Align to the parent instead to centre a single layer.',
      );
    }

    const updated: SceneNode[] = [];
    const inverse: CommandInput[] = [];

    const selectionBox =
      payload.relativeTo === 'selection' ? selectionBounds(slide, targets) : undefined;

    for (const nodeId of targets) {
      const nodeResult = requireNode(slide, nodeId);
      if (!nodeResult.ok) return nodeResult;
      const node = nodeResult.value;
      if (node.locked || node.parentId === null) continue;

      const box = worldBounds(slide, nodeId);
      if (!box) continue;

      const reference =
        payload.relativeTo === 'selection' ? selectionBox : worldBounds(slide, node.parentId);
      if (!reference) continue;

      let dx = 0;
      let dy = 0;
      switch (payload.alignment) {
        case 'left':
          dx = reference.x - box.x;
          break;
        case 'center-x':
          dx = reference.x + reference.width / 2 - (box.x + box.width / 2);
          break;
        case 'right':
          dx = reference.x + reference.width - (box.x + box.width);
          break;
        case 'top':
          dy = reference.y - box.y;
          break;
        case 'center-y':
          dy = reference.y + reference.height / 2 - (box.y + box.height / 2);
          break;
        case 'bottom':
          dy = reference.y + reference.height - (box.y + box.height);
          break;
      }
      if (dx === 0 && dy === 0) continue;

      const local = worldDeltaToLocal(slide, node, dx, dy);
      const nextX = roundTo(node.transform.x + local.dx);
      const nextY = roundTo(node.transform.y + local.dy);
      if (nextX === node.transform.x && nextY === node.transform.y) continue;

      updated.push({ ...node, transform: { ...node.transform, x: nextX, y: nextY } });
      inverse.push({
        type: 'node.resize',
        payload: {
          slideId: slide.id,
          boxes: [{ nodeId, x: node.transform.x, y: node.transform.y }],
        },
      });
    }

    if (updated.length === 0) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    return ok({
      document: withSlide(ctx.document, replaceNodes(slide, updated)),
      inverse,
      changes: new ChangeRecorder().node(slide.id, ...updated.map((n) => n.id)).build(),
    });
  },
});

/* ------------------------------------------------------------------ *
 * layout.distribute
 * ------------------------------------------------------------------ */

const distributePayload = z
  .object({
    slideId: z.string().min(1),
    nodeIds: z.array(z.string().min(1)).min(3),
    axis: z.enum(['x', 'y']),
    /**
     * `edges` spreads the outer edges evenly (equal centre-to-centre spacing is
     * wrong when items differ in size); `gaps` equalises the space between
     * items, which is what "same spacing" usually means for cards in a row.
     */
    mode: z.enum(['gaps', 'edges']).default('gaps'),
  })
  .strict();

export const layoutDistribute = defineCommand({
  type: 'layout.distribute',
  schema: distributePayload,
  describe: (p) => (p.axis === 'x' ? 'Distribute horizontally' : 'Distribute vertically'),
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;

    const targets = topmostSelection(slide, payload.nodeIds);
    if (targets.length < 3) {
      return fail('COMMAND_FAILED', 'Distributing needs at least three layers.');
    }

    const entries = targets
      .map((id) => ({ id, node: slide.nodes[id], box: worldBounds(slide, id) }))
      .filter((e): e is { id: string; node: SceneNode; box: Rect } => Boolean(e.node && e.box))
      .sort((a, b) => (payload.axis === 'x' ? a.box.x - b.box.x : a.box.y - b.box.y));

    if (entries.length < 3) {
      return fail('COMMAND_FAILED', 'Distributing needs at least three layers.');
    }

    const first = entries[0] as (typeof entries)[number];
    const last = entries[entries.length - 1] as (typeof entries)[number];
    const sizeOf = (b: Rect) => (payload.axis === 'x' ? b.width : b.height);
    const startOf = (b: Rect) => (payload.axis === 'x' ? b.x : b.y);

    const span = startOf(last.box) + sizeOf(last.box) - startOf(first.box);
    const totalSize = entries.reduce((sum, e) => sum + sizeOf(e.box), 0);
    const gap = (span - totalSize) / (entries.length - 1);

    const updated: SceneNode[] = [];
    const inverse: CommandInput[] = [];
    let cursor = startOf(first.box);

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i] as (typeof entries)[number];
      const target =
        payload.mode === 'gaps'
          ? cursor
          : startOf(first.box) + ((span - sizeOf(last.box)) / (entries.length - 1)) * i;
      cursor += sizeOf(entry.box) + gap;

      // The first and last stay put; they define the span being filled.
      if (i === 0 || i === entries.length - 1) continue;
      if (entry.node.locked) continue;

      const delta = target - startOf(entry.box);
      if (Math.abs(delta) < 1e-6) continue;

      const local = worldDeltaToLocal(
        slide,
        entry.node,
        payload.axis === 'x' ? delta : 0,
        payload.axis === 'y' ? delta : 0,
      );
      const nextX = roundTo(entry.node.transform.x + local.dx);
      const nextY = roundTo(entry.node.transform.y + local.dy);
      if (nextX === entry.node.transform.x && nextY === entry.node.transform.y) continue;

      updated.push({ ...entry.node, transform: { ...entry.node.transform, x: nextX, y: nextY } });
      inverse.push({
        type: 'node.resize',
        payload: {
          slideId: slide.id,
          boxes: [{ nodeId: entry.id, x: entry.node.transform.x, y: entry.node.transform.y }],
        },
      });
    }

    if (updated.length === 0) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    return ok({
      document: withSlide(ctx.document, replaceNodes(slide, updated)),
      inverse,
      changes: new ChangeRecorder().node(slide.id, ...updated.map((n) => n.id)).build(),
    });
  },
});

/* ------------------------------------------------------------------ *
 * group.create / group.ungroup
 * ------------------------------------------------------------------ */

const groupCreatePayload = z
  .object({
    slideId: z.string().min(1),
    nodeIds: z.array(z.string().min(1)).min(1),
    name: z.string().default('Group'),
    groupId: z.string().min(1).optional(),
  })
  .strict();

export const groupCreate = defineCommand({
  type: 'group.create',
  schema: groupCreatePayload,
  describe: () => 'Group layers',
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    let slide = slideResult.value;

    const targets = topmostSelection(slide, payload.nodeIds);
    const nodes: SceneNode[] = [];
    for (const id of targets) {
      const nodeResult = requireNode(slide, id);
      if (!nodeResult.ok) return nodeResult;
      nodes.push(nodeResult.value);
    }

    const parentId = nodes[0]?.parentId;
    if (!parentId) return fail('ILLEGAL_HIERARCHY', 'The slide root cannot be grouped.');
    if (nodes.some((n) => n.parentId !== parentId)) {
      return fail(
        'ILLEGAL_HIERARCHY',
        'Only layers that share the same parent can be grouped together.',
      );
    }

    // The group frame is placed at the bounding box of its members in the
    // shared parent space, and members are re-anchored to it, so grouping never
    // moves anything on screen.
    const box = unionRects(nodes.map(localBounds));
    const group = createNode({
      type: 'frame',
      ...(payload.groupId !== undefined ? { id: payload.groupId } : {}),
      name: payload.name,
      transform: {
        x: roundTo(box.x),
        y: roundTo(box.y),
        width: roundTo(box.width),
        height: roundTo(box.height),
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        skewX: 0,
        skewY: 0,
        pivot: { x: 0.5, y: 0.5 },
      },
    });

    const parent = slide.nodes[parentId];
    const lowestIndex = Math.min(
      ...nodes.map((n) => {
        const i = parent?.childIds.indexOf(n.id) ?? 0;
        return i < 0 ? 0 : i;
      }),
    );

    const inserted = insertNode(slide, group, parentId, {
      index: lowestIndex,
      registry: ctx.nodeTypes,
    });
    if (!inserted.ok) return inserted;
    slide = inserted.value;

    // Reparent in paint order so the group's children keep their stacking.
    const ordered = [...nodes].sort((a, b) => {
      const ai = parent?.childIds.indexOf(a.id) ?? 0;
      const bi = parent?.childIds.indexOf(b.id) ?? 0;
      return ai - bi;
    });

    for (const node of ordered) {
      const moved = reparentNode(slide, node.id, group.id, undefined, ctx.nodeTypes);
      if (!moved.ok) return moved;
      slide = moved.value;
      const current = slide.nodes[node.id] as SceneNode;
      slide = replaceNodes(slide, [
        {
          ...current,
          transform: {
            ...current.transform,
            x: roundTo(current.transform.x - box.x),
            y: roundTo(current.transform.y - box.y),
          },
        },
      ]);
    }

    return ok({
      document: withSlide(ctx.document, slide),
      editor: { ...ctx.editor, selection: [group.id] },
      inverse: [{ type: 'group.ungroup', payload: { slideId: slide.id, groupIds: [group.id] } }],
      // Pin the group's generated id so redo reuses it and the ungroup inverse
      // recorded above still refers to something that exists.
      forward: [{ type: 'group.create', payload: { ...payload, groupId: group.id } }],
      changes: new ChangeRecorder()
        .node(slide.id, parentId, group.id, ...nodes.map((n) => n.id))
        .build(),
    });
  },
});

const groupUngroupPayload = z
  .object({
    slideId: z.string().min(1),
    groupIds: z.array(z.string().min(1)).min(1),
  })
  .strict();

export const groupUngroup = defineCommand({
  type: 'group.ungroup',
  schema: groupUngroupPayload,
  describe: () => 'Ungroup layers',
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    let slide = slideResult.value;

    const recorder = new ChangeRecorder();
    const inverse: CommandInput[] = [];
    const freed: string[] = [];

    for (const groupId of payload.groupIds) {
      const groupResult = requireNode(slide, groupId);
      if (!groupResult.ok) return groupResult;
      const group = groupResult.value;
      const parentId = group.parentId;
      if (parentId === null)
        return fail('ILLEGAL_HIERARCHY', 'The slide root cannot be ungrouped.');

      const children = getChildren(slide, groupId);
      const groupIndex = slide.nodes[parentId]?.childIds.indexOf(groupId) ?? 0;
      const offsetX = group.transform.x;
      const offsetY = group.transform.y;

      children.forEach((child, i) => {
        const moved = reparentNode(slide, child.id, parentId, groupIndex + i, ctx.nodeTypes);
        if (!moved.ok) return;
        slide = moved.value;
        const current = slide.nodes[child.id] as SceneNode;
        slide = replaceNodes(slide, [
          {
            ...current,
            transform: {
              ...current.transform,
              x: roundTo(current.transform.x + offsetX),
              y: roundTo(current.transform.y + offsetY),
            },
          },
        ]);
      });

      const remaining = slide.nodes[groupId];
      if (remaining && remaining.childIds.length === 0) {
        const nodes = { ...slide.nodes };
        delete nodes[groupId];
        const parent = nodes[parentId] as SceneNode;
        nodes[parentId] = { ...parent, childIds: parent.childIds.filter((id) => id !== groupId) };
        slide = { ...slide, nodes };
      }

      freed.push(...children.map((c) => c.id));
      recorder.node(slide.id, parentId, groupId, ...children.map((c) => c.id));
      inverse.push({
        type: 'group.create',
        payload: {
          slideId: slide.id,
          nodeIds: children.map((c) => c.id),
          name: group.name,
          groupId,
        },
      });
    }

    return ok({
      document: withSlide(ctx.document, slide),
      editor: { ...ctx.editor, selection: freed },
      inverse,
      changes: recorder.build(),
    });
  },
});

export const arrangeHandlers = [
  layoutAlign,
  layoutDistribute,
  groupCreate,
  groupUngroup,
] as unknown as CommandHandler<never>[];
