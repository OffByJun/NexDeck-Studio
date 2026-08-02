import { z } from 'zod';
import { repeaterSchema } from './data';
import {
  DEFAULT_LAYOUT,
  DEFAULT_STYLE,
  DEFAULT_TRANSFORM,
  layoutSchema,
  styleSchema,
  transformSchema,
} from './primitives';

/* ------------------------------------------------------------------ *
 * Bindings
 * ------------------------------------------------------------------ */

export const dataBindingSchema = z
  .object({
    /** Property on this node that the data drives, e.g. `props.text`. */
    targetPath: z.string().min(1),
    /** Id of a data source declared in `data/`. */
    sourceId: z.string().min(1),
    /** Path inside the source payload, e.g. `rows[0].revenue`. */
    sourcePath: z.string().default(''),
    /** Optional id of a registered transform function. */
    transformId: z.string().optional(),
    /** Value to show while loading or on error. */
    fallback: z.unknown().optional(),
  })
  .strict();
export type DataBinding = z.infer<typeof dataBindingSchema>;

export const componentInstanceSchema = z
  .object({
    /** Id of the master component in `components/`. */
    componentId: z.string().min(1),
    /** Selected variant, e.g. `{ type: 'primary', size: 'md' }`. */
    variant: z.record(z.string(), z.string()).default({}),
    /** Values for the component's declared properties. */
    properties: z.record(z.string(), z.unknown()).default({}),
    /**
     * Per-instance edits keyed by `<childPath>#<propertyPath>`.
     *
     * Overrides are stored separately from the instantiated subtree so that a
     * change to the master can be re-applied without discarding what the user
     * customised on the instance.
     */
    overrides: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();
export type ComponentInstanceData = z.infer<typeof componentInstanceSchema>;

/* ------------------------------------------------------------------ *
 * Base node
 * ------------------------------------------------------------------ */

/**
 * Every node in the document, regardless of type, carries this envelope.
 *
 * Type-specific data lives in `props` and is validated separately against the
 * node type registry, which is what lets a plugin add a node type without
 * touching this schema.
 *
 * `role`/`description`/`tags` are semantic metadata: they are what an AI agent
 * reads to understand "this is the section title" rather than guessing from
 * font size, and what the accessibility checker uses for reading order.
 */
export const baseNodeSchema = z
  .object({
    id: z.string().min(1),
    type: z.string().min(1),
    name: z.string().default(''),
    role: z.string().optional(),
    description: z.string().optional(),
    tags: z.array(z.string()).default([]),

    parentId: z.string().nullable().default(null),
    childIds: z.array(z.string()).default([]),

    visible: z.boolean().default(true),
    locked: z.boolean().default(false),

    transform: transformSchema.default(DEFAULT_TRANSFORM),
    layout: layoutSchema.default(DEFAULT_LAYOUT),
    style: styleSchema.default(DEFAULT_STYLE),

    component: componentInstanceSchema.optional(),
    animationBindings: z.array(z.string()).default([]),
    interactionBindings: z.array(z.string()).default([]),
    dataBindings: z.array(dataBindingSchema).default([]),
    /** Turns this node into one copy per row of a data source. */
    repeater: repeaterSchema.optional(),

    /** Type-specific payload, validated by the node type registry. */
    props: z.record(z.string(), z.unknown()).default({}),
    /** Free-form, never interpreted by the core; plugins namespace their keys. */
    metadata: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

export type SceneNode = z.infer<typeof baseNodeSchema>;

/** A node map keyed by node id. Slides store their nodes flat, not nested. */
export const nodeMapSchema = z.record(z.string(), baseNodeSchema);
export type NodeMap = z.infer<typeof nodeMapSchema>;
