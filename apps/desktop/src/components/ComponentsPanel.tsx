import { useActiveSlide, useEditorStore } from '../app/store';

/**
 * The component library.
 *
 * Creating a component from the selection replaces that layer with an instance,
 * so the slide looks identical afterwards — the user has not lost anything by
 * promoting it. Placing one drops an instance in the middle of the slide.
 */
export function ComponentsPanel(): React.JSX.Element {
  const slide = useActiveSlide();
  const components = useEditorStore((s) => s.document?.components) ?? {};
  const viewport = useEditorStore((s) => s.document?.project.defaultViewport);
  const selection = useEditorStore((s) => s.editor.selection);
  const run = useEditorStore((s) => s.run);

  const list = Object.values(components).sort((a, b) => a.name.localeCompare(b.name));
  const canPromote = slide !== null && selection.length === 1;

  const promote = (): void => {
    if (!slide || selection.length !== 1) return;
    const node = slide.nodes[selection[0] as string];
    run({
      type: 'component.create',
      payload: { slideId: slide.id, nodeId: selection[0], name: node?.name || 'Component' },
    } as never);
  };

  const place = (componentId: string): void => {
    if (!slide) return;
    const size = viewport ?? { width: 1920, height: 1080 };
    run({
      type: 'component.instantiate',
      payload: {
        slideId: slide.id,
        componentId,
        parentId: slide.rootId,
        x: Math.round(size.width / 2 - 200),
        y: Math.round(size.height / 2 - 100),
      },
    } as never);
  };

  return (
    <div className="nd-panel">
      <div className="nd-panel__header">
        <span>Components ({list.length})</span>
        <button
          className="nd-button"
          onClick={promote}
          disabled={!canPromote}
          title={
            canPromote
              ? 'Turn the selected layer into a reusable component'
              : 'Select exactly one layer to turn it into a component'
          }
        >
          + From selection
        </button>
      </div>
      <div className="nd-panel__body">
        {list.length === 0 ? (
          <div className="nd-empty">
            No components yet. Select a layer — a card, a button — and promote it here. Every place
            you use it stays linked to the original.
          </div>
        ) : (
          list.map((component) => (
            <div key={component.id} className="nd-layers__row">
              <span className="nd-layers__name" title={component.description || component.name}>
                {component.name}
              </span>
              <span className="nd-layers__type">
                {component.variantAxes.length > 0 ? `${component.variantAxes.length} axes` : ''}
              </span>
              <button
                className="nd-button"
                onClick={() => place(component.id)}
                disabled={!slide}
                title="Place an instance on this slide"
              >
                Place
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
