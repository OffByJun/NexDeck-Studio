import { createDefaultCommandRegistry, DocumentSession } from '@nexdeck/command-system';
import { insertNode } from '@nexdeck/document-core';
import {
  createNode,
  createProject,
  validateDocument,
  type NexDeckDocument,
} from '@nexdeck/document-schema';
import { createId, unwrap } from '@nexdeck/shared';
import { describe, expect, it } from 'vitest';
import { expandComponents } from './expand';
import { instanceChildId, overrideKey } from './keys';

function newSession(): { session: DocumentSession; slideId: string } {
  const doc: NexDeckDocument = createProject({ name: 'Components', now: 1_700_000_000_000 });
  return {
    session: new DocumentSession(doc, { registry: createDefaultCommandRegistry() }),
    slideId: doc.project.slideOrder[0] as string,
  };
}

/** Builds a card: a frame containing a text label, and returns the frame id. */
function buildCard(session: DocumentSession, slideId: string): string {
  const slide = session.document.slides[slideId]!;
  const created = session.execute({
    type: 'node.create',
    payload: {
      slideId,
      parentId: slide.rootId,
      type: 'frame',
      name: 'Card',
      transform: { x: 100, y: 100, width: 400, height: 200 },
      style: { fills: [{ kind: 'solid', color: '#223344' }] },
    },
  });
  if (!created.ok) throw created.error;
  const cardId = session.editor.selection[0] as string;

  const label = session.execute({
    type: 'node.create',
    payload: {
      slideId,
      parentId: cardId,
      type: 'text',
      name: 'Label',
      props: { text: 'Original' },
      transform: { x: 16, y: 16, width: 300, height: 60 },
    },
  });
  if (!label.ok) throw label.error;
  return cardId;
}

describe('component.create', () => {
  it('replaces the layer with an instance and keeps its box', () => {
    const { session, slideId } = newSession();
    const cardId = buildCard(session, slideId);
    const before = session.document.slides[slideId]!.nodes[cardId]!.transform;

    const result = session.execute({
      type: 'component.create',
      payload: { slideId, nodeId: cardId, name: 'Card' },
    });
    expect(result.ok).toBe(true);

    const instanceId = session.editor.selection[0] as string;
    const instance = session.document.slides[slideId]!.nodes[instanceId]!;
    expect(instance.component?.componentId).toBeDefined();
    expect(instance.transform).toEqual(before);
    // The original subtree is gone from the slide; the master owns it now.
    expect(session.document.slides[slideId]!.nodes[cardId]).toBeUndefined();
    expect(Object.keys(session.document.components)).toHaveLength(1);
    expect(validateDocument(session.document).valid).toBe(true);
  });

  it('gives the master its own node ids', () => {
    const { session, slideId } = newSession();
    const cardId = buildCard(session, slideId);
    session.execute({
      type: 'component.create',
      payload: { slideId, nodeId: cardId, name: 'Card' },
    });

    const component = Object.values(session.document.components)[0]!;
    const slideNodeIds = new Set(Object.keys(session.document.slides[slideId]!.nodes));
    for (const id of Object.keys(component.nodes)) {
      expect(slideNodeIds.has(id)).toBe(false);
    }
  });

  it('undoes back to the original layers and drops the component', () => {
    const { session, slideId } = newSession();
    const cardId = buildCard(session, slideId);
    const snapshot = session.document.slides[slideId];

    session.execute({
      type: 'component.create',
      payload: { slideId, nodeId: cardId, name: 'Card' },
    });
    expect(session.undo().ok).toBe(true);

    expect(session.document.slides[slideId]).toEqual(snapshot);
    expect(Object.keys(session.document.components)).toHaveLength(0);
  });

  it('redoes with the same component and instance ids', () => {
    const { session, slideId } = newSession();
    const cardId = buildCard(session, slideId);
    session.execute({
      type: 'component.create',
      payload: { slideId, nodeId: cardId, name: 'Card' },
    });

    const componentId = Object.keys(session.document.components)[0]!;
    const instanceId = session.editor.selection[0] as string;

    session.undo();
    expect(session.redo().ok).toBe(true);

    expect(Object.keys(session.document.components)).toEqual([componentId]);
    expect(session.document.slides[slideId]!.nodes[instanceId]).toBeDefined();
  });
});

