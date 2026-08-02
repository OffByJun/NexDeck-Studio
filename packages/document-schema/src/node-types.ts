import { z } from 'zod';
import type { SceneNode } from './node';

/**
 * The node type registry.
 *
 * Node types are data, not a hard-coded union: the built-ins below register
 * themselves the same way a plugin does. Everything that needs to know "what
 * can this node do" (inspector, exporters, validator, AI tools) reads the
 * registry instead of switching on a string.
 */
export interface NodeTypeDefinition<TProps extends z.ZodTypeAny = z.ZodTypeAny> {
  readonly type: string;
  readonly label: string;
  readonly category: 'core' | 'presentation' | 'advanced' | 'plugin';
  readonly propsSchema: TProps;
  /** Whether the node may contain children at all. */
  readonly canHaveChildren: boolean;
  /** Default envelope fields applied when the node is created. */
  readonly defaults?: () => Partial<Omit<SceneNode, 'id' | 'type'>>;
  /** Node types this one accepts as children; `undefined` means "any". */
  readonly allowedChildTypes?: readonly string[];
}

export class NodeTypeRegistry {
  readonly #types = new Map<string, NodeTypeDefinition>();

  register(def: NodeTypeDefinition): void {
    if (this.#types.has(def.type)) {
      throw new Error(`Node type "${def.type}" is already registered.`);
    }
    this.#types.set(def.type, def);
  }

  /** Replaces an existing definition. Used by hot reload, not by normal code. */
  replace(def: NodeTypeDefinition): void {
    this.#types.set(def.type, def);
  }

  unregister(type: string): boolean {
    return this.#types.delete(type);
  }

  get(type: string): NodeTypeDefinition | undefined {
    return this.#types.get(type);
  }

  has(type: string): boolean {
    return this.#types.has(type);
  }

  list(): NodeTypeDefinition[] {
    return [...this.#types.values()];
  }
}

/* ------------------------------------------------------------------ *
 * Built-in node props
 * ------------------------------------------------------------------ */

export const frameProps = z.object({}).strict();

export const groupProps = z.object({}).strict();

export const textProps = z
  .object({
    /** Plain text content. Rich text lives in `richText` when present. */
    text: z.string().default(''),
    /**
     * Portable rich-text document (Tiptap/ProseMirror JSON shape).
     *
     * Stored as structured JSON rather than an HTML string so that character-
     * and word-level text animation can address ranges without re-parsing HTML.
     */
    richText: z.unknown().optional(),
    autoHeight: z.boolean().default(false),
  })
  .strict();

export const imageProps = z
  .object({
    assetId: z.string().min(1),
    /** Accessibility alternative text; surfaced by the a11y checker when empty. */
    alt: z.string().default(''),
    fit: z.enum(['fill', 'contain', 'cover', 'none', 'scale-down']).default('cover'),
  })
  .strict();

export const shapeKindSchema = z.enum(['rectangle', 'ellipse', 'polygon', 'star', 'path']);

export const shapeProps = z
  .object({
    shape: shapeKindSchema.default('rectangle'),
    /** Point count for polygon/star. */
    points: z.number().int().min(3).optional(),
    /** Inner radius ratio for star, 0..1. */
    innerRadius: z.number().min(0).max(1).optional(),
    /** SVG path data when `shape === 'path'`. */
    pathData: z.string().optional(),
  })
  .strict();

export const lineProps = z
  .object({
    /** Endpoints in node-local space, normalized 0..1. */
    start: z.object({ x: z.number(), y: z.number() }).strict().default({ x: 0, y: 0 }),
    end: z.object({ x: z.number(), y: z.number() }).strict().default({ x: 1, y: 0 }),
    startCap: z.enum(['none', 'arrow', 'circle', 'square']).default('none'),
    endCap: z.enum(['none', 'arrow', 'circle', 'square']).default('none'),
  })
  .strict();

/** Registers the node types the editor ships with. */
export function createDefaultNodeTypeRegistry(): NodeTypeRegistry {
  const registry = new NodeTypeRegistry();

  registry.register({
    type: 'frame',
    label: 'Frame',
    category: 'core',
    propsSchema: frameProps,
    canHaveChildren: true,
    defaults: () => ({ name: 'Frame' }),
  });

  registry.register({
    type: 'group',
    label: 'Group',
    category: 'core',
    propsSchema: groupProps,
    canHaveChildren: true,
  });

  registry.register({
    type: 'text',
    label: 'Text',
    category: 'core',
    propsSchema: textProps,
    canHaveChildren: false,
  });

  registry.register({
    type: 'image',
    label: 'Image',
    category: 'core',
    propsSchema: imageProps,
    canHaveChildren: false,
  });

  registry.register({
    type: 'shape',
    label: 'Shape',
    category: 'core',
    propsSchema: shapeProps,
    canHaveChildren: false,
  });

  registry.register({
    type: 'line',
    label: 'Line',
    category: 'core',
    propsSchema: lineProps,
    canHaveChildren: false,
  });

  return registry;
}

/** The registry used by the running app. Plugins add to this instance. */
export const nodeTypes: NodeTypeRegistry = createDefaultNodeTypeRegistry();
