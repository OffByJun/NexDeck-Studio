import type { CommandInput, DocumentSession } from '@nexdeck/command-system';
import type { NexDeckDocument } from '@nexdeck/document-schema';
import { validateDocument, type ValidationIssue } from '@nexdeck/document-schema';
import { fail, ok, type NexDeckError, type Result } from '@nexdeck/shared';
import { diffDocuments, formatDiff, type DocumentDiff } from './diff';

/**
 * The pipeline every agent change goes through.
 *
 *   commands -> schema validation -> apply to a scratch document ->
 *   document validation -> diff -> the caller accepts or rejects
 *
 * The important property is that nothing is committed until the whole batch has
 * been proved to produce a valid document. An agent cannot leave a project half
 * edited, because a rejected batch never touched the live session at all — the
 * session's own `transaction` is atomic, and `dryRun` does not even get that far.
 *
 * The agent also never gets a mutable document. It gets a summary and a diff;
 * the only way it can change anything is to propose commands.
 */

export interface ApplyLimits {
  /** Refuses batches larger than this. */
  readonly maxCommands?: number;
  /**
   * Refuses a batch that would touch more than this many nodes.
   *
   * A guard against the failure mode where a misread instruction produces a
   * plausible-looking batch that rewrites the whole deck. The number is not
   * about performance; it is about how much a person can review at once.
   */
  readonly maxChangedNodes?: number;
  /** Refuses a batch that would delete more than this many nodes. */
  readonly maxDeletedNodes?: number;
}

export const DEFAULT_LIMITS: Required<ApplyLimits> = {
  maxCommands: 200,
  maxChangedNodes: 400,
  maxDeletedNodes: 50,
};

export interface Proposal {
  readonly commands: readonly CommandInput<unknown>[];
  readonly document: NexDeckDocument;
  readonly diff: DocumentDiff;
  readonly formatted: string;
  readonly warnings: readonly ValidationIssue[];
}

export interface ApplyOutcome {
  readonly diff: DocumentDiff;
  readonly formatted: string;
  readonly commandCount: number;
  readonly undoLabel: string;
}

/**
 * Runs commands against a copy and reports what they would do.
 *
 * Nothing is committed. This is what the editor's "review AI change" flow and
 * the CLI's `--dry-run` both call.
 */
export function proposeCommands(
  session: DocumentSession,
  commands: readonly CommandInput<unknown>[],
  limits: ApplyLimits = {},
): Result<Proposal> {
  const resolved = { ...DEFAULT_LIMITS, ...limits };

  if (commands.length === 0) {
    return fail('COMMAND_INVALID_PAYLOAD', 'No commands were supplied.');
  }
  if (commands.length > resolved.maxCommands) {
    return fail(
      'COMMAND_FAILED',
      `That is ${commands.length} commands; the limit is ${resolved.maxCommands}. Split the change into smaller steps that can be reviewed.`,
    );
  }

  const before = session.document;
  const preview = session.dryRun(commands, 'ai');
  if (!preview.ok) return preview;

  const diff = diffDocuments(before, preview.value.document);

  const changedNodes = diff.nodes.length;
  if (changedNodes > resolved.maxChangedNodes) {
    return fail(
      'COMMAND_FAILED',
      `That change touches ${changedNodes} layers, past the limit of ${resolved.maxChangedNodes}. A change this wide is usually a misread instruction rather than an intent.`,
      { details: { changedNodes } },
    );
  }

  const deleted = diff.nodes.filter((node) => node.kind === 'removed').length;
  if (deleted > resolved.maxDeletedNodes) {
    return fail(
      'COMMAND_FAILED',
      `That change deletes ${deleted} layers, past the limit of ${resolved.maxDeletedNodes}. Deleting this much needs to be done deliberately, in smaller steps.`,
      { details: { deletedNodes: deleted } },
    );
  }

  // Errors would have failed the dry run; what is left is worth surfacing but
  // not worth refusing over — an orphaned node or an unused slide, say.
  const report = validateDocument(preview.value.document);
  const warnings = report.issues.filter((issue) => issue.severity === 'warning');

  return ok({
    commands,
    document: preview.value.document,
    diff,
    formatted: formatDiff(diff),
    warnings,
  });
}

/**
 * Commits a batch as a single undoable step.
 *
 * Re-validated on the way in rather than trusting an earlier proposal: the
 * document may have moved on since, and applying a batch computed against a
 * stale document is exactly how an agent edit lands on the wrong nodes.
 */
export function applyCommands(
  session: DocumentSession,
  commands: readonly CommandInput<unknown>[],
  options: { label?: string; limits?: ApplyLimits } = {},
): Result<ApplyOutcome> {
  const proposal = proposeCommands(session, commands, options.limits ?? {});
  if (!proposal.ok) return proposal;

  const before = session.document;
  const label = options.label ?? `AI: ${proposal.value.diff.summary}`;

  const result = session.transaction(commands, { source: 'ai', label });
  if (!result.ok) return result;

  // The transaction is atomic, so a failure above left nothing behind. This
  // recomputes against what actually landed, which can differ from the preview
  // if a handler clamped a value.
  const diff = diffDocuments(before, session.document);

  return ok({
    diff,
    formatted: formatDiff(diff),
    commandCount: commands.length,
    undoLabel: label,
  });
}

/** Parses a JSON command batch, with errors an agent can act on. */
export function parseCommandBatch(input: unknown): Result<CommandInput<unknown>[]> {
  const raw =
    typeof input === 'object' && input !== null && 'commands' in input
      ? (input as { commands: unknown }).commands
      : input;

  if (!Array.isArray(raw)) {
    return fail(
      'COMMAND_INVALID_PAYLOAD',
      'Expected an array of commands, or an object with a "commands" array.',
    );
  }

  const commands: CommandInput<unknown>[] = [];
  for (const [index, entry] of raw.entries()) {
    if (typeof entry !== 'object' || entry === null) {
      return fail('COMMAND_INVALID_PAYLOAD', `Command ${index} is not an object.`);
    }
    const type = (entry as { type?: unknown }).type;
    if (typeof type !== 'string' || type.length === 0) {
      return fail('COMMAND_INVALID_PAYLOAD', `Command ${index} has no "type".`);
    }
    commands.push({ type, payload: (entry as { payload?: unknown }).payload ?? {} });
  }
  return ok(commands);
}

export type { NexDeckError };
