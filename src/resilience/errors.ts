/** Why a call to a source failed. The kind decides whether a retry can help. */
export type FailureKind =
  | 'network' // no answer at all: DNS, refused, offline, CORS
  | 'timeout' // no complete answer in time
  | 'http' // an answer with an error status
  | 'schema' // an answer in a shape we do not understand
  | 'outdated' // a well-formed answer with values too old to call live
  | 'expired' // a timetable whose last day has passed
  | 'breaker-open'; // we did not even ask

export class SourceError extends Error {
  readonly kind: FailureKind;
  readonly status: number | undefined;
  readonly retryAfterMs: number | undefined;

  constructor(
    kind: FailureKind,
    message: string,
    details: { status?: number; retryAfterMs?: number | undefined; cause?: unknown } = {},
  ) {
    super(message, { cause: details.cause });
    this.name = 'SourceError';
    this.kind = kind;
    this.status = details.status;
    this.retryAfterMs = details.retryAfterMs;
  }

  /** A changed schema or a 404 will be just as wrong in a second; asking again is only noise. */
  get retryable(): boolean {
    if (this.kind === 'network' || this.kind === 'timeout') return true;
    if (this.kind === 'http') return this.status === 429 || (this.status ?? 0) >= 500;
    return false;
  }
}

export const toSourceError = (error: unknown): SourceError =>
  error instanceof SourceError
    ? error
    : new SourceError('network', error instanceof Error ? error.message : String(error), { cause: error });
