import type { NexDeckDocument, SceneNode, SlideData } from '@nexdeck/document-schema';
import { baseNodeSchema } from '@nexdeck/document-schema';
import { deepEqual, fail, getPath, ok, setPath, type Result } from '@nexdeck/shared';
import { z } from 'zod';

/** Shared payload fragments, so every handler spells these the same way. */
export const slideRef = z.object({ slideId: z.string().min(1) });

export const nodeRef = z.object({
  slideId: z.string().min(1),
  nodeId: z.string().min(1),
});

/** A sparse set of edits keyed by dotted property path. */
export const propertyChangesSchema = z.record(z.string().min(1), z.unknown());
export type PropertyChanges = z.infer<typeof propertyChangesSchema>;

export function requireSlide(doc: NexDeckDocument, slideId: string): Result<SlideData> {
  const slide = doc.slides[slideId];
  if (!slide) return fail('SLIDE_NOT_FOUND', `No slide with id ${slideId} in this project.`);
  return ok(slide);
}

export function requireNode(slide: SlideData, nodeId: string): Result<SceneNode> {
  const node = slide.nodes[nodeId];
  if (!node) return fail('NODE_NOT_FOUND', `No node with id ${nodeId} on slide "${slide.name}".`);
  return ok(node);
}

/**
 * Applies dotted-path edits to a node and computes the edits that undo them.
 *
 * Working in terms of paths rather than whole objects keeps both the command
 * and its inverse small: changing one corner radius records one path, not the
 * entire style block, which matters when 200 of these land in a history stack.
 *
 * Paths that would not change anything are dropped, so a no-op edit produces an
 * empty change set and never reaches the undo stack.
 */
export function applyPropertyChanges(
  node: SceneNode,
  changes: PropertyChanges,
): Result<{ node: SceneNode; inverse: PropertyChanges; changed: boolean }> {
  let next: SceneNode = node;
  const inverse: PropertyChanges = {};
  let changed = false;

  for (const [path, value] of Object.entries(changes)) {
    if (path === 'id' || path === 'parentId' || path === 'childIds') {
      return fail(
        'COMMAND_INVALID_PAYLOAD',
        `"${path}" cannot be changed with node.update; use the hierarchy commands instead.`,
      );
    }
    const before = getPath(next, path);
    if (deepEqual(before, value)) continue;
    inverse[path] = before;
    next = setPath(next, path, value);
    changed = true;
  }

  if (!changed) return ok({ node, inverse, changed: false });

  // Re-validating the envelope here is what stops a bad path (`transform.with`)
  // or a wrong-typed value from being written into the document at all.
  const parsed = baseNodeSchema.safeParse(next);
  if (!parsed.success) {
    return fail(
      'COMMAND_INVALID_PAYLOAD',
      `The update would make the node invalid: ${parsed.error.issues
        .map((i) => `${i.path.join('.') || '(root)'} ${i.message}`)
        .join('; ')}`,
      { details: { issues: parsed.error.issues } },
    );
  }

  return ok({ node: parsed.data, inverse, changed: true });
}

/** Numbers stored in the document are rounded, so JSON diffs stay readable. */
export function roundTo(value: number, precision = 3): number {
  const f = 10 ** precision;
  return Math.round(value * f) / f;
}
