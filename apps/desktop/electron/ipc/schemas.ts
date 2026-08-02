import { z } from 'zod';
import type { ChannelName, ChannelRequests } from './contract';

/**
 * Request validation, main-process only.
 *
 * Kept out of `contract.ts` so the preload bundle never pulls Zod into the
 * sandbox. Every schema is `.strict()`: an unexpected key is a sign the two
 * sides disagree, and silently ignoring it is how a stale renderer ends up
 * writing to a path the new main never checked.
 *
 * `document` payloads are typed `unknown` here on purpose — they are validated
 * as documents by the schema package further down the call, where the error
 * message can name the actual field.
 */

const viewport = z
  .object({ width: z.number().int().positive(), height: z.number().int().positive() })
  .strict();

export const REQUEST_SCHEMAS = {
  'project.create': z
    .object({
      name: z.string().min(1).max(200),
      directory: z.string().min(1).optional(),
      viewport: viewport.optional(),
    })
    .strict(),

  'project.open': z.object({ path: z.string().min(1).optional() }).strict(),

  'project.save': z
    .object({
      path: z.string().min(1),
      document: z.unknown(),
      changes: z.unknown().optional(),
    })
    .strict(),

  'project.saveAs': z
    .object({ document: z.unknown(), suggestedName: z.string().min(1).max(200).optional() })
    .strict(),

  'project.recent': z.object({}).strict(),

  'recovery.snapshot': z
    .object({
      path: z.string().min(1),
      document: z.unknown(),
      reason: z.enum(['autosave', 'manual', 'crash-guard']).default('autosave'),
    })
    .strict(),

  'recovery.list': z.object({ path: z.string().min(1) }).strict(),

  'recovery.restore': z.object({ path: z.string().min(1), fileName: z.string().min(1) }).strict(),

  'recovery.discard': z.object({ path: z.string().min(1) }).strict(),

  'export.html': z
    .object({
      path: z.string().min(1),
      document: z.unknown(),
      options: z.unknown().optional(),
      outputDir: z.string().min(1).optional(),
    })
    .strict(),

  'data.fetch': z
    .object({
      url: z.string().url(),
      headers: z.record(z.string(), z.string()).optional(),
    })
    .strict(),

  'assets.import': z
    .object({
      path: z.string().min(1),
      existing: z.unknown(),
      /** Skips the file dialog; used by tests and by drag-and-drop later. */
      sourcePaths: z.array(z.string().min(1)).optional(),
    })
    .strict(),

  'assets.delete': z.object({ path: z.string().min(1), record: z.unknown() }).strict(),

  'assets.audit': z.object({ path: z.string().min(1), existing: z.unknown() }).strict(),

  'shell.openExternal': z.object({ url: z.string().url() }).strict(),

  'shell.revealInFolder': z.object({ path: z.string().min(1) }).strict(),

  'app.info': z.object({}).strict(),

  'window.confirmClose': z.object({}).strict(),
} satisfies { [K in ChannelName]: z.ZodType<ChannelRequests[K], unknown> };

export type RequestSchemas = typeof REQUEST_SCHEMAS;
