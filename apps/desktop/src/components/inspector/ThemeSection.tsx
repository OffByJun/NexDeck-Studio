import { useEditorStore } from '../../app/store';
import { NumberField } from '../fields/NumberField';

/**
 * The theme editor.
 *
 * Edits go through `theme.update` with dotted paths, so changing a token is one
 * undoable command that marks every slide dirty — which is correct, because a
 * token change can restyle all of them.
 *
 * Only tokens that already exist are listed. Adding a token from the UI is not
 * wired up yet; the field for it would imply that node fills can reference it,
 * and token *references* from the inspector are the next step, not this one.
 */
export function ThemeSection(): React.JSX.Element {
  const theme = useEditorStore((s) => s.document?.theme);
  const run = useEditorStore((s) => s.run);
  const endGesture = useEditorStore((s) => s.endGesture);

  if (!theme) return <div className="nd-empty">No project is open.</div>;

  const update = (path: string, value: unknown): void => {
    run({ type: 'theme.update', payload: { changes: { [path]: value } } } as never, {
      silent: true,
    });
  };

  const colorTokens = Object.entries(theme.colors).sort(([a], [b]) => a.localeCompare(b));
  const spacingTokens = Object.entries(theme.spacing).sort(([a], [b]) => a.localeCompare(b));
  const radiusTokens = Object.entries(theme.radius).sort(([a], [b]) => a.localeCompare(b));

  return (
    <>
      <section className="nd-inspector__section">
        <div className="nd-inspector__legend">Theme · colours</div>
        {colorTokens.map(([token, value]) => (
          <div key={token} className="nd-field__row" style={{ marginBottom: 6 }}>
            <span className="nd-swatch">
              <input
                type="color"
                aria-label={token}
                value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'}
                onChange={(e) => update(`colors.${token}`, e.target.value)}
                onBlur={endGesture}
              />
            </span>
            <span className="nd-field__label" style={{ flex: 1 }} title={token}>
              {token.replace(/^color\./, '')}
            </span>
            <input
              style={{ width: 100 }}
              value={value}
              onChange={(e) => update(`colors.${token}`, e.target.value)}
              onBlur={endGesture}
            />
          </div>
        ))}
      </section>

      <section className="nd-inspector__section">
        <div className="nd-inspector__legend">Theme · spacing</div>
        <div className="nd-inspector__grid">
          {spacingTokens.map(([token, value]) => (
            <NumberField
              key={token}
              label={token.replace(/^spacing\./, '')}
              min={0}
              value={value}
              onChange={(v) => update(`spacing.${token}`, v)}
              onCommit={endGesture}
            />
          ))}
        </div>
      </section>

      <section className="nd-inspector__section">
        <div className="nd-inspector__legend">Theme · radius</div>
        <div className="nd-inspector__grid">
          {radiusTokens.map(([token, value]) => (
            <NumberField
              key={token}
              label={token.replace(/^radius\./, '')}
              min={0}
              value={value}
              onChange={(v) => update(`radius.${token}`, v)}
              onCommit={endGesture}
            />
          ))}
        </div>
      </section>
    </>
  );
}
