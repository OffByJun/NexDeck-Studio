import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { protocol } from 'electron';
import { NexDeckError } from '@nexdeck/shared';
import type { AssetService } from '../services/asset-service';

/**
 * The `nexdeck-asset://` protocol.
 *
 * The renderer is sandboxed and its CSP is `default-src 'self'`, so it cannot
 * load a file from the project folder — which is exactly the point. Rather than
 * widening the CSP to `file:` (which would expose the entire disk to anything
 * running in the page), assets are served through a scheme that main controls
 * and that resolves only inside the assets folder of a project the user opened.
 *
 * Streaming rather than reading into memory matters here: a deck can embed a
 * 200 MB video, and buffering it through IPC would stall the editor.
 */

export const ASSET_SCHEME = 'nexdeck-asset';

/**
 * Must run before `app.ready`.
 *
 * `standard` gives the scheme a normal origin so relative URLs and caching
 * behave; `stream` enables ranged responses, without which `<video>` cannot
 * seek.
 */
export function registerAssetScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: ASSET_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
    },
  ]);
}

/**
 * Resolves a URL token back to a project root.
 *
 * The URL carries a token rather than a path so that a page cannot construct a
 * URL for a project the user never opened, and so that no filesystem path is
 * ever exposed to the renderer in the first place. The resolver is a function
 * rather than a registry so the source of truth stays in one place — the
 * project service, which is what actually decides a project is open.
 */
export type ResolveAssetToken = (token: string) => string | undefined;

export function registerAssetProtocol(resolveToken: ResolveAssetToken, assets: AssetService): void {
  protocol.handle(ASSET_SCHEME, async (request) => {
    try {
      const url = new URL(request.url);
      const root = resolveToken(url.hostname);
      if (!root) {
        return new Response('Unknown project', { status: 404 });
      }

      const relativePath = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      const filePath = assets.resolveAssetPath(root, relativePath);

      const info = await stat(filePath);
      if (!info.isFile()) return new Response('Not a file', { status: 404 });

      const stream = Readable.toWeb(createReadStream(filePath)) as ReadableStream;
      return new Response(stream, {
        status: 200,
        headers: {
          'Content-Length': String(info.size),
          // Assets are content-addressed by file name, so a long cache is safe
          // and keeps a slide with 30 images from re-reading them on every edit.
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      });
    } catch (cause) {
      const error = NexDeckError.from(cause);
      if (error.code === 'PATH_NOT_ALLOWED') {
        console.warn('[nexdeck] Refused an asset request outside the project.', request.url);
        return new Response('Forbidden', { status: 403 });
      }
      console.warn('[nexdeck] An asset could not be served.', request.url, cause);
      return new Response('Not found', { status: 404 });
    }
  });
}

/** Builds the URL the renderer uses for an asset. */
export function assetUrl(token: string, relativePath: string): string {
  const encoded = relativePath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `${ASSET_SCHEME}://${token}/${encoded}`;
}
