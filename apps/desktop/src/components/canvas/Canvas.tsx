import { hitTest, selectionBounds, worldBounds } from '@nexdeck/document-core';
import type { SceneNode } from '@nexdeck/document-schema';
import {
  expandComponents,
  isInstanceChildId,
  parseInstanceChildId,
} from '@nexdeck/component-engine';
import { applyAnimation } from '@nexdeck/animation-core';
import { applyData } from '@nexdeck/data-core';
import { deriveLayout, isPositionManaged, isSizeManaged } from '@nexdeck/layout-engine';
import { resolveColor } from '@nexdeck/renderer-core';
import type { Rect } from '@nexdeck/shared';
import { clamp, rectsIntersect } from '@nexdeck/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAssetUrlResolver } from '../../app/asset-urls';
import { firePreview } from '../../app/interaction-preview';
import { measureContent } from '../../app/measure';
import { useActiveSlide, useEditorStore } from '../../app/store';
import { NodeView } from './NodeView';
import { computeSnap, snapToGrid, type SnapGuide } from './snapping';

/**
 * The editing canvas.
 *
 * Two invariants shape this component:
 *
 *  1. It never reads geometry out of the DOM. Positions, sizes and hit testing
 *     all come from the document through `document-core`, so what the canvas
 *     believes is exactly what will be saved and exported.
 *  2. It never mutates the document directly. Every drag, resize and rotation
 *     issues a command, which is why all of them are undoable for free and why
 *     an AI agent driving the same commands produces identical results.
 */

type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const HANDLES: { id: Handle; x: number; y: number; cursor: string }[] = [
  { id: 'nw', x: 0, y: 0, cursor: 'nwse-resize' },
  { id: 'n', x: 0.5, y: 0, cursor: 'ns-resize' },
  { id: 'ne', x: 1, y: 0, cursor: 'nesw-resize' },
  { id: 'e', x: 1, y: 0.5, cursor: 'ew-resize' },
  { id: 'se', x: 1, y: 1, cursor: 'nwse-resize' },
  { id: 's', x: 0.5, y: 1, cursor: 'ns-resize' },
  { id: 'sw', x: 0, y: 1, cursor: 'nesw-resize' },
  { id: 'w', x: 0, y: 0.5, cursor: 'ew-resize' },
];

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 8;
/** Snap strength in screen pixels; converted to slide units per zoom level. */
const SNAP_SCREEN_PX = 6;

interface View {
  zoom: number;
  x: number;
  y: number;
}

type Gesture =
  | { kind: 'none' }
  | { kind: 'pan'; startX: number; startY: number; originX: number; originY: number }
  | {
      kind: 'move';
      startSlide: { x: number; y: number };
      /** Position already committed, so each frame sends only the difference. */
      appliedX: number;
      appliedY: number;
      originalBounds: Rect;
    }
  | {
      kind: 'resize';
      handle: Handle;
      nodeId: string;
      original: { x: number; y: number; width: number; height: number };
      startSlide: { x: number; y: number };
    }
  | {
      kind: 'rotate';
      nodeId: string;
      center: { x: number; y: number };
      startAngle: number;
      originalRotation: number;
    }
  | { kind: 'marquee'; startSlide: { x: number; y: number }; current: { x: number; y: number } };

