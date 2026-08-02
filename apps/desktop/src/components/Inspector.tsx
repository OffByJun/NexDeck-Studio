import type { SceneNode } from '@nexdeck/document-schema';
import { useActiveSlide, useEditorStore } from '../app/store';
import { NumberField } from './fields/NumberField';
import { DataSection } from './inspector/DataSection';
import { InstanceSection } from './inspector/InstanceSection';
import { InteractionSection } from './inspector/InteractionSection';
import { LayoutSection } from './inspector/LayoutSection';
import { ThemeSection } from './inspector/ThemeSection';
import { TransitionSection } from './inspector/TransitionSection';
import { VariablesSection } from './inspector/VariablesSection';

/**
 * The property inspector.
 *
 * Every field writes through `node.update` with a dotted property path, so an
 * inspector field is the same operation an AI agent or the CLI would perform.
 * There is no inspector-specific mutation path, which is why every edit made
 * here is undoable without any extra work.
 *
 * Fields carry a `mergeKey` so that dragging a number scrubber produces one
 * undo entry rather than one per pixel.
 */
export function Inspector(): React.JSX.Element {
  const slide = useActiveSlide();
  const selection = useEditorStore((s) => s.editor.selection);
  const run = useEditorStore((s) => s.run);
  const endGesture = useEditorStore((s) => s.endGesture);

  const components = useEditorStore((s) => s.document?.components) ?? {};

  const nodes = slide
    ? selection.map((id) => slide.nodes[id]).filter((n): n is SceneNode => Boolean(n))
    : [];
  const node = nodes[0];

  const update = (changes: Record<string, unknown>, mergeKey?: string): void => {
    if (!slide || nodes.length === 0) return;
    run(
      {
        type: 'node.update',
        payload: {
          slideId: slide.id,
          nodeIds: nodes.map((n) => n.id),
          changes,
          ...(mergeKey !== undefined ? { mergeKey } : {}),
        },
      } as never,
      { silent: true },
    );
  };

  if (!slide) {
    return (
      <div className="nd-panel">
        <div className="nd-panel__header">Inspector</div>
        <div className="nd-empty">No slide is open.</div>
      </div>
    );
  }

  if (!node) {
    return (
      <div className="nd-panel">
        <div className="nd-panel__header">Slide &amp; theme</div>
        <div className="nd-panel__body">
          <SlideSection />
          <TransitionSection />
          <InteractionSection nodeId={null} />
          <VariablesSection />
          <ThemeSection />
        </div>
      </div>
    );
  }

  const instanceComponent = node.component
    ? (components[node.component.componentId] ?? null)
    : null;

  const fill = node.style.fills.find((f) => f.kind === 'solid');
  const fillColor =
    fill && fill.kind === 'solid' && typeof fill.color === 'string' ? fill.color : '#4f8cff';
  const stroke = node.style.strokes[0];
  const strokeColor =
    stroke && stroke.paint.kind === 'solid' && typeof stroke.paint.color === 'string'
      ? stroke.paint.color
      : '#ffffff';

  return (
    <div className="nd-panel">
      <div className="nd-panel__header">
        <span>{nodes.length > 1 ? `${nodes.length} layers` : node.type}</span>
      </div>
      <div className="nd-panel__body">
        {nodes.length === 1 && instanceComponent && (
          <InstanceSection
            slide={slide}
            node={node}
            component={instanceComponent}
            update={update}
            run={(command) => run(command as never)}
            endGesture={endGesture}
          />
        )}

        <section className="nd-inspector__section">
          <div className="nd-inspector__legend">Layer</div>
          <div className="nd-inspector__grid">
            <label className="nd-field nd-field--wide">
              <span className="nd-field__label">Name</span>
              <input
                value={nodes.length > 1 ? '' : node.name}
                placeholder={nodes.length > 1 ? 'Multiple layers' : node.type}
                onChange={(e) => update({ name: e.target.value })}
                onBlur={endGesture}
              />
            </label>
            <label className="nd-field nd-field--wide">
              <span className="nd-field__label">
                Role (used by AI and the accessibility checker)
              </span>
              <input
                value={node.role ?? ''}
                placeholder="e.g. section-title, key-metric"
                onChange={(e) => update({ role: e.target.value })}
                onBlur={endGesture}
              />
            </label>
          </div>
        </section>

        <section className="nd-inspector__section">
          <div className="nd-inspector__legend">Transform</div>
          <div className="nd-inspector__grid">
            <NumberField
              label="X"
              value={node.transform.x}
              onChange={(v) => update({ 'transform.x': v }, `inspector.x:${node.id}`)}
              onCommit={endGesture}
            />
            <NumberField
              label="Y"
              value={node.transform.y}
              onChange={(v) => update({ 'transform.y': v }, `inspector.y:${node.id}`)}
              onCommit={endGesture}
            />
            <NumberField
              label="Width"
              min={0}
              value={node.transform.width}
              onChange={(v) => update({ 'transform.width': v }, `inspector.w:${node.id}`)}
              onCommit={endGesture}
            />
            <NumberField
              label="Height"
              min={0}
              value={node.transform.height}
              onChange={(v) => update({ 'transform.height': v }, `inspector.h:${node.id}`)}
              onCommit={endGesture}
            />
            <NumberField
              label="Rotation"
              value={node.transform.rotation}
              step={1}
              onChange={(v) => update({ 'transform.rotation': v }, `inspector.r:${node.id}`)}
              onCommit={endGesture}
            />
            <NumberField
              label="Opacity"
              value={node.style.opacity}
              min={0}
              max={1}
              step={0.05}
              onChange={(v) => update({ 'style.opacity': v }, `inspector.o:${node.id}`)}
              onCommit={endGesture}
            />
          </div>
        </section>

        <section className="nd-inspector__section">
          <div className="nd-inspector__legend">Fill</div>
          <div className="nd-field__row">
            <span className="nd-swatch">
              <input
                type="color"
                aria-label="Fill colour"
                value={fillColor}
                onChange={(e) =>
                  update(
                    {
                      'style.fills': [
                        { kind: 'solid', color: e.target.value, opacity: 1, visible: true },
                      ],
                    },
                    `inspector.fill:${node.id}`,
                  )
                }
                onBlur={endGesture}
              />
            </span>
            <input
              value={fillColor}
              onChange={(e) =>
                update({
                  'style.fills': [
                    { kind: 'solid', color: e.target.value, opacity: 1, visible: true },
                  ],
                })
              }
              onBlur={endGesture}
            />
            <button
              className="nd-button"
              title="Remove fill"
              onClick={() => update({ 'style.fills': [] })}
            >
              ✕
            </button>
          </div>
        </section>

        <section className="nd-inspector__section">
          <div className="nd-inspector__legend">Stroke</div>
          <div className="nd-field__row">
            <span className="nd-swatch">
              <input
                type="color"
                aria-label="Stroke colour"
                value={strokeColor}
                onChange={(e) =>
                  update({
                    'style.strokes': [
                      {
                        paint: { kind: 'solid', color: e.target.value, opacity: 1, visible: true },
                        width: stroke?.width ?? 2,
                        align: stroke?.align ?? 'inside',
                        visible: true,
                      },
                    ],
                  })
                }
                onBlur={endGesture}
              />
            </span>
            <NumberField
              label="Width"
              min={0}
              value={stroke?.width ?? 0}
              onChange={(v) =>
                update({
                  'style.strokes':
                    v <= 0
                      ? []
                      : [
                          {
                            paint: stroke?.paint ?? {
                              kind: 'solid',
                              color: strokeColor,
                              opacity: 1,
                              visible: true,
                            },
                            width: v,
                            align: stroke?.align ?? 'inside',
                            visible: true,
                          },
                        ],
                })
              }
              onCommit={endGesture}
            />
          </div>
        </section>

        {nodes.length === 1 && (
          <LayoutSection slide={slide} node={node} update={update} endGesture={endGesture} />
        )}

        {nodes.length === 1 && <DataSection slide={slide} node={node} />}

        {nodes.length === 1 && <InteractionSection nodeId={node.id} />}

        <section className="nd-inspector__section">
          <div className="nd-inspector__legend">Corner radius</div>
          <div className="nd-inspector__grid">
            {(['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const).map((corner) => (
              <NumberField
                key={corner}
                label={corner}
                min={0}
                value={node.style.radius[corner]}
                onChange={(v) =>
                  update({ [`style.radius.${corner}`]: v }, `inspector.radius:${node.id}`)
                }
                onCommit={endGesture}
              />
            ))}
          </div>
        </section>

        {node.type === 'text' && (
          <section className="nd-inspector__section">
            <div className="nd-inspector__legend">Text</div>
            <div className="nd-inspector__grid">
              <label className="nd-field nd-field--wide">
                <span className="nd-field__label">Content</span>
                <textarea
                  rows={3}
                  value={typeof node.props.text === 'string' ? node.props.text : ''}
                  onChange={(e) =>
                    update({ 'props.text': e.target.value }, `inspector.text:${node.id}`)
                  }
                  onBlur={endGesture}
                />
              </label>
              <NumberField
                label="Size"
                min={1}
                value={node.style.text?.fontSize ?? 24}
                onChange={(v) => update({ 'style.text.fontSize': v }, `inspector.fs:${node.id}`)}
                onCommit={endGesture}
              />
              <NumberField
                label="Line height"
                min={0.5}
                step={0.05}
                value={node.style.text?.lineHeight ?? 1.4}
                onChange={(v) => update({ 'style.text.lineHeight': v }, `inspector.lh:${node.id}`)}
                onCommit={endGesture}
              />
              <label className="nd-field">
                <span className="nd-field__label">Weight</span>
                <select
                  value={String(node.style.text?.fontWeight ?? 400)}
                  onChange={(e) => update({ 'style.text.fontWeight': Number(e.target.value) })}
                >
                  {[300, 400, 500, 600, 700, 800].map((w) => (
                    <option key={w} value={w}>
                      {w}
                    </option>
                  ))}
                </select>
              </label>
              <label className="nd-field">
                <span className="nd-field__label">Align</span>
                <select
                  value={node.style.text?.textAlign ?? 'left'}
                  onChange={(e) => update({ 'style.text.textAlign': e.target.value })}
                >
                  {['left', 'center', 'right', 'justify'].map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </label>
              <div className="nd-field nd-field--wide nd-field__row">
                <span className="nd-swatch">
                  <input
                    type="color"
                    aria-label="Text colour"
                    value={
                      typeof node.style.text?.color === 'string' ? node.style.text.color : '#ffffff'
                    }
                    onChange={(e) => update({ 'style.text.color': e.target.value })}
                    onBlur={endGesture}
                  />
                </span>
                <span className="nd-field__label">Colour</span>
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

/** Slide-level properties, shown when nothing is selected. */
function SlideSection(): React.JSX.Element {
  const slide = useActiveSlide();
  const run = useEditorStore((s) => s.run);
  const endGesture = useEditorStore((s) => s.endGesture);
  if (!slide) return <div className="nd-empty">No slide is open.</div>;

  return (
    <>
      <section className="nd-inspector__section">
        <div className="nd-inspector__legend">Slide</div>
        <div className="nd-inspector__grid">
          <label className="nd-field nd-field--wide">
            <span className="nd-field__label">Name</span>
            <input
              value={slide.name}
              onChange={(e) =>
                run(
                  {
                    type: 'slide.update',
                    payload: { slideId: slide.id, name: e.target.value },
                  } as never,
                  {
                    silent: true,
                  },
                )
              }
              onBlur={endGesture}
            />
          </label>
          <label className="nd-field nd-field--wide">
            <span className="nd-field__label">Speaker notes</span>
            <textarea
              rows={6}
              value={slide.speakerNotes}
              onChange={(e) =>
                run(
                  {
                    type: 'slide.update',
                    payload: { slideId: slide.id, speakerNotes: e.target.value },
                  } as never,
                  { silent: true },
                )
              }
              onBlur={endGesture}
            />
          </label>
        </div>
      </section>
      <div className="nd-empty">Select a layer on the canvas to edit its properties.</div>
    </>
  );
}
