import {
  createComponentFromNode,
  defaultProperties,
  defaultVariant,
  materializeInstance,
  validateVariant,
} from '@nexdeck/component-engine';
import { insertNode, removeSubtree, withSlide } from '@nexdeck/document-core';
import type { ComponentDefinition, SceneNode } from '@nexdeck/document-schema';
import {
  componentDefinitionSchema,
  createNode,
  DEFAULT_TRANSFORM,
  SCHEMA_VERSION,
} from '@nexdeck/document-schema';
import { createId, deepEqual, fail, getPath, ok, setPath, type Result } from '@nexdeck/shared';
import { z } from 'zod';
import { ChangeRecorder } from '../changes';
import { defineCommand } from '../registry';
import type { CommandHandler, CommandInput, CommandOutput } from '../types';
import { propertyChangesSchema, requireNode, requireSlide } from './helpers';

function putComponent(
  components: Readonly<Record<string, ComponentDefinition>>,
  component: ComponentDefinition,
): Record<string, ComponentDefinition> {
  return { ...components, [component.id]: component };
}

/* ------------------------------------------------------------------ *
 * component.create
 * ------------------------------------------------------------------ */

const componentCreatePayload = z
  .object({
    slideId: z.string().min(1),
    /** The layer to turn into a component. It is replaced by an instance. */
    nodeId: z.string().min(1),
    name: z.string().min(1).default('Component'),
    componentId: z.string().min(1).optional(),
    /** Ids for the instance that replaces the original; supplied by redo. */
    instanceId: z.string().min(1).optional(),
  })
  .strict();

export const componentCreate = defineCommand({
  type: 'component.create',
  schema: componentCreatePayload,
  describe: (p) => `Create component "${p.name}"`,
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;

    const nodeResult = requireNode(slide, payload.nodeId);
    if (!nodeResult.ok) return nodeResult;
    const source = nodeResult.value;
    if (source.parentId === null) {
      return fail('ILLEGAL_HIERARCHY', 'The slide root cannot become a component.');
    }

    const componentId = payload.componentId ?? createId();
    const built = createComponentFromNode(slide, payload.nodeId, {
      componentId,
      name: payload.name,
      schemaVersion: SCHEMA_VERSION,
      makeId: createId,
    });
    if (!built.ok) return built;
    const component = built.value.component;

    // Swap the original for an instance, in place, so the slide looks the same
    // afterwards — creating a component must not move anything.
    const removal = removeSubtree(slide, payload.nodeId);
    if (!removal.ok) return removal;

    const instance = createNode({
      type: 'frame',
      id: payload.instanceId ?? createId(),
      name: payload.name,
      transform: source.transform,
      layout: source.layout,
      component: {
        componentId,
        variant: defaultVariant(component),
        properties: defaultProperties(component),
        overrides: {},
      },
    });

    const inserted = insertNode(removal.value.slide, instance, removal.value.parentId, {
      index: removal.value.index,
      registry: ctx.nodeTypes,
    });
    if (!inserted.ok) return inserted;

    return ok({
      document: {
        ...withSlide(ctx.document, inserted.value),
        components: putComponent(ctx.document.components, component),
      },
      editor: { ...ctx.editor, selection: [instance.id] },
      inverse: [
        {
          type: 'component.restoreNodes',
          payload: {
            slideId: slide.id,
            removeNodeIds: [instance.id],
            nodes: removal.value.removed,
            parentId: removal.value.parentId,
            index: removal.value.index,
            deleteComponentIds: [componentId],
          },
        },
      ],
      forward: [
        {
          type: 'component.create',
          payload: { ...payload, componentId, instanceId: instance.id },
        },
      ],
      changes: new ChangeRecorder()
        .component(componentId)
        .node(slide.id, removal.value.parentId, instance.id)
        .build(),
    });
  },
});

/* ------------------------------------------------------------------ *
 * component.instantiate
 * ------------------------------------------------------------------ */

const componentInstantiatePayload = z
  .object({
    slideId: z.string().min(1),
    componentId: z.string().min(1),
    parentId: z.string().min(1),
    index: z.number().int().min(0).optional(),
    nodeId: z.string().min(1).optional(),
    x: z.number().default(0),
    y: z.number().default(0),
    variant: z.record(z.string(), z.string()).optional(),
  })
  .strict();

