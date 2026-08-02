import { z } from 'zod';

/**
 * Data sources.
 *
 * A source is a *declaration* plus an optional snapshot of what it last
 * returned. The snapshot is what makes a deck presentable on a plane: a REST
 * source that cannot be reached falls back to the data it had, rather than
 * rendering empty in front of an audience. It is also why the snapshot lives in
 * the project rather than in a cache directory — it has to travel with the deck
 * and land in the export.
 */

export const dataSourceKindSchema = z.enum(['inline', 'csv', 'asset', 'rest']);
export type DataSourceKind = z.infer<typeof dataSourceKindSchema>;

export const dataSourceSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    kind: dataSourceKindSchema,

    /** `inline`: the data itself. `csv`: the CSV text. */
    content: z.string().default(''),
    /** `asset`: an id in the asset manifest. */
    assetId: z.string().optional(),
    /** `rest`: the endpoint. Only http(s) is ever fetched. */
    url: z.string().optional(),
    /** `rest`: headers to send. Secrets do not belong here — this file is shared. */
    headers: z.record(z.string(), z.string()).default({}),
    /** `rest`: refetch interval in ms; 0 means only on demand. */
    refreshMs: z.number().min(0).default(0),

    /**
     * The last successful payload, stored so the deck works offline and so the
     * export has something to bake in.
     */
    snapshot: z.unknown().optional(),
    snapshotAt: z.number().int().default(0),

    metadata: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

export type DataSourceData = z.infer<typeof dataSourceSchema>;

/**
 * A repeater turns one node into many, one per row of a data source.
 *
 * Modelled on the node rather than as a separate node type so that *any* node —
 * a card, a component instance, a group — can repeat without being rebuilt as
 * something else. The copies are a derivation, exactly like component
 * expansion, and are never written to the file.
 */
export const repeaterSchema = z
  .object({
    sourceId: z.string().min(1),
    /** Path to the array inside the source payload, e.g. `rows` or `data.items`. */
    path: z.string().default(''),
    /** Cap on how many copies are produced; 0 means all of them. */
    limit: z.number().int().min(0).default(0),
    /** Gap between copies, in slide units. */
    gap: z.number().min(0).default(16),
    direction: z.enum(['row', 'column']).default('column'),
  })
  .strict();

export type RepeaterData = z.infer<typeof repeaterSchema>;
