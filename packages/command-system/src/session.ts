import type { NexDeckDocument, NodeTypeRegistry } from '@nexdeck/document-schema';
import { nodeTypes as defaultNodeTypes, validateDocument } from '@nexdeck/document-schema';
import { createId, fail, ok, type Result } from '@nexdeck/shared';
import { HistoryStack, type HistoryState } from '@nexdeck/history';
import { ChangeRecorder, isEmptyChangeSet, type ChangeSet } from './changes';
import type { CommandRegistry } from './registry';
import {
  INITIAL_EDITOR_STATE,
  type Command,
  type CommandContext,
  type CommandInput,
  type CommandSource,
  type EditorState,
  type ExecutionResult,
} from './types';

export interface SessionEvent {
  readonly document: NexDeckDocument;
  readonly editor: EditorState;
  readonly changes: ChangeSet;
  readonly history: HistoryState;
  readonly commands: readonly Command[];
  readonly reason: 'execute' | 'undo' | 'redo' | 'replace';
}

export type SessionListener = (event: SessionEvent) => void;

export interface SessionOptions {
  readonly registry: CommandRegistry;
  readonly nodeTypes?: NodeTypeRegistry;
  readonly historyLimit?: number;
  readonly mergeWindowMs?: number;
  readonly now?: () => number;
  /**
   * Runs full document validation after every command.
   *
   * On by default in development and in the AI pipeline, where a malformed
   * document must never reach disk; the editor turns it off for high-frequency
   * gestures once a project grows past the size where an O(nodes) check per
   * pointer event is affordable.
   */
  readonly validateAfterEachCommand?: boolean;
}

interface HistoryPayload {
  /** Replayable commands, already normalized so redo reproduces the same ids. */
  readonly commands: readonly CommandInput[];
}

/**
 * Owns the current document, the editor state and the undo stack.
 *
 * This is the object every mutation path talks to. It is deliberately not a
 * React store and not an Electron service: the same session runs in the editor
 * renderer, in a headless CLI export and inside the AI preview sandbox.
 */
export class DocumentSession {
  #document: NexDeckDocument;
  #editor: EditorState;
  readonly #registry: CommandRegistry;
  readonly #nodeTypes: NodeTypeRegistry;
  readonly #history: HistoryStack<HistoryPayload, readonly CommandInput[]>;
  readonly #listeners = new Set<SessionListener>();
  readonly #now: () => number;
  readonly #validateEach: boolean;
  /** Non-null while undo/redo runs, so re-executed commands do not re-enter history. */
  #replaying: 'undo' | 'redo' | null = null;

