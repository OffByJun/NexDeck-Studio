import {
  createNode,
  createSlide,
  type AnimationTrack,
  type TimelineData,
} from '@nexdeck/document-schema';
import { insertNode } from '@nexdeck/document-core';
import { unwrap } from '@nexdeck/shared';
import { describe, expect, it } from 'vitest';
import { applyAnimation } from './apply';
import {
  applyEasing,
  cubicBezier,
  interpolate,
  parseColor,
  resolveTime,
  sampleTimeline,
  sampleTrack,
  timelineDuration,
} from './runtime.js';

function track(overrides: Partial<AnimationTrack> = {}): AnimationTrack {
  return {
    id: 't1',
    targetNodeId: 'node-1',
    propertyPath: 'transform.x',
    blendMode: 'replace',
    enabled: true,
    keyframes: [
      { id: 'k1', time: 0, value: 0, easing: 'linear', relative: false },
      { id: 'k2', time: 1000, value: 100, easing: 'linear', relative: false },
    ],
    ...overrides,
  };
}

function timeline(tracks: AnimationTrack[], overrides: Partial<TimelineData> = {}): TimelineData {
  return {
    id: 'tl',
    name: 'Timeline',
    duration: 0,
    tracks,
    loop: 'none',
    timeScale: 1,
    markers: [],
    ...overrides,
  };
}

describe('easing', () => {
  it('is an identity at the endpoints', () => {
    expect(applyEasing(0, 'ease-in-out')).toBe(0);
    expect(applyEasing(1, 'ease-in-out')).toBe(1);
  });

  it('linear passes progress straight through', () => {
    expect(applyEasing(0.37, 'linear')).toBeCloseTo(0.37, 5);
  });

  it('ease-out is ahead of linear in the first half', () => {
    expect(applyEasing(0.25, 'ease-out')).toBeGreaterThan(0.25);
  });

  it('ease-in is behind linear in the first half', () => {
    expect(applyEasing(0.25, 'ease-in')).toBeLessThan(0.25);
  });

  it('solves a custom cubic bezier', () => {
    // A linear curve expressed as a bezier must round-trip to linear.
    expect(cubicBezier(0, 0, 1, 1, 0.42)).toBeCloseTo(0.42, 4);
  });

  it('a spring overshoots and settles', () => {
    const values = [0.2, 0.4, 0.6, 0.8].map((t) =>
      applyEasing(t, { kind: 'spring', stiffness: 220, damping: 12, mass: 1 }),
    );
    expect(Math.max(...values)).toBeGreaterThan(1);
    expect(applyEasing(1, { kind: 'spring', stiffness: 220, damping: 12, mass: 1 })).toBe(1);
  });

  it('hold keeps the previous value for the whole segment', () => {
    expect(applyEasing(0.99, 'hold')).toBe(0);
  });

  it('steps quantises progress', () => {
    const easing = { kind: 'steps', count: 4, position: 'end' } as const;
    expect(applyEasing(0.6, easing)).toBeCloseTo(0.5, 5);
  });

  it('is deterministic — the same input always gives the same output', () => {
    const easing = { kind: 'spring', stiffness: 170, damping: 26, mass: 1 } as const;
    expect(applyEasing(0.5, easing)).toBe(applyEasing(0.5, easing));
  });
});

describe('interpolate', () => {
  it('blends numbers', () => {
    expect(interpolate(0, 100, 0.25)).toBe(25);
  });

  it('blends hex colours through rgb', () => {
    expect(interpolate('#000000', '#ffffff', 0.5)).toBe('rgb(128, 128, 128)');
  });

  it('expands short hex', () => {
    expect(parseColor('#f00')).toEqual([255, 0, 0, 1]);
  });

  it('preserves alpha', () => {
    expect(interpolate('rgba(0,0,0,0)', 'rgba(0,0,0,1)', 0.5)).toBe('rgba(0, 0, 0, 0.5)');
  });

  it('blends arrays element-wise', () => {
    expect(interpolate([0, 10], [10, 20], 0.5)).toEqual([5, 15]);
  });

  it('blends object properties', () => {
    expect(interpolate({ x: 0, y: 0 }, { x: 10, y: 20 }, 0.5)).toEqual({ x: 5, y: 10 });
  });

  it('snaps values that have no midpoint', () => {
    expect(interpolate('left', 'right', 0.4)).toBe('left');
    expect(interpolate('left', 'right', 0.6)).toBe('right');
  });
});

