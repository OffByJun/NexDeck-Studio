import { z } from 'zod';

/* ------------------------------------------------------------------ *
 * Colors and paints
 * ------------------------------------------------------------------ */

/**
 * A color is either a literal CSS color string or a reference to a theme token.
 *
 * Keeping the token reference in the document (rather than resolving it at edit
 * time) is what makes "change the theme, the whole deck follows" work; the
 * resolution happens in renderer-core against the active theme.
 */
export const colorRefSchema = z.union([
  z.string().min(1),
  z.object({ $token: z.string().min(1) }).strict(),
]);
export type ColorRef = z.infer<typeof colorRefSchema>;

export const gradientStopSchema = z
  .object({
    /** 0..1 along the gradient axis. */
    position: z.number().min(0).max(1),
    color: colorRefSchema,
  })
  .strict();
export type GradientStop = z.infer<typeof gradientStopSchema>;

export const solidPaintSchema = z
  .object({
    kind: z.literal('solid'),
    color: colorRefSchema,
    opacity: z.number().min(0).max(1).default(1),
    visible: z.boolean().default(true),
  })
  .strict();

export const linearGradientPaintSchema = z
  .object({
    kind: z.literal('linear-gradient'),
    /** Degrees, 0 = to top, increasing clockwise (CSS convention). */
    angle: z.number().default(180),
    stops: z.array(gradientStopSchema).min(2),
    opacity: z.number().min(0).max(1).default(1),
    visible: z.boolean().default(true),
  })
  .strict();

export const radialGradientPaintSchema = z
  .object({
    kind: z.literal('radial-gradient'),
    /** Center in normalized node space (0..1). */
    center: z.object({ x: z.number(), y: z.number() }).strict().default({ x: 0.5, y: 0.5 }),
    radius: z.number().positive().default(0.5),
    stops: z.array(gradientStopSchema).min(2),
    opacity: z.number().min(0).max(1).default(1),
    visible: z.boolean().default(true),
  })
  .strict();

export const imageFitSchema = z.enum(['fill', 'contain', 'cover', 'none', 'scale-down', 'tile']);
export type ImageFit = z.infer<typeof imageFitSchema>;

export const imagePaintSchema = z
  .object({
    kind: z.literal('image'),
    /** Asset id, resolved through the project's asset manifest. */
    assetId: z.string().min(1),
    fit: imageFitSchema.default('cover'),
    opacity: z.number().min(0).max(1).default(1),
    visible: z.boolean().default(true),
  })
  .strict();

export const paintSchema = z.discriminatedUnion('kind', [
  solidPaintSchema,
  linearGradientPaintSchema,
  radialGradientPaintSchema,
  imagePaintSchema,
]);
export type Paint = z.infer<typeof paintSchema>;

/* ------------------------------------------------------------------ *
 * Transform
 * ------------------------------------------------------------------ */

/**
 * A node's own placement, in its parent's coordinate space, in project units
 * (one unit = one pixel at the project's `defaultViewport`).
 *
 * `width`/`height` are the *authored* size. When the layout engine owns the
 * size (auto layout, hug, fill) the authored value is kept as a fallback and
 * the computed value lives in the layout result, never written back here — that
 * separation is what makes the value-resolution order in the debugger honest.
 */
export const transformSchema = z
  .object({
    x: z.number().default(0),
    y: z.number().default(0),
    width: z.number().min(0).default(100),
    height: z.number().min(0).default(100),
    /** Degrees, clockwise. */
    rotation: z.number().default(0),
    scaleX: z.number().default(1),
    scaleY: z.number().default(1),
    skewX: z.number().default(0),
    skewY: z.number().default(0),
    /** Rotation/scale origin in normalized node space; {0.5,0.5} is the center. */
    pivot: z.object({ x: z.number(), y: z.number() }).strict().default({ x: 0.5, y: 0.5 }),
    /** Optional 3D extension; absent means "purely 2D", which renders cheaper. */
    z: z.number().optional(),
    rotationX: z.number().optional(),
    rotationY: z.number().optional(),
    perspective: z.number().positive().optional(),
  })
  .strict();
export type TransformData = z.infer<typeof transformSchema>;

export const DEFAULT_TRANSFORM: TransformData = transformSchema.parse({});

/* ------------------------------------------------------------------ *
 * Layout
 * ------------------------------------------------------------------ */

export const sizingModeSchema = z.enum(['fixed', 'hug', 'fill']);
export type SizingMode = z.infer<typeof sizingModeSchema>;

export const layoutModeSchema = z.enum(['absolute', 'flex', 'grid']);
export type LayoutMode = z.infer<typeof layoutModeSchema>;

export const spacingSchema = z
  .object({
    top: z.number().default(0),
    right: z.number().default(0),
    bottom: z.number().default(0),
    left: z.number().default(0),
  })
  .strict();
export type Spacing = z.infer<typeof spacingSchema>;

export const alignSchema = z.enum(['start', 'center', 'end', 'stretch', 'baseline']);
export const justifySchema = z.enum([
  'start',
  'center',
  'end',
  'space-between',
  'space-around',
  'space-evenly',
]);

/**
 * Constraints describe how a node reacts when its *parent* resizes, which is
 * what makes a deck authored at 1920x1080 survive an export at another aspect
 * ratio without every node being repositioned by hand.
 */
export const constraintSchema = z.enum(['start', 'center', 'end', 'stretch', 'scale']);

