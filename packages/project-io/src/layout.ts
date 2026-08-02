import { joinPath } from './fs';

/**
 * The on-disk shape of a `.nexdeck` project.
 *
 * A project is a folder of small, human-readable JSON files, not one large
 * blob. That is what makes autosave incremental (editing one slide rewrites one
 * file), diffs reviewable, and partial recovery possible when a single file is
 * damaged.
 */
export const PROJECT_DIR_SUFFIX = '.nexdeck';

export const PROJECT_FILE = 'project.json';
export const THEME_FILE = 'theme.json';
export const MANIFEST_FILE = 'manifest.json';

export const SLIDES_DIR = 'slides';
export const COMPONENTS_DIR = 'components';
export const ANIMATIONS_DIR = 'animations';
export const INTERACTIONS_DIR = 'interactions';
export const SCRIPTS_DIR = 'scripts';
export const DATA_DIR = 'data';
export const ASSETS_DIR = 'assets';
export const THUMBNAILS_DIR = 'thumbnails';
export const RECOVERY_DIR = 'recovery';

/** Directories created for every new project, so the layout is predictable. */
export const PROJECT_DIRECTORIES = [
  SLIDES_DIR,
  COMPONENTS_DIR,
  ANIMATIONS_DIR,
  INTERACTIONS_DIR,
  SCRIPTS_DIR,
  DATA_DIR,
  ASSETS_DIR,
  THUMBNAILS_DIR,
  RECOVERY_DIR,
] as const;

export function projectFilePath(root: string): string {
  return joinPath(root, PROJECT_FILE);
}

export function themeFilePath(root: string): string {
  return joinPath(root, THEME_FILE);
}

export function manifestFilePath(root: string): string {
  return joinPath(root, MANIFEST_FILE);
}

export function slidesDirPath(root: string): string {
  return joinPath(root, SLIDES_DIR);
}

export function componentsDirPath(root: string): string {
  return joinPath(root, COMPONENTS_DIR);
}

export function recoveryDirPath(root: string): string {
  return joinPath(root, RECOVERY_DIR);
}

/**
 * Slide file names carry the presentation position and a readable slug
 * (`003-demo.json`), which is what makes the folder browsable — but the
 * position is cosmetic. Identity is the `id` inside the file, so reordering
 * slides renames files without breaking a single reference.
 */
export function slideFileName(index: number, slug: string): string {
  return `${String(index + 1).padStart(3, '0')}-${slug || 'slide'}.json`;
}

export function slideFilePath(root: string, index: number, slug: string): string {
  return joinPath(slidesDirPath(root), slideFileName(index, slug));
}

export function componentFilePath(root: string, componentId: string): string {
  return joinPath(componentsDirPath(root), `${componentId}.json`);
}

/** Pretty-printed JSON with a trailing newline, so files stay diff-friendly. */
export function toJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
