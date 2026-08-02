import { projectSchema, themeSchema } from '@nexdeck/document-schema';
import { deepEqual, fail, getPath, ok, setPath, type Result } from '@nexdeck/shared';
import { z } from 'zod';
import { ChangeRecorder } from '../changes';
import { defineCommand } from '../registry';
import type { CommandHandler, CommandOutput } from '../types';
import { propertyChangesSchema } from './helpers';

const projectUpdatePayload = z
  .object({
    /** Dotted paths into project.json, e.g. `settings.autosaveIntervalMs`. */
    changes: propertyChangesSchema,
  })
  .strict();

export const projectUpdate = defineCommand({
  type: 'project.update',
  schema: projectUpdatePayload,
  describe: () => 'Edit project settings',
  apply: (ctx, payload): Result<CommandOutput> => {
    let next = ctx.document.project;
    const inverse: Record<string, unknown> = {};
    let changed = false;

    for (const [path, value] of Object.entries(payload.changes)) {
      if (path === 'id' || path === 'schemaVersion' || path === 'slideOrder') {
        return fail(
          'COMMAND_INVALID_PAYLOAD',
          `"${path}" is not editable through project.update; use the dedicated commands.`,
        );
      }
      const before = getPath(next, path);
      if (deepEqual(before, value)) continue;
      inverse[path] = before;
      next = setPath(next, path, value);
      changed = true;
    }

    if (!changed) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    const parsed = projectSchema.safeParse(next);
    if (!parsed.success) {
      return fail(
        'COMMAND_INVALID_PAYLOAD',
        `The project update is not valid: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`,
        { details: { issues: parsed.error.issues } },
      );
    }

    return ok({
      document: { ...ctx.document, project: parsed.data },
      inverse: [{ type: 'project.update', payload: { changes: inverse } }],
      changes: new ChangeRecorder().project().build(),
    });
  },
});

const themeUpdatePayload = z.object({ changes: propertyChangesSchema }).strict();

export const themeUpdate = defineCommand({
  type: 'theme.update',
  schema: themeUpdatePayload,
  describe: () => 'Edit theme',
  apply: (ctx, payload): Result<CommandOutput> => {
    let next = ctx.document.theme;
    const inverse: Record<string, unknown> = {};
    let changed = false;

    for (const [path, value] of Object.entries(payload.changes)) {
      if (path === 'id' || path === 'schemaVersion') {
        return fail('COMMAND_INVALID_PAYLOAD', `"${path}" is not editable through theme.update.`);
      }
      const before = getPath(next, path);
      if (deepEqual(before, value)) continue;
      inverse[path] = before;
      next = setPath(next, path, value);
      changed = true;
    }

    if (!changed) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    const parsed = themeSchema.safeParse(next);
    if (!parsed.success) {
      return fail(
        'COMMAND_INVALID_PAYLOAD',
        `The theme update is not valid: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`,
        { details: { issues: parsed.error.issues } },
      );
    }

    return ok({
      document: { ...ctx.document, theme: parsed.data },
      inverse: [{ type: 'theme.update', payload: { changes: inverse } }],
      // A token change can restyle every slide, so every slide is dirty.
      changes: new ChangeRecorder()
        .theme()
        .slide(...Object.keys(ctx.document.slides))
        .build(),
    });
  },
});

export const projectHandlers = [projectUpdate, themeUpdate] as unknown as CommandHandler<never>[];
