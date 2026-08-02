import { z } from 'zod';
import { presentationStepSchema, slideTransitionSchema, timelineSchema } from './animation';
import { interactionSchema } from './interaction';
import { baseNodeSchema } from './node';
import { paintSchema } from './primitives';

/**
 * One slide, stored as one file under `slides/`.
 *
 * Nodes are kept in a flat map keyed by id with an explicit `rootId`, rather
 * than as a nested tree. Flat storage makes reparenting a local edit instead of
 * a subtree move, keeps command payloads small, and means a diff of a slide
 * file reads as "these three nodes changed".
 */
export const slideSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    id: z.string().min(1),
    name: z.string().default('Untitled slide'),
    /** Stable, human-readable file stem; not identity. */
    slug: z.string().default(''),

    rootId: z.string().min(1),
    nodes: z.record(z.string(), baseNodeSchema),

    background: z.array(paintSchema).default([]),
    /** Overrides the project viewport for this slide only. */
    viewport: z
      .object({ width: z.number().positive(), height: z.number().positive() })
      .strict()
      .optional(),

    timeline: timelineSchema.optional(),
    steps: z.array(presentationStepSchema).default([]),
    transition: slideTransitionSchema.optional(),
    interactions: z.array(interactionSchema).default([]),

    speakerNotes: z.string().default(''),
    /** Rough time budget for this slide, in seconds; drives the presenter timer. */
    estimatedSeconds: z.number().min(0).default(0),

    tags: z.array(z.string()).default([]),
    metadata: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

export type SlideData = z.infer<typeof slideSchema>;
