import { createHash } from 'node:crypto';
import path from 'node:path';
import type { ChangeSet } from '@nexdeck/command-system';
import type { NexDeckDocument } from '@nexdeck/document-schema';
import { createProject, migrateRecord, validateDocument } from '@nexdeck/document-schema';
import {
  clearRecoverySnapshots,
  findRecoverableSnapshot,
  listRecoverySnapshots,
  loadProject,
  PROJECT_DIR_SUFFIX,
  projectFilePath,
  readRecoverySnapshot,
  saveProject,
  writeRecoverySnapshot,
} from '@nexdeck/project-io';
import { NexDeckError, slugify } from '@nexdeck/shared';
import type { OpenProjectResponse, ProjectHandle } from '../ipc/contract';
import { NodeFileSystem } from './node-fs';
import { ExternalChangeWatcher, ProjectLock } from './project-lock';
import { PathGuard } from './path-guard';
import { RecentProjects } from './recent-projects';

/**
 * Project lifecycle, owned entirely by the main process.
 *
 * The renderer holds the document in memory and drives every change through the
 * command system; this service is the only thing that touches files. Keeping
 * the split that way means the editor logic stays testable outside Electron and
 * the filesystem stays behind a single audited door.
 */
export class ProjectService {
  readonly fs = new NodeFileSystem();
  readonly guard = new PathGuard();
  readonly #recents: RecentProjects;
  readonly #appVersion: string;
  /** Identifies this run, so snapshots from a crashed session are recognisable. */
  readonly #sessionId: string;
  /** Resolved project root -> asset URL token. */
  readonly #assetTokens = new Map<string, string>();
  readonly #lock = new ProjectLock(this.fs);
  readonly watcher = new ExternalChangeWatcher(this.fs);

  constructor(options: { userDataDir: string; appVersion: string; sessionId: string }) {
    this.#recents = new RecentProjects(this.fs, options.userDataDir);
    this.#appVersion = options.appVersion;
    this.#sessionId = options.sessionId;
  }

  get recents(): RecentProjects {
    return this.#recents;
  }

  /** Turns a project name into a folder name like `My deck.nexdeck`. */
  projectFolderName(name: string): string {
    return `${slugify(name, 'presentation')}${PROJECT_DIR_SUFFIX}`;
  }