describe('expandComponents', () => {
  it('materializes the master subtree under the instance', () => {
    const { session, slideId } = newSession();
    const cardId = buildCard(session, slideId);
    session.execute({
      type: 'component.create',
      payload: { slideId, nodeId: cardId, name: 'Card' },
    });

    const instanceId = session.editor.selection[0] as string;
    const expanded = expandComponents(
      session.document.slides[slideId]!,
      session.document.components,
    );

    const instance = expanded.slide.nodes[instanceId]!;
    expect(instance.childIds).toHaveLength(1);
    const child = expanded.slide.nodes[instance.childIds[0]!]!;
    expect(child.type).toBe('text');
    expect(child.props.text).toBe('Original');
    expect(expanded.issues).toEqual([]);
  });

  it('leaves the authored slide untouched', () => {
    const { session, slideId } = newSession();
    const cardId = buildCard(session, slideId);
    session.execute({
      type: 'component.create',
      payload: { slideId, nodeId: cardId, name: 'Card' },
    });

    const instanceId = session.editor.selection[0] as string;
    expandComponents(session.document.slides[slideId]!, session.document.components);

    // Expansion must never reach the file: the instance stays a leaf.
    expect(session.document.slides[slideId]!.nodes[instanceId]!.childIds).toEqual([]);
  });

  it('applies an instance override on top of the master value', () => {
    const { session, slideId } = newSession();
    const cardId = buildCard(session, slideId);
    session.execute({
      type: 'component.create',
      payload: { slideId, nodeId: cardId, name: 'Card' },
    });

    const instanceId = session.editor.selection[0] as string;
    const component = Object.values(session.document.components)[0]!;
    const masterLabelId = component.nodes[component.rootId]!.childIds[0]!;

    const result = session.execute({
      type: 'node.update',
      payload: {
        slideId,
        nodeIds: [instanceId],
        changes: {
          [`component.overrides.${overrideKey(masterLabelId, 'props.text')}`]: 'Overridden',
        },
      },
    });
    expect(result.ok).toBe(true);

    const expanded = expandComponents(
      session.document.slides[slideId]!,
      session.document.components,
    );
    const childId = instanceChildId(instanceId, masterLabelId);
    expect(expanded.slide.nodes[childId]?.props.text).toBe('Overridden');
  });

  it('propagates a master edit while keeping the override', () => {
    const { session, slideId } = newSession();
    const cardId = buildCard(session, slideId);
    session.execute({
      type: 'component.create',
      payload: { slideId, nodeId: cardId, name: 'Card' },
    });

    const firstInstanceId = session.editor.selection[0] as string;
    const component = Object.values(session.document.components)[0]!;
    const masterLabelId = component.nodes[component.rootId]!.childIds[0]!;

    // A second, unmodified instance.
    const slide = session.document.slides[slideId]!;
    const placed = session.execute({
      type: 'component.instantiate',
      payload: { slideId, componentId: component.id, parentId: slide.rootId, x: 600, y: 100 },
    });
    expect(placed.ok).toBe(true);
    const secondInstanceId = session.editor.selection[0] as string;

    // Override the text on the first instance only.
    session.execute({
      type: 'node.update',
      payload: {
        slideId,
        nodeIds: [firstInstanceId],
        changes: {
          [`component.overrides.${overrideKey(masterLabelId, 'props.text')}`]: 'Mine',
        },
      },
    });

    // Now change the master's text.
    const updated = session.execute({
      type: 'component.update',
      payload: {
        componentId: component.id,
        changes: { [`nodes.${masterLabelId}.props.text`]: 'Master changed' },
      },
    });
    expect(updated.ok).toBe(true);

    const expanded = expandComponents(
      session.document.slides[slideId]!,
      session.document.components,
    );
    expect(expanded.slide.nodes[instanceChildId(secondInstanceId, masterLabelId)]?.props.text).toBe(
      'Master changed',
    );
    expect(expanded.slide.nodes[instanceChildId(firstInstanceId, masterLabelId)]?.props.text).toBe(
      'Mine',
    );
  });

  it('reports a missing component instead of rendering nothing silently', () => {
    const doc = createProject({ name: 'Broken' });
    const slideId = doc.project.slideOrder[0] as string;
    let slide = doc.slides[slideId]!;
    const orphan = createNode({
      type: 'frame',
      component: { componentId: 'gone', variant: {}, properties: {}, overrides: {} },
    });
    slide = unwrap(insertNode(slide, orphan, slide.rootId));

    const expanded = expandComponents(slide, {});
    expect(expanded.issues).toHaveLength(1);
    expect(expanded.issues[0]?.componentId).toBe('gone');
  });
});

