/**
 * The filesystem surface project IO needs.
 *
 * Project loading, saving, autosave and recovery are pure logic over this
 * interface rather than direct `node:fs` calls, for three reasons: the renderer
 * must never touch the filesystem directly, the CLI and Electron main can share
 * one implementation, and the whole save/reload/recover cycle is testable
 * in-memory without writing a byte to disk.
 */
export interface FileSystemAdapter {
  readFile(path: string): Promise<Uint8Array>;
  readTextFile(path: string): Promise<string>;
  writeFile(path: string, data: Uint8Array | string): Promise<void>;
  /**
   * Writes to a temporary file and moves it into place.
   *
   * Autosave must never leave a half-written slide behind: a crash mid-write
   * would otherwise destroy the only copy of the user's work. The move is the
   * atomic step; the partial file is the temporary one.
   */
  writeFileAtomic(path: string, data: Uint8Array | string): Promise<void>;
  readDir(path: string): Promise<string[]>;
  makeDir(path: string): Promise<void>;
  remove(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  stat(path: string): Promise<{ size: number; modifiedAt: number; isDirectory: boolean }>;
  rename(from: string, to: string): Promise<void>;
}

/** Joins path segments with forward slashes and collapses `.`/duplicate separators. */
export function joinPath(...segments: string[]): string {
  const first = (segments[0] ?? '').replace(/\\/g, '/');
  const parts: string[] = [];
  for (const segment of segments) {
    for (const piece of segment.replace(/\\/g, '/').split('/')) {
      if (piece === '' || piece === '.') continue;
      parts.push(piece);
    }
  }
  const joined = parts.join('/');
  // A Windows drive letter is already the first part; a POSIX absolute path
  // lost its leading slash when it split on '/', so put it back.
  if (/^[a-zA-Z]:/.test(first)) return joined;
  return first.startsWith('/') ? `/${joined}` : joined;
}

export function basename(path: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '');
  return normalized.slice(normalized.lastIndexOf('/') + 1);
}

export function dirname(path: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '');
  const index = normalized.lastIndexOf('/');
  return index <= 0 ? normalized.slice(0, index + 1) || '.' : normalized.slice(0, index);
}

/**
 * An in-memory adapter.
 *
 * Used by the test suite and by the AI preview pipeline, which renders a
 * proposed change without writing it anywhere.
 */
export class MemoryFileSystem implements FileSystemAdapter {
  readonly #files = new Map<string, Uint8Array>();
  readonly #dirs = new Set<string>(['']);
  #clock = 1;
  readonly #times = new Map<string, number>();

  #normalize(path: string): string {
    return path.replace(/\\/g, '/').replace(/\/+$/, '');
  }

  async readFile(path: string): Promise<Uint8Array> {
    const data = this.#files.get(this.#normalize(path));
    if (!data) throw new Error(`ENOENT: no such file "${path}"`);
    return data;
  }

  async readTextFile(path: string): Promise<string> {
    return new TextDecoder().decode(await this.readFile(path));
  }

  async writeFile(path: string, data: Uint8Array | string): Promise<void> {
    const key = this.#normalize(path);
    const parent = dirname(key);
    if (parent !== key && !this.#dirs.has(this.#normalize(parent))) {
      throw new Error(`ENOENT: directory "${parent}" does not exist`);
    }
    this.#files.set(key, typeof data === 'string' ? new TextEncoder().encode(data) : data);
    this.#times.set(key, this.#clock++);
  }

  async writeFileAtomic(path: string, data: Uint8Array | string): Promise<void> {
    const tmp = `${path}.tmp`;
    await this.writeFile(tmp, data);
    await this.rename(tmp, path);
  }

  async readDir(path: string): Promise<string[]> {
    const prefix = this.#normalize(path);
    if (!this.#dirs.has(prefix)) throw new Error(`ENOENT: no such directory "${path}"`);
    const out = new Set<string>();
    for (const key of [...this.#files.keys(), ...this.#dirs]) {
      if (key === prefix || !key.startsWith(prefix === '' ? '' : `${prefix}/`)) continue;
      const rest = key.slice(prefix === '' ? 0 : prefix.length + 1);
      const first = rest.split('/')[0];
      if (first) out.add(first);
    }
    return [...out].sort();
  }

  async makeDir(path: string): Promise<void> {
    const key = this.#normalize(path);
    const parts = key.split('/');
    let current = '';
    for (const part of parts) {
      current = current === '' ? part : `${current}/${part}`;
      this.#dirs.add(current);
    }
  }

  async remove(path: string): Promise<void> {
    const key = this.#normalize(path);
    this.#files.delete(key);
    this.#dirs.delete(key);
    for (const existing of [...this.#files.keys()]) {
      if (existing.startsWith(`${key}/`)) this.#files.delete(existing);
    }
    for (const existing of [...this.#dirs]) {
      if (existing.startsWith(`${key}/`)) this.#dirs.delete(existing);
    }
  }

  async exists(path: string): Promise<boolean> {
    const key = this.#normalize(path);
    return this.#files.has(key) || this.#dirs.has(key);
  }

  async stat(path: string): Promise<{ size: number; modifiedAt: number; isDirectory: boolean }> {
    const key = this.#normalize(path);
    if (this.#dirs.has(key)) return { size: 0, modifiedAt: 0, isDirectory: true };
    const data = this.#files.get(key);
    if (!data) throw new Error(`ENOENT: no such file "${path}"`);
    return { size: data.byteLength, modifiedAt: this.#times.get(key) ?? 0, isDirectory: false };
  }

  async rename(from: string, to: string): Promise<void> {
    const fromKey = this.#normalize(from);
    const toKey = this.#normalize(to);
    const data = this.#files.get(fromKey);
    if (!data) throw new Error(`ENOENT: no such file "${from}"`);
    this.#files.set(toKey, data);
    this.#times.set(toKey, this.#clock++);
    this.#files.delete(fromKey);
  }

  /** Test helper: every file path currently stored. */
  snapshot(): string[] {
    return [...this.#files.keys()].sort();
  }
}
