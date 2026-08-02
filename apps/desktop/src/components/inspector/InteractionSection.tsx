import type { InteractionData } from '@nexdeck/document-schema';
import {
  defaultActionParams,
  findAction,
  findEvent,
  INTERACTION_ACTIONS,
  INTERACTION_EVENTS,
  type ParamField,
} from '@nexdeck/interaction-core';
import { createId } from '@nexdeck/shared';
import { ConditionEditor } from './ConditionEditor';
import { useActiveSlide, useEditorStore } from '../../app/store';

/**
 * The interaction editor.
 *
 * Follows the model exactly — Event, then Condition, then Actions — because
 * that is also the order they run in, and an editor whose layout matches the
 * execution order needs no explanation.
 *
 * Every field writes the whole interaction list through one command. Editing a
 * nested action with a surgical path-based command would be smaller on the
 * wire and much easier to get subtly wrong.
 */
interface InteractionSectionProps {
  /** Node the interactions are attached to; null shows the slide's own. */
  readonly nodeId: string | null;
}

export function InteractionSection({ nodeId }: InteractionSectionProps): React.JSX.Element {
  const slide = useActiveSlide();
  const variables = useEditorStore((s) => s.document?.project.variables) ?? [];
  const slides = useEditorStore((s) => s.document?.project.slideOrder) ?? [];
  const allSlides = useEditorStore((s) => s.document?.slides) ?? {};
  const run = useEditorStore((s) => s.run);
  const endGesture = useEditorStore((s) => s.endGesture);

  if (!slide) return <></>;

  const mine = slide.interactions.filter((i) => (i.targetNodeId ?? null) === nodeId);
  const availableEvents = INTERACTION_EVENTS.filter((e) =>
    nodeId ? e.scope !== 'slide' : e.scope !== 'node',
  );

  const setAll = (next: InteractionData[]): void => {
    const others = slide.interactions.filter((i) => (i.targetNodeId ?? null) !== nodeId);
    run({
      type: 'interaction.setAll',
      payload: { slideId: slide.id, interactions: [...others, ...next] },
    } as never);
  };

  const patch = (id: string, changes: Partial<InteractionData>): void => {
    setAll(mine.map((i) => (i.id === id ? { ...i, ...changes } : i)));
  };

  const addInteraction = (): void => {
    run({
      type: 'interaction.create',
      payload: {
        slideId: slide.id,
        targetNodeId: nodeId,
        eventType: availableEvents[0]?.type ?? 'click',
      },
    } as never);
  };

  const renderParamField = (
    field: ParamField,
    value: unknown,
    onChange: (next: unknown) => void,
  ): React.JSX.Element => {
    const common = { onBlur: endGesture };

    if (field.type === 'boolean') {
      return (
        <select
          value={String(Boolean(value))}
          onChange={(e) => onChange(e.target.value === 'true')}
        >
          <option value="true">yes</option>
          <option value="false">no</option>
        </select>
      );
    }
    if (field.type === 'number') {
      return (
        <input
          type="number"
          value={Number(value ?? 0)}
          onChange={(e) => onChange(Number(e.target.value))}
          {...common}
        />
      );
    }
    if (field.type === 'slide') {
      return (
        <select value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
          <option value="">Choose a slide…</option>
          {slides.map((id, index) => (
            <option key={id} value={id}>
              {index + 1}. {allSlides[id]?.name ?? id}
            </option>
          ))}
        </select>
      );
    }
    if (field.type === 'node') {
      return (
        <select value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
          <option value="">Choose a layer…</option>
          {Object.values(slide.nodes)
            .filter((n) => n.id !== slide.rootId)
            .map((n) => (
              <option key={n.id} value={n.id}>
                {n.name || n.type}
              </option>
            ))}
        </select>
      );
    }
    if (field.type === 'variable') {
      return (
        <select value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
          <option value="">Choose a variable…</option>
          {variables.map((v) => (
            <option key={v.id} value={v.name}>
              {v.name}
            </option>
          ))}
        </select>
      );
    }
    return (
      <input
        value={String(value ?? '')}
        placeholder={field.placeholder ?? ''}
        onChange={(e) => onChange(e.target.value)}
        {...common}
      />
    );
  };

  return (
    <section className="nd-inspector__section">
      <div className="nd-inspector__legend">
        {nodeId ? 'Interactions on this layer' : 'Interactions on this slide'}
      </div>

      {mine.length === 0 && (
        <div className="nd-field__label" style={{ marginBottom: 8, lineHeight: 1.5 }}>
          Nothing happens here yet. An interaction runs as Event → Condition → Actions.
        </div>
      )}

      {mine.map((interaction) => {
        const event = findEvent(interaction.event.type);
        return (
          <div key={interaction.id} className="nd-interaction">
            <div className="nd-interaction__head">
              <select
                value={interaction.event.type}
                onChange={(e) =>
                  patch(interaction.id, { event: { type: e.target.value, config: {} } })
                }
              >
                {availableEvents.map((option) => (
                  <option key={option.type} value={option.type} title={option.description}>
                    {option.label}
                  </option>
                ))}
              </select>
              <button
                className="nd-button"
                title={interaction.enabled ? 'Disable' : 'Enable'}
                onClick={() => patch(interaction.id, { enabled: !interaction.enabled })}
              >
                {interaction.enabled ? '◉' : '○'}
              </button>
              <button
                className="nd-button nd-button--danger"
                title="Remove this interaction"
                onClick={() =>
                  run({
                    type: 'interaction.delete',
                    payload: { slideId: slide.id, interactionIds: [interaction.id] },
                  } as never)
                }
              >
                ✕
              </button>
            </div>

            {(event?.params ?? []).map((field) => (
              <label key={field.key} className="nd-field" title={field.hint ?? ''}>
                <span className="nd-field__label">{field.label}</span>
                {renderParamField(field, interaction.event.config[field.key], (next) =>
                  patch(interaction.id, {
                    event: {
                      ...interaction.event,
                      config: { ...interaction.event.config, [field.key]: next },
                    },
                  }),
                )}
              </label>
            ))}

            <ConditionEditor
              condition={interaction.condition}
              variables={variables.map((v) => v.name)}
              onChange={(condition) => patch(interaction.id, { condition })}
            />

            <div className="nd-interaction__actions">
              {interaction.actions.map((action, index) => {
                const definition = findAction(action.type);
                return (
                  <div key={action.id} className="nd-interaction__action">
                    <div className="nd-interaction__action-head">
                      <span className="nd-interaction__step">{index + 1}</span>
                      <select
                        value={action.type}
                        onChange={(e) =>
                          patch(interaction.id, {
                            actions: interaction.actions.map((a) =>
                              a.id === action.id
                                ? {
                                    ...a,
                                    type: e.target.value,
                                    params: defaultActionParams(e.target.value),
                                  }
                                : a,
                            ),
                          })
                        }
                      >
                        {(
                          ['navigation', 'state', 'visibility', 'animation', 'external'] as const
                        ).map((group) => (
                          <optgroup key={group} label={group}>
                            {INTERACTION_ACTIONS.filter((a) => a.group === group).map((a) => (
                              <option key={a.type} value={a.type} title={a.description}>
                                {a.label}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                      <button
                        className="nd-button nd-button--danger"
                        title="Remove this action"
                        onClick={() =>
                          patch(interaction.id, {
                            actions: interaction.actions.filter((a) => a.id !== action.id),
                          })
                        }
                      >
                        ✕
                      </button>
                    </div>

                    {(definition?.params ?? []).map((field) => (
                      <label key={field.key} className="nd-field" title={field.hint ?? ''}>
                        <span className="nd-field__label">{field.label}</span>
                        {renderParamField(field, action.params[field.key], (next) =>
                          patch(interaction.id, {
                            actions: interaction.actions.map((a) =>
                              a.id === action.id
                                ? { ...a, params: { ...a.params, [field.key]: next } }
                                : a,
                            ),
                          }),
                        )}
                      </label>
                    ))}
                  </div>
                );
              })}

              <button
                className="nd-button"
                onClick={() =>
                  patch(interaction.id, {
                    actions: [
                      ...interaction.actions,
                      {
                        id: createId(),
                        type: 'goToSlide',
                        params: defaultActionParams('goToSlide'),
                        delayMs: 0,
                      },
                    ],
                  })
                }
              >
                + Action
              </button>
            </div>
          </div>
        );
      })}

      <button className="nd-button" onClick={addInteraction} style={{ marginTop: 8 }}>
        + Interaction
      </button>
    </section>
  );
}
