import type { NexDeckDocument, SlideData } from '@nexdeck/document-schema';
import { createSlide, slideSchema } from '@nexdeck/document-schema';
import { createId, deepClone, fail, ok, uniqueSlug, type Result } from '@nexdeck/shared';
import { z } from 'zod';
import { ChangeRecorder } from '../changes';
import { defineCommand } from '../registry';
import type { CommandHandler, CommandOutput } from '../types';
import { requireSlide } from './helpers';

function putSlide(doc: NexDeckDocument, slide: SlideData, order: string[]): NexDeckDocument {
  return {
    ...doc,
    project: { ...doc.project, slideOrder: order },
    slides: { ...doc.slides, [slide.id]: slide },
  };
}

function slugsIn(doc: NexDeckDocument): string[] {
  return Object.values(doc.slides).map((s) => s.slug);
}

/* ------------------------------------------------------------------ *
 * slide.create
 * ------------------------------------------------------------------ */

const slideCreatePayload = z
  .object({
    name: z.string().default('Untitled slide'),
    /** Insertion position in the presentation order; appended when omitted. */
    index: z.number().int().min(0).optional(),
    slideId: z.string().min(1).optional(),
    select: z.boolean().default(true),
  })
  .strict();

export const slideCreate = defineCommand({
  type: 'slide.create',
  schema: slideCreatePayload,
  describe: () => 'New slide',
  apply: (ctx, payload): Result<CommandOutput> => {
    const slide = createSlide({
      ...(payload.slideId !== undefined ? { id: payload.slideId } : {}),
      name: payload.name,
      viewport: ctx.document.project.defaultViewport,
    });
    const withSlug: SlideData = {
      ...slide,
      slug: uniqueSlug(payload.name, slugsIn(ctx.document), 'slide'),
    };

    const order = [...ctx.document.project.slideOrder];
    const at =
      payload.index === undefined || payload.index > order.length ? order.length : payload.index;
    order.splice(at, 0, withSlug.id);

    return ok({
      document: putSlide(ctx.document, withSlug, order),
      ...(payload.select
        ? { editor: { ...ctx.editor, activeSlideId: withSlug.id, selection: [] } }
        : {}),
      inverse: [{ type: 'slide.delete', payload: { slideIds: [withSlug.id] } }],
      // Pin the generated ids so redo recreates the same slide, not a new one.
      forward: [{ type: 'slide.restore', payload: { slide: withSlug, index: at } }],
      changes: new ChangeRecorder().project().slide(withSlug.id).build(),
    });
  },
});

/* ------------------------------------------------------------------ *
 * slide.delete / slide.restore
 * ------------------------------------------------------------------ */

const slideDeletePayload = z.object({ slideIds: z.array(z.string().min(1)).min(1) }).strict();

export const slideDelete = defineCommand({
  type: 'slide.delete',
  schema: slideDeletePayload,
  describe: (p) =>
    p.slideIds.length === 1 ? 'Delete slide' : `Delete ${p.slideIds.length} slides`,
  apply: (ctx, payload): Result<CommandOutput> => {
    const remaining = ctx.document.project.slideOrder.filter(
      (id) => !payload.slideIds.includes(id),
    );
    if (remaining.length === 0) {
      return fail(
        'COMMAND_FAILED',
        'A presentation must keep at least one slide. Create another slide before deleting this one.',
      );
    }

    const slides = { ...ctx.document.slides };
    const recorder = new ChangeRecorder().project();
    const restored: { slide: SlideData; index: number }[] = [];

    for (const slideId of payload.slideIds) {
      const slide = slides[slideId];
      if (!slide) continue;
      restored.push({
        slide: deepClone(slide),
        index: ctx.document.project.slideOrder.indexOf(slideId),
      });
      delete slides[slideId];
      recorder.slide(slideId);
    }
    if (restored.length === 0) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    const activeSlideId =
      ctx.editor.activeSlideId && remaining.includes(ctx.editor.activeSlideId)
        ? ctx.editor.activeSlideId
        : (remaining[0] ?? null);

    return ok({
      document: {
        ...ctx.document,
        project: { ...ctx.document.project, slideOrder: remaining },
        slides,
      },
      editor: { ...ctx.editor, activeSlideId, selection: [], editingNodeId: null },
      // Restore oldest-first so earlier indices are valid when they are applied.
      inverse: restored
        .sort((a, b) => a.index - b.index)
        .map(({ slide, index }) => ({ type: 'slide.restore', payload: { slide, index } })),
      changes: recorder.build(),
    });
  },
});

const slideRestorePayload = z
  .object({ slide: slideSchema, index: z.number().int().min(0) })
  .strict();

export const slideRestore = defineCommand({
  type: 'slide.restore',
  schema: slideRestorePayload,
  describe: () => 'Restore slide',
  apply: (ctx, payload): Result<CommandOutput> => {
    const order = [...ctx.document.project.slideOrder];
    const at = payload.index > order.length ? order.length : payload.index;
    order.splice(at, 0, payload.slide.id);

    return ok({
      document: putSlide(ctx.document, payload.slide, order),
      inverse: [{ type: 'slide.delete', payload: { slideIds: [payload.slide.id] } }],
      changes: new ChangeRecorder().project().slide(payload.slide.id).build(),
    });
  },
});

/* ------------------------------------------------------------------ *
 * slide.duplicate
 * ------------------------------------------------------------------ */

