import { constants } from 'node:fs';
import { access, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { FileSystemAdapter } from '@nexdeck/project-io';

/**
 * The real filesystem, used only in the main process.
 *
 * The renderer never sees this: it asks for a project by handle over IPC and
 * gets back plain data. That is the whole point of `contextIsolation` and
 * `sandbox` — a compromised or misbehaving renderer has no path to the disk.
 */
export class NodeFileSystem implements FileSystemAdapter {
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

  /**
   * Writes to a sibling temp file, then moves it over the target.
   *
   * `fs.rename` on Windows replaces the destination atomically, so a crash
   * during the write leaves the previous version intact and only the `.tmp`
   * file is lost. Writing in place would risk a truncated project file — the
   * one failure mode that loses a user's deck outright.
   */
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
