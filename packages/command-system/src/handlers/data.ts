import { replaceNode, withSlide } from '@nexdeck/document-core';
import type { DataSourceData, SceneNode } from '@nexdeck/document-schema';
import { dataSourceSchema, projectSchema, repeaterSchema } from '@nexdeck/document-schema';
import { createId, deepEqual, fail, ok, type Result } from '@nexdeck/shared';
import { z } from 'zod';
import { ChangeRecorder } from '../changes';
import { defineCommand } from '../registry';
import type { CommandHandler, CommandOutput } from '../types';
import { requireNode, requireSlide } from './helpers';

/**
 * Data source and binding commands.
 *
 * Sources live on the project because a deck usually charts one dataset across
 * several slides; bindings live on the node they drive, so duplicating a card
 * duplicates what feeds it.
 *
 * Snapshots are written through a command like everything else, which means a
 * refresh is undoable — worth having, because "refresh" is the one data action
 * that can visibly change a deck seconds before it is presented.
 */

/**
 * Rejects a source URL that is not http(s).
 *
 * Shared by every command that can introduce one. A rule enforced at one of two
 * entry points is not a rule — it is a habit that holds until someone uses the
 * other door.
 */
function checkSourceUrl(kind: string, url: string | undefined): Result<never> | undefined {
  if (kind !== 'rest' || !url) return undefined;
  let parsed: URL | undefined;
  try {
    parsed = new URL(url);
  } catch {
    parsed = undefined;
  }
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
    return fail(
      'COMMAND_INVALID_PAYLOAD',
      `"${url}" is not an http or https URL. Only those can be fetched.`,
    );
  }
  return undefined;
}

/* ------------------------------------------------------------------ *
 * Sources
 * ------------------------------------------------------------------ */

const setSourcesPayload = z.object({ sources: z.array(dataSourceSchema) }).strict();

