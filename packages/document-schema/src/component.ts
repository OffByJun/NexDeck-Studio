import { z } from 'zod';
import { baseNodeSchema } from './node';

/**
 * A master component: a reusable subtree plus a declared API.
 *
 * The master owns the structure; an instance node (see `componentInstanceSchema`)
 * owns a variant selection, property values and a sparse override map. Keeping
 * overrides sparse — rather than copying the expanded subtree into the instance —
 * is what lets a master edit propagate while user customisations survive.
 */

export const componentPropertyTypeSchema = z.enum([
  'text',
  'number',
  'boolean',
  'color',
  'image',
  'node-slot',
]);

export const componentPropertySchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    type: componentPropertyTypeSchema,
    defaultValue: z.unknown(),
    description: z.string().default(''),
  })
  .strict();
export type ComponentProperty = z.infer<typeof componentPropertySchema>;

/**
 * A variant axis, e.g. `size` with values `sm | md | lg`.
 *
 * Variants are stored as axes rather than as a flat list of combinations so
 * that adding a value to one axis does not require authoring every product of
 * the others.
 */
export const variantAxisSchema = z
  .object({
    name: z.string().min(1),
    values: z.array(z.string().min(1)).min(1),
    defaultValue: z.string().min(1),
  })
  .strict();
export type VariantAxis = z.infer<typeof variantAxisSchema>;

/** Property overrides applied when a specific variant combination is selected. */
export const variantOverrideSchema = z
  .object({
    /** e.g. `{ size: 'lg', type: 'primary' }`; a partial match applies broadly. */
    match: z.record(z.string(), z.string()),
    /** `<nodeId>#<propertyPath>` -> value. */
    values: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

export const componentDefinitionSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string().default(''),
    /** Grouping shown in the component browser. */
    group: z.string().default('Components'),

    rootId: z.string().min(1),
    nodes: z.record(z.string(), baseNodeSchema),

    properties: z.array(componentPropertySchema).default([]),
    variantAxes: z.array(variantAxisSchema).default([]),
    variantOverrides: z.array(variantOverrideSchema).default([]),

    metadata: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

export type ComponentDefinition = z.infer<typeof componentDefinitionSchema>;
