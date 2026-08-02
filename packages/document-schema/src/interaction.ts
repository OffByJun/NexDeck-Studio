import { z } from 'zod';

/**
 * Interactions follow a single model: Event -> Conditions -> Actions.
 *
 * Events and actions are open string types validated against a registry, for
 * the same reason node types are: a plugin must be able to contribute a new
 * trigger or a new action without a schema migration.
 */

export const interactionEventSchema = z
  .object({
    type: z.string().min(1),
    /** Event-specific configuration, e.g. `{ key: 'ArrowRight' }`. */
    config: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();
export type InteractionEvent = z.infer<typeof interactionEventSchema>;

export const comparisonOperatorSchema = z.enum([
  'eq',
  'neq',
  'gt',
  'gte',
  'lt',
  'lte',
  'contains',
  'in',
  'exists',
]);

export type ConditionNode =
  | {
      kind: 'compare';
      left: string;
      operator: z.infer<typeof comparisonOperatorSchema>;
      right: unknown;
    }
  | { kind: 'and'; children: ConditionNode[] }
  | { kind: 'or'; children: ConditionNode[] }
  | { kind: 'not'; child: ConditionNode };

export const conditionSchema: z.ZodType<ConditionNode> = z.lazy(() =>
  z.union([
    z
      .object({
        kind: z.literal('compare'),
        /** Expression path into the state bag, e.g. `vars.score`. */
        left: z.string().min(1),
        operator: comparisonOperatorSchema,
        right: z.unknown(),
      })
      .strict(),
    z.object({ kind: z.literal('and'), children: z.array(conditionSchema) }).strict(),
    z.object({ kind: z.literal('or'), children: z.array(conditionSchema) }).strict(),
    z.object({ kind: z.literal('not'), child: conditionSchema }).strict(),
  ]),
);

export const interactionActionSchema = z
  .object({
    id: z.string().min(1),
    type: z.string().min(1),
    params: z.record(z.string(), z.unknown()).default({}),
    /** Delay before this action runs, in ms. */
    delayMs: z.number().min(0).default(0),
  })
  .strict();
export type InteractionAction = z.infer<typeof interactionActionSchema>;

export const interactionSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().default(''),
    enabled: z.boolean().default(true),
    /** Node the event is attached to; null means the slide itself. */
    targetNodeId: z.string().nullable().default(null),
    event: interactionEventSchema,
    condition: conditionSchema.optional(),
    actions: z.array(interactionActionSchema).default([]),
  })
  .strict();
export type InteractionData = z.infer<typeof interactionSchema>;

export const variableSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    scope: z.enum(['project', 'slide', 'component']).default('project'),
    valueType: z.enum(['string', 'number', 'boolean', 'json']).default('string'),
    initialValue: z.unknown(),
  })
  .strict();
export type VariableData = z.infer<typeof variableSchema>;
