import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { app, BrowserWindow, Menu, session } from 'electron';
import { registerIpcHandlers } from '../ipc/register';
import { EVENTS } from '../ipc/contract';
import { AssetService } from '../services/asset-service';
import { DataService } from '../services/data-service';
import { ExportService } from '../services/export-service';
import { ProjectService } from '../services/project-service';
import { ASSET_SCHEME, registerAssetProtocol, registerAssetScheme } from './asset-protocol';
import { buildApplicationMenu } from './menu';
import { createEditorWindow } from './window';

/**
 * Main process entry point.
 *
 * Main owns exactly three things: window lifecycle, the filesystem, and the
 * OS-level menu. Editing logic lives in the renderer and in the shared
 * packages, so it stays testable without launching Electron.
 */

const SESSION_ID = randomUUID();

let editorWindow: BrowserWindow | null = null;
let projectService: ProjectService | null = null;
/** Set once the renderer confirms it is safe to close (saved or discarded). */
let allowClose = false;

/**
 * Only one instance may run.
 *
 * Two instances editing the same project folder would race each other's
 * autosaves, and the second one would silently overwrite the first.
 */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Privileged schemes must be declared before the app is ready.
  registerAssetScheme();

  app.on('second-instance', () => {
    if (editorWindow) {
      if (editorWindow.isMinimized()) editorWindow.restore();
      editorWindow.focus();
    }
  });

  void app.whenReady().then(onReady);
}

function onReady(): void {
  applyContentSecurityPolicy();

  const service = (projectService = new ProjectService({
    userDataDir: app.getPath('userData'),
    appVersion: app.getVersion(),
    sessionId: SESSION_ID,
  }));
  const assets = new AssetService(service.fs, service.guard);
  const exports = new ExportService(service.fs, service.guard);
  const data = new DataService();

  // Asset URLs resolve through tokens the project service issues on open, so a
  // page can only reach assets of a project the user actually opened.
  registerAssetProtocol(
    (token) => service.issuedAssetTokens().find((t) => t.token === token)?.root,
    assets,
  );

  registerIpcHandlers(service, {
    assets,
    exports,
    data,
    permitClose: (window) => {
      allowClose = true;
      (window ?? editorWindow)?.close();
    },
  });

  Menu.setApplicationMenu(buildApplicationMenu(() => editorWindow));
  editorWindow = openEditorWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      editorWindow = openEditorWindow();
    }
  });
}

function openEditorWindow(): BrowserWindow {
  const devServerUrl = process.env.ELECTRON_RENDERER_URL;
  const window = createEditorWindow({
    preloadPath: path.join(__dirname, '../preload/index.js'),
    ...(devServerUrl
      ? { devServerUrl }
      : { rendererFile: path.join(__dirname, '../renderer/index.html') }),
  });

  // The renderer is the only side that knows whether there is unsaved work, so
  // the first close attempt is handed to it rather than acted on here.
  window.on('close', (event) => {
    if (allowClose) return;
    event.preventDefault();
    window.webContents.send(EVENTS.windowCloseRequested);
  });

  window.on('closed', () => {
    editorWindow = null;
  });

  return window;
}

/**
 * A Content-Security-Policy for the renderer.
 *
 * `unsafe-inline` for styles is required because the editor writes computed
 * styles into the DOM; scripts get no such exemption, so an injected `<script>`
 * from project content or an imported SVG cannot execute. `connect-src` stays
 * local until data sources are added, at which point each origin is opted in
 * explicitly rather than the policy being widened.
 */
function applyContentSecurityPolicy(): void {
  const isDev = Boolean(process.env.ELECTRON_RENDERER_URL);
  const policy = [
    "default-src 'self'",
    isDev ? "script-src 'self' 'unsafe-inline'" : "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    // Project assets are served by the app's own scheme, which resolves only
    // inside an opened project's assets folder — never `file:`, which would
    // expose the whole disk to anything running in the page.
    `img-src 'self' data: blob: ${ASSET_SCHEME}:`,
    `media-src 'self' data: blob: ${ASSET_SCHEME}:`,
    `font-src 'self' data: ${ASSET_SCHEME}:`,
    isDev ? "connect-src 'self' ws: http://localhost:*" : "connect-src 'self'",
    "object-src 'none'",
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [policy],
      },
    });
  });

  // Deny every permission request outright. Camera, microphone and screen
  // capture become opt-in features later; until then, silence is the correct
  // answer to a page that asks.
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    console.warn(`[nexdeck] Denied a "${permission}" permission request.`);
    callback(false);
  });
}

// The lock is a claim on a folder, so it has to be given up when the app
// exits — including on a crash-adjacent quit, which is why this is on
// `will-quit` rather than on a window close.
app.on('will-quit', () => {
  void projectService?.releaseLock();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
