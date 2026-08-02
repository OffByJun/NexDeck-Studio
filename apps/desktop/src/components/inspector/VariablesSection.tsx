import type { VariableData } from '@nexdeck/document-schema';
import { useState } from 'react';
import { useEditorStore } from '../../app/store';

/**
 * Deck variables.
 *
 * Project-scoped rather than slide-scoped: a counter that reset every time the
 * presenter moved to the next slide would be useless, and every real use of a
 * variable spans slides.
 *
 * `initialValue` is what the deck starts from every run. There is deliberately
 * no "current value" here — a deck must present the same way twice, so runtime
 * state lives in the player and never in the document.
 */
export function VariablesSection(): React.JSX.Element {
  const variables = useEditorStore((s) => s.document?.project.variables) ?? [];
  const run = useEditorStore((s) => s.run);
  const endGesture = useEditorStore((s) => s.endGesture);
  const [newName, setNewName] = useState('');

  const setAll = (next: VariableData[]): void => {
    run({ type: 'variable.setAll', payload: { variables: next } } as never);
  };

  const add = (): void => {
    const name = newName.trim();
    if (!name) return;
    run({ type: 'variable.create', payload: { name, valueType: 'number' } } as never);
    setNewName('');
  };

  const parseValue = (variable: VariableData, raw: string): unknown => {
    if (variable.valueType === 'number') return Number(raw);
    if (variable.valueType === 'boolean') return raw === 'true';
    if (variable.valueType === 'json') {
      try {
        return JSON.parse(raw);
      } catch {
        // Keep the text so the user can fix a half-typed object rather than
        // having it snap back to the last valid value on every keystroke.
        return raw;
      }
    }
    return raw;
  };

  return (
    <section className="nd-inspector__section">
      <div className="nd-inspector__legend">Variables</div>

      {variables.length === 0 && (
        <div className="nd-field__label" style={{ marginBottom: 8, lineHeight: 1.5 }}>
          Variables hold state across slides — a score, a toggle, a chosen branch. Interactions set
          them and conditions read them.
        </div>
      )}

      {variables.map((variable) => (
        <div key={variable.id} className="nd-variable">
          <input
            value={variable.name}
            aria-label="Variable name"
            onChange={(e) =>
              setAll(
                variables.map((v) => (v.id === variable.id ? { ...v, name: e.target.value } : v)),
              )
            }
            onBlur={endGesture}
          />
          <select
            value={variable.valueType}
            aria-label="Variable type"
            onChange={(e) =>
              setAll(
                variables.map((v) =>
                  v.id === variable.id
                    ? {
                        ...v,
                        valueType: e.target.value as VariableData['valueType'],
                        initialValue:
                          e.target.value === 'number'
                            ? 0
                            : e.target.value === 'boolean'
                              ? false
                              : '',
                      }
                    : v,
                ),
              )
            }
          >
            {(['string', 'number', 'boolean', 'json'] as const).map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
          {variable.valueType === 'boolean' ? (
            <select
              value={String(Boolean(variable.initialValue))}
              aria-label="Initial value"
              onChange={(e) =>
                setAll(
                  variables.map((v) =>
                    v.id === variable.id ? { ...v, initialValue: e.target.value === 'true' } : v,
                  ),
                )
              }
            >
              <option value="true">true</option>
              <option value="false">false</option>
            </select>
          ) : (
            <input
              value={String(variable.initialValue ?? '')}
              aria-label="Initial value"
              onChange={(e) =>
                setAll(
                  variables.map((v) =>
                    v.id === variable.id
                      ? { ...v, initialValue: parseValue(variable, e.target.value) }
                      : v,
                  ),
                )
              }
              onBlur={endGesture}
            />
          )}
          <button
            className="nd-button nd-button--danger"
            title="Remove this variable"
            onClick={() => setAll(variables.filter((v) => v.id !== variable.id))}
          >
            ✕
          </button>
        </div>
      ))}

      <div className="nd-variable" style={{ marginTop: 6 }}>
        <input
          value={newName}
          placeholder="New variable name"
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') add();
          }}
        />
        <button className="nd-button" onClick={add} disabled={newName.trim().length === 0}>
          Add
        </button>
      </div>
    </section>
  );
}
