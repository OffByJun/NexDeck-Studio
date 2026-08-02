import type { PresentationStep } from '@nexdeck/document-schema';
import { createId } from '@nexdeck/shared';
import { useActiveSlide, useEditorStore } from '../../app/store';

interface StepsBarProps {
  readonly msToPx: (ms: number) => number;
  readonly playheadMs: number;
}

/**
 * Presentation steps, shown as markers on the timeline.
 *
 * A step is a bookmark into the timeline, not a container of animation. That
 * separation is why re-timing an animation does not invalidate the steps and
 * why adding a step disturbs nothing: the step just records "settle here".
 *
 * Clicking a marker moves the playhead to it, so the canvas shows exactly what
 * the audience will see when the presenter reaches that click.
 */
export function StepsBar({ msToPx, playheadMs }: StepsBarProps): React.JSX.Element {
  const slide = useActiveSlide();
  const stepIndex = useEditorStore((s) => s.stepIndex);
  const setStepIndex = useEditorStore((s) => s.setStepIndex);
  const setPlayhead = useEditorStore((s) => s.setPlayhead);
  const setPlaying = useEditorStore((s) => s.setPlaying);
  const run = useEditorStore((s) => s.run);

  if (!slide) return <></>;
  const steps = slide.steps;

  const setSteps = (next: PresentationStep[]): void => {
    run({ type: 'step.setAll', payload: { slideId: slide.id, steps: next } } as never);
  };

  const addStepHere = (): void => {
    const time = Math.round(playheadMs);
    if (steps.some((s) => s.time === time)) return;
    setSteps([
      ...steps,
      {
        id: createId(),
        label: `Step ${steps.length + 1}`,
        time,
        autoAdvanceMs: null,
        notes: '',
      },
    ]);
  };

  const goToStep = (step: PresentationStep, index: number): void => {
    setPlaying(false);
    setPlayhead(step.time);
    setStepIndex(index);
  };

  return (
    <div className="nd-steps">
      <div className="nd-steps__head">
        <span>Steps</span>
        <button
          className="nd-button"
          onClick={addStepHere}
          title="Add a presentation step at the playhead — the presenter clicks to reach it"
        >
          + at playhead
        </button>
      </div>

      <div className="nd-steps__lane">
        {steps.length === 0 ? (
          <span className="nd-steps__hint">
            No steps: the whole slide plays on entry. Add steps to reveal it in stages, one click
            each.
          </span>
        ) : (
          steps.map((step, index) => (
            <div
              key={step.id}
              className={`nd-steps__marker${index === stepIndex ? ' is-current' : ''}`}
              style={{ left: msToPx(step.time) }}
              title={`${step.label} — ${step.time}ms. Click to preview, right-click to remove.`}
              onClick={() => goToStep(step, index)}
              onContextMenu={(e) => {
                e.preventDefault();
                setSteps(steps.filter((s) => s.id !== step.id));
              }}
            >
              <span className="nd-steps__index">{index + 1}</span>
            </div>
          ))
        )}
      </div>

      {steps[stepIndex] && (
        <div className="nd-steps__detail">
          <input
            value={steps[stepIndex]!.label}
            aria-label="Step label"
            onChange={(e) =>
              setSteps(steps.map((s, i) => (i === stepIndex ? { ...s, label: e.target.value } : s)))
            }
          />
          <input
            type="number"
            min={0}
            step={50}
            aria-label="Step time in milliseconds"
            value={steps[stepIndex]!.time}
            onChange={(e) =>
              setSteps(
                steps.map((s, i) =>
                  i === stepIndex ? { ...s, time: Math.max(0, Number(e.target.value)) } : s,
                ),
              )
            }
          />
          <label className="nd-steps__auto" title="Advance on its own after this many milliseconds">
            <input
              type="checkbox"
              checked={steps[stepIndex]!.autoAdvanceMs !== null}
              onChange={(e) =>
                setSteps(
                  steps.map((s, i) =>
                    i === stepIndex ? { ...s, autoAdvanceMs: e.target.checked ? 2000 : null } : s,
                  ),
                )
              }
            />
            auto
          </label>
          {steps[stepIndex]!.autoAdvanceMs !== null && (
            <input
              type="number"
              min={100}
              step={100}
              aria-label="Auto-advance delay"
              value={steps[stepIndex]!.autoAdvanceMs ?? 2000}
              onChange={(e) =>
                setSteps(
                  steps.map((s, i) =>
                    i === stepIndex ? { ...s, autoAdvanceMs: Number(e.target.value) } : s,
                  ),
                )
              }
            />
          )}
        </div>
      )}
    </div>
  );
}
