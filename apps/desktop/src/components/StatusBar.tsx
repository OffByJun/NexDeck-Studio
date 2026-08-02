import { useActiveSlide, useEditorStore } from '../app/store';

/**
 * The status bar.
 *
 * Its job is to answer, at a glance, the two questions that matter while
 * editing: "is my work safe on disk" and "what will undo do". Both are read
 * from the session rather than tracked separately, so they cannot go stale.
 */
export function StatusBar(): React.JSX.Element {
  const slide = useActiveSlide();
  const handle = useEditorStore((s) => s.handle);
  const history = useEditorStore((s) => s.history);
  const saveState = useEditorStore((s) => s.saveState);
  const lastSavedAt = useEditorStore((s) => s.lastSavedAt);
  const selection = useEditorStore((s) => s.editor.selection);
  const document = useEditorStore((s) => s.document);

  const saveLabel =
    saveState === 'saving'
      ? 'Saving…'
      : saveState === 'error'
        ? 'Save failed'
        : saveState === 'dirty'
          ? 'Unsaved changes'
          : lastSavedAt
            ? `Saved ${new Date(lastSavedAt).toLocaleTimeString()}`
            : 'Saved';

  const dotClass =
    saveState === 'error'
      ? 'nd-statusbar__dot--error'
      : saveState === 'dirty'
        ? 'nd-statusbar__dot--dirty'
        : 'nd-statusbar__dot--clean';

  return (
    <div className="nd-statusbar">
      <span>
        <span className={`nd-statusbar__dot ${dotClass}`} />
        {saveLabel}
      </span>

      {document && (
        <span>
          {document.project.defaultViewport.width}×{document.project.defaultViewport.height}
        </span>
      )}

      {slide && <span>{Object.keys(slide.nodes).length - 1} layers</span>}
      <span>{selection.length} selected</span>

      <span className="nd-statusbar__spacer" />

      <span title={history.undoLabel ?? ''}>
        {history.canUndo ? `Undo: ${history.undoLabel}` : 'Nothing to undo'}
      </span>
      <span>{history.depth} history entries</span>
      {handle && <span title={handle.path}>{handle.path}</span>}
    </div>
  );
}