describe('variants and properties', () => {
  it('applies a variant override when the axis matches', () => {
    const { session, slideId } = newSession();
    const cardId = buildCard(session, slideId);
    session.execute({
      type: 'component.create',
      payload: { slideId, nodeId: cardId, name: 'Card' },
    });

    const instanceId = session.editor.selection[0] as string;
    const component = Object.values(session.document.components)[0]!;
    const masterLabelId = component.nodes[component.rootId]!.childIds[0]!;

    session.execute({
      type: 'component.update',
      payload: {
        componentId: component.id,
        changes: {
          variantAxes: [{ name: 'tone', values: ['normal', 'loud'], defaultValue: 'normal' }],
          variantOverrides: [
            {
              match: { tone: 'loud' },
              values: { [overrideKey(masterLabelId, 'props.text')]: 'LOUD' },
            },
          ],
        },
      },
    });

    session.execute({
      type: 'node.update',
      payload: { slideId, nodeIds: [instanceId], changes: { 'component.variant.tone': 'loud' } },
    });

    const expanded = expandComponents(
      session.document.slides[slideId]!,
      session.document.components,
    );
    expect(expanded.slide.nodes[instanceChildId(instanceId, masterLabelId)]?.props.text).toBe(
      'LOUD',
    );
  });

  it('rejects a variant value the component does not declare', () => {
    const { session, slideId } = newSession();
    const cardId = buildCard(session, slideId);
    session.execute({
      type: 'component.create',
      payload: { slideId, nodeId: cardId, name: 'Card' },
    });
    const component = Object.values(session.document.components)[0]!;
    const slide = session.document.slides[slideId]!;

    const result = session.execute({
      type: 'component.instantiate',
      payload: {
        slideId,
        componentId: component.id,
        parentId: slide.rootId,
        variant: { size: 'enormous' },
      },
    });
    expect(result.ok).toBe(false);
  });

  it('drives a bound property from the instance', () => {
    const { session, slideId } = newSession();
    const cardId = buildCard(session, slideId);
    session.execute({
      type: 'component.create',
      payload: { slideId, nodeId: cardId, name: 'Card' },
    });

    const instanceId = session.editor.selection[0] as string;
    const component = Object.values(session.document.components)[0]!;
    const masterLabelId = component.nodes[component.rootId]!.childIds[0]!;
    const propertyId = createId();

    session.execute({
      type: 'component.update',
      payload: {
        componentId: component.id,
        changes: {
          properties: [
            { id: propertyId, name: 'Label', type: 'text', defaultValue: 'Default label' },
          ],
          [`nodes.${masterLabelId}.metadata.componentBindings`]: { 'props.text': propertyId },
        },
      },
    });

    const withDefault = expandComponents(
      session.document.slides[slideId]!,
      session.document.components,
    );
    expect(withDefault.slide.nodes[instanceChildId(instanceId, masterLabelId)]?.props.text).toBe(
      'Default label',
    );

    session.execute({
      type: 'node.update',
      payload: {
        slideId,
        nodeIds: [instanceId],
        changes: { [`component.properties.${propertyId}`]: 'From the instance' },
      },
    });

    const withValue = expandComponents(
      session.document.slides[slideId]!,
      session.document.components,
    );
    expect(withValue.slide.nodes[instanceChildId(instanceId, masterLabelId)]?.props.text).toBe(
      'From the instance',
    );
  });
});

describe('component.detach', () => {
  it('turns the instance into real layers with fresh ids', () => {
    const { session, slideId } = newSession();
    const cardId = buildCard(session, slideId);
    session.execute({
      type: 'component.create',
      payload: { slideId, nodeId: cardId, name: 'Card' },
    });
    const instanceId = session.editor.selection[0] as string;

    const result = session.execute({
      type: 'component.detach',
      payload: { slideId, nodeId: instanceId },
    });
    expect(result.ok).toBe(true);

    const detached = session.document.slides[slideId]!.nodes[instanceId]!;
    expect(detached.component).toBeUndefined();
    expect(detached.childIds).toHaveLength(1);
    expect(validateDocument(session.document).valid).toBe(true);
  });

  it('undoes back to the instance', () => {
    const { session, slideId } = newSession();
    const cardId = buildCard(session, slideId);
    session.execute({
      type: 'component.create',
      payload: { slideId, nodeId: cardId, name: 'Card' },
    });
    const instanceId = session.editor.selection[0] as string;
    const snapshot = session.document.slides[slideId];

    session.execute({ type: 'component.detach', payload: { slideId, nodeId: instanceId } });
    expect(session.undo().ok).toBe(true);
    expect(session.document.slides[slideId]).toEqual(snapshot);
  });
});