const slideDuplicatePayload = z
  .object({ slideId: z.string().min(1), select: z.boolean().default(true) })
  .strict();

export const slideDuplicate = defineCommand({
  type: 'slide.duplicate',
  schema: slideDuplicatePayload,
  describe: () => 'Duplicate slide',
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const source = slideResult.value;

    // Every node gets a new id: two slides sharing node ids would make every
    // id-keyed lookup (animation targets, interaction targets) ambiguous.
    const idMap = new Map<string, string>();
    for (const id of Object.keys(source.nodes)) idMap.set(id, createId());

    const nodes: SlideData['nodes'] = {};
    for (const [oldId, node] of Object.entries(source.nodes)) {
      const newId = idMap.get(oldId) as string;
      nodes[newId] = {
        ...deepClone(node),
        id: newId,
        parentId: node.parentId === null ? null : (idMap.get(node.parentId) ?? null),
        childIds: node.childIds.map((c) => idMap.get(c) ?? c),
      };
    }

    const copy: SlideData = {
      ...deepClone(source),
      id: createId(),
      name: `${source.name} copy`,
      slug: uniqueSlug(`${source.name} copy`, slugsIn(ctx.document), 'slide'),
      rootId: idMap.get(source.rootId) as string,
      nodes,
      timeline: source.timeline
        ? {
            ...deepClone(source.timeline),
            id: createId(),
            tracks: source.timeline.tracks.map((t) => ({
              ...deepClone(t),
              id: createId(),
              targetNodeId: idMap.get(t.targetNodeId) ?? t.targetNodeId,
            })),
          }
        : undefined,
      interactions: source.interactions.map((i) => ({
        ...deepClone(i),
        id: createId(),
        targetNodeId: i.targetNodeId === null ? null : (idMap.get(i.targetNodeId) ?? null),
      })),
    };

    const order = [...ctx.document.project.slideOrder];
    const at = order.indexOf(source.id);
    order.splice(at < 0 ? order.length : at + 1, 0, copy.id);

    return ok({
      document: putSlide(ctx.document, copy, order),
      ...(payload.select
        ? { editor: { ...ctx.editor, activeSlideId: copy.id, selection: [] } }
        : {}),
      inverse: [{ type: 'slide.delete', payload: { slideIds: [copy.id] } }],
      forward: [
        {
          type: 'slide.restore',
          payload: { slide: copy, index: at < 0 ? order.length - 1 : at + 1 },
        },
      ],
      changes: new ChangeRecorder().project().slide(copy.id).build(),
    });
  },
});

/* ------------------------------------------------------------------ *
 * slide.reorder / slide.update
 * ------------------------------------------------------------------ */

const slideReorderPayload = z
  .object({ slideId: z.string().min(1), toIndex: z.number().int().min(0) })
  .strict();

export const slideReorder = defineCommand({
  type: 'slide.reorder',
  schema: slideReorderPayload,
  describe: () => 'Reorder slides',
  apply: (ctx, payload): Result<CommandOutput> => {
    const order = [...ctx.document.project.slideOrder];
    const from = order.indexOf(payload.slideId);
    if (from < 0)
      return fail('SLIDE_NOT_FOUND', `Slide ${payload.slideId} is not in the presentation.`);
    const to = Math.min(payload.toIndex, order.length - 1);
    if (from === to) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }
    order.splice(from, 1);
    order.splice(to, 0, payload.slideId);

    return ok({
      document: { ...ctx.document, project: { ...ctx.document.project, slideOrder: order } },
      inverse: [{ type: 'slide.reorder', payload: { slideId: payload.slideId, toIndex: from } }],
      changes: new ChangeRecorder().project().build(),
    });
  },
});

const slideUpdatePayload = z
  .object({
    slideId: z.string().min(1),
    name: z.string().optional(),
    speakerNotes: z.string().optional(),
    estimatedSeconds: z.number().min(0).optional(),
    background: z.array(z.unknown()).optional(),
    tags: z.array(z.string()).optional(),
  })
  .strict();

export const slideUpdate = defineCommand({
  type: 'slide.update',
  schema: slideUpdatePayload,
  describe: () => 'Edit slide',
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;

    const { slideId: _ignored, ...patch } = payload;
    const candidate = { ...slide, ...patch };
    const parsed = slideSchema.safeParse(candidate);
    if (!parsed.success) {
      return fail(
        'COMMAND_INVALID_PAYLOAD',
        `The slide update is not valid: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
        { details: { issues: parsed.error.issues } },
      );
    }

    const inversePatch: Record<string, unknown> = { slideId: slide.id };
    let changed = false;
    for (const key of Object.keys(patch) as (keyof typeof patch)[]) {
      if (JSON.stringify(slide[key]) !== JSON.stringify(parsed.data[key])) {
        inversePatch[key] = slide[key];
        changed = true;
      }
    }
    if (!changed) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    return ok({
      document: { ...ctx.document, slides: { ...ctx.document.slides, [slide.id]: parsed.data } },
      inverse: [{ type: 'slide.update', payload: inversePatch }],
      changes: new ChangeRecorder().slide(slide.id).build(),
    });
  },
});

export const slideHandlers = [
  slideCreate,
  slideDelete,
  slideRestore,
  slideDuplicate,
  slideReorder,
  slideUpdate,
] as unknown as CommandHandler<never>[];
