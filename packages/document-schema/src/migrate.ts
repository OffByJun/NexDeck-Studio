import { fail, NexDeckError, ok, type Result } from '@nexdeck/shared';
import { MIN_SUPPORTED_SCHEMA_VERSION, SCHEMA_VERSION } from './version';

/**
 * Forward-only schema migration.
 *
 * Each migration takes the *raw parsed JSON* of one file (not a validated
 * object — the whole point is that it does not validate under the current
 * schema yet) and returns the raw JSON for the next version. Migrations are
 * pure and never touch the filesystem; the project loader is responsible for
 * writing the result back, and for taking a backup first.
 */
export type RawRecord = Record<string, unknown>;

export interface Migration {
  /** Version this migration upgrades *from*. Produces `from + 1`. */
  readonly from: number;
  readonly description: string;
  readonly migrate: (input: RawRecord) => RawRecord;
}

/**
 * Registered migrations, ordered by `from`.
 *
 * Empty at v1 because there is nothing older yet. The machinery exists from day
 * one so that the first real format change is a normal task rather than a
 * retrofit that risks every existing project.
 */
export const migrations: readonly Migration[] = [];

export function readSchemaVersion(input: unknown): number | undefined {
  if (typeof input !== 'object' || input === null) return undefined;
  const v = (input as RawRecord).schemaVersion;
  return typeof v === 'number' && Number.isInteger(v) ? v : undefined;
}

export interface MigrationOutcome {
  readonly data: RawRecord;
  /** True when at least one migration step ran, i.e. the file should be rewritten. */
  readonly migrated: boolean;
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly stepsApplied: readonly string[];
}

/**
 * Brings one raw record up to `SCHEMA_VERSION`.
 *
 * A file newer than this build is a hard error rather than a best-effort read:
 * opening a v3 project in a v1 app and saving it would silently destroy every
 * field v1 does not know about.
 */
export function migrateRecord(input: unknown, label: string): Result<MigrationOutcome> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return fail('PROJECT_CORRUPT', `${label} is not a JSON object.`);
  }
  const version = readSchemaVersion(input);
  if (version === undefined) {
    return fail('PROJECT_CORRUPT', `${label} is missing a schemaVersion field.`);
  }
  if (version > SCHEMA_VERSION) {
    return fail(
      'SCHEMA_VERSION_UNSUPPORTED',
      `${label} was written by a newer version of NexDeck (format v${version}, this build reads up to v${SCHEMA_VERSION}). Update NexDeck to open it.`,
      { details: { fileVersion: version, supportedVersion: SCHEMA_VERSION } },
    );
  }
  if (version < MIN_SUPPORTED_SCHEMA_VERSION) {
    return fail(
      'SCHEMA_VERSION_UNSUPPORTED',
      `${label} uses format v${version}, which this build can no longer migrate (oldest supported is v${MIN_SUPPORTED_SCHEMA_VERSION}).`,
      { details: { fileVersion: version } },
    );
  }

  let data = input as RawRecord;
  const stepsApplied: string[] = [];
  let current = version;

  while (current < SCHEMA_VERSION) {
    const step = migrations.find((m) => m.from === current);
    if (!step) {
      return fail(
        'MIGRATION_FAILED',
        `No migration is registered from format v${current} to v${current + 1} for ${label}.`,
        { details: { fileVersion: current } },
      );
    }
    try {
      data = step.migrate(data);
    } catch (cause) {
      return fail(
        'MIGRATION_FAILED',
        `Migrating ${label} from v${current} failed: ${step.description}`,
        {
          cause,
          details: { fileVersion: current },
        },
      );
    }
    current += 1;
    data = { ...data, schemaVersion: current };
    stepsApplied.push(step.description);
  }

  return ok({
    data,
    migrated: stepsApplied.length > 0,
    fromVersion: version,
    toVersion: current,
    stepsApplied,
  });
}

/** Thrown only for programmer error: a migration list that is not contiguous. */
export function assertMigrationsAreContiguous(): void {
  const seen = new Set<number>();
  for (const m of migrations) {
    if (seen.has(m.from)) {
      throw new NexDeckError('INTERNAL', `Two migrations are registered from version ${m.from}.`);
    }
    seen.add(m.from);
  }
  for (let v = MIN_SUPPORTED_SCHEMA_VERSION; v < SCHEMA_VERSION; v++) {
    if (!seen.has(v)) {
      throw new NexDeckError('INTERNAL', `Missing migration from schema version ${v}.`);
    }
  }
}
