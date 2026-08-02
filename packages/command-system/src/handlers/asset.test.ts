import { createProject, type AssetRecord, type NexDeckDocument } from '@nexdeck/document-schema';
import { beforeEach, describe, expect, it } from 'vitest';
import { placementBoxFor } from './asset';
import { createDefaultCommandRegistry } from './index';
import { DocumentSession } from '../session';

function record(overrides: Partial<AssetRecord> = {}): AssetRecord {
  return {
    id: 'asset-1',
    kind: 'image',
    path: 'assets/logo-abc12345.png',
    fileName: 'logo.png',
    byteSize: 2048,
    mimeType: 'image/png',
    hash: 'abc12345',
    width: 800,
    height: 400,
    tags: [],
    importedAt: 1_700_000_000_000,
    metadata: {},
    ...overrides,
  };
}

describe('asset commands', () => {
  let session: DocumentSession;
  let slideId: string;

  beforeEach(() => {
    const doc: NexDeckDocument = createProject({ name: 'Assets', now: 1_700_000_000_000 });
    session = new DocumentSession(doc, { registry: createDefaultCommandRegistry() });
    slideId = doc.project.slideOrder[0] as string;
  });

  it('records an import in the manifest and marks assets dirty', () => {
    const result = session.execute({ type: 'asset.import', payload: { records: [record()] } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(session.document.assets.assets['asset-1']).toBeDefined();
    expect(result.value.changes.assets).toBe(true);
    // Importing touches no slide, so no slide file needs rewriting.
    expect(result.value.changes.slides).toEqual([]);
  });

  it('undoes an import', () => {
    session.execute({ type: 'asset.import', payload: { records: [record()] } });
    expect(session.undo().ok).toBe(true);
    expect(session.document.assets.assets['asset-1']).toBeUndefined();
  });

  it('treats re-recording the same asset as a no-op', () => {
    session.execute({ type: 'asset.import', payload: { records: [record()] } });
    const again = session.execute({ type: 'asset.import', payload: { records: [record()] } });
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.value.recorded).toBe(false);
    expect(Object.keys(session.document.assets.assets)).toHaveLength(1);
  });

  it('restores the exact record when a deletion is undone', () => {
    session.execute({ type: 'asset.import', payload: { records: [record()] } });
    const before = session.document.assets.assets['asset-1'];

    session.execute({ type: 'asset.delete', payload: { assetIds: ['asset-1'] } });
    expect(session.document.assets.assets['asset-1']).toBeUndefined();

    expect(session.undo().ok).toBe(true);
    expect(session.document.assets.assets['asset-1']).toEqual(before);
  });

  it('rejects an update to a field the import decided', () => {
    session.execute({ type: 'asset.import', payload: { records: [record()] } });
    const result = session.execute({
      type: 'asset.update',
      payload: { assetId: 'asset-1', changes: { hash: 'tampered' } },
    });
    expect(result.ok).toBe(false);
  });

  it('repoints every reference when an asset is replaced', () => {
    session.execute({
      type: 'asset.import',
      payload: { records: [record(), record({ id: 'asset-2', hash: 'def' })] },
    });

    const slide = session.document.slides[slideId]!;
    session.execute({
      type: 'node.create',
      payload: {
        slideId,
        parentId: slide.rootId,
        type: 'image',
        props: { assetId: 'asset-1', alt: '', fit: 'contain' },
      },
    });
    const imageId = session.editor.selection[0] as string;

    session.execute({
      type: 'node.create',
      payload: {
        slideId,
        parentId: slide.rootId,
        type: 'shape',
        style: { fills: [{ kind: 'image', assetId: 'asset-1', fit: 'cover' }] },
      },
    });
    const shapeId = session.editor.selection[0] as string;

    const result = session.execute({
      type: 'asset.replace',
      payload: { fromAssetId: 'asset-1', toAssetId: 'asset-2' },
    });
    expect(result.ok).toBe(true);

    const current = session.document.slides[slideId]!;
    expect(current.nodes[imageId]?.props.assetId).toBe('asset-2');
    const fill = current.nodes[shapeId]?.style.fills[0];
    expect(fill?.kind === 'image' && fill.assetId).toBe('asset-2');

    expect(session.undo().ok).toBe(true);
    expect(session.document.slides[slideId]?.nodes[imageId]?.props.assetId).toBe('asset-1');
  });

  it('refuses to replace with an asset the project does not have', () => {
    session.execute({ type: 'asset.import', payload: { records: [record()] } });
    const result = session.execute({
      type: 'asset.replace',
      payload: { fromAssetId: 'asset-1', toAssetId: 'nope' },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('ASSET_NOT_FOUND');
  });

  it('rejects a node referencing an asset the project does not have', () => {
    const slide = session.document.slides[slideId]!;
    const result = session.execute({
      type: 'node.create',
      payload: {
        slideId,
        parentId: slide.rootId,
        type: 'image',
        props: { assetId: 'never-imported', alt: '', fit: 'contain' },
      },
    });
    // Caught by document validation, which runs after every command.
    expect(result.ok).toBe(false);
  });
});

describe('placementBoxFor', () => {
  it('keeps the image aspect ratio and centres it', () => {
    const box = placementBoxFor(record({ width: 1600, height: 800 }), {
      width: 1920,
      height: 1080,
    });
    expect(box.width / box.height).toBeCloseTo(2, 5);
    expect(box.width).toBe(800);
    expect(box.x).toBe(560);
  });

  it('does not upscale a small image', () => {
    const box = placementBoxFor(record({ width: 120, height: 60 }), { width: 1920, height: 1080 });
    expect(box.width).toBe(120);
  });

  it('falls back to a default box when dimensions are unknown', () => {
    const box = placementBoxFor(
      { ...record(), width: undefined, height: undefined },
      { width: 1920, height: 1080 },
    );
    expect(box.width).toBeGreaterThan(0);
    expect(box.height).toBeGreaterThan(0);
  });
});
