/**
 * Override and instance-child addressing.
 *
 * An instance stores its edits as a sparse map keyed by
 * `<masterNodeId>#<propertyPath>` rather than by storing an edited copy of the
 * subtree. That choice is what makes master edits propagate: the instance never
 * holds a snapshot of the master's structure, only the handful of values the
 * user changed, so a new layer added to the master simply appears.
 *
 * The trade-off is that deleting a node from the master orphans any override
 * pointing at it. Orphans are dropped silently at expansion time — an override
 * for a layer that no longer exists has nothing to apply to, and warning about
 * it would fire on every render.
 */

export const OVERRIDE_SEPARATOR = '#';

export function overrideKey(masterNodeId: string, propertyPath: string): string {
  return `${masterNodeId}${OVERRIDE_SEPARATOR}${propertyPath}`;
}

export function parseOverrideKey(
  key: string,
): { masterNodeId: string; propertyPath: string } | undefined {
  const index = key.indexOf(OVERRIDE_SEPARATOR);
  if (index <= 0 || index === key.length - 1) return undefined;
  return {
    masterNodeId: key.slice(0, index),
    propertyPath: key.slice(index + 1),
  };
}

export const INSTANCE_SEPARATOR = '::';

/**
 * The id an expanded instance child gets in the derived slide.
 *
 * Derived rather than stored, and deterministic, so that two renders of the
 * same instance produce the same ids — React keys, selection and the layout
 * cache all depend on that. The separator is one that UUIDs never contain, so
 * an expanded id can always be told apart from an authored one.
 */
export function instanceChildId(instanceId: string, masterNodeId: string): string {
  return `${instanceId}${INSTANCE_SEPARATOR}${masterNodeId}`;
}

export function isInstanceChildId(id: string): boolean {
  return id.includes(INSTANCE_SEPARATOR);
}

/** Splits an expanded id back into the instance it belongs to. */
export function parseInstanceChildId(
  id: string,
): { instanceId: string; masterNodeId: string } | undefined {
  const index = id.indexOf(INSTANCE_SEPARATOR);
  if (index <= 0) return undefined;
  return {
    instanceId: id.slice(0, index),
    masterNodeId: id.slice(index + INSTANCE_SEPARATOR.length),
  };
}

/**
 * Master nodes declare which of their properties are driven by a component
 * property, under `metadata.bindings`.
 *
 * Stored in metadata rather than as a first-class field because bindings are a
 * component-authoring concern: a node that is not part of a master never has
 * them, and the core schema should not grow a field that is empty on 99% of
 * nodes.
 */
export const BINDINGS_METADATA_KEY = 'componentBindings';

export function readBindings(metadata: Record<string, unknown>): Record<string, string> {
  const raw = metadata[BINDINGS_METADATA_KEY];
  if (typeof raw !== 'object' || raw === null) return {};
  const out: Record<string, string> = {};
  for (const [path, propertyId] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof propertyId === 'string') out[path] = propertyId;
  }
  return out;
}
