import type { LayoutData, SceneNode, SlideData } from '@nexdeck/document-schema';
import { clamp } from '@nexdeck/shared';
import { parseTrackList, resolveTracks } from './tracks';
import type { LayoutMap, LayoutOptions, LayoutResult } from './types';

/**
 * The layout engine.
 *
 * Computes a box for every node on a slide, in two passes per container:
 * measure the children, then arrange them. It is a pure function of the slide
 * plus an injected content measurer — no DOM, no caching, no mutation — so the
 * editor, the exporter and the tests all get identical answers.
 *
 * Scope is deliberate. `absolute` (the default) leaves everything where the
 * user put it; `flex` and `grid` are implemented to the level a presentation
 * needs. This is not a CSS-compliant layout engine and does not try to be:
 * anything beyond the subset degrades to the authored transform rather than
 * guessing, because a wrong box is worse than an unopinionated one.
 */

interface Size {
  width: number;
  height: number;
}

interface Constraints {
  /** Space the parent is offering, used by `fill` and percentage sizing. */
  readonly availableWidth: number;
  readonly availableHeight: number;
}

export function computeLayout(slide: SlideData, options: LayoutOptions): LayoutMap {
  const results = new Map<string, LayoutResult>();
  const root = slide.nodes[slide.rootId];
  if (!root) return results;

  // The root frame is the slide surface; its own transform is not negotiable.
  results.set(root.id, {
    x: 0,
    y: 0,
    width: options.viewport.width,
    height: options.viewport.height,
    computed: false,
  });

  arrangeChildren(slide, root, options, results, {
    width: options.viewport.width,
    height: options.viewport.height,
  });

  return results;
}

/* ------------------------------------------------------------------ *
 * Measure
 * ------------------------------------------------------------------ */

function contentBoxOf(node: SceneNode, size: Size): Size {
  const p = node.layout.padding;
  return {
    width: Math.max(0, size.width - p.left - p.right),
    height: Math.max(0, size.height - p.top - p.bottom),
  };
}

/**
 * The size a node wants, before its parent has a say.
 *
 * `fill` resolves against the offered space; `hug` recurses into the children;
 * `fixed` uses the authored transform. Min/max and aspect ratio are applied
 * last, so a clamp always wins over the mode that produced the value.
 */
function measureNode(
  slide: SlideData,
  node: SceneNode,
  options: LayoutOptions,
  constraints: Constraints,
): { size: Size; reason: LayoutResult['reason'] } {
  const layout = node.layout;
  let reason: LayoutResult['reason'];

  let width: number;
  if (layout.widthMode === 'fill') {
    width = constraints.availableWidth;
    reason = 'fill';
  } else if (layout.widthMode === 'hug') {
    width = intrinsicSize(slide, node, options, constraints).width;
    reason = 'hug';
  } else {
    width = node.transform.width;
  }

  let height: number;
  if (layout.heightMode === 'fill') {
    height = constraints.availableHeight;
    reason ??= 'fill';
  } else if (layout.heightMode === 'hug') {
    height = intrinsicSize(slide, node, options, { ...constraints, availableWidth: width }).height;
    reason ??= 'hug';
  } else {
    height = node.transform.height;
  }

  if (layout.aspectRatio !== undefined && layout.aspectRatio > 0) {
    // Width wins: it is the axis a slide is usually constrained on.
    height = width / layout.aspectRatio;
    reason = 'aspect';
  }

  const clamped = applyBounds(layout, { width, height });
  if (clamped.width !== width || clamped.height !== height) reason = 'clamp';

  return { size: clamped, reason };
}

function applyBounds(layout: LayoutData, size: Size): Size {
  return {
    width: clamp(size.width, layout.minWidth ?? 0, layout.maxWidth ?? Number.POSITIVE_INFINITY),
    height: clamp(size.height, layout.minHeight ?? 0, layout.maxHeight ?? Number.POSITIVE_INFINITY),
  };
}

