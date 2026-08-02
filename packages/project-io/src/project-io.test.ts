import { createDefaultCommandRegistry, DocumentSession } from '@nexdeck/command-system';
import { createProject, type NexDeckDocument } from '@nexdeck/document-schema';
import { describe, expect, it } from 'vitest';
import { joinPath, MemoryFileSystem } from './fs';
import { slidesDirPath } from './layout';
import { loadProject } from './load';
import {
  clearRecoverySnapshots,
  findRecoverableSnapshot,
  listRecoverySnapshots,
  readRecoverySnapshot,
  writeRecoverySnapshot,
} from './recovery';
import { saveProject } from './save';

const ROOT = 'C:/decks/Demo.nexdeck';

function newDoc(): NexDeckDocument {
  return createProject({ name: 'Demo deck', now: 1_700_000_000_000 });
}

function newSession(doc: NexDeckDocument): DocumentSession {
  return new DocumentSession(doc, { registry: createDefaultCommandRegistry() });
}

describe('saveProject / loadProject', () => {
  it('round-trips a project through disk without losing anything', async () => {
    const fs = new MemoryFileSystem();
    const doc = newDoc();

    const saved = await saveProject(fs, ROOT, doc);
    expect(saved.ok).toBe(true);

    const loaded = await loadProject(fs, ROOT);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    expect(loaded.value.document.slides).toEqual(doc.slides);
    expect(loaded.value.document.project.slideOrder).toEqual(doc.project.slideOrder);
    expect(loaded.value.document.theme).toEqual(doc.theme);
    expect(loaded.value.issues.filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('writes one file per slide, named by position and slug', async () => {
    const fs = new MemoryFileSystem();
    const session = newSession(newDoc());
    session.execute({ type: 'slide.create', payload: { name: 'Problem' } });
    session.execute({ type: 'slide.create', payload: { name: 'Demo' } });

    await saveProject(fs, ROOT, session.document);
    const files = await fs.readDir(slidesDirPath(ROOT));
    expect(files).toEqual(['001-title.json', '002-problem.json', '003-demo.json']);
  });

  it('an incremental save rewrites only the slides that changed', async () => {
    const fs = new MemoryFileSystem();
    const session = newSession(newDoc());
    session.execute({ type: 'slide.create', payload: { name: 'Second' } });
    await saveProject(fs, ROOT, session.document);

    const firstSlideId = session.document.project.slideOrder[0] as string;
    const slide = session.document.slides[firstSlideId]!;
    const result = session.execute({
      type: 'node.create',
      payload: { slideId: firstSlideId, parentId: slide.rootId, type: 'shape' },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const saved = await saveProject(fs, ROOT, session.document, { changes: result.value.changes });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;

    expect(saved.value.written).toEqual([joinPath(slidesDirPath(ROOT), '001-title.json')]);
  });

  it('renames slide files when the presentation order changes, leaving no strays', async () => {
    const fs = new MemoryFileSystem();
    const session = newSession(newDoc());
    session.execute({ type: 'slide.create', payload: { name: 'Second' } });
    await saveProject(fs, ROOT, session.document);

    const secondId = session.document.project.slideOrder[1] as string;
    const result = session.execute({
      type: 'slide.reorder',
      payload: { slideId: secondId, toIndex: 0 },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    await saveProject(fs, ROOT, session.document, { changes: result.value.changes });
    const files = await fs.readDir(slidesDirPath(ROOT));
    expect(files).toEqual(['001-second.json', '002-title.json']);
  });

  it('removes the file of a deleted slide', async () => {
    const fs = new MemoryFileSystem();
    const session = newSession(newDoc());
    session.execute({ type: 'slide.create', payload: { name: 'Second' } });
    await saveProject(fs, ROOT, session.document);

    const secondId = session.document.project.slideOrder[1] as string;
    const result = session.execute({ type: 'slide.delete', payload: { slideIds: [secondId] } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    await saveProject(fs, ROOT, session.document, { changes: result.value.changes });
    expect(await fs.readDir(slidesDirPath(ROOT))).toEqual(['001-title.json']);
  });

  it('survives edits made after a save and reloaded from disk', async () => {
    const fs = new MemoryFileSystem();
    const session = newSession(newDoc());
    const slideId = session.document.project.slideOrder[0] as string;
    const slide = session.document.slides[slideId]!;

    session.execute({
      type: 'node.create',
      payload: {
        slideId,
        parentId: slide.rootId,
        type: 'text',
        name: 'Headline',
        props: { text: 'NexDeck Studio' },
        transform: { x: 160, y: 240, width: 1200, height: 200 },
      },
    });
    await saveProject(fs, ROOT, session.document);

    const loaded = await loadProject(fs, ROOT);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.value.document.slides[slideId]).toEqual(session.document.slides[slideId]);
  });

  it('reports a missing project rather than throwing', async () => {
    const fs = new MemoryFileSystem();
    const result = await loadProject(fs, 'C:/decks/Nothing.nexdeck');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('PROJECT_NOT_FOUND');
  });

  it('skips a damaged slide file but still opens the rest of the deck', async () => {
    const fs = new MemoryFileSystem();
    const session = newSession(newDoc());
    session.execute({ type: 'slide.create', payload: { name: 'Second' } });
    await saveProject(fs, ROOT, session.document);

    await fs.writeFile(joinPath(slidesDirPath(ROOT), '002-second.json'), '{ not json');

    const loaded = await loadProject(fs, ROOT);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(Object.keys(loaded.value.document.slides)).toHaveLength(1);
    expect(loaded.value.issues.map((i) => i.code)).toContain('SLIDE_UNREADABLE');
  });

  it('falls back to the default theme when theme.json is unreadable', async () => {
    const fs = new MemoryFileSystem();
    await saveProject(fs, ROOT, newDoc());
    await fs.writeFile(joinPath(ROOT, 'theme.json'), '{ "schemaVersion": 1, "id": 5 }');

    const loaded = await loadProject(fs, ROOT);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.value.document.theme.id).toBe('default');
    expect(loaded.value.issues.map((i) => i.code)).toContain('THEME_UNREADABLE');
  });

  it('refuses a project written by a newer build instead of downgrading it', async () => {
    const fs = new MemoryFileSystem();
    const doc = newDoc();
    await saveProject(fs, ROOT, doc);
    const raw = JSON.parse(await fs.readTextFile(joinPath(ROOT, 'project.json'))) as Record<
      string,
      unknown
    >;
    await fs.writeFile(
      joinPath(ROOT, 'project.json'),
      JSON.stringify({ ...raw, schemaVersion: 99 }),
    );

    const loaded = await loadProject(fs, ROOT);
    expect(loaded.ok).toBe(false);
    if (!loaded.ok) expect(loaded.error.code).toBe('SCHEMA_VERSION_UNSUPPORTED');
  });

  it('leaves no temporary files behind after a save', async () => {
    const fs = new MemoryFileSystem();
    await saveProject(fs, ROOT, newDoc());
    expect(fs.snapshot().filter((p) => p.endsWith('.tmp'))).toEqual([]);
  });
});

describe('components on disk', () => {
  it('writes each component to its own file and reads it back', async () => {
    const fs = new MemoryFileSystem();
    const session = newSession(newDoc());
    const slideId = session.document.project.slideOrder[0] as string;
    const slide = session.document.slides[slideId]!;

    session.execute({
      type: 'node.create',
      payload: { slideId, parentId: slide.rootId, type: 'shape', name: 'Card' },
    });
    const nodeId = session.editor.selection[0] as string;
    const created = session.execute({
      type: 'component.create',
      payload: { slideId, nodeId, name: 'Card' },
    });
    expect(created.ok).toBe(true);

    await saveProject(fs, ROOT, session.document);
    const loaded = await loadProject(fs, ROOT);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    expect(loaded.value.document.components).toEqual(session.document.components);
    expect(loaded.value.issues.filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('removes the file of a component that was undone away', async () => {
    const fs = new MemoryFileSystem();
    const session = newSession(newDoc());
    const slideId = session.document.project.slideOrder[0] as string;
    const slide = session.document.slides[slideId]!;

    session.execute({
      type: 'node.create',
      payload: { slideId, parentId: slide.rootId, type: 'shape', name: 'Card' },
    });
    const nodeId = session.editor.selection[0] as string;
    session.execute({ type: 'component.create', payload: { slideId, nodeId, name: 'Card' } });
    await saveProject(fs, ROOT, session.document);

    const componentId = Object.keys(session.document.components)[0] as string;
    expect(await fs.exists(joinPath(ROOT, 'components', `${componentId}.json`))).toBe(true);

    session.undo();
    const result = await saveProject(fs, ROOT, session.document, {
      changes: {
        project: false,
        theme: false,
        assets: false,
        slides: [slideId],
        components: [componentId],
        nodes: {},
      },
    });
    expect(result.ok).toBe(true);
    expect(await fs.exists(joinPath(ROOT, 'components', `${componentId}.json`))).toBe(false);
  });
});

describe('crash recovery', () => {
  it('offers a snapshot that is newer than the last save', async () => {
    const fs = new MemoryFileSystem();
    const session = newSession(newDoc());
    await saveProject(fs, ROOT, session.document, { now: 1000 });

    const slideId = session.document.project.slideOrder[0] as string;
    const slide = session.document.slides[slideId]!;
    session.execute({
      type: 'node.create',
      payload: { slideId, parentId: slide.rootId, type: 'shape' },
    });

    const written = await writeRecoverySnapshot(fs, ROOT, session.document, {
      sessionId: 'session-abcdef12',
      now: 2000,
    });
    expect(written.ok).toBe(true);

    const found = await findRecoverableSnapshot(fs, ROOT, 1000);
    expect(found).toBeDefined();
    expect(found?.reason).toBe('autosave');
  });

  it('does not offer a snapshot older than the last save', async () => {
    const fs = new MemoryFileSystem();
    const doc = newDoc();
    await writeRecoverySnapshot(fs, ROOT, doc, { sessionId: 'session-1', now: 1000 });
    expect(await findRecoverableSnapshot(fs, ROOT, 5000)).toBeUndefined();
  });

  it('restores the unsaved document from a snapshot', async () => {
    const fs = new MemoryFileSystem();
    const session = newSession(newDoc());
    await saveProject(fs, ROOT, session.document, { now: 1000 });

    const slideId = session.document.project.slideOrder[0] as string;
    const slide = session.document.slides[slideId]!;
    session.execute({
      type: 'node.create',
      payload: { slideId, parentId: slide.rootId, type: 'text', props: { text: 'unsaved' } },
    });
    const unsaved = session.document;

    await writeRecoverySnapshot(fs, ROOT, unsaved, { sessionId: 'session-1', now: 2000 });

    // What is on disk is still the older version...
    const fromDisk = await loadProject(fs, ROOT);
    expect(fromDisk.ok).toBe(true);
    if (fromDisk.ok) {
      expect(Object.keys(fromDisk.value.document.slides[slideId]!.nodes)).toHaveLength(1);
    }

    // ...but the snapshot has the edit.
    const snapshots = await listRecoverySnapshots(fs, ROOT);
    expect(snapshots).toHaveLength(1);
    const restored = await readRecoverySnapshot(fs, ROOT, snapshots[0]!.fileName);
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.value.document).toEqual(JSON.parse(JSON.stringify(unsaved)));
    }
  });

  it('prunes old snapshots down to the limit', async () => {
    const fs = new MemoryFileSystem();
    const doc = newDoc();
    for (let i = 0; i < 8; i++) {
      await writeRecoverySnapshot(fs, ROOT, doc, {
        sessionId: `session-${i}`,
        now: 1000 + i,
        limit: 3,
      });
    }
    const snapshots = await listRecoverySnapshots(fs, ROOT);
    expect(snapshots).toHaveLength(3);
    expect(snapshots[0]?.createdAt).toBe(1007);
  });

  it('clears snapshots after a clean save', async () => {
    const fs = new MemoryFileSystem();
    const doc = newDoc();
    await writeRecoverySnapshot(fs, ROOT, doc, { sessionId: 'session-1', now: 1000 });
    await clearRecoverySnapshots(fs, ROOT);
    expect(await listRecoverySnapshots(fs, ROOT)).toEqual([]);
  });
});
