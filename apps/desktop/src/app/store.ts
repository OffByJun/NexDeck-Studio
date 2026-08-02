import {
  createDefaultCommandRegistry,
  DocumentSession,
  mergeChangeSets,
  type ChangeSet,
  type CommandInput,
  type CommandSource,
  type EditorState,
} from '@nexdeck/command-system';
import type { NexDeckDocument } from '@nexdeck/document-schema';
import type { HistoryState } from '@nexdeck/history';
import { NexDeckError, type NexDeckErrorJson } from '@nexdeck/shared';
import { create } from 'zustand';

/**
 * The editor store.
 *
 * Zustand holds a *mirror* of the session, not the truth. The `DocumentSession`
 * outside the store owns the document and the undo stack; the store exists so
 * React can subscribe to it. UI never writes to the store directly — it calls
 * `run()`, which goes through the command system, and the store updates when
 * the session emits. That is what makes "nothing edits the document except
 * through a command" hold in the UI layer too.
 */

export interface ProjectHandleState {
  readonly path: string;
  readonly name: string;
  readonly savedAt: number;
  /** Token for building `nexdeck-asset://` URLs; issued by the main process. */
  readonly assetToken: string;
}

export type SaveState = 'clean' | 'dirty' | 'saving' | 'error';

export interface Toast {
  readonly id: string;
  readonly kind: 'info' | 'warning' | 'error' | 'success';
  readonly message: string;
  readonly detail?: string;
}

export interface RecoveryOffer {
  readonly fileName: string;
  readonly createdAt: number;
  readonly reason: string;
}

interface EditorStore {
  session: DocumentSession | null;
  document: NexDeckDocument | null;
  editor: EditorState;
  history: HistoryState;
  handle: ProjectHandleState | null;
  saveState: SaveState;
  lastSavedAt: number | null;
  /** Changes accumulated since the last save, so saving stays incremental. */
  pendingChanges: ChangeSet | null;
  toasts: readonly Toast[];
  recoveryOffer: RecoveryOffer | null;
  busy: boolean;
  /** Opened from both the toolbar and the File menu, so it lives here. */
  exportOpen: boolean;

  /**
   * Playhead position in milliseconds.
   *
   * Editor state, not document state: scrubbing must not dirty the project or
   * consume an undo step, and reopening a deck should start at zero rather than
   * wherever the author left the playhead.
   */
  playhead: number;
  playing: boolean;
  /** Which presentation step the canvas is previewing. */
  stepIndex: number;

  /**
   * Interaction preview.
   *
   * Separate from the document: a preview click that sets a variable or hides
   * a layer must not dirty the project, for the same reason scrubbing does not.
   */
  previewing: boolean;
  previewVars: Record<string, unknown>;
  previewHidden: readonly string[];

  /** Runs commands through the session. The single write path for the UI. */
  run: (
    commands: CommandInput<never>[] | CommandInput<never>,
    options?: { label?: string; source?: CommandSource; silent?: boolean },
  ) => boolean;
  endGesture: () => void;
  undo: () => void;
  redo: () => void;

  adoptDocument: (
    document: NexDeckDocument,
    handle: ProjectHandleState,
    options?: { dirty?: boolean },
  ) => void;
  closeProject: () => void;

  setSaveState: (state: SaveState) => void;
  markSaved: (savedAt: number) => void;
  setRecoveryOffer: (offer: RecoveryOffer | null) => void;
  setBusy: (busy: boolean) => void;
  setExportOpen: (open: boolean) => void;
  setPlayhead: (timeMs: number) => void;
  setPlaying: (playing: boolean) => void;
  setStepIndex: (index: number) => void;
  setPreviewing: (previewing: boolean) => void;
  setPreviewState: (vars: Record<string, unknown>, hidden: readonly string[]) => void;

  pushToast: (toast: Omit<Toast, 'id'>) => void;
  dismissToast: (id: string) => void;
  reportError: (error: NexDeckError | NexDeckErrorJson | unknown, context?: string) => void;
}

const EMPTY_EDITOR: EditorState = { activeSlideId: null, selection: [], editingNodeId: null };
const EMPTY_HISTORY: HistoryState = {
  canUndo: false,
  canRedo: false,
  undoLabel: null,
  redoLabel: null,
  depth: 0,
  dirty: false,
};

let toastCounter = 0;

