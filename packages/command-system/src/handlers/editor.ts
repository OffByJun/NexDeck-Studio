import { ok, type Result } from '@nexdeck/shared';
import { z } from 'zod';
import { ChangeRecorder } from '../changes';
import { defineCommand } from '../registry';
import type { CommandHandler, CommandOutput } from '../types';
import { requireNode, requireSlide } from './helpers';

/**
 * Editor-state commands.
 *
 * These are marked `transient`: they change what is selected or which slide is
 * open, but not the saved document. That distinction is deliberate — clicking a
 * layer must not mark the project dirty, must not trigger an autosave, and must
 * not consume an undo step, while still being reachable by the AI, the CLI and
 * keyboard shortcuts through the same command pipeline as everything else.
 */

const selectionSetPayload = z
  .object({
    slideId: z.string().min(1).optional(),
    nodeIds: z.array(z.string().min(1)),
    /** Adds to the existing selection instead of replacing it (shift-click). */
    additive: z.boolean().default(false),
  })
  .strict();

export const selectionSet = defineCommand({
  type: 'selection.set',
  schema: selectionSetPayload,
  transient: true,
  describe: () => 'Change selection',
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideId = payload.slideId ?? ctx.editor.activeSlideId;
    if (slideId !== null) {
      const slideResult = requireSlide(ctx.document, slideId);
      if (!slideResult.ok) return slideResult;
      for (const nodeId of payload.nodeIds) {
        const nodeResult = requireNode(slideResult.value, nodeId);
        if (!nodeResult.ok) return nodeResult;
      }
    }

    const merged = payload.additive
      ? [...new Set([...ctx.editor.selection, ...payload.nodeIds])]
      : payload.nodeIds;

    return ok({
      document: ctx.document,
      editor: {
        ...ctx.editor,
        ...(slideId !== null ? { activeSlideId: slideId } : {}),
        selection: merged,
        editingNodeId: null,
      },
      inverse: [
        { type: 'selection.set', payload: { nodeIds: [...ctx.editor.selection], additive: false } },
      ],
      changes: new ChangeRecorder().build(),
    });
  },
});

export const selectionClear = defineCommand({
  type: 'selection.clear',
  schema: z.object({}).strict(),
  transient: true,
  describe: () => 'Clear selection',
  apply: (ctx): Result<CommandOutput> =>
    ok({
      document: ctx.document,
      editor: { ...ctx.editor, selection: [], editingNodeId: null },
      inverse: [
        { type: 'selection.set', payload: { nodeIds: [...ctx.editor.selection], additive: false } },
      ],
      changes: new ChangeRecorder().build(),
    }),
});

const setActiveSlidePayload = z.object({ slideId: z.string().min(1) }).strict();

export const editorSetActiveSlide = defineCommand({
  type: 'editor.setActiveSlide',
  schema: setActiveSlidePayload,
  transient: true,
  describe: () => 'Go to slide',
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    return ok({
      document: ctx.document,
      editor: {
        ...ctx.editor,
        activeSlideId: payload.slideId,
        selection: [],
        editingNodeId: null,
      },
      inverse: ctx.editor.activeSlideId
        ? [{ type: 'editor.setActiveSlide', payload: { slideId: ctx.editor.activeSlideId } }]
        : [],
      changes: new ChangeRecorder().build(),
    });
  },
});

const setEditingNodePayload = z.object({ nodeId: z.string().min(1).nullable() }).strict();

export const editorSetEditingNode = defineCommand({
  type: 'editor.setEditingNode',
  schema: setEditingNodePayload,
  transient: true,
  describe: () => 'Edit text',
  apply: (ctx, payload): Result<CommandOutput> =>
    ok({
      document: ctx.document,
      editor: { ...ctx.editor, editingNodeId: payload.nodeId },
      inverse: [{ type: 'editor.setEditingNode', payload: { nodeId: ctx.editor.editingNodeId } }],
      changes: new ChangeRecorder().build(),
    }),
});

export const editorHandlers = [
  selectionSet,
  selectionClear,
  editorSetActiveSlide,
  editorSetEditingNode,
] as unknown as CommandHandler<never>[];
