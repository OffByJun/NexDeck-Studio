import { useEditorStore } from '../app/store';

/**
 * The slide list.
 *
 * Order comes from `project.slideOrder`, never from object key order — slide
 * records are stored in a map precisely so that reordering is one array edit
 * rather than a rewrite of every slide.
 */
export function SlidePanel(): React.JSX.Element {
  const document = useEditorStore((s) => s.document);
  const activeSlideId = useEditorStore((s) => s.editor.activeSlideId);
  const run = useEditorStore((s) => s.run);

  const order = document?.project.slideOrder ?? [];

  return (
    <div className="nd-panel">
      <div className="nd-panel__header">
        <span>Slides ({order.length})</span>
        <button
          className="nd-button"
          onClick={() =>
            run({ type: 'slide.create', payload: { name: 'Untitled slide' } } as never)
          }
          title="New slide (Ctrl+Enter)"
        >
          +
        </button>
      </div>
      <div className="nd-panel__body">
        {order.map((slideId, index) => {
          const slide = document?.slides[slideId];
          if (!slide) return null;
          const isActive = slideId === activeSlideId;
          const nodeCount = Object.keys(slide.nodes).length - 1;

          return (
            <div
              key={slideId}
              className={`nd-slides__item${isActive ? ' nd-slides__item--active' : ''}`}
              onClick={() =>
                run({ type: 'editor.setActiveSlide', payload: { slideId } } as never, {
                  silent: true,
                })
              }
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  run({ type: 'editor.setActiveSlide', payload: { slideId } } as never, {
                    silent: true,
                  });
                }
              }}
            >
              <span className="nd-slides__index">{index + 1}</span>
              <div className="nd-slides__thumb" aria-hidden="true" />
              <span className="nd-slides__name" title={`${slide.name} — ${nodeCount} layer(s)`}>
                {slide.name}
              </span>
              <button
                className="nd-button"
                title="Move up"
                disabled={index === 0}
                onClick={(e) => {
                  e.stopPropagation();
                  run({ type: 'slide.reorder', payload: { slideId, toIndex: index - 1 } } as never);
                }}
              >
                ↑
              </button>
              <button
                className="nd-button"
                title="Move down"
                disabled={index === order.length - 1}
                onClick={(e) => {
                  e.stopPropagation();
                  run({ type: 'slide.reorder', payload: { slideId, toIndex: index + 1 } } as never);
                }}
              >
                ↓
              </button>
              <button
                className="nd-button"
                title="Duplicate slide"
                onClick={(e) => {
                  e.stopPropagation();
                  run({ type: 'slide.duplicate', payload: { slideId } } as never);
                }}
              >
                ⧉
              </button>
              <button
                className="nd-button nd-button--danger"
                title={
                  order.length === 1
                    ? 'A presentation must keep at least one slide'
                    : 'Delete slide'
                }
                disabled={order.length === 1}
                onClick={(e) => {
                  e.stopPropagation();
                  run({ type: 'slide.delete', payload: { slideIds: [slideId] } } as never);
                }}
              >
                ✕
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
