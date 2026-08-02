import type { AnimationTrack, Easing, KeyframeData } from '@nexdeck/document-schema';

/**
 * Animation presets.
 *
 * A preset is a *function that produces tracks*, not a special animation type.
 * Once applied it is ordinary keyframe data the user can edit, delete or
 * re-time — there is no "preset object" that behaves differently from something
 * hand-authored, and nothing to un-apply.
 */

export interface PresetContext {
  readonly nodeId: string;
  /** Where the node currently sits, so a slide-in knows where to end. */
  readonly x: number;
  readonly y: number;
  readonly startMs: number;
  readonly durationMs: number;
  readonly makeId: () => string;
}

export interface AnimationPreset {
  readonly id: string;
  readonly label: string;
  readonly group: 'entrance' | 'emphasis' | 'exit';
  readonly description: string;
  readonly build: (ctx: PresetContext) => AnimationTrack[];
}

function key(id: string, time: number, value: unknown, easing: Easing = 'ease-out'): KeyframeData {
  return { id, time, value, easing, relative: false };
}

function track(
  ctx: PresetContext,
  propertyPath: string,
  keyframes: KeyframeData[],
): AnimationTrack {
  return {
    id: ctx.makeId(),
    targetNodeId: ctx.nodeId,
    propertyPath,
    keyframes,
    blendMode: 'replace',
    enabled: true,
  };
}

export const ANIMATION_PRESETS: readonly AnimationPreset[] = [
  {
    id: 'fade-in',
    label: 'Fade in',
    group: 'entrance',
    description: 'Opacity from 0 to its current value.',
    build: (ctx) => [
      track(ctx, 'style.opacity', [
        key(ctx.makeId(), ctx.startMs, 0),
        key(ctx.makeId(), ctx.startMs + ctx.durationMs, 1),
      ]),
    ],
  },
  {
    id: 'slide-up',
    label: 'Slide up',
    group: 'entrance',
    description: 'Rises 60px into place while fading in.',
    build: (ctx) => [
      track(ctx, 'transform.y', [
        key(ctx.makeId(), ctx.startMs, ctx.y + 60),
        key(ctx.makeId(), ctx.startMs + ctx.durationMs, ctx.y),
      ]),
      track(ctx, 'style.opacity', [
        key(ctx.makeId(), ctx.startMs, 0),
        key(ctx.makeId(), ctx.startMs + ctx.durationMs, 1),
      ]),
    ],
  },
  {
    id: 'slide-in-left',
    label: 'Slide in from left',
    group: 'entrance',
    description: 'Enters from 120px to the left.',
    build: (ctx) => [
      track(ctx, 'transform.x', [
        key(ctx.makeId(), ctx.startMs, ctx.x - 120),
        key(ctx.makeId(), ctx.startMs + ctx.durationMs, ctx.x),
      ]),
      track(ctx, 'style.opacity', [
        key(ctx.makeId(), ctx.startMs, 0),
        key(ctx.makeId(), ctx.startMs + ctx.durationMs, 1),
      ]),
    ],
  },
  {
    id: 'pop-in',
    label: 'Pop in',
    group: 'entrance',
    description: 'Scales up from 80% with a spring.',
    build: (ctx) => {
      const spring: Easing = { kind: 'spring', stiffness: 220, damping: 18, mass: 1 };
      return [
        track(ctx, 'transform.scaleX', [
          key(ctx.makeId(), ctx.startMs, 0.8, spring),
          key(ctx.makeId(), ctx.startMs + ctx.durationMs, 1),
        ]),
        track(ctx, 'transform.scaleY', [
          key(ctx.makeId(), ctx.startMs, 0.8, spring),
          key(ctx.makeId(), ctx.startMs + ctx.durationMs, 1),
        ]),
        track(ctx, 'style.opacity', [
          key(ctx.makeId(), ctx.startMs, 0),
          key(ctx.makeId(), ctx.startMs + ctx.durationMs * 0.6, 1),
        ]),
      ];
    },
  },
  {
    id: 'pulse',
    label: 'Pulse',
    group: 'emphasis',
    description: 'Scales up and back once.',
    build: (ctx) => {
      const mid = ctx.startMs + ctx.durationMs / 2;
      const end = ctx.startMs + ctx.durationMs;
      return [
        track(ctx, 'transform.scaleX', [
          key(ctx.makeId(), ctx.startMs, 1, 'ease-in-out'),
          key(ctx.makeId(), mid, 1.08, 'ease-in-out'),
          key(ctx.makeId(), end, 1),
        ]),
        track(ctx, 'transform.scaleY', [
          key(ctx.makeId(), ctx.startMs, 1, 'ease-in-out'),
          key(ctx.makeId(), mid, 1.08, 'ease-in-out'),
          key(ctx.makeId(), end, 1),
        ]),
      ];
    },
  },
  {
    id: 'fade-out',
    label: 'Fade out',
    group: 'exit',
    description: 'Opacity to 0.',
    build: (ctx) => [
      track(ctx, 'style.opacity', [
        key(ctx.makeId(), ctx.startMs, 1, 'ease-in'),
        key(ctx.makeId(), ctx.startMs + ctx.durationMs, 0),
      ]),
    ],
  },
];

export function findPreset(id: string): AnimationPreset | undefined {
  return ANIMATION_PRESETS.find((preset) => preset.id === id);
}
