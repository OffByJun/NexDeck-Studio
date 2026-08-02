import path from 'node:path';
import { NexDeckError } from '@nexdeck/shared';

/**
 * Allow-listed filesystem access.
 *
 * Every path that arrives over IPC is untrusted. A renderer that has been
 * pushed a malicious path (through a project file, a plugin, or an AI-generated
 * command) must not be able to make the main process read `%APPDATA%` or write
 * outside a project the user actually opened.
 *
 * The rule is simple and deliberately strict: a path is usable only if it sits
 * inside a root the user has explicitly chosen in a native dialog during this
 * session, or inside one they previously opened. Nothing else is reachable.
 */
export class PathGuard {
  readonly #roots = new Set<string>();

  /** Registers a root the user picked in a dialog or opened from the recents list. */
  allowRoot(root: string): string {
    const resolved = path.resolve(root);
    this.#roots.add(resolved);
    return resolved;
  }

  revokeRoot(root: string): void {
    this.#roots.delete(path.resolve(root));
  }

  roots(): string[] {
    return [...this.#roots];
  }

  isAllowed(candidate: string): boolean {
    const resolved = path.resolve(candidate);
    for (const root of this.#roots) {
      if (resolved === root) return true;
      const withSep = root.endsWith(path.sep) ? root : root + path.sep;
      if (resolved.startsWith(withSep)) return true;
    }
    return false;
  }

  /** Returns the resolved path, or throws a user-readable error. */
  assertAllowed(candidate: string, what = 'That location'): string {
    const resolved = path.resolve(candidate);
    if (!this.isAllowed(resolved)) {
      throw new NexDeckError(
        'PATH_NOT_ALLOWED',
        `${what} is outside the projects you have opened. Open the project through File > Open first.`,
        { details: { path: resolved } },
      );
    }
    return resolved;
  }
}

/**
 * External links are opened in the user's browser, never inside the app.
 *
 * Only http(s) is allowed: `file:`, `javascript:` and custom protocols are how
 * an "open link" affordance turns into arbitrary local execution.
 */
export function assertSafeExternalUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new NexDeckError('VALIDATION_FAILED', `"${raw}" is not a valid URL.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new NexDeckError(
      'VALIDATION_FAILED',
      `Only http and https links can be opened. "${url.protocol}" was refused.`,
      { details: { url: raw } },
    );
  }
  return url;
}
