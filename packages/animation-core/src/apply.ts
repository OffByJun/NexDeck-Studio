import type { SceneNode, SlideData } from '@nexdeck/document-schema';
import { setPath } from '@nexdeck/shared';
import { sampleTimeline } from './runtime.js';

/**
 * Animation as a derivation.
 *
 * The third derived layer, after component expansion and layout: sampled values
 * are written into a *copy* of the slide, never into the document. That is what
 * lets the playhead move without dirtying the project, and what guarantees that
 * stopping playback returns to exactly the authored state rather than to
 * wherever the animation happened to stop.
 *
 * Order matters and is fixed: expand components, compute layout, then animate.
 * Animation runs last because it overrides final values — a keyframe on
 * `transform.x` must win over the layout engine, which is precisely why an
 * animated node should not also be inside an auto-layout parent.
 */
export interface AnimatedSlide {
  readonly slide: SlideData;
  /** True when at least one property was overridden at this time. */
  readonly animated: boolean;
}

export function applyAnimation(slide: SlideData, timeMs: number): AnimatedSlide {
  if (!slide.timeline || slide.timeline.tracks.length === 0) {
    return { slide, animated: false };
  }

  const sampled = sampleTimeline(slide.timeline, timeMs);
  const nodeIds = Object.keys(sampled);
  if (nodeIds.length === 0) return { slide, animated: false };

  const nodes: Record<string, SceneNode> = { ...slide.nodes };
  let animated = false;

  for (const nodeId of nodeIds) {
    const node = nodes[nodeId];
    // A track can outlive its target: deleting a node does not delete tracks
    // pointing at it (the validator reports those). Skipping keeps playback
    // working rather than throwing mid-scrub.
    if (!node) continue;

    let next: SceneNode = node;
    for (const [path, value] of Object.entries(sampled[nodeId] as Record<string, unknown>)) {
      if (path === 'id' || path === 'parentId' || path === 'childIds' || path === 'type') continue;
      next = setPath(next, path, value);
    }
    if (next !== node) {
      nodes[nodeId] = next;
      animated = true;
    }
  }

  return animated ? { slide: { ...slide, nodes }, animated: true } : { slide, animated: false };
}

/**
 * Whether a node has any track on this slide, for the timeline UI and for the
 * canvas, which refuses to drag a node whose position is animated.
 */
export function animatedPropertyPaths(slide: SlideData, nodeId: string): string[] {
  if (!slide.timeline) return [];
  return slide.timeline.tracks
    .filter((track) => track.targetNodeId === nodeId && track.enabled)
    .map((track) => track.propertyPath);
}

export function hasAnimation(slide: SlideData): boolean {
  return (slide.timeline?.tracks.length ?? 0) > 0;
}
