import { insertNode, replaceNodes } from '@nexdeck/document-core';
import {
  createNode,
  createSlide,
  DEFAULT_LAYOUT,
  DEFAULT_TRANSFORM,
  type LayoutData,
  type SceneNode,
  type SlideData,
  type TransformData,
} from '@nexdeck/document-schema';
import { unwrap } from '@nexdeck/shared';
import { describe, expect, it } from 'vitest';
import { computeLayout } from './compute';
import { deriveLayout, isPositionManaged } from './derive';
import { parseTrackList, resolveTracks } from './tracks';

const VIEWPORT = { width: 1000, height: 600 };

function frame(
  overrides: Partial<LayoutData> = {},
  transform: Partial<TransformData> = {},
): SceneNode {
  return createNode({
    type: 'frame',
    layout: { ...DEFAULT_LAYOUT, ...overrides },
    transform: { ...DEFAULT_TRANSFORM, width: 100, height: 100, ...transform },
  });
}

/** Root > container, with `children` inside the container. */
function build(
  containerLayout: Partial<LayoutData>,
  children: { width: number; height: number; layout?: Partial<LayoutData> }[],
  containerBox = { x: 0, y: 0, width: 600, height: 400 },
): { slide: SlideData; containerId: string; childIds: string[] } {
  let slide = createSlide({ viewport: VIEWPORT });
  const container = frame(containerLayout, containerBox);
  slide = unwrap(insertNode(slide, container, slide.rootId));

  const childIds: string[] = [];
  for (const spec of children) {
    const child = frame(spec.layout ?? {}, { width: spec.width, height: spec.height });
    slide = unwrap(insertNode(slide, child, container.id));
    childIds.push(child.id);
  }
  return { slide, containerId: container.id, childIds };
}

describe('track parsing', () => {
  it('parses fixed, fractional and auto tracks', () => {
    expect(parseTrackList('100px 1fr auto', 500)).toEqual([
      { kind: 'fixed', value: 100 },
      { kind: 'fraction', value: 1 },
      { kind: 'auto', value: 0 },
    ]);
  });

  it('resolves percentages against the container', () => {
    expect(parseTrackList('50%', 400)).toEqual([{ kind: 'fixed', value: 200 }]);
  });

  it('expands repeat()', () => {
    expect(parseTrackList('repeat(3, 1fr)', 300)).toHaveLength(3);
  });

  it('degrades an unparseable track to auto instead of throwing', () => {
    expect(parseTrackList('minmax(10px, 1fr)', 300)[0]?.kind).toBe('auto');
  });

  it('splits leftover space between fr tracks in proportion', () => {
    const tracks = parseTrackList('100px 1fr 3fr', 500);
    expect(resolveTracks(tracks, 500, 0)).toEqual([100, 100, 300]);
  });

  it('never produces negative sizes when tracks overflow', () => {
    const tracks = parseTrackList('400px 400px 1fr', 500);
    expect(resolveTracks(tracks, 500, 0)).toEqual([400, 400, 0]);
  });
});

describe('absolute layout', () => {
  it('leaves authored positions and sizes alone', () => {
    const { slide, childIds } = build({ mode: 'absolute' }, [{ width: 120, height: 60 }]);
    const child = slide.nodes[childIds[0]!]!;
    const updated = replaceNodes(slide, [
      { ...child, transform: { ...child.transform, x: 37, y: 91 } },
    ]);

    const layout = computeLayout(updated, { viewport: VIEWPORT });
    expect(layout.get(childIds[0]!)).toMatchObject({ x: 37, y: 91, width: 120, height: 60 });
  });

  it('sizes the root frame to the viewport', () => {
    const { slide } = build({}, []);
    const layout = computeLayout(slide, { viewport: VIEWPORT });
    expect(layout.get(slide.rootId)).toMatchObject({ width: 1000, height: 600 });
  });
});

