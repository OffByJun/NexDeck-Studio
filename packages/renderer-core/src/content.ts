import type { SceneNode, ThemeData } from '@nexdeck/document-schema';
import type { CssDeclarations } from './style';

/**
 * A renderer-agnostic description of what goes *inside* a node's box.
 *
 * The editor renders these with React; the HTML exporter renders them to
 * strings. Neither owns the structure, which is the mechanism behind "what you
 * see is what exports" — before this existed, the two had their own copies of
 * "an ellipse is an `<svg>` with a `<ellipse>` in it", and any divergence would
 * only show up in an exported deck, which is the worst place to find it.
 *
 * Deliberately not a general virtual DOM: no events, no lifecycle, no keys.
 * Just enough to describe static content.
 */
export interface ElementDescriptor {
  readonly tag: string;
  readonly attrs?: Readonly<Record<string, string | number | boolean | undefined>>;
  readonly style?: CssDeclarations;
  /** Text content. Mutually exclusive with `children`. */
  readonly text?: string;
  readonly children?: readonly ElementDescriptor[];
}

export interface ContentContext {
  readonly theme: ThemeData;
  readonly assetUrl?: (assetId: string) => string | undefined;
  /** Suppresses a node's own text while it is being edited in place. */
  readonly hiddenTextNodeId?: string | null;
}

/**
 * Describes the content of one node.
 *
 * Returns an empty list for node types whose appearance is entirely carried by
 * their CSS box — a rectangle needs no inner element, and adding one would
 * double the element count of a typical slide for no visual gain.
 */
export function describeNodeContent(
  node: SceneNode,
  ctx: ContentContext,
): readonly ElementDescriptor[] {
  switch (node.type) {
    case 'text':
      return describeText(node, ctx);
    case 'shape':
      return describeShape(node);
    case 'line':
      return describeLine(node);
    case 'image':
      return describeImage(node, ctx);
    default:
      return [];
  }
}

function describeText(node: SceneNode, ctx: ContentContext): readonly ElementDescriptor[] {
  if (ctx.hiddenTextNodeId === node.id) return [];
  const text = typeof node.props.text === 'string' ? node.props.text : '';
  const verticalAlign = node.style.text?.verticalAlign ?? 'top';

  return [
    {
      tag: 'div',
      style: {
        position: 'absolute',
        inset: '0',
        display: 'flex',
        flexDirection: 'column',
        justifyContent:
          verticalAlign === 'middle'
            ? 'center'
            : verticalAlign === 'bottom'
              ? 'flex-end'
              : 'flex-start',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
        // Falls back to the theme rather than the browser default, so a new
        // text node is legible against the default background.
        ...(node.style.text?.color
          ? {}
          : { color: ctx.theme.colors['color.text.primary'] ?? '#ffffff' }),
      },
      text,
    },
  ];
}

function svgWrapper(node: SceneNode, children: readonly ElementDescriptor[]): ElementDescriptor {
  const { width, height } = node.transform;
  return {
    tag: 'svg',
    attrs: {
      width: '100%',
      height: '100%',
      viewBox: `0 0 ${Math.max(width, 1)} ${Math.max(height, 1)}`,
      preserveAspectRatio: 'none',
      xmlns: 'http://www.w3.org/2000/svg',
    },
    style: { position: 'absolute', inset: '0', color: 'inherit' },
    children,
  };
}

function describeShape(node: SceneNode): readonly ElementDescriptor[] {
  const shape = typeof node.props.shape === 'string' ? node.props.shape : 'rectangle';
  // A rectangle is the node's own CSS box; no inner element needed.
  if (shape === 'rectangle') return [];

  const { width, height } = node.transform;

  if (shape === 'ellipse') {
    return [
      svgWrapper(node, [
        {
          tag: 'ellipse',
          attrs: {
            cx: width / 2,
            cy: height / 2,
            rx: width / 2,
            ry: height / 2,
            fill: 'currentColor',
          },
        },
      ]),
    ];
  }

  if (shape === 'path' && typeof node.props.pathData === 'string') {
    return [
      svgWrapper(node, [{ tag: 'path', attrs: { d: node.props.pathData, fill: 'currentColor' } }]),
    ];
  }

  const points = typeof node.props.points === 'number' ? node.props.points : 5;
  const innerRatio = typeof node.props.innerRadius === 'number' ? node.props.innerRadius : 0.5;
  const cx = width / 2;
  const cy = height / 2;
  const count = shape === 'star' ? points * 2 : points;
  const vertices: string[] = [];

  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count - Math.PI / 2;
    const scale = shape === 'star' && i % 2 === 1 ? innerRatio : 1;
    vertices.push(
      `${(cx + Math.cos(angle) * (width / 2) * scale).toFixed(3)},${(
        cy +
        Math.sin(angle) * (height / 2) * scale
      ).toFixed(3)}`,
    );
  }

  return [
    svgWrapper(node, [
      { tag: 'polygon', attrs: { points: vertices.join(' '), fill: 'currentColor' } },
    ]),
  ];
}

function describeLine(node: SceneNode): readonly ElementDescriptor[] {
  const { width, height } = node.transform;
  const start = (node.props.start as { x: number; y: number } | undefined) ?? { x: 0, y: 0 };
  const end = (node.props.end as { x: number; y: number } | undefined) ?? { x: 1, y: 0 };
  const stroke = node.style.strokes[0];

  return [
    {
      ...svgWrapper(node, [
        {
          tag: 'line',
          attrs: {
            x1: start.x * width,
            y1: start.y * height,
            x2: end.x * width,
            y2: end.y * height,
            stroke: 'currentColor',
            'stroke-width': stroke?.width ?? 2,
            'stroke-linecap': 'round',
          },
        },
      ]),
      style: { position: 'absolute', inset: '0', overflow: 'visible', color: 'inherit' },
    },
  ];
}

function describeImage(node: SceneNode, ctx: ContentContext): readonly ElementDescriptor[] {
  const assetId = typeof node.props.assetId === 'string' ? node.props.assetId : '';
  const alt = typeof node.props.alt === 'string' ? node.props.alt : '';
  const fit = typeof node.props.fit === 'string' ? node.props.fit : 'cover';
  const url = assetId ? ctx.assetUrl?.(assetId) : undefined;

  if (!url) {
    // A labelled placeholder rather than a broken-image icon: the user needs to
    // know which image is gone and that the rest of the deck is intact.
    return [
      {
        tag: 'div',
        style: {
          position: 'absolute',
          inset: '0',
          display: 'grid',
          placeItems: 'center',
          border: '1px dashed rgba(255,255,255,0.25)',
          color: 'rgba(255,255,255,0.5)',
          fontSize: '12px',
          textAlign: 'center',
          padding: '8px',
        },
        text: assetId ? 'This image’s file is missing from the project.' : 'No image selected',
      },
    ];
  }

  return [
    {
      tag: 'img',
      attrs: { src: url, alt, draggable: false },
      style: {
        position: 'absolute',
        inset: '0',
        width: '100%',
        height: '100%',
        objectFit: fit,
        // Inherit the node's radius, or a rounded frame shows square corners.
        borderRadius: 'inherit',
      },
    },
  ];
}