export const useEditorStore = create<EditorStore>((set, get) => ({
  session: null,
  document: null,
  editor: EMPTY_EDITOR,
  history: EMPTY_HISTORY,
  handle: null,
  saveState: 'clean',
  lastSavedAt: null,
  pendingChanges: null,
  toasts: [],
  recoveryOffer: null,
  busy: false,
  exportOpen: false,
  playhead: 0,
  playing: false,
  stepIndex: 0,
  previewing: false,
  previewVars: {},
  previewHidden: [],

  run: (commands, options) => {
    const session = get().session;
    if (!session) return false;

    const inputs = Array.isArray(commands) ? commands : [commands];
    if (inputs.length === 0) return true;

    const result = session.transaction(inputs, {
      source: options?.source ?? 'user',
      ...(options?.label !== undefined ? { label: options.label } : {}),
    });

    if (!result.ok) {
      if (!options?.silent) get().reportError(result.error);
      return false;
    }
    return true;
  },

  endGesture: () => get().session?.endGesture(),

  undo: () => {
    const session = get().session;
    if (!session) return;
    const result = session.undo();
    if (!result.ok) get().reportError(result.error, 'Undo failed');
  },

  redo: () => {
    const session = get().session;
    if (!session) return;
    const result = session.redo();
    if (!result.ok) get().reportError(result.error, 'Redo failed');
  },

  adoptDocument: (document, handle, options) => {
    // Each opened project gets a fresh session: keeping the previous undo stack
    // would let the user "undo" into a document that is no longer loaded.
    const session = new DocumentSession(document, {
      registry: createDefaultCommandRegistry(),
      historyLimit: document.project.settings.historyLimit,
      // Validating after every command is affordable at this scale and catches
      // a broken tree before it can be autosaved over a good file.
      validateAfterEachCommand: true,
    });

    session.subscribe((event) => {
      set((state) => ({
        document: event.document,
        editor: event.editor,
        history: event.history,
        ...(event.editor.activeSlideId !== state.editor.activeSlideId
          ? { playhead: 0, playing: false, stepIndex: 0 }
          : {}),
        pendingChanges:
          event.reason === 'replace'
            ? null
            : mergeChangeSets(
                state.pendingChanges ? [state.pendingChanges, event.changes] : [event.changes],
              ),
        saveState: event.history.dirty
          ? 'dirty'
          : state.saveState === 'saving'
            ? 'saving'
            : 'clean',
      }));
    });

    if (!options?.dirty) session.markSaved();

    set({
      session,
      document,
      editor: session.editor,
      history: session.history,
      handle,
      saveState: options?.dirty ? 'dirty' : 'clean',
      lastSavedAt: handle.savedAt || null,
      pendingChanges: null,
      recoveryOffer: null,
    });
  },

  closeProject: () =>
    set({
      session: null,
      document: null,
      editor: EMPTY_EDITOR,
      history: EMPTY_HISTORY,
      handle: null,
      saveState: 'clean',
      pendingChanges: null,
      recoveryOffer: null,
    }),

  setSaveState: (saveState) => set({ saveState }),

  markSaved: (savedAt) => {
    get().session?.markSaved();
    set((state) => ({
      saveState: 'clean',
      lastSavedAt: savedAt,
      pendingChanges: null,
      history: state.session?.history ?? state.history,
      handle: state.handle ? { ...state.handle, savedAt } : null,
    }));
  },

  setRecoveryOffer: (recoveryOffer) => set({ recoveryOffer }),
  setBusy: (busy) => set({ busy }),
  setExportOpen: (exportOpen) => set({ exportOpen }),
  setPlayhead: (playhead) => set({ playhead: Math.max(0, playhead) }),
  setPlaying: (playing) => set({ playing }),
  setStepIndex: (stepIndex) => set({ stepIndex: Math.max(0, stepIndex) }),

  setPreviewing: (previewing) => {
    // Leaving preview restores the authored state rather than keeping
    // whatever the last click left behind.
    const variables = get().document?.project.variables ?? [];
    const vars: Record<string, unknown> = {};
    for (const variable of variables) vars[variable.name] = variable.initialValue;
    set({ previewing, previewVars: vars, previewHidden: [] });
  },

  setPreviewState: (previewVars, previewHidden) => set({ previewVars, previewHidden }),

  pushToast: (toast) => {
    const id = `toast-${++toastCounter}`;
    set((state) => ({ toasts: [...state.toasts, { ...toast, id }] }));
    if (toast.kind !== 'error') {
      setTimeout(() => get().dismissToast(id), 4000);
    }
  },

  dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),

  reportError: (error, context) => {
    const normalized = NexDeckError.from(error);
    // The user gets the sentence; the stack goes to the console for the
    // developer panel to pick up later.
    console.error(`[nexdeck] ${context ?? 'Operation failed'}:`, error);
    get().pushToast({
      kind: 'error',
      message: context ? `${context}: ${normalized.message}` : normalized.message,
      ...(normalized.code !== 'INTERNAL' ? { detail: normalized.code } : {}),
    });
  },
}));

/** Convenience selector: the slide currently open on the canvas. */
export function useActiveSlide() {
  return useEditorStore((state) => {
    const id = state.editor.activeSlideId;
    return id ? (state.document?.slides[id] ?? null) : null;
  });
}
