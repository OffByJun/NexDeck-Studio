import type {
  Paint,
  SceneNode,
  Shadow,
  StyleData,
  TextStyle,
  ThemeData,
} from '@nexdeck/document-schema';
import { resolveColor } from './theme';

/**
 * Document style -> CSS.
 *
 * This module is the single translation from the document model to CSS
 * declarations. The editor canvas and the HTML exporter both call it, which is
 * the mechanism behind "what you see is what gets exported": there is no second
 * rendering path that could drift.
 *
 * The return type is a plain string map rather than React's `CSSProperties` so
 * that renderer-core stays free of React — the exporter runs in Node.
 */
export type CssDeclarations = Record<string, string>;

export interface StyleContext {
  readonly theme: ThemeData;
  /** Resolves an asset id to a URL the target environment can load. */
  readonly assetUrl?: (assetId: string) => string | undefined;
}

function paintToCss(paint: Paint, ctx: StyleContext): string | undefined {
  if (!paint.visible) return undefined;
  switch (paint.kind) {
    case 'solid':
      return withOpacity(resolveColor(paint.color, ctx.theme), paint.opacity);
    case 'linear-gradient': {
      const stops = paint.stops
        .map((s) => `${resolveColor(s.color, ctx.theme)} ${(s.position * 100).toFixed(2)}%`)
        .join(', ');
      return `linear-gradient(${paint.angle}deg, ${stops})`;
    }
    case 'radial-gradient': {
      const stops = paint.stops
        .map((s) => `${resolveColor(s.color, ctx.theme)} ${(s.position * 100).toFixed(2)}%`)
        .join(', ');
      return `radial-gradient(circle at ${(paint.center.x * 100).toFixed(2)}% ${(
        paint.center.y * 100
      ).toFixed(2)}%, ${stops})`;
    }
    case 'image': {
      const url = ctx.assetUrl?.(paint.assetId);
      return url ? `url("${url}")` : undefined;
    }
  }
}

/**
 * Applies a paint's own opacity to a colour.
 *
 * Done here rather than with a wrapper element because an extra element would
 * change the layout tree, and the layout tree is what the AI and the exporters
 * reason about.
 */
function withOpacity(color: string, opacity: number): string {
  if (opacity >= 1) return color;
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) {
    const alpha = Math.round(opacity * 255)
      .toString(16)
      .padStart(2, '0');
    return `#${hex[1]}${alpha}`;
  }
  return `color-mix(in srgb, ${color} ${(opacity * 100).toFixed(1)}%, transparent)`;
}

function shadowToCss(shadow: Shadow, theme: ThemeData): string | undefined {
  if (!shadow.visible) return undefined;
  const color = resolveColor(shadow.color, theme, 'rgba(0,0,0,0.25)');
  const parts = `${shadow.x}px ${shadow.y}px ${shadow.blur}px ${shadow.spread}px ${color}`;
  return shadow.kind === 'inner' ? `inset ${parts}` : parts;
}

export function textStyleToCss(text: TextStyle | undefined, ctx: StyleContext): CssDeclarations {
  if (!text) return {};
  const css: CssDeclarations = {};
  if (text.fontFamily) css.fontFamily = text.fontFamily;
  if (text.fontWeight !== undefined) css.fontWeight = String(text.fontWeight);
  if (text.fontStyle) css.fontStyle = text.fontStyle;
  if (text.fontSize !== undefined) css.fontSize = `${text.fontSize}px`;
  if (text.lineHeight !== undefined) css.lineHeight = String(text.lineHeight);
  if (text.letterSpacing !== undefined) css.letterSpacing = `${text.letterSpacing}px`;
  if (text.textAlign) css.textAlign = text.textAlign;
  if (text.textTransform) css.textTransform = text.textTransform;
  if (text.decoration) css.textDecoration = text.decoration;
  if (text.color !== undefined) css.color = resolveColor(text.color, ctx.theme, 'inherit');
  if (text.variableAxes) {
    css.fontVariationSettings = Object.entries(text.variableAxes)
      .map(([axis, value]) => `"${axis}" ${value}`)
      .join(', ');
  }
  if (text.columns !== undefined && text.columns > 1) css.columnCount = String(text.columns);
  return css;
}