  async createProject(options: {
    name: string;
    directory: string;
    viewport?: { width: number; height: number };
  }): Promise<OpenProjectResponse> {
    const root = path.join(
      this.guard.allowRoot(options.directory),
      this.projectFolderName(options.name),
    );

    if (await this.fs.exists(projectFilePath(root))) {
      throw new NexDeckError(
        'IO_FAILED',
        `A NexDeck project already exists at ${root}. Choose a different name or folder.`,
      );
    }

    const document = createProject({
      name: options.name,
      ...(options.viewport ? { viewport: options.viewport } : {}),
      appVersion: this.#appVersion,
    });

    this.guard.allowRoot(root);
    const saved = await saveProject(this.fs, root, document, { appVersion: this.#appVersion });
    if (!saved.ok) throw saved.error;

    await this.#recents.add(root, document.project.name);
    await this.#lock.acquire(root);

    return {
      handle: await this.#handleFor(root, document.project.name),
      document,
      migrated: false,
      migrationSteps: [],
      issues: [],
    };
  }

  async openProject(root: string): Promise<OpenProjectResponse> {
    const resolved = this.guard.allowRoot(root);
    const loaded = await loadProject(this.fs, resolved);
    if (!loaded.ok) throw loaded.error;

    const handle = await this.#handleFor(resolved, loaded.value.document.project.name);
    await this.#recents.add(resolved, handle.name);

    // Claiming the project tells the CLI and the MCP server that a person is
    // editing it, so they refuse to write over unsaved work.
    await this.#lock.acquire(resolved);

    const recoverable = await findRecoverableSnapshot(this.fs, resolved, handle.savedAt);

    return {
      handle,
      document: loaded.value.document,
      migrated: loaded.value.migrated,
      migrationSteps: loaded.value.migrationSteps,
      issues: loaded.value.issues.map((i) => ({
        severity: i.severity,
        code: i.code,
        message: i.message,
      })),
      ...(recoverable
        ? {
            recoverable: {
              fileName: recoverable.fileName,
              createdAt: recoverable.createdAt,
              reason: recoverable.reason,
            },
          }
        : {}),
    };
  }

  async saveProject(
    root: string,
    document: NexDeckDocument,
    changes?: ChangeSet,
  ): Promise<{ written: readonly string[]; removed: readonly string[]; savedAt: number }> {
    const resolved = this.guard.assertAllowed(root, 'The project folder');
    const result = await saveProject(this.fs, resolved, document, {
      ...(changes !== undefined ? { changes } : {}),
      appVersion: this.#appVersion,
    });
    if (!result.ok) throw result.error;

    // A completed save makes every earlier snapshot redundant; clearing them
    // keeps the next launch from offering a recovery the user does not need.
    await clearRecoverySnapshots(this.fs, resolved);

    // The watcher must not report our own write as someone else changing the
    // files, or every save would prompt the user to reload.
    await this.watcher.acknowledge();

    const stat = await this.fs.stat(projectFilePath(resolved));
    return {
      written: result.value.written,
      removed: result.value.removed,
      savedAt: stat.modifiedAt,
    };
  }

  async saveProjectAs(
    document: NexDeckDocument,
    directory: string,
    name: string,
  ): Promise<{ handle: ProjectHandle }> {
    const root = path.join(this.guard.allowRoot(directory), this.projectFolderName(name));
    this.guard.allowRoot(root);
    const renamed: NexDeckDocument = {
      ...document,
      project: { ...document.project, name },
    };
    const result = await saveProject(this.fs, root, renamed, { appVersion: this.#appVersion });
    if (!result.ok) throw result.error;
    await this.#recents.add(root, name);
    return { handle: await this.#handleFor(root, name) };
  }

  async writeSnapshot(
    root: string,
    document: NexDeckDocument,
    reason: 'autosave' | 'manual' | 'crash-guard',
  ): Promise<{ path: string; createdAt: number }> {
    const resolved = this.guard.assertAllowed(root, 'The project folder');
    const createdAt = Date.now();
    const result = await writeRecoverySnapshot(this.fs, resolved, document, {
      sessionId: this.#sessionId,
      reason,
      now: createdAt,
    });
    if (!result.ok) throw result.error;
    return { path: result.value, createdAt };
  }

  async listSnapshots(
    root: string,
  ): Promise<{ fileName: string; createdAt: number; reason: string }[]> {
    const resolved = this.guard.assertAllowed(root, 'The project folder');
    const snapshots = await listRecoverySnapshots(this.fs, resolved);
    return snapshots.map((s) => ({
      fileName: s.fileName,
      createdAt: s.createdAt,
      reason: s.reason,
    }));
  }

  /**
   * Reads a snapshot back into a document.
   *
   * The snapshot goes through the same migration and validation as a project on
   * disk. A snapshot is not more trustworthy than a file just because this app
   * wrote it — it may have come from an older build, or been written mid-crash.
   */
  async restoreSnapshot(root: string, fileName: string): Promise<{ document: NexDeckDocument }> {
    const resolved = this.guard.assertAllowed(root, 'The project folder');
    const snapshot = await readRecoverySnapshot(this.fs, resolved, fileName);
    if (!snapshot.ok) throw snapshot.error;

    const raw = snapshot.value.document;
    if (typeof raw !== 'object' || raw === null) {
      throw new NexDeckError(
        'PROJECT_CORRUPT',
        'The recovery snapshot does not contain a document.',
      );
    }
    const doc = raw as NexDeckDocument;

    const migratedProject = migrateRecord(doc.project, 'the recovered project');
    if (!migratedProject.ok) throw migratedProject.error;

    const report = validateDocument(doc);
    if (!report.valid) {
      const first = report.issues.find((i) => i.severity === 'error');
      throw new NexDeckError(
        'PROJECT_CORRUPT',
        `The recovery snapshot is not usable: ${first?.message ?? 'unknown problem'}`,
        { details: { issues: report.issues } },
      );
    }
    return { document: doc };
  }

  async discardSnapshots(root: string): Promise<void> {
    const resolved = this.guard.assertAllowed(root, 'The project folder');
    await clearRecoverySnapshots(this.fs, resolved);
  }

  /** Releases the lock. Called when the window closes. */
  async releaseLock(): Promise<void> {
    this.watcher.stop();
    await this.#lock.release();
  }

  async #handleFor(root: string, name: string): Promise<ProjectHandle> {
    let savedAt = 0;
    try {
      savedAt = (await this.fs.stat(projectFilePath(root))).modifiedAt;
    } catch {
      savedAt = 0;
    }
    return { path: root, name, savedAt, assetToken: this.assetTokenFor(root) };
  }

  /**
   * A stable, opaque token per project root.
   *
   * Derived from the path so that reopening the same project reuses the token
   * and any cached asset URLs stay valid, but hashed so the renderer never
   * receives a filesystem path it could try to use.
   */
  assetTokenFor(root: string): string {
    const resolved = path.resolve(root);
    let token = this.#assetTokens.get(resolved);
    if (!token) {
      token = createHash('sha256').update(resolved).digest('hex').slice(0, 24);
      this.#assetTokens.set(resolved, token);
    }
    return token;
  }

  /** Every (token, root) pair issued this session, for the protocol handler. */
  issuedAssetTokens(): { token: string; root: string }[] {
    return [...this.#assetTokens.entries()].map(([root, token]) => ({ token, root }));
  }
}
