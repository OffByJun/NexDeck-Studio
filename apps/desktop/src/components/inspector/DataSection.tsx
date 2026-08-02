import { readDataPath, resolveSources } from '@nexdeck/data-core';
import type { DataBinding, SceneNode, SlideData } from '@nexdeck/document-schema';
import { useEditorStore } from '../../app/store';

interface DataSectionProps {
  readonly slide: SlideData;
  readonly node: SceneNode;
}

/**
 * Data binding controls for one layer.
 *
 * Each binding shows the value it currently resolves to. Without that, the only
 * way to find out whether `rows[0].revenue` matches the payload is to look at
 * the canvas and guess why it is empty.
 */
const BINDABLE_PATHS = [
  { path: 'props.text', label: 'Text content' },
  { path: 'props.alt', label: 'Alt text' },
  { path: 'style.opacity', label: 'Opacity' },
  { path: 'visible', label: 'Visible' },
  { path: 'name', label: 'Layer name' },
];

export function DataSection({ slide, node }: DataSectionProps): React.JSX.Element {
  const sources = useEditorStore((s) => s.document?.project.dataSources) ?? [];
  const run = useEditorStore((s) => s.run);
  const endGesture = useEditorStore((s) => s.endGesture);

  const resolved = resolveSources(sources);

  const setBindings = (bindings: DataBinding[]): void => {
    run({
      type: 'data.setBindings',
      payload: { slideId: slide.id, nodeId: node.id, bindings },
    } as never);
  };

  const preview = (binding: DataBinding): string => {
    const value = readDataPath(resolved[binding.sourceId], binding.sourcePath);
    if (value === undefined) return 'no match';
    if (typeof value === 'object')
      return Array.isArray(value) ? `${value.length} row(s)` : 'object';
    return String(value).slice(0, 40);
  };

  if (sources.length === 0) {
    return (
      <section className="nd-inspector__section">
        <div className="nd-inspector__legend">Data</div>
        <div className="nd-field__label" style={{ lineHeight: 1.5 }}>
          Add a data source in the Data panel first, then this layer can read from it.
        </div>
      </section>
    );
  }

  return (
    <section className="nd-inspector__section">
      <div className="nd-inspector__legend">Data</div>

      <label className="nd-field nd-field--wide" style={{ marginBottom: 8 }}>
        <span className="nd-field__label">
          Repeat this layer — one copy per row, bindings inside read that row
        </span>
        <select
          value={node.repeater?.sourceId ?? ''}
          onChange={(e) =>
            run({
              type: 'data.setRepeater',
              payload: {
                slideId: slide.id,
                nodeId: node.id,
                repeater: e.target.value
                  ? {
                      sourceId: e.target.value,
                      path: node.repeater?.path ?? '',
                      limit: node.repeater?.limit ?? 0,
                      gap: node.repeater?.gap ?? 16,
                      direction: node.repeater?.direction ?? 'column',
                    }
                  : null,
              },
            } as never)
          }
        >
          <option value="">Do not repeat</option>
          {sources.map((source) => (
            <option key={source.id} value={source.id}>
              {source.name}
            </option>
          ))}
        </select>
      </label>

      {node.repeater && (
        <div className="nd-inspector__grid" style={{ marginBottom: 8 }}>
          <label className="nd-field">
            <span className="nd-field__label">Array path</span>
            <input
              value={node.repeater.path}
              placeholder="rows"
              onChange={(e) =>
                run({
                  type: 'data.setRepeater',
                  payload: {
                    slideId: slide.id,
                    nodeId: node.id,
                    repeater: { ...node.repeater, path: e.target.value },
                  },
                } as never)
              }
              onBlur={endGesture}
            />
          </label>
          <label className="nd-field">
            <span className="nd-field__label">Direction</span>
            <select
              value={node.repeater.direction}
              onChange={(e) =>
                run({
                  type: 'data.setRepeater',
                  payload: {
                    slideId: slide.id,
                    nodeId: node.id,
                    repeater: {
                      ...node.repeater,
                      direction: e.target.value as 'row' | 'column',
                    },
                  },
                } as never)
              }
            >
              <option value="column">Down</option>
              <option value="row">Across</option>
            </select>
          </label>
          <label className="nd-field">
            <span className="nd-field__label">Gap</span>
            <input
              type="number"
              min={0}
              value={node.repeater.gap}
              onChange={(e) =>
                run({
                  type: 'data.setRepeater',
                  payload: {
                    slideId: slide.id,
                    nodeId: node.id,
                    repeater: { ...node.repeater, gap: Number(e.target.value) },
                  },
                } as never)
              }
              onBlur={endGesture}
            />
          </label>
          <label className="nd-field">
            <span className="nd-field__label">Max rows (0 = all)</span>
            <input
              type="number"
              min={0}
              value={node.repeater.limit}
              onChange={(e) =>
                run({
                  type: 'data.setRepeater',
                  payload: {
                    slideId: slide.id,
                    nodeId: node.id,
                    repeater: { ...node.repeater, limit: Number(e.target.value) },
                  },
                } as never)
              }
              onBlur={endGesture}
            />
          </label>
        </div>
      )}

      {node.dataBindings.map((binding, index) => (
        <div key={`${binding.targetPath}-${index}`} className="nd-binding">
          <select
            value={binding.targetPath}
            aria-label="Property to drive"
            onChange={(e) =>
              setBindings(
                node.dataBindings.map((b, i) =>
                  i === index ? { ...b, targetPath: e.target.value } : b,
                ),
              )
            }
          >
            {BINDABLE_PATHS.map((option) => (
              <option key={option.path} value={option.path}>
                {option.label}
              </option>
            ))}
          </select>
          <select
            value={binding.sourceId}
            aria-label="Source"
            onChange={(e) =>
              setBindings(
                node.dataBindings.map((b, i) =>
                  i === index ? { ...b, sourceId: e.target.value } : b,
                ),
              )
            }
          >
            {sources.map((source) => (
              <option key={source.id} value={source.id}>
                {source.name}
              </option>
            ))}
          </select>
          <input
            value={binding.sourcePath}
            placeholder={node.repeater ? 'field' : 'rows[0].field'}
            aria-label="Path in the data"
            onChange={(e) =>
              setBindings(
                node.dataBindings.map((b, i) =>
                  i === index ? { ...b, sourcePath: e.target.value } : b,
                ),
              )
            }
            onBlur={endGesture}
          />
          <span className="nd-binding__preview" title="What this resolves to right now">
            {preview(binding)}
          </span>
          <button
            className="nd-button nd-button--danger"
            title="Remove this binding"
            onClick={() => setBindings(node.dataBindings.filter((_, i) => i !== index))}
          >
            ✕
          </button>
        </div>
      ))}

      <button
        className="nd-button"
        onClick={() =>
          setBindings([
            ...node.dataBindings,
            {
              targetPath: 'props.text',
              sourceId: node.repeater?.sourceId ?? (sources[0]?.id as string),
              sourcePath: '',
            },
          ])
        }
      >
        + Binding
      </button>
    </section>
  );
}
