import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import type { ChangeSet } from '@nexdeck/command-system';
import type { AssetRecord, NexDeckDocument } from '@nexdeck/document-schema';
import type { AssetService } from '../services/asset-service';
import type { DataService } from '../services/data-service';
import type { ExportService } from '../services/export-service';
import { NexDeckError, type NexDeckErrorJson } from '@nexdeck/shared';
import { assertSafeExternalUrl } from '../services/path-guard';
import type { ProjectService } from '../services/project-service';
import {
  CHANNEL_NAMES,
  channelId,
  type ChannelName,
  type ChannelResponses,
  type IpcResult,
} from './contract';
import { REQUEST_SCHEMAS } from './schemas';

/**
 * Wires every IPC channel.
 *
 * Three things happen for every message, in this order and without exception:
 * the payload is parsed against the channel's schema, the handler runs, and any
 * failure is converted into a serializable error rather than crossing the
 * boundary as a rejected promise with a stack trace. The renderer therefore
 * cannot reach main with an unvalidated payload, and never receives an internal
 * stack trace it might render to the user.
 */
export interface IpcDependencies {
  /** Marks the window as safe to close, then closes it. */
  readonly permitClose: (window: BrowserWindow | null) => void;
  readonly assets: AssetService;
  readonly exports: ExportService;
  readonly data: DataService;
}

export function registerIpcHandlers(service: ProjectService, deps: IpcDependencies): void {
  const handlers: {
    [K in ChannelName]: (
      request: unknown,
      window: BrowserWindow | null,
    ) => Promise<ChannelResponses[K]>;
  } = {
    'project.create': async (request, window) => {
      const { name, directory, viewport } = request as {
        name: string;
        directory?: string;
        viewport?: { width: number; height: number };
      };
      const target =
        directory ?? (await pickDirectory(window, 'Choose where to create the project'));
      if (!target) throw new NexDeckError('CANCELLED', 'Project creation was cancelled.');
      return service.createProject({ name, directory: target, ...(viewport ? { viewport } : {}) });
    },

    'project.open': async (request, window) => {
      const { path: requested } = request as { path?: string };
      const target = requested ?? (await pickProjectFolder(window));
      if (!target) return null;
      return service.openProject(target);
    },

    'project.save': async (request) => {
      const {
        path: root,
        document,
        changes,
      } = request as {
        path: string;
        document: NexDeckDocument;
        changes?: ChangeSet;
      };
      return service.saveProject(root, document, changes);
    },

    'project.saveAs': async (request, window) => {
      const { document, suggestedName } = request as {
        document: NexDeckDocument;
        suggestedName?: string;
      };
      const directory = await pickDirectory(window, 'Choose where to save a copy');
      if (!directory) return null;
      return service.saveProjectAs(document, directory, suggestedName ?? document.project.name);
    },

    'project.recent': async () => service.recents.list(),

    'recovery.snapshot': async (request) => {
      const {
        path: root,
        document,
        reason,
      } = request as {
        path: string;
        document: NexDeckDocument;
        reason: 'autosave' | 'manual' | 'crash-guard';
      };
      return service.writeSnapshot(root, document, reason);
    },

    'recovery.list': async (request) => service.listSnapshots((request as { path: string }).path),

    'recovery.restore': async (request) => {
      const { path: root, fileName } = request as { path: string; fileName: string };
      return service.restoreSnapshot(root, fileName);
    },

    'recovery.discard': async (request) => {
      await service.discardSnapshots((request as { path: string }).path);
      return { cleared: true };
    },

    'export.html': async (request, window) => {
      const {
        path: projectRoot,
        document,
        options,
        outputDir,
      } = request as {
        path: string;
        document: NexDeckDocument;
        options?: Record<string, unknown>;
        outputDir?: string;
      };
      const target = outputDir ?? (await pickDirectory(window, 'Choose where to export the deck'));
      if (!target) return null;

      return deps.exports.exportHtml({
        projectRoot,
        outputDir: target,
        document,
        exportOptions: (options ?? {}) as Parameters<
          ExportService['exportHtml']
        >[0]['exportOptions'],
      });
    },

    'data.fetch': async (request) => {
      const { url, headers } = request as { url: string; headers?: Record<string, string> };
      return deps.data.fetchSource({ url, ...(headers ? { headers } : {}) });
    },

    'assets.import': async (request, window) => {
      const {
        path: root,
        existing,
        sourcePaths,
      } = request as {
        path: string;
        existing: Record<string, AssetRecord> | undefined;
        sourcePaths?: readonly string[];
      };
      const files = sourcePaths ?? (await pickAssetFiles(window));
      if (files.length === 0) return [];

      const manifest: Record<string, AssetRecord> = { ...(existing ?? {}) };
      const imported: { record: unknown; deduplicated: boolean }[] = [];
      for (const file of files) {
        const result = await deps.assets.importFile(root, file, manifest);
        // Feeding each result back in lets a multi-file import deduplicate
        // against files imported moments earlier in the same batch.
        manifest[result.record.id] = result.record;
        imported.push(result);
      }
      return imported;
    },

    'assets.delete': async (request) => {
      const { path: root, record } = request as { path: string; record: AssetRecord };
      await deps.assets.deleteFile(root, record);
      return { deleted: true };
    },

    'assets.audit': async (request) => {
      const { path: root, existing } = request as {
        path: string;
        existing: Record<string, AssetRecord> | undefined;
      };
      const manifest = existing ?? {};
      return {
        missing: await deps.assets.findMissing(root, manifest),
        orphanFiles: await deps.assets.findOrphanFiles(root, manifest),
      };
    },

    'shell.openExternal': async (request) => {
      const url = assertSafeExternalUrl((request as { url: string }).url);
      await shell.openExternal(url.toString());
      return { opened: true };
    },

    'shell.revealInFolder': async (request) => {
      const target = service.guard.assertAllowed((request as { path: string }).path, 'That folder');
      shell.showItemInFolder(target);
      return { revealed: true };
    },

    'app.info': async () => ({
      version: app.getVersion(),
      electron: process.versions.electron ?? '',
      chrome: process.versions.chrome ?? '',
      node: process.versions.node ?? '',
      platform: process.platform,
    }),

    'window.confirmClose': async (_request, window) => {
      deps.permitClose(window);
      return { closing: true };
    },
  };

  for (const name of CHANNEL_NAMES) {
    const schema = REQUEST_SCHEMAS[name];
    ipcMain.handle(
      channelId(name),
      async (event, rawRequest: unknown): Promise<IpcResult<unknown>> => {
        try {
          const parsed = schema.safeParse(rawRequest ?? {});
          if (!parsed.success) {
            throw new NexDeckError(
              'VALIDATION_FAILED',
              `The request for "${name}" was not valid.`,
              {
                details: {
                  channel: name,
                  issues: parsed.error.issues.map((i) => ({
                    path: i.path.join('.'),
                    message: i.message,
                  })),
                },
              },
            );
          }
          const window = BrowserWindow.fromWebContents(event.sender);
          const value = await handlers[name](parsed.data, window);
          return { ok: true, value };
        } catch (cause) {
          const error = NexDeckError.from(cause, 'IO_FAILED');
          // Logged in full here; the renderer only gets the structured form.
          console.error(`[nexdeck] IPC "${name}" failed:`, cause);
          return { ok: false, error: error.toJSON() satisfies NexDeckErrorJson };
        }
      },
    );
  }
}

