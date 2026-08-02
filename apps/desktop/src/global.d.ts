import type { NexDeckApi } from '../electron/preload/index';

declare global {
  interface Window {
    /**
     * The only bridge to the main process. Everything the editor can do to the
     * user's machine goes through here; see electron/preload/index.ts.
     */
    readonly nexDeck: NexDeckApi;
  }
}

export {};
