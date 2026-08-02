/**
 * Dotted property-path access.
 *
 * Animation tracks, data bindings and `node.update` commands all address a
 * property by a stable string path (`style.fill.color`, `transform.x`) instead
 * of by closure, so that the reference survives serialization to JSON.
 *
 * Array indices are written in bracket form: `style.strokes[0].width`.
 */

export type PathSegment = string | number;

const SEGMENT_RE = /[^.[\]]+/g;

/** Splits `a.b[0].c` into `['a', 'b', 0, 'c']`. */
export function parsePath(path: string): PathSegment[] {
  const raw = path.match(SEGMENT_RE);
  if (!raw) return [];
  return raw.map((s) => (/^\d+$/.test(s) ? Number(s) : s));
}

/** Joins `['a', 'b', 0, 'c']` back into `a.b[0].c`. */
export function formatPath(segments: readonly PathSegment[]): string {
  let out = '';
  for (const seg of segments) {
    if (typeof seg === 'number') out += `[${seg}]`;
    else out += out.length === 0 ? seg : `.${seg}`;
  }
  return out;
}

function isIndexable(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Reads `path` from `target`, returning `undefined` if any segment is missing. */
export function getPath(target: unknown, path: string | readonly PathSegment[]): unknown {
  const segments = typeof path === 'string' ? parsePath(path) : path;
  let cursor: unknown = target;
  for (const seg of segments) {
    if (!isIndexable(cursor)) return undefined;
    cursor = cursor[seg];
  }
  return cursor;
}

/**
 * Returns a structurally shared copy of `target` with `path` set to `value`.
 *
 * Only the objects along `path` are cloned; every untouched branch keeps its
 * identity, which is what lets the renderer subscribe to a single node and
 * re-render only when that node actually changed.
 *
 * Missing intermediate containers are created — an object for a string segment,
 * an array for a numeric one.
 */
export function setPath<T>(target: T, path: string | readonly PathSegment[], value: unknown): T {
  const segments = typeof path === 'string' ? parsePath(path) : path;
  if (segments.length === 0) return value as T;
  return setPathAt(target, segments, 0, value) as T;
}

function setPathAt(
  target: unknown,
  segments: readonly PathSegment[],
  i: number,
  value: unknown,
): unknown {
  const seg = segments[i] as PathSegment;
  const isLast = i === segments.length - 1;

  if (typeof seg === 'number') {
    const arr = Array.isArray(target) ? [...(target as unknown[])] : [];
    arr[seg] = isLast ? value : setPathAt(arr[seg], segments, i + 1, value);
    return arr;
  }

  const obj: Record<string, unknown> =
    isIndexable(target) && !Array.isArray(target) ? { ...(target as Record<string, unknown>) } : {};
  obj[seg] = isLast ? value : setPathAt(obj[seg], segments, i + 1, value);
  return obj;
}

/** Returns a copy of `target` with `path` removed. */
export function deletePath<T>(target: T, path: string | readonly PathSegment[]): T {
  const segments = typeof path === 'string' ? parsePath(path) : path;
  if (segments.length === 0) return target;
  const parentSegments = segments.slice(0, -1);
  const last = segments[segments.length - 1] as PathSegment;
  const parent = getPath(target, parentSegments);
  if (!isIndexable(parent)) return target;

  if (Array.isArray(parent)) {
    if (typeof last !== 'number') return target;
    const next = [...(parent as unknown[])];
    next.splice(last, 1);
    return parentSegments.length === 0 ? (next as T) : setPath(target, parentSegments, next);
  }

  const next = { ...(parent as Record<string, unknown>) };
  delete next[last];
  return parentSegments.length === 0 ? (next as T) : setPath(target, parentSegments, next);
}
