/**
 * Intrinsic dimensions from an image file's header.
 *
 * Parsed by hand rather than with a library: the app needs width and height for
 * five formats to place an imported image at its natural size, and a native
 * image dependency would add a rebuild step to every install for that. Anything
 * unrecognised returns `undefined`, and the caller falls back to a default box —
 * a wrong guess would be worse than an obvious placeholder size.
 */
export interface ImageInfo {
  readonly width: number;
  readonly height: number;
}

export function readImageInfo(data: Uint8Array, mimeType: string): ImageInfo | undefined {
  if (mimeType === 'image/svg+xml') return readSvg(data);
  if (isPng(data)) return readPng(data);
  if (isGif(data)) return readGif(data);
  if (isWebp(data)) return readWebp(data);
  if (isJpeg(data)) return readJpeg(data);
  return undefined;
}

const view = (data: Uint8Array): DataView =>
  new DataView(data.buffer, data.byteOffset, data.byteLength);

function isPng(d: Uint8Array): boolean {
  return d.length > 24 && d[0] === 0x89 && d[1] === 0x50 && d[2] === 0x4e && d[3] === 0x47;
}

function readPng(d: Uint8Array): ImageInfo {
  const v = view(d);
  // IHDR is always the first chunk: 8-byte signature, 4-byte length, 4-byte type.
  return { width: v.getUint32(16), height: v.getUint32(20) };
}

function isGif(d: Uint8Array): boolean {
  return d.length > 10 && d[0] === 0x47 && d[1] === 0x49 && d[2] === 0x46;
}

function readGif(d: Uint8Array): ImageInfo {
  const v = view(d);
  return { width: v.getUint16(6, true), height: v.getUint16(8, true) };
}

function isWebp(d: Uint8Array): boolean {
  return (
    d.length > 30 &&
    d[0] === 0x52 &&
    d[1] === 0x49 &&
    d[2] === 0x46 &&
    d[3] === 0x46 &&
    d[8] === 0x57 &&
    d[9] === 0x45 &&
    d[10] === 0x42 &&
    d[11] === 0x50
  );
}

function readWebp(d: Uint8Array): ImageInfo | undefined {
  const v = view(d);
  const format = String.fromCharCode(d[12]!, d[13]!, d[14]!, d[15]!);
  if (format === 'VP8 ') {
    return { width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff };
  }
  if (format === 'VP8L') {
    const bits = v.getUint32(21, true);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (format === 'VP8X') {
    const w = (d[24]! | (d[25]! << 8) | (d[26]! << 16)) + 1;
    const h = (d[27]! | (d[28]! << 8) | (d[29]! << 16)) + 1;
    return { width: w, height: h };
  }
  return undefined;
}

function isJpeg(d: Uint8Array): boolean {
  return d.length > 4 && d[0] === 0xff && d[1] === 0xd8;
}

/**
 * Walks JPEG segments to the first frame header.
 *
 * JPEG has no fixed dimension offset — the size lives in whichever SOFn marker
 * appears, after an arbitrary number of metadata segments — so this has to
 * iterate. The loop is bounded by the buffer length, so a malformed file
 * terminates rather than hanging the import.
 */
function readJpeg(d: Uint8Array): ImageInfo | undefined {
  const v = view(d);
  let offset = 2;
  while (offset + 9 < d.length) {
    if (d[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = d[offset + 1] as number;
    // SOF0-SOF15, excluding the non-frame markers DHT (c4), JPGA (c8) and DAC (cc).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: v.getUint16(offset + 5), width: v.getUint16(offset + 7) };
    }
    const length = v.getUint16(offset + 2);
    if (length <= 0) return undefined;
    offset += 2 + length;
  }
  return undefined;
}

/** SVG has no binary header; the size comes from width/height or the viewBox. */
function readSvg(d: Uint8Array): ImageInfo | undefined {
  const text = new TextDecoder().decode(d.slice(0, 4096));
  const width = /\bwidth\s*=\s*["']([\d.]+)/.exec(text);
  const height = /\bheight\s*=\s*["']([\d.]+)/.exec(text);
  if (width && height) {
    return { width: Math.round(Number(width[1])), height: Math.round(Number(height[1])) };
  }
  const viewBox = /\bviewBox\s*=\s*["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)/.exec(text);
  if (viewBox) {
    return { width: Math.round(Number(viewBox[1])), height: Math.round(Number(viewBox[2])) };
  }
  return undefined;
}

const MIME_BY_EXTENSION: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.hdr': 'image/vnd.radiance',
  '.json': 'application/json',
  '.csv': 'text/csv',
  '.glsl': 'text/plain',
  '.frag': 'text/plain',
  '.vert': 'text/plain',
};

export function mimeTypeFor(extension: string): string {
  return MIME_BY_EXTENSION[extension.toLowerCase()] ?? 'application/octet-stream';
}

/** Maps a file extension to the asset kind the manifest records. */
export function assetKindFor(extension: string): string {
  const mime = mimeTypeFor(extension);
  if (extension.toLowerCase() === '.svg') return 'svg';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('font/')) return 'font';
  if (mime.startsWith('model/')) return 'model';
  if (extension.toLowerCase() === '.hdr') return 'hdri';
  if (['.glsl', '.frag', '.vert'].includes(extension.toLowerCase())) return 'shader';
  if (extension.toLowerCase() === '.json') return 'json';
  if (extension.toLowerCase() === '.csv') return 'csv';
  return 'other';
}
