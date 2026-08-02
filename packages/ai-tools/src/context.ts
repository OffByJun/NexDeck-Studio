import { expandComponents } from '@nexdeck/component-engine';
import { applyData } from '@nexdeck/data-core';
import { getOrderedSlides, walkSlide, worldBounds } from '@nexdeck/document-core';
import type { NexDeckDocument, SceneNode, SlideData } from '@nexdeck/document-schema';
import { nodeTypes, validateDocument } from '@nexdeck/document-schema';
import { deriveLayout } from '@nexdeck/layout-engine';
import type { Rect } from '@nexdeck/shared';

/**
 * What an agent is told about a project.
 *
 * Two rules shape this:
 *
 *  1. **Report resolved geometry, not authored values.** An agent asked to
 *     "align these three cards" needs where they actually are, which after
 *     auto layout and repeaters is not what `transform.x` says. So the context
 *     runs the same derivations the canvas does.
 *  2. **Report semantics, not just structure.** `role`, `name` and `type` are
 *     what let an agent target "the section title" instead of guessing from
 *     font size.
 *
 * Everything here is read-only. Changing anything goes through commands.
 */

export interface NodeSummary {
  readonly id: string;
  readonly type: string;
  readonly name: string;
  readonly role?: string;
  readonly parentId: string | null;
  readonly childIds: readonly string[];
  readonly visible: boolean;
  readonly locked: boolean;
  /** Resolved position on the slide, after layout and data expansion. */
  readonly bounds: Rect;
  /** The authored box, when it differs from the resolved one. */
  readonly authored?: Rect;
  readonly text?: string;
  readonly opacity: number;
  readonly componentId?: string;
  readonly animatedProperties?: readonly string[];
  /** True for nodes that exist only in the derived slide, e.g. repeated rows. */
  readonly derived?: boolean;
}

export interface SlideSummary {
  readonly id: string;
  readonly index: number;
  readonly name: string;
  /**
   * The slide root. An agent adding a layer needs a parent, and the root is
   * the only one that always exists — omitting it made `node.create` unreachable
   * from outside the editor.
   */
  readonly rootId: string;
  readonly nodeCount: number;
  readonly speakerNotes: string;
  readonly stepCount: number;
  readonly hasAnimation: boolean;
  readonly interactionCount: number;
}

export interface ProjectContext {
  readonly name: string;
  readonly slideCount: number;
  readonly viewport: { width: number; height: number };
  readonly slides: readonly SlideSummary[];
  readonly theme: {
    readonly id: string;
    readonly colors: Readonly<Record<string, string>>;
    readonly typography: readonly string[];
  };
  readonly components: readonly { id: string; name: string; variantAxes: readonly string[] }[];
  readonly variables: readonly { name: string; type: string; initialValue: unknown }[];
  readonly dataSources: readonly { id: string; name: string; kind: string; hasData: boolean }[];
  readonly nodeTypes: readonly string[];
  readonly issues: readonly { severity: string; code: string; message: string }[];
}

/** Resolves a slide the way the canvas does, so reported geometry is real. */
export function deriveSlide(document: NexDeckDocument, slide: SlideData): SlideData {
  const withData = applyData(slide, document.project.dataSources).slide;
  const expanded = expandComponents(withData, document.components).slide;
  const viewport = slide.viewport ?? document.project.defaultViewport;
  return deriveLayout(expanded, { viewport }).slide;
}

export function summarizeProject(document: NexDeckDocument): ProjectContext {
  const report = validateDocument(document);

  return {
    name: document.project.name,
    slideCount: document.project.slideOrder.length,
    viewport: document.project.defaultViewport,
    slides: getOrderedSlides(document).map((slide, index) => ({
      id: slide.id,
      index,
      name: slide.name,
      rootId: slide.rootId,
      nodeCount: Object.keys(slide.nodes).length - 1,
      speakerNotes: slide.speakerNotes,
      stepCount: slide.steps.length,
      hasAnimation: (slide.timeline?.tracks.length ?? 0) > 0,
      interactionCount: slide.interactions.length,
    })),
    theme: {
      id: document.theme.id,
      colors: document.theme.colors,
      typography: Object.keys(document.theme.typography),
    },
    components: Object.values(document.components).map((component) => ({
      id: component.id,
      name: component.name,
      variantAxes: component.variantAxes.map((axis) => axis.name),
    })),
    variables: document.project.variables.map((variable) => ({
      name: variable.name,
      type: variable.valueType,
      initialValue: variable.initialValue,
    })),
    dataSources: document.project.dataSources.map((source) => ({
      id: source.id,
      name: source.name,
      kind: source.kind,
      hasData: source.content.length > 0 || source.snapshot !== undefined,
    })),
    nodeTypes: nodeTypes.list().map((definition) => definition.type),
    issues: report.issues
      .filter((issue) => issue.severity !== 'info')
      .map((issue) => ({ severity: issue.severity, code: issue.code, message: issue.message })),
  };
}

