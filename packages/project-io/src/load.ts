import type {
  AssetManifest,
  ComponentDefinition,
  NexDeckDocument,
  ProjectData,
  SlideData,
  ThemeData,
} from '@nexdeck/document-schema';
import {
  assetManifestSchema,
  componentDefinitionSchema,
  createDefaultTheme,
  migrateRecord,
  projectSchema,
  SCHEMA_VERSION,
  slideSchema,
  themeSchema,
  validateDocument,
  type ValidationIssue,
} from '@nexdeck/document-schema';
import { fail, ok, type Result } from '@nexdeck/shared';
import type { FileSystemAdapter } from './fs';
import { joinPath } from './fs';
import {
  componentsDirPath,
  manifestFilePath,
  projectFilePath,
  slidesDirPath,
  themeFilePath,
} from './layout';

export interface LoadReport {
  readonly document: NexDeckDocument;
  /** True when at least one file was migrated and should be rewritten. */
  readonly migrated: boolean;
  readonly migrationSteps: readonly string[];
  /**
   * Non-fatal problems: a slide that failed to parse, a component that is gone.
   *
   * A single damaged file must not make the whole project unopenable — the user
   * needs to get at the other 99 slides — so recoverable damage is reported
   * rather than thrown.
   */
  readonly issues: readonly ValidationIssue[];
}

async function readJson(fs: FileSystemAdapter, path: string): Promise<Result<unknown>> {
  try {
    const text = await fs.readTextFile(path);
    return ok(JSON.parse(text) as unknown);
  } catch (cause) {
    return fail('IO_FAILED', `Could not read ${path}.`, { cause });
  }
}

/** Reads one file, migrates it forward and validates it against `schema`. */
async function readRecord<T>(
  fs: FileSystemAdapter,
  path: string,
  label: string,
  parse: (value: unknown) => { success: true; data: T } | { success: false; message: string },
): Promise<Result<{ value: T; migrated: boolean; steps: readonly string[] }>> {
  const raw = await readJson(fs, path);
  if (!raw.ok) return raw;

  const migrated = migrateRecord(raw.value, label);
  if (!migrated.ok) return migrated;

  const parsed = parse(migrated.value.data);
  if (!parsed.success) {
    return fail('PROJECT_CORRUPT', `${label} is not valid: ${parsed.message}`);
  }
  return ok({
    value: parsed.data,
    migrated: migrated.value.migrated,
    steps: migrated.value.stepsApplied,
  });
}

function zodParser<T>(schema: {
  safeParse: (v: unknown) => {
    success: boolean;
    data?: unknown;
    error?: { issues: { path: PropertyKey[]; message: string }[] };
  };
}) {
  return (value: unknown): { success: true; data: T } | { success: false; message: string } => {
    const result = schema.safeParse(value);
    if (result.success) return { success: true, data: result.data as T };
    const message = (result.error?.issues ?? [])
      .map((i) => `${i.path.join('.') || '(root)'} ${i.message}`)
      .join('; ');
    return { success: false, message };
  };
}

/**
 * Loads a project folder into a document.
 *
 * The order matters: `project.json` first, because it decides which schema
 * version everything else is read at and which slides are expected to exist.
 */
