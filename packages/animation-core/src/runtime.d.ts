import type { AnimationTrack, Easing, SlideData, TimelineData } from '@nexdeck/document-schema';

/**
 * Types for the plain-JavaScript evaluator.
 *
 * The implementation is JavaScript so that its source can be inlined verbatim
 * into the exported player; this declaration gives the editor and the tests the
 * same type safety they would have had from a `.ts` file.
 */

export declare function cubicBezier(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  t: number,
): number;

export declare function springEase(
  t: number,
  stiffness: number,
  damping: number,
  mass: number,
): number;

export declare function applyEasing(t: number, easing: Easing | undefined): number;

export declare function parseColor(value: unknown): [number, number, number, number] | null;
export declare function formatColor(rgba: readonly number[]): string;

export declare function interpolate(from: unknown, to: unknown, t: number): unknown;

export declare function sampleTrack(track: AnimationTrack, timeMs: number): unknown;

/** `{ nodeId: { propertyPath: value } }` at the given time. */
export declare function sampleTimeline(
  timeline: TimelineData | undefined,
  timeMs: number,
): Record<string, Record<string, unknown>>;

export declare function timelineDuration(timeline: TimelineData): number;
export declare function resolveTime(timeline: TimelineData, timeMs: number): number;
export declare function stepTime(slide: Pick<SlideData, 'steps'>, stepIndex: number): number;

export declare const NexDeckAnimation: {
  applyEasing: typeof applyEasing;
  cubicBezier: typeof cubicBezier;
  springEase: typeof springEase;
  parseColor: typeof parseColor;
  formatColor: typeof formatColor;
  interpolate: typeof interpolate;
  sampleTrack: typeof sampleTrack;
  sampleTimeline: typeof sampleTimeline;
  timelineDuration: typeof timelineDuration;
  resolveTime: typeof resolveTime;
  stepTime: typeof stepTime;
};
