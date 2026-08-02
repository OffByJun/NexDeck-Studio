import { findPreset } from '@nexdeck/animation-core';
import { withSlide } from '@nexdeck/document-core';
import type { AnimationTrack, SlideData, TimelineData } from '@nexdeck/document-schema';
import {
  animationTrackSchema,
  keyframeSchema,
  presentationStepSchema,
  slideTransitionSchema,
  timelineSchema,
} from '@nexdeck/document-schema';
import { createId, deepEqual, fail, ok, type Result } from '@nexdeck/shared';
import { z } from 'zod';
import { ChangeRecorder } from '../changes';
import { defineCommand } from '../registry';
import type { CommandHandler, CommandOutput } from '../types';
import { requireNode, requireSlide } from './helpers';

/**
 * Animation commands.
 *
 * Every one of them keeps two invariants that the evaluator depends on and
 * deliberately does not re-check at sample time:
 *
 *  1. Keyframes on a track are sorted by time.
 *  2. No two keyframes on a track share an id.
 *
 * Enforcing them here — where an edit happens a few times a second — rather
 * than in the sampler — which runs sixty times a second per track — is what
 * keeps scrubbing cheap.
 */

function emptyTimeline(): TimelineData {
  return timelineSchema.parse({ id: createId() });
}

/** Replaces a slide's timeline, creating one if the slide had none. */
function withTimeline(slide: SlideData, timeline: TimelineData): SlideData {
  return { ...slide, timeline };
}

function sortKeyframes(track: AnimationTrack): AnimationTrack {
  const keyframes = [...track.keyframes].sort((a, b) => a.time - b.time);
  return { ...track, keyframes };
}

/* ------------------------------------------------------------------ *
 * animation.setTracks — the workhorse
 * ------------------------------------------------------------------ */

const setTracksPayload = z
  .object({
    slideId: z.string().min(1),
    /** The complete new track list for the slide. */
    tracks: z.array(animationTrackSchema),
    duration: z.number().min(0).optional(),
    loop: z.enum(['none', 'loop', 'ping-pong']).optional(),
    timeScale: z.number().positive().optional(),
  })
  .strict();

/**
 * Replaces the whole track list.
 *
 * Used as the inverse of every other animation command. Storing the previous
 * list wholesale is a little heavier than a surgical inverse, but a timeline is
 * small relative to a slide, and it makes every animation edit undoable without
 * a bespoke inverse per operation — which is exactly the kind of per-command
 * cleverness that eventually gets one case wrong.
 */
export const animationSetTracks = defineCommand({
  type: 'animation.setTracks',
  schema: setTracksPayload,
  describe: () => 'Edit animation',
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;

    for (const track of payload.tracks) {
      if (!slide.nodes[track.targetNodeId]) {
        return fail(
          'NODE_NOT_FOUND',
          `An animation track targets a layer (${track.targetNodeId}) that is not on this slide.`,
        );
      }
      const ids = new Set(track.keyframes.map((k) => k.id));
      if (ids.size !== track.keyframes.length) {
        return fail('COMMAND_INVALID_PAYLOAD', 'A track has two keyframes with the same id.');
      }
    }

    const previous = slide.timeline ?? emptyTimeline();
    const next: TimelineData = {
      ...previous,
      tracks: payload.tracks.map(sortKeyframes),
      ...(payload.duration !== undefined ? { duration: payload.duration } : {}),
      ...(payload.loop !== undefined ? { loop: payload.loop } : {}),
      ...(payload.timeScale !== undefined ? { timeScale: payload.timeScale } : {}),
    };

    if (deepEqual(previous, next)) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    return ok({
      document: withSlide(ctx.document, withTimeline(slide, next)),
      inverse: [
        {
          type: 'animation.setTracks',
          payload: {
            slideId: slide.id,
            tracks: previous.tracks,
            duration: previous.duration,
            loop: previous.loop,
            timeScale: previous.timeScale,
          },
        },
      ],
      changes: new ChangeRecorder().slide(slide.id).build(),
    });
  },
});

/* ------------------------------------------------------------------ *
 * Keyframe editing
 * ------------------------------------------------------------------ */

const setKeyframePayload = z
  .object({
    slideId: z.string().min(1),
    nodeId: z.string().min(1),
    propertyPath: z.string().min(1),
    time: z.number().min(0),
    value: z.unknown(),
    easing: keyframeSchema.shape.easing.optional(),
    /** Collapses a drag of a keyframe into one undo entry. */
    mergeKey: z.string().optional(),
  })
  .strict();

/**
 * Sets a keyframe, creating the track if needed.
 *
 * One command rather than separate add/update commands: from the user's side
 * "put a keyframe here" is one action whether or not something was already
 * there, and splitting it would push that decision into every caller.
 */
