import { z } from 'zod';

/**
 * Animation is stored as data, never as a CSS string or a library-specific
 * config object.
 *
 * The runtime (Web Animations API today, something else tomorrow) is a consumer
 * of this schema; if the document format encoded GSAP or Motion syntax, then
 * changing the runtime would be a file-format migration, and the exporters
 * could not produce a self-contained HTML player without shipping the authoring
 * library.
 */

export const easingSchema = z.union([
  z.enum([
    'linear',
    'ease',
    'ease-in',
    'ease-out',
    'ease-in-out',
    'step-start',
    'step-end',
    'hold',
  ]),
  z
    .object({
      kind: z.literal('cubic-bezier'),
      /** x1, y1, x2, y2 */
      points: z.tuple([z.number(), z.number(), z.number(), z.number()]),
    })
    .strict(),
  z
    .object({
      kind: z.literal('spring'),
      stiffness: z.number().positive().default(170),
      damping: z.number().positive().default(26),
      mass: z.number().positive().default(1),
    })
    .strict(),
  z
    .object({
      kind: z.literal('steps'),
      count: z.number().int().positive(),
      position: z.enum(['start', 'end']).default('end'),
    })
    .strict(),
]);
export type Easing = z.infer<typeof easingSchema>;

export const keyframeSchema = z
  .object({
    id: z.string().min(1),
    /** Milliseconds from the start of the owning timeline. */
    time: z.number().min(0),
    /** Target value; type depends on the property the track addresses. */
    value: z.unknown(),
    /** Easing applied on the segment *leaving* this keyframe. */
    easing: easingSchema.default('ease-out'),
    /** When true, `value` is added to the node's base value instead of replacing it. */
    relative: z.boolean().default(false),
  })
  .strict();
export type KeyframeData = z.infer<typeof keyframeSchema>;

export const animationTrackSchema = z
  .object({
    id: z.string().min(1),
    targetNodeId: z.string().min(1),
    /** Dotted path into the node, e.g. `transform.x` or `style.opacity`. */
    propertyPath: z.string().min(1),
    keyframes: z.array(keyframeSchema).default([]),
    blendMode: z.enum(['replace', 'add', 'multiply']).default('replace'),
    enabled: z.boolean().default(true),
  })
  .strict();
export type AnimationTrack = z.infer<typeof animationTrackSchema>;

export const timelineSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().default('Timeline'),
    /** Total length in ms; 0 means "derive from the last keyframe". */
    duration: z.number().min(0).default(0),
    tracks: z.array(animationTrackSchema).default([]),
    loop: z.enum(['none', 'loop', 'ping-pong']).default('none'),
    timeScale: z.number().positive().default(1),
    /** Named time markers used by the timeline UI and by `goToStep` actions. */
    markers: z
      .array(z.object({ id: z.string(), time: z.number().min(0), label: z.string() }).strict())
      .default([]),
  })
  .strict();
export type TimelineData = z.infer<typeof timelineSchema>;

/**
 * A presentation step.
 *
 * Steps are deliberately separate from the slide timeline: the timeline is
 * continuous time, while steps are discrete beats the presenter advances
 * through. A step points at a time range of the slide timeline plus optional
 * one-off state changes.
 */
export const presentationStepSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().default(''),
    /** Timeline position (ms) this step settles on. */
    time: z.number().min(0).default(0),
    /** Advance automatically after this many ms; null means "wait for input". */
    autoAdvanceMs: z.number().min(0).nullable().default(null),
    notes: z.string().default(''),
  })
  .strict();
export type PresentationStep = z.infer<typeof presentationStepSchema>;

export const slideTransitionSchema = z
  .object({
    kind: z
      .enum([
        'none',
        'fade',
        'slide',
        'push',
        'zoom',
        'morph',
        'blur-dissolve',
        'mask-wipe',
        'custom',
      ])
      .default('fade'),
    durationMs: z.number().min(0).default(400),
    easing: easingSchema.default('ease-in-out'),
    direction: z.enum(['left', 'right', 'up', 'down']).default('left'),
    /** Id of a registered custom transition when `kind === 'custom'`. */
    customId: z.string().optional(),
  })
  .strict();
export type SlideTransition = z.infer<typeof slideTransitionSchema>;
