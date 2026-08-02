import type { SceneNode, SlideData } from '@nexdeck/document-schema';

/**
 * The computed box for one node, in its parent's coordinate space.
 *
 * This is the "Layout Result" stage of the value resolution order. It never
 * writes back into the document: the authored `transform` stays exactly as the
 * user typed it, and the engine's answer lives alongside. That separation is
 * what lets a node be `hug` sized without losing the fallback size it had
 * before, and what lets the inspector show both "you asked for 400" and "the
 * layout gave you 512".
 */
export interface LayoutResult {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** True when the engine, not the authored transform, decided this box. */
  readonly computed: boolean;
  /** Why the size differs from the authored one, for the layout inspector. */
  readonly reason?: 'flex' | 'grid' | 'hug' | 'fill' | 'aspect' | 'clamp';
}

export type LayoutMap = ReadonlyMap<string, LayoutResult>;

/**
 * Measures the natural size of a leaf node's content.
 *
 * Injected rather than assumed, because the engine has to run in three places
 * with different capabilities: the editor (real DOM measurement), the exporter
 * (headless, no DOM) and the test suite (deterministic stubs). When no measurer
 * is supplied, leaves fall back to their authored size — wrong for `hug` text,
 * but predictable and never a crash.
 */
export type MeasureContent = (
  node: SceneNode,
  constraints: { maxWidth?: number; maxHeight?: number },
) => { width: number; height: number } | undefined;

export interface LayoutOptions {
  readonly measure?: MeasureContent;
  /** Slide viewport, used as the root frame's box. */
  readonly viewport: { width: number; height: number };
}

export interface LayoutInput {
  readonly slide: SlideData;
  readonly options: LayoutOptions;
}
