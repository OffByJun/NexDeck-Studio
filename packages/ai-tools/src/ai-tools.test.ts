import { createDefaultCommandRegistry, DocumentSession } from '@nexdeck/command-system';
import { createProject, type NexDeckDocument } from '@nexdeck/document-schema';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyCommands, parseCommandBatch, proposeCommands } from './apply';
import { summarizeProject, summarizeSlide } from './context';
import { diffDocuments, formatDiff } from './diff';

let session: DocumentSession;
let slideId: string;
let rootId: string;

beforeEach(() => {
  const doc: NexDeckDocument = createProject({ name: 'Agent deck', now: 1_700_000_000_000 });
  session = new DocumentSession(doc, { registry: createDefaultCommandRegistry() });
  slideId = doc.project.slideOrder[0] as string;
  rootId = doc.slides[slideId]!.rootId;
});

function addShape(overrides: Record<string, unknown> = {}) {
  return {
    type: 'node.create',
    payload: {
      slideId,
      parentId: rootId,
      type: 'shape',
      transform: { x: 0, y: 0, width: 100, height: 100 },
      ...overrides,
    },
  };
}

describe('summarizeProject', () => {
  it('reports the slide root, so an agent can add a layer', () => {
    const summary = summarizeProject(session.document);
    expect(summary.slides[0]?.rootId).toBe(rootId);
  });

  it('lists what an agent can use: node types, tokens, components', () => {
    const summary = summarizeProject(session.document);
    expect(summary.nodeTypes).toContain('text');
    expect(Object.keys(summary.theme.colors).length).toBeGreaterThan(0);
    expect(summary.components).toEqual([]);
  });
});

describe('summarizeSlide', () => {
  it('reports resolved geometry, not the authored value', () => {
    // A flex row moves its children; an agent asked to align them needs to see
    // where they actually are.
    session.execute({
      type: 'node.create',
      payload: {
        slideId,
        parentId: rootId,
        type: 'frame',
        name: 'Row',
        transform: { x: 0, y: 0, width: 600, height: 200 },
        layout: { mode: 'flex', direction: 'row', gap: 20 },
      },
    });
    const row = session.editor.selection[0] as string;
    for (const name of ['a', 'b']) {
      session.execute({
        type: 'node.create',
        payload: {
          slideId,
          parentId: row,
          type: 'shape',
          name,
          transform: { x: 0, y: 0, width: 100, height: 100 },
        },
      });
    }

    const summary = summarizeSlide(session.document, slideId)!;
    const second = summary.nodes.find((node) => node.name === 'b')!;
    expect(second.bounds.x).toBe(120);
    // Both are reported when they differ, so the difference is not hidden.
    expect(second.authored?.x).toBe(0);
  });

  it('marks nodes that exist only in the derived slide', () => {
    session.execute({
      type: 'data.createSource',
      payload: {
        name: 'Rows',
        kind: 'inline',
        content: JSON.stringify({ rows: [{ label: 'A' }, { label: 'B' }] }),
        sourceId: 'src',
      },
    });
    session.execute(addShape({ name: 'Card' }));
    const cardId = session.editor.selection[0] as string;
    session.execute({
      type: 'data.setRepeater',
      payload: {
        slideId,
        nodeId: cardId,
        repeater: { sourceId: 'src', path: 'rows', limit: 0, gap: 8, direction: 'column' },
      },
    });

    const summary = summarizeSlide(session.document, slideId)!;
    expect(summary.nodes).toHaveLength(2);
    expect(summary.nodes.every((node) => node.derived === true)).toBe(true);
  });

  it('reports which properties are animated', () => {
    session.execute(addShape({ name: 'Mover' }));
    const nodeId = session.editor.selection[0] as string;
    session.execute({
      type: 'animation.applyPreset',
      payload: { slideId, nodeIds: [nodeId], presetId: 'fade-in' },
    });

    const summary = summarizeSlide(session.document, slideId)!;
    expect(summary.nodes[0]?.animatedProperties).toContain('style.opacity');
  });
});

