import { replaceNodes, walkSlide } from '@nexdeck/document-core';
import type { AssetRecord, SceneNode } from '@nexdeck/document-schema';
import { assetRecordSchema } from '@nexdeck/document-schema';
import { fail, getPath, ok, setPath, type Result } from '@nexdeck/shared';
import { z } from 'zod';
import { ChangeRecorder } from '../changes';
import { defineCommand } from '../registry';
import type { CommandHandler, CommandOutput } from '../types';

/**
 * Asset manifest commands.
 *
 * The *files* are copied and deleted by the main process; these commands only
 * record what the project knows about them. The split matters for undo: undoing
 * an import removes the manifest entry but leaves the copied file in place,
 * because restoring deleted bytes is a promise the app cannot keep across a
 * restart. The orphan-file audit is how those get cleaned up, deliberately and
 * visibly, rather than silently on an undo boundary.
 */

const assetImportPayload = z
  .object({
    /** Records already produced by the main process, ready to be recorded. */
    records: z.array(assetRecordSchema).min(1),
  })
  .strict();

export const assetImport = defineCommand({
  type: 'asset.import',
  schema: assetImportPayload,
  describe: (p) => (p.records.length === 1 ? 'Import asset' : `Import ${p.records.length} assets`),
  apply: (ctx, payload): Result<CommandOutput> => {
    const assets = { ...ctx.document.assets.assets };
    const added: string[] = [];

    for (const record of payload.records) {
      // Re-importing an identical file returns the existing record, so recording
      // it again must be a no-op rather than a duplicate entry.
      if (assets[record.id]) continue;
      assets[record.id] = record;
      added.push(record.id);
    }

    if (added.length === 0) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    return ok({
      document: { ...ctx.document, assets: { ...ctx.document.assets, assets } },
      inverse: [{ type: 'asset.delete', payload: { assetIds: added } }],
      changes: new ChangeRecorder().assets().build(),
    });
  },
});

const assetDeletePayload = z.object({ assetIds: z.array(z.string().min(1)).min(1) }).strict();

export const assetDelete = defineCommand({
  type: 'asset.delete',
  schema: assetDeletePayload,
  describe: (p) =>
    p.assetIds.length === 1 ? 'Remove asset' : `Remove ${p.assetIds.length} assets`,
  apply: (ctx, payload): Result<CommandOutput> => {
    const assets = { ...ctx.document.assets.assets };
    const removed: AssetRecord[] = [];

    for (const id of payload.assetIds) {
      const record = assets[id];
      if (!record) continue;
      removed.push(record);
      delete assets[id];
    }

    if (removed.length === 0) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    return ok({
      document: { ...ctx.document, assets: { ...ctx.document.assets, assets } },
      inverse: [{ type: 'asset.import', payload: { records: removed } }],
      changes: new ChangeRecorder().assets().build(),
    });
  },
});

/**
 * Repoints every reference from one asset to another.
 *
 * Replacing an asset by id — rather than by overwriting the file — keeps the
 * old one available for undo and means the swap is a normal, reviewable
 * document change instead of a filesystem side effect.
 */
const assetReplacePayload = z
  .object({
    fromAssetId: z.string().min(1),
    toAssetId: z.string().min(1),
  })
  .strict();

