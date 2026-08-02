import type { NexDeckDocument, NodeTypeRegistry } from '@nexdeck/document-schema';
import type { Result } from '@nexdeck/shared';
import type { z } from 'zod';
import type { ChangeSet } from './changes';

/** Where a change came from. Recorded on every command for the audit log. */
export type CommandSource = 'user' | 'ai' | 'plugin' | 'system' | 'cli';

/** A command as authored by a caller: just a type and a payload. */
export interface CommandInput<P = unknown> {
  readonly type: string;
  readonly payload: P;
}

/** A command as executed: stamped with identity, time and origin. */
export interface Command<P = unknown> extends CommandInput<P> {
  readonly id: string;
  readonly timestamp: number;
  readonly source: CommandSource;
  /** Human-readable label shown in the history panel, e.g. "Move 3 layers". */
  readonly label?: string;
}

/**
 * Editor state that is *not* part of the saved document.
 *
 * Selection and the active slide are driven through commands so that the AI,
 * the CLI and a plugin can steer the editor the same way the UI does — but they
 * are deliberately not persisted to disk, because a selection change must not
 * dirty a file or consume an undo step.
 */
export interface EditorState {
  readonly activeSlideId: string | null;
  readonly selection: readonly string[];
  /** Node currently being text-edited in place, if any. */
  readonly editingNodeId: string | null;
}

export const INITIAL_EDITOR_STATE: EditorState = Object.freeze({
  activeSlideId: null,
  selection: Object.freeze([]) as readonly string[],
  editingNodeId: null,
});

export interface CommandContext {
  readonly document: NexDeckDocument;
  readonly editor: EditorState;
  readonly nodeTypes: NodeTypeRegistry;
  readonly source: CommandSource;
  readonly now: number;
}

export interface CommandOutput {
  readonly document: NexDeckDocument;
  readonly editor?: EditorState;
  /**
   * Commands that undo this one, applied in the order given.
   *
   * Undo is expressed as commands rather than as a document snapshot: snapshots
   * of a 100-slide deck are expensive to hold 500 of, and inverse commands are
   * serializable, which is what lets the AI preview show "what undo would do".
   */
  readonly inverse: readonly CommandInput[];
  /**
   * The replayable form of this command, when the command as written is not
   * deterministic.
   *
   * A `node.create` without an explicit id mints a new UUID, so redoing the raw
   * command would produce a *different* node and orphan every binding that
   * pointed at the first one. Handlers that generate identity return a
   * normalized command here — the same operation with the ids pinned — and
   * history stores that instead of the original input.
   */
  readonly forward?: readonly CommandInput[];
  readonly changes: ChangeSet;
  /**
   * Consecutive commands sharing a merge key collapse into one history entry —
   * this is what turns 200 pointermove events into a single undoable "Move".
   */
  readonly mergeKey?: string;
}

export interface CommandHandler<P = unknown> {
  readonly type: string;
  /** Validates the payload before `apply` runs. Rejects unknown keys. */
  readonly schema: z.ZodType<P>;
  /**
   * True for commands that change only editor state (selection, active slide).
   * Transient commands never enter history and never mark the project dirty.
   */
  readonly transient?: boolean;
  /** Label for the history panel; falls back to the command type. */
  readonly describe?: (payload: P, ctx: CommandContext) => string;
  readonly apply: (ctx: CommandContext, payload: P) => Result<CommandOutput>;
}

/** Result of executing one command or one transaction. */
export interface ExecutionResult {
  readonly document: NexDeckDocument;
  readonly editor: EditorState;
  readonly changes: ChangeSet;
  readonly commands: readonly Command[];
  readonly label: string;
  /** False when the command was a no-op and nothing entered history. */
  readonly recorded: boolean;
}
