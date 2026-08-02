import path from 'node:path';
import type { RecentProject } from '../ipc/contract';
import type { NodeFileSystem } from './node-fs';

/**
 * The recent-projects list.
 *
 * Stored as a single JSON file in the app's user-data folder rather than in
 * SQLite. SQLite is the right home for the search index and thumbnail cache
 * that come later — those need queries — but a list of at most 20 paths does
 * not, and a native module would add a rebuild step to every install for no
 * benefit at this size. Swapping the backing store later touches only this file.
 */
const FILE_NAME = 'recent-projects.json';
const LIMIT = 20;

interface StoredEntry {
  path: string;
  name: string;
  openedAt: number;
}

export class RecentProjects {
  readonly #fs: NodeFileSystem;
  readonly #filePath: string;

  constructor(fs: NodeFileSystem, userDataDir: string) {
    this.#fs = fs;
    this.#filePath = path.join(userDataDir, FILE_NAME);
  }

  async #read(): Promise<StoredEntry[]> {
    if (!(await this.#fs.exists(this.#filePath))) return [];
    try {
      const raw = JSON.parse(await this.#fs.readTextFile(this.#filePath)) as unknown;
      if (!Array.isArray(raw)) return [];
      return raw.filter(
        (e): e is StoredEntry =>
          typeof e === 'object' &&
          e !== null &&
          typeof (e as StoredEntry).path === 'string' &&
          typeof (e as StoredEntry).name === 'string',
      );
    } catch (cause) {
      // A damaged recents file is not worth failing the launch over.
      console.warn('[nexdeck] The recent-projects list could not be read; starting empty.', cause);
      return [];
    }
  }

  async list(): Promise<RecentProject[]> {
    const entries = await this.#read();
    const out: RecentProject[] = [];
    for (const entry of entries) {
      out.push({
        path: entry.path,
        name: entry.name,
        openedAt: entry.openedAt ?? 0,
        // Reported rather than filtered: a project on a disconnected drive
        // should still be listed, greyed out, instead of vanishing silently.
        missing: !(await this.#fs.exists(path.join(entry.path, 'project.json'))),
      });
    }
    return out;
  }

  async add(projectPath: string, name: string, now = Date.now()): Promise<void> {
    const resolved = path.resolve(projectPath);
    const entries = (await this.#read()).filter((e) => path.resolve(e.path) !== resolved);
    entries.unshift({ path: resolved, name, openedAt: now });
    await this.#fs.writeFileAtomic(
      this.#filePath,
      `${JSON.stringify(entries.slice(0, LIMIT), null, 2)}\n`,
    );
  }

  async remove(projectPath: string): Promise<void> {
    const resolved = path.resolve(projectPath);
    const entries = (await this.#read()).filter((e) => path.resolve(e.path) !== resolved);
    await this.#fs.writeFileAtomic(this.#filePath, `${JSON.stringify(entries, null, 2)}\n`);
  }
}
