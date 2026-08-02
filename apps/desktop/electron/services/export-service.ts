import path from 'node:path';
import type { NexDeckDocument } from '@nexdeck/document-schema';
import { exportHtml, type ExportHtmlOptions } from '@nexdeck/exporter-core';
import { NexDeckError, slugify } from '@nexdeck/shared';
import type { NodeFileSystem } from './node-fs';
import type { PathGuard } from './path-guard';

/**
 * Writes exports to disk.
 *
 * The exporter itself produces files in memory and never touches a filesystem;
 * this is the only place that writes them. Keeping the split means the CLI can
 * reuse the same export with a different writer, and the tests can assert on
 * bytes without a temp directory.
 */
export class ExportService {
  readonly #fs: NodeFileSystem;
  readonly #guard: PathGuard;

  constructor(fs: NodeFileSystem, guard: PathGuard) {
    this.#fs = fs;
    this.#guard = guard;
  }

  async exportHtml(options: {
    projectRoot: string;
    outputDir: string;
    document: NexDeckDocument;
    exportOptions: ExportHtmlOptions;
  }): Promise<{
    outputDir: string;
    files: string[];
    bytes: number;
    missingAssets: readonly string[];
  }> {
    const projectRoot = this.#guard.assertAllowed(options.projectRoot, 'The project folder');
    // The output directory is chosen in a native dialog, so it becomes an
    // allowed root at that moment — the same rule every other write follows.
    const outputRoot = this.#guard.allowRoot(options.outputDir);

    const result = await exportHtml({
      document: options.document,
      options: options.exportOptions,
      readAsset: async (record) => {
        try {
          // Asset paths come from project data, which is untrusted like any
          // other input: re-check rather than trusting the manifest.
          const filePath = path.resolve(projectRoot, record.path);
          this.#guard.assertAllowed(filePath, 'That asset');
          return await this.#fs.readFile(filePath);
        } catch (error) {
          console.warn('[nexdeck] An asset could not be read for export.', record.path, error);
          return undefined;
        }
      },
    });
    if (!result.ok) throw result.error;

    // Everything is generated before anything is written, so a failure halfway
    // through cannot leave a half-exported folder that looks complete.
    const deckFolder =
      (options.exportOptions.mode ?? 'single-file') === 'folder'
        ? path.join(outputRoot, slugify(options.document.project.name, 'presentation'))
        : outputRoot;

    const written: string[] = [];
    for (const file of result.value.files) {
      const target = path.join(deckFolder, ...file.path.split('/'));
      await this.#fs.makeDir(path.dirname(target));
      await this.#fs.writeFileAtomic(target, file.contents);
      written.push(target);
    }

    if (written.length === 0) {
      throw new NexDeckError('IO_FAILED', 'The export produced no files.');
    }

    return {
      outputDir: deckFolder,
      files: written,
      bytes: result.value.bytes,
      missingAssets: result.value.missingAssets,
    };
  }
}