export const dataSetSources = defineCommand({
  type: 'data.setSources',
  schema: setSourcesPayload,
  describe: () => 'Edit data sources',
  apply: (ctx, payload): Result<CommandOutput> => {
    const names = new Set<string>();
    for (const source of payload.sources) {
      if (names.has(source.id)) {
        return fail('COMMAND_INVALID_PAYLOAD', 'Two data sources share an id.');
      }
      names.add(source.id);

      // Checked here rather than at fetch time, so a bad URL is refused while
      // the user is still looking at the field that caused it.
      const urlProblem = checkSourceUrl(source.kind, source.url);
      if (urlProblem) return urlProblem;
    }

    if (deepEqual(payload.sources, ctx.document.project.dataSources)) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    const parsed = projectSchema.safeParse({
      ...ctx.document.project,
      dataSources: payload.sources,
    });
    if (!parsed.success) {
      return fail(
        'COMMAND_INVALID_PAYLOAD',
        `The data sources are not valid: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
      );
    }

    // Every slide can read any source, so a source change dirties them all.
    const recorder = new ChangeRecorder().project();
    recorder.slide(...Object.keys(ctx.document.slides));

    return ok({
      document: { ...ctx.document, project: parsed.data },
      inverse: [
        { type: 'data.setSources', payload: { sources: ctx.document.project.dataSources } },
      ],
      changes: recorder.build(),
    });
  },
});

const createSourcePayload = z
  .object({
    name: z.string().min(1),
    kind: z.enum(['inline', 'csv', 'asset', 'rest']),
    content: z.string().optional(),
    url: z.string().optional(),
    assetId: z.string().optional(),
    sourceId: z.string().min(1).optional(),
  })
  .strict();

export const dataCreateSource = defineCommand({
  type: 'data.createSource',
  schema: createSourcePayload,
  describe: (p) => `Add data source "${p.name}"`,
  apply: (ctx, payload): Result<CommandOutput> => {
    const urlProblem = checkSourceUrl(payload.kind, payload.url);
    if (urlProblem) return urlProblem;

    const source: DataSourceData = dataSourceSchema.parse({
      id: payload.sourceId ?? createId(),
      name: payload.name,
      kind: payload.kind,
      content: payload.content ?? (payload.kind === 'inline' ? '[]' : ''),
      ...(payload.url !== undefined ? { url: payload.url } : {}),
      ...(payload.assetId !== undefined ? { assetId: payload.assetId } : {}),
    });

    return ok({
      document: {
        ...ctx.document,
        project: {
          ...ctx.document.project,
          dataSources: [...ctx.document.project.dataSources, source],
        },
      },
      inverse: [
        { type: 'data.setSources', payload: { sources: ctx.document.project.dataSources } },
      ],
      forward: [{ type: 'data.createSource', payload: { ...payload, sourceId: source.id } }],
      changes: new ChangeRecorder().project().build(),
    });
  },
});

const setSnapshotPayload = z
  .object({
    sourceId: z.string().min(1),
    snapshot: z.unknown(),
    snapshotAt: z.number().int().min(0),
  })
  .strict();

export const dataSetSnapshot = defineCommand({
  type: 'data.setSnapshot',
  schema: setSnapshotPayload,
  describe: () => 'Refresh data',
  apply: (ctx, payload): Result<CommandOutput> => {
    const index = ctx.document.project.dataSources.findIndex((s) => s.id === payload.sourceId);
    const source = index >= 0 ? ctx.document.project.dataSources[index] : undefined;
    if (!source) {
      return fail('COMMAND_INVALID_PAYLOAD', `No data source with id ${payload.sourceId}.`);
    }

    const sources = [...ctx.document.project.dataSources];
    sources[index] = { ...source, snapshot: payload.snapshot, snapshotAt: payload.snapshotAt };

    const recorder = new ChangeRecorder().project();
    recorder.slide(...Object.keys(ctx.document.slides));

    return ok({
      document: {
        ...ctx.document,
        project: { ...ctx.document.project, dataSources: sources },
      },
      inverse: [
        {
          type: 'data.setSnapshot',
          payload: {
            sourceId: source.id,
            snapshot: source.snapshot,
            snapshotAt: source.snapshotAt,
          },
        },
      ],
      changes: recorder.build(),
    });
  },
});

/* ------------------------------------------------------------------ *
 * Bindings and repeaters
 * ------------------------------------------------------------------ */

const bindPayload = z
  .object({
    slideId: z.string().min(1),
    nodeId: z.string().min(1),
    targetPath: z.string().min(1),
    sourceId: z.string().min(1),
    sourcePath: z.string().default(''),
    fallback: z.unknown().optional(),
  })
  .strict();

export const dataBind = defineCommand({
  type: 'data.bind',
  schema: bindPayload,
  describe: (p) => `Bind ${p.targetPath}`,
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;

    const nodeResult = requireNode(slide, payload.nodeId);
    if (!nodeResult.ok) return nodeResult;
    const node = nodeResult.value;

    if (!ctx.document.project.dataSources.some((s) => s.id === payload.sourceId)) {
      return fail('COMMAND_INVALID_PAYLOAD', `No data source with id ${payload.sourceId}.`);
    }

    const binding = {
      targetPath: payload.targetPath,
      sourceId: payload.sourceId,
      sourcePath: payload.sourcePath,
      ...(payload.fallback !== undefined ? { fallback: payload.fallback } : {}),
    };

    // One binding per target path: two bindings writing the same property would
    // race, and which one won would depend on array order.
    const dataBindings = [
      ...node.dataBindings.filter((b) => b.targetPath !== payload.targetPath),
      binding,
    ];

    const next: SceneNode = { ...node, dataBindings };
    return ok({
      document: withSlide(ctx.document, replaceNode(slide, next)),
      inverse: [
        {
          type: 'data.setBindings',
          payload: { slideId: slide.id, nodeId: node.id, bindings: node.dataBindings },
        },
      ],
      changes: new ChangeRecorder().node(slide.id, node.id).build(),
    });
  },
});

const setBindingsPayload = z
  .object({
    slideId: z.string().min(1),
    nodeId: z.string().min(1),
    bindings: z.array(
      z
        .object({
          targetPath: z.string().min(1),
          sourceId: z.string().min(1),
          sourcePath: z.string().default(''),
          fallback: z.unknown().optional(),
        })
        .strict(),
    ),
  })
  .strict();

export const dataSetBindings = defineCommand({
  type: 'data.setBindings',
  schema: setBindingsPayload,
  describe: () => 'Edit data bindings',
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;

    const nodeResult = requireNode(slide, payload.nodeId);
    if (!nodeResult.ok) return nodeResult;
    const node = nodeResult.value;

    if (deepEqual(payload.bindings, node.dataBindings)) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    return ok({
      document: withSlide(
        ctx.document,
        replaceNode(slide, { ...node, dataBindings: payload.bindings }),
      ),
      inverse: [
        {
          type: 'data.setBindings',
          payload: { slideId: slide.id, nodeId: node.id, bindings: node.dataBindings },
        },
      ],
      changes: new ChangeRecorder().node(slide.id, node.id).build(),
    });
  },
});

const setRepeaterPayload = z
  .object({
    slideId: z.string().min(1),
    nodeId: z.string().min(1),
    repeater: repeaterSchema.nullable(),
  })
  .strict();

export const dataSetRepeater = defineCommand({
  type: 'data.setRepeater',
  schema: setRepeaterPayload,
  describe: (p) => (p.repeater ? 'Repeat over data' : 'Stop repeating'),
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;

    const nodeResult = requireNode(slide, payload.nodeId);
    if (!nodeResult.ok) return nodeResult;
    const node = nodeResult.value;

    if (node.parentId === null) {
      return fail('ILLEGAL_HIERARCHY', 'The slide root cannot repeat.');
    }
    if (
      payload.repeater &&
      !ctx.document.project.dataSources.some((s) => s.id === payload.repeater?.sourceId)
    ) {
      return fail('COMMAND_INVALID_PAYLOAD', 'That data source does not exist.');
    }

    const next = payload.repeater ?? undefined;
    if (deepEqual(next, node.repeater)) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    return ok({
      document: withSlide(ctx.document, replaceNode(slide, { ...node, repeater: next })),
      inverse: [
        {
          type: 'data.setRepeater',
          payload: { slideId: slide.id, nodeId: node.id, repeater: node.repeater ?? null },
        },
      ],
      changes: new ChangeRecorder().node(slide.id, node.id).build(),
    });
  },
});

export const dataHandlers = [
  dataSetSources,
  dataCreateSource,
  dataSetSnapshot,
  dataBind,
  dataSetBindings,
  dataSetRepeater,
] as unknown as CommandHandler<never>[];
