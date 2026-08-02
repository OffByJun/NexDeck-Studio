import type { AssetRecord } from '@nexdeck/document-schema';
import { useEditorStore } from './store';

/**
 * Builds the URL the renderer uses to load a project asset.
 *
 * The scheme is served by the main process and resolves only inside the assets
 * folder of a project the user opened, so the renderer never handles — or even
 * learns — a filesystem path. The token comes from the project handle.
 */
export const ASSET_SCHEME = 'nexdeck-asset';

export function buildAssetUrl(assetToken: string, relativePath: string): string {
  const encoded = relativePath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `${ASSET_SCHEME}://${assetToken}/${encoded}`;
}

/**
 * Resolver passed to `renderer-core`, which needs to turn an asset id into a
 * URL without knowing anything about Electron or about how this app serves
 * files. The exporter supplies a different one that points at bundled files.
 */
export function createAssetUrlResolver(
  assetToken: string | undefined,
  assets: Readonly<Record<string, AssetRecord>>,
): (assetId: string) => string | undefined {
  return (assetId: string) => {
    const record = assets[assetId];
    if (!record || !assetToken) return undefined;
    return buildAssetUrl(assetToken, record.path);
  };
}

/** Hook form, for components that render nodes. */
export function useAssetUrlResolver(): (assetId: string) => string | undefined {
  const assetToken = useEditorStore((s) => s.handle?.assetToken);
  const assets = useEditorStore((s) => s.document?.assets.assets) ?? {};
  return createAssetUrlResolver(assetToken, assets);
}