export const componentInstantiate = defineCommand({
  type: 'component.instantiate',
  schema: componentInstantiatePayload,
  describe: () => 'Place component',
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;

    const component = ctx.document.components[payload.componentId];
    if (!component) {
      return fail('COMMAND_INVALID_PAYLOAD', `No component with id ${payload.componentId}.`);
    }

    const variant = validateVariant(component, payload.variant ?? {});
    if (!variant.ok) return variant;

    const masterRoot = component.nodes[component.rootId];
    const instance = createNode({
      type: 'frame',
      id: payload.nodeId ?? createId(),
      name: component.name,
      transform: masterRoot
        ? { ...masterRoot.transform, x: payload.x, y: payload.y }
        : { ...DEFAULT_TRANSFORM, x: payload.x, y: payload.y },
      ...(masterRoot ? { layout: masterRoot.layout } : {}),
      component: {
        componentId: component.id,
        variant: variant.value,
        properties: defaultProperties(component),
        overrides: {},
      },
    });

    const inserted = insertNode(slide, instance, payload.parentId, {
      ...(payload.index !== undefined ? { index: payload.index } : {}),
      registry: ctx.nodeTypes,
    });
    if (!inserted.ok) return inserted;

    return ok({
      document: withSlide(ctx.document, inserted.value),
      editor: { ...ctx.editor, selection: [instance.id] },
      inverse: [{ type: 'node.delete', payload: { slideId: slide.id, nodeIds: [instance.id] } }],
      forward: [{ type: 'component.instantiate', payload: { ...payload, nodeId: instance.id } }],
      changes: new ChangeRecorder().node(slide.id, payload.parentId, instance.id).build(),
    });
  },
});

/* ------------------------------------------------------------------ *
 * component.detach
 * ------------------------------------------------------------------ */

const componentDetachPayload = z
  .object({ slideId: z.string().min(1), nodeId: z.string().min(1) })
  .strict();

export const componentDetach = defineCommand({
  type: 'component.detach',
  schema: componentDetachPayload,
  describe: () => 'Detach instance',
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;

    const nodeResult = requireNode(slide, payload.nodeId);
    if (!nodeResult.ok) return nodeResult;
    const instanceNode = nodeResult.value;
    if (!instanceNode.component) {
      return fail('COMMAND_FAILED', 'This layer is not a component instance.');
    }
    const component = ctx.document.components[instanceNode.component.componentId];
    if (!component) {
      return fail(
        'COMMAND_FAILED',
        'The component this instance came from is missing, so it cannot be detached into layers.',
      );
    }

    const { root, nodes } = materializeInstance(instanceNode, component, createId);
    const next = { ...slide.nodes };
    for (const node of nodes) next[node.id] = node;
    next[root.id] = root;

    return ok({
      document: withSlide(ctx.document, { ...slide, nodes: next }),
      inverse: [
        {
          type: 'component.restoreNodes',
          payload: {
            slideId: slide.id,
            removeNodeIds: nodes.filter((n) => n.id !== root.id).map((n) => n.id),
            nodes: [instanceNode],
            parentId: instanceNode.parentId ?? slide.rootId,
            index: 0,
            deleteComponentIds: [],
          },
        },
      ],
      // Detaching mints ids, so redo replays the exact materialized nodes.
      forward: [
        {
          type: 'component.restoreNodes',
          payload: {
            slideId: slide.id,
            removeNodeIds: [],
            nodes,
            parentId: instanceNode.parentId ?? slide.rootId,
            index: 0,
            deleteComponentIds: [],
          },
        },
      ],
      changes: new ChangeRecorder().node(slide.id, ...nodes.map((n) => n.id)).build(),
    });
  },
});

/* ------------------------------------------------------------------ *
 * component.restoreNodes — the inverse workhorse
 * ------------------------------------------------------------------ */

const restoreNodesPayload = z
  .object({
    slideId: z.string().min(1),
    /** Nodes to remove before restoring, e.g. the instance being replaced. */
    removeNodeIds: z.array(z.string().min(1)).default([]),
    nodes: z.array(z.unknown()).default([]),
    parentId: z.string().min(1),
    index: z.number().int().min(0).default(0),
    deleteComponentIds: z.array(z.string().min(1)).default([]),
  })
  .strict();

/**
 * Restores an exact set of nodes and optionally drops components.
 *
 * Component operations swap one subtree for another and may add a master; a
 * single inverse command that can undo both halves keeps the operation atomic.
 * Like `node.restore`, it exists as a real command so undo stays "run these
 * commands" rather than a special case.
 */