  constructor(document: NexDeckDocument, options: SessionOptions) {
    this.#document = document;
    this.#registry = options.registry;
    this.#nodeTypes = options.nodeTypes ?? defaultNodeTypes;
    this.#now = options.now ?? (() => Date.now());
    this.#validateEach = options.validateAfterEachCommand ?? true;
    this.#history = new HistoryStack({
      limit: options.historyLimit ?? document.project.settings.historyLimit,
      ...(options.mergeWindowMs !== undefined ? { mergeWindowMs: options.mergeWindowMs } : {}),
    });
    this.#editor = {
      ...INITIAL_EDITOR_STATE,
      activeSlideId: document.project.slideOrder[0] ?? null,
    };
  }

  get document(): NexDeckDocument {
    return this.#document;
  }

  get editor(): EditorState {
    return this.#editor;
  }

  get history(): HistoryState {
    return this.#history.state;
  }

  get registry(): CommandRegistry {
    return this.#registry;
  }

  subscribe(listener: SessionListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Marks the current history position as saved; drives the dirty indicator. */
  markSaved(): void {
    this.#history.markSaved();
  }

  /** Ends the current merge run, so the next gesture starts a fresh undo step. */
  endGesture(): void {
    this.#history.breakMerge();
  }

  /**
   * Replaces the document wholesale, e.g. after loading a project from disk.
   * Clears history: undoing across a file load would be meaningless.
   */
  replaceDocument(document: NexDeckDocument, editor?: Partial<EditorState>): void {
    this.#document = document;
    this.#history.clear();
    this.#editor = {
      ...INITIAL_EDITOR_STATE,
      activeSlideId: document.project.slideOrder[0] ?? null,
      ...editor,
    };
    const recorder = new ChangeRecorder().project().theme().assets();
    recorder.slide(...Object.keys(document.slides));
    this.#emit(recorder.build(), [], 'replace');
  }

  /** Executes one command. Equivalent to a single-command transaction. */
  execute<P>(
    input: CommandInput<P>,
    options: { source?: CommandSource; label?: string } = {},
  ): Result<ExecutionResult> {
    return this.transaction([input], options);
  }

  /**
   * Executes a list of commands as one atomic unit.
   *
   * Either every command applies and one history entry is recorded, or nothing
   * changes at all. This is what makes an AI edit safe to accept or reject as a
   * whole, and what keeps a multi-step operation like "group these five nodes"
   * from leaving half a group behind when step four fails.
   */
  transaction(
    inputs: readonly CommandInput<never>[] | readonly CommandInput<unknown>[],
    options: { source?: CommandSource; label?: string; mergeKey?: string } = {},
  ): Result<ExecutionResult> {
    const source = options.source ?? 'user';
    const applied = this.#applyAll(inputs, source);
    if (!applied.ok) return applied;

    const { document, editor, changes, commands, replayable, inverse, mergeKey } = applied.value;

    if (this.#validateEach) {
      const report = validateDocument(document, this.#nodeTypes);
      if (!report.valid) {
        const first = report.issues.find((i) => i.severity === 'error');
        return fail(
          'COMMAND_FAILED',
          `The change was rejected because it would leave the project invalid: ${first?.message ?? 'unknown problem'}`,
          { details: { issues: report.issues.filter((i) => i.severity === 'error') } },
        );
      }
    }

    this.#document = document;
    this.#editor = editor;

    const label = options.label ?? commands[0]?.label ?? commands[0]?.type ?? 'Change';
    const transient = commands.length > 0 && commands.every((c) => this.#isTransient(c.type));
    const recorded = !transient && !isEmptyChangeSet(changes) && this.#replaying === null;

    if (recorded) {
      this.#history.push(
        {
          label,
          timestamp: this.#now(),
          forward: { commands: replayable },
          inverse,
          ...((options.mergeKey ?? mergeKey) ? { mergeKey: options.mergeKey ?? mergeKey } : {}),
        },
        // Merging concatenates rather than replaces: redo must re-run the whole
        // run in order, and undo must unwind it newest-first.
        (older, newer) => ({
          forward: { commands: [...older.forward.commands, ...newer.forward.commands] },
          inverse: [...newer.inverse, ...older.inverse],
        }),
      );
    }

    this.#emit(changes, commands, this.#replaying ?? 'execute');

    return ok({ document, editor, changes, commands, label, recorded });
  }

  undo(): Result<ExecutionResult | null> {
    const entry = this.#history.undo();
    if (!entry) return ok(null);
    const result = this.#replay(entry.inverse, `Undo ${entry.label}`, 'undo');
    if (!result.ok) {
      // Put the cursor back: a failed undo must not silently lose the entry.
      this.#history.redo();
      return result;
    }
    return ok(result.value);
  }

  redo(): Result<ExecutionResult | null> {
    const entry = this.#history.redo();
    if (!entry) return ok(null);
    const result = this.#replay(entry.forward.commands, `Redo ${entry.label}`, 'redo');
    if (!result.ok) {
      this.#history.undo();
      return result;
    }
    return ok(result.value);
  }

  /**
   * Runs commands against a copy of the current state without committing.
   *
   * The AI pipeline uses this to render a "before/after" preview and to run the
   * validator on a change the user has not accepted yet.
   */
  dryRun(
    inputs: readonly CommandInput<unknown>[],
    source: CommandSource = 'ai',
  ): Result<{ document: NexDeckDocument; editor: EditorState; changes: ChangeSet }> {
    const applied = this.#applyAll(inputs, source);
    if (!applied.ok) return applied;
    return ok({
      document: applied.value.document,
      editor: applied.value.editor,
      changes: applied.value.changes,
    });
  }

  #isTransient(type: string): boolean {
    const handler = this.#registry.get(type);
    return handler.ok ? handler.value.transient === true : false;
  }

  #replay(
    inputs: readonly CommandInput<unknown>[],
    label: string,
    reason: 'undo' | 'redo',
  ): Result<ExecutionResult> {
    this.#replaying = reason;
    try {
      return this.transaction(inputs, { source: 'system', label });
    } finally {
      this.#replaying = null;
    }
  }

  #applyAll(
    inputs: readonly CommandInput<unknown>[],
    source: CommandSource,
  ): Result<{
    document: NexDeckDocument;
    editor: EditorState;
    changes: ChangeSet;
    commands: Command[];
    replayable: CommandInput[];
    inverse: CommandInput[];
    mergeKey: string | undefined;
  }> {
    let document = this.#document;
    let editor = this.#editor;
    const recorder = new ChangeRecorder();
    const commands: Command[] = [];
    const replayable: CommandInput[] = [];
    const inverseStack: CommandInput[][] = [];
    let mergeKey: string | undefined;

    for (const input of inputs) {
      const found = this.#registry.get(input.type);
      if (!found.ok) return found;
      const handler = found.value;

      const parsed = handler.schema.safeParse(input.payload);
      if (!parsed.success) {
        return fail(
          'COMMAND_INVALID_PAYLOAD',
          `The payload for "${input.type}" is not valid: ${parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'} ${i.message}`).join('; ')}`,
          { details: { type: input.type, issues: parsed.error.issues } },
        );
      }
      const payload = parsed.data as never;

      const ctx: CommandContext = {
        document,
        editor,
        nodeTypes: this.#nodeTypes,
        source,
        now: this.#now(),
      };

      const applied = handler.apply(ctx, payload);
      if (!applied.ok) return applied;

      const output = applied.value;
      document = output.document;
      if (output.editor) editor = output.editor;
      recorder.merge(output.changes);
      inverseStack.push([...output.inverse]);
      replayable.push(...(output.forward ?? [{ type: handler.type, payload }]));
      if (output.mergeKey !== undefined) mergeKey = output.mergeKey;

      commands.push({
        id: createId(),
        type: handler.type,
        payload,
        timestamp: ctx.now,
        source,
        ...(handler.describe ? { label: handler.describe(payload, ctx) } : {}),
      });
    }

    // Undo runs the inverses back to front: the last change made is the first
    // one undone, which is the only order that restores intermediate state.
    const inverse: CommandInput[] = [];
    for (let i = inverseStack.length - 1; i >= 0; i--) {
      inverse.push(...(inverseStack[i] as CommandInput[]));
    }

    return ok({
      document,
      editor,
      changes: recorder.build(),
      commands,
      replayable,
      inverse,
      mergeKey,
    });
  }

  #emit(changes: ChangeSet, commands: readonly Command[], reason: SessionEvent['reason']): void {
    const event: SessionEvent = {
      document: this.#document,
      editor: this.#editor,
      changes,
      history: this.#history.state,
      commands,
      reason,
    };
    for (const listener of this.#listeners) {
      // One misbehaving subscriber (a plugin panel, say) must not stop the rest
      // of the UI from updating, so failures are reported and contained.
      try {
        listener(event);
      } catch (cause) {
        console.error('[nexdeck] A session listener threw while handling a change.', cause);
      }
    }
  }
}
