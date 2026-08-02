import { createNode, createSlide, validateSlideTree } from '@nexdeck/document-schema';
import type { SlideData } from '@nexdeck/document-schema';
import { unwrap } from '@nexdeck/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  cloneSubtree,
  insertNode,
  removeSubtree,
  reorderChild,
  reparentNode,
  restoreSubtree,
} from './mutations';
import { getChildren, getDescendants, topmostSelection } from './selectors';

/** Builds root > frameA > [text1, text2], frameB. */
function buildSlide(): { slide: SlideData; ids: Record<string, string> } {
  let slide = createSlide({ name: 'Fixture' });
  const frameA = createNode({ type: 'frame', name: 'A' });
  const frameB = createNode({ type: 'frame', name: 'B' });
  const text1 = createNode({ type: 'text', name: 'T1' });
  const text2 = createNode({ type: 'text', name: 'T2' });

  slide = unwrap(insertNode(slide, frameA, slide.rootId));
  slide = unwrap(insertNode(slide, frameB, slide.rootId));
  slide = unwrap(insertNode(slide, text1, frameA.id));
  slide = unwrap(insertNode(slide, text2, frameA.id));

  return {
    slide,
    ids: {
      root: slide.rootId,
      frameA: frameA.id,
      frameB: frameB.id,
      text1: text1.id,
      text2: text2.id,
    },
  };
}

describe('insertNode', () => {
  let slide: SlideData;
  let ids: Record<string, string>;
  beforeEach(() => {
    ({ slide, ids } = buildSlide());
  });

  it('produces a tree that validates', () => {
    expect(validateSlideTree(slide).filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('does not mutate the input slide', () => {
    const before = createSlide();
    const node = createNode({ type: 'text' });
    const after = unwrap(insertNode(before, node, before.rootId));
    expect(Object.keys(before.nodes)).toHaveLength(1);
    expect(Object.keys(after.nodes)).toHaveLength(2);
  });

  it('honours an explicit index', () => {
    const inserted = createNode({ type: 'text', name: 'first' });
    const next = unwrap(insertNode(slide, inserted, ids.frameA!, { index: 0 }));
    expect(getChildren(next, ids.frameA!).map((n) => n.name)).toEqual(['first', 'T1', 'T2']);
  });

  it('refuses to put a child inside a leaf node type', () => {
    const result = insertNode(slide, createNode({ type: 'shape' }), ids.text1!);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('ILLEGAL_HIERARCHY');
  });

  it('refuses a duplicate node id', () => {
    const dup = createNode({ type: 'text', id: ids.text1! });
    const result = insertNode(slide, dup, ids.frameB!);
    expect(result.ok).toBe(false);
  });
});

describe('reparentNode', () => {
  it('moves a node and keeps both parents consistent', () => {
    const { slide, ids } = buildSlide();
    const next = unwrap(reparentNode(slide, ids.text1!, ids.frameB!));
    expect(getChildren(next, ids.frameA!).map((n) => n.id)).toEqual([ids.text2]);
    expect(getChildren(next, ids.frameB!).map((n) => n.id)).toEqual([ids.text1]);
    expect(next.nodes[ids.text1!]?.parentId).toBe(ids.frameB);
    expect(validateSlideTree(next).filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('refuses to move a node inside its own subtree', () => {
    const { slide, ids } = buildSlide();
    const result = reparentNode(slide, ids.frameA!, ids.text1!);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('ILLEGAL_HIERARCHY');
  });

  it('refuses to move the slide root', () => {
    const { slide, ids } = buildSlide();
    expect(reparentNode(slide, slide.rootId, ids.frameA!).ok).toBe(false);
  });

  it('reorders correctly when moving within the same parent', () => {
    const { slide, ids } = buildSlide();
    const next = unwrap(reorderChild(slide, ids.text2!, 0));
    expect(getChildren(next, ids.frameA!).map((n) => n.id)).toEqual([ids.text2, ids.text1]);
  });
});

describe('removeSubtree / restoreSubtree', () => {
  it('removes the node and all descendants', () => {
    const { slide, ids } = buildSlide();
    const result = unwrap(removeSubtree(slide, ids.frameA!));
    expect(Object.keys(result.slide.nodes)).toHaveLength(2); // root + frameB
    expect(result.removed.map((n) => n.id).sort()).toEqual(
      [ids.frameA, ids.text1, ids.text2].sort(),
    );
  });

  it('restores the exact subtree at the same position', () => {
    const { slide, ids } = buildSlide();
    const removal = unwrap(removeSubtree(slide, ids.frameA!));
    const restored = unwrap(
      restoreSubtree(removal.slide, removal.removed, removal.parentId, removal.index),
    );
    expect(restored).toEqual(slide);
  });

  it('refuses to delete the slide root', () => {
    const { slide } = buildSlide();
    expect(removeSubtree(slide, slide.rootId).ok).toBe(false);
  });
});

describe('cloneSubtree', () => {
  it('gives every copied node a fresh id and rewires the links', () => {
    const { slide, ids } = buildSlide();
    const clone = unwrap(cloneSubtree(slide, ids.frameA!));

    expect(clone.nodes).toHaveLength(3);
    for (const node of clone.nodes) {
      expect(slide.nodes[node.id]).toBeUndefined();
    }
    expect(clone.root.childIds).toEqual([clone.idMap.get(ids.text1!), clone.idMap.get(ids.text2!)]);
  });

  it('inserts as a valid sibling', () => {
    const { slide, ids } = buildSlide();
    const clone = unwrap(cloneSubtree(slide, ids.frameA!));
    const next = unwrap(insertNode(slide, clone.root, ids.root!, {}, clone.nodes));
    expect(validateSlideTree(next).filter((i) => i.severity === 'error')).toEqual([]);
    // 4 original descendants (frameA, text1, text2, frameB) plus the 3 copies.
    expect(getDescendants(next, ids.root!)).toHaveLength(7);
  });
});

describe('topmostSelection', () => {
  it('drops descendants when an ancestor is also selected', () => {
    const { slide, ids } = buildSlide();
    const result = topmostSelection(slide, [ids.frameA!, ids.text1!, ids.frameB!]);
    expect(result).toEqual([ids.frameA, ids.frameB]);
  });
});
