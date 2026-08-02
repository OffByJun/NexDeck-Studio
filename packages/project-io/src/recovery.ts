import type { NexDeckDocument } from '@nexdeck/document-schema';
import { SCHEMA_VERSION } from '@nexdeck/document-schema';
import { fail, ok, type Result } from '@nexdeck/shared';
import { z } from 'zod';
import type { FileSystemAdapter } from './fs';
import { joinPath } from './fs';
import { recoveryDirPath, toJson } from './layout';

/**
 * Crash recovery.
 *
 * A snapshot is a complete copy of the in-memory document written next to the
 * project. It exists because the saved files can legitimately be older than
 * what the user sees: they may have chosen not to save, or the crash may have
 * happened between edits. On the next launch the app compares snapshot
 * timestamps against the project files and offers to restore.
 *
 * Snapshots are written whole rather than incrementally — a partial snapshot is
 * worse than none, and they are small enough that the simplicity is worth more
 * than the bytes.
 */

const snapshotSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    kind: z.literal('recovery-snapshot'),
    createdAt: z.number().int(),
    /** Set while the editor is running; cleared on a clean shutdown. */
    sessionId: z.string(),
    reason: z.enum(['autosave', 'manual', 'crash-guard']),
    projectName: z.string(),
    document: z.unknown(),
  })
  .strict();

export type RecoverySnapshotMeta = Omit<z.infer<typeof snapshotSchema>, 'document'> & {
  readonly fileName: string;
};

export interface WriteSnapshotOptions {
  readonly sessionId: string;
  readonly reason?: 'autosave' | 'manual' | 'crash-guard';
  readonly now?: number;
  /** Oldest snapshots beyond this count are pruned. */
  readonly limit?: number;
}

function snapshotFileName(createdAt: number, sessionId: string): string {
  return `snapshot-${createdAt}-${sessionId.slice(0, 8)}.json`;
}

export async function writeRecoverySnapshot(
  fs: FileSystemAdapter,
  root: string,
  doc: NexDeckDocument,
  options: WriteSnapshotOptions,
): Promise<Result<string>> {
  const createdAt = options.now ?? Date.now();
  const dir = recoveryDirPath(root);
  try {
    await fs.makeDir(dir);
    const fileName = snapshotFileName(createdAt, options.sessionId);
    const path = joinPath(dir, fileName);
    await fs.writeFileAtomic(
      path,
      toJson({
        schemaVersion: SCHEMA_VERSION,
        kind: 'recovery-snapshot',
        createdAt,
        sessionId: options.sessionId,
        reason: options.reason ?? 'autosave',
        projectName: doc.project.name,
        document: doc,
      }),
    );
    await pruneSnapshots(fs, root, options.limit ?? doc.project.settings.recoverySnapshotLimit);
    return ok(path);
  } catch (cause) {
    return fail('IO_FAILED', 'A recovery snapshot could not be written.', { cause });
  }
}

export async function listRecoverySnapshots(
  fs: FileSystemAdapter,
  root: string,
): Promise<RecoverySnapshotMeta[]> {
  const dir = recoveryDirPath(root);
  if (!(await fs.exists(dir))) return [];

  const out: RecoverySnapshotMeta[] = [];
  for (const fileName of await fs.readDir(dir)) {
    if (!fileName.endsWith('.json')) continue;
    try {
      const raw = JSON.parse(await fs.readTextFile(joinPath(dir, fileName))) as unknown;
      const parsed = snapshotSchema.safeParse(raw);
      if (!parsed.success) continue;
      const { document: _document, ...meta } = parsed.data;
      out.push({ ...meta, fileName });
    } catch {
      // A damaged snapshot is skipped rather than reported: the user is already
      // in a recovery flow and a second error would not help them choose.
      continue;
    }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

export async function readRecoverySnapshot(
  fs: FileSystemAdapter,
  root: string,
  fileName: string,
): Promise<Result<{ meta: RecoverySnapshotMeta; document: unknown }>> {
  const path = joinPath(recoveryDirPath(root), fileName);
  try {
    const raw = JSON.parse(await fs.readTextFile(path)) as unknown;
    const parsed = snapshotSchema.safeParse(raw);
    if (!parsed.success) {
      return fail('PROJECT_CORRUPT', `The recovery snapshot "${fileName}" is damaged.`);
    }
    const { document, ...meta } = parsed.data;
    return ok({ meta: { ...meta, fileName }, document });
  } catch (cause) {
    return fail('IO_FAILED', `The recovery snapshot "${fileName}" could not be read.`, { cause });
  }
}

export async function pruneSnapshots(
  fs: FileSystemAdapter,
  root: string,
  limit: number,
): Promise<void> {
  const snapshots = await listRecoverySnapshots(fs, root);
  for (const snapshot of snapshots.slice(Math.max(1, limit))) {
    await fs.remove(joinPath(recoveryDirPath(root), snapshot.fileName));
  }
}

/**
 * Decides whether the user should be offered a recovery on open.
 *
 * The test is "is there unsaved work", not "did we crash": a snapshot newer
 * than `project.json` means the editor had changes the save never captured,
 * regardless of how the process ended.
 */
export async function findRecoverableSnapshot(
  fs: FileSystemAdapter,
  root: string,
  savedAt: number,
): Promise<RecoverySnapshotMeta | undefined> {
  const snapshots = await listRecoverySnapshots(fs, root);
  return snapshots.find((s) => s.createdAt > savedAt);
}

/** Removes every snapshot; called after a clean save so the next open is quiet. */
export async function clearRecoverySnapshots(fs: FileSystemAdapter, root: string): Promise<void> {
  const dir = recoveryDirPath(root);
  if (!(await fs.exists(dir))) return;
  for (const fileName of await fs.readDir(dir)) {
    if (fileName.endsWith('.json')) await fs.remove(joinPath(dir, fileName));
  }
}
