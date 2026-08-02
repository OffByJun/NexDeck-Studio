import type { z } from 'zod';
import type { NexDeckDocument } from './document';
import type { SceneNode } from './node';
import { nodeTypes, type NodeTypeRegistry } from './node-types';
import type { SlideData } from './slide';

/**
 * Structural validation that goes beyond what a single Zod schema can express.
 *
 * Zod checks the shape of each record in isolation. This pass checks the things
 * that only make sense across records: that every id referenced actually exists,
 * that the node tree is a tree, that `props` match the node's registered type.
 *
 * The AI command pipeline runs this against a *scratch* document before the
 * change is committed, which is what makes "AI edits are safe" a mechanism
 * rather than a promise.
 */

export type IssueSeverity = 'error' | 'warning' | 'info';

export interface ValidationIssue {
  readonly severity: IssueSeverity;
  readonly code: string;
  /** Sentence shown to the user. */
  readonly message: string;
  readonly slideId?: string;
  readonly nodeId?: string;
  readonly path?: string;
}

export interface ValidationReport {
  readonly valid: boolean;
  readonly issues: readonly ValidationIssue[];
}

function issue(
  severity: IssueSeverity,
  code: string,
  message: string,
  where?: { slideId?: string; nodeId?: string; path?: string },
): ValidationIssue {
  return {
    severity,
    code,
    message,
    ...(where?.slideId !== undefined ? { slideId: where.slideId } : {}),
    ...(where?.nodeId !== undefined ? { nodeId: where.nodeId } : {}),
    ...(where?.path !== undefined ? { path: where.path } : {}),
  };
}

/** Validates one node's `props` against the schema registered for its type. */
export function validateNodeProps(
  node: SceneNode,
  registry: NodeTypeRegistry = nodeTypes,
): ValidationIssue[] {
  const def = registry.get(node.type);
  if (!def) {
    return [
      issue('error', 'UNKNOWN_NODE_TYPE', `Node type "${node.type}" is not registered.`, {
        nodeId: node.id,
      }),
    ];
  }
  const result = (def.propsSchema as z.ZodTypeAny).safeParse(node.props);
  if (result.success) return [];
  return result.error.issues.map((i) =>
    issue('error', 'INVALID_NODE_PROPS', `${node.type}: ${i.message}`, {
      nodeId: node.id,
      path: `props.${i.path.join('.')}`,
    }),
  );
}

/**
 * Checks that a slide's node map forms a single rooted tree with consistent
 * parent/child links and no cycles.
 */
export function validateSlideTree(
  slide: SlideData,
  registry: NodeTypeRegistry = nodeTypes,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const at = { slideId: slide.id };

  const root = slide.nodes[slide.rootId];
  if (!root) {
    issues.push(
      issue('error', 'MISSING_ROOT', `Slide "${slide.name}" has no root node.`, {
        ...at,
        nodeId: slide.rootId,
      }),
    );
    return issues;
  }
  if (root.parentId !== null) {
    issues.push(
      issue('error', 'ROOT_HAS_PARENT', 'The slide root node must not have a parent.', {
        ...at,
        nodeId: root.id,
      }),
    );
  }

  for (const node of Object.values(slide.nodes)) {
    issues.push(...validateNodeProps(node, registry).map((i) => ({ ...i, slideId: slide.id })));

    const def = registry.get(node.type);
    if (def && !def.canHaveChildren && node.childIds.length > 0) {
      issues.push(
        issue('error', 'LEAF_HAS_CHILDREN', `A "${node.type}" node cannot contain children.`, {
          ...at,
          nodeId: node.id,
        }),
      );
    }

    if (node.parentId !== null) {
      const parent = slide.nodes[node.parentId];
      if (!parent) {
        issues.push(
          issue(
            'error',
            'DANGLING_PARENT',
            `Node "${node.name || node.id}" points at a missing parent.`,
            {
              ...at,
              nodeId: node.id,
            },
          ),
        );
      } else if (!parent.childIds.includes(node.id)) {
        issues.push(
          issue('error', 'BROKEN_LINK', 'Parent and child references disagree.', {
            ...at,
            nodeId: node.id,
          }),
        );
      }
    }

    for (const childId of node.childIds) {
      const child = slide.nodes[childId];
      if (!child) {
        issues.push(
          issue(
            'error',
            'DANGLING_CHILD',
            `Node "${node.name || node.id}" lists a missing child.`,
            {
              ...at,
              nodeId: node.id,
            },
          ),
        );
      } else if (child.parentId !== node.id) {
        issues.push(
          issue('error', 'BROKEN_LINK', 'Child does not point back at its listed parent.', {
            ...at,
            nodeId: childId,
          }),
        );
      }
    }
  }

  // Reachability doubles as a cycle check: a cycle detached from the root is
  // unreachable, and a cycle including the root is caught by the visited guard.
  const reachable = new Set<string>();
  const stack = [slide.rootId];
  while (stack.length > 0) {
    const id = stack.pop() as string;
    if (reachable.has(id)) {
      issues.push(
        issue('error', 'CYCLE', 'The node hierarchy contains a cycle.', { ...at, nodeId: id }),
      );
      continue;
    }
    reachable.add(id);
    const node = slide.nodes[id];
    if (node) stack.push(...node.childIds);
  }

  for (const id of Object.keys(slide.nodes)) {
    if (!reachable.has(id)) {
      issues.push(
        issue('warning', 'ORPHAN_NODE', 'Node is not reachable from the slide root.', {
          ...at,
          nodeId: id,
        }),
      );
    }
  }

  return issues;
}

