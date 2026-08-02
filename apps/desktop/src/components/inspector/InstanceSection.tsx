import { listOverrides, overrideKey } from '@nexdeck/component-engine';
import type { ComponentDefinition, SceneNode, SlideData } from '@nexdeck/document-schema';

interface InstanceSectionProps {
  readonly slide: SlideData;
  readonly node: SceneNode;
  readonly component: ComponentDefinition;
  readonly update: (changes: Record<string, unknown>, mergeKey?: string) => void;
  readonly run: (command: { type: string; payload: unknown }) => void;
  readonly endGesture: () => void;
}

/**
 * Instance controls: variant axes, component properties, and overrides.
 *
 * Variant and property edits are ordinary `node.update` commands against dotted
 * paths (`component.variant.size`), which is why they are undoable and
 * AI-drivable without a single line of instance-specific plumbing.
 *
 * Overrides are listed with a way to clear them, because an override the user
 * cannot see is an override they cannot understand when the master stops
 * propagating to that one field.
 */
export function InstanceSection({
  slide,
  node,
  component,
  update,
  run,
  endGesture,
}: InstanceSectionProps): React.JSX.Element {
  const instance = node.component;
  if (!instance) return <></>;

  const overrides = listOverrides(instance);

  return (
    <section className="nd-inspector__section">
      <div className="nd-inspector__legend">Instance of “{component.name}”</div>

      <div className="nd-inspector__grid">
        {component.variantAxes.map((axis) => (
          <label key={axis.name} className="nd-field">
            <span className="nd-field__label">{axis.name}</span>
            <select
              value={instance.variant[axis.name] ?? axis.defaultValue}
              onChange={(e) => update({ [`component.variant.${axis.name}`]: e.target.value })}
            >
              {axis.values.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
        ))}

        {component.properties.map((property) => (
          <label key={property.id} className="nd-field nd-field--wide">
            <span className="nd-field__label">{property.name}</span>
            {property.type === 'boolean' ? (
              <select
                value={String(instance.properties[property.id] ?? property.defaultValue ?? false)}
                onChange={(e) =>
                  update({ [`component.properties.${property.id}`]: e.target.value === 'true' })
                }
              >
                <option value="true">true</option>
                <option value="false">false</option>
              </select>
            ) : (
              <input
                value={String(instance.properties[property.id] ?? property.defaultValue ?? '')}
                onChange={(e) =>
                  update(
                    {
                      [`component.properties.${property.id}`]:
                        property.type === 'number' ? Number(e.target.value) : e.target.value,
                    },
                    `instance.prop:${node.id}:${property.id}`,
                  )
                }
                onBlur={endGesture}
              />
            )}
          </label>
        ))}

        {component.variantAxes.length === 0 && component.properties.length === 0 && (
          <div className="nd-field nd-field--wide nd-field__label">
            This component has no variants or properties yet. Add them by editing the component
            definition; instances will pick them up automatically.
          </div>
        )}
      </div>

      {overrides.length > 0 && (
        <>
          <div className="nd-inspector__legend" style={{ marginTop: 12 }}>
            Local overrides ({overrides.length})
          </div>
          {overrides.map((override) => (
            <div
              key={`${override.masterNodeId}:${override.propertyPath}`}
              className="nd-field__row"
              style={{ marginBottom: 4 }}
            >
              <span className="nd-field__label" style={{ flex: 1 }}>
                {component.nodes[override.masterNodeId]?.name || override.masterNodeId} ·{' '}
                {override.propertyPath}
              </span>
              <button
                className="nd-button"
                title="Reset to the component's value"
                onClick={() =>
                  update({
                    [`component.overrides.${overrideKey(
                      override.masterNodeId,
                      override.propertyPath,
                    )}`]: undefined,
                  })
                }
              >
                Reset
              </button>
            </div>
          ))}
        </>
      )}

      <div className="nd-dialog__actions" style={{ marginTop: 12 }}>
        <button
          className="nd-button"
          title="Break the link to the component and turn this into ordinary layers"
          onClick={() =>
            run({ type: 'component.detach', payload: { slideId: slide.id, nodeId: node.id } })
          }
        >
          Detach instance
        </button>
      </div>
    </section>
  );
}
