/**
 * Document schema version.
 *
 * Bump this whenever the on-disk shape changes in a way an older reader cannot
 * interpret, and add the matching step to `migrations` in `migrate.ts`. The
 * project format must never become tied to an app version: an old project has
 * to open in a new app through migration, and a new project has to fail loudly
 * (not silently mangle data) in an old app.
 */
export const SCHEMA_VERSION = 1 as const;

/** The oldest schema version this build can still migrate forward from. */
export const MIN_SUPPORTED_SCHEMA_VERSION = 1 as const;