/** The size a node needs to contain its own content. */
function intrinsicSize(
  slide: SlideData,
  node: SceneNode,
  options: LayoutOptions,
  constraints: Constraints,
): Size {
  const p = node.layout.padding;
  const children = node.childIds
    .map((id) => slide.nodes[id])
    .filter((c): c is SceneNode => c !== undefined && c.visible);

  if (children.length === 0) {
    // A leaf hugs its content. Without a measurer (headless export, tests) the
    // authored size is the honest answer rather than a guess.
    const measured = options.measure?.(node, {
      maxWidth: constraints.availableWidth,
      maxHeight: constraints.availableHeight,
    });
    return {
      width: (measured?.width ?? node.transform.width) + p.left + p.right,
      height: (measured?.height ?? node.transform.height) + p.top + p.bottom,
    };
  }

  const inner: Constraints = {
    availableWidth: Math.max(0, constraints.availableWidth - p.left - p.right),
    availableHeight: Math.max(0, constraints.availableHeight - p.top - p.bottom),
  };
  const sizes = children.map((child) => measureNode(slide, child, options, inner).size);
  const gap = node.layout.gap;
  const rowGap = node.layout.rowGap ?? gap;

  if (node.layout.mode === 'flex') {
    const isRow = node.layout.direction === 'row';
    const along = sizes.reduce((sum, s) => sum + (isRow ? s.width : s.height), 0);
    const gaps = (isRow ? gap : rowGap) * Math.max(0, sizes.length - 1);
    const across = sizes.reduce((max, s) => Math.max(max, isRow ? s.height : s.width), 0);
    return isRow
      ? { width: along + gaps + p.left + p.right, height: across + p.top + p.bottom }
      : { width: across + p.left + p.right, height: along + gaps + p.top + p.bottom };
  }

  if (node.layout.mode === 'grid') {
    const columns = parseTrackList(node.layout.gridTemplateColumns, inner.availableWidth);
    const columnCount = Math.max(1, columns.length);
    const rowCount = Math.ceil(children.length / columnCount);
    const columnWidth = sizes.reduce((max, s) => Math.max(max, s.width), 0);
    const rowHeight = sizes.reduce((max, s) => Math.max(max, s.height), 0);
    return {
      width: columnWidth * columnCount + gap * (columnCount - 1) + p.left + p.right,
      height: rowHeight * rowCount + rowGap * (rowCount - 1) + p.top + p.bottom,
    };
  }

  // Absolute: hug the extent of where the children actually sit.
  let right = 0;
  let bottom = 0;
  children.forEach((child, i) => {
    const size = sizes[i] as Size;
    right = Math.max(right, child.transform.x + size.width);
    bottom = Math.max(bottom, child.transform.y + size.height);
  });
  return { width: right + p.left + p.right, height: bottom + p.top + p.bottom };
}

/* ------------------------------------------------------------------ *
 * Arrange
 * ------------------------------------------------------------------ */

function arrangeChildren(
  slide: SlideData,
  parent: SceneNode,
  options: LayoutOptions,
  results: Map<string, LayoutResult>,
  parentSize: Size,
): void {
  const children = parent.childIds
    .map((id) => slide.nodes[id])
    .filter((c): c is SceneNode => c !== undefined);
  if (children.length === 0) return;

  const content = contentBoxOf(parent, parentSize);
  const p = parent.layout.padding;
  const constraints: Constraints = {
    availableWidth: content.width,
    availableHeight: content.height,
  };

  switch (parent.layout.mode) {
    case 'flex':
      arrangeFlex(slide, parent, children, options, results, content, { x: p.left, y: p.top });
      break;
    case 'grid':
      arrangeGrid(slide, parent, children, options, results, content, { x: p.left, y: p.top });
      break;
    default:
      for (const child of children) {
        const measured = measureNode(slide, child, options, constraints);
        place(slide, child, options, results, {
          x: child.transform.x,
          y: child.transform.y,
          width: measured.size.width,
          height: measured.size.height,
          computed:
            child.layout.widthMode !== 'fixed' ||
            child.layout.heightMode !== 'fixed' ||
            child.layout.aspectRatio !== undefined,
          ...(measured.reason !== undefined ? { reason: measured.reason } : {}),
        });
      }
  }
}

