import { useCallback, useEffect, useRef, useState } from 'react';
import type { MenuAction } from '../../electron/ipc/contract';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Editor } from '../components/Editor';
import { RecoveryBanner } from '../components/RecoveryBanner';
import { StartScreen } from '../components/StartScreen';
import { Toasts } from '../components/Toasts';
import {
  createProject,
  openProject,
  saveProject,
  saveProjectAs,
  writeSnapshot,
} from './project-actions';
import { useEditorStore } from './store';

/**
 * The application shell.
 *
 * Owns three cross-cutting behaviours that do not belong to any single panel:
 * the menu-action bridge, the autosave timer and the unsaved-changes guard on
 * close. Everything else is delegated to the editor.
 */
export function App(): React.JSX.Element {
  const document = useEditorStore((s) => s.document);
  const handle = useEditorStore((s) => s.handle);
  const history = useEditorStore((s) => s.history);
  const editor = useEditorStore((s) => s.editor);
  const run = useEditorStore((s) => s.run);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);

  const [closePrompt, setClosePrompt] = useState(false);

  /**
   * Menu actions arrive as strings and are translated into commands here.
   *
   * A menu item never edits the document itself; it runs the same command the
   * toolbar button runs, so the two can never behave differently.
   */
  const handleMenuAction = useCallback((action: MenuAction) => {
    const state = useEditorStore.getState();
    const slideId = state.editor.activeSlideId;
    const selection = state.editor.selection;

    switch (action) {
      case 'project.new':
        void createProject('Untitled presentation');
        return;
      case 'project.open':
        void openProject();
        return;
      case 'project.save':
        void saveProject();
        return;
      case 'project.saveAs':
        void saveProjectAs();
        return;
      case 'project.export':
        state.setExportOpen(true);
        return;
      case 'edit.undo':
        state.undo();
        return;
      case 'edit.redo':
        state.redo();
        return;
      case 'edit.delete':
        if (slideId && selection.length > 0) {
          state.run({ type: 'node.delete', payload: { slideId, nodeIds: selection } } as never);
        }
        return;
      case 'edit.duplicate':
        if (slideId && selection.length > 0) {
          state.run({ type: 'node.duplicate', payload: { slideId, nodeIds: selection } } as never);
        }
        return;
      case 'slide.new':
        state.run({ type: 'slide.create', payload: { name: 'Untitled slide' } } as never);
        return;
      case 'view.toggleDevTools':
        // Handled by the main process' own accelerator; nothing to do here.
        return;
    }
  }, []);

  useEffect(() => window.nexDeck.onMenuAction(handleMenuAction), [handleMenuAction]);

  /* ---------------- autosave ---------------- */

  const autosaveRef = useRef<number | null>(null);
  useEffect(() => {
    if (!document || !handle || !document.project.settings.autosave) return;

    const interval = document.project.settings.autosaveIntervalMs;
    autosaveRef.current = window.setInterval(() => {
      const state = useEditorStore.getState();
      if (state.saveState !== 'dirty') return;
      // A snapshot, not a save: autosave must protect work without silently
      // overwriting the file the user last chose to write.
      void writeSnapshot('autosave');
    }, interval);

    return () => {
      if (autosaveRef.current !== null) window.clearInterval(autosaveRef.current);
      autosaveRef.current = null;
    };
  }, [document, handle]);

  /* ---------------- close guard ---------------- */

  useEffect(
    () =>
      window.nexDeck.onWindowCloseRequested(() => {
        const state = useEditorStore.getState();
        if (state.saveState === 'dirty' || state.history.dirty) {
          setClosePrompt(true);
        } else {
          void window.nexDeck.window.confirmClose();
        }
      }),
    [],
  );

  /* ---------------- keyboard ---------------- */

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      // Never steal keys from a field the user is typing into.
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (target?.isContentEditable) return;

      const state = useEditorStore.getState();
      const slideId = state.editor.activeSlideId;
      const selection = state.editor.selection;
      const mod = event.ctrlKey || event.metaKey;

      if (mod && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        redo();
        return;
      }
      if (mod && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void saveProject();
        return;
      }
      if (mod && event.key.toLowerCase() === 'd' && slideId && selection.length > 0) {
        event.preventDefault();
        run({ type: 'node.duplicate', payload: { slideId, nodeIds: selection } } as never);
        return;
      }
      if (mod && event.key.toLowerCase() === 'g' && slideId && selection.length > 1) {
        event.preventDefault();
        run({ type: 'group.create', payload: { slideId, nodeIds: selection } } as never);
        return;
      }
      if (
        mod &&
        event.shiftKey &&
        event.key.toLowerCase() === 'g' &&
        slideId &&
        selection.length > 0
      ) {
        event.preventDefault();
        run({ type: 'group.ungroup', payload: { slideId, groupIds: selection } } as never);
        return;
      }
      if (mod && event.key.toLowerCase() === 'a' && slideId) {
        event.preventDefault();
        const slide = state.document?.slides[slideId];
        const root = slide?.nodes[slide.rootId];
        if (root) {
          run({ type: 'selection.set', payload: { slideId, nodeIds: root.childIds } } as never);
        }
        return;
      }
      if (
        (event.key === 'Delete' || event.key === 'Backspace') &&
        slideId &&
        selection.length > 0
      ) {
        event.preventDefault();
        run({ type: 'node.delete', payload: { slideId, nodeIds: selection } } as never);
        return;
      }
      if (event.key === 'Escape') {
        run({ type: 'selection.clear', payload: {} } as never, { silent: true });
        return;
      }

      // Arrow keys nudge; shift makes it a coarse step. Each burst is one undo
      // entry thanks to command merging, and keyup ends the gesture.
      const nudge: Record<string, [number, number]> = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      };
      const delta = nudge[event.key];
      if (delta && slideId && selection.length > 0) {
        event.preventDefault();
        const step = event.shiftKey ? 10 : 1;
        run(
          {
            type: 'node.move',
            payload: { slideId, nodeIds: selection, dx: delta[0] * step, dy: delta[1] * step },
          } as never,
          { silent: true },
        );
      }
    };

    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.key.startsWith('Arrow')) useEditorStore.getState().endGesture();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [run, undo, redo, editor.activeSlideId, history.canUndo]);

  return (
    <>
      {document && handle ? <Editor /> : <StartScreen />}
      <RecoveryBanner />
      <Toasts />
      {closePrompt && (
        <ConfirmDialog
          title="Save before closing?"
          text="This presentation has changes that are not written to disk yet."
          confirmLabel="Save and close"
          neutralLabel="Close without saving"
          cancelLabel="Keep editing"
          onConfirm={async () => {
            const saved = await saveProject();
            if (saved) void window.nexDeck.window.confirmClose();
            else setClosePrompt(false);
          }}
          onNeutral={() => void window.nexDeck.window.confirmClose()}
          onCancel={() => setClosePrompt(false)}
        />
      )}
    </>
  );
}