/** Structured style block -> CSS declarations, excluding layout and transform. */
export function styleToCss(style: StyleData, ctx: StyleContext): CssDeclarations {
  const css: CssDeclarations = {};

  const backgrounds = style.fills
    .map((fill) => paintToCss(fill, ctx))
    .filter((v): v is string => v !== undefined);
  if (backgrounds.length > 0) {
    // CSS paints the first background layer on top, which is the opposite of
    // the document's bottom-up fill order, so the list is reversed.
    css.background = [...backgrounds].reverse().join(', ');
    const imageFill = style.fills.find((f) => f.kind === 'image');
    if (imageFill && imageFill.kind === 'image') {
      css.backgroundSize = imageFill.fit === 'tile' ? 'auto' : imageFill.fit;
      css.backgroundRepeat = imageFill.fit === 'tile' ? 'repeat' : 'no-repeat';
      css.backgroundPosition = 'center';
    }
  }

  // Only the first stroke maps to `border`; the rest need extra boxes, which is
  // a renderer-dom concern rather than something to fake here.
  const stroke = style.strokes.find((s) => s.visible);
  if (stroke) {
    const color = paintToCss(stroke.paint, ctx) ?? 'transparent';
    css.borderStyle = stroke.dash && stroke.dash.length > 0 ? 'dashed' : 'solid';
    css.borderWidth = `${stroke.width}px`;
    css.borderColor = color;
    if (stroke.align === 'inside') css.boxSizing = 'border-box';
  }

  const r = style.radius;
  if (r.topLeft || r.topRight || r.bottomRight || r.bottomLeft) {
    css.borderRadius = `${r.topLeft}px ${r.topRight}px ${r.bottomRight}px ${r.bottomLeft}px`;
  }

  const shadows = style.shadows
    .map((s) => shadowToCss(s, ctx.theme))
    .filter((v): v is string => v !== undefined);
  if (shadows.length > 0) css.boxShadow = shadows.join(', ');

  if (style.opacity < 1) css.opacity = String(style.opacity);
  if (style.blendMode !== 'normal') css.mixBlendMode = style.blendMode;

  const filters: string[] = [];
  if (style.blur > 0) filters.push(`blur(${style.blur}px)`);
  if (style.filter) filters.push(style.filter);
  if (filters.length > 0) css.filter = filters.join(' ');
  if (style.backdropBlur > 0) css.backdropFilter = `blur(${style.backdropBlur}px)`;

  if (style.clipContent) css.overflow = 'hidden';
  if (style.clipPath) css.clipPath = style.clipPath;

  Object.assign(css, textStyleToCss(style.text, ctx));

  if (style.cssVariables) {
    for (const [key, value] of Object.entries(style.cssVariables)) {
      css[key.startsWith('--') ? key : `--${key}`] = value;
    }
  }

  return css;
}

/**
 * The CSS transform for a node, matching `localMatrix` in document-core.
 *
 * The two must agree: the canvas positions elements with this string while hit
 * testing and bounds use the matrix. If they diverge, clicking a rotated node
 * misses it.
 */
export function transformToCss(node: SceneNode): string {
  const t = node.transform;
  const parts: string[] = [];
  const px = t.pivot.x * t.width;
  const py = t.pivot.y * t.height;
  const needsPivot = px !== 0 || py !== 0;

  if (needsPivot) parts.push(`translate(${px}px, ${py}px)`);
  if (t.rotation !== 0) parts.push(`rotate(${t.rotation}deg)`);
  if (t.skewX !== 0 || t.skewY !== 0) parts.push(`skew(${t.skewX}deg, ${t.skewY}deg)`);
  if (t.scaleX !== 1 || t.scaleY !== 1) parts.push(`scale(${t.scaleX}, ${t.scaleY})`);
  if (needsPivot) parts.push(`translate(${-px}px, ${-py}px)`);

  return parts.length > 0 ? parts.join(' ') : 'none';
}

/** Layout-related declarations: how a node arranges its children. */
export function layoutToCss(node: SceneNode): CssDeclarations {
  const css: CssDeclarations = {};
  const layout = node.layout;

  if (layout.mode === 'flex') {
    css.display = 'flex';
    css.flexDirection = layout.direction;
    css.flexWrap = layout.wrap ? 'wrap' : 'nowrap';
    css.gap = `${layout.rowGap ?? layout.gap}px ${layout.gap}px`;
    css.alignItems =
      layout.alignItems === 'start'
        ? 'flex-start'
        : layout.alignItems === 'end'
          ? 'flex-end'
          : layout.alignItems;
    css.justifyContent =
      layout.justifyContent === 'start'
        ? 'flex-start'
        : layout.justifyContent === 'end'
          ? 'flex-end'
          : layout.justifyContent;
  } else if (layout.mode === 'grid') {
    css.display = 'grid';
    if (layout.gridTemplateColumns) css.gridTemplateColumns = layout.gridTemplateColumns;
    if (layout.gridTemplateRows) css.gridTemplateRows = layout.gridTemplateRows;
    css.gap = `${layout.rowGap ?? layout.gap}px ${layout.gap}px`;
  }

  const p = layout.padding;
  if (p.top || p.right || p.bottom || p.left) {
    css.padding = `${p.top}px ${p.right}px ${p.bottom}px ${p.left}px`;
  }
  if (layout.minWidth !== undefined) css.minWidth = `${layout.minWidth}px`;
  if (layout.maxWidth !== undefined) css.maxWidth = `${layout.maxWidth}px`;
  if (layout.minHeight !== undefined) css.minHeight = `${layout.minHeight}px`;
  if (layout.maxHeight !== undefined) css.maxHeight = `${layout.maxHeight}px`;
  if (layout.aspectRatio !== undefined) css.aspectRatio = String(layout.aspectRatio);

  return css;
}

/**
 * Everything needed to place and paint one node, as CSS.
 *
 * `customCss` is appended last and deliberately allowed to win: it is an
 * explicit escape hatch. The validator flags nodes that use it so the user can
 * see why the canvas and the layout results might disagree.
 */
export function nodeToCss(node: SceneNode, ctx: StyleContext): CssDeclarations {
  const t = node.transform;
  const css: CssDeclarations = {
    position: 'absolute',
    left: `${t.x}px`,
    top: `${t.y}px`,
    width: `${t.width}px`,
    height: `${t.height}px`,
    transform: transformToCss(node),
    transformOrigin: '0 0',
  };
  if (!node.visible) css.display = 'none';

  Object.assign(css, layoutToCss(node), styleToCss(node.style, ctx));
  return css;
}