function arrangeFlex(
  slide: SlideData,
  parent: SceneNode,
  children: readonly SceneNode[],
  options: LayoutOptions,
  results: Map<string, LayoutResult>,
  content: Size,
  origin: { x: number; y: number },
): void {
  const layout = parent.layout;
  const isRow = layout.direction === 'row';
  const gap = isRow ? layout.gap : (layout.rowGap ?? layout.gap);
  const mainTotal = isRow ? content.width : content.height;
  const crossTotal = isRow ? content.height : content.width;

  const constraints: Constraints = {
    availableWidth: content.width,
    availableHeight: content.height,
  };
  const sizes = children.map((child) => measureNode(slide, child, options, constraints));

  // `fill` along the main axis behaves as grow, which is what a user means by
  // "this card should take the remaining width".
  const growth = children.map((child) => {
    const fillsMain = isRow
      ? child.layout.widthMode === 'fill'
      : child.layout.heightMode === 'fill';
    return child.layout.grow > 0 ? child.layout.grow : fillsMain ? 1 : 0;
  });

  const baseMain = sizes.map((s, i) =>
    growth[i] === 0 ? (isRow ? s.size.width : s.size.height) : 0,
  );
  const usedGaps = gap * Math.max(0, children.length - 1);
  const growTotal = growth.reduce((a, b) => a + b, 0);
  const leftover = Math.max(0, mainTotal - baseMain.reduce((a, b) => a + b, 0) - usedGaps);

  const mainSizes = children.map((_, i) =>
    growTotal > 0 && (growth[i] as number) > 0
      ? (leftover * (growth[i] as number)) / growTotal
      : (baseMain[i] as number),
  );

  const consumed = mainSizes.reduce((a, b) => a + b, 0) + usedGaps;
  const free = Math.max(0, mainTotal - consumed);

  let cursor = origin[isRow ? 'x' : 'y'];
  let between = gap;
  switch (layout.justifyContent) {
    case 'center':
      cursor += free / 2;
      break;
    case 'end':
      cursor += free;
      break;
    case 'space-between':
      if (children.length > 1) between = gap + free / (children.length - 1);
      break;
    case 'space-around':
      between = gap + free / children.length;
      cursor += between / 2 - gap / 2;
      break;
    case 'space-evenly':
      between = gap + free / (children.length + 1);
      cursor += between - gap;
      break;
    default:
      break;
  }

  children.forEach((child, i) => {
    const measured = sizes[i] as { size: Size; reason: LayoutResult['reason'] };
    const main = mainSizes[i] as number;

    const fillsCross = isRow
      ? child.layout.heightMode === 'fill'
      : child.layout.widthMode === 'fill';
    const stretch = layout.alignItems === 'stretch' || fillsCross;
    const cross = stretch ? crossTotal : isRow ? measured.size.height : measured.size.width;

    let crossOffset = origin[isRow ? 'y' : 'x'];
    if (!stretch) {
      if (layout.alignItems === 'center') crossOffset += (crossTotal - cross) / 2;
      else if (layout.alignItems === 'end') crossOffset += crossTotal - cross;
    }

    // Grow and stretch both hand a child a size it did not ask for, so the
    // child's own min/max still has to be honoured afterwards. This is a single
    // clamping pass, not CSS's iterative redistribution: a clamped child keeps
    // its bounds and the freed space is simply left unused, which is visible
    // and predictable rather than subtly redistributed.
    const bounded = applyBounds(child.layout, {
      width: isRow ? main : cross,
      height: isRow ? cross : main,
    });

    place(slide, child, options, results, {
      x: isRow ? cursor : crossOffset,
      y: isRow ? crossOffset : cursor,
      width: bounded.width,
      height: bounded.height,
      computed: true,
      reason: 'flex',
    });

    cursor += main + between;
  });
}

function arrangeGrid(
  slide: SlideData,
  parent: SceneNode,
  children: readonly SceneNode[],
  options: LayoutOptions,
  results: Map<string, LayoutResult>,
  content: Size,
  origin: { x: number; y: number },
): void {
  const layout = parent.layout;
  const gap = layout.gap;
  const rowGap = layout.rowGap ?? gap;

  const constraints: Constraints = {
    availableWidth: content.width,
    availableHeight: content.height,
  };
  const sizes = children.map((child) => measureNode(slide, child, options, constraints));

  const declaredColumns = parseTrackList(layout.gridTemplateColumns, content.width);
  const columns =
    declaredColumns.length > 0
      ? declaredColumns
      : // No template: one column per child on a single row is rarely useful, so
        // fall back to a square-ish grid, which is what "just lay these out"
        // usually means.
        Array.from({ length: Math.ceil(Math.sqrt(children.length)) }, () => ({
          kind: 'fraction' as const,
          value: 1,
        }));

  const columnCount = columns.length;
  const rowCount = Math.ceil(children.length / columnCount);

  const autoColumnSizes = columns.map((_, c) => {
    let max = 0;
    for (let i = c; i < children.length; i += columnCount)
      max = Math.max(max, sizes[i]?.size.width ?? 0);
    return max;
  });
  const columnSizes = resolveTracks(columns, content.width, gap, autoColumnSizes);

  const declaredRows = parseTrackList(layout.gridTemplateRows, content.height);
  const rowTracks =
    declaredRows.length > 0
      ? declaredRows
      : Array.from({ length: rowCount }, () => ({ kind: 'auto' as const, value: 0 }));
  const autoRowSizes = rowTracks.map((_, r) => {
    let max = 0;
    for (let c = 0; c < columnCount; c++) {
      const index = r * columnCount + c;
      if (index < children.length) max = Math.max(max, sizes[index]?.size.height ?? 0);
    }
    return max;
  });
  const rowSizes = resolveTracks(rowTracks, content.height, rowGap, autoRowSizes);

  children.forEach((child, index) => {
    const column = index % columnCount;
    const row = Math.floor(index / columnCount);

    let x = origin.x;
    for (let c = 0; c < column; c++) x += (columnSizes[c] ?? 0) + gap;
    let y = origin.y;
    for (let r = 0; r < row; r++) y += (rowSizes[r] ?? 0) + rowGap;

    const bounded = applyBounds(child.layout, {
      width: columnSizes[column] ?? sizes[index]?.size.width ?? 0,
      height: rowSizes[row] ?? sizes[index]?.size.height ?? 0,
    });

    place(slide, child, options, results, {
      x,
      y,
      width: bounded.width,
      height: bounded.height,
      computed: true,
      reason: 'grid',
    });
  });
}

/** Records a node's box and lays out its own children inside it. */
function place(
  slide: SlideData,
  node: SceneNode,
  options: LayoutOptions,
  results: Map<string, LayoutResult>,
  box: LayoutResult,
): void {
  results.set(node.id, box);
  arrangeChildren(slide, node, options, results, { width: box.width, height: box.height });
}
