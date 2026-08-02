import { NexDeckError } from '@nexdeck/shared';

/**
 * Fetching remote data sources.
 *
 * Done in the main process, not the renderer, for two reasons: the renderer's
 * Content-Security-Policy deliberately allows no outbound connections, and
 * widening it for data sources would open the same door to anything else
 * running in the page — including imported SVG or a plugin.
 *
 * A fetch here is therefore an explicit, audited capability rather than an
 * ambient one, and it is only ever reached through a URL the user typed into a
 * data source.
 */
export class DataService {
  /** How long a source fetch may take before it is abandoned. */
  readonly #timeoutMs: number;
  /** Cap on the response size, so a wrong URL cannot exhaust memory. */
  readonly #maxBytes: number;

  constructor(options: { timeoutMs?: number; maxBytes?: number } = {}) {
    this.#timeoutMs = options.timeoutMs ?? 15_000;
    this.#maxBytes = options.maxBytes ?? 16 * 1024 * 1024;
  }

  async fetchSource(options: {
    url: string;
    headers?: Record<string, string>;
  }): Promise<{ payload: unknown; fetchedAt: number }> {
    let parsed: URL;
    try {
      parsed = new URL(options.url);
    } catch {
      throw new NexDeckError('VALIDATION_FAILED', `"${options.url}" is not a valid URL.`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new NexDeckError(
        'VALIDATION_FAILED',
        `Only http and https data sources can be fetched. "${parsed.protocol}" was refused.`,
      );
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.#timeoutMs);

    try {
      const response = await fetch(parsed.toString(), {
        headers: options.headers ?? {},
        signal: controller.signal,
        redirect: 'follow',
      });

      if (!response.ok) {
        throw new NexDeckError(
          'IO_FAILED',
          `The data source returned ${response.status} ${response.statusText}.`,
          { details: { url: parsed.toString(), status: response.status } },
        );
      }

      const length = Number(response.headers.get('content-length') ?? '0');
      if (length > this.#maxBytes) {
        throw new NexDeckError(
          'IO_FAILED',
          `That data source is ${Math.round(length / 1024 / 1024)} MB, which is larger than a deck should embed.`,
        );
      }

      const text = await response.text();
      if (text.length > this.#maxBytes) {
        throw new NexDeckError('IO_FAILED', 'The data source response was too large to embed.');
      }

      const contentType = response.headers.get('content-type') ?? '';
      // CSV is returned as text and parsed by the shared evaluator, so the
      // editor and the exported deck split columns the same way.
      const payload =
        contentType.includes('json') || text.trim().startsWith('{') || text.trim().startsWith('[')
          ? (JSON.parse(text) as unknown)
          : text;

      return { payload, fetchedAt: Date.now() };
    } catch (cause) {
      if (cause instanceof NexDeckError) throw cause;
      if (cause instanceof Error && cause.name === 'AbortError') {
        throw new NexDeckError(
          'IO_FAILED',
          `The data source did not respond within ${this.#timeoutMs / 1000} seconds.`,
        );
      }
      throw new NexDeckError('IO_FAILED', 'The data source could not be fetched.', { cause });
    } finally {
      clearTimeout(timeout);
    }
  }
}
