import { saveProject } from '../app/project-actions';
import { useEditorStore } from '../app/store';
import { ExportDialog } from './ExportDialog';

/**
 * The primary toolbar.
 *
 * Buttons here are thin: each one issues the same command the menu item and the
 * keyboard shortcut issue. Insertion places a node at a sensible spot in the
 * middle of the slide rather than at the origin, so a newly inserted layer is
 * always visible without hunting for it.
 */
export function Toolbar(): React.JSX.Element {
  const document = useEditorStore((s) => s.document);
  const handle = useEditorStore((s) => s.handle);
  const editor = useEditorStore((s) => s.editor);
  const history = useEditorStore((s) => s.history);
  const saveState = useEditorStore((s) => s.saveState);
  const run = useEditorStore((s) => s.run);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);

  const exporting = useEditorStore((s) => s.exportOpen);
  const previewing = useEditorStore((s) => s.previewing);
  const setPreviewing = useEditorStore((s) => s.setPreviewing);
  const previewVars = useEditorStore((s) => s.previewVars);
  const setExporting = useEditorStore((s) => s.setExportOpen);

  const slideId = editor.activeSlideId;
  const slide = slideId ? document?.slides[slideId] : undefined;
  const selection = editor.selection;
  const viewport = document?.project.defaultViewport ?? { width: 1920, height: 1080 };

  const insert = (type: 'text' | 'shape' | 'line', props: Record<string, unknown> = {}): void => {
    if (!slide) return;
    const size =
      type === 'text'
        ? { width: 800, height: 120 }
        : type === 'line'
          ? { width: 400, height: 2 }
          : { width: 320, height: 200 };

    run({
      type: 'node.create',
      payload: {
        slideId: slide.id,
        parentId: slide.rootId,
        type,
        name: type === 'text' ? 'Text' : type === 'line' ? 'Line' : 'Shape',
        props,
        transform: {
          x: Math.round((viewport.width - size.width) / 2),
          y: Math.round((viewport.height - size.height) / 2),
          ...size,
        },
        style:
          type === 'text'
            ? { text: { fontSize: 48, lineHeight: 1.3, fontWeight: 600 } }
            : type === 'line'
              ? { strokes: [{ paint: { kind: 'solid', color: '#4f8cff' }, width: 2 }] }
              : {
                  fills: [{ kind: 'solid', color: '#4f8cff' }],
                  radius: { topLeft: 12, topRight: 12, bottomRight: 12, bottomLeft: 12 },
                },
      },
    } as never);
  };

  const align = (alignment: string): void => {
    if (!slide || selection.length === 0) return;
    run({
      type: 'layout.align',
      payload: {
        slideId: slide.id,
        nodeIds: selection,
        alignment,
        relativeTo: selection.length === 1 ? 'parent' : 'selection',
      },
    } as never);
  };

  const distribute = (axis: 'x' | 'y'): void => {
    if (!slide || selection.length < 3) return;
    run({
      type: 'layout.distribute',
      payload: { slideId: slide.id, nodeIds: selection, axis },
    } as never);
  };

  return (
    <div className="nd-toolbar">
      <span className="nd-toolbar__title">
        {handle?.name ?? 'NexDeck'}
        {saveState === 'dirty' && <span className="nd-toolbar__dirty">•</span>}
      </span>

      <div className="nd-toolbar__divider" />

      <button
        className="nd-button"
        onClick={() => void saveProject()}
        disabled={saveState === 'saving'}
        title="Save (Ctrl+S)"
      >
        Save
      </button>
      <button
        className="nd-button"
        onClick={undo}
        disabled={!history.canUndo}
        title={history.undoLabel ?? 'Undo'}
      >
        Undo
      </button>
      <button
        className="nd-button"
        onClick={redo}
        disabled={!history.canRedo}
        title={history.redoLabel ?? 'Redo'}
      >
        Redo
      </button>

      <div className="nd-toolbar__divider" />

      <button
        className="nd-button"
        onClick={() => insert('text', { text: 'New text' })}
        disabled={!slide}
      >
        Text
      </button>
      <button
        className="nd-button"
        onClick={() => insert('shape', { shape: 'rectangle' })}
        disabled={!slide}
      >
        Rectangle
      </button>
      <button
        className="nd-button"
        onClick={() => insert('shape', { shape: 'ellipse' })}
        disabled={!slide}
      >
        Ellipse
      </button>
      <button className="nd-button" onClick={() => insert('line')} disabled={!slide}>
        Line
      </button>

      <div className="nd-toolbar__divider" />

      <button
        className="nd-button"
        onClick={() => align('left')}
        disabled={selection.length === 0}
        title="Align left"
      >
        ⇤
      </button>
      <button
        className="nd-button"
        onClick={() => align('center-x')}
        disabled={selection.length === 0}
        title="Align centres horizontally"
      >
        ⇔
      </button>
      <button
        className="nd-button"
        onClick={() => align('right')}
        disabled={selection.length === 0}
        title="Align right"
      >
        ⇥
      </button>
      <button
        className="nd-button"
        onClick={() => align('top')}
        disabled={selection.length === 0}
        title="Align top"
      >
        ⤒
      </button>
      <button
        className="nd-button"
        onClick={() => align('center-y')}
        disabled={selection.length === 0}
        title="Align centres vertically"
      >
        ⇕
      </button>
      <button
        className="nd-button"
        onClick={() => align('bottom')}
        disabled={selection.length === 0}
        title="Align bottom"
      >
        ⤓
      </button>
      <button
        className="nd-button"
        onClick={() => distribute('x')}
        disabled={selection.length < 3}
        title={
          selection.length < 3
            ? 'Select three or more layers to distribute'
            : 'Distribute horizontally'
        }
      >
        ⇹
      </button>
      <button
        className="nd-button"
        onClick={() => distribute('y')}
        disabled={selection.length < 3}
        title={
          selection.length < 3
            ? 'Select three or more layers to distribute'
            : 'Distribute vertically'
        }
      >
        ⇳
      </button>

      <div className="nd-toolbar__divider" />

      <button
        className="nd-button"
        disabled={!slide || selection.length < 2}
        onClick={() =>
          slide &&
          run({ type: 'group.create', payload: { slideId: slide.id, nodeIds: selection } } as never)
        }
        title="Group (Ctrl+G)"
      >
        Group
      </button>
      <button
        className="nd-button"
        disabled={!slide || selection.length === 0}
        onClick={() =>
          slide &&
          run({
            type: 'group.ungroup',
            payload: { slideId: slide.id, groupIds: selection },
          } as never)
        }
        title="Ungroup (Ctrl+Shift+G)"
      >
        Ungroup
      </button>

      <div className="nd-toolbar__divider" />

      <button
        className={`nd-button${previewing ? ' nd-button--active' : ''}`}
        onClick={() => setPreviewing(!previewing)}
        disabled={!slide}
        title={
          previewing
            ? 'Stop previewing — clicks select layers again'
            : 'Preview interactions: clicks run them instead of selecting'
        }
      >
        {previewing ? 'Stop preview' : 'Preview'}
      </button>

      {previewing && Object.keys(previewVars).length > 0 && (
        <span className="nd-toolbar__vars" title="Live variable values in this preview">
          {Object.entries(previewVars)
            .map(([name, value]) => `${name}=${String(value)}`)
            .join('  ')}
        </span>
      )}

      <div className="nd-toolbar__spacer" />

      <button
        className="nd-button"
        disabled
        title="Presentation mode is not implemented yet — it arrives with the animation runtime."
      >
        Present
      </button>
      <button
        className="nd-button"
        onClick={() => setExporting(true)}
        disabled={!document}
        title="Export a standalone HTML presentation"
      >
        Export…
      </button>

      {exporting && <ExportDialog onClose={() => setExporting(false)} />}
    </div>
  );
}
