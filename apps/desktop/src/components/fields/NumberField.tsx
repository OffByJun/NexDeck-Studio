import { useEffect, useState } from 'react';

interface NumberFieldProps {
  readonly label: string;
  readonly value: number;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly onChange: (value: number) => void;
  /** Called when the edit is finished, so the undo entry can be closed. */
  readonly onCommit?: () => void;
}

/**
 * A numeric inspector field.
 *
 * Keeps its own draft string while focused so that typing "-" or "1." does not
 * get parsed into a nonsense value and written to the document mid-keystroke.
 * The document is only updated when the draft parses to a real number, and the
 * field re-syncs from the document whenever it is not being edited — which is
 * what makes it show the live value during a canvas drag.
 */
export function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  onCommit,
}: NumberFieldProps): React.JSX.Element {
  const [draft, setDraft] = useState<string | null>(null);

  useEffect(() => {
    // Clearing the draft on an external change lets canvas drags drive the field.
    setDraft(null);
  }, [value]);

  const display = draft ?? formatNumber(value);

  const commit = (raw: string): void => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;
    let next = parsed;
    if (min !== undefined) next = Math.max(min, next);
    if (max !== undefined) next = Math.min(max, next);
    if (next !== value) onChange(next);
  };

  return (
    <label className="nd-field">
      <span className="nd-field__label">{label}</span>
      <input
        type="number"
        value={display}
        step={step}
        {...(min !== undefined ? { min } : {})}
        {...(max !== undefined ? { max } : {})}
        onChange={(e) => {
          setDraft(e.target.value);
          commit(e.target.value);
        }}
        onBlur={() => {
          setDraft(null);
          onCommit?.();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            setDraft(null);
            onCommit?.();
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
    </label>
  );
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 1000) / 1000);
}
