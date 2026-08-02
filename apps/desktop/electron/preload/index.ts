import { contextBridge, ipcRenderer } from 'electron';
import {
  channelId,
  EVENTS,
  type ChannelName,
  type ChannelRequest,
  type ChannelResponses,
  type IpcResult,
  type MenuAction,
} from '../ipc/contract';

/**
 * The preload bridge.
 *
 * This is the entire surface the renderer gets. There is no `require`, no `fs`,
 * no `ipcRenderer` and no `process` exposed — only the named methods below, each
 * of which lands on a validated channel in main. `contextIsolation` keeps this
 * object on the other side of a membrane from page scripts, so project content
 * or a plugin cannot reach in and swap a method.
 */

function invoke<K extends ChannelName>(
  name: K,
  request: ChannelRequest<K>,
): Promise<IpcResult<ChannelResponses[K]>> {
  return ipcRenderer.invoke(channelId(name), request) as Promise<IpcResult<ChannelResponses[K]>>;
}

const api = {
  project: {
    create: (request: ChannelRequest<'project.create'>) => invoke('project.create', request),
    open: (request: ChannelRequest<'project.open'> = {}) => invoke('project.open', request),
    save: (request: ChannelRequest<'project.save'>) => invoke('project.save', request),
    saveAs: (request: ChannelRequest<'project.saveAs'>) => invoke('project.saveAs', request),
    recent: () => invoke('project.recent', {}),
  },
  recovery: {
    snapshot: (request: ChannelRequest<'recovery.snapshot'>) =>
      invoke('recovery.snapshot', request),
    list: (request: ChannelRequest<'recovery.list'>) => invoke('recovery.list', request),
    restore: (request: ChannelRequest<'recovery.restore'>) => invoke('recovery.restore', request),
    discard: (request: ChannelRequest<'recovery.discard'>) => invoke('recovery.discard', request),
  },
  export: {
    html: (request: ChannelRequest<'export.html'>) => invoke('export.html', request),
  },
  data: {
    fetch: (request: ChannelRequest<'data.fetch'>) => invoke('data.fetch', request),
  },
  assets: {
    import: (request: ChannelRequest<'assets.import'>) => invoke('assets.import', request),
    delete: (request: ChannelRequest<'assets.delete'>) => invoke('assets.delete', request),
    audit: (request: ChannelRequest<'assets.audit'>) => invoke('assets.audit', request),
  },
  shell: {
    openExternal: (url: string) => invoke('shell.openExternal', { url }),
    revealInFolder: (path: string) => invoke('shell.revealInFolder', { path }),
  },
  app: {
    info: () => invoke('app.info', {}),
  },
  window: {
    /** Tells main the renderer has finished dealing with unsaved work. */
    confirmClose: () => invoke('window.confirmClose', {}),
  },
  /** Menu items and window-level shortcuts arrive here as plain strings. */
  onMenuAction: (listener: (action: MenuAction) => void): (() => void) => {
    const handler = (_event: unknown, action: MenuAction): void => listener(action);
    ipcRenderer.on(EVENTS.menuAction, handler);
    return () => ipcRenderer.off(EVENTS.menuAction, handler);
  },
  /**
   * Fired when the user tries to close the window.
   *
   * Main defers the close so the renderer — the only side that knows whether
   * there are unsaved changes — can decide what to do about it.
   */
  onWindowCloseRequested: (listener: () => void): (() => void) => {
    const handler = (): void => listener();
    ipcRenderer.on(EVENTS.windowCloseRequested, handler);
    return () => ipcRenderer.off(EVENTS.windowCloseRequested, handler);
  },
} as const;

export type NexDeckApi = typeof api;

contextBridge.exposeInMainWorld('nexDeck', api);
