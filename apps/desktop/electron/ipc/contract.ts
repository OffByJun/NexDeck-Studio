import type { NexDeckDocument } from '@nexdeck/document-schema';
import type { NexDeckErrorJson } from '@nexdeck/shared';

/**
 * The IPC contract: channel names, request shapes and response shapes.
 *
 * Deliberately free of runtime dependencies. The preload script runs in a
 * *sandboxed* context where `require` cannot reach node_modules, so anything it
 * imports must be bundled into it — and a validation library has no business
 * being inside the sandbox anyway. The Zod schemas that guard these channels
 * live in `schemas.ts`, which only the main process imports.
 *
 * Both sides import this module, so a channel cannot drift between them without
 * a type error.
 */

export const IPC_PREFIX = 'nexdeck';

/** Every response is a discriminated result; errors cross IPC as plain data. */
export type IpcResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: NexDeckErrorJson };

/* ------------------------------------------------------------------ *
 * Payload types
 * ------------------------------------------------------------------ */

export interface Viewport {
  readonly width: number;
  readonly height: number;
}

export interface ProjectHandle {
  readonly path: string;
  readonly name: string;
  /** `project.json` mtime at load, used to decide whether recovery is offered. */
  readonly savedAt: number;
  /**
   * Opaque token for building `nexdeck-asset://` URLs.
   *
   * The renderer never learns the project's filesystem path from this; main
   * maps the token back to a root it issued when the project was opened.
   */
  readonly assetToken: string;
}

export interface OpenProjectResponse {
  readonly handle: ProjectHandle;
  readonly document: NexDeckDocument;
  readonly migrated: boolean;
  readonly migrationSteps: readonly string[];
  readonly issues: readonly { severity: string; code: string; message: string }[];
  /** Present when unsaved work from a previous session was found. */
  readonly recoverable?: { fileName: string; createdAt: number; reason: string };
}

export interface RecentProject {
  readonly path: string;
  readonly name: string;
  readonly openedAt: number;
  readonly missing: boolean;
}

export type SnapshotReason = 'autosave' | 'manual' | 'crash-guard';

/** A manifest record plus whether an identical file was already imported. */
export interface ImportedAsset {
  readonly record: unknown;
  readonly deduplicated: boolean;
}

/** Request payload for each channel. */
export interface ChannelRequests {
  'project.create': { name: string; directory?: string; viewport?: Viewport };
  'project.open': { path?: string };
  /** `document` and `changes` are validated as documents in main, not here. */
  'project.save': { path: string; document: unknown; changes?: unknown };
  'project.saveAs': { document: unknown; suggestedName?: string };
  'project.recent': Record<string, never>;
  'recovery.snapshot': { path: string; document: unknown; reason?: SnapshotReason };
  'recovery.list': { path: string };
  'recovery.restore': { path: string; fileName: string };
  'recovery.discard': { path: string };
  'export.html': {
    path: string;
    document: unknown;
    options?: unknown;
    /** Target directory; a dialog is shown when omitted. */
    outputDir?: string;
  };
  'data.fetch': { url: string; headers?: Record<string, string> };
  'assets.import': { path: string; existing: unknown; sourcePaths?: readonly string[] };
  'assets.delete': { path: string; record: unknown };
  'assets.audit': { path: string; existing: unknown };
  'shell.openExternal': { url: string };
  'shell.revealInFolder': { path: string };
  'app.info': Record<string, never>;
  'window.confirmClose': Record<string, never>;
}

/** Response type for each channel. */
export interface ChannelResponses {
  'project.create': OpenProjectResponse;
  'project.open': OpenProjectResponse | null;
  'project.save': { written: readonly string[]; removed: readonly string[]; savedAt: number };
  'project.saveAs': { handle: ProjectHandle } | null;
  'project.recent': readonly RecentProject[];
  'recovery.snapshot': { path: string; createdAt: number };
  'recovery.list': readonly { fileName: string; createdAt: number; reason: string }[];
  'recovery.restore': { document: NexDeckDocument };
  'recovery.discard': { cleared: true };
  'export.html': {
    outputDir: string;
    files: readonly string[];
    bytes: number;
    missingAssets: readonly string[];
  } | null;
  'data.fetch': { payload: unknown; fetchedAt: number };
  'assets.import': readonly ImportedAsset[];
  'assets.delete': { deleted: true };
  'assets.audit': { missing: readonly string[]; orphanFiles: readonly string[] };
  'shell.openExternal': { opened: boolean };
  'shell.revealInFolder': { revealed: boolean };
  'app.info': { version: string; electron: string; chrome: string; node: string; platform: string };
  'window.confirmClose': { closing: true };
}

export type ChannelName = keyof ChannelRequests;
export type ChannelRequest<K extends ChannelName> = ChannelRequests[K];

/** Wire names, derived from the channel keys so the two cannot diverge. */
export const CHANNEL_NAMES = [
  'project.create',
  'project.open',
  'project.save',
  'project.saveAs',
  'project.recent',
  'recovery.snapshot',
  'recovery.list',
  'recovery.restore',
  'recovery.discard',
  'export.html',
  'data.fetch',
  'assets.import',
  'assets.delete',
  'assets.audit',
  'shell.openExternal',
  'shell.revealInFolder',
  'app.info',
  'window.confirmClose',
] as const satisfies readonly ChannelName[];

export function channelId(name: ChannelName): string {
  return `${IPC_PREFIX}:${name}`;
}

/** Events pushed from main to the renderer. */
export const EVENTS = {
  menuAction: `${IPC_PREFIX}:event.menuAction`,
  windowCloseRequested: `${IPC_PREFIX}:event.windowCloseRequested`,
} as const;

export type MenuAction =
  | 'project.new'
  | 'project.open'
  | 'project.save'
  | 'project.saveAs'
  | 'project.export'
  | 'edit.undo'
  | 'edit.redo'
  | 'edit.delete'
  | 'edit.duplicate'
  | 'slide.new'
  | 'view.toggleDevTools';
