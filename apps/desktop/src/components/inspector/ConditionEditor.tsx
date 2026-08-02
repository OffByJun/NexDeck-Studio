import type { ConditionNode } from '@nexdeck/document-schema';

interface ConditionEditorProps {
  readonly condition: ConditionNode | undefined;
  readonly variables: readonly string[];
  readonly onChange: (condition: ConditionNode | undefined) => void;
}

/**
 * The condition editor.
 *
 * Edits the full tree the evaluator supports — comparisons plus and/or/not —
 * rather than only the flat case. A model that can express something the UI
 * cannot author is a model only an agent can use, and the point of this editor
 * is that a person can build the same conditions an agent can.
 *
 * Nesting is rendered by indentation rather than by a dedicated tree widget:
 * conditions in a presentation are two or three levels deep at most, and
 * indentation is legible at that depth without any interaction to learn.
 */
const OPERATORS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'in', 'exists'] as const;

const LEFT_OPTIONS = (variables: readonly string[]): { value: string; label: string }[] => [
  ...variables.map((name) => ({ value: `vars.${name}`, label: name })),
  { value: 'slide.index', label: 'slide number' },
  { value: 'slide.stepIndex', label: 'step number' },
];

function emptyCompare(variables: readonly string[]): ConditionNode {
  return {
    kind: 'compare',
    left: variables[0] ? `vars.${variables[0]}` : 'slide.index',
    operator: 'eq',
    right: '',
  };
}

export function ConditionEditor({
  condition,
  variables,
  onChange,
}: ConditionEditorProps): React.JSX.Element {
  if (!condition) {
    return (
      <button className="nd-button" onClick={() => onChange(emptyCompare(variables))}>
        + Only if…
      </button>
    );
  }

  return (
    <div className="nd-condition-tree">
      <div className="nd-field__label" style={{ marginBottom: 4 }}>
        Only if
      </div>
      <ConditionNodeEditor condition={condition} variables={variables} onChange={onChange} />
      <button
        className="nd-button nd-button--danger"
        style={{ marginTop: 4 }}
        onClick={() => onChange(undefined)}
      >
        Remove condition
      </button>
    </div>
  );
}

function ConditionNodeEditor({
  condition,
  variables,
  onChange,
}: {
  condition: ConditionNode;
  variables: readonly string[];
  onChange: (next: ConditionNode) => void;
}): React.JSX.Element {
  /** Wraps or unwraps the node when the user changes its kind. */
  const changeKind = (kind: ConditionNode['kind']): void => {
    if (kind === condition.kind) return;

    if (kind === 'compare') {
      // Collapsing a group keeps its first comparison rather than discarding
      // the user's work outright.
      const firstCompare = findFirstCompare(condition);
      onChange(firstCompare ?? emptyCompare(variables));
      return;
    }
    if (kind === 'not') {
      onChange({ kind: 'not', child: condition });
      return;
    }
    // Promoting to and/or keeps the current node as the first child.
    onChange({ kind, children: [condition] });
  };

  return (
    <div>
      <div className="nd-condition-tree__group">
        <select
          value={condition.kind}
          aria-label="Condition kind"
          onChange={(e) => changeKind(e.target.value as ConditionNode['kind'])}
        >
          <option value="compare">is…</option>
          <option value="and">all of</option>
          <option value="or">any of</option>
          <option value="not">not</option>
        </select>

        {condition.kind === 'compare' && (
          <>
            <select
              value={condition.left}
              aria-label="Value to test"
              onChange={(e) => onChange({ ...condition, left: e.target.value })}
            >
              {LEFT_OPTIONS(variables).map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <select
              value={condition.operator}
              aria-label="Comparison"
              onChange={(e) =>
                onChange({ ...condition, operator: e.target.value as (typeof OPERATORS)[number] })
              }
            >
              {OPERATORS.map((operator) => (
                <option key={operator} value={operator}>
                  {operator}
                </option>
              ))}
            </select>
            {condition.operator !== 'exists' && (
              <input
                value={String(condition.right ?? '')}
                aria-label="Compare with"
                onChange={(e) => onChange({ ...condition, right: e.target.value })}
              />
            )}
          </>
        )}

        {(condition.kind === 'and' || condition.kind === 'or') && (
          <button
            className="nd-button"
            title="Add another condition to this group"
            onClick={() =>
              onChange({ ...condition, children: [...condition.children, emptyCompare(variables)] })
            }
          >
            +
          </button>
        )}
      </div>

      {(condition.kind === 'and' || condition.kind === 'or') && (
        <div className="nd-condition-tree__children">
          {condition.children.map((child, index) => (
            <div key={index} className="nd-field__row" style={{ alignItems: 'flex-start' }}>
              <div style={{ flex: 1 }}>
                <ConditionNodeEditor
                  condition={child}
                  variables={variables}
                  onChange={(next) =>
                    onChange({
                      ...condition,
                      children: condition.children.map((c, i) => (i === index ? next : c)),
                    })
                  }
                />
              </div>
              <button
                className="nd-button nd-button--danger"
                title="Remove this condition"
                onClick={() =>
                  onChange({
                    ...condition,
                    children: condition.children.filter((_, i) => i !== index),
                  })
                }
              >
                ✕
              </button>
            </div>
          ))}
          {condition.children.length === 0 && (
            <div className="nd-field__label">
              An empty {condition.kind === 'and' ? '“all of”' : '“any of”'} group{' '}
              {condition.kind === 'and' ? 'always passes' : 'never passes'}.
            </div>
          )}
        </div>
      )}

      {condition.kind === 'not' && (
        <div className="nd-condition-tree__children">
          <ConditionNodeEditor
            condition={condition.child}
            variables={variables}
            onChange={(child) => onChange({ kind: 'not', child })}
          />
        </div>
      )}
    </div>
  );
}

/** The first comparison anywhere in a tree, used when collapsing a group. */
function findFirstCompare(condition: ConditionNode): ConditionNode | undefined {
  if (condition.kind === 'compare') return condition;
  if (condition.kind === 'not') return findFirstCompare(condition.child);
  for (const child of condition.children) {
    const found = findFirstCompare(child);
    if (found) return found;
  }
  return undefined;
}
