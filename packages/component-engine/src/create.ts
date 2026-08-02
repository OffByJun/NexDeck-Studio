import { getDescendants } from '@nexdeck/document-core';
import type { ComponentDefinition, SceneNode, SlideData } from '@nexdeck/document-schema';
import { componentDefinitionSchema, DEFAULT_TRANSFORM } from '@nexdeck/document-schema';
import { deepClone, fail, ok, type Result } from '@nexdeck/shared';

/**
 * Turning a selection into a master component.
 *
 * The extracted subtree is *copied*, not moved: the master owns an independent
 * set of node ids so that editing the master can never reach back into the
 * slide it came from. The slide's copy is then replaced by an instance.
 */
export function createComponentFromNode(
  slide: SlideData,
  nodeId: string,
  options: { componentId: string; name: string; schemaVersion: number; makeId: () => string },
): Result<{ component: ComponentDefinition }> {
  const source = slide.nodes[nodeId];
  if (!source) return fail('NODE_NOT_FOUND', `No node with id ${nodeId} on this slide.`);
  if (source.component) {
    return fail(
      'COMMAND_FAILED',
      'This layer is already a component instance. Detach it first if you want a separate component.',
    );
  }

  const originals = [source, ...getDescendants(slide, nodeId)];
  const idMap = new Map<string, string>();
  for (const node of originals) idMap.set(node.id, options.makeId());

  const nodes: Record<string, SceneNode> = {};
  for (const node of originals) {
    const id = idMap.get(node.id) as string;
    const copy = deepClone(node);
    nodes[id] = {
      ...copy,
      id,
      parentId:
        node.id === source.id
          ? null
          : node.parentId !== null
            ? (idMap.get(node.parentId) ?? null)
            : null,
      childIds: node.childIds.map((c) => idMap.get(c) ?? c),
      // Bindings on the slide copy would point at animations and interactions
      // that belong to that slide, not to the component.
      animationBindings: [],
      interactionBindings: [],
    };
  }

  const rootId = idMap.get(source.id) as string;
  const root = nodes[rootId] as SceneNode;
  // The master root is a layout container at the origin: an instance decides
  // where it sits, so carrying the original x/y into the master would make
  // every instance inherit a position it did not ask for.
  nodes[rootId] = {
    ...root,
    transform: { ...DEFAULT_TRANSFORM, ...root.transform, x: 0, y: 0 },
  };

  const parsed = componentDefinitionSchema.safeParse({
    schemaVersion: options.schemaVersion,
    id: options.componentId,
    name: options.name,
    rootId,
    nodes,
  });
  if (!parsed.success) {
    return fail(
      'COMMAND_FAILED',
      `The component could not be created: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
    );
  }

  return ok({ component: parsed.data });
}

/**
 * The default variant selection for a component.
 *
 * Every axis gets its declared default, so an instance is never in an
 * unrepresentable state where an axis has no value.
 */
export function defaultVariant(component: ComponentDefinition): Record<string, string> {
  const variant: Record<string, string> = {};
  for (const axis of component.variantAxes) variant[axis.name] = axis.defaultValue;
  return variant;
}

/** Default property values, so an instance renders correctly before any edits. */
export function defaultProperties(component: ComponentDefinition): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const property of component.properties) {
    if (property.defaultValue !== undefined) properties[property.id] = property.defaultValue;
  }
  return properties;
}

/** Validates a variant selection against the component's declared axes. */
export function validateVariant(
  component: ComponentDefinition,
  variant: Record<string, string>,
): Result<Record<string, string>> {
  const resolved = { ...defaultVariant(component), ...variant };
  for (const [axisName, value] of Object.entries(variant)) {
    const axis = component.variantAxes.find((a) => a.name === axisName);
    if (!axis) {
      return fail(
        'COMMAND_INVALID_PAYLOAD',
        `"${component.name}" has no variant axis called "${axisName}".`,
      );
    }
    if (!axis.values.includes(value)) {
      return fail(
        'COMMAND_INVALID_PAYLOAD',
        `"${value}" is not one of the values for "${axisName}" (${axis.values.join(', ')}).`,
      );
    }
  }
  return ok(resolved);
}