describe('flex layout', () => {
  it('lays children out in a row with gaps', () => {
    const { slide, childIds } = build({ mode: 'flex', direction: 'row', gap: 20 }, [
      { width: 100, height: 50 },
      { width: 200, height: 50 },
      { width: 100, height: 50 },
    ]);
    const layout = computeLayout(slide, { viewport: VIEWPORT });

    expect(layout.get(childIds[0]!)?.x).toBe(0);
    expect(layout.get(childIds[1]!)?.x).toBe(120);
    expect(layout.get(childIds[2]!)?.x).toBe(340);
  });

  it('honours padding as the content origin', () => {
    const { slide, childIds } = build(
      { mode: 'flex', direction: 'row', padding: { top: 10, right: 0, bottom: 0, left: 30 } },
      [{ width: 100, height: 50 }],
    );
    const layout = computeLayout(slide, { viewport: VIEWPORT });
    expect(layout.get(childIds[0]!)).toMatchObject({ x: 30, y: 10 });
  });

  it('gives a fill child the remaining space', () => {
    const { slide, childIds } = build({ mode: 'flex', direction: 'row', gap: 10 }, [
      { width: 100, height: 50 },
      { width: 0, height: 50, layout: { widthMode: 'fill' } },
      { width: 100, height: 50 },
    ]);
    const layout = computeLayout(slide, { viewport: VIEWPORT });
    // 600 container - 100 - 100 - 2 gaps of 10 = 380
    expect(layout.get(childIds[1]!)?.width).toBe(380);
  });

  it('splits leftover space between grow factors', () => {
    const { slide, childIds } = build({ mode: 'flex', direction: 'row' }, [
      { width: 0, height: 50, layout: { grow: 1 } },
      { width: 0, height: 50, layout: { grow: 3 } },
    ]);
    const layout = computeLayout(slide, { viewport: VIEWPORT });
    expect(layout.get(childIds[0]!)?.width).toBe(150);
    expect(layout.get(childIds[1]!)?.width).toBe(450);
  });

  it('centres children when justifyContent is center', () => {
    const { slide, childIds } = build(
      { mode: 'flex', direction: 'row', justifyContent: 'center' },
      [{ width: 200, height: 50 }],
    );
    const layout = computeLayout(slide, { viewport: VIEWPORT });
    expect(layout.get(childIds[0]!)?.x).toBe(200); // (600 - 200) / 2
  });

  it('spreads children with space-between', () => {
    const { slide, childIds } = build(
      { mode: 'flex', direction: 'row', justifyContent: 'space-between' },
      [
        { width: 100, height: 50 },
        { width: 100, height: 50 },
        { width: 100, height: 50 },
      ],
    );
    const layout = computeLayout(slide, { viewport: VIEWPORT });
    expect(layout.get(childIds[0]!)?.x).toBe(0);
    expect(layout.get(childIds[1]!)?.x).toBe(250);
    expect(layout.get(childIds[2]!)?.x).toBe(500);
  });

  it('centres on the cross axis when alignItems is center', () => {
    const { slide, childIds } = build({ mode: 'flex', direction: 'row', alignItems: 'center' }, [
      { width: 100, height: 100 },
    ]);
    const layout = computeLayout(slide, { viewport: VIEWPORT });
    expect(layout.get(childIds[0]!)?.y).toBe(150); // (400 - 100) / 2
  });

  it('stretches children across the cross axis', () => {
    const { slide, childIds } = build({ mode: 'flex', direction: 'row', alignItems: 'stretch' }, [
      { width: 100, height: 40 },
    ]);
    const layout = computeLayout(slide, { viewport: VIEWPORT });
    expect(layout.get(childIds[0]!)?.height).toBe(400);
  });

  it('stacks a column downward', () => {
    const { slide, childIds } = build({ mode: 'flex', direction: 'column', gap: 16 }, [
      { width: 100, height: 50 },
      { width: 100, height: 80 },
    ]);
    const layout = computeLayout(slide, { viewport: VIEWPORT });
    expect(layout.get(childIds[0]!)?.y).toBe(0);
    expect(layout.get(childIds[1]!)?.y).toBe(66);
  });
});

