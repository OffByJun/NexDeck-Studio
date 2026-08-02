import { applyAnimation, sampleTimeline } from '@nexdeck/animation-core';
import { createProject, type NexDeckDocument } from '@nexdeck/document-schema';
import { beforeEach, describe, expect, it } from 'vitest';
import { DocumentSession } from '../session';
import { createDefaultCommandRegistry } from './index';

describe('animation commands', () => {
  let session: DocumentSession;
  let slideId: string;
  let nodeId: string;

  beforeEach(() => {
    const doc: NexDeckDocument = createProject({ name: 'Animated', now: 1_700_000_000_000 });
    session = new DocumentSession(doc, { registry: createDefaultCommandRegistry() });
    slideId = doc.project.slideOrder[0] as string;

    const slide = session.document.slides[slideId]!;
    const created = session.execute({
      type: 'node.create',
      payload: {
        slideId,
        parentId: slide.rootId,
        type: 'shape',
        name: 'Card',
        transform: { x: 100, y: 200, width: 300, height: 150 },
      },
    });
    if (!created.ok) throw created.error;
    nodeId = session.editor.selection[0] as string;
  });

  const timelineOf = () => session.document.slides[slideId]!.timeline;

  it('creates a track on the first keyframe', () => {
    const result = session.execute({
      type: 'animation.setKeyframe',
      payload: { slideId, nodeId, propertyPath: 'transform.x', time: 0, value: 0 },
    });
    expect(result.ok).toBe(true);

    const timeline = timelineOf();
    expect(timeline?.tracks).toHaveLength(1);
    expect(timeline?.tracks[0]?.propertyPath).toBe('transform.x');
    expect(timeline?.tracks[0]?.keyframes).toHaveLength(1);
  });

  it('adds to the existing track for the same property', () => {
    session.execute({
      type: 'animation.setKeyframe',
      payload: { slideId, nodeId, propertyPath: 'transform.x', time: 0, value: 0 },
    });
    session.execute({
      type: 'animation.setKeyframe',
      payload: { slideId, nodeId, propertyPath: 'transform.x', time: 1000, value: 500 },
    });

    expect(timelineOf()?.tracks).toHaveLength(1);
    expect(timelineOf()?.tracks[0]?.keyframes).toHaveLength(2);
  });

  it('overwrites a keyframe already at that time rather than duplicating it', () => {
    session.execute({
      type: 'animation.setKeyframe',
      payload: { slideId, nodeId, propertyPath: 'transform.x', time: 500, value: 10 },
    });
    session.execute({
      type: 'animation.setKeyframe',
      payload: { slideId, nodeId, propertyPath: 'transform.x', time: 500, value: 99 },
    });

    const keys = timelineOf()?.tracks[0]?.keyframes ?? [];
    expect(keys).toHaveLength(1);
    expect(keys[0]?.value).toBe(99);
  });

  it('keeps keyframes sorted by time — the sampler relies on it', () => {
    for (const time of [800, 200, 500, 0]) {
      session.execute({
        type: 'animation.setKeyframe',
        payload: { slideId, nodeId, propertyPath: 'transform.x', time, value: time },
      });
    }
    const times = (timelineOf()?.tracks[0]?.keyframes ?? []).map((k) => k.time);
    expect(times).toEqual([0, 200, 500, 800]);
  });

  it('undoes back to no animation at all', () => {
    session.execute({
      type: 'animation.setKeyframe',
      payload: { slideId, nodeId, propertyPath: 'transform.x', time: 0, value: 0 },
    });
    expect(session.undo().ok).toBe(true);
    expect(timelineOf()?.tracks ?? []).toHaveLength(0);
  });

  it('removes a keyframe and drops the track when it was the last one', () => {
    session.execute({
      type: 'animation.setKeyframe',
      payload: { slideId, nodeId, propertyPath: 'style.opacity', time: 0, value: 0 },
    });
    const keyframeId = timelineOf()!.tracks[0]!.keyframes[0]!.id;

    const result = session.execute({
      type: 'animation.removeKeyframe',
      payload: { slideId, nodeId, propertyPath: 'style.opacity', keyframeId },
    });
    expect(result.ok).toBe(true);
    expect(timelineOf()?.tracks).toHaveLength(0);
  });

  it('re-sorts after a keyframe is dragged past another', () => {
    session.execute({
      type: 'animation.setKeyframe',
      payload: { slideId, nodeId, propertyPath: 'transform.x', time: 0, value: 0 },
    });
    session.execute({
      type: 'animation.setKeyframe',
      payload: { slideId, nodeId, propertyPath: 'transform.x', time: 1000, value: 100 },
    });
    const firstId = timelineOf()!.tracks[0]!.keyframes[0]!.id;

    session.execute({
      type: 'animation.moveKeyframe',
      payload: { slideId, nodeId, propertyPath: 'transform.x', keyframeId: firstId, time: 2000 },
    });

    const keys = timelineOf()!.tracks[0]!.keyframes;
    expect(keys.map((k) => k.time)).toEqual([1000, 2000]);
    expect(keys[1]?.id).toBe(firstId);
  });

  it('refuses a track targeting a layer that is not on the slide', () => {
    const result = session.execute({
      type: 'animation.setTracks',
      payload: {
        slideId,
        tracks: [
          {
            id: 't1',
            targetNodeId: 'ghost',
            propertyPath: 'transform.x',
            keyframes: [],
            blendMode: 'replace',
            enabled: true,
          },
        ],
      },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('NODE_NOT_FOUND');
  });

  it('applies a preset that ends at the layer’s authored position', () => {
    const result = session.execute({
      type: 'animation.applyPreset',
      payload: { slideId, nodeIds: [nodeId], presetId: 'slide-up', durationMs: 400 },
    });
    expect(result.ok).toBe(true);

    const slide = session.document.slides[slideId]!;
    // At the end of the preset the node must be exactly where the user put it,
    // or applying an entrance animation would move the layout.
    const atEnd = applyAnimation(slide, 400).slide;
    expect(atEnd.nodes[nodeId]?.transform.y).toBe(200);
    expect(atEnd.nodes[nodeId]?.style.opacity).toBe(1);

    const atStart = applyAnimation(slide, 0).slide;
    expect(atStart.nodes[nodeId]?.transform.y).toBe(260);
    expect(atStart.nodes[nodeId]?.style.opacity).toBe(0);
  });

  it('staggers a preset across several layers', () => {
    const slide = session.document.slides[slideId]!;
    session.execute({
      type: 'node.create',
      payload: { slideId, parentId: slide.rootId, type: 'shape', name: 'Second' },
    });
    const secondId = session.editor.selection[0] as string;

    session.execute({
      type: 'animation.applyPreset',
      payload: {
        slideId,
        nodeIds: [nodeId, secondId],
        presetId: 'fade-in',
        durationMs: 300,
        staggerMs: 150,
      },
    });

    const tracks = timelineOf()!.tracks;
    const first = tracks.find((t) => t.targetNodeId === nodeId)!;
    const second = tracks.find((t) => t.targetNodeId === secondId)!;
    expect(first.keyframes[0]?.time).toBe(0);
    expect(second.keyframes[0]?.time).toBe(150);
  });

  it('replaces rather than layers when a preset is applied twice', () => {
    session.execute({
      type: 'animation.applyPreset',
      payload: { slideId, nodeIds: [nodeId], presetId: 'fade-in' },
    });
    session.execute({
      type: 'animation.applyPreset',
      payload: { slideId, nodeIds: [nodeId], presetId: 'fade-in' },
    });
    const opacityTracks = timelineOf()!.tracks.filter((t) => t.propertyPath === 'style.opacity');
    expect(opacityTracks).toHaveLength(1);
  });

  it('redoes a preset with the same track ids', () => {
    session.execute({
      type: 'animation.applyPreset',
      payload: { slideId, nodeIds: [nodeId], presetId: 'pop-in' },
    });
    const ids = timelineOf()!.tracks.map((t) => t.id);

    session.undo();
    expect(session.redo().ok).toBe(true);
    expect(timelineOf()!.tracks.map((t) => t.id)).toEqual(ids);
  });

  it('rejects an unknown preset', () => {
    const result = session.execute({
      type: 'animation.applyPreset',
      payload: { slideId, nodeIds: [nodeId], presetId: 'does-not-exist' },
    });
    expect(result.ok).toBe(false);
  });

  it('keeps the document valid and the authored transform untouched', () => {
    session.execute({
      type: 'animation.applyPreset',
      payload: { slideId, nodeIds: [nodeId], presetId: 'slide-in-left' },
    });
    // Animation is a derivation: the saved document still has the authored box.
    expect(session.document.slides[slideId]?.nodes[nodeId]?.transform.x).toBe(100);
  });
});

describe('presentation steps', () => {
  let session: DocumentSession;
  let slideId: string;

  beforeEach(() => {
    const doc = createProject({ name: 'Stepped', now: 1_700_000_000_000 });
    session = new DocumentSession(doc, { registry: createDefaultCommandRegistry() });
    slideId = doc.project.slideOrder[0] as string;
  });

  it('sorts steps by time', () => {
    const result = session.execute({
      type: 'step.setAll',
      payload: {
        slideId,
        steps: [
          { id: 's2', label: 'Second', time: 1000, autoAdvanceMs: null, notes: '' },
          { id: 's1', label: 'First', time: 0, autoAdvanceMs: null, notes: '' },
        ],
      },
    });
    expect(result.ok).toBe(true);
    expect(session.document.slides[slideId]?.steps.map((s) => s.id)).toEqual(['s1', 's2']);
  });

  it('undoes back to the previous steps', () => {
    session.execute({
      type: 'step.setAll',
      payload: {
        slideId,
        steps: [{ id: 's1', label: 'One', time: 0, autoAdvanceMs: null, notes: '' }],
      },
    });
    expect(session.undo().ok).toBe(true);
    expect(session.document.slides[slideId]?.steps).toEqual([]);
  });

  it('sets and clears a slide transition', () => {
    session.execute({
      type: 'slide.setTransition',
      payload: {
        slideId,
        transition: {
          kind: 'slide',
          durationMs: 600,
          easing: 'ease-in-out',
          direction: 'left',
        },
      },
    });
    expect(session.document.slides[slideId]?.transition?.kind).toBe('slide');

    session.execute({ type: 'slide.setTransition', payload: { slideId, transition: null } });
    expect(session.document.slides[slideId]?.transition).toBeUndefined();
  });
});

describe('editor and export sample identically', () => {
  it('the same timeline and time give the same values wherever it runs', () => {
    const doc = createProject({ name: 'Parity' });
    const session = new DocumentSession(doc, { registry: createDefaultCommandRegistry() });
    const slideId = doc.project.slideOrder[0] as string;
    const slide = doc.slides[slideId]!;

    session.execute({
      type: 'node.create',
      payload: {
        slideId,
        parentId: slide.rootId,
        type: 'shape',
        transform: { x: 0, y: 0, width: 100, height: 100 },
      },
    });
    const nodeId = session.editor.selection[0] as string;
    session.execute({
      type: 'animation.applyPreset',
      payload: { slideId, nodeIds: [nodeId], presetId: 'slide-in-left', durationMs: 1000 },
    });

    const timeline = session.document.slides[slideId]!.timeline!;
    // `sampleTimeline` is the function the exported player calls; `applyAnimation`
    // is what the canvas uses. They must agree at every instant.
    for (const time of [0, 137, 500, 999, 1000, 5000]) {
      const sampled = sampleTimeline(timeline, time)[nodeId] ?? {};
      const applied = applyAnimation(session.document.slides[slideId]!, time).slide;
      expect(applied.nodes[nodeId]?.transform.x).toBe(sampled['transform.x'] ?? 0);
    }
  });
});
