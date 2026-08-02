import type { NexDeckDocument } from '@nexdeck/document-schema';
import { deepEqual, getPath } from '@nexdeck/shared';

/**
 * A human-readable diff between two documents.
 *
 * The point is review, not reconstruction: an agent's proposal has to be
 * something a person can accept or reject in a few seconds, which means saying
 * "moved 3 layers, changed 1 colour", not emitting a patch.
 *
 * Computed by comparing the two documents rather than by reading the commands,
 * because a command's payload describes an intent and the diff has to describe
 * the outcome — and those differ whenever a handler clamps, sorts or refuses
 * part of what was asked.
 */

export interface FieldChange {
  readonly path: string;
  readonly before: unknown;
  readonly after: unknown;
}

export interface NodeChange {
  readonly slideId: string;
  readonly nodeId: string;
  readonly name: string;
  readonly kind: 'added' | 'removed' | 'changed';
  readonly fields: readonly FieldChange[];
}

export interface SlideChange {
  readonly slideId: string;
  readonly name: string;
  readonly kind: 'added' | 'removed' | 'renamed' | 'reordered' | 'changed';
}

export interface DocumentDiff {
  readonly slides: readonly SlideChange[];
  readonly nodes: readonly NodeChange[];
  readonly projectChanged: boolean;
  readonly themeChanged: boolean;
  /** One line a person can read without opening anything. */
  readonly summary: string;
}

/** Fields worth reporting; the rest is noise in a review. */
const TRACKED_PATHS = [
  'name',
  'role',
  'visible',
  'locked',
  'transform.x',
  'transform.y',
  'transform.width',
  'transform.height',
  'transform.rotation',
  'style.opacity',
  'style.fills',
  'style.strokes',
  'style.radius',
  'style.text',
  'layout.mode',
  'layout.widthMode',
  'layout.heightMode',
  'props.text',
  'props.assetId',
  'component.variant',
  'component.properties',
  'component.overrides',
  'dataBindings',
  'repeater',
];

function compareNodes(
  slideId: string,
  before: NexDeckDocument,
  after: NexDeckDocument,
): NodeChange[] {
  const changes: NodeChange[] = [];
  const beforeSlide = before.slides[slideId];
  const afterSlide = after.slides[slideId];
  if (!beforeSlide || !afterSlide) return changes;

  for (const [nodeId, afterNode] of Object.entries(afterSlide.nodes)) {
    const beforeNode = beforeSlide.nodes[nodeId];
    if (!beforeNode) {
      changes.push({
        slideId,
        nodeId,
        name: afterNode.name || afterNode.type,
        kind: 'added',
        fields: [],
      });
      continue;
    }

    const fields: FieldChange[] = [];
    for (const path of TRACKED_PATHS) {
      const beforeValue = getPath(beforeNode, path);
      const afterValue = getPath(afterNode, path);
      if (!deepEqual(beforeValue, afterValue)) {
        fields.push({ path, before: beforeValue, after: afterValue });
      }
    }
    if (fields.length > 0) {
      changes.push({
        slideId,
        nodeId,
        name: afterNode.name || afterNode.type,
        kind: 'changed',
        fields,
      });
    }
  }

  for (const [nodeId, beforeNode] of Object.entries(beforeSlide.nodes)) {
    if (!afterSlide.nodes[nodeId]) {
      changes.push({
        slideId,
        nodeId,
        name: beforeNode.name || beforeNode.type,
        kind: 'removed',
        fields: [],
      });
    }
  }

  return changes;
}

export function diffDocuments(before: NexDeckDocument, after: NexDeckDocument): DocumentDiff {
  const slides: SlideChange[] = [];
  const nodes: NodeChange[] = [];

  const beforeOrder = before.project.slideOrder;
  const afterOrder = after.project.slideOrder;

  for (const slideId of Object.keys(after.slides)) {
    const beforeSlide = before.slides[slideId];
    const afterSlide = after.slides[slideId];
    if (!afterSlide) continue;

    if (!beforeSlide) {
      slides.push({ slideId, name: afterSlide.name, kind: 'added' });
      continue;
    }
    if (beforeSlide.name !== afterSlide.name) {
      slides.push({ slideId, name: afterSlide.name, kind: 'renamed' });
    } else if (beforeOrder.indexOf(slideId) !== afterOrder.indexOf(slideId)) {
      slides.push({ slideId, name: afterSlide.name, kind: 'reordered' });
    } else if (!deepEqual(beforeSlide, afterSlide)) {
      slides.push({ slideId, name: afterSlide.name, kind: 'changed' });
    }
    nodes.push(...compareNodes(slideId, before, after));
  }

  for (const [slideId, beforeSlide] of Object.entries(before.slides)) {
    if (!after.slides[slideId]) {
      slides.push({ slideId, name: beforeSlide.name, kind: 'removed' });
    }
  }

  const projectChanged = !deepEqual(
    { ...before.project, updatedAt: 0 },
    { ...after.project, updatedAt: 0 },
  );
  const themeChanged = !deepEqual(before.theme, after.theme);

  return {
    slides,
    nodes,
    projectChanged,
    themeChanged,
    summary: summarize(slides, nodes, themeChanged),
  };
}

function summarize(
  slides: readonly SlideChange[],
  nodes: readonly NodeChange[],
  themeChanged: boolean,
): string {
  const parts: string[] = [];

  const added = nodes.filter((n) => n.kind === 'added').length;
  const removed = nodes.filter((n) => n.kind === 'removed').length;
  const changed = nodes.filter((n) => n.kind === 'changed').length;

  if (added > 0) parts.push(`${added} layer(s) added`);
  if (removed > 0) parts.push(`${removed} layer(s) removed`);
  if (changed > 0) parts.push(`${changed} layer(s) changed`);

  const slidesAdded = slides.filter((s) => s.kind === 'added').length;
  const slidesRemoved = slides.filter((s) => s.kind === 'removed').length;
  if (slidesAdded > 0) parts.push(`${slidesAdded} slide(s) added`);
  if (slidesRemoved > 0) parts.push(`${slidesRemoved} slide(s) removed`);
  if (themeChanged) parts.push('theme changed');

  return parts.length > 0 ? parts.join(', ') : 'no visible change';
}

/** A short, indented rendering for a terminal or a chat reply. */
export function formatDiff(diff: DocumentDiff, options: { maxLines?: number } = {}): string {
  const max = options.maxLines ?? 40;
  const lines: string[] = [diff.summary];

  for (const slide of diff.slides) {
    lines.push(`  slide "${slide.name}" ${slide.kind}`);
  }
  for (const node of diff.nodes) {
    if (node.kind !== 'changed') {
      lines.push(`  ${node.kind} "${node.name}"`);
      continue;
    }
    lines.push(`  changed "${node.name}"`);
    for (const field of node.fields) {
      lines.push(`    ${field.path}: ${format(field.before)} -> ${format(field.after)}`);
    }
  }

  if (lines.length > max) {
    const hidden = lines.length - max;
    return `${lines.slice(0, max).join('\n')}\n  … and ${hidden} more line(s)`;
  }
  return lines.join('\n');
}

function format(value: unknown): string {
  if (value === undefined) return '(none)';
  if (typeof value === 'number') return String(Math.round(value * 100) / 100);
  if (typeof value === 'string') return value.length > 30 ? `"${value.slice(0, 30)}…"` : `"${value}"`;
  if (Array.isArray(value)) return `[${value.length}]`;
  if (typeof value === 'object') return '{…}';
  return String(value);
}
