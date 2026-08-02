/**
 * Identity helpers.
 *
 * Every persistent entity in a NexDeck project is addressed by a UUID that never
 * changes for the lifetime of the entity. Names and array indices are explicitly
 * NOT identity: renaming a layer or reordering slides must not invalidate any
 * animation binding, interaction binding or undo entry that points at it.
 */

/** A v4 UUID string. */
export type Uuid = string;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Creates a new random UUID.
 *
 * `crypto.randomUUID` exists in Node >= 19 and in every Chromium the app ships
 * with, but it is only exposed on secure contexts in the browser; the manual
 * fallback keeps the function usable in exported HTML served over `file://`.
 */
export function createId(): Uuid {
  const c: Crypto | undefined = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') {
    return c.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') {
    c.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  // Set the version (4) and variant (10xx) bits.
  bytes[6] = ((bytes[6] as number) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] as number) & 0x3f) | 0x80;
  const hex: string[] = [];
  for (let i = 0; i < bytes.length; i++)
    hex.push((bytes[i] as number).toString(16).padStart(2, '0'));
  return [
    hex.slice(0, 4).join(''),
    hex.slice(4, 6).join(''),
    hex.slice(6, 8).join(''),
    hex.slice(8, 10).join(''),
    hex.slice(10, 16).join(''),
  ].join('-');
}

export function isUuid(value: unknown): value is Uuid {
  return typeof value === 'string' && UUID_RE.test(value);
}

/**
 * Turns arbitrary user text into a filesystem- and URL-safe slug.
 *
 * Used for human-readable slide file names (`003-demo.json`). The slug is a
 * convenience for people reading the project folder; it is never used as an
 * identity key, so collisions are harmless as long as they stay unique per
 * directory (see `uniqueSlug`).
 */
export function slugify(input: string, fallback = 'untitled'): string {
  const slug = input
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9가-힣\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 48);
  return slug.length > 0 ? slug : fallback;
}

/** Returns a slug not present in `taken`, appending `-2`, `-3`, ... as needed. */
export function uniqueSlug(input: string, taken: Iterable<string>, fallback = 'untitled'): string {
  const used = new Set(taken);
  const base = slugify(input, fallback);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!used.has(candidate)) return candidate;
  }
}
