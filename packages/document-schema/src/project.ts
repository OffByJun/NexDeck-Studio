import { z } from 'zod';
import { dataSourceSchema } from './data';
import { variableSchema } from './interaction';

/* ------------------------------------------------------------------ *
 * Assets
 * ------------------------------------------------------------------ */

export const assetKindSchema = z.enum([
  'image',
  'svg',
  'video',
  'audio',
  'font',
  'model',
  'hdri',
  'shader',
  'script',
  'json',
  'csv',
  'other',
]);
export type AssetKind = z.infer<typeof assetKindSchema>;

export const assetRecordSchema = z
  .object({
    id: z.string().min(1),
    kind: assetKindSchema,
    /** Path relative to the project folder, always POSIX separators. */
    path: z.string().min(1),
    fileName: z.string().min(1),
    byteSize: z.number().int().min(0).default(0),
    mimeType: z.string().default(''),
    /** Content hash, used for duplicate detection and change detection. */
    hash: z.string().default(''),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    durationMs: z.number().min(0).optional(),
    tags: z.array(z.string()).default([]),
    importedAt: z.number().int().default(0),
    metadata: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();
export type AssetRecord = z.infer<typeof assetRecordSchema>;

/** `manifest.json` — the index of everything under `assets/`. */
export const assetManifestSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    assets: z.record(z.string(), assetRecordSchema).default({}),
  })
  .strict();
export type AssetManifest = z.infer<typeof assetManifestSchema>;

/* ------------------------------------------------------------------ *
 * Project
 * ------------------------------------------------------------------ */

export const projectSettingsSchema = z
  .object({
    autosave: z.boolean().default(true),
    autosaveIntervalMs: z.number().int().min(1000).default(30_000),
    /** How many recovery snapshots to retain before pruning the oldest. */
    recoverySnapshotLimit: z.number().int().min(1).default(10),
    /** Undo depth. Older entries are dropped, never silently merged. */
    historyLimit: z.number().int().min(1).default(500),
    snapToGrid: z.boolean().default(false),
    gridSize: z.number().positive().default(8),
    smartGuides: z.boolean().default(true),
  })
  .strict();
export type ProjectSettings = z.infer<typeof projectSettingsSchema>;

export const DEFAULT_PROJECT_SETTINGS: ProjectSettings = projectSettingsSchema.parse({});

/**
 * `project.json` — the small root record.
 *
 * Deliberately tiny: it holds slide *order* and settings, not slide content, so
 * that editing one slide dirties one slide file and autosave stays incremental
 * even on a 100-slide deck.
 */
export const projectSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string().default(''),
    /** Slide ids in presentation order. The source of truth for ordering. */
    slideOrder: z.array(z.string()).default([]),
    defaultViewport: z
      .object({ width: z.number().positive(), height: z.number().positive() })
      .strict()
      .default({ width: 1920, height: 1080 }),
    themeId: z.string().min(1).default('default'),
    variables: z.array(variableSchema).default([]),
    dataSources: z.array(dataSourceSchema).default([]),
    settings: projectSettingsSchema.default(DEFAULT_PROJECT_SETTINGS),
    createdAt: z.number().int().default(0),
    updatedAt: z.number().int().default(0),
    /** Version of the app that last wrote the project, for diagnostics only. */
    lastWrittenBy: z.string().default(''),
    metadata: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

export type ProjectData = z.infer<typeof projectSchema>;
