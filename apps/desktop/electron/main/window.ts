import path from 'node:path';
import { BrowserWindow, shell } from 'electron';
import { assertSafeExternalUrl } from '../services/path-guard';

/**
 * Creates the editor window with the security posture the whole design assumes.
 *
 * `contextIsolation` + `sandbox` + no `nodeIntegration` is not a hardening
 * afterthought here: the renderer runs project content, user CSS, user scripts
 * and third-party plugins, so it is treated as untrusted from the start. Every
 * capability it has is a method on the preload bridge that main validated.
 */
export function createEditorWindow(options: {
  preloadPath: string;
  devServerUrl?: string;
  rendererFile?: string;
}): BrowserWindow {
  const window = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    backgroundColor: '#0f1115',
    title: 'NexDeck Studio',
    autoHideMenuBar: false,
    webPreferences: {
      preload: options.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      sandbox: true,
      webSecurity: true,
      // The editor never needs to reach the network on its own; data sources go
      // through explicit, user-configured requests later.
      webviewTag: false,
      spellcheck: false,
    },
  });

  // Showing only once the first frame is ready avoids the white flash that
  // makes a desktop app feel like a web page.
  window.once('ready-to-show', () => window.show());

  // Any attempt to open a new window becomes an external browser navigation,
  // after the same URL check the IPC channel uses.
  window.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const safe = assertSafeExternalUrl(url);
      void shell.openExternal(safe.toString());
    } catch (error) {
      console.warn('[nexdeck] Refused to open a window for an unsafe URL.', url, error);
    }
    return { action: 'deny' };
  });

  // In-place navigation away from the app shell is always a bug or an attack:
  // the renderer is a single-page app and must never become a browser.
  window.webContents.on('will-navigate', (event, url) => {
    const isDevServer = options.devServerUrl && url.startsWith(options.devServerUrl);
    if (!isDevServer) {
      event.preventDefault();
      console.warn('[nexdeck] Blocked in-place navigation to', url);
    }
  });

  window.webContents.on('render-process-gone', (_event, details) => {
    console.error('[nexdeck] The renderer process stopped unexpectedly.', details);
  });

  if (options.devServerUrl) {
    void window.loadURL(options.devServerUrl);
  } else if (options.rendererFile) {
    void window.loadFile(path.resolve(options.rendererFile));
  }

  return window;
}
