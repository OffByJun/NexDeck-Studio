import type { ColorRef, TextStyle, ThemeData } from '@nexdeck/document-schema';

/**
 * Token resolution.
 *
 * A document stores `{ $token: 'color.brand.primary' }` rather than a literal
 * colour, so changing the theme restyles the whole deck. Resolution happens
 * here, at render time, for the editor and the exporters alike — if the editor
 * resolved tokens at edit time, an exported deck could not be re-themed and the
 * two would drift.
 */

const MAX_TOKEN_HOPS = 8;

export function resolveColor(
  ref: ColorRef | undefined,
  theme: ThemeData,
  fallback = 'transparent',
): string {
  if (ref === undefined) return fallback;
  if (typeof ref === 'string') return ref;

  let key: string | undefined = ref.$token;
  // Tokens may alias other tokens; the hop limit stops a cycle in a hand-edited
  // theme from hanging the renderer.
  for (let hop = 0; hop < MAX_TOKEN_HOPS && key !== undefined; hop++) {
    const value: string | undefined = theme.colors[key];
    if (value === undefined) return fallback;
    if (!value.startsWith('$')) return value;
    key = value.slice(1);
  }
  return fallback;
}

export function resolveSpacing(theme: ThemeData, token: string, fallback = 0): number {
  return theme.spacing[token] ?? fallback;
}

export function resolveRadius(theme: ThemeData, token: string, fallback = 0): number {
  return theme.radius[token] ?? fallback;
}

/** Named text style from the theme, e.g. `heading.1`. */
export function resolveTypography(theme: ThemeData, token: string): TextStyle | undefined {
  return theme.typography[token];
}

/** CSS custom properties emitted on the deck root so custom CSS can use tokens. */
export function themeToCssVariables(theme: ThemeData): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const [key, value] of Object.entries(theme.colors)) {
    vars[`--${key.replace(/\./g, '-')}`] = value.startsWith('$')
      ? resolveColor({ $token: value.slice(1) }, theme)
      : value;
  }
  for (const [key, value] of Object.entries(theme.spacing)) {
    vars[`--${key.replace(/\./g, '-')}`] = `${value}px`;
  }
  for (const [key, value] of Object.entries(theme.radius)) {
    vars[`--${key.replace(/\./g, '-')}`] = `${value}px`;
  }
  for (const [key, value] of Object.entries(theme.durations)) {
    vars[`--${key.replace(/\./g, '-')}`] = `${value}ms`;
  }
  for (const [key, value] of Object.entries(theme.cssVariables)) {
    vars[key.startsWith('--') ? key : `--${key}`] = value;
  }
  return vars;
}
