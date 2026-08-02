/**
 * A explicit success/failure value.
 *
 * Command execution, validation and project IO all return `Result` rather than
 * throwing, because these paths cross the IPC boundary where a thrown Error
 * loses its structure. Genuinely exceptional situations (programmer error) still
 * throw.
 */
export type Result<T, E = NexDeckError> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

export function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

export function err<E>(error: E): Result<never, E> {
  return { ok: false, error };
}

export function isOk<T, E>(r: Result<T, E>): r is { readonly ok: true; readonly value: T } {
  return r.ok;
}

export function isErr<T, E>(r: Result<T, E>): r is { readonly ok: false; readonly error: E } {
  return !r.ok;
}

/** Unwraps a result, throwing on failure. Only for call sites that cannot fail. */
export function unwrap<T, E>(r: Result<T, E>): T {
  if (r.ok) return r.value;
  throw r.error instanceof Error ? r.error : new Error(String(r.error));
}

/**
 * Structured error codes.
 *
 * The code drives programmatic handling (retry, migrate, re-link asset); the
 * `message` is the human-readable sentence shown in the UI. Stack traces are
 * kept in `cause` and surfaced only behind "show details".
 */
export type NexDeckErrorCode =
  | 'VALIDATION_FAILED'
  | 'SCHEMA_VERSION_UNSUPPORTED'
  | 'MIGRATION_FAILED'
  | 'PROJECT_NOT_FOUND'
  | 'PROJECT_CORRUPT'
  | 'NODE_NOT_FOUND'
  | 'SLIDE_NOT_FOUND'
  | 'ASSET_NOT_FOUND'
  | 'COMMAND_UNKNOWN'
  | 'COMMAND_FAILED'
  | 'COMMAND_INVALID_PAYLOAD'
  | 'ILLEGAL_HIERARCHY'
  | 'PATH_NOT_ALLOWED'
  | 'IO_FAILED'
  | 'CANCELLED'
  | 'INTERNAL';

export interface NexDeckErrorJson {
  readonly name: 'NexDeckError';
  readonly code: NexDeckErrorCode;
  readonly message: string;
  readonly details?: Record<string, unknown>;
  readonly causeText?: string;
}

/** An error that is safe to serialize across IPC and to show to the user. */
export class NexDeckError extends Error {
  override readonly name = 'NexDeckError';
  readonly code: NexDeckErrorCode;
  readonly details: Record<string, unknown> | undefined;

  constructor(
    code: NexDeckErrorCode,
    message: string,
    options?: { details?: Record<string, unknown>; cause?: unknown },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.code = code;
    this.details = options?.details;
  }

  toJSON(): NexDeckErrorJson {
    const causeText =
      this.cause instanceof Error
        ? (this.cause.stack ?? this.cause.message)
        : this.cause !== undefined
          ? String(this.cause)
          : undefined;
    return {
      name: 'NexDeckError',
      code: this.code,
      message: this.message,
      ...(this.details !== undefined ? { details: this.details } : {}),
      ...(causeText !== undefined ? { causeText } : {}),
    };
  }

  static from(value: unknown, fallbackCode: NexDeckErrorCode = 'INTERNAL'): NexDeckError {
    if (value instanceof NexDeckError) return value;
    if (isNexDeckErrorJson(value)) {
      return new NexDeckError(value.code, value.message, {
        ...(value.details !== undefined ? { details: value.details } : {}),
        ...(value.causeText !== undefined ? { cause: value.causeText } : {}),
      });
    }
    if (value instanceof Error) {
      return new NexDeckError(fallbackCode, value.message, { cause: value });
    }
    return new NexDeckError(fallbackCode, String(value));
  }
}

export function isNexDeckErrorJson(value: unknown): value is NexDeckErrorJson {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { name?: unknown }).name === 'NexDeckError' &&
    typeof (value as { code?: unknown }).code === 'string' &&
    typeof (value as { message?: unknown }).message === 'string'
  );
}

/** Shorthand for `err(new NexDeckError(...))`. */
export function fail(
  code: NexDeckErrorCode,
  message: string,
  options?: { details?: Record<string, unknown>; cause?: unknown },
): Result<never, NexDeckError> {
  return err(new NexDeckError(code, message, options));
}
