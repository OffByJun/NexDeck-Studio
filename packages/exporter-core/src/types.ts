import type { AssetRecord, NexDeckDocument } from '@nexdeck/document-schema';

/**
 * Export options.
 *
 * The two that actually change the output shape are `mode` and `assets`.
 * Everything else is a knob on top of them.
 */
export interface ExportHtmlOptions {
  /**
   * `single-file` inlines everything into one `.html` — the format you can
   * email. `folder` writes an `index.html` plus an `assets/` directory, which
   * is what a static host or GitHub Pages wants and what keeps a deck with
   * 200 MB of video usable.
   */
  readonly mode?: 'single-file' | 'folder';
  /**
   * `embed` turns every asset into a data URI; `link` leaves them as files.
   * `auto` embeds small assets and links large ones, which is what most decks
   * want: no extra files for a few logos, no 300 MB HTML for a video.
   */
  readonly assets?: 'embed' | 'link' | 'auto';
  /** Assets above this many bytes are linked rather than embedded in `auto`. */
  readonly embedLimitBytes?: number;
  /** Collapses whitespace in the emitted HTML and CSS. */
  readonly minify?: boolean;
  /** Prefix for asset URLs, for hosting under a sub-path. */
  readonly baseUrl?: string;
  /** Include speaker notes in the output (hidden, for the presenter view). */
  readonly includeNotes?: boolean;
  /** Document title; defaults to the project name. */
  readonly title?: string;
  /** Restricts the export to these slide ids, in presentation order. */
  readonly slideIds?: readonly string[];
}

export interface ExportFile {
  /** Path relative to the output directory, POSIX separators. */
  readonly path: string;
  readonly contents: string | Uint8Array;
}

export interface ExportResult {
  readonly files: readonly ExportFile[];
  /** Assets that could not be read, so the caller can warn rather than fail. */
  readonly missingAssets: readonly string[];
  readonly bytes: number;
}

/**
 * Reads an asset's bytes.
 *
 * Injected because the exporter runs in three places with different access:
 * Electron main (real filesystem), the CLI (same), and tests (in-memory). The
 * exporter itself never touches a filesystem.
 */
export type ReadAsset = (record: AssetRecord) => Promise<Uint8Array | undefined>;

export interface ExportContext {
  readonly document: NexDeckDocument;
  readonly readAsset: ReadAsset;
  readonly options: ExportHtmlOptions;
}