function summarizeNode(
  node: SceneNode,
  derived: SlideData,
  authoredSlide: SlideData,
  animatedByNode: ReadonlyMap<string, string[]>,
): NodeSummary {
  const bounds = worldBounds(derived, node.id) ?? { x: 0, y: 0, width: 0, height: 0 };
  const authoredNode = authoredSlide.nodes[node.id];
  const authoredBounds = authoredNode
    ? {
        x: authoredNode.transform.x,
        y: authoredNode.transform.y,
        width: authoredNode.transform.width,
        height: authoredNode.transform.height,
      }
    : undefined;

  const differs =
    authoredBounds !== undefined &&
    (authoredBounds.x !== bounds.x ||
      authoredBounds.y !== bounds.y ||
      authoredBounds.width !== bounds.width ||
      authoredBounds.height !== bounds.height);

  const animated = animatedByNode.get(node.id);

  return {
    id: node.id,
    type: node.type,
    name: node.name,
    ...(node.role !== undefined ? { role: node.role } : {}),
    parentId: node.parentId,
    childIds: node.childIds,
    visible: node.visible,
    locked: node.locked,
    bounds,
    // Reporting both only when they differ keeps the common case terse and
    // makes the interesting case impossible to miss.
    ...(differs ? { authored: authoredBounds } : {}),
    ...(typeof node.props.text === 'string' ? { text: node.props.text } : {}),
    opacity: node.style.opacity,
    ...(node.component ? { componentId: node.component.componentId } : {}),
    ...(animated && animated.length > 0 ? { animatedProperties: animated } : {}),
    ...(authoredNode === undefined ? { derived: true } : {}),
  };
}

/** Every node on a slide, with resolved geometry. */
export function summarizeSlide(
  document: NexDeckDocument,
  slideId: string,
): { slide: SlideSummary; nodes: NodeSummary[] } | undefined {
  const authored = document.slides[slideId];
  if (!authored) return undefined;

  const derived = deriveSlide(document, authored);
  const index = document.project.slideOrder.indexOf(slideId);

  const animatedByNode = new Map<string, string[]>();
  for (const track of authored.timeline?.tracks ?? []) {
    if (!track.enabled) continue;
    const existing = animatedByNode.get(track.targetNodeId) ?? [];
    existing.push(track.propertyPath);
    animatedByNode.set(track.targetNodeId, existing);
  }

  return {
    slide: {
      id: authored.id,
      index,
      name: authored.name,
      rootId: authored.rootId,
      nodeCount: Object.keys(authored.nodes).length - 1,
      speakerNotes: authored.speakerNotes,
      stepCount: authored.steps.length,
      hasAnimation: (authored.timeline?.tracks.length ?? 0) > 0,
      interactionCount: authored.interactions.length,
    },
    nodes: walkSlide(derived)
      .filter((node) => node.id !== derived.rootId)
      .map((node) => summarizeNode(node, derived, authored, animatedByNode)),
  };
}

/** One node, with the detail an agent needs to edit it precisely. */
export function summarizeNodeById(
  document: NexDeckDocument,
  slideId: string,
  nodeId: string,
): (NodeSummary & { style: unknown; layout: unknown; props: unknown }) | undefined {
  const authored = document.slides[slideId];
  const node = authored?.nodes[nodeId];
  if (!authored || !node) return undefined;

  const derived = deriveSlide(document, authored);
  const summary = summarizeNode(node, derived, authored, new Map());

  return {
    ...summary,
    style: node.style,
    layout: node.layout,
    props: node.props,
  };
}
