import { hostname } from 'node:os';
import path from 'node:path';
import { LOCK_FILE } from '@nexdeck/node-workspace';
import type { NodeFileSystem } from './node-fs';

/**
 * The editor's claim on a project folder.
 *
 * Written while a project is open so that the CLI and the MCP server refuse to
 * write over it. Without this the check on their side is decoration: nothing
 * would ever create the file it looks for.
 *
 * A lock is advisory, not enforced. Both other writers offer `--force`, because
 * the user may genuinely know the editor is idle — and a lock that cannot be
 * overridden becomes a thing people delete by hand, which is worse.
 */
export class ProjectLock {
  readonly #fs: NodeFileSystem;
  #held: string | undefined;

  constructor(fs: NodeFileSystem) {
    this.#fs = fs;
  }

  async acquire(root: string): Promise<void> {
    await this.release();
    const file = path.join(root, LOCK_FILE);
    try {
      await this.#fs.writeFileAtomic(
        file,
        `${JSON.stringify({ pid: process.pid, host: hostname(), since: Date.now() }, null, 2)}\n`,
      );
      this.#held = root;
    } catch (error) {
      // Failing to write a lock must not stop the user opening their project;
      // the cost is a missing warning for other writers, not lost work.
      console.warn('[nexdeck] Could not write the project lock.', error);
    }
  }

  async release(): Promise<void> {
    if (!this.#held) return;
    const file = path.join(this.#held, LOCK_FILE);
    this.#held = undefined;
    try {
      await this.#fs.remove(file);
    } catch (error) {
      console.warn('[nexdeck] Could not remove the project lock.', error);
    }
  }

  get heldRoot(): string | undefined {
    return this.#held;
  }
}

/**
 * Notices when something else writes the project.
 *
 * Polling rather than a filesystem watcher: watchers on Windows report a write
 * several times and sometimes not at all across network drives, and this only
 * needs to be right within a couple of seconds. The editor asks the user before
 * doing anything about it, so a late notice costs nothing.
 */
export class ExternalChangeWatcher {
  readonly #fs: NodeFileSystem;
  #timer: NodeJS.Timeout | undefined;
  #root: string | undefined;
  #knownMtime = 0;

  constructor(fs: NodeFileSystem) {
    this.#fs = fs;
  }

  /** Starts watching, treating the current state as the baseline. */
  async watch(root: string, onChanged: () => void, intervalMs = 2000): Promise<void> {
    this.stop();
    this.#root = root;
    this.#knownMtime = await this.#mtime(root);

    this.#timer = setInterval(() => {
      void (async () => {
        if (!this.#root) return;
        const current = await this.#mtime(this.#root);
        if (current > this.#knownMtime) {
          this.#knownMtime = current;
          onChanged();
        }
      })();
    }, intervalMs);
  }

  /** Called after the editor's own save, so it does not notify itself. */
  async acknowledge(): Promise<void> {
    if (this.#root) this.#knownMtime = await this.#mtime(this.#root);
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
    this.#root = undefined;
  }

  async #mtime(root: string): Promise<number> {
    try {
      return (await this.#fs.stat(path.join(root, 'project.json'))).modifiedAt;
    } catch {
      return 0;
    }
  }
}
