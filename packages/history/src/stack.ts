import { createId } from '@nexdeck/shared';

/**
 * A generic, bounded undo stack.
 *
 * The stack knows nothing about documents or commands — it stores opaque
 * entries and tracks the cursor. Keeping it generic means the same structure
 * covers the editor, and later the timeline's own local history, without either
 * depending on the other.
 */
export interface HistoryEntry<TForward, TInverse> {
  readonly id: string;
  readonly label: string;
  readonly timestamp: number;
  /** Re-applied on redo. */
  readonly forward: TForward;
  /** Applied on undo. */
  readonly inverse: TInverse;
  /**
   * Consecutive entries with the same non-empty merge key collapse into one, so
   * a drag gesture is one undo step rather than one per pointer event.
   */
  readonly mergeKey?: string;
}

export interface HistoryState {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly undoLabel: string | null;
  readonly redoLabel: string | null;
  readonly depth: number;
  /** True when the current position differs from the last saved position. */
  readonly dirty: boolean;
}

export interface HistoryOptions {
  /** Maximum entries retained. Oldest are dropped, never merged. */
  readonly limit?: number;
  /** Entries closer together than this (ms) may merge if their keys match. */
  readonly mergeWindowMs?: number;
}

export class HistoryStack<TForward, TInverse> {
  #entries: HistoryEntry<TForward, TInverse>[] = [];
  /** Index of the entry that would be undone next; -1 means "nothing to undo". */
  #cursor = -1;
  /** Cursor position at the last save. -1 is "saved when empty". */
  #savedCursor = -1;
  readonly #limit: number;
  readonly #mergeWindowMs: number;

  constructor(options: HistoryOptions = {}) {
    this.#limit = options.limit ?? 500;
    this.#mergeWindowMs = options.mergeWindowMs ?? 600;
  }

  get state(): HistoryState {
    const undoEntry = this.#cursor >= 0 ? this.#entries[this.#cursor] : undefined;
    const redoEntry = this.#entries[this.#cursor + 1];
    return {
      canUndo: this.#cursor >= 0,
      canRedo: this.#cursor + 1 < this.#entries.length,
      undoLabel: undoEntry?.label ?? null,
      redoLabel: redoEntry?.label ?? null,
      depth: this.#entries.length,
      dirty: this.#cursor !== this.#savedCursor,
    };
  }

  get entries(): readonly HistoryEntry<TForward, TInverse>[] {
    return this.#entries;
  }

  /**
   * Adds an entry, discarding any redo branch.
   *
   * When the new entry merges into the previous one, both payloads have to be
   * combined by the caller — neither "keep the older" nor "keep the newer" is
   * correct. A run of ten +5px moves must undo by 50px and redo by 50px, so the
   * merged entry has to carry the whole run, not just one end of it.
   */
  push(
    entry: Omit<HistoryEntry<TForward, TInverse>, 'id'> & { id?: string },
    merge?: (
      older: { forward: TForward; inverse: TInverse },
      newer: { forward: TForward; inverse: TInverse },
    ) => { forward: TForward; inverse: TInverse },
  ): HistoryEntry<TForward, TInverse> {
    const full: HistoryEntry<TForward, TInverse> = {
      ...entry,
      id: entry.id ?? createId(),
    };

    // Drop the redo branch: history is linear, and keeping an unreachable
    // branch around only makes the UI lie about what redo will do.
    if (this.#cursor + 1 < this.#entries.length) {
      this.#entries.length = this.#cursor + 1;
      if (this.#savedCursor > this.#cursor) this.#savedCursor = -2; // saved state is now unreachable
    }

    const previous = this.#cursor >= 0 ? this.#entries[this.#cursor] : undefined;
    const canMerge =
      previous !== undefined &&
      full.mergeKey !== undefined &&
      previous.mergeKey === full.mergeKey &&
      full.timestamp - previous.timestamp <= this.#mergeWindowMs &&
      this.#cursor !== this.#savedCursor;

    if (canMerge && previous && merge) {
      const combined = merge(
        { forward: previous.forward, inverse: previous.inverse },
        { forward: full.forward, inverse: full.inverse },
      );
      const merged: HistoryEntry<TForward, TInverse> = {
        ...previous,
        label: full.label,
        timestamp: full.timestamp,
        forward: combined.forward,
        inverse: combined.inverse,
      };
      this.#entries[this.#cursor] = merged;
      return merged;
    }

    this.#entries.push(full);
    this.#cursor = this.#entries.length - 1;
    this.#trim();
    return full;
  }

  /** Returns the entry to undo and moves the cursor back. */
  undo(): HistoryEntry<TForward, TInverse> | undefined {
    if (this.#cursor < 0) return undefined;
    const entry = this.#entries[this.#cursor];
    this.#cursor -= 1;
    return entry;
  }

  /** Returns the entry to redo and moves the cursor forward. */
  redo(): HistoryEntry<TForward, TInverse> | undefined {
    const next = this.#entries[this.#cursor + 1];
    if (!next) return undefined;
    this.#cursor += 1;
    return next;
  }

  /** Marks the current position as saved, which is what drives the dirty flag. */
  markSaved(): void {
    this.#savedCursor = this.#cursor;
  }

  clear(): void {
    this.#entries = [];
    this.#cursor = -1;
    this.#savedCursor = -1;
  }

  /** Prevents the next push from merging into the previous entry. */
  breakMerge(): void {
    const current = this.#cursor >= 0 ? this.#entries[this.#cursor] : undefined;
    if (current && current.mergeKey !== undefined) {
      const { mergeKey: _dropped, ...rest } = current;
      this.#entries[this.#cursor] = rest as HistoryEntry<TForward, TInverse>;
    }
  }

  #trim(): void {
    const excess = this.#entries.length - this.#limit;
    if (excess <= 0) return;
    this.#entries.splice(0, excess);
    this.#cursor -= excess;
    this.#savedCursor -= excess;
  }
}