async function pickDirectory(window: BrowserWindow | null, title: string): Promise<string | null> {
  const result = window
    ? await dialog.showOpenDialog(window, {
        title,
        properties: ['openDirectory', 'createDirectory'],
      })
    : await dialog.showOpenDialog({ title, properties: ['openDirectory', 'createDirectory'] });
  return result.canceled ? null : (result.filePaths[0] ?? null);
}

async function pickAssetFiles(window: BrowserWindow | null): Promise<string[]> {
  const options: Electron.OpenDialogOptions = {
    title: 'Import assets',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg'] },
      { name: 'Video', extensions: ['mp4', 'webm', 'mov'] },
      { name: 'Audio', extensions: ['mp3', 'wav', 'ogg', 'm4a'] },
      { name: 'Fonts', extensions: ['woff', 'woff2', 'ttf', 'otf'] },
      { name: 'Data', extensions: ['json', 'csv'] },
      { name: 'All files', extensions: ['*'] },
    ],
  };
  const result = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options);
  return result.canceled ? [] : result.filePaths;
}

async function pickProjectFolder(window: BrowserWindow | null): Promise<string | null> {
  const options: Electron.OpenDialogOptions = {
    title: 'Open a NexDeck project',
    properties: ['openDirectory'],
    buttonLabel: 'Open project',
  };
  const result = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options);
  return result.canceled ? null : (result.filePaths[0] ?? null);
}
