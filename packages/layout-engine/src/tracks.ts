/**
 * CSS grid track parsing.
 *
 * A deliberately small subset — `<n>px`, `<n>fr`, `<n>%`, `auto` and
 * `repeat(<n>, <track>)`. The document stores the CSS string so that what the
 * user typed survives round-tripping and exports verbatim; the engine only
 * needs to understand enough of it to place children on the canvas. Anything it
 * cannot parse degrades to `auto` rather than throwing, because a typo in a
 * track list must not make the slide unopenable.
 */

export interface Track {
  readonly kind: 'fixed' | 'fraction' | 'auto';
  /** Pixels for `fixed`, flex factor for `fraction`, unused for `auto`. */
  readonly value: number;
}

const AUTO: Track = { kind: 'auto', value: 0 };

export function parseTrackList(input: string | undefined, containerSize: number): Track[] {
  if (!input || input.trim().length === 0) return [];

  const expanded = expandRepeats(input.trim());
  const parts = expanded.split(/\s+/).filter(Boolean);
  return parts.map((part) => parseTrack(part, containerSize));
}

function expandRepeats(input: string): string {
  // Only one level of `repeat()` is supported; nesting is not valid CSS anyway.
  return input.replace(
    /repeat\(\s*(\d+)\s*,\s*([^)]+)\)/g,
    (_match, count: string, body: string) => {
      const n = Math.min(Number(count), 1000); // guard against repeat(999999, 1fr)
      return Array.from({ length: n }, () => body.trim()).join(' ');
    },
  );
}

function parseTrack(part: string, containerSize: number): Track {
  if (part === 'auto' || part === 'min-content' || part === 'max-content') return AUTO;

  const fr = /^([\d.]+)fr$/.exec(part);
  if (fr) return { kind: 'fraction', value: Number(fr[1]) };

  const px = /^([\d.]+)px$/.exec(part);
  if (px) return { kind: 'fixed', value: Number(px[1]) };

  const pct = /^([\d.]+)%$/.exec(part);
  if (pct) return { kind: 'fixed', value: (Number(pct[1]) / 100) * containerSize };

  const bare = /^([\d.]+)$/.exec(part);
  if (bare) return { kind: 'fixed', value: Number(bare[1]) };

  return AUTO;
}

/**
 * Distributes `available` pixels across tracks.
 *
 * `auto` tracks take their content size (supplied by the caller), fixed tracks
 * take their declared size, and whatever is left is split between `fr` tracks
 * in proportion to their factors. Negative leftovers are clamped to zero rather
 * than producing negative track sizes.
 */
export function resolveTracks(
  tracks: readonly Track[],
  available: number,
  gap: number,
  autoSizes: readonly number[] = [],
): number[] {
  if (tracks.length === 0) return [];

  const totalGap = gap * Math.max(0, tracks.length - 1);
  let consumed = totalGap;
  let fractionTotal = 0;

  const sizes = tracks.map((track, i) => {
    if (track.kind === 'fixed') {
      consumed += track.value;
      return track.value;
    }
    if (track.kind === 'auto') {
      const size = autoSizes[i] ?? 0;
      consumed += size;
      return size;
    }
    fractionTotal += track.value;
    return 0;
  });

  if (fractionTotal > 0) {
    const leftover = Math.max(0, available - consumed);
    tracks.forEach((track, i) => {
      if (track.kind === 'fraction') {
        sizes[i] = (leftover * track.value) / fractionTotal;
      }
    });
  }

  return sizes;
}