describe('diffDocuments', () => {
  it('describes an added layer in one line', () => {
    const before = session.document;
    session.execute(addShape({ name: 'New' }));
    const diff = diffDocuments(before, session.document);

    expect(diff.summary).toBe('1 layer(s) added');
    expect(diff.nodes[0]?.kind).toBe('added');
  });

  it('names the fields that changed', () => {
    session.execute(addShape({ name: 'Card' }));
    const nodeId = session.editor.selection[0] as string;
    const before = session.document;

    session.execute({
      type: 'node.update',
      payload: { slideId, nodeIds: [nodeId], changes: { 'style.opacity': 0.5, name: 'Renamed' } },
    });

    const diff = diffDocuments(before, session.document);
    const paths = diff.nodes[0]?.fields.map((f) => f.path);
    expect(paths).toContain('style.opacity');
    expect(paths).toContain('name');
  });

  it('reports no change when nothing visible happened', () => {
    const before = session.document;
    session.execute({ type: 'selection.clear', payload: {} });
    expect(diffDocuments(before, session.document).summary).toBe('no visible change');
  });

  it('formats a diff that stays readable', () => {
    session.execute(addShape({ name: 'Card' }));
    const diff = diffDocuments(createProject({ name: 'Agent deck' }), session.document);
    const text = formatDiff(diff, { maxLines: 5 });
    expect(text.split('\n').length).toBeLessThanOrEqual(6);
  });
});

describe('proposeCommands', () => {
  it('reports a diff without touching the session', () => {
    const before = session.document;
    const proposal = proposeCommands(session, [addShape()]);

    expect(proposal.ok).toBe(true);
    if (proposal.ok) expect(proposal.value.diff.summary).toContain('added');
    expect(session.document).toBe(before);
  });

  it('rejects an empty batch', () => {
    const result = proposeCommands(session, []);
    expect(result.ok).toBe(false);
  });

  it('rejects a batch past the command limit', () => {
    const commands = Array.from({ length: 20 }, () => addShape());
    const result = proposeCommands(session, commands, { maxCommands: 5 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toContain('limit is 5');
  });

  it('rejects a change that touches implausibly many layers', () => {
    const commands = Array.from({ length: 10 }, () => addShape());
    const result = proposeCommands(session, commands, { maxChangedNodes: 3 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toContain('misread instruction');
  });

  it('rejects a mass deletion', () => {
    for (let i = 0; i < 6; i++) session.execute(addShape({ nodeId: `n${i}` }));
    const deletions = Array.from({ length: 6 }, (_, i) => ({
      type: 'node.delete',
      payload: { slideId, nodeIds: [`n${i}`] },
    }));

    const result = proposeCommands(session, deletions, { maxDeletedNodes: 2 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toContain('deletes 6 layers');
  });

  it('propagates a command failure rather than reporting a bad diff', () => {
    const result = proposeCommands(session, [
      { type: 'node.delete', payload: { slideId: 'nope', nodeIds: ['x'] } },
    ]);
    expect(result.ok).toBe(false);
  });
});

describe('applyCommands', () => {
  it('commits as one undoable step', () => {
    const result = applyCommands(session, [addShape(), addShape()]);
    expect(result.ok).toBe(true);

    expect(session.history.depth).toBe(1);
    expect(session.undo().ok).toBe(true);
    expect(Object.keys(session.document.slides[slideId]!.nodes)).toHaveLength(1);
  });

  it('labels the undo entry with what changed', () => {
    const result = applyCommands(session, [addShape()]);
    if (result.ok) expect(result.value.undoLabel).toContain('added');
  });

  it('leaves the document untouched when the batch fails', () => {
    const before = session.document;
    const result = applyCommands(session, [
      addShape(),
      { type: 'node.delete', payload: { slideId: 'nope', nodeIds: ['x'] } },
    ]);

    expect(result.ok).toBe(false);
    expect(session.document).toBe(before);
    expect(session.history.canUndo).toBe(false);
  });
});

describe('parseCommandBatch', () => {
  it('accepts an array and a { commands } object alike', () => {
    const array = parseCommandBatch([{ type: 'a', payload: {} }]);
    const wrapped = parseCommandBatch({ commands: [{ type: 'a', payload: {} }] });
    expect(array.ok && wrapped.ok).toBe(true);
  });

  it('says which command is malformed', () => {
    const result = parseCommandBatch([{ type: 'a' }, { payload: {} }]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toContain('Command 1');
  });

  it('defaults a missing payload to an empty object', () => {
    const result = parseCommandBatch([{ type: 'undo' }]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value[0]?.payload).toEqual({});
  });
});
