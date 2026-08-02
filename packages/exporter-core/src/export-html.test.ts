import { createDefaultCommandRegistry, DocumentSession } from '@nexdeck/command-system';
import { createProject, type AssetRecord, type NexDeckDocument } from '@nexdeck/document-schema';
import { describe, expect, it } from 'vitest';
import { exportHtml } from './export-html';
import { collectUsedAssetIds } from './render-deck';
import type { ExportHtmlOptions } from './types';

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function newSession(): { session: DocumentSession; slideId: string } {
  const doc: NexDeckDocument = createProject({ name: 'Export deck', now: 1_700_000_000_000 });
  return {
    session: new DocumentSession(doc, { registry: createDefaultCommandRegistry() }),
    slideId: doc.project.slideOrder[0] as string,
  };
}

function assetRecord(overrides: Partial<AssetRecord> = {}): AssetRecord {
  return {
    id: 'asset-1',
    kind: 'image',
    path: 'assets/logo-abc12345.png',
    fileName: 'logo.png',
    byteSize: PNG_BYTES.length,
    mimeType: 'image/png',
    hash: 'abc12345',
    width: 400,
    height: 200,
    tags: [],
    importedAt: 1_700_000_000_000,
    metadata: {},
    ...overrides,
  };
}

async function exportOf(
  document: NexDeckDocument,
  options: ExportHtmlOptions = {},
  // `null` means "the file cannot be read". Not `undefined`: passing that
  // explicitly would still fall back to the default parameter.
  bytes: Uint8Array | null = PNG_BYTES,
) {
  const result = await exportHtml({
    document,
    readAsset: async () => bytes ?? undefined,
    options,
  });
  if (!result.ok) throw result.error;
  return result.value;
}

function htmlOf(files: readonly { path: string; contents: string | Uint8Array }[]): string {
  const entry = files.find((f) => f.path.endsWith('.html'));
  return typeof entry?.contents === 'string' ? entry.contents : '';
}

