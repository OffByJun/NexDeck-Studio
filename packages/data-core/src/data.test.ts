import { createDefaultCommandRegistry, DocumentSession } from '@nexdeck/command-system';
import { createProject, type DataSourceData, type NexDeckDocument } from '@nexdeck/document-schema';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyData, isRepeatedNodeId, repeatedNodeId } from './apply';
import { parseCsv, readDataPath, resolveNodeBindings, resolveSource } from './runtime.js';

describe('readDataPath', () => {
  const payload = { rows: [{ name: 'A', value: 1 }], meta: { total: 2 } };

  it('reads nested paths with bracket indices', () => {
    expect(readDataPath(payload, 'rows[0].name')).toBe('A');
    expect(readDataPath(payload, 'meta.total')).toBe(2);
  });

  it('returns the payload itself for an empty path', () => {
    expect(readDataPath(payload, '')).toBe(payload);
  });

  it('returns undefined for a renamed field rather than throwing', () => {
    expect(readDataPath(payload, 'rows[0].renamed')).toBeUndefined();
    expect(readDataPath(payload, 'nothing.here.at.all')).toBeUndefined();
  });
});

describe('parseCsv', () => {
  it('uses the first line as headers', () => {
    expect(parseCsv('name,value\nA,1\nB,2')).toEqual([
      { name: 'A', value: '1' },
      { name: 'B', value: '2' },
    ]);
  });

  it('handles quoted fields containing commas', () => {
    expect(parseCsv('name,note\nA,"one, two"')).toEqual([{ name: 'A', note: 'one, two' }]);
  });

  it('handles escaped quotes', () => {
    expect(parseCsv('name\n"say ""hi"""')).toEqual([{ name: 'say "hi"' }]);
  });

  it('ignores a trailing newline instead of emitting a blank row', () => {
    expect(parseCsv('name\nA\n')).toHaveLength(1);
  });

  it('handles CRLF line endings', () => {
    expect(parseCsv('name\r\nA\r\nB')).toHaveLength(2);
  });

  it('returns nothing for empty input', () => {
    expect(parseCsv('')).toEqual([]);
  });
});

describe('resolveSource', () => {
  const source = (overrides: Partial<DataSourceData>): DataSourceData => ({
    id: 's1',
    name: 'Source',
    kind: 'inline',
    content: '',
    headers: {},
    refreshMs: 0,
    snapshotAt: 0,
    metadata: {},
    ...overrides,
  });

  it('parses inline JSON', () => {
    expect(resolveSource(source({ content: '[1,2]' }))).toEqual([1, 2]);
  });

  it('falls back to the snapshot when the inline JSON is broken', () => {
    // Half-typed JSON is the normal state of a field being edited; falling back
    // keeps the canvas showing the last good data instead of going blank.
    expect(resolveSource(source({ content: '[1,', snapshot: ['stale'] }))).toEqual(['stale']);
  });

  it('uses the snapshot for a REST source', () => {
    expect(resolveSource(source({ kind: 'rest', snapshot: { ok: true } }))).toEqual({ ok: true });
  });
});

describe('resolveNodeBindings', () => {
  const sources = { s1: { rows: [{ label: 'Row A' }] } };

  it('reads from the source when there is no row', () => {
    const node = {
      dataBindings: [{ targetPath: 'props.text', sourceId: 's1', sourcePath: 'rows[0].label' }],
    };
    expect(resolveNodeBindings(node, sources)).toEqual({ 'props.text': 'Row A' });
  });

  it('prefers the repeater row over the source', () => {
    const node = {
      dataBindings: [{ targetPath: 'props.text', sourceId: 's1', sourcePath: 'label' }],
    };
    expect(resolveNodeBindings(node, sources, { label: 'From the row' })).toEqual({
      'props.text': 'From the row',
    });
  });

  it('uses the fallback when nothing matches', () => {
    const node = {
      dataBindings: [
        { targetPath: 'props.text', sourceId: 's1', sourcePath: 'missing', fallback: '—' },
      ],
    };
    expect(resolveNodeBindings(node, sources)).toEqual({ 'props.text': '—' });
  });
});

