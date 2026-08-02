import { placementBoxFor } from '@nexdeck/command-system';
import type { AssetRecord } from '@nexdeck/document-schema';
import { NexDeckError } from '@nexdeck/shared';
import { useCallback, useEffect, useState } from 'react';
import { buildAssetUrl } from '../app/asset-urls';
import { useActiveSlide, useEditorStore } from '../app/store';

/**
 * The asset browser.
 *
 * Importing copies the file into the project folder and records it in the
 * manifest through a command, so the import is undoable and the project stays
 * self-contained — a deck that references a file on the user's desktop breaks
 * the moment it is moved or shared.
 */
export function AssetsPanel(): React.JSX.Element {
  const slide = useActiveSlide();
  const handle = useEditorStore((s) => s.handle);
  const assets = useEditorStore((s) => s.document?.assets.assets) ?? {};
  const viewport = useEditorStore((s) => s.document?.project.defaultViewport);
  const document = useEditorStore((s) => s.document);
  const run = useEditorStore((s) => s.run);
  const reportError = useEditorStore((s) => s.reportError);
  const pushToast = useEditorStore((s) => s.pushToast);

  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState<readonly string[]>([]);

  const records = Object.values(assets)
    .filter((a) => a.fileName.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => b.importedAt - a.importedAt);

  /** Which asset ids are referenced by at least one node. */
  const used = new Set<string>();
  for (const s of Object.values(document?.slides ?? {})) {
    for (const node of Object.values(s.nodes)) {
      if (typeof node.props.assetId === 'string') used.add(node.props.assetId);
      for (const fill of node.style.fills) {
        if (fill.kind === 'image') used.add(fill.assetId);
      }
    }
  }

  const audit = useCallback(async () => {
    if (!handle) return;
    const result = await window.nexDeck.assets.audit({
      path: handle.path,
      existing: assets as unknown,
    });
    if (result.ok) setMissing(result.value.missing);
    // A failed audit is diagnostic only; it must not interrupt editing.
  }, [handle, assets]);

  useEffect(() => {
    void audit();
  }, [audit]);

  const importAssets = async (): Promise<void> => {
    if (!handle) return;
    setBusy(true);
    try {
      const result = await window.nexDeck.assets.import({
        path: handle.path,
        existing: assets as unknown,
      });
      if (!result.ok) throw NexDeckError.from(result.error);
      if (result.value.length === 0) return; // cancelled

      const imported = result.value.map((i) => i.record as AssetRecord);
      run({ type: 'asset.import', payload: { records: imported } } as never);

      const reused = result.value.filter((i) => i.deduplicated).length;
      if (reused > 0) {
        pushToast({
          kind: 'info',
          message: `${reused} file(s) were already in this project and were reused rather than copied again.`,
        });
      }
    } catch (error) {
      reportError(error, 'The assets could not be imported');
    } finally {
      setBusy(false);
    }
  };

  const removeAsset = async (record: AssetRecord): Promise<void> => {
    if (!handle) return;
    if (used.has(record.id)) {
      pushToast({
        kind: 'warning',
        message: `"${record.fileName}" is still used on a slide. Remove those layers first.`,
      });
      return;
    }
    // The manifest entry goes through a command (undoable); the file is deleted
    // by main, deliberately and only here.
    run({ type: 'asset.delete', payload: { assetIds: [record.id] } } as never);
    const result = await window.nexDeck.assets.delete({
      path: handle.path,
      record: record as unknown,
    });
    if (!result.ok) reportError(result.error, 'The asset file could not be deleted');
    void audit();
  };

  const place = (record: AssetRecord): void => {
    if (!slide || !viewport) return;
    const box = placementBoxFor(record, viewport);
    run({
      type: 'node.create',
      payload: {
        slideId: slide.id,
        parentId: slide.rootId,
        type: 'image',
        name: record.fileName,
        props: { assetId: record.id, alt: '', fit: 'contain' },
        transform: box,
      },
    } as never);
  };

  return (
    <div className="nd-panel">
      <div className="nd-panel__header">
        <span>Assets ({Object.keys(assets).length})</span>
        <button
          className="nd-button"
          onClick={() => void importAssets()}
          disabled={!handle || busy}
        >
          Import…
        </button>
      </div>

      <div style={{ padding: '6px 8px', borderBottom: '1px solid var(--nd-border)' }}>
        <input
          value={filter}
          placeholder="Filter by file name"
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>

      <div className="nd-panel__body">
        {records.length === 0 ? (
          <div className="nd-empty">
            {Object.keys(assets).length === 0
              ? 'No assets yet. Import images, video, audio or fonts — they are copied into the project folder so the deck stays self-contained.'
              : 'No assets match that filter.'}
          </div>
        ) : (
          <div className="nd-assets__grid">
            {records.map((record) => {
              const isMissing = missing.includes(record.id);
              const isImage = record.kind === 'image' || record.kind === 'svg';
              return (
                <div
                  key={record.id}
                  className={`nd-assets__item${isMissing ? ' nd-assets__item--missing' : ''}`}
                  title={`${record.fileName}\n${formatBytes(record.byteSize)}${
                    record.width ? ` · ${record.width}×${record.height}` : ''
                  }${isMissing ? '\nThe file is missing from the project folder.' : ''}`}
                >
                  <div className="nd-assets__thumb">
                    {isMissing ? (
                      <span className="nd-assets__badge">missing</span>
                    ) : isImage && handle ? (
                      <img src={buildAssetUrl(handle.assetToken, record.path)} alt="" />
                    ) : (
                      <span className="nd-assets__badge">{record.kind}</span>
                    )}
                  </div>
                  <span className="nd-assets__name">{record.fileName}</span>
                  <div className="nd-assets__actions">
                    <button
                      className="nd-button"
                      disabled={!slide || !isImage || isMissing}
                      title={
                        isImage
                          ? 'Add to this slide'
                          : `Placing a ${record.kind} asset on a slide is not implemented yet.`
                      }
                      onClick={() => place(record)}
                    >
                      Place
                    </button>
                    <button
                      className="nd-button nd-button--danger"
                      title={used.has(record.id) ? 'In use on a slide' : 'Delete this asset'}
                      onClick={() => void removeAsset(record)}
                    >
                      ✕
                    </button>
                  </div>
                  {!used.has(record.id) && <span className="nd-assets__unused">unused</span>}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} kB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