export const layoutSchema = z
  .object({
    /** How this node arranges its own children. */
    mode: layoutModeSchema.default('absolute'),
    direction: z.enum(['row', 'column']).default('row'),
    wrap: z.boolean().default(false),
    gap: z.number().min(0).default(0),
    rowGap: z.number().min(0).optional(),
    padding: spacingSchema.default({ top: 0, right: 0, bottom: 0, left: 0 }),
    alignItems: alignSchema.default('start'),
    justifyContent: justifySchema.default('start'),
    /** Grid track definitions, CSS grid-template syntax, used when mode === 'grid'. */
    gridTemplateColumns: z.string().optional(),
    gridTemplateRows: z.string().optional(),

    /** How this node sizes itself inside its parent. */
    widthMode: sizingModeSchema.default('fixed'),
    heightMode: sizingModeSchema.default('fixed'),
    minWidth: z.number().min(0).optional(),
    maxWidth: z.number().min(0).optional(),
    minHeight: z.number().min(0).optional(),
    maxHeight: z.number().min(0).optional(),
    aspectRatio: z.number().positive().optional(),
    /** Flex grow factor, only meaningful when the parent is a flex container. */
    grow: z.number().min(0).default(0),
    order: z.number().int().optional(),

    horizontalConstraint: constraintSchema.default('start'),
    verticalConstraint: constraintSchema.default('start'),
  })
  .strict();
export type LayoutData = z.infer<typeof layoutSchema>;

export const DEFAULT_LAYOUT: LayoutData = layoutSchema.parse({});

/* ------------------------------------------------------------------ *
 * Style
 * ------------------------------------------------------------------ */

export const strokeAlignSchema = z.enum(['inside', 'center', 'outside']);

export const strokeSchema = z
  .object({
    paint: paintSchema,
    width: z.number().min(0).default(1),
    align: strokeAlignSchema.default('inside'),
    dash: z.array(z.number().min(0)).optional(),
    visible: z.boolean().default(true),
  })
  .strict();
export type Stroke = z.infer<typeof strokeSchema>;

export const shadowSchema = z
  .object({
    kind: z.enum(['outer', 'inner']).default('outer'),
    x: z.number().default(0),
    y: z.number().default(4),
    blur: z.number().min(0).default(8),
    spread: z.number().default(0),
    color: colorRefSchema.default('rgba(0,0,0,0.25)'),
    visible: z.boolean().default(true),
  })
  .strict();
export type Shadow = z.infer<typeof shadowSchema>;

export const cornerRadiusSchema = z
  .object({
    topLeft: z.number().min(0).default(0),
    topRight: z.number().min(0).default(0),
    bottomRight: z.number().min(0).default(0),
    bottomLeft: z.number().min(0).default(0),
  })
  .strict();
export type CornerRadius = z.infer<typeof cornerRadiusSchema>;

export const blendModeSchema = z.enum([
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
]);
export type BlendMode = z.infer<typeof blendModeSchema>;

export const textStyleSchema = z
  .object({
    fontFamily: z.string().optional(),
    fontWeight: z.union([z.number().int().min(1).max(1000), z.string()]).optional(),
    fontStyle: z.enum(['normal', 'italic']).optional(),
    fontSize: z.number().positive().optional(),
    lineHeight: z.number().positive().optional(),
    letterSpacing: z.number().optional(),
    paragraphSpacing: z.number().min(0).optional(),
    textAlign: z.enum(['left', 'center', 'right', 'justify']).optional(),
    verticalAlign: z.enum(['top', 'middle', 'bottom']).optional(),
    textTransform: z.enum(['none', 'uppercase', 'lowercase', 'capitalize']).optional(),
    decoration: z.enum(['none', 'underline', 'line-through']).optional(),
    /** Overrides `style.fills` for glyphs; absent means "use the node fills". */
    color: colorRefSchema.optional(),
    /** Variable font axis values, e.g. `{ wght: 550, opsz: 32 }`. */
    variableAxes: z.record(z.string(), z.number()).optional(),
    /** Auto-shrink text until it fits the node box. */
    autoFit: z.boolean().optional(),
    columns: z.number().int().min(1).optional(),
  })
  .strict();
export type TextStyle = z.infer<typeof textStyleSchema>;

export const styleSchema = z
  .object({
    fills: z.array(paintSchema).default([]),
    strokes: z.array(strokeSchema).default([]),
    radius: cornerRadiusSchema.default({ topLeft: 0, topRight: 0, bottomRight: 0, bottomLeft: 0 }),
    shadows: z.array(shadowSchema).default([]),
    opacity: z.number().min(0).max(1).default(1),
    blendMode: blendModeSchema.default('normal'),
    blur: z.number().min(0).default(0),
    backdropBlur: z.number().min(0).default(0),
    /** Raw CSS `filter` value, applied after the structured effects above. */
    filter: z.string().optional(),
    clipContent: z.boolean().default(false),
    clipPath: z.string().optional(),
    text: textStyleSchema.optional(),
    /** CSS custom properties scoped to this node's subtree. */
    cssVariables: z.record(z.string(), z.string()).optional(),
    /**
     * Escape hatch for hand-written CSS. Applied last and flagged by the
     * validator, because it can defeat the layout engine and therefore the
     * layout results the AI and the exporters rely on.
     */
    customCss: z.string().optional(),
  })
  .strict();
export type StyleData = z.infer<typeof styleSchema>;

export const DEFAULT_STYLE: StyleData = styleSchema.parse({});
