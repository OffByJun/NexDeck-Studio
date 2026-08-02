import { applyEasing } from '@nexdeck/animation-core';
import type { Easing } from '@nexdeck/document-schema';
import { useRef, useState } from 'react';

interface EasingEditorProps {
  readonly value: Easing;
  readonly onChange: (easing: Easing) => void;
  readonly onCommit: () => void;
}

/**
 * The curve editor.
 *
 * The graph is drawn by *sampling the real evaluator* rather than by drawing a
 * bezier path, so what the user sees is literally the function that will run —
 * including springs and step functions, which have no path representation at
 * all. A hand-drawn curve would be a second implementation, and the one place
 * it would be wrong is exactly the one the user is inspecting.
 */
const SIZE = 150;
const PADDING = 18;

const PRESETS: { label: string; value: Easing }[] = [
  { label: 'Linear', value: 'linear' },
  { label: 'Ease', value: 'ease' },
  { label: 'Ease in', value: 'ease-in' },
  { label: 'Ease out', value: 'ease-out' },
  { label: 'Ease in-out', value: 'ease-in-out' },
  { label: 'Hold (no interpolation)', value: 'hold' },
];

function isBezier(
  easing: Easing,
): easing is { kind: 'cubic-bezier'; points: [number, number, number, number] } {
  return typeof easing === 'object' && easing.kind === 'cubic-bezier';
}

function isSpring(
  easing: Easing,
): easing is { kind: 'spring'; stiffness: number; damping: number; mass: number } {
  return typeof easing === 'object' && easing.kind === 'spring';
}

function easingKey(easing: Easing): string {
  if (typeof easing === 'string') return easing;
  return easing.kind;
}

export function EasingEditor({ value, onChange, onCommit }: EasingEditorProps): React.JSX.Element {
  const svgRef = useRef<SVGSVGElement>(null);
  const [dragging, setDragging] = useState<0 | 1 | null>(null);

  const inner = SIZE - PADDING * 2;
  const toScreen = (x: number, y: number): [number, number] => [
    PADDING + x * inner,
    // y is inverted: progress 1 is at the top, which is how easing curves are
    // conventionally drawn and what anyone reading one expects.
    PADDING + (1 - y) * inner,
  ];

  // 60 samples is enough to show a spring's overshoot without the path getting
  // heavy; the curve is redrawn on every drag frame.
  const points: string[] = [];
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    const [x, y] = toScreen(t, applyEasing(t, value));
    points.push(`${x.toFixed(2)},${y.toFixed(2)}`);
  }

  const bezier = isBezier(value) ? value.points : null;

  const startDrag =
    (handle: 0 | 1) =>
    (event: React.PointerEvent): void => {
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(handle);
    };

  const onPointerMove = (event: React.PointerEvent): void => {
    if (dragging === null || !bezier) return;
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;

    const x = Math.min(1, Math.max(0, (event.clientX - rect.left - PADDING) / inner));
    // y is allowed outside 0..1 so the user can author an overshoot, which is
    // the main reason to reach for a custom curve in the first place.
    const y = Math.min(1.6, Math.max(-0.6, 1 - (event.clientY - rect.top - PADDING) / inner));

    const next: [number, number, number, number] = [...bezier];
    next[dragging * 2] = Number(x.toFixed(3));
    next[dragging * 2 + 1] = Number(y.toFixed(3));
    onChange({ kind: 'cubic-bezier', points: next });
  };

  const endDrag = (): void => {
    if (dragging !== null) {
      setDragging(null);
      onCommit();
    }
  };

  return (
    <div className="nd-easing">
      <select
        value={easingKey(value)}
        onChange={(e) => {
          const preset = PRESETS.find((p) => p.value === e.target.value);
          if (preset) {
            onChange(preset.value);
          } else if (e.target.value === 'cubic-bezier') {
            onChange({ kind: 'cubic-bezier', points: [0.42, 0, 0.58, 1] });
          } else if (e.target.value === 'spring') {
            onChange({ kind: 'spring', stiffness: 170, damping: 26, mass: 1 });
          }
          onCommit();
        }}
      >
        {PRESETS.map((preset) => (
          <option key={String(preset.value)} value={String(preset.value)}>
            {preset.label}
          </option>
        ))}
        <option value="cubic-bezier">Custom curve…</option>
        <option value="spring">Spring…</option>
      </select>

      <svg
        ref={svgRef}
        className="nd-easing__graph"
        width={SIZE}
        height={SIZE}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerLeave={endDrag}
      >
        <rect
          x={PADDING}
          y={PADDING}
          width={inner}
          height={inner}
          fill="none"
          stroke="var(--nd-border)"
        />
        <line
          x1={PADDING}
          y1={PADDING + inner}
          x2={PADDING + inner}
          y2={PADDING}
          stroke="var(--nd-border)"
          strokeDasharray="2 3"
        />
        <polyline points={points.join(' ')} fill="none" stroke="var(--nd-accent)" strokeWidth={2} />

        {bezier && (
          <>
            <line
              x1={toScreen(0, 0)[0]}
              y1={toScreen(0, 0)[1]}
              x2={toScreen(bezier[0], bezier[1])[0]}
              y2={toScreen(bezier[0], bezier[1])[1]}
              stroke="var(--nd-text-faint)"
            />
            <line
              x1={toScreen(1, 1)[0]}
              y1={toScreen(1, 1)[1]}
              x2={toScreen(bezier[2], bezier[3])[0]}
              y2={toScreen(bezier[2], bezier[3])[1]}
              stroke="var(--nd-text-faint)"
            />
            {([0, 1] as const).map((handle) => {
              const [hx, hy] = toScreen(bezier[handle * 2]!, bezier[handle * 2 + 1]!);
              return (
                <circle
                  key={handle}
                  cx={hx}
                  cy={hy}
                  r={5}
                  className="nd-easing__handle"
                  onPointerDown={startDrag(handle)}
                />
              );
            })}
          </>
        )}
      </svg>

      {isBezier(value) && (
        <code className="nd-easing__value">
          cubic-bezier({value.points.map((p) => p.toFixed(2)).join(', ')})
        </code>
      )}

      {isSpring(value) && (
        <div className="nd-easing__spring">
          {(
            [
              ['stiffness', value.stiffness, 1, 500],
              ['damping', value.damping, 1, 60],
              ['mass', value.mass, 0.1, 5],
            ] as const
          ).map(([field, current, min, max]) => (
            <label key={field} className="nd-field">
              <span className="nd-field__label">{field}</span>
              <input
                type="range"
                min={min}
                max={max}
                step={field === 'mass' ? 0.1 : 1}
                value={current}
                onChange={(e) => onChange({ ...value, [field]: Number(e.target.value) })}
                onPointerUp={onCommit}
              />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
