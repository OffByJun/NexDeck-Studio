import type { ChangeSet } from '@nexdeck/command-system';
import type { NexDeckDocument } from '@nexdeck/document-schema';
import { fail, ok, type Result } from '@nexdeck/shared';
import type { FileSystemAdapter } from './fs';
import { joinPath } from './fs';
import {
  componentFilePath,
  manifestFilePath,
  PROJECT_DIRECTORIES,
  projectFilePath,
  slideFileName,
  slidesDirPath,
  themeFilePath,
  toJson,
} from './layout';

export interface SaveOptions {
  /**
   * Restricts the write to the records a command actually touched.
   *
   * Autosave passes the accumulated change set so a 100-slide deck rewrites one
   * file instead of a hundred. A full save (or "save as") omits it.
   */
  readonly changes?: ChangeSet;
  /** Version string recorded in project.json for diagnostics. */
  readonly appVersion?: string;
  readonly now?: number;
}

export interface SaveReport {
  readonly written: readonly string[];
  readonly removed: readonly string[];
}

/** Creates the project folder skeleton. Safe to call on an existing project. */
export async function ensureProjectStructure(fs: FileSystemAdapter, root: string): Promise<void> {
  await fs.makeDir(root);
  for (const dir of PROJECT_DIRECTORIES) {
    await fs.makeDir(joinPath(root, dir));
  }
}

/**
 * Writes the document to a project folder.
 *
 * Every file goes through an atomic write: content lands in a temporary file
 * and is then moved into place, so an interrupted save leaves the previous file
 * intact rather than a truncated one. Nothing is deleted until the replacement
 * has been written.
 */
export async function saveProject(
  fs: FileSystemAdapter,
  root: string,
  doc: NexDeckDocument,
  options: SaveOptions = {},
): Promise<Result<SaveReport>> {
  const changes = options.changes;
  const written: string[] = [];
  const removed: string[] = [];

  try {
    await ensureProjectStructure(fs, root);

    const saveAll = changes === undefined;

    if (saveAll || changes.project) {
      const project = {
        ...doc.project,
        updatedAt: options.now ?? Date.now(),
        ...(options.appVersion !== undefined ? { lastWrittenBy: options.appVersion } : {}),
      };
      const path = projectFilePath(root);
      await fs.writeFileAtomic(path, toJson(project));
      written.push(path);
    }

    if (saveAll || changes.theme) {
      const path = themeFilePath(root);
      await fs.writeFileAtomic(path, toJson(doc.theme));
      written.push(path);
    }

    if (saveAll || changes.assets) {
      const path = manifestFilePath(root);
      await fs.writeFileAtomic(path, toJson(doc.assets));
      written.push(path);
    }

    // Slide file names encode the presentation position, so reordering renames
    // files. The desired set is computed first, then compared against what is
    // on disk, so a rename never leaves two files describing the same slide.
    const desired = new Map<string, string>();
    doc.project.slideOrder.forEach((slideId, index) => {
      const slide = doc.slides[slideId];
      if (slide) desired.set(slideId, slideFileName(index, slide.slug));
    });
    for (const [slideId, slide] of Object.entries(doc.slides)) {
      if (!desired.has(slideId)) {
        // Slides missing from the order still get written, at the end, rather
        // than being silently dropped from disk.
        desired.set(slideId, slideFileName(desired.size, slide.slug));
      }
    }

    const slidesDir = slidesDirPath(root);
    const onDisk = (await fs.exists(slidesDir)) ? await fs.readDir(slidesDir) : [];
    const wantedFiles = new Set(desired.values());

    const dirtySlides = saveAll ? new Set(desired.keys()) : new Set(changes.slides);
    for (const [slideId, fileName] of desired) {
      const path = joinPath(slidesDir, fileName);
      const needsRename = !onDisk.includes(fileName);
      if (!dirtySlides.has(slideId) && !needsRename) continue;
      const slide = doc.slides[slideId];
      if (!slide) continue;
      await fs.writeFileAtomic(path, toJson(slide));
      written.push(path);
    }

    for (const fileName of onDisk) {
      if (!fileName.endsWith('.json') || wantedFiles.has(fileName)) continue;
      const path = joinPath(slidesDir, fileName);
      await fs.remove(path);
      removed.push(path);
    }

    const dirtyComponents = saveAll ? Object.keys(doc.components) : changes.components;
    for (const componentId of dirtyComponents) {
      const component = doc.components[componentId];
      const path = componentFilePath(root, componentId);
      if (!component) {
        if (await fs.exists(path)) {
          await fs.remove(path);
          removed.push(path);
        }
        continue;
      }
      await fs.writeFileAtomic(path, toJson(component));
      written.push(path);
    }

    return ok({ written, removed });
  } catch (cause) {
    return fail('IO_FAILED', `The project could not be saved to ${root}.`, { cause });
  }
}