/** Full document validation: slides, references, assets, ordering. */
export function validateDocument(
  doc: NexDeckDocument,
  registry: NodeTypeRegistry = nodeTypes,
): ValidationReport {
  const issues: ValidationIssue[] = [];

  const slideIds = new Set(Object.keys(doc.slides));
  for (const id of doc.project.slideOrder) {
    if (!slideIds.has(id)) {
      issues.push(
        issue('error', 'MISSING_SLIDE', `Slide order references a missing slide.`, { slideId: id }),
      );
    }
  }
  const ordered = new Set(doc.project.slideOrder);
  for (const id of slideIds) {
    if (!ordered.has(id)) {
      issues.push(
        issue('warning', 'UNORDERED_SLIDE', 'Slide exists but is not in the presentation order.', {
          slideId: id,
        }),
      );
    }
  }
  if (doc.project.slideOrder.length !== ordered.size) {
    issues.push(
      issue('error', 'DUPLICATE_SLIDE_ORDER', 'A slide appears more than once in the order.'),
    );
  }

  for (const slide of Object.values(doc.slides)) {
    issues.push(...validateSlideTree(slide, registry));

    for (const node of Object.values(slide.nodes)) {
      if (node.component && !doc.components[node.component.componentId]) {
        issues.push(
          issue(
            'error',
            'MISSING_COMPONENT',
            'Instance points at a component that no longer exists.',
            {
              slideId: slide.id,
              nodeId: node.id,
            },
          ),
        );
      }
      const assetId = typeof node.props.assetId === 'string' ? node.props.assetId : undefined;
      if (assetId && !doc.assets.assets[assetId]) {
        issues.push(
          issue(
            'error',
            'MISSING_ASSET',
            `Node references an asset that is missing from the project.`,
            {
              slideId: slide.id,
              nodeId: node.id,
              path: 'props.assetId',
            },
          ),
        );
      }
      if (node.style.customCss && node.style.customCss.trim().length > 0) {
        issues.push(
          issue(
            'info',
            'CUSTOM_CSS',
            'Custom CSS bypasses the layout engine; layout results may not match the canvas.',
            { slideId: slide.id, nodeId: node.id, path: 'style.customCss' },
          ),
        );
      }
    }

    const stepTimes = new Set<number>();
    for (const step of slide.steps) {
      if (stepTimes.has(step.time)) {
        issues.push(
          issue('warning', 'DUPLICATE_STEP_TIME', 'Two presentation steps land on the same time.', {
            slideId: slide.id,
          }),
        );
      }
      stepTimes.add(step.time);
    }

    for (const track of slide.timeline?.tracks ?? []) {
      if (!slide.nodes[track.targetNodeId]) {
        issues.push(
          issue(
            'error',
            'DANGLING_ANIMATION_TARGET',
            'An animation track targets a deleted node.',
            {
              slideId: slide.id,
              nodeId: track.targetNodeId,
            },
          ),
        );
      }
    }

    for (const interaction of slide.interactions) {
      if (interaction.targetNodeId && !slide.nodes[interaction.targetNodeId]) {
        issues.push(
          issue('error', 'DANGLING_INTERACTION_TARGET', 'An interaction targets a deleted node.', {
            slideId: slide.id,
            nodeId: interaction.targetNodeId,
          }),
        );
      }
    }
  }

  if (doc.project.themeId !== doc.theme.id) {
    issues.push(
      issue(
        'warning',
        'THEME_MISMATCH',
        'The project references a theme id that is not the loaded theme.',
      ),
    );
  }

  return { valid: !issues.some((i) => i.severity === 'error'), issues };
}