export function Canvas(): React.JSX.Element {
  const authoredSlide = useActiveSlide();
  const theme = useEditorStore((s) => s.document?.theme);
  const viewport = useEditorStore((s) => s.document?.project.defaultViewport);
  const settings = useEditorStore((s) => s.document?.project.settings);
  const selection = useEditorStore((s) => s.editor.selection);
  const editingNodeId = useEditorStore((s) => s.editor.editingNodeId);
  const run = useEditorStore((s) => s.run);
  const endGesture = useEditorStore((s) => s.endGesture);
  const pushToast = useEditorStore((s) => s.pushToast);
  const assetUrl = useAssetUrlResolver();

  const containerRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ zoom: 0.5, x: 80, y: 60 });
  const [gesture, setGesture] = useState<Gesture>({ kind: 'none' });
  const [guides, setGuides] = useState<readonly SnapGuide[]>([]);
  const [spaceHeld, setSpaceHeld] = useState(false);

  const size = viewport ?? { width: 1920, height: 1080 };

  /**
   * The slide the canvas draws and hit-tests against.
   *
   * `deriveLayout` returns a copy whose transforms carry the engine's computed
   * boxes. Commands still target the authored slide by id — the ids are the
   * same in both — so a drag writes to the document while the canvas keeps
   * showing what layout actually produced.
   */
  const components = useEditorStore((s) => s.document?.components);

  const playhead = useEditorStore((s) => s.playhead);

  const dataSources = useEditorStore((s) => s.document?.project.dataSources);
  const previewing = useEditorStore((s) => s.previewing);
  const previewHidden = useEditorStore((s) => s.previewHidden);

  const slide = useMemo(() => {
    if (!authoredSlide) return null;
    // Four derivations, in a fixed order. Data runs first because a repeater
    // decides how many nodes exist at all; instances must grow their children
    // before layout can size a container that hugs them; animation runs last
    // because a keyframe overrides the value layout produced.
    const withData = applyData(authoredSlide, dataSources ?? []).slide;
    const expanded = expandComponents(withData, components ?? {}).slide;
    const laidOut = deriveLayout(expanded, { viewport: size, measure: measureContent }).slide;
    const animated = applyAnimation(laidOut, playhead).slide;

    // Preview visibility overrides come last and live only here: hiding a
    // layer by clicking in preview must never reach the document.
    if (previewHidden.length === 0) return animated;
    const nodes = { ...animated.nodes };
    for (const id of previewHidden) {
      const node = nodes[id];
      if (node) nodes[id] = { ...node, visible: false };
    }
    return { ...animated, nodes };
  }, [authoredSlide, components, dataSources, size, playhead, previewHidden]);

  /* ---------------- view helpers ---------------- */

  const toSlide = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - view.x) / view.zoom,
        y: (clientY - rect.top - view.y) / view.zoom,
      };
    },
    [view],
  );

  const fitToScreen = useCallback(() => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const padding = 48;
    const zoom = Math.min(
      (rect.width - padding * 2) / size.width,
      (rect.height - padding * 2) / size.height,
    );
    const clamped = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
    setView({
      zoom: clamped,
      x: (rect.width - size.width * clamped) / 2,
      y: (rect.height - size.height * clamped) / 2,
    });
  }, [size.width, size.height]);

  useEffect(() => {
    fitToScreen();
  }, [fitToScreen]);

  useEffect(() => {
    const down = (e: KeyboardEvent): void => {
      if (e.code === 'Space') setSpaceHeld(true);
    };
    const up = (e: KeyboardEvent): void => {
      if (e.code === 'Space') setSpaceHeld(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  /**
   * Wheel handling.
   *
   * Registered manually as a non-passive listener because zooming has to call
   * `preventDefault` to stop the page from scrolling, and React's synthetic
   * wheel handler is passive.
   */
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;

    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();

      if (event.ctrlKey || event.metaKey) {
        setView((current) => {
          const factor = Math.exp(-event.deltaY * 0.002);
          const zoom = clamp(current.zoom * factor, MIN_ZOOM, MAX_ZOOM);
          // Keep the point under the cursor fixed while zooming.
          const cx = event.clientX - rect.left;
          const cy = event.clientY - rect.top;
          const ratio = zoom / current.zoom;
          return { zoom, x: cx - (cx - current.x) * ratio, y: cy - (cy - current.y) * ratio };
        });
      } else {
        setView((current) => ({
          ...current,
          x: current.x - event.deltaX,
          y: current.y - event.deltaY,
        }));
      }
    };

    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  /* ---------------- selection geometry ---------------- */

  const selectionBox = useMemo(
    () => (slide && selection.length > 0 ? selectionBounds(slide, selection) : undefined),
    [slide, selection],
  );

  const singleSelected: SceneNode | undefined = useMemo(
    () => (slide && selection.length === 1 ? slide.nodes[selection[0] as string] : undefined),
    [slide, selection],
  );

  /**
   * Resize handles are hidden when the engine owns the box.
   *
   * Showing a handle that cannot change anything is worse than showing none:
   * the user drags, nothing happens, and they conclude the app is broken. The
   * inspector's sizing controls are the honest way to change these.
   */
  const sizeIsManaged = useMemo(
    () =>
      authoredSlide !== null &&
      singleSelected !== undefined &&
      isSizeManaged(authoredSlide, singleSelected.id),
    [authoredSlide, singleSelected],
  );

  /* ---------------- pointer handling ---------------- */

  const beginPan = (event: React.PointerEvent): void => {
    event.currentTarget.setPointerCapture(event.pointerId);
    setGesture({
      kind: 'pan',
      startX: event.clientX,
      startY: event.clientY,
      originX: view.x,
      originY: view.y,
    });
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (!slide) return;

    // Middle button or space-drag always pans, whatever is under the cursor.
    if (event.button === 1 || spaceHeld) {
      beginPan(event);
      return;
    }
    if (event.button !== 0) return;

    const point = toSlide(event.clientX, event.clientY);
    const hit = hitTest(slide, point);
    event.currentTarget.setPointerCapture(event.pointerId);

    if (previewing && authoredSlide) {
      // Preview runs the same evaluator the exported deck runs; only the
      // performing of intents differs, which is what makes a working preview
      // evidence that the export will work.
      const store = useEditorStore.getState();
      const result = firePreview({
        slide: authoredSlide,
        eventType: 'click',
        nodeId: hit && hit.id !== slide.rootId ? hit.id : null,
        state: { vars: { ...store.previewVars } },
        overrides: { hidden: new Set(store.previewHidden) },
        stepIndex: store.stepIndex,
        slideIndex: store.document?.project.slideOrder.indexOf(authoredSlide.id) ?? 0,
      });
      if (result.handled) {
        store.setPreviewState(result.state.vars, [...result.overrides.hidden]);
        if (result.skipped.length > 0) {
          pushToast({
            kind: 'info',
            message: `Not run in preview: ${result.skipped.join(', ')}. Export the deck to try those.`,
          });
        }
        return;
      }
    }

    if (!hit || hit.id === slide.rootId) {
      if (!event.shiftKey) run({ type: 'selection.clear', payload: {} } as never, { silent: true });
      setGesture({ kind: 'marquee', startSlide: point, current: point });
      return;
    }

    // Clicking selects the outermost node under the cursor that is not already
    // part of the selection chain, so a click inside a group selects the group
    // and a second click reaches the child.
    const clicked = resolveClickTarget(hit, slide.rootId, selection, (id) => slide.nodes[id]);
    // Instance children exist only in the derived slide, so a click on one
    // selects the instance instead. Selecting an id the document does not
    // contain would be rejected by the command, which would read as a dead click.
    const targetId = isInstanceChildId(clicked)
      ? (parseInstanceChildId(clicked)?.instanceId ?? clicked)
      : clicked;

    const nextSelection = event.shiftKey
      ? selection.includes(targetId)
        ? selection.filter((id) => id !== targetId)
        : [...selection, targetId]
      : selection.includes(targetId)
        ? selection
        : [targetId];

    if (nextSelection !== selection) {
      run(
        { type: 'selection.set', payload: { slideId: slide.id, nodeIds: nextSelection } } as never,
        {
          silent: true,
        },
      );
    }

    // A node inside an auto-layout parent has its position decided by the
    // engine. Writing an authored x/y would be ignored and the node would snap
    // back, which reads as a bug — so the drag is refused with an explanation
    // instead of silently doing nothing.
    const managed = authoredSlide
      ? nextSelection.filter((id) => isPositionManaged(authoredSlide, id))
      : [];

    const animatedPosition = authoredSlide
      ? nextSelection.filter((id) =>
          (authoredSlide.timeline?.tracks ?? []).some(
            (t) =>
              t.enabled &&
              t.targetNodeId === id &&
              (t.propertyPath === 'transform.x' || t.propertyPath === 'transform.y'),
          ),
        )
      : [];
    if (animatedPosition.length > 0 && playhead > 0) {
      pushToast({
        kind: 'info',
        message:
          'This layer’s position is animated. Move the playhead to 0 to edit the authored position, or drag its keyframes on the timeline.',
      });
      return;
    }
    if (managed.length > 0) {
      pushToast({
        kind: 'info',
        message:
          managed.length === nextSelection.length
            ? 'This layer is positioned by its parent’s auto layout. Change the parent’s layout, or reorder the layer, to move it.'
            : 'Some of the selected layers are positioned by auto layout and were not moved.',
      });
      return;
    }

    const bounds = selectionBounds(slide, nextSelection);
    if (bounds) {
      setGesture({
        kind: 'move',
        startSlide: point,
        appliedX: 0,
        appliedY: 0,
        originalBounds: bounds,
      });
    }
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (!slide || gesture.kind === 'none') return;
    const point = toSlide(event.clientX, event.clientY);

    switch (gesture.kind) {
      case 'pan':
        setView((current) => ({
          ...current,
          x: gesture.originX + (event.clientX - gesture.startX),
          y: gesture.originY + (event.clientY - gesture.startY),
        }));
        return;

      case 'marquee':
        setGesture({ ...gesture, current: point });
        return;

      case 'move': {
        let dx = point.x - gesture.startSlide.x;
        let dy = point.y - gesture.startSlide.y;

        if (settings?.snapToGrid) {
          dx = snapToGrid(dx, settings.gridSize);
          dy = snapToGrid(dy, settings.gridSize);
        }

        if (settings?.smartGuides && !event.altKey) {
          const candidate: Rect = {
            x: gesture.originalBounds.x + dx,
            y: gesture.originalBounds.y + dy,
            width: gesture.originalBounds.width,
            height: gesture.originalBounds.height,
          };
          const snap = computeSnap(
            slide,
            candidate,
            new Set(selection),
            SNAP_SCREEN_PX / view.zoom,
            size,
          );
          dx += snap.dx;
          dy += snap.dy;
          setGuides(snap.guides);
        } else {
          setGuides([]);
        }

        const stepX = dx - gesture.appliedX;
        const stepY = dy - gesture.appliedY;
        if (stepX === 0 && stepY === 0) return;

        const ok = run(
          {
            type: 'node.move',
            payload: { slideId: slide.id, nodeIds: selection, dx: stepX, dy: stepY },
          } as never,
          { silent: true },
        );
        if (ok) setGesture({ ...gesture, appliedX: dx, appliedY: dy });
        return;
      }

      case 'resize': {
        const node = slide.nodes[gesture.nodeId];
        if (!node) return;
        const dx = point.x - gesture.startSlide.x;
        const dy = point.y - gesture.startSlide.y;
        const box = resizeBox(gesture.original, gesture.handle, dx, dy, {
          keepAspect: event.shiftKey,
          fromCenter: event.altKey,
        });

        run(
          {
            type: 'node.resize',
            payload: { slideId: slide.id, boxes: [{ nodeId: gesture.nodeId, ...box }] },
          } as never,
          { silent: true },
        );
        return;
      }

      case 'rotate': {
        const angle = Math.atan2(point.y - gesture.center.y, point.x - gesture.center.x);
        let degrees = gesture.originalRotation + ((angle - gesture.startAngle) * 180) / Math.PI;
        if (event.shiftKey) degrees = Math.round(degrees / 15) * 15;

        run(
          {
            type: 'node.rotate',
            payload: {
              slideId: slide.id,
              boxes: [{ nodeId: gesture.nodeId, rotation: degrees }],
            },
          } as never,
          { silent: true },
        );
        return;
      }
    }
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (gesture.kind === 'marquee' && slide) {
      const rect = normalizeRect(gesture.startSlide, gesture.current);
      // A marquee only picks up top-level nodes; dragging a box over a group
      // should select the group, not scatter its children into the selection.
      const hits = slide.nodes[slide.rootId]?.childIds.filter((id) => {
        const node = slide.nodes[id];
        if (!node || !node.visible || node.locked) return false;
        const bounds = worldBounds(slide, id);
        return bounds ? rectsIntersect(rect, bounds) : false;
      });
      if (hits && hits.length > 0) {
        run({
          type: 'selection.set',
          payload: { slideId: slide.id, nodeIds: hits, additive: event.shiftKey },
        } as never);
      }
    }

    if (gesture.kind === 'move' || gesture.kind === 'resize' || gesture.kind === 'rotate') {
      // Ends the merge run so the next drag becomes a separate undo step.
      endGesture();
    }

    setGuides([]);
    setGesture({ kind: 'none' });
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const onDoubleClick = (event: React.MouseEvent): void => {
    if (!slide) return;
    const point = toSlide(event.clientX, event.clientY);
    const hit = hitTest(slide, point);
    if (hit && hit.type === 'text') {
      run({ type: 'editor.setEditingNode', payload: { nodeId: hit.id } } as never, {
        silent: true,
      });
    }
  };

  const startResize = (handle: Handle) => (event: React.PointerEvent) => {
    if (!singleSelected) return;
    event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    setGesture({
      kind: 'resize',
      handle,
      nodeId: singleSelected.id,
      original: {
        x: singleSelected.transform.x,
        y: singleSelected.transform.y,
        width: singleSelected.transform.width,
        height: singleSelected.transform.height,
      },
      startSlide: toSlide(event.clientX, event.clientY),
    });
  };

  const startRotate = (event: React.PointerEvent): void => {
    if (!singleSelected || !selectionBox) return;
    event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    const point = toSlide(event.clientX, event.clientY);
    const center = {
      x: selectionBox.x + selectionBox.width / 2,
      y: selectionBox.y + selectionBox.height / 2,
    };
    setGesture({
      kind: 'rotate',
      nodeId: singleSelected.id,
      center,
      startAngle: Math.atan2(point.y - center.y, point.x - center.x),
      originalRotation: singleSelected.transform.rotation,
    });
  };

  /* ---------------- render ---------------- */

  if (!slide || !theme) {
    return <div className="nd-canvas" />;
  }

  const root = slide.nodes[slide.rootId];
  const background =
    slide.background.length > 0
      ? slide.background
          .map((paint) => (paint.kind === 'solid' ? resolveColor(paint.color, theme) : undefined))
          .find((c): c is string => c !== undefined)
      : (theme.colors['color.background'] ?? '#111');

  const cursor = gesture.kind === 'pan' ? 'grabbing' : spaceHeld ? 'grab' : 'default';

  return (
    <div className="nd-canvas" ref={containerRef}>
      <div
        className="nd-canvas__viewport"
        style={{ cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={onDoubleClick}
      >
        <div
          className="nd-canvas__stage"
          style={{
            width: size.width,
            height: size.height,
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
            background,
          }}
        >
          {root?.childIds.map((childId) => {
            const child = slide.nodes[childId];
            return child ? (
              <NodeView
                key={childId}
                node={child}
                slide={slide}
                theme={theme}
                editingNodeId={editingNodeId}
                assetUrl={assetUrl}
              />
            ) : null;
          })}
        </div>

        <SelectionOverlay
          view={view}
          selectionBox={selectionBox}
          showHandles={selection.length === 1 && gesture.kind !== 'marquee' && !sizeIsManaged}
          onResize={startResize}
          onRotate={startRotate}
          guides={guides}
          marquee={
            gesture.kind === 'marquee'
              ? normalizeRect(gesture.startSlide, gesture.current)
              : undefined
          }
          slideSize={size}
        />

        {editingNodeId && <InlineTextEditor view={view} nodeId={editingNodeId} />}
      </div>

      <div className="nd-canvas__hud">
        <button
          className="nd-button"
          onClick={() => setView((v) => ({ ...v, zoom: clamp(v.zoom / 1.2, MIN_ZOOM, MAX_ZOOM) }))}
          aria-label="Zoom out"
        >
          −
        </button>
        <span className="nd-canvas__zoom-value">{Math.round(view.zoom * 100)}%</span>
        <button
          className="nd-button"
          onClick={() => setView((v) => ({ ...v, zoom: clamp(v.zoom * 1.2, MIN_ZOOM, MAX_ZOOM) }))}
          aria-label="Zoom in"
        >
          +
        </button>
        <button className="nd-button" onClick={fitToScreen}>
          Fit
        </button>
        <button className="nd-button" onClick={() => setView({ zoom: 1, x: 40, y: 40 })}>
          100%
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Overlay
 * ------------------------------------------------------------------ */

function SelectionOverlay({
  view,
  selectionBox,
  showHandles,
  onResize,
  onRotate,
  guides,
  marquee,
  slideSize,
}: {
  view: View;
  selectionBox: Rect | undefined;
  showHandles: boolean;
  onResize: (handle: Handle) => (event: React.PointerEvent) => void;
  onRotate: (event: React.PointerEvent) => void;
  guides: readonly SnapGuide[];
  marquee: Rect | undefined;
  slideSize: { width: number; height: number };
}): React.JSX.Element {
  const toScreen = (x: number, y: number) => ({
    left: view.x + x * view.zoom,
    top: view.y + y * view.zoom,
  });

  return (
    <div className="nd-canvas__overlay">
      {guides.map((guide, i) => {
        const start = toScreen(
          guide.axis === 'x' ? guide.position : guide.from,
          guide.axis === 'x' ? guide.from : guide.position,
        );
        const length = (guide.to - guide.from) * view.zoom;
        return (
          <div
            key={`${guide.axis}-${guide.position}-${i}`}
            className="nd-canvas__guide"
            style={{
              left: start.left,
              top: start.top,
              width: guide.axis === 'x' ? 1 : length,
              height: guide.axis === 'x' ? length : 1,
            }}
          />
        );
      })}

      {marquee && (
        <div
          className="nd-canvas__marquee"
          style={{
            ...toScreen(marquee.x, marquee.y),
            width: marquee.width * view.zoom,
            height: marquee.height * view.zoom,
          }}
        />
      )}

      {selectionBox && (
        <>
          <div
            className="nd-canvas__selection"
            style={{
              ...toScreen(selectionBox.x, selectionBox.y),
              width: selectionBox.width * view.zoom,
              height: selectionBox.height * view.zoom,
            }}
          />
          {showHandles && (
            <>
              {HANDLES.map((handle) => (
                <div
                  key={handle.id}
                  className="nd-canvas__handle"
                  style={{
                    ...toScreen(
                      selectionBox.x + selectionBox.width * handle.x,
                      selectionBox.y + selectionBox.height * handle.y,
                    ),
                    cursor: handle.cursor,
                  }}
                  onPointerDown={onResize(handle.id)}
                />
              ))}
              <div
                className="nd-canvas__rotate-handle"
                title="Drag to rotate"
                style={toScreen(
                  selectionBox.x + selectionBox.width / 2,
                  selectionBox.y - 24 / view.zoom,
                )}
                onPointerDown={onRotate}
              />
            </>
          )}
        </>
      )}

      {/* Slide edge, drawn last so it sits above node content. */}
      <div
        style={{
          position: 'absolute',
          ...toScreen(0, 0),
          width: slideSize.width * view.zoom,
          height: slideSize.height * view.zoom,
          outline: '1px solid rgba(255,255,255,0.12)',
          pointerEvents: 'none',
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Inline text editing
 * ------------------------------------------------------------------ */

function InlineTextEditor({
  view,
  nodeId,
}: {
  view: View;
  nodeId: string;
}): React.JSX.Element | null {
  const slide = useActiveSlide();
  const theme = useEditorStore((s) => s.document?.theme);
  const run = useEditorStore((s) => s.run);
  const node = slide?.nodes[nodeId];
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, [nodeId]);

  if (!slide || !node || !theme) return null;
  const text = typeof node.props.text === 'string' ? node.props.text : '';

  const commit = (value: string): void => {
    if (value !== text) {
      run({
        type: 'node.update',
        payload: { slideId: slide.id, nodeIds: [nodeId], changes: { 'props.text': value } },
      } as never);
    }
  };

  return (
    <textarea
      ref={ref}
      className="nd-canvas__text-editor"
      defaultValue={text}
      style={{
        left: view.x + node.transform.x * view.zoom,
        top: view.y + node.transform.y * view.zoom,
        width: node.transform.width * view.zoom,
        height: node.transform.height * view.zoom,
        fontSize: (node.style.text?.fontSize ?? 24) * view.zoom,
        lineHeight: String(node.style.text?.lineHeight ?? 1.4),
        fontWeight: node.style.text?.fontWeight ?? 400,
        textAlign: node.style.text?.textAlign ?? 'left',
        color: theme.colors['color.text.primary'] ?? '#fff',
        pointerEvents: 'auto',
      }}
      onBlur={(e) => {
        commit(e.target.value);
        run({ type: 'editor.setEditingNode', payload: { nodeId: null } } as never, {
          silent: true,
        });
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.currentTarget.value = text;
          e.currentTarget.blur();
        }
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.currentTarget.blur();
      }}
    />
  );
}

/* ------------------------------------------------------------------ *
 * Geometry helpers
 * ------------------------------------------------------------------ */

function normalizeRect(a: { x: number; y: number }, b: { x: number; y: number }): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}

/**
 * Walks up from the hit node to the highest ancestor that is not already
 * selected, so clicking into a group selects the group first.
 */
function resolveClickTarget(
  hit: SceneNode,
  rootId: string,
  selection: readonly string[],
  getNode: (id: string) => SceneNode | undefined,
): string {
  const chain: SceneNode[] = [];
  let current: SceneNode | undefined = hit;
  while (current && current.id !== rootId) {
    chain.push(current);
    current = current.parentId ? getNode(current.parentId) : undefined;
  }
  // chain is innermost-first; the outermost is last.
  const outermost = chain[chain.length - 1];
  if (!outermost) return hit.id;
  // If the outermost container is already selected, drill one level in.
  if (selection.includes(outermost.id) && chain.length > 1) {
    const index = chain.findIndex((n) => selection.includes(n.id));
    return chain[Math.max(0, index - 1)]?.id ?? hit.id;
  }
  return outermost.id;
}

/** Applies a handle drag to a box, honouring aspect lock and centre-resize. */
function resizeBox(
  original: { x: number; y: number; width: number; height: number },
  handle: Handle,
  dx: number,
  dy: number,
  options: { keepAspect: boolean; fromCenter: boolean },
): { x: number; y: number; width: number; height: number } {
  let { x, y, width, height } = original;
  const ratio = original.height === 0 ? 1 : original.width / original.height;

  const movesLeft = handle.includes('w');
  const movesRight = handle.includes('e');
  const movesTop = handle.startsWith('n');
  const movesBottom = handle.startsWith('s');

  if (movesRight) width = original.width + dx;
  if (movesLeft) {
    width = original.width - dx;
    x = original.x + dx;
  }
  if (movesBottom) height = original.height + dy;
  if (movesTop) {
    height = original.height - dy;
    y = original.y + dy;
  }

  if (options.keepAspect && (movesLeft || movesRight) && (movesTop || movesBottom)) {
    // Drive height from width so a corner drag tracks the pointer horizontally.
    const nextHeight = width / ratio;
    if (movesTop) y = original.y + original.height - nextHeight;
    height = nextHeight;
  }

  if (options.fromCenter) {
    const cx = original.x + original.width / 2;
    const cy = original.y + original.height / 2;
    x = cx - width / 2;
    y = cy - height / 2;
  }

  // A negative size would flip the node; clamping is less surprising than a
  // mirror the user did not ask for.
  if (width < 1) {
    if (movesLeft) x = original.x + original.width - 1;
    width = 1;
  }
  if (height < 1) {
    if (movesTop) y = original.y + original.height - 1;
    height = 1;
  }

  return { x, y, width, height };
}
