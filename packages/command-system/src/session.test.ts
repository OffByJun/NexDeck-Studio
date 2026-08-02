import { worldBounds } from '@nexdeck/document-core';
import { createProject, validateDocument, type NexDeckDocument } from '@nexdeck/document-schema';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDefaultCommandRegistry } from './handlers';
import { DocumentSession } from './session';

function newSession(): { session: DocumentSession; slideId: string } {
  const doc: NexDeckDocument = createProject({ name: 'Test deck', now: 1_700_000_000_000 });
  const session = new DocumentSession(doc, { registry: createDefaultCommandRegistry() });
  return { session, slideId: doc.project.slideOrder[0] as string };
}

/** Adds a text node and returns its id. */
function addText(
  session: DocumentSession,
  slideId: string,
  overrides: Record<string, unknown> = {},
): string {
  const slide = session.document.slides[slideId]!;
  const result = session.execute({
    type: 'node.create',
    payload: {
      slideId,
      parentId: slide.rootId,
      type: 'text',
      name: 'Label',
      props: { text: 'Hello' },
      transform: { x: 100, y: 100, width: 400, height: 80 },
      ...overrides,
    },
  });
  if (!result.ok) throw result.error;
  return session.editor.selection[0] as string;
}

describe('DocumentSession', () => {
  let session: DocumentSession;
  let slideId: string;

  beforeEach(() => {
    ({ session, slideId } = newSession());
  });

  it('rejects an unknown command type instead of silently ignoring it', () => {
    const result = session.execute({ type: 'node.teleport', payload: {} });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('COMMAND_UNKNOWN');
  });

  it('rejects a malformed payload before touching the document', () => {
    const before = session.document;
    const result = session.execute({
      type: 'node.create',
      payload: { slideId, parentId: 'nope' },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('COMMAND_INVALID_PAYLOAD');
    expect(session.document).toBe(before);
  });

  it('creates a node, selects it and records one undo step', () => {
    const nodeId = addText(session, slideId);
    expect(session.document.slides[slideId]?.nodes[nodeId]).toBeDefined();
    expect(session.editor.selection).toEqual([nodeId]);
    expect(session.history.canUndo).toBe(true);
    expect(session.history.undoLabel).toBe('Create text');
  });

  it('undoes and redoes a creation exactly', () => {
    const before = session.document;
    const nodeId = addText(session, slideId);

    expect(session.undo().ok).toBe(true);
    expect(session.document.slides[slideId]?.nodes[nodeId]).toBeUndefined();
    expect(session.document.slides[slideId]).toEqual(before.slides[slideId]);

    expect(session.redo().ok).toBe(true);
    expect(session.document.slides[slideId]?.nodes[nodeId]).toBeDefined();
  });

  it('undo restores a deleted subtree with the same ids', () => {
    const nodeId = addText(session, slideId);
    const snapshot = session.document.slides[slideId];

    const deleted = session.execute({
      type: 'node.delete',
      payload: { slideId, nodeIds: [nodeId] },
    });
    expect(deleted.ok).toBe(true);
    expect(session.document.slides[slideId]?.nodes[nodeId]).toBeUndefined();

    expect(session.undo().ok).toBe(true);
    expect(session.document.slides[slideId]).toEqual(snapshot);
  });

  it('reports which slide and nodes a command touched', () => {
    const nodeId = addText(session, slideId);
    const result = session.execute({
      type: 'node.update',
      payload: { slideId, nodeIds: [nodeId], changes: { 'style.opacity': 0.5 } },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.changes.slides).toEqual([slideId]);
      expect(result.value.changes.nodes[slideId]).toEqual([nodeId]);
      expect(result.value.changes.project).toBe(false);
    }
  });

  it('treats a no-op update as no change and does not add an undo step', () => {
    const nodeId = addText(session, slideId);
    const depthBefore = session.history.depth;
    const result = session.execute({
      type: 'node.update',
      payload: { slideId, nodeIds: [nodeId], changes: { 'style.opacity': 1 } },
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.recorded).toBe(false);
    expect(session.history.depth).toBe(depthBefore);
  });

  it('refuses an update that would make the node invalid', () => {
    const nodeId = addText(session, slideId);
    const result = session.execute({
      type: 'node.update',
      payload: { slideId, nodeIds: [nodeId], changes: { 'style.opacity': 5 } },
    });
    expect(result.ok).toBe(false);
    expect(session.document.slides[slideId]?.nodes[nodeId]?.style.opacity).toBe(1);
  });

  it('refuses to change identity fields through node.update', () => {
    const nodeId = addText(session, slideId);
    const result = session.execute({
      type: 'node.update',
      payload: { slideId, nodeIds: [nodeId], changes: { parentId: 'somewhere-else' } },
    });
    expect(result.ok).toBe(false);
  });

  it('collapses consecutive drags into one undo step', () => {
    const nodeId = addText(session, slideId);
    const depthAfterCreate = session.history.depth;

    for (let i = 0; i < 10; i++) {
      const r = session.execute({
        type: 'node.move',
        payload: { slideId, nodeIds: [nodeId], dx: 5, dy: 0 },
      });
      expect(r.ok).toBe(true);
    }

    expect(session.history.depth).toBe(depthAfterCreate + 1);
    expect(session.document.slides[slideId]?.nodes[nodeId]?.transform.x).toBe(150);

    expect(session.undo().ok).toBe(true);
    expect(session.document.slides[slideId]?.nodes[nodeId]?.transform.x).toBe(100);
  });

  it('redoes a merged drag as a whole', () => {
    const nodeId = addText(session, slideId);
    for (let i = 0; i < 10; i++) {
      session.execute({ type: 'node.move', payload: { slideId, nodeIds: [nodeId], dx: 5, dy: 0 } });
    }
    session.undo();
    expect(session.redo().ok).toBe(true);
    expect(session.document.slides[slideId]?.nodes[nodeId]?.transform.x).toBe(150);
  });

  it('redoes a duplicate with the same ids it created the first time', () => {
    const nodeId = addText(session, slideId);
    session.execute({ type: 'node.duplicate', payload: { slideId, nodeIds: [nodeId] } });
    const copyId = session.editor.selection[0] as string;

    session.undo();
    expect(session.document.slides[slideId]?.nodes[copyId]).toBeUndefined();

    expect(session.redo().ok).toBe(true);
    expect(session.document.slides[slideId]?.nodes[copyId]).toBeDefined();
  });

  it('redoes a new slide with the same slide id', () => {
    session.execute({ type: 'slide.create', payload: { name: 'Second' } });
    const created = session.document.project.slideOrder[1] as string;
    session.undo();
    expect(session.redo().ok).toBe(true);
    expect(session.document.project.slideOrder[1]).toBe(created);
  });

  it('does not merge across an explicit gesture boundary', () => {
    const nodeId = addText(session, slideId);
    session.execute({ type: 'node.move', payload: { slideId, nodeIds: [nodeId], dx: 5, dy: 0 } });
    session.endGesture();
    session.execute({ type: 'node.move', payload: { slideId, nodeIds: [nodeId], dx: 5, dy: 0 } });

    expect(session.undo().ok).toBe(true);
    expect(session.document.slides[slideId]?.nodes[nodeId]?.transform.x).toBe(105);
  });

  it('keeps selection changes out of history and out of the dirty flag', () => {
    const nodeId = addText(session, slideId);
    session.markSaved();
    expect(session.history.dirty).toBe(false);

    const result = session.execute({
      type: 'selection.set',
      payload: { slideId, nodeIds: [nodeId] },
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.recorded).toBe(false);
    expect(session.history.dirty).toBe(false);
    expect(session.editor.selection).toEqual([nodeId]);
  });

  it('applies a transaction atomically, rolling back when one command fails', () => {
    const before = session.document;
    const slide = before.slides[slideId]!;
    const result = session.transaction([
      {
        type: 'node.create',
        payload: { slideId, parentId: slide.rootId, type: 'shape', props: { shape: 'rectangle' } },
      },
      { type: 'node.delete', payload: { slideId, nodeIds: ['does-not-exist'] } },
      { type: 'node.reparent', payload: { slideId, nodeId: slide.rootId, parentId: slide.rootId } },
    ]);

    expect(result.ok).toBe(false);
    expect(session.document).toBe(before);
    expect(session.history.canUndo).toBe(false);
  });

  it('undoes a whole transaction as a single step', () => {
    const slide = session.document.slides[slideId]!;
    const result = session.transaction(
      [
        {
          type: 'node.create',
          payload: {
            slideId,
            parentId: slide.rootId,
            type: 'shape',
            props: { shape: 'rectangle' },
          },
        },
        {
          type: 'node.create',
          payload: { slideId, parentId: slide.rootId, type: 'shape', props: { shape: 'ellipse' } },
        },
      ],
      { label: 'Add two shapes' },
    );
    expect(result.ok).toBe(true);
    expect(Object.keys(session.document.slides[slideId]!.nodes)).toHaveLength(3);
    expect(session.history.depth).toBe(1);

    expect(session.undo().ok).toBe(true);
    expect(Object.keys(session.document.slides[slideId]!.nodes)).toHaveLength(1);
  });

  it('dryRun leaves the live document untouched', () => {
    const before = session.document;
    const slide = before.slides[slideId]!;
    const preview = session.dryRun([
      { type: 'node.create', payload: { slideId, parentId: slide.rootId, type: 'shape' } },
    ]);
    expect(preview.ok).toBe(true);
    if (preview.ok) {
      expect(Object.keys(preview.value.document.slides[slideId]!.nodes)).toHaveLength(2);
    }
    expect(session.document).toBe(before);
    expect(session.history.canUndo).toBe(false);
  });

  it('keeps the document valid after every command', () => {
    const slide = session.document.slides[slideId]!;
    addText(session, slideId);
    session.execute({ type: 'slide.create', payload: { name: 'Second' } });
    session.execute({
      type: 'node.create',
      payload: { slideId, parentId: slide.rootId, type: 'shape' },
    });
    expect(validateDocument(session.document).valid).toBe(true);
  });
});

describe('alignment and grouping', () => {
  it('aligns three nodes to the same top edge', () => {
    const { session, slideId } = newSession();
    const slide = session.document.slides[slideId]!;
    const ids: string[] = [];
    for (const y of [0, 50, 120]) {
      session.execute({
        type: 'node.create',
        payload: {
          slideId,
          parentId: slide.rootId,
          type: 'shape',
          transform: { x: 0, y, width: 100, height: 100 },
        },
      });
      ids.push(session.editor.selection[0] as string);
    }

    const result = session.execute({
      type: 'layout.align',
      payload: { slideId, nodeIds: ids, alignment: 'top' },
    });
    expect(result.ok).toBe(true);

    const current = session.document.slides[slideId]!;
    const tops = ids.map((id) => worldBounds(current, id)?.y);
    expect(new Set(tops).size).toBe(1);
    expect(tops[0]).toBe(0);
  });

  it('distributes three nodes to equal gaps and undoes cleanly', () => {
    const { session, slideId } = newSession();
    const slide = session.document.slides[slideId]!;
    const ids: string[] = [];
    for (const [x, width] of [
      [0, 100],
      [130, 40],
      [400, 100],
    ] as const) {
      session.execute({
        type: 'node.create',
        payload: {
          slideId,
          parentId: slide.rootId,
          type: 'shape',
          transform: { x, y: 0, width, height: 50 },
        },
      });
      ids.push(session.editor.selection[0] as string);
    }
    const snapshot = session.document.slides[slideId];

    const result = session.execute({
      type: 'layout.distribute',
      payload: { slideId, nodeIds: ids, axis: 'x' },
    });
    expect(result.ok).toBe(true);

    const current = session.document.slides[slideId]!;
    const boxes = ids.map((id) => worldBounds(current, id)!);
    const gap1 = boxes[1]!.x - (boxes[0]!.x + boxes[0]!.width);
    const gap2 = boxes[2]!.x - (boxes[1]!.x + boxes[1]!.width);
    expect(gap1).toBeCloseTo(gap2, 3);

    expect(session.undo().ok).toBe(true);
    expect(session.document.slides[slideId]).toEqual(snapshot);
  });

  it('groups without moving anything on screen, and ungroup restores the tree', () => {
    const { session, slideId } = newSession();
    const slide = session.document.slides[slideId]!;
    const ids: string[] = [];
    for (const [x, y] of [
      [100, 100],
      [300, 260],
    ] as const) {
      session.execute({
        type: 'node.create',
        payload: {
          slideId,
          parentId: slide.rootId,
          type: 'shape',
          transform: { x, y, width: 120, height: 60 },
        },
      });
      ids.push(session.editor.selection[0] as string);
    }

    const beforeBoxes = ids.map((id) => worldBounds(session.document.slides[slideId]!, id));
    const snapshot = session.document.slides[slideId];

    const grouped = session.execute({ type: 'group.create', payload: { slideId, nodeIds: ids } });
    expect(grouped.ok).toBe(true);

    const afterBoxes = ids.map((id) => worldBounds(session.document.slides[slideId]!, id));
    expect(afterBoxes).toEqual(beforeBoxes);

    const groupId = session.editor.selection[0] as string;
    expect(session.document.slides[slideId]!.nodes[groupId]?.childIds).toHaveLength(2);

    expect(session.undo().ok).toBe(true);
    expect(session.document.slides[slideId]).toEqual(snapshot);
  });
});

describe('slide commands', () => {
  it('creates, reorders and deletes slides', () => {
    const { session } = newSession();
    session.execute({ type: 'slide.create', payload: { name: 'Second' } });
    session.execute({ type: 'slide.create', payload: { name: 'Third' } });
    expect(session.document.project.slideOrder).toHaveLength(3);

    const thirdId = session.document.project.slideOrder[2] as string;
    session.execute({ type: 'slide.reorder', payload: { slideId: thirdId, toIndex: 0 } });
    expect(session.document.project.slideOrder[0]).toBe(thirdId);

    session.execute({ type: 'slide.delete', payload: { slideIds: [thirdId] } });
    expect(session.document.project.slideOrder).toHaveLength(2);
    expect(session.document.slides[thirdId]).toBeUndefined();

    expect(session.undo().ok).toBe(true);
    expect(session.document.project.slideOrder[0]).toBe(thirdId);
    expect(session.document.slides[thirdId]).toBeDefined();
  });

  it('refuses to delete the last remaining slide', () => {
    const { session, slideId } = newSession();
    const result = session.execute({ type: 'slide.delete', payload: { slideIds: [slideId] } });
    expect(result.ok).toBe(false);
    expect(session.document.project.slideOrder).toHaveLength(1);
  });

  it('duplicates a slide with fresh node ids', () => {
    const { session, slideId } = newSession();
    addText(session, slideId);
    const result = session.execute({ type: 'slide.duplicate', payload: { slideId } });
    expect(result.ok).toBe(true);

    const copyId = session.document.project.slideOrder[1] as string;
    const original = session.document.slides[slideId]!;
    const copy = session.document.slides[copyId]!;

    expect(Object.keys(copy.nodes)).toHaveLength(Object.keys(original.nodes).length);
    for (const id of Object.keys(copy.nodes)) {
      expect(original.nodes[id]).toBeUndefined();
    }
    expect(validateDocument(session.document).valid).toBe(true);
  });
});
