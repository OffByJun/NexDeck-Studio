import type { SlideTransition } from '@nexdeck/document-schema';
import { useActiveSlide, useEditorStore } from '../../app/store';
import { NumberField } from '../fields/NumberField';

/**
 * Slide transition controls.
 *
 * The transition belongs to the slide being *entered*, which is the mental
 * model a presenter has ("this slide flies in"), and it is what the exported
 * player reads when it moves here.
 */
const KINDS: { value: SlideTransition['kind']; label: string }[] = [
  { value: 'none', label: 'Cut — no transition' },
  { value: 'fade', label: 'Fade' },
  { value: 'slide', label: 'Slide' },
  { value: 'push', label: 'Push' },
  { value: 'zoom', label: 'Zoom' },
  { value: 'blur-dissolve', label: 'Blur dissolve' },
];

export function TransitionSection(): React.JSX.Element {
  const slide = useActiveSlide();
  const run = useEditorStore((s) => s.run);
  const endGesture = useEditorStore((s) => s.endGesture);

  if (!slide) return <></>;

  const current: SlideTransition = slide.transition ?? {
    kind: 'fade',
    durationMs: 400,
    easing: 'ease-in-out',
    direction: 'left',
  };

  const update = (patch: Partial<SlideTransition>): void => {
    run(
      {
        type: 'slide.setTransition',
        payload: { slideId: slide.id, transition: { ...current, ...patch } },
      } as never,
      { silent: true },
    );
  };

  const directional = current.kind === 'slide' || current.kind === 'push';

  return (
    <section className="nd-inspector__section">
      <div className="nd-inspector__legend">Transition into this slide</div>
      <div className="nd-inspector__grid">
        <label className="nd-field nd-field--wide">
          <span className="nd-field__label">Effect</span>
          <select
            value={current.kind}
            onChange={(e) => update({ kind: e.target.value as SlideTransition['kind'] })}
          >
            {KINDS.map((kind) => (
              <option key={kind.value} value={kind.value}>
                {kind.label}
              </option>
            ))}
          </select>
        </label>

        {current.kind !== 'none' && (
          <NumberField
            label="Duration (ms)"
            min={0}
            step={50}
            value={current.durationMs}
            onChange={(v) => update({ durationMs: v })}
            onCommit={endGesture}
          />
        )}

        {directional && (
          <label className="nd-field">
            <span className="nd-field__label">Direction</span>
            <select
              value={current.direction}
              onChange={(e) =>
                update({ direction: e.target.value as SlideTransition['direction'] })
              }
            >
              {(['left', 'right', 'up', 'down'] as const).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="nd-field nd-field--wide nd-field__label">
          Readers who have asked for reduced motion get a plain cut instead.
        </div>
      </div>
    </section>
  );
}
