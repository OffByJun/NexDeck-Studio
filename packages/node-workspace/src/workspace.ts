import { constants } from 'node:fs';
import { access, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  createDefaultCommandRegistry,
  DocumentSession,
  type ChangeSet,
} from '@nexdeck/command-system';
import type { NexDeckDocument } from '@nexdeck/document-schema';
import { loadProject, saveProject, type FileSystemAdapter } from '@nexdeck/project-io';
import { NexDeckError } from '@nexdeck/shared';

/**
 * Opening a project from the command line.
 *
 * The CLI runs the *same* session the editor runs — the same registry, the same
 * validation, the same undo semantics. That is the whole reason the command
 * system was built the way it was: a headless caller is not a second, weaker
 * path into the document.
 */
export class NodeFs implements FileSystemAdapter {
  async readFile(p: string): Promise<Uint8Array> {
    return new Uint8Array(await readFile(p));
  }
  async readTextFile(p: string): Promise<string> {
    return readFile(p, 'utf8');
  }
  async writeFile(p: string, data: Uint8Array | string): Promise<void> {
    await mkdir(path.dirname(p), { recursive: true });
    await writeFile(p, data);
  }
  async writeFileAtomic(p: string, data: Uint8Array | string): Promise<void> {
    await mkdir(path.dirname(p), { recursive: true });
    const tmp = `${p}.${process.pid}.tmp`;
    try {
      await writeFile(tmp, data);
      await rename(tmp, p);
    } catch (error) {
      await rm(tmp, { force: true }).catch(() => undefined);
      throw error;
    }
  }
  async readDir(p: string): Promise<string[]> {
    return readdir(p);
  }
  async makeDir(p: string): Promise<void> {
    await mkdir(p, { recursive: true });
  }
  async remove(p: string): Promise<void> {
    await rm(p, { recursive: true, force: true });
  }
  async exists(p: string): Promise<boolean> {
    try {
      await access(p, constants.F_OK);
      return true;
    } catch {
      return false;
    }
  }
  async stat(p: string): Promise<{ size: number; modifiedAt: number; isDirectory: boolean }> {
    const s = await stat(p);
    return { size: s.size, modifiedAt: s.mtimeMs, isDirectory: s.isDirectory() };
  }
  async rename(from: string, to: string): Promise<void> {
    await rename(from, to);
  }
}

export interface Workspace {
  readonly root: string;
  readonly session: DocumentSession;
  readonly fs: NodeFs;
  /** project.json mtime as of the last load or save by this workspace. */
  knownMtime: number;
  /** Issues reported while loading; a damaged slide does not stop the CLI. */
  readonly issues: readonly { severity: string; message: string }[];
  save(changes?: ChangeSet): Promise<void>;
}

export async function openWorkspace(root: string): Promise<Workspace> {
  const fs = new NodeFs();
  const resolved = path.resolve(root);

  const loaded = await loadProject(fs, resolved);
  if (!loaded.ok) throw loaded.error;

  const session = new DocumentSession(loaded.value.document, {
    registry: createDefaultCommandRegistry(),
    validateAfterEachCommand: true,
  });

  const projectFile = path.join(resolved, 'project.json');
  let knownMtime = 0;
  try {
    knownMtime = (await fs.stat(projectFile)).modifiedAt;
  } catch {
    knownMtime = 0;
  }

  const workspace: Workspace = {
    root: resolved,
    session,
    fs,
    knownMtime,
    issues: loaded.value.issues.map((issue) => ({
      severity: issue.severity,
      message: issue.message,
    })),
    async save(changes?: ChangeSet): Promise<void> {
      const result = await saveProject(fs, resolved, session.document, {
        ...(changes !== undefined ? { changes } : {}),
        appVersion: 'cli',
      });
      if (!result.ok) throw result.error;
      session.markSaved();
      // Record what we just wrote, so our own save is not mistaken for someone
      // else changing the files underneath us.
      try {
        workspace.knownMtime = (await fs.stat(projectFile)).modifiedAt;
      } catch {
        workspace.knownMtime = Date.now();
      }
    },
  };

  return workspace;
}

/**
 * Whether the project files changed since this workspace last read or wrote them.
 *
 * The distinction matters for undo. Reopening on every read would be safe but
 * would also discard the session's history, so a read between an edit and an
 * undo would silently make the undo impossible. Reopening only on an *external*
 * change keeps history intact while still noticing the editor saving over us.
 */
export async function hasChangedExternally(workspace: Workspace): Promise<boolean> {
  try {
    const current = (await workspace.fs.stat(path.join(workspace.root, 'project.json'))).modifiedAt;
    return current > workspace.knownMtime;
  } catch {
    return false;
  }
}

/**
 * Refuses to write a project another process is editing.
 *
 * The editor writes a lock while a project is open. Without this, an agent
 * editing through the CLI and a person editing in the app would each save a
 * full document over the other's work, and the loser would not find out until
 * they noticed something missing.
 */
export const LOCK_FILE = '.nexdeck-lock';

export interface LockInfo {
  readonly pid: number;
  readonly host: string;
  readonly since: number;
}

export async function readLock(fs: NodeFs, root: string): Promise<LockInfo | undefined> {
  const file = path.join(root, LOCK_FILE);
  if (!(await fs.exists(file))) return undefined;
  try {
    const parsed = JSON.parse(await fs.readTextFile(file)) as LockInfo;
    if (typeof parsed.pid !== 'number') return undefined;
    return parsed;
  } catch {
    // A damaged lock is treated as no lock: refusing to open a project because
    // of an unreadable byte would be worse than the race it guards against.
    return undefined;
  }
}

export async function assertWritable(fs: NodeFs, root: string, force: boolean): Promise<void> {
  const lock = await readLock(fs, root);
  if (!lock || force) return;
  throw new NexDeckError(
    'IO_FAILED',
    `This project is open in NexDeck Studio (since ${new Date(lock.since).toLocaleString()}). Close it, or pass --force to write anyway and lose whatever is unsaved there.`,
    { details: { lock } },
  );
}

export function documentOf(workspace: Workspace): NexDeckDocument {
  return workspace.session.document;
}

/**
 * Resolves a slide reference that may be an id or a 1-based number.
 *
 * Accepting the number is not sugar: a person reading a slide list thinks
 * "slide 3", and making them copy a UUID to act on it is friction with no
 * purpose. Agents use ids; people use numbers; both reach the same slide.
 */
export function resolveSlideRef(order: readonly string[], ref: string): string {
  if (order.includes(ref)) return ref;
  const index = Number(ref);
  if (Number.isInteger(index) && index >= 1 && index <= order.length) {
    return order[index - 1] as string;
  }
  throw new NexDeckError(
    'SLIDE_NOT_FOUND',
    `"${ref}" is neither a slide id nor a slide number between 1 and ${order.length}.`,
  );
}
