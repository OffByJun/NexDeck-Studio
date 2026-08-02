import { createHash } from 'node:crypto';
import path from 'node:path';
import type { AssetRecord } from '@nexdeck/document-schema';
import { assetRecordSchema } from '@nexdeck/document-schema';
import { ASSETS_DIR, joinPath } from '@nexdeck/project-io';
import { createId, NexDeckError, slugify } from '@nexdeck/shared';
import { assetKindFor, mimeTypeFor, readImageInfo } from './image-info';
import type { NodeFileSystem } from './node-fs';
import type { PathGuard } from './path-guard';

/**
 * Asset import.
 *
 * Files are *copied* into the project folder, never referenced in place. A deck
 * that points at `C:\Users\me\Desktop\logo.png` breaks the moment it is moved,
 * zipped or handed to someone else; a project folder that contains everything
 * it needs does not. The manifest then addresses assets by id and stores a
 * project-relative path, so the folder can be moved anywhere.
 */
export class AssetService {
  readonly #fs: NodeFileSystem;
  readonly #guard: PathGuard;

  constructor(fs: NodeFileSystem, guard: PathGuard) {
    this.#fs = fs;
    this.#guard = guard;
  }

  /**
   * Copies one file into `assets/` and returns the manifest record.
   *
   * Identical content is detected by hash and reuses the existing file, so
   * importing the same logo on ten slides costs one copy. The caller decides
   * whether that means reusing the existing manifest entry too.
   */
  async importFile(
    projectRoot: string,
    sourcePath: string,
    existing: Readonly<Record<string, AssetRecord>>,
  ): Promise<{ record: AssetRecord; deduplicated: boolean }> {
    const root = this.#guard.assertAllowed(projectRoot, 'The project folder');

    const data = await this.#fs.readFile(sourcePath);
    const hash = createHash('sha256').update(data).digest('hex');

    const duplicate = Object.values(existing).find((a) => a.hash === hash);
    if (duplicate && (await this.#fs.exists(path.join(root, duplicate.path)))) {
      return { record: duplicate, deduplicated: true };
    }

    const extension = path.extname(sourcePath).toLowerCase();
    const baseName = path.basename(sourcePath, extension);
    const mimeType = mimeTypeFor(extension);

    // The stored file name is slugified and hash-suffixed: readable in the
    // folder, and collision-free without a lookup.
    const fileName = `${slugify(baseName, 'asset')}-${hash.slice(0, 8)}${extension}`;
    const relativePath = `${ASSETS_DIR}/${fileName}`;
    const destination = path.join(root, ASSETS_DIR, fileName);

    await this.#fs.makeDir(path.join(root, ASSETS_DIR));
    await this.#fs.writeFileAtomic(destination, data);

    const info = readImageInfo(data, mimeType);
    const record = assetRecordSchema.parse({
      id: createId(),
      kind: assetKindFor(extension),
      path: relativePath,
      fileName: path.basename(sourcePath),
      byteSize: data.byteLength,
      mimeType,
      hash,
      ...(info ? { width: info.width, height: info.height } : {}),
      importedAt: Date.now(),
    });

    return { record, deduplicated: false };
  }

  /**
   * Deletes an asset's file.
   *
   * The manifest entry is removed by a command, so it is undoable; the *file* is
   * not restored by that undo. Deleting bytes on an undo boundary is a promise
   * the app cannot keep across a restart, so the file is only removed once the
   * user explicitly deletes the asset — never as a side effect of an edit.
   */
  async deleteFile(projectRoot: string, record: AssetRecord): Promise<void> {
    const root = this.#guard.assertAllowed(projectRoot, 'The project folder');
    const target = path.join(root, record.path);
    // Re-check through the guard: a manifest is project data, and project data
    // is untrusted input like any other.
    this.#guard.assertAllowed(target, 'That asset');
    if (await this.#fs.exists(target)) {
      await this.#fs.remove(target);
    }
  }

  /** Resolves an asset URL back to a file path, for the custom protocol. */
  resolveAssetPath(projectRoot: string, relativePath: string): string {
    const root = this.#guard.assertAllowed(projectRoot, 'The project folder');
    const resolved = path.resolve(root, relativePath);
    // `..` in the manifest must not escape the project.
    const assetsRoot = path.join(root, ASSETS_DIR);
    const withSep = assetsRoot.endsWith(path.sep) ? assetsRoot : assetsRoot + path.sep;
    if (resolved !== assetsRoot && !resolved.startsWith(withSep)) {
      throw new NexDeckError(
        'PATH_NOT_ALLOWED',
        'That asset path points outside the project’s assets folder.',
        { details: { path: relativePath } },
      );
    }
    return resolved;
  }

  /** Reports which manifest entries have no file behind them any more. */
  async findMissing(
    projectRoot: string,
    assets: Readonly<Record<string, AssetRecord>>,
  ): Promise<string[]> {
    const root = this.#guard.assertAllowed(projectRoot, 'The project folder');
    const missing: string[] = [];
    for (const [id, record] of Object.entries(assets)) {
      if (!(await this.#fs.exists(path.join(root, record.path)))) missing.push(id);
    }
    return missing;
  }

  /** Files in `assets/` that no manifest entry claims, for cleanup. */
  async findOrphanFiles(
    projectRoot: string,
    assets: Readonly<Record<string, AssetRecord>>,
  ): Promise<string[]> {
    const root = this.#guard.assertAllowed(projectRoot, 'The project folder');
    const dir = path.join(root, ASSETS_DIR);
    if (!(await this.#fs.exists(dir))) return [];
    const claimed = new Set(Object.values(assets).map((a) => joinPath(a.path)));
    const orphans: string[] = [];
    for (const fileName of await this.#fs.readDir(dir)) {
      if (!claimed.has(`${ASSETS_DIR}/${fileName}`)) orphans.push(fileName);
    }
    return orphans;
  }
}
