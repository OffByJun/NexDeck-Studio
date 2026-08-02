import type { SceneNode } from '@nexdeck/document-schema';
import { useActiveSlide, useEditorStore } from '../app/store';

/**
 * The layer tree.
 *
 * Listed back-to-front reversed, so the topmost layer on the canvas is the
 * topmost row — the document stores children in paint order (last on top), and
 * showing that order raw would put the visually-highest layer at the bottom of
 * the list, which no one expects.
 */
export function LayersPanel(): React.JSX.Element {
  const slide = useActiveSlide();
  const selection = useEditorStore((s) => s.editor.selection);
  const run = useEditorStore((s) => s.run);

  const rows: { node: SceneNode; depth: number }[] = [];
  if (slide) {
    const walk = (nodeId: string, depth: number): void => {
      const node = slide.nodes[nodeId];
      if (!node) return;
      // Reversed: topmost paint order first.
      for (const childId of [...node.childIds].reverse()) {
        const child = slide.nodes[childId];
        if (!child) continue;
        rows.push({ node: child, depth });
        walk(childId, depth + 1);
      }
    };
    walk(slide.rootId, 0);
  }

  const toggle = (node: SceneNode, key: 'visible' | 'locked'): void => {
    if (!slide) return;
    run({
      type: 'node.update',
      payload: { slideId: slide.id, nodeIds: [node.id], changes: { [key]: !node[key] } },
    } as never);
  };

  return (
    <div className="nd-panel">
      <div className="nd-panel__header">
        <span>Layers ({rows.length})</span>
      </div>
      <div className="nd-panel__body">
        {rows.length === 0 ? (
          <div className="nd-empty">
            This slide is empty. Add a text box or a shape from the toolbar.
          </div>
        ) : (
          rows.map(({ node, depth }) => {
            const selected = selection.includes(node.id);
            return (
              <div
                key={node.id}
                className={`nd-layers__row${selected ? ' nd-layers__row--selected' : ''}`}
                style={{ paddingLeft: 8 + depth * 14 }}
                role="button"
                tabIndex={0}
                onClick={(e) =>
                  slide &&
                  run(
                    {
                      type: 'selection.set',
                      payload: {
                        slideId: slide.id,
                        nodeIds: e.shiftKey
                          ? selected
                            ? selection.filter((id) => id !== node.id)
                            : [...selection, node.id]
                          : [node.id],
                      },
                    } as never,
                    { silent: true },
                  )
                }
                onKeyDown={(e) => {
                  if ((e.key === 'Enter' || e.key === ' ') && slide) {
                    e.preventDefault();
                    run(
                      {
                        type: 'selection.set',
                        payload: { slideId: slide.id, nodeIds: [node.id] },
                      } as never,
                      { silent: true },
                    );
                  }
                }}
              >
                <button
                  className="nd-layers__toggle"
                  title={node.visible ? 'Hide' : 'Show'}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggle(node, 'visible');
                  }}
                >
                  {node.visible ? '◉' : '○'}
                </button>
                <button
                  className="nd-layers__toggle"
                  title={node.locked ? 'Unlock' : 'Lock'}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggle(node, 'locked');
                  }}
                >
                  {node.locked ? '🔒' : '·'}
                </button>
                <span
                  className={`nd-layers__name${node.visible ? '' : ' nd-layers__name--hidden'}`}
                  title={node.name || node.type}
                >
                  {node.name || `(${node.type})`}
                </span>
                <span
                  className="nd-layers__type"
                  title={
                    node.component
                      ? 'A component instance. Its contents come from the component, so they are not listed individually here.'
                      : node.type
                  }
                >
                  {node.component ? '◇ instance' : node.type}
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
