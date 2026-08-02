import { ANIMATION_PRESETS, timelineDuration } from '@nexdeck/animation-core';
import type { AnimationTrack, KeyframeData } from '@nexdeck/document-schema';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useActiveSlide, useEditorStore } from '../../app/store';
import { EasingEditor } from './EasingEditor';
import { StepsBar } from './StepsBar';

/**
 * The timeline.
 *
 * One row per animated property, keyframes as draggable diamonds, and a
 * playhead that is the single source of truth for what the canvas shows. There
 * is no separate "preview" mode: scrubbing, playing and sitting still are all
 * the same thing — the canvas renders the document sampled at `playhead`.
 *
 * Playback advances the playhead with rAF rather than handing the animation to
 * the browser. That costs a little performance and buys exactness: the frame
 * shown at 400ms while scrubbing is the same frame playback shows at 400ms, and
 * the same one the exported deck shows, because all three call one evaluator.
 */

const PIXELS_PER_SECOND = 120;
const MIN_VISIBLE_MS = 2000;
const ROW_HEIGHT = 24;
const LABEL_WIDTH = 200;

export function TimelinePanel(): React.JSX.Element {
  const slide = useActiveSlide();
  const selection = useEditorStore((s) => s.editor.selection);
  const playhead = useEditorStore((s) => s.playhead);
  const playing = useEditorStore((s) => s.playing);
  const setPlayhead = useEditorStore((s) => s.setPlayhead);
  const setPlaying = useEditorStore((s) => s.setPlaying);
  const run = useEditorStore((s) => s.run);
  const endGesture = useEditorStore((s) => s.endGesture);

  const trackAreaRef = useRef<HTMLDivElement>(null);
  const [scrubbing, setScrubbing] = useState(false);
  /** The keyframe whose easing the curve editor is showing. */
  const [selectedKey, setSelectedKey] = useState<{ trackId: string; keyframeId: string } | null>(
    null,
  );

  const timeline = slide?.timeline;
  const tracks = timeline?.tracks ?? [];
  const duration = Math.max(timeline ? timelineDuration(timeline) : 0, MIN_VISIBLE_MS);
  const msToPx = useCallback((ms: number) => (ms / 1000) * PIXELS_PER_SECOND, []);
  const pxToMs = useCallback((px: number) => (px / PIXELS_PER_SECOND) * 1000, []);

  /* ---------------- playback ---------------- */

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last = performance.now();

    const tick = (now: number): void => {
      const delta = now - last;
      last = now;
      const state = useEditorStore.getState();
      const next = state.playhead + delta;

      if (next >= duration && timeline?.loop === 'none') {
        // Stopping at the end rather than snapping back leaves the final frame
        // on screen, which is what the author wants to look at.
        state.setPlayhead(duration);
        state.setPlaying(false);
        return;
      }
      state.setPlayhead(next);
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, duration, timeline?.loop]);

  /* ---------------- scrubbing ---------------- */

  const timeAtClientX = useCallback(
    (clientX: number): number => {
      const rect = trackAreaRef.current?.getBoundingClientRect();
      if (!rect) return 0;
      return Math.max(0, pxToMs(clientX - rect.left + (trackAreaRef.current?.scrollLeft ?? 0)));
    },
    [pxToMs],
  );

  const onRulerPointerDown = (event: React.PointerEvent): void => {
    event.currentTarget.setPointerCapture(event.pointerId);
    setPlaying(false);
    setScrubbing(true);
    setPlayhead(timeAtClientX(event.clientX));
  };

  const onRulerPointerMove = (event: React.PointerEvent): void => {
    if (!scrubbing) return;
    setPlayhead(timeAtClientX(event.clientX));
  };

  const onRulerPointerUp = (event: React.PointerEvent): void => {
    setScrubbing(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  /* ---------------- editing ---------------- */

  const applyPreset = (presetId: string): void => {
    if (!slide || selection.length === 0) return;
    run({
      type: 'animation.applyPreset',
      payload: {
        slideId: slide.id,
        nodeIds: selection,
        presetId,
        startMs: Math.round(playhead),
        durationMs: 500,
        staggerMs: selection.length > 1 ? 150 : 0,
      },
    } as never);
  };

  const removeKeyframe = (track: AnimationTrack, keyframe: KeyframeData): void => {
    if (!slide) return;
    run({
      type: 'animation.removeKeyframe',
      payload: {
        slideId: slide.id,
        nodeId: track.targetNodeId,
        propertyPath: track.propertyPath,
        keyframeId: keyframe.id,
      },
    } as never);
  };

  const dragKeyframe =
    (track: AnimationTrack, keyframe: KeyframeData) =>
    (event: React.PointerEvent): void => {
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      setSelectedKey({ trackId: track.id, keyframeId: keyframe.id });

      const move = (moveEvent: PointerEvent): void => {
        if (!slide) return;
        run(
          {
            type: 'animation.moveKeyframe',
            payload: {
              slideId: slide.id,
              nodeId: track.targetNodeId,
              propertyPath: track.propertyPath,
              keyframeId: keyframe.id,
              time: Math.max(0, Math.round(timeAtClientX(moveEvent.clientX))),
            },
          } as never,
          { silent: true },
        );
      };

      const up = (): void => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        endGesture();
      };

      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    };

  /* ---------------- render ---------------- */

  if (!slide) {
    return (
      <div className="nd-panel">
        <div className="nd-panel__header">Timeline</div>
        <div className="nd-empty">No slide is open.</div>
      </div>
    );
  }

  const selectedTrack = selectedKey ? tracks.find((t) => t.id === selectedKey.trackId) : undefined;
  const selectedKeyframe = selectedTrack?.keyframes.find((k) => k.id === selectedKey?.keyframeId);
  const selectedEasing =
    selectedTrack && selectedKeyframe ? { track: selectedTrack, keyframe: selectedKeyframe } : null;

  const width = Math.max(msToPx(duration) + 120, 600);
  const ticks: number[] = [];
  for (let ms = 0; ms <= duration; ms += 250) ticks.push(ms);

  return (
    <div className="nd-panel nd-timeline">
      <div className="nd-panel__header">
        <span>Timeline</span>
        <div className="nd-timeline__controls">
          <button
            className="nd-button"
            onClick={() => {
              setPlaying(false);
              setPlayhead(0);
            }}
            title="Back to start"
          >
            ⏮
          </button>
          <button
            className="nd-button nd-button--active"
            onClick={() => setPlaying(!playing)}
            title={playing ? 'Pause' : 'Play'}
            disabled={tracks.length === 0}
          >
            {playing ? '❚❚' : '▶'}
          </button>
          <span className="nd-timeline__time">
            {(playhead / 1000).toFixed(2)}s / {(duration / 1000).toFixed(2)}s
          </span>

          <select
            className="nd-timeline__preset"
            value=""
            disabled={selection.length === 0}
            title={
              selection.length === 0
                ? 'Select a layer to animate it'
                : 'Apply an animation preset at the playhead'
            }
            onChange={(e) => {
              if (e.target.value) applyPreset(e.target.value);
              e.target.value = '';
            }}
          >
            <option value="">Add animation…</option>
            {(['entrance', 'emphasis', 'exit'] as const).map((group) => (
              <optgroup key={group} label={group}>
                {ANIMATION_PRESETS.filter((p) => p.group === group).map((preset) => (
                  <option key={preset.id} value={preset.id} title={preset.description}>
                    {preset.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
      </div>

      <div className="nd-timeline__body">
        <div className="nd-timeline__labels" style={{ width: LABEL_WIDTH }}>
          <div className="nd-timeline__label-head" />
          {tracks.map((track) => {
            const node = slide.nodes[track.targetNodeId];
            const selected = selection.includes(track.targetNodeId);
            return (
              <div
                key={track.id}
                className={`nd-timeline__label${selected ? ' is-selected' : ''}`}
                style={{ height: ROW_HEIGHT }}
                title={`${node?.name || track.targetNodeId} · ${track.propertyPath}`}
                onClick={() =>
                  run(
                    {
                      type: 'selection.set',
                      payload: { slideId: slide.id, nodeIds: [track.targetNodeId] },
                    } as never,
                    { silent: true },
                  )
                }
              >
                <span className="nd-timeline__label-node">{node?.name || '(layer)'}</span>
                <span className="nd-timeline__label-prop">{track.propertyPath}</span>
              </div>
            );
          })}
        </div>

        <div className="nd-timeline__tracks" ref={trackAreaRef}>
          <div style={{ width, position: 'relative' }}>
            <div
              className="nd-timeline__ruler"
              onPointerDown={onRulerPointerDown}
              onPointerMove={onRulerPointerMove}
              onPointerUp={onRulerPointerUp}
              onPointerCancel={onRulerPointerUp}
            >
              {ticks.map((ms) => (
                <div
                  key={ms}
                  className={`nd-timeline__tick${ms % 1000 === 0 ? ' is-major' : ''}`}
                  style={{ left: msToPx(ms) }}
                >
                  {ms % 1000 === 0 && <span>{ms / 1000}s</span>}
                </div>
              ))}
            </div>

            {tracks.map((track) => (
              <div key={track.id} className="nd-timeline__row" style={{ height: ROW_HEIGHT }}>
                {track.keyframes.length > 1 && (
                  <div
                    className="nd-timeline__span"
                    style={{
                      left: msToPx(track.keyframes[0]!.time),
                      width: msToPx(
                        track.keyframes[track.keyframes.length - 1]!.time -
                          track.keyframes[0]!.time,
                      ),
                    }}
                  />
                )}
                {track.keyframes.map((keyframe) => (
                  <div
                    key={keyframe.id}
                    className={`nd-timeline__key${
                      selectedKey?.keyframeId === keyframe.id ? ' is-selected' : ''
                    }`}
                    style={{ left: msToPx(keyframe.time) }}
                    title={`${keyframe.time}ms — drag to move, right-click to delete`}
                    onPointerDown={dragKeyframe(track, keyframe)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      removeKeyframe(track, keyframe);
                    }}
                  />
                ))}
              </div>
            ))}

            {tracks.length === 0 && (
              <div className="nd-empty" style={{ paddingLeft: 12 }}>
                Nothing is animated on this slide. Select a layer and choose an animation above —
                presets become ordinary keyframes you can then edit here.
              </div>
            )}

            <div className="nd-timeline__playhead" style={{ left: msToPx(playhead) }} />
          </div>
        </div>

        <div className="nd-timeline__side">
          <StepsBar msToPx={msToPx} playheadMs={playhead} />
          {selectedEasing ? (
            <EasingEditor
              value={selectedEasing.keyframe.easing}
              onChange={(easing) =>
                run(
                  {
                    type: 'animation.setKeyframe',
                    payload: {
                      slideId: slide.id,
                      nodeId: selectedEasing.track.targetNodeId,
                      propertyPath: selectedEasing.track.propertyPath,
                      time: selectedEasing.keyframe.time,
                      value: selectedEasing.keyframe.value,
                      easing,
                      mergeKey: `easing:${selectedEasing.keyframe.id}`,
                    },
                  } as never,
                  { silent: true },
                )
              }
              onCommit={endGesture}
            />
          ) : (
            <div className="nd-empty" style={{ padding: 8 }}>
              Select a keyframe to shape its easing.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