export async function loadProject(
  fs: FileSystemAdapter,
  root: string,
): Promise<Result<LoadReport>> {
  if (!(await fs.exists(projectFilePath(root)))) {
    return fail('PROJECT_NOT_FOUND', `No NexDeck project was found at ${root}.`);
  }

  const issues: ValidationIssue[] = [];
  const migrationSteps: string[] = [];
  let migrated = false;

  const projectResult = await readRecord<ProjectData>(
    fs,
    projectFilePath(root),
    'project.json',
    zodParser<ProjectData>(projectSchema),
  );
  if (!projectResult.ok) return projectResult;
  const project = projectResult.value.value;
  migrated ||= projectResult.value.migrated;
  migrationSteps.push(...projectResult.value.steps);

  // A missing or damaged theme is recoverable: fall back to the built-in one
  // rather than refusing to open the deck.
  let theme: ThemeData = createDefaultTheme(SCHEMA_VERSION);
  if (await fs.exists(themeFilePath(root))) {
    const themeResult = await readRecord<ThemeData>(
      fs,
      themeFilePath(root),
      'theme.json',
      zodParser<ThemeData>(themeSchema),
    );
    if (themeResult.ok) {
      theme = themeResult.value.value;
      migrated ||= themeResult.value.migrated;
      migrationSteps.push(...themeResult.value.steps);
    } else {
      issues.push({
        severity: 'warning',
        code: 'THEME_UNREADABLE',
        message: `The theme could not be read (${themeResult.error.message}); the default theme was used instead.`,
      });
    }
  }

  let assets: AssetManifest = assetManifestSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    assets: {},
  });
  if (await fs.exists(manifestFilePath(root))) {
    const manifestResult = await readRecord<AssetManifest>(
      fs,
      manifestFilePath(root),
      'manifest.json',
      zodParser<AssetManifest>(assetManifestSchema),
    );
    if (manifestResult.ok) {
      assets = manifestResult.value.value;
      migrated ||= manifestResult.value.migrated;
      migrationSteps.push(...manifestResult.value.steps);
    } else {
      issues.push({
        severity: 'warning',
        code: 'MANIFEST_UNREADABLE',
        message: `The asset manifest could not be read (${manifestResult.error.message}); assets will need to be re-linked.`,
      });
    }
  }

  const slides: Record<string, SlideData> = {};
  const slidesDir = slidesDirPath(root);
  if (await fs.exists(slidesDir)) {
    for (const fileName of await fs.readDir(slidesDir)) {
      if (!fileName.endsWith('.json')) continue;
      const slideResult = await readRecord<SlideData>(
        fs,
        joinPath(slidesDir, fileName),
        fileName,
        zodParser<SlideData>(slideSchema),
      );
      if (!slideResult.ok) {
        issues.push({
          severity: 'error',
          code: 'SLIDE_UNREADABLE',
          message: `Slide file "${fileName}" could not be read and was skipped: ${slideResult.error.message}`,
        });
        continue;
      }
      slides[slideResult.value.value.id] = slideResult.value.value;
      migrated ||= slideResult.value.migrated;
      migrationSteps.push(...slideResult.value.steps);
    }
  }

  const components: Record<string, ComponentDefinition> = {};
  const componentsDir = componentsDirPath(root);
  if (await fs.exists(componentsDir)) {
    for (const fileName of await fs.readDir(componentsDir)) {
      if (!fileName.endsWith('.json')) continue;
      const componentResult = await readRecord<ComponentDefinition>(
        fs,
        joinPath(componentsDir, fileName),
        fileName,
        zodParser<ComponentDefinition>(componentDefinitionSchema),
      );
      if (!componentResult.ok) {
        issues.push({
          severity: 'error',
          code: 'COMPONENT_UNREADABLE',
          message: `Component "${fileName}" could not be read and was skipped: ${componentResult.error.message}`,
        });
        continue;
      }
      components[componentResult.value.value.id] = componentResult.value.value;
      migrated ||= componentResult.value.migrated;
      migrationSteps.push(...componentResult.value.steps);
    }
  }

  if (Object.keys(slides).length === 0) {
    return fail(
      'PROJECT_CORRUPT',
      'The project contains no readable slides. Restore it from a recovery snapshot or a backup.',
      { details: { issues } },
    );
  }

  // Drop order entries whose files are gone, and append any slide that exists
  // on disk but is missing from the order, so nothing becomes unreachable.
  const slideOrder = project.slideOrder.filter((id) => slides[id] !== undefined);
  for (const id of Object.keys(slides)) {
    if (!slideOrder.includes(id)) slideOrder.push(id);
  }
  if (slideOrder.length !== project.slideOrder.length) {
    issues.push({
      severity: 'warning',
      code: 'SLIDE_ORDER_REPAIRED',
      message: 'The slide order referenced slides that no longer exist and was repaired.',
    });
  }

  const document: NexDeckDocument = {
    project: { ...project, slideOrder, themeId: theme.id },
    theme,
    slides,
    components,
    assets,
  };

  const report = validateDocument(document);
  issues.push(...report.issues.filter((i) => i.severity !== 'info'));

  return ok({
    document,
    migrated,
    migrationSteps: [...new Set(migrationSteps)],
    issues,
  });
}
