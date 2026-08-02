import { describe, expect, it } from 'vitest';
import { createNode, createProject, createSlide } from './document';
import { migrateRecord } from './migrate';
import { slideSchema } from './slide';
import { validateDocument, validateSlideTree } from './validate';
import { SCHEMA_VERSION } from './version';

describe('createProject', () => {
  it('produces a document that passes full validation', () => {
    const doc = createProject({ name: 'Demo', now: 1_700_000_000_000 });
    const report = validateDocument(doc);
    expect(report.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(report.valid).toBe(true);
  });

  it('starts with exactly one slide, present in the slide order', () => {
    const doc = createProject();
    const ids = Object.keys(doc.slides);
    expect(ids).toHaveLength(1);
    expect(doc.project.slideOrder).toEqual(ids);
  });

  it('gives every project a distinct id', () => {
    expect(createProject().project.id).not.toBe(createProject().project.id);
  });
});

describe('createSlide', () => {
  it('sizes the root frame to the viewport', () => {
    const slide = createSlide({ viewport: { width: 1280, height: 720 } });
    const root = slide.nodes[slide.rootId];
    expect(root?.transform.width).toBe(1280);
    expect(root?.transform.height).toBe(720);
    expect(root?.parentId).toBeNull();
  });

  it('round-trips through JSON without losing or changing anything', () => {
    const slide = createSlide({ name: 'Round trip' });
    const reparsed = slideSchema.parse(JSON.parse(JSON.stringify(slide)));
    expect(reparsed).toEqual(slide);
  });
});

describe('validateSlideTree', () => {
  it('reports a node whose parent link is one-sided', () => {
    const slide = createSlide();
    const orphan = createNode({ type: 'text', parentId: slide.rootId });
    const broken = { ...slide, nodes: { ...slide.nodes, [orphan.id]: orphan } };

    const codes = validateSlideTree(broken).map((i) => i.code);
    expect(codes).toContain('BROKEN_LINK');
  });

  it('reports a cycle in the hierarchy', () => {
    const slide = createSlide();
    const a = createNode({ type: 'frame', parentId: slide.rootId });
    const b = createNode({ type: 'frame', parentId: a.id, childIds: [a.id] });
    const withCycle = {
      ...slide,
      nodes: {
        ...slide.nodes,
        [slide.rootId]: { ...slide.nodes[slide.rootId]!, childIds: [a.id] },
        [a.id]: { ...a, childIds: [b.id] },
        [b.id]: b,
      },
    };

    expect(validateSlideTree(withCycle).map((i) => i.code)).toContain('CYCLE');
  });

  it('rejects children on a node type that cannot have them', () => {
    const slide = createSlide();
    const text = createNode({ type: 'text', parentId: slide.rootId, childIds: ['ghost'] });
    const bad = {
      ...slide,
      nodes: {
        ...slide.nodes,
        [slide.rootId]: { ...slide.nodes[slide.rootId]!, childIds: [text.id] },
        [text.id]: text,
      },
    };

    expect(validateSlideTree(bad).map((i) => i.code)).toContain('LEAF_HAS_CHILDREN');
  });

  it('rejects props that do not match the registered node type', () => {
    const slide = createSlide();
    // `image` requires an assetId; an empty props object must not validate.
    const image = createNode({ type: 'image', parentId: slide.rootId });
    const bad = {
      ...slide,
      nodes: {
        ...slide.nodes,
        [slide.rootId]: { ...slide.nodes[slide.rootId]!, childIds: [image.id] },
        [image.id]: image,
      },
    };

    expect(validateSlideTree(bad).map((i) => i.code)).toContain('INVALID_NODE_PROPS');
  });
});

describe('validateDocument', () => {
  it('flags a slide order entry with no matching slide', () => {
    const doc = createProject();
    const broken = { ...doc, project: { ...doc.project, slideOrder: ['does-not-exist'] } };
    const codes = validateDocument(broken).issues.map((i) => i.code);
    expect(codes).toContain('MISSING_SLIDE');
    expect(validateDocument(broken).valid).toBe(false);
  });

  it('flags an animation track pointing at a deleted node', () => {
    const doc = createProject();
    const slideId = doc.project.slideOrder[0]!;
    const slide = doc.slides[slideId]!;
    const withTrack = {
      ...doc,
      slides: {
        [slideId]: slideSchema.parse({
          ...slide,
          timeline: {
            id: 'tl',
            tracks: [{ id: 't1', targetNodeId: 'deleted-node', propertyPath: 'transform.x' }],
          },
        }),
      },
    };

    expect(validateDocument(withTrack).issues.map((i) => i.code)).toContain(
      'DANGLING_ANIMATION_TARGET',
    );
  });
});

describe('migrateRecord', () => {
  it('passes through a record already at the current version', () => {
    const result = migrateRecord({ schemaVersion: SCHEMA_VERSION, id: 'x' }, 'project.json');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.migrated).toBe(false);
      expect(result.value.toVersion).toBe(SCHEMA_VERSION);
    }
  });

  it('refuses a file written by a newer build instead of silently downgrading it', () => {
    const result = migrateRecord({ schemaVersion: SCHEMA_VERSION + 1 }, 'project.json');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('SCHEMA_VERSION_UNSUPPORTED');
    }
  });

  it('rejects a record with no schemaVersion', () => {
    const result = migrateRecord({ id: 'x' }, 'project.json');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('PROJECT_CORRUPT');
  });
});
