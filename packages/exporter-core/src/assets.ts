import type { AssetRecord } from '@nexdeck/document-schema';
import type { ExportFile, ExportHtmlOptions, ReadAsset } from './types';

/**
 * Decides how each asset reaches the exported deck.
 *
 * Resolution happens up front, before any HTML is generated, so that the
 * renderer can be handed a plain `assetId -> url` function and stay ignorant of
 * embedding, base URLs and missing files.
 */
export interface ResolvedAssets {
  /** `assetId -> url` for the exported document. */
  readonly urls: ReadonlyMap<string, string>;
  /** Files that must be written alongside the HTML. */
  readonly files: readonly ExportFile[];
  /** Ids whose bytes could not be read. */
  readonly missing: readonly string[];
}

const DEFAULT_EMBED_LIMIT = 512 * 1024;

function toBase64(bytes: Uint8Array): string {
  // Chunked so a large asset does not blow the argument limit of `apply`.
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  if (typeof btoa === 'function') return btoa(binary);
  // Node has no `btoa` in every context the exporter runs in.
  return Buffer.from(bytes).toString('base64');
}

function shouldEmbed(record: AssetRecord, options: ExportHtmlOptions): boolean {
  const mode = options.assets ?? 'auto';
  // A single-file export has nowhere to put a linked asset, so embedding is not
  // a preference there — it is the only thing that can work.
  if ((options.mode ?? 'single-file') === 'single-file') return true;
  if (mode === 'embed') return true;
  if (mode === 'link') return false;
  return record.byteSize <= (options.embedLimitBytes ?? DEFAULT_EMBED_LIMIT);
}

/**
 * Reads and places every asset the deck references.
 *
 * Only referenced assets are exported: an imported-but-unused image should not
 * inflate the file the user sends to someone.
 */
export async function resolveAssets(
  assets: Readonly<Record<string, AssetRecord>>,
  usedIds: ReadonlySet<string>,
  readAsset: ReadAsset,
  options: ExportHtmlOptions,
): Promise<ResolvedAssets> {
  const urls = new Map<string, string>();
  const files: ExportFile[] = [];
  const missing: string[] = [];
  const base = options.baseUrl ? options.baseUrl.replace(/\/+$/, '') + '/' : '';

  for (const id of usedIds) {
    const record = assets[id];
    if (!record) {
      missing.push(id);
      continue;
    }

    const bytes = await readAsset(record);
    if (!bytes) {
      // A missing file is reported, not fatal: the deck still exports, and the
      // placeholder in the output says which image is gone.
      missing.push(id);
      continue;
    }

    if (shouldEmbed(record, options)) {
      const mime = record.mimeType || 'application/octet-stream';
      urls.set(id, `data:${mime};base64,${toBase64(bytes)}`);
    } else {
      const fileName = record.path.split('/').pop() ?? `${id}`;
      const relative = `assets/${fileName}`;
      files.push({ path: relative, contents: bytes });
      urls.set(id, `${base}${relative}`);
    }
  }

  return { urls, files, missing };
}
