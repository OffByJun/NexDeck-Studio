import { NexDeckError } from '@nexdeck/shared';
import { useState } from 'react';
import { useEditorStore } from '../app/store';

interface ExportDialogProps {
  readonly onClose: () => void;
}

/**
 * The export dialog.
 *
 * Two choices matter and everything else follows from them, so those two are
 * the ones presented plainly: one file or a folder, and whether assets are
 * embedded. The consequence of each is spelled out rather than left to the
 * user to infer from the option name.
 */
export function ExportDialog({ onClose }: ExportDialogProps): React.JSX.Element {
  const document = useEditorStore((s) => s.document);
  const handle = useEditorStore((s) => s.handle);
  const reportError = useEditorStore((s) => s.reportError);
  const pushToast = useEditorStore((s) => s.pushToast);

  const [mode, setMode] = useState<'single-file' | 'folder'>('single-file');
  const [assets, setAssets] = useState<'embed' | 'link' | 'auto'>('auto');
  const [minify, setMinify] = useState(true);
  const [includeNotes, setIncludeNotes] = useState(true);
  const [baseUrl, setBaseUrl] = useState('');
  const [busy, setBusy] = useState(false);

  const slideCount = document?.project.slideOrder.length ?? 0;

  const run = async (): Promise<void> => {
    if (!document || !handle) return;
    setBusy(true);
    try {
      const result = await window.nexDeck.export.html({
        path: handle.path,
        document: document as unknown,
        options: {
          mode,
          // A single file has nowhere to put a linked asset, so the choice
          // simply does not apply there.
          assets: mode === 'single-file' ? 'embed' : assets,
          minify,
          includeNotes,
          ...(baseUrl.trim() ? { baseUrl: baseUrl.trim() } : {}),
        },
      });
      if (!result.ok) throw NexDeckError.from(result.error);
      if (!result.value) return; // the user cancelled the folder dialog

      const { outputDir, bytes, missingAssets } = result.value;
      pushToast({
        kind: missingAssets.length > 0 ? 'warning' : 'success',
        message:
          missingAssets.length > 0
            ? `Exported to ${outputDir}, but ${missingAssets.length} asset file(s) were missing and left as placeholders.`
            : `Exported ${slideCount} slide(s) to ${outputDir} (${formatBytes(bytes)}).`,
      });
      onClose();
    } catch (error) {
      reportError(error, 'The presentation could not be exported');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="nd-dialog__backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="nd-dialog" role="dialog" aria-modal="true" aria-label="Export presentation">
        <h2 className="nd-dialog__title">Export as HTML</h2>
        <p className="nd-dialog__text">
          The result runs in any browser with no server and no NexDeck installed. Arrow keys and
          clicks advance it; F toggles fullscreen, N shows speaker notes.
        </p>

        <div className="nd-inspector__grid" style={{ marginBottom: 16 }}>
          <label className="nd-field nd-field--wide">
            <span className="nd-field__label">Output</span>
            <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
              <option value="single-file">
                One .html file — everything inlined, easy to email
              </option>
              <option value="folder">Folder — index.html plus assets/, for static hosting</option>
            </select>
          </label>

          {mode === 'folder' && (
            <>
              <label className="nd-field nd-field--wide">
                <span className="nd-field__label">Assets</span>
                <select value={assets} onChange={(e) => setAssets(e.target.value as typeof assets)}>
                  <option value="auto">Auto — inline small files, link large ones</option>
                  <option value="link">Always link — smallest HTML</option>
                  <option value="embed">Always inline — no extra files</option>
                </select>
              </label>
              <label className="nd-field nd-field--wide">
                <span className="nd-field__label">
                  Base URL (for hosting under a sub-path, e.g. GitHub Pages)
                </span>
                <input
                  value={baseUrl}
                  placeholder="/my-deck/"
                  onChange={(e) => setBaseUrl(e.target.value)}
                />
              </label>
            </>
          )}

          <label className="nd-field nd-field__row">
            <input
              type="checkbox"
              style={{ width: 'auto' }}
              checked={minify}
              onChange={(e) => setMinify(e.target.checked)}
            />
            <span className="nd-field__label">Minify</span>
          </label>
          <label className="nd-field nd-field__row">
            <input
              type="checkbox"
              style={{ width: 'auto' }}
              checked={includeNotes}
              onChange={(e) => setIncludeNotes(e.target.checked)}
            />
            <span className="nd-field__label">Include speaker notes</span>
          </label>
        </div>

        <div className="nd-dialog__actions">
          <button className="nd-button" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            className="nd-button nd-button--primary"
            onClick={() => void run()}
            disabled={busy}
          >
            {busy ? 'Exporting…' : 'Choose folder and export'}
          </button>
        </div>
      </div>
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} kB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
