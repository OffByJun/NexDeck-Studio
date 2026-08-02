import { fail, ok, type Result } from '@nexdeck/shared';
import { resolveAssets } from './assets';
import { collectUsedAssetIds, renderDeckHtml } from './render-deck';
import type { ExportContext, ExportFile, ExportResult } from './types';

/**
 * Exports a deck as standalone HTML.
 *
 * Produces the files but does not write them: the caller decides where they go,
 * which is what lets the same function serve the desktop app, the CLI and the
 * test suite. Nothing here touches a filesystem.
 */
export async function exportHtml(context: ExportContext): Promise<Result<ExportResult>> {
  const { document, readAsset, options } = context;

  try {
    const used = collectUsedAssetIds(document);
    const resolved = await resolveAssets(document.assets.assets, used, readAsset, options);

    const assetUrl = (assetId: string): string | undefined => resolved.urls.get(assetId);
    const html = renderDeckHtml(document, assetUrl, options);

    const mode = options.mode ?? 'single-file';
    const entry = mode === 'single-file' ? 'presentation.html' : 'index.html';

    const files: ExportFile[] = [{ path: entry, contents: html }];
    if (mode === 'folder') files.push(...resolved.files);

    const bytes = files.reduce(
      (total, file) =>
        total +
        (typeof file.contents === 'string'
          ? new TextEncoder().encode(file.contents).byteLength
          : file.contents.byteLength),
      0,
    );

    return ok({ files, missingAssets: resolved.missing, bytes });
  } catch (cause) {
    return fail('IO_FAILED', 'The presentation could not be exported.', { cause });
  }
}
