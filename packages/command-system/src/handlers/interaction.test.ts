import { createProject, type NexDeckDocument } from '@nexdeck/document-schema';
import { beforeEach, describe, expect, it } from 'vitest';
import { DocumentSession } from '../session';
import { createDefaultCommandRegistry } from './index';

describe('interaction commands', () => {
  let session: DocumentSession;
  let slideId: string;
  let nodeId: string;

  beforeEach(() => {
    const doc: NexDeckDocument = createProject({ name: 'Interactive', now: 1_700_000_000_000 });
    session = new DocumentSession(doc, { registry: createDefaultCommandRegistry() });
    slideId = doc.project.slideOrder[0] as string;

    const slide = session.document.slides[slideId]!;
    const created = session.execute({
      type: 'node.create',
      payload: { slideId, parentId: slide.rootId, type: 'shape', name: 'Button' },
    });
    if (!created.ok) throw created.error;
    nodeId = session.editor.selection[0] as string;
  });

  const interactionsOf = () => session.document.slides[slideId]!.interactions;

  it('creates an interaction attached to a layer', () => {
    const result = session.execute({
      type: 'interaction.create',
      payload: { slideId, targetNodeId: nodeId, eventType: 'click' },
    });
    expect(result.ok).toBe(true);
    expect(interactionsOf()).toHaveLength(1);
    expect(interactionsOf()[0]?.targetNodeId).toBe(nodeId);
  });

  it('seeds event config from the registry defaults', () => {
    session.execute({
      type: 'interaction.create',
      payload: { slideId, targetNodeId: null, eventType: 'timer' },
    });
    expect(interactionsOf()[0]?.event.config).toEqual({ delayMs: 1000, repeat: false });
  });

  it('refuses a node-scoped trigger with no layer', () => {
    const result = session.execute({
      type: 'interaction.create',
      payload: { slideId, targetNodeId: null, eventType: 'pointerEnter' },
    });
    expect(result.ok).toBe(false);
  });

  it('refuses an unknown trigger', () => {
    const result = session.execute({
      type: 'interaction.create',
      payload: { slideId, targetNodeId: nodeId, eventType: 'telepathy' },
    });
    expect(result.ok).toBe(false);
  });

  it('refuses an unknown action', () => {
    session.execute({
      type: 'interaction.create',
      payload: { slideId, targetNodeId: nodeId, eventType: 'click' },
    });
    const existing = interactionsOf()[0]!;

    const result = session.execute({
      type: 'interaction.setAll',
      payload: {
        slideId,
        interactions: [
          {
            ...existing,
            actions: [{ id: 'a1', type: 'launchRocket', params: {}, delayMs: 0 }],
          },
        ],
      },
    });
    expect(result.ok).toBe(false);
  });

  it('refuses an interaction targeting a layer on another slide', () => {
    const result = session.execute({
      type: 'interaction.create',
      payload: { slideId, targetNodeId: 'not-here', eventType: 'click' },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('NODE_NOT_FOUND');
  });

  it('undoes and redoes with the same interaction id', () => {
    session.execute({
      type: 'interaction.create',
      payload: { slideId, targetNodeId: nodeId, eventType: 'click' },
    });
    const id = interactionsOf()[0]!.id;

    expect(session.undo().ok).toBe(true);
    expect(interactionsOf()).toHaveLength(0);

    expect(session.redo().ok).toBe(true);
    expect(interactionsOf()[0]?.id).toBe(id);
  });

  it('deletes an interaction and undoes the deletion', () => {
    session.execute({
      type: 'interaction.create',
      payload: { slideId, targetNodeId: nodeId, eventType: 'click' },
    });
    const before = interactionsOf();

    session.execute({
      type: 'interaction.delete',
      payload: { slideId, interactionIds: [before[0]!.id] },
    });
    expect(interactionsOf()).toHaveLength(0);

    expect(session.undo().ok).toBe(true);
    expect(interactionsOf()).toEqual(before);
  });

  it('travels with the slide when it is duplicated', () => {
    session.execute({
      type: 'interaction.create',
      payload: { slideId, targetNodeId: nodeId, eventType: 'click' },
    });
    session.execute({ type: 'slide.duplicate', payload: { slideId } });

    const copyId = session.document.project.slideOrder[1] as string;
    const copy = session.document.slides[copyId]!;
    expect(copy.interactions).toHaveLength(1);
    // The copy must point at the copy's node, not the original's.
    expect(copy.nodes[copy.interactions[0]!.targetNodeId as string]).toBeDefined();
  });
});

describe('variable commands', () => {
  let session: DocumentSession;

  beforeEach(() => {
    const doc = createProject({ name: 'Stateful', now: 1_700_000_000_000 });
    session = new DocumentSession(doc, { registry: createDefaultCommandRegistry() });
  });

  const variablesOf = () => session.document.project.variables;

  it('creates a variable with a type-appropriate default', () => {
    session.execute({ type: 'variable.create', payload: { name: 'score', valueType: 'number' } });
    expect(variablesOf()[0]).toMatchObject({ name: 'score', initialValue: 0 });

    session.execute({ type: 'variable.create', payload: { name: 'seen', valueType: 'boolean' } });
    expect(variablesOf()[1]?.initialValue).toBe(false);
  });

  it('refuses a duplicate name, because conditions address variables by name', () => {
    session.execute({ type: 'variable.create', payload: { name: 'score' } });
    const result = session.execute({ type: 'variable.create', payload: { name: 'score' } });
    expect(result.ok).toBe(false);
  });

  it('refuses a rename that collides', () => {
    session.execute({ type: 'variable.create', payload: { name: 'a' } });
    session.execute({ type: 'variable.create', payload: { name: 'b' } });

    const result = session.execute({
      type: 'variable.setAll',
      payload: { variables: variablesOf().map((v) => ({ ...v, name: 'same' })) },
    });
    expect(result.ok).toBe(false);
  });

  it('marks the project dirty rather than a slide', () => {
    const result = session.execute({ type: 'variable.create', payload: { name: 'score' } });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.changes.project).toBe(true);
      expect(result.value.changes.slides).toEqual([]);
    }
  });

  it('undoes back to no variables', () => {
    session.execute({ type: 'variable.create', payload: { name: 'score' } });
    expect(session.undo().ok).toBe(true);
    expect(variablesOf()).toEqual([]);
  });
});