describe('sampleTrack', () => {
  it('interpolates between keyframes', () => {
    expect(sampleTrack(track(), 500)).toBe(50);
  });

  it('clamps before the first keyframe rather than extrapolating', () => {
    const late = track({
      keyframes: [
        { id: 'k1', time: 2000, value: 10, easing: 'linear', relative: false },
        { id: 'k2', time: 3000, value: 20, easing: 'linear', relative: false },
      ],
    });
    expect(sampleTrack(late, 0)).toBe(10);
  });

  it('holds the last value after the end', () => {
    expect(sampleTrack(track(), 99_999)).toBe(100);
  });

  it('treats two keyframes at the same time as a hard cut', () => {
    const cut = track({
      keyframes: [
        { id: 'k1', time: 500, value: 0, easing: 'linear', relative: false },
        { id: 'k2', time: 500, value: 100, easing: 'linear', relative: false },
      ],
    });
    expect(sampleTrack(cut, 500)).toBe(100);
  });

  it('returns the single value for a one-keyframe track', () => {
    const single = track({
      keyframes: [{ id: 'k1', time: 0, value: 42, easing: 'linear', relative: false }],
    });
    expect(sampleTrack(single, 12_345)).toBe(42);
  });
});

describe('timelines', () => {
  it('derives duration from the last keyframe when unset', () => {
    expect(timelineDuration(timeline([track()]))).toBe(1000);
  });

  it('an explicit duration wins', () => {
    expect(timelineDuration(timeline([track()], { duration: 3000 }))).toBe(3000);
  });

  it('clamps time when not looping', () => {
    expect(resolveTime(timeline([track()]), 5000)).toBe(1000);
  });

  it('wraps time when looping', () => {
    expect(resolveTime(timeline([track()], { loop: 'loop' }), 2500)).toBe(500);
  });

  it('reverses on alternate cycles when ping-ponging', () => {
    const tl = timeline([track()], { loop: 'ping-pong' });
    expect(resolveTime(tl, 500)).toBe(500);
    expect(resolveTime(tl, 1500)).toBe(500);
  });

  it('applies the time scale', () => {
    expect(resolveTime(timeline([track()], { timeScale: 2 }), 250)).toBe(500);
  });

  it('groups sampled values by node', () => {
    const sampled = sampleTimeline(
      timeline([track(), track({ id: 't2', propertyPath: 'style.opacity' })]),
      500,
    );
    expect(sampled['node-1']).toEqual({ 'transform.x': 50, 'style.opacity': 50 });
  });

  it('skips disabled tracks', () => {
    expect(sampleTimeline(timeline([track({ enabled: false })]), 500)).toEqual({});
  });

  it('lets a later track win on the same property', () => {
    const sampled = sampleTimeline(
      timeline([
        track(),
        track({
          id: 't2',
          keyframes: [{ id: 'k', time: 0, value: 999, easing: 'linear', relative: false }],
        }),
      ]),
      500,
    );
    expect(sampled['node-1']?.['transform.x']).toBe(999);
  });
});

describe('applyAnimation', () => {
  function slideWithNode() {
    let slide = createSlide({ viewport: { width: 1000, height: 600 } });
    const node = createNode({ type: 'shape', id: 'node-1' });
    slide = unwrap(insertNode(slide, node, slide.rootId));
    return slide;
  }

  it('writes sampled values into a derived slide only', () => {
    const authored = { ...slideWithNode(), timeline: timeline([track()]) };
    const result = applyAnimation(authored, 500);

    expect(result.slide.nodes['node-1']?.transform.x).toBe(50);
    // The authored document must be untouched, or scrubbing would dirty it.
    expect(authored.nodes['node-1']?.transform.x).toBe(0);
    expect(result.animated).toBe(true);
  });

  it('returns the same slide object when there is nothing to animate', () => {
    const slide = slideWithNode();
    expect(applyAnimation(slide, 500).slide).toBe(slide);
  });

  it('ignores a track pointing at a deleted node instead of throwing', () => {
    const authored = {
      ...slideWithNode(),
      timeline: timeline([track({ targetNodeId: 'never-existed' })]),
    };
    expect(() => applyAnimation(authored, 500)).not.toThrow();
    expect(applyAnimation(authored, 500).animated).toBe(false);
  });

  it('refuses to animate identity or hierarchy fields', () => {
    const authored = {
      ...slideWithNode(),
      timeline: timeline([track({ propertyPath: 'parentId' })]),
    };
    const result = applyAnimation(authored, 500);
    expect(result.slide.nodes['node-1']?.parentId).toBe(authored.rootId);
  });

  it('returns the authored values at time 0 for a track starting there', () => {
    const authored = { ...slideWithNode(), timeline: timeline([track()]) };
    expect(applyAnimation(authored, 0).slide.nodes['node-1']?.transform.x).toBe(0);
  });
});
