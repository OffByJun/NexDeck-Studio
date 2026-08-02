import { createId, slugify } from '@nexdeck/shared';
import type { ComponentDefinition } from './component';
import { baseNodeSchema, type SceneNode } from './node';
import type { AssetManifest, ProjectData } from './project';
import { assetManifestSchema, projectSchema } from './project';
import { slideSchema, type SlideData } from './slide';
import { createDefaultTheme, type ThemeData } from './theme';
import { SCHEMA_VERSION } from './version';

/**
 * The whole project, in memory.
 *
 * This is a plain data aggregate with no methods and no framework types: it is
 * the single source of truth that the editor, the presentation runtime, the
 * exporters, the CLI and the AI tools all read. Anything that wants to change
 * it goes through the command system.
 */
export interface NexDeckDocument {
  readonly project: ProjectData;
  readonly theme: ThemeData;
  /** Keyed by slide id. Presentation order lives in `project.slideOrder`. */
  readonly slides: Readonly<Record<string, SlideData>>;
  readonly components: Readonly<Record<string, ComponentDefinition>>;
  readonly assets: AssetManifest;
}

/** Creates a bare node with all envelope defaults filled in. */
export function createNode(init: Partial<SceneNode> & { type: string }): SceneNode {
  return baseNodeSchema.parse({
    id: init.id ?? createId(),
    ...init,
  });
}

/**
 * Creates a slide with a single root frame sized to the viewport.
 *
 * The root frame is not optional: having exactly one root per slide means
 * "select all", z-ordering, group operations and the layout engine all have one
 * well-defined entry point, and export produces one container element.
 */
export function createSlide(init?: {
  id?: string;
  name?: string;
  viewport?: { width: number; height: number };
}): SlideData {
  const id = init?.id ?? createId();
  const name = init?.name ?? 'Untitled slide';
  const viewport = init?.viewport ?? { width: 1920, height: 1080 };
  const root = createNode({
    type: 'frame',
    name: 'Slide',
    parentId: null,
    transform: {
      x: 0,
      y: 0,
      width: viewport.width,
      height: viewport.height,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      skewX: 0,
      skewY: 0,
      pivot: { x: 0.5, y: 0.5 },
    },
  });

  return slideSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    id,
    name,
    slug: slugify(name, 'slide'),
    rootId: root.id,
    nodes: { [root.id]: root },
  });
}

/** Creates a new, valid, empty project containing one slide. */
export function createProject(init?: {
  name?: string;
  viewport?: { width: number; height: number };
  now?: number;
  appVersion?: string;
}): NexDeckDocument {
  const now = init?.now ?? Date.now();
  const viewport = init?.viewport ?? { width: 1920, height: 1080 };
  const firstSlide = createSlide({ name: 'Title', viewport });

  const project = projectSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    id: createId(),
    name: init?.name ?? 'Untitled presentation',
    slideOrder: [firstSlide.id],
    defaultViewport: viewport,
    themeId: 'default',
    createdAt: now,
    updatedAt: now,
    lastWrittenBy: init?.appVersion ?? '',
  } satisfies Partial<ProjectData>);

  const assets = assetManifestSchema.parse({ schemaVersion: SCHEMA_VERSION, assets: {} });

  return {
    project,
    theme: createDefaultTheme(SCHEMA_VERSION),
    slides: { [firstSlide.id]: firstSlide },
    components: {},
    assets,
  };
}
