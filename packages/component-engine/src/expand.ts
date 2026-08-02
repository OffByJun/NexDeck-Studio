import type {
  ComponentDefinition,
  ComponentInstanceData,
  SceneNode,
  SlideData,
} from '@nexdeck/document-schema';
import { setPath } from '@nexdeck/shared';
import { instanceChildId, overrideKey, parseOverrideKey, readBindings } from './keys';

/**
 * Component expansion.
 *
 * An instance is a single node in the saved document. Its children do not
 * exist on disk — they are derived from the master at render time, exactly the
 * way layout results are derived rather than stored. That is what makes "edit
 * the master, every instance follows" true by construction instead of requiring
 * a synchronisation pass that can fall behind.
 *
 * Values are resolved in a fixed order, each stage able to override the last:
 *
 *   master node value
 *     -> variant overrides matching the instance's selected variant
 *     -> component property values bound to this node
 *     -> per-instance overrides the user set by hand
 *
 * User overrides win outright. That is the whole point of an override: changing
 * the master must not silently undo a deliberate local edit.
 */

export type ComponentRegistry = Readonly<Record<string, ComponentDefinition>>;

export interface ExpansionIssue {
  readonly instanceId: string;
  readonly componentId: string;
  readonly message: string;
}

export interface ExpansionResult {
  readonly slide: SlideData;
  readonly issues: readonly ExpansionIssue[];
}

/** Resolved values for one master node, keyed by property path. */
function resolveValues(
  master: ComponentDefinition,
  masterNode: SceneNode,
  instance: ComponentInstanceData,
): Record<string, unknown> {
  const values: Record<string, unknown> = {};

  // 1. Variant overrides. A variant entry matches when every axis it names
  //    agrees with the instance; unnamed axes are wildcards, so `{ size: 'lg' }`
  //    applies across every type without enumerating the combinations.
  for (const variant of master.variantOverrides) {
    const matches = Object.entries(variant.match).every(
      ([axis, value]) => instance.variant[axis] === value,
    );
    if (!matches) continue;
    for (const [key, value] of Object.entries(variant.values)) {
      const parsed = parseOverrideKey(key);
      if (parsed?.masterNodeId === masterNode.id) values[parsed.propertyPath] = value;
    }
  }

  // 2. Component properties bound to this node.
  const bindings = readBindings(masterNode.metadata);
  for (const [propertyPath, propertyId] of Object.entries(bindings)) {
    const declared = master.properties.find((p) => p.id === propertyId);
    if (!declared) continue;
    const provided = instance.properties[propertyId];
    const value = provided === undefined ? declared.defaultValue : provided;
    if (value !== undefined) values[propertyPath] = value;
  }

  // 3. Hand-set overrides, last so they win.
  for (const [key, value] of Object.entries(instance.overrides)) {
    const parsed = parseOverrideKey(key);
    if (parsed?.masterNodeId === masterNode.id) values[parsed.propertyPath] = value;
  }

  return values;
}

/**
 * Builds the derived children for one instance.
 *
 * The master's root contributes its *content* to the instance node but not its
 * box: an instance is positioned and sized where it sits on the slide, not
 * where the master happens to live.
 */