export const animationSetKeyframe = defineCommand({
  type: 'animation.setKeyframe',
  schema: setKeyframePayload,
  describe: () => 'Set keyframe',
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;

    const nodeResult = requireNode(slide, payload.nodeId);
    if (!nodeResult.ok) return nodeResult;

    const timeline = slide.timeline ?? emptyTimeline();
    const tracks = [...timeline.tracks];
    const index = tracks.findIndex(
      (t) => t.targetNodeId === payload.nodeId && t.propertyPath === payload.propertyPath,
    );

    const easing = payload.easing ?? 'ease-out';
    const existingTrack = index >= 0 ? tracks[index] : undefined;

    if (!existingTrack) {
      tracks.push(
        animationTrackSchema.parse({
          id: createId(),
          targetNodeId: payload.nodeId,
          propertyPath: payload.propertyPath,
          keyframes: [{ id: createId(), time: payload.time, value: payload.value, easing }],
        }),
      );
    } else {
      const keyframes = [...existingTrack.keyframes];
      const at = keyframes.findIndex((k) => k.time === payload.time);
      if (at >= 0) {
        keyframes[at] = { ...keyframes[at]!, value: payload.value, easing };
      } else {
        keyframes.push(
          keyframeSchema.parse({
            id: createId(),
            time: payload.time,
            value: payload.value,
            easing,
          }),
        );
      }
      tracks[index] = sortKeyframes({ ...existingTrack, keyframes });
    }

    return ok({
      document: withSlide(ctx.document, withTimeline(slide, { ...timeline, tracks })),
      inverse: [
        {
          type: 'animation.setTracks',
          payload: {
            slideId: slide.id,
            tracks: timeline.tracks,
            duration: timeline.duration,
            loop: timeline.loop,
            timeScale: timeline.timeScale,
          },
        },
      ],
      changes: new ChangeRecorder().slide(slide.id).build(),
      ...(payload.mergeKey !== undefined ? { mergeKey: payload.mergeKey } : {}),
    });
  },
});

const removeKeyframePayload = z
  .object({
    slideId: z.string().min(1),
    nodeId: z.string().min(1),
    propertyPath: z.string().min(1),
    keyframeId: z.string().min(1),
  })
  .strict();

export const animationRemoveKeyframe = defineCommand({
  type: 'animation.removeKeyframe',
  schema: removeKeyframePayload,
  describe: () => 'Remove keyframe',
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;
    const timeline = slide.timeline;
    if (!timeline) return fail('COMMAND_FAILED', 'This slide has no animation.');

    const index = timeline.tracks.findIndex(
      (t) => t.targetNodeId === payload.nodeId && t.propertyPath === payload.propertyPath,
    );
    const existing = index >= 0 ? timeline.tracks[index] : undefined;
    if (!existing) return fail('COMMAND_FAILED', 'That property is not animated.');

    const keyframes = existing.keyframes.filter((k) => k.id !== payload.keyframeId);
    if (keyframes.length === existing.keyframes.length) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    // A track with no keyframes animates nothing; leaving it would clutter the
    // timeline with rows that cannot do anything.
    const tracks = [...timeline.tracks];
    if (keyframes.length === 0) tracks.splice(index, 1);
    else tracks[index] = { ...existing, keyframes };

    return ok({
      document: withSlide(ctx.document, withTimeline(slide, { ...timeline, tracks })),
      inverse: [
        {
          type: 'animation.setTracks',
          payload: {
            slideId: slide.id,
            tracks: timeline.tracks,
            duration: timeline.duration,
            loop: timeline.loop,
            timeScale: timeline.timeScale,
          },
        },
      ],
      changes: new ChangeRecorder().slide(slide.id).build(),
    });
  },
});

const moveKeyframePayload = z
  .object({
    slideId: z.string().min(1),
    nodeId: z.string().min(1),
    propertyPath: z.string().min(1),
    keyframeId: z.string().min(1),
    time: z.number().min(0),
    mergeKey: z.string().optional(),
  })
  .strict();

export const animationMoveKeyframe = defineCommand({
  type: 'animation.moveKeyframe',
  schema: moveKeyframePayload,
  describe: () => 'Move keyframe',
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;
    const timeline = slide.timeline;
    if (!timeline) return fail('COMMAND_FAILED', 'This slide has no animation.');

    const index = timeline.tracks.findIndex(
      (t) => t.targetNodeId === payload.nodeId && t.propertyPath === payload.propertyPath,
    );
    const existing = index >= 0 ? timeline.tracks[index] : undefined;
    if (!existing) return fail('COMMAND_FAILED', 'That property is not animated.');

    const keyframes = existing.keyframes.map((k) =>
      k.id === payload.keyframeId ? { ...k, time: payload.time } : k,
    );
    if (deepEqual(keyframes, existing.keyframes)) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    const tracks = [...timeline.tracks];
    tracks[index] = sortKeyframes({ ...existing, keyframes });

    return ok({
      document: withSlide(ctx.document, withTimeline(slide, { ...timeline, tracks })),
      inverse: [
        {
          type: 'animation.setTracks',
          payload: {
            slideId: slide.id,
            tracks: timeline.tracks,
            duration: timeline.duration,
            loop: timeline.loop,
            timeScale: timeline.timeScale,
          },
        },
      ],
      changes: new ChangeRecorder().slide(slide.id).build(),
      mergeKey: payload.mergeKey ?? `animation.moveKeyframe:${payload.keyframeId}`,
    });
  },
});