export const assetReplace = defineCommand({
  type: 'asset.replace',
  schema: assetReplacePayload,
  describe: () => 'Replace asset',
  apply: (ctx, payload): Result<CommandOutput> => {
    if (!ctx.document.assets.assets[payload.toAssetId]) {
      return fail('ASSET_NOT_FOUND', `No asset with id ${payload.toAssetId} in this project.`);
    }

    const recorder = new ChangeRecorder();
    const slides = { ...ctx.document.slides };
    let touched = 0;

    for (const slide of Object.values(ctx.document.slides)) {
      const updated: SceneNode[] = [];
      for (const node of walkSlide(slide)) {
        let next: SceneNode = node;
        // References live in two places: an image node's props, and any image
        // paint in the style. Both have to move or the swap is half-applied.
        if (node.props.assetId === payload.fromAssetId) {
          next = setPath(next, 'props.assetId', payload.toAssetId);
        }
        next.style.fills.forEach((fill, index) => {
          if (fill.kind === 'image' && fill.assetId === payload.fromAssetId) {
            next = setPath(next, `style.fills[${index}].assetId`, payload.toAssetId);
          }
        });
        if (next !== node) {
          updated.push(next);
          recorder.node(slide.id, node.id);
          touched += 1;
        }
      }
      if (updated.length > 0) slides[slide.id] = replaceNodes(slide, updated);
    }

    if (touched === 0) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    return ok({
      document: { ...ctx.document, slides },
      inverse: [
        {
          type: 'asset.replace',
          payload: { fromAssetId: payload.toAssetId, toAssetId: payload.fromAssetId },
        },
      ],
      changes: recorder.build(),
    });
  },
});

/** Tag and rename an asset without touching the file. */
const assetUpdatePayload = z
  .object({
    assetId: z.string().min(1),
    changes: z.record(z.string().min(1), z.unknown()),
  })
  .strict();

export const assetUpdate = defineCommand({
  type: 'asset.update',
  schema: assetUpdatePayload,
  describe: () => 'Edit asset',
  apply: (ctx, payload): Result<CommandOutput> => {
    const record = ctx.document.assets.assets[payload.assetId];
    if (!record) {
      return fail('ASSET_NOT_FOUND', `No asset with id ${payload.assetId} in this project.`);
    }

    let next: AssetRecord = record;
    const inverse: Record<string, unknown> = {};
    let changed = false;

    for (const [path, value] of Object.entries(payload.changes)) {
      if (path === 'id' || path === 'path' || path === 'hash') {
        return fail('COMMAND_INVALID_PAYLOAD', `"${path}" is decided by the import, not editable.`);
      }
      const before = getPath(next, path);
      if (JSON.stringify(before) === JSON.stringify(value)) continue;
      inverse[path] = before;
      next = setPath(next, path, value);
      changed = true;
    }
    if (!changed) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    const parsed = assetRecordSchema.safeParse(next);
    if (!parsed.success) {
      return fail(
        'COMMAND_INVALID_PAYLOAD',
        `The asset update is not valid: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
      );
    }

    return ok({
      document: {
        ...ctx.document,
        assets: {
          ...ctx.document.assets,
          assets: { ...ctx.document.assets.assets, [record.id]: parsed.data },
        },
      },
      inverse: [{ type: 'asset.update', payload: { assetId: record.id, changes: inverse } }],
      changes: new ChangeRecorder().assets().build(),
    });
  },
});

/**
 * The box an image should occupy when placed.
 *
 * Exported as a plain function rather than as a command: placing an image is
 * just `node.create`, and adding a second way to create a node would mean two
 * code paths to keep validated. Callers compute the box and issue `node.create`.
 */
export function placementBoxFor(
  record: AssetRecord,
  viewport: { width: number; height: number },
  maxSize = 800,
): { x: number; y: number; width: number; height: number } {
  // Placing at the file's own aspect ratio is the difference between "an image
  // appeared" and "an image appeared, squashed".
  const naturalWidth = record.width ?? 800;
  const naturalHeight = record.height ?? 600;
  const scale = Math.min(1, maxSize / Math.max(naturalWidth, naturalHeight));
  const width = Math.round(naturalWidth * scale);
  const height = Math.round(naturalHeight * scale);
  return {
    x: Math.round((viewport.width - width) / 2),
    y: Math.round((viewport.height - height) / 2),
    width,
    height,
  };
}

export const assetHandlers = [
  assetImport,
  assetDelete,
  assetReplace,
  assetUpdate,
] as unknown as CommandHandler<never>[];