export const componentRestoreNodes = defineCommand({
  type: 'component.restoreNodes',
  schema: restoreNodesPayload,
  describe: () => 'Restore layers',
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    let slide = slideResult.value;

    const recorder = new ChangeRecorder();
    const nodes = { ...slide.nodes };

    for (const id of payload.removeNodeIds) {
      const existing = nodes[id];
      if (!existing) continue;
      delete nodes[id];
      recorder.node(slide.id, id);
    }
    slide = { ...slide, nodes };

    const restored = payload.nodes as SceneNode[];
    if (restored.length > 0) {
      const parent = slide.nodes[payload.parentId];
      if (!parent) {
        return fail('NODE_NOT_FOUND', `Cannot restore: parent ${payload.parentId} is gone.`);
      }
      const next = { ...slide.nodes };
      for (const node of restored) next[node.id] = node;

      const rootIds = restored.filter((n) => n.parentId === payload.parentId).map((n) => n.id);
      const childIds = parent.childIds.filter(
        (id) => !payload.removeNodeIds.includes(id) && !rootIds.includes(id),
      );
      const at = Math.min(payload.index, childIds.length);
      childIds.splice(at, 0, ...rootIds);
      next[parent.id] = { ...parent, childIds };

      slide = { ...slide, nodes: next };
      recorder.node(slide.id, parent.id, ...restored.map((n) => n.id));
    }

    let components: Readonly<Record<string, ComponentDefinition>> = ctx.document.components;
    if (payload.deleteComponentIds.length > 0) {
      const mutable: Record<string, ComponentDefinition> = { ...components };
      for (const id of payload.deleteComponentIds) {
        delete mutable[id];
        recorder.component(id);
      }
      components = mutable;
    }

    return ok({
      document: { ...withSlide(ctx.document, slide), components },
      editor: {
        ...ctx.editor,
        selection: ctx.editor.selection.filter((id) => slide.nodes[id] !== undefined),
      },
      inverse: [],
      changes: recorder.build(),
    });
  },
});

/* ------------------------------------------------------------------ *
 * component.update
 * ------------------------------------------------------------------ */

const componentUpdatePayload = z
  .object({
    componentId: z.string().min(1),
    /** Dotted paths into the component definition, e.g. `nodes.<id>.style.opacity`. */
    changes: propertyChangesSchema,
  })
  .strict();

export const componentUpdate = defineCommand({
  type: 'component.update',
  schema: componentUpdatePayload,
  describe: () => 'Edit component',
  apply: (ctx, payload): Result<CommandOutput> => {
    const component = ctx.document.components[payload.componentId];
    if (!component) {
      return fail('COMMAND_INVALID_PAYLOAD', `No component with id ${payload.componentId}.`);
    }

    let next: ComponentDefinition = component;
    const inverse: Record<string, unknown> = {};
    let changed = false;

    for (const [path, value] of Object.entries(payload.changes)) {
      if (path === 'id' || path === 'schemaVersion' || path === 'rootId') {
        return fail('COMMAND_INVALID_PAYLOAD', `"${path}" cannot be changed on a component.`);
      }
      const before = getPath(next, path);
      if (deepEqual(before, value)) continue;
      inverse[path] = before;
      next = setPath(next, path, value);
      changed = true;
    }

    if (!changed) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    const parsed = componentDefinitionSchema.safeParse(next);
    if (!parsed.success) {
      return fail(
        'COMMAND_INVALID_PAYLOAD',
        `The component update is not valid: ${parsed.error.issues
          .map((i) => `${i.path.join('.')} ${i.message}`)
          .join('; ')}`,
      );
    }

    // Every slide holding an instance re-renders, so all of them are dirty.
    const recorder = new ChangeRecorder().component(component.id);
    for (const slide of Object.values(ctx.document.slides)) {
      const usesIt = Object.values(slide.nodes).some(
        (n) => n.component?.componentId === component.id,
      );
      if (usesIt) recorder.slide(slide.id);
    }

    return ok({
      document: { ...ctx.document, components: putComponent(ctx.document.components, parsed.data) },
      inverse: [
        { type: 'component.update', payload: { componentId: component.id, changes: inverse } },
      ],
      changes: recorder.build(),
    });
  },
});

export const componentHandlers = [
  componentCreate,
  componentInstantiate,
  componentDetach,
  componentRestoreNodes,
  componentUpdate,
] as unknown as CommandHandler<never>[];

export type { CommandInput as ComponentCommandInput };
