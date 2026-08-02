/** Structural clone / compare helpers used by the command system and history. */

/** Deep clones plain JSON-compatible data. */
export function deepClone<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Deep structural equality for JSON-compatible data.
 *
 * Used to drop no-op commands before they reach the history stack, so that
 * "select a node, click a value, change nothing" does not consume an undo step.
 */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;

  const aIsArray = Array.isArray(a);
  if (aIsArray !== Array.isArray(b)) return false;

  if (aIsArray) {
    const av = a as unknown[];
    const bv = b as unknown[];
    if (av.length !== bv.length) return false;
    for (let i = 0; i < av.length; i++) {
      if (!deepEqual(av[i], bv[i])) return false;
    }
    return true;
  }

  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const aKeys = Object.keys(ao);
  const bKeys = Object.keys(bo);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(bo, key)) return false;
    if (!deepEqual(ao[key], bo[key])) return false;
  }
  return true;
}

/**
 * Shallow-merges `patch` into `base`, treating `undefined` values in the patch
 * as "leave alone" rather than "set to undefined".
 */
export function applyPatch<T extends object>(base: T, patch: Partial<T>): T {
  let changed = false;
  const next: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (!deepEqual(next[key], value)) {
      next[key] = value;
      changed = true;
    }
  }
  return changed ? (next as T) : base;
}