function expandOne(
  instanceNode: SceneNode,
  master: ComponentDefinition,
  out: Record<string, SceneNode>,
): string[] {
  const instance = instanceNode.component as ComponentInstanceData;
  const masterRoot = master.nodes[master.rootId];
  if (!masterRoot) return [];

  const build = (masterNodeId: string, parentId: string): string | undefined => {
    const masterNode = master.nodes[masterNodeId];
    if (!masterNode) return undefined;

    const id = instanceChildId(instanceNode.id, masterNodeId);
    let node: SceneNode = { ...masterNode, id, parentId, childIds: [] };

    for (const [path, value] of Object.entries(resolveValues(master, masterNode, instance))) {
      // Identity and hierarchy are derived, never overridable — an override
      // that could rewrite `childIds` would let an instance diverge structurally
      // from its master, which is exactly what detaching is for.
      if (path === 'id' || path === 'parentId' || path === 'childIds') continue;
      node = setPath(node, path, value);
    }

    const childIds: string[] = [];
    for (const childId of masterNode.childIds) {
      const built = build(childId, id);
      if (built) childIds.push(built);
    }
    out[id] = { ...node, childIds };
    return id;
  };

  // The master root's own children become the instance's children directly, so
  // the instance node itself plays the part of the master root.
  const childIds: string[] = [];
  for (const childId of masterRoot.childIds) {
    const built = build(childId, instanceNode.id);
    if (built) childIds.push(built);
  }
  return childIds;
}

/**
 * Returns a derived slide in which every component instance has real children.
 *
 * The canvas, hit testing, the layout engine and the exporters all run against
 * this. Commands keep targeting the authored slide, where an instance is still
 * one node — so a user cannot accidentally save an expanded copy.
 */
export function expandComponents(slide: SlideData, components: ComponentRegistry): ExpansionResult {
  const instances = Object.values(slide.nodes).filter((n) => n.component !== undefined);
  if (instances.length === 0) return { slide, issues: [] };

  const nodes: Record<string, SceneNode> = { ...slide.nodes };
  const issues: ExpansionIssue[] = [];

  for (const instanceNode of instances) {
    const instance = instanceNode.component as ComponentInstanceData;
    const master = components[instance.componentId];
    if (!master) {
      issues.push({
        instanceId: instanceNode.id,
        componentId: instance.componentId,
        message: `The component "${instance.componentId}" is missing, so this instance renders empty.`,
      });
      continue;
    }
    const childIds = expandOne(instanceNode, master, nodes);
    nodes[instanceNode.id] = { ...instanceNode, childIds };
  }

  return { slide: { ...slide, nodes }, issues };
}

/**
 * Turns an instance into ordinary nodes.
 *
 * Detaching is the escape hatch for "this one needs to be different in a way
 * the component does not model". It produces the same nodes expansion would,
 * with fresh ids and no link back to the master.
 */
export function materializeInstance(
  instanceNode: SceneNode,
  master: ComponentDefinition,
  makeId: () => string,
): { root: SceneNode; nodes: SceneNode[] } {
  const expanded: Record<string, SceneNode> = {};
  const childIds = expandOne(instanceNode, master, expanded);

  // Derived ids are deterministic and contain the instance id; real nodes need
  // fresh UUIDs so that detaching twice cannot produce colliding ids.
  const idMap = new Map<string, string>();
  for (const id of Object.keys(expanded)) idMap.set(id, makeId());

  const nodes: SceneNode[] = [];
  for (const [oldId, node] of Object.entries(expanded)) {
    nodes.push({
      ...node,
      id: idMap.get(oldId) as string,
      parentId:
        node.parentId !== null && idMap.has(node.parentId)
          ? (idMap.get(node.parentId) as string)
          : instanceNode.id,
      childIds: node.childIds.map((c) => idMap.get(c) ?? c),
    });
  }

  const root: SceneNode = {
    ...instanceNode,
    childIds: childIds.map((c) => idMap.get(c) as string),
  };
  // The detached root keeps its box and name but loses the component link.
  delete (root as { component?: unknown }).component;

  return { root, nodes: [root, ...nodes] };
}

/** Every override key an instance currently carries, for the inspector. */
export function listOverrides(instance: ComponentInstanceData): {
  masterNodeId: string;
  propertyPath: string;
  value: unknown;
}[] {
  const out: { masterNodeId: string; propertyPath: string; value: unknown }[] = [];
  for (const [key, value] of Object.entries(instance.overrides)) {
    const parsed = parseOverrideKey(key);
    if (parsed) out.push({ ...parsed, value });
  }
  return out;
}

export { overrideKey };
