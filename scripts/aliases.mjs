import { fileURLToPath } from 'node:url';

/**
 * The single registry of internal package entry points.
 *
 * This repo lives on an exFAT volume, where pnpm cannot create the symlinks it
 * normally uses to wire `workspace:*` dependencies together. Instead, every
 * `@nexdeck/*` package is consumed directly as TypeScript source through
 * bundler aliases (Vite, Vitest, electron-vite) and tsconfig `paths`.
 *
 * Consequences worth knowing:
 *  - There is no build step for internal packages; edits are picked up live.
 *  - `node_modules/@nexdeck/*` does not exist, so plain `node` cannot resolve
 *    these specifiers. Anything running outside a bundler must be bundled first.
 *  - Adding a package means adding it here AND to `tsconfig.json` paths.
 *
 * Moving the repo to an NTFS volume would let us switch back to real workspace
 * links; nothing else in the codebase depends on this arrangement.
 */
const PACKAGES = [
  'shared',
  'document-schema',
  'document-core',
  'command-system',
  'history',
  'project-io',
  'layout-engine',
  'component-engine',
  'animation-core',
  'interaction-core',
  'data-core',
  'renderer-core',
  'exporter-core',
  'ai-tools',
  'node-workspace',
  'ui',
];

/** Absolute path of the repo root. */
export const repoRoot = fileURLToPath(new URL('..', import.meta.url));

/** `{ '@nexdeck/shared': 'D:/.../packages/shared/src/index.ts', ... }` */
export function createAliases() {
  /** @type {Record<string, string>} */
  const aliases = {};
  for (const name of PACKAGES) {
    aliases[`@nexdeck/${name}`] = fileURLToPath(
      new URL(`../packages/${name}/src/index.ts`, import.meta.url),
    );
  }
  return aliases;
}

/**
 * Vite's array alias form.
 *
 * Subpath rules come first and are regular expressions, because Vite matches
 * aliases in order and a bare-string alias for `@nexdeck/foo` would otherwise
 * swallow `@nexdeck/foo/bar.js` and resolve it against the package's
 * index file. Subpaths are needed for the one case where a package's internals
 * are imported directly: the exporter inlines the animation runtime's source.
 */
export function createViteAliases() {
  const subpaths = PACKAGES.map((name) => ({
    find: new RegExp('^@nexdeck/' + name + '/'),
    replacement: fileURLToPath(new URL('../packages/' + name + '/src/', import.meta.url)),
  }));
  const exact = Object.entries(createAliases()).map(([find, replacement]) => ({
    find,
    replacement,
  }));
  return [...subpaths, ...exact];
}

export { PACKAGES };