describe('hug sizing', () => {
  it('shrinks a flex container to its children plus gaps and padding', () => {
    const { slide, containerId } = build(
      {
        mode: 'flex',
        direction: 'row',
        gap: 10,
        widthMode: 'hug',
        heightMode: 'hug',
        padding: { top: 8, right: 12, bottom: 8, left: 12 },
      },
      [
        { width: 100, height: 40 },
        { width: 100, height: 60 },
      ],
    );
    const layout = computeLayout(slide, { viewport: VIEWPORT });
    expect(layout.get(containerId)).toMatchObject({ width: 234, height: 76, reason: 'hug' });
  });

  it('uses the injected measurer for a leaf', () => {
    const { slide, childIds } = build({ mode: 'flex' }, [
      { width: 10, height: 10, layout: { widthMode: 'hug', heightMode: 'hug' } },
    ]);
    const layout = computeLayout(slide, {
      viewport: VIEWPORT,
      measure: () => ({ width: 321, height: 45 }),
    });
    expect(layout.get(childIds[0]!)?.width).toBe(321);
  });

  it('falls back to the authored size when no measurer is supplied', () => {
    const { slide, childIds } = build({ mode: 'flex' }, [
      { width: 77, height: 33, layout: { widthMode: 'hug', heightMode: 'hug' } },
    ]);
    const layout = computeLayout(slide, { viewport: VIEWPORT });
    expect(layout.get(childIds[0]!)).toMatchObject({ width: 77, height: 33 });
  });
});

describe('constraints', () => {
  it('clamps a fill child to its max width', () => {
    const { slide, childIds } = build({ mode: 'flex', direction: 'row' }, [
      { width: 0, height: 50, layout: { widthMode: 'fill', maxWidth: 250 } },
    ]);
    const layout = computeLayout(slide, { viewport: VIEWPORT });
    expect(layout.get(childIds[0]!)?.width).toBe(250);
  });

  it('derives height from an aspect ratio', () => {
    const { slide, childIds } = build({ mode: 'absolute' }, [
      { width: 320, height: 999, layout: { aspectRatio: 2 } },
    ]);
    const layout = computeLayout(slide, { viewport: VIEWPORT });
    expect(layout.get(childIds[0]!)).toMatchObject({ height: 160, reason: 'aspect' });
  });
});

describe('grid layout', () => {
  it('places children row-major across the declared columns', () => {
    const { slide, childIds } = build(
      { mode: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 20 },
      [
        { width: 10, height: 100 },
        { width: 10, height: 100 },
        { width: 10, height: 100 },
      ],
    );
    const layout = computeLayout(slide, { viewport: VIEWPORT });

    // (600 - 20) / 2 = 290 per column
    expect(layout.get(childIds[0]!)).toMatchObject({ x: 0, y: 0, width: 290 });
    expect(layout.get(childIds[1]!)).toMatchObject({ x: 310, y: 0 });
    expect(layout.get(childIds[2]!)?.x).toBe(0);
    expect(layout.get(childIds[2]!)?.y).toBeGreaterThan(0);
  });
});

describe('deriveLayout', () => {
  it('returns the same slide object when nothing moved', () => {
    const { slide } = build({ mode: 'absolute' }, [{ width: 100, height: 100 }]);
    const derived = deriveLayout(slide, { viewport: VIEWPORT });
    expect(derived.slide).toBe(slide);
  });

  it('writes computed boxes into the derived slide only', () => {
    const { slide, childIds } = build({ mode: 'flex', direction: 'row', gap: 10 }, [
      { width: 100, height: 50 },
      { width: 100, height: 50 },
    ]);
    const derived = deriveLayout(slide, { viewport: VIEWPORT });

    expect(derived.slide.nodes[childIds[1]!]?.transform.x).toBe(110);
    // The authored document is untouched, so saving cannot bake in a layout.
    expect(slide.nodes[childIds[1]!]?.transform.x).toBe(0);
  });

  it('reports which nodes the engine controls', () => {
    const { slide, childIds, containerId } = build({ mode: 'flex' }, [{ width: 100, height: 50 }]);
    expect(isPositionManaged(slide, childIds[0]!)).toBe(true);
    expect(isPositionManaged(slide, containerId)).toBe(false);
  });
});