describe('exportHtml', () => {
  it('produces one self-contained file by default', async () => {
    const { session } = newSession();
    const result = await exportOf(session.document);

    expect(result.files).toHaveLength(1);
    expect(result.files[0]?.path).toBe('presentation.html');
    const html = htmlOf(result.files);
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('</html>');
    // No external references at all: that is what "self-contained" has to mean.
    expect(html).not.toMatch(/<link[^>]+href="http/);
    expect(html).not.toMatch(/<script[^>]+src=/);
  });

  it('renders every slide in presentation order', async () => {
    const { session } = newSession();
    session.execute({ type: 'slide.create', payload: { name: 'Second' } });
    session.execute({ type: 'slide.create', payload: { name: 'Third' } });

    const html = htmlOf((await exportOf(session.document)).files);
    const order = session.document.project.slideOrder;
    const positions = order.map((id) => html.indexOf(`data-slide-id="${id}"`));

    expect(positions.every((p) => p >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it('renders text content and escapes it', async () => {
    const { session, slideId } = newSession();
    const slide = session.document.slides[slideId]!;
    session.execute({
      type: 'node.create',
      payload: {
        slideId,
        parentId: slide.rootId,
        type: 'text',
        props: { text: '<script>alert(1)</script>' },
      },
    });

    const html = htmlOf((await exportOf(session.document)).files);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert(1)');
  });

  it('places nodes at the boxes the layout engine computed', async () => {
    const { session, slideId } = newSession();
    const slide = session.document.slides[slideId]!;
    session.execute({
      type: 'node.create',
      payload: {
        slideId,
        parentId: slide.rootId,
        type: 'shape',
        transform: { x: 120, y: 240, width: 300, height: 150 },
      },
    });

    const html = htmlOf((await exportOf(session.document)).files);
    expect(html).toContain('left:120px');
    expect(html).toContain('top:240px');
    expect(html).toContain('width:300px');
  });

  it('lays out an auto-layout container the same way the canvas does', async () => {
    const { session, slideId } = newSession();
    const slide = session.document.slides[slideId]!;

    session.execute({
      type: 'node.create',
      payload: {
        slideId,
        parentId: slide.rootId,
        type: 'frame',
        name: 'Row',
        transform: { x: 0, y: 0, width: 600, height: 200 },
        layout: { mode: 'flex', direction: 'row', gap: 20 },
      },
    });
    const rowId = session.editor.selection[0] as string;

    for (const name of ['a', 'b']) {
      session.execute({
        type: 'node.create',
        payload: {
          slideId,
          parentId: rowId,
          type: 'shape',
          name,
          transform: { x: 0, y: 0, width: 100, height: 100 },
        },
      });
    }

    const html = htmlOf((await exportOf(session.document)).files);
    // The second child must land at x = 100 + 20, not at its authored 0.
    expect(html).toContain('left:120px');
  });

  it('expands component instances into real markup', async () => {
    const { session, slideId } = newSession();
    const slide = session.document.slides[slideId]!;

    session.execute({
      type: 'node.create',
      payload: { slideId, parentId: slide.rootId, type: 'frame', name: 'Card' },
    });
    const cardId = session.editor.selection[0] as string;
    session.execute({
      type: 'node.create',
      payload: {
        slideId,
        parentId: cardId,
        type: 'text',
        props: { text: 'Inside the component' },
      },
    });
    session.execute({
      type: 'component.create',
      payload: { slideId, nodeId: cardId, name: 'Card' },
    });

    const html = htmlOf((await exportOf(session.document)).files);
    expect(html).toContain('Inside the component');
  });

  it('embeds an image as a data URI in a single-file export', async () => {
    const { session, slideId } = newSession();
    session.execute({ type: 'asset.import', payload: { records: [assetRecord()] } });
    const slide = session.document.slides[slideId]!;
    session.execute({
      type: 'node.create',
      payload: {
        slideId,
        parentId: slide.rootId,
        type: 'image',
        props: { assetId: 'asset-1', alt: 'A logo', fit: 'contain' },
      },
    });

    const result = await exportOf(session.document);
    const html = htmlOf(result.files);
    expect(html).toContain('src="data:image/png;base64,');
    expect(html).toContain('alt="A logo"');
    expect(result.files).toHaveLength(1);
  });

  it('writes assets alongside the page in folder mode', async () => {
    const { session, slideId } = newSession();
    session.execute({ type: 'asset.import', payload: { records: [assetRecord()] } });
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

    const result = await exportOf(session.document, { mode: 'folder', assets: 'link' });
    expect(result.files.map((f) => f.path).sort()).toEqual([
      'assets/logo-abc12345.png',
      'index.html',
    ]);
    expect(htmlOf(result.files)).toContain('src="assets/logo-abc12345.png"');
  });

  it('honours a base URL for sub-path hosting', async () => {
    const { session, slideId } = newSession();
    session.execute({ type: 'asset.import', payload: { records: [assetRecord()] } });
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

    const result = await exportOf(session.document, {
      mode: 'folder',
      assets: 'link',
      baseUrl: '/decks/demo/',
    });
    expect(htmlOf(result.files)).toContain('src="/decks/demo/assets/logo-abc12345.png"');
  });

  it('reports a missing asset instead of failing the export', async () => {
    const { session, slideId } = newSession();
    session.execute({ type: 'asset.import', payload: { records: [assetRecord()] } });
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

    const result = await exportOf(session.document, {}, null);
    expect(result.missingAssets).toEqual(['asset-1']);
    expect(htmlOf(result.files)).toContain('missing from the project');
  });

  it('does not export assets no slide references', async () => {
    const { session } = newSession();
    session.execute({
      type: 'asset.import',
      payload: { records: [assetRecord({ id: 'unused-asset' })] },
    });

    const result = await exportOf(session.document, { mode: 'folder', assets: 'link' });
    expect(result.files.map((f) => f.path)).toEqual(['index.html']);
  });

  it('includes speaker notes but keeps them hidden by default', async () => {
    const { session, slideId } = newSession();
    session.execute({
      type: 'slide.update',
      payload: { slideId, speakerNotes: 'Remember the numbers' },
    });

    const html = htmlOf((await exportOf(session.document)).files);
    expect(html).toContain('Remember the numbers');
    expect(html).toContain('class="nd-notes"');
    expect(html).toContain('.nd-notes { display: none; }');
  });

  it('can omit speaker notes entirely', async () => {
    const { session, slideId } = newSession();
    session.execute({ type: 'slide.update', payload: { slideId, speakerNotes: 'Private' } });

    const html = htmlOf((await exportOf(session.document, { includeNotes: false })).files);
    expect(html).not.toContain('Private');
  });

  it('minifies without mangling text content', async () => {
    const { session, slideId } = newSession();
    const slide = session.document.slides[slideId]!;
    session.execute({
      type: 'node.create',
      payload: { slideId, parentId: slide.rootId, type: 'text', props: { text: 'a  b' } },
    });

    const html = htmlOf((await exportOf(session.document, { minify: true })).files);
    expect(html).toContain('a  b');
    expect(html).not.toContain('>\n<');
  });

  it('exports only the requested slides', async () => {
    const { session, slideId } = newSession();
    session.execute({ type: 'slide.create', payload: { name: 'Second' } });

    const result = await exportOf(session.document, { slideIds: [slideId] });
    const html = htmlOf(result.files);
    expect((html.match(/class="nd-slide"/g) ?? []).length).toBe(1);
  });

  it('emits theme tokens as CSS custom properties', async () => {
    const { session } = newSession();
    const html = htmlOf((await exportOf(session.document)).files);
    expect(html).toContain('--color-brand-primary');
  });
});

describe('animation, steps and transitions in the export', () => {
  it('inlines the evaluator so the deck can sample its own timeline', async () => {
    const { session } = newSession();
    const html = htmlOf((await exportOf(session.document)).files);
    expect(html).toContain('NexDeckAnimation');
    expect(html).toContain('NexDeckAnimationCss');
    // The module syntax must have been cut, or a classic script cannot parse it.
    expect(html).not.toContain('export {');
  });

  it('emits the timeline as data rather than as CSS keyframes', async () => {
    const { session, slideId } = newSession();
    const slide = session.document.slides[slideId]!;
    session.execute({
      type: 'node.create',
      payload: { slideId, parentId: slide.rootId, type: 'shape' },
    });
    const nodeId = session.editor.selection[0] as string;
    session.execute({
      type: 'animation.applyPreset',
      payload: { slideId, nodeIds: [nodeId], presetId: 'fade-in' },
    });

    const html = htmlOf((await exportOf(session.document)).files);
    expect(html).toContain('"propertyPath":"style.opacity"');
    expect(html).not.toContain('@keyframes');
  });

  it('exports presentation steps with their times', async () => {
    const { session, slideId } = newSession();
    session.execute({
      type: 'step.setAll',
      payload: {
        slideId,
        steps: [
          { id: 's1', label: 'Reveal', time: 400, autoAdvanceMs: null, notes: '' },
          { id: 's2', label: 'Emphasise', time: 900, autoAdvanceMs: 1500, notes: '' },
        ],
      },
    });

    const html = htmlOf((await exportOf(session.document)).files);
    expect(html).toContain('"label":"Reveal"');
    expect(html).toContain('"time":900');
    expect(html).toContain('"autoAdvanceMs":1500');
  });

  it('exports the authored slide transition', async () => {
    const { session, slideId } = newSession();
    session.execute({
      type: 'slide.setTransition',
      payload: {
        slideId,
        transition: { kind: 'zoom', durationMs: 700, easing: 'ease-in-out', direction: 'left' },
      },
    });

    const html = htmlOf((await exportOf(session.document)).files);
    expect(html).toContain('"kind":"zoom"');
    expect(html).toContain('"durationMs":700');
  });

  it('emits an @font-face rule for an exported font', async () => {
    const { session } = newSession();
    session.execute({
      type: 'asset.import',
      payload: {
        records: [
          assetRecord({
            id: 'font-1',
            kind: 'font',
            fileName: 'Inter.woff2',
            path: 'assets/inter-abc.woff2',
            mimeType: 'font/woff2',
            hash: 'font',
          }),
        ],
      },
    });
    session.execute({ type: 'theme.update', payload: { changes: { fontAssetIds: ['font-1'] } } });

    const html = htmlOf((await exportOf(session.document)).files);
    expect(html).toContain('@font-face');
    expect(html).toContain('font-family: "Inter"');
    expect(html).toContain('format("woff2")');
  });

  it('omits @font-face when the font file cannot be read', async () => {
    const { session } = newSession();
    session.execute({
      type: 'asset.import',
      payload: {
        records: [assetRecord({ id: 'font-1', kind: 'font', fileName: 'Gone.woff2' })],
      },
    });
    session.execute({ type: 'theme.update', payload: { changes: { fontAssetIds: ['font-1'] } } });

    const html = htmlOf((await exportOf(session.document, {}, null)).files);
    expect(html).not.toContain('@font-face');
  });
});

describe('collectUsedAssetIds', () => {
  it('finds ids in node props, image fills and theme fonts', async () => {
    const { session, slideId } = newSession();
    session.execute({
      type: 'asset.import',
      payload: {
        records: [
          assetRecord({ id: 'a' }),
          assetRecord({ id: 'b', hash: 'b' }),
          assetRecord({ id: 'font', kind: 'font', hash: 'f' }),
        ],
      },
    });
    session.execute({
      type: 'theme.update',
      payload: { changes: { fontAssetIds: ['font'] } },
    });

    const slide = session.document.slides[slideId]!;
    session.execute({
      type: 'node.create',
      payload: {
        slideId,
        parentId: slide.rootId,
        type: 'image',
        props: { assetId: 'a', alt: '', fit: 'contain' },
      },
    });
    session.execute({
      type: 'node.create',
      payload: {
        slideId,
        parentId: slide.rootId,
        type: 'shape',
        style: { fills: [{ kind: 'image', assetId: 'b', fit: 'cover' }] },
      },
    });

    const used = collectUsedAssetIds(session.document);
    expect([...used].sort()).toEqual(['a', 'b', 'font']);
  });
});