describe('applyData', () => {
  let session: DocumentSession;
  let slideId: string;
  let nodeId: string;

  beforeEach(() => {
    const doc: NexDeckDocument = createProject({ name: 'Bound', now: 1_700_000_000_000 });
    session = new DocumentSession(doc, { registry: createDefaultCommandRegistry() });
    slideId = doc.project.slideOrder[0] as string;

    session.execute({
      type: 'data.createSource',
      payload: {
        name: 'Rows',
        kind: 'inline',
        content: JSON.stringify({ rows: [{ label: 'One' }, { label: 'Two' }, { label: 'Three' }] }),
        sourceId: 'src',
      },
    });

    const slide = session.document.slides[slideId]!;
    session.execute({
      type: 'node.create',
      payload: {
        slideId,
        parentId: slide.rootId,
        type: 'text',
        name: 'Label',
        props: { text: 'authored' },
        transform: { x: 0, y: 0, width: 200, height: 50 },
      },
    });
    nodeId = session.editor.selection[0] as string;
  });

  const derive = () =>
    applyData(session.document.slides[slideId]!, session.document.project.dataSources);

  it('writes a bound value into the derived slide only', () => {
    session.execute({
      type: 'data.bind',
      payload: {
        slideId,
        nodeId,
        targetPath: 'props.text',
        sourceId: 'src',
        sourcePath: 'rows[0].label',
      },
    });

    expect(derive().slide.nodes[nodeId]?.props.text).toBe('One');
    // The authored document keeps what the user typed.
    expect(session.document.slides[slideId]?.nodes[nodeId]?.props.text).toBe('authored');
  });

  it('replaces a binding on the same property rather than adding a second', () => {
    for (const path of ['rows[0].label', 'rows[1].label']) {
      session.execute({
        type: 'data.bind',
        payload: { slideId, nodeId, targetPath: 'props.text', sourceId: 'src', sourcePath: path },
      });
    }
    const node = session.document.slides[slideId]!.nodes[nodeId]!;
    expect(node.dataBindings).toHaveLength(1);
    expect(derive().slide.nodes[nodeId]?.props.text).toBe('Two');
  });

  it('expands a repeater into one copy per row', () => {
    session.execute({
      type: 'data.setRepeater',
      payload: {
        slideId,
        nodeId,
        repeater: { sourceId: 'src', path: 'rows', limit: 0, gap: 10, direction: 'column' },
      },
    });

    const derived = derive().slide;
    expect(derived.nodes[nodeId]).toBeUndefined();
    expect(derived.nodes[repeatedNodeId(nodeId, 0)]).toBeDefined();
    expect(derived.nodes[repeatedNodeId(nodeId, 2)]).toBeDefined();
    expect(derived.nodes[repeatedNodeId(nodeId, 3)]).toBeUndefined();
  });

  it('binds each copy to its own row', () => {
    session.execute({
      type: 'data.setRepeater',
      payload: {
        slideId,
        nodeId,
        repeater: { sourceId: 'src', path: 'rows', limit: 0, gap: 10, direction: 'column' },
      },
    });
    session.execute({
      type: 'data.bind',
      payload: { slideId, nodeId, targetPath: 'props.text', sourceId: 'src', sourcePath: 'label' },
    });

    const derived = derive().slide;
    expect(derived.nodes[repeatedNodeId(nodeId, 0)]?.props.text).toBe('One');
    expect(derived.nodes[repeatedNodeId(nodeId, 1)]?.props.text).toBe('Two');
  });

  it('offsets each copy so they do not stack', () => {
    session.execute({
      type: 'data.setRepeater',
      payload: {
        slideId,
        nodeId,
        repeater: { sourceId: 'src', path: 'rows', limit: 0, gap: 10, direction: 'column' },
      },
    });

    const derived = derive().slide;
    expect(derived.nodes[repeatedNodeId(nodeId, 0)]?.transform.y).toBe(0);
    expect(derived.nodes[repeatedNodeId(nodeId, 1)]?.transform.y).toBe(60);
  });

  it('honours the row limit', () => {
    session.execute({
      type: 'data.setRepeater',
      payload: {
        slideId,
        nodeId,
        repeater: { sourceId: 'src', path: 'rows', limit: 2, gap: 10, direction: 'column' },
      },
    });
    const derived = derive().slide;
    expect(derived.nodes[repeatedNodeId(nodeId, 2)]).toBeUndefined();
  });

  it('keeps the parent’s child list consistent after expansion', () => {
    session.execute({
      type: 'data.setRepeater',
      payload: {
        slideId,
        nodeId,
        repeater: { sourceId: 'src', path: 'rows', limit: 0, gap: 10, direction: 'column' },
      },
    });
    const derived = derive().slide;
    const root = derived.nodes[derived.rootId]!;
    expect(root.childIds).toHaveLength(3);
    for (const id of root.childIds) expect(derived.nodes[id]).toBeDefined();
  });

  it('returns the same slide when there is no data to apply', () => {
    const slide = session.document.slides[slideId]!;
    expect(applyData(slide, []).slide).toBe(slide);
  });

  it('recognises a repeated id', () => {
    expect(isRepeatedNodeId(repeatedNodeId('abc', 3))).toBe(true);
    expect(isRepeatedNodeId('abc')).toBe(false);
  });

  it('refuses a repeater pointing at a source that does not exist', () => {
    const result = session.execute({
      type: 'data.setRepeater',
      payload: {
        slideId,
        nodeId,
        repeater: { sourceId: 'gone', path: '', limit: 0, gap: 0, direction: 'column' },
      },
    });
    expect(result.ok).toBe(false);
  });

  it('undoes a binding', () => {
    session.execute({
      type: 'data.bind',
      payload: { slideId, nodeId, targetPath: 'props.text', sourceId: 'src', sourcePath: 'x' },
    });
    expect(session.undo().ok).toBe(true);
    expect(session.document.slides[slideId]?.nodes[nodeId]?.dataBindings).toEqual([]);
  });

  it('refuses a REST source with a non-http URL', () => {
    const result = session.execute({
      type: 'data.createSource',
      payload: { name: 'Bad', kind: 'rest', url: 'file:///etc/passwd' },
    });
    // The schema accepts any string; the command is where the rule lives, so a
    // project file edited by hand is checked too.
    expect(result.ok).toBe(false);
  });

  it('stores a snapshot and can undo the refresh', () => {
    session.execute({
      type: 'data.setSnapshot',
      payload: { sourceId: 'src', snapshot: { rows: [{ label: 'Fetched' }] }, snapshotAt: 123 },
    });
    expect(session.document.project.dataSources[0]?.snapshotAt).toBe(123);

    expect(session.undo().ok).toBe(true);
    expect(session.document.project.dataSources[0]?.snapshotAt).toBe(0);
  });
});