/* ------------------------------------------------------------------ *
 * animation.applyPreset
 * ------------------------------------------------------------------ */

const applyPresetPayload = z
  .object({
    slideId: z.string().min(1),
    nodeIds: z.array(z.string().min(1)).min(1),
    presetId: z.string().min(1),
    startMs: z.number().min(0).default(0),
    durationMs: z.number().positive().default(500),
    /** Delay added per node, so a group animates in sequence. */
    staggerMs: z.number().min(0).default(0),
  })
  .strict();

export const animationApplyPreset = defineCommand({
  type: 'animation.applyPreset',
  schema: applyPresetPayload,
  describe: (p) => `Animate ${p.nodeIds.length} layer(s)`,
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;

    const preset = findPreset(payload.presetId);
    if (!preset) {
      return fail(
        'COMMAND_INVALID_PAYLOAD',
        `There is no animation preset called "${payload.presetId}".`,
      );
    }

    const timeline = slide.timeline ?? emptyTimeline();
    const built: AnimationTrack[] = [];

    payload.nodeIds.forEach((nodeId, i) => {
      const node = slide.nodes[nodeId];
      if (!node) return;
      built.push(
        ...preset.build({
          nodeId,
          x: node.transform.x,
          y: node.transform.y,
          startMs: payload.startMs + payload.staggerMs * i,
          durationMs: payload.durationMs,
          makeId: createId,
        }),
      );
    });

    if (built.length === 0) {
      return fail('COMMAND_FAILED', 'None of the selected layers are on this slide.');
    }

    // Applying a preset replaces any existing animation on the same properties,
    // rather than layering a second track that would silently win or lose.
    const replaced = new Set(built.map((t) => `${t.targetNodeId}#${t.propertyPath}`));
    const tracks = [
      ...timeline.tracks.filter((t) => !replaced.has(`${t.targetNodeId}#${t.propertyPath}`)),
      ...built.map(sortKeyframes),
    ];

    return ok({
      document: withSlide(ctx.document, withTimeline(slide, { ...timeline, tracks })),
      inverse: [
        {
          type: 'animation.setTracks',
          payload: {
            slideId: slide.id,
            tracks: timeline.tracks,
            duration: timeline.duration,
            loop: timeline.loop,
            timeScale: timeline.timeScale,
          },
        },
      ],
      // The generated ids must not change on redo, or the timeline UI would
      // lose its selection and the inverse would target nothing.
      forward: [
        {
          type: 'animation.setTracks',
          payload: {
            slideId: slide.id,
            tracks,
            duration: timeline.duration,
            loop: timeline.loop,
            timeScale: timeline.timeScale,
          },
        },
      ],
      changes: new ChangeRecorder().slide(slide.id).build(),
    });
  },
});

/* ------------------------------------------------------------------ *
 * Presentation steps and transitions
 * ------------------------------------------------------------------ */

const setStepsPayload = z
  .object({
    slideId: z.string().min(1),
    steps: z.array(presentationStepSchema),
  })
  .strict();

/**
 * Replaces a slide's presentation steps.
 *
 * Steps are separate from the timeline on purpose: the timeline is continuous
 * time, steps are the discrete beats a presenter clicks through. A step is a
 * bookmark into the timeline, so re-timing an animation does not invalidate the
 * steps, and adding a step does not disturb the animation.
 */
export const stepSetAll = defineCommand({
  type: 'step.setAll',
  schema: setStepsPayload,
  describe: () => 'Edit presentation steps',
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;

    const steps = [...payload.steps].sort((a, b) => a.time - b.time);
    if (deepEqual(steps, slide.steps)) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    return ok({
      document: withSlide(ctx.document, { ...slide, steps }),
      inverse: [{ type: 'step.setAll', payload: { slideId: slide.id, steps: slide.steps } }],
      changes: new ChangeRecorder().slide(slide.id).build(),
    });
  },
});

const setTransitionPayload = z
  .object({
    slideId: z.string().min(1),
    transition: slideTransitionSchema.nullable(),
  })
  .strict();

export const slideSetTransition = defineCommand({
  type: 'slide.setTransition',
  schema: setTransitionPayload,
  describe: () => 'Change slide transition',
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;

    const next = payload.transition ?? undefined;
    if (deepEqual(next, slide.transition)) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    return ok({
      document: withSlide(ctx.document, { ...slide, transition: next }),
      inverse: [
        {
          type: 'slide.setTransition',
          payload: { slideId: slide.id, transition: slide.transition ?? null },
        },
      ],
      changes: new ChangeRecorder().slide(slide.id).build(),
    });
  },
});

export const animationHandlers = [
  animationSetTracks,
  animationSetKeyframe,
  animationRemoveKeyframe,
  animationMoveKeyframe,
  animationApplyPreset,
  stepSetAll,
  slideSetTransition,
] as unknown as CommandHandler<never>[];
