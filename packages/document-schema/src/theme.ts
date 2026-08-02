import { z } from 'zod';
import { easingSchema } from './animation';
import { shadowSchema, textStyleSchema } from './primitives';

/**
 * Design tokens.
 *
 * Tokens are the indirection that makes a whole-deck restyle a single edit:
 * nodes reference `{ $token: 'color.brand.primary' }` and the theme resolves it.
 * Token groups are flat maps with dotted keys so that a new group never needs a
 * schema change.
 */
export const themeSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    id: z.string().min(1),
    name: z.string().default('Default'),

    /** `color.brand.primary` -> CSS color, or `{ $ref }` to another color token. */
    colors: z.record(z.string(), z.string()).default({}),
    /** Named text styles, e.g. `heading.1`. */
    typography: z.record(z.string(), textStyleSchema).default({}),
    /** `spacing.md` -> px. */
    spacing: z.record(z.string(), z.number()).default({}),
    radius: z.record(z.string(), z.number()).default({}),
    shadows: z.record(z.string(), z.array(shadowSchema)).default({}),
    /** `motion.fast` -> duration in ms. */
    durations: z.record(z.string(), z.number()).default({}),
    easings: z.record(z.string(), easingSchema).default({}),
    /** Extra CSS custom properties emitted on the deck root. */
    cssVariables: z.record(z.string(), z.string()).default({}),

    /** Fonts this theme needs; ids point into the project asset manifest. */
    fontAssetIds: z.array(z.string()).default([]),

    metadata: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

export type ThemeData = z.infer<typeof themeSchema>;

/** A neutral, readable starting theme so a new project is never unstyled. */
export function createDefaultTheme(schemaVersion: number): ThemeData {
  return themeSchema.parse({
    schemaVersion,
    id: 'default',
    name: 'Default',
    colors: {
      'color.background': '#0f1115',
      'color.surface': '#181b22',
      'color.border': '#2a2f3a',
      'color.text.primary': '#f2f4f8',
      'color.text.secondary': '#a6adbb',
      'color.brand.primary': '#4f8cff',
      'color.brand.accent': '#ff8a5c',
    },
    typography: {
      'heading.1': { fontSize: 96, fontWeight: 700, lineHeight: 1.05, letterSpacing: -2 },
      'heading.2': { fontSize: 64, fontWeight: 700, lineHeight: 1.1, letterSpacing: -1 },
      'heading.3': { fontSize: 40, fontWeight: 600, lineHeight: 1.2 },
      'body.lg': { fontSize: 32, fontWeight: 400, lineHeight: 1.5 },
      'body.md': { fontSize: 24, fontWeight: 400, lineHeight: 1.5 },
      caption: { fontSize: 18, fontWeight: 400, lineHeight: 1.4 },
    },
    spacing: {
      'spacing.xs': 8,
      'spacing.sm': 16,
      'spacing.md': 32,
      'spacing.lg': 64,
      'spacing.xl': 128,
    },
    radius: { 'radius.sm': 8, 'radius.md': 16, 'radius.lg': 32, 'radius.full': 9999 },
    durations: { 'motion.fast': 180, 'motion.normal': 320, 'motion.slow': 640 },
    easings: {
      'motion.standard': 'ease-in-out',
      'motion.enter': 'ease-out',
      'motion.exit': 'ease-in',
    },
  });
}
