export interface ErrorDetail {
  field: string;
  issue: string;
}

export interface ScrubiMailErrorInit {
  status?: number;
  code?: string;
  message: string;
  requestId?: string;
  details?: ErrorDetail[];
  meta?: Record<string, unknown>;
  body?: unknown;
  retryAfter?: number;
}

/** Base class for every error thrown by the SDK. */
export class ScrubiMailError extends Error {
  /** HTTP status, or undefined when no response was received. */
  readonly status: number | undefined;
  /** Stable machine-readable code from the API, e.g. "validation_error". */
  readonly code: string | undefined;
  /** Value of the `X-Request-ID` response header, when the API sent one. */
  readonly requestId: string | undefined;
  /** Per-field problems, when the API listed them. */
  readonly details: ErrorDetail[];
  /** Extra fields from the error body (`error.meta`, or top-level extras such as `limit`). */
  readonly meta: Record<string, unknown>;
  /** The parsed response body, or the raw text when it was not JSON. */
  readonly body: unknown;

  constructor(init: ScrubiMailErrorInit) {
    super(init.message);
    this.name = new.target.name;
    this.status = init.status;
    this.code = init.code;
    this.requestId = init.requestId;
    this.details = init.details ?? [];
    this.meta = init.meta ?? {};
    this.body = init.body;
  }
}

/** 401 or 403: missing, invalid or deactivated key, or the key lacks the endpoint's scope. */
export class AuthenticationError extends ScrubiMailError {}

/** 402: not enough credits for the request. */
export class InsufficientCreditsError extends ScrubiMailError {}

/** 429: plan rate limit or daily sending limit. */
export class RateLimitError extends ScrubiMailError {
  /** Seconds to wait before retrying, from `Retry-After`. */
  readonly retryAfter: number | undefined;
  constructor(init: ScrubiMailErrorInit) {
    super(init);
    this.retryAfter = init.retryAfter;
  }
}

/** 400 or 422: the request was rejected. See `details` for the offending fields. */
export class ValidationError extends ScrubiMailError {}

/** 404. */
export class NotFoundError extends ScrubiMailError {}

/** 5xx. */
export class ServerError extends ScrubiMailError {}

/** The request never produced a response: DNS, connection reset, timeout. */
export class ConnectionError extends ScrubiMailError {
  override readonly cause: unknown;
  constructor(message: string, cause?: unknown) {
    super({ message });
    this.cause = cause;
  }
}

/** Thrown by `webhooks.verify` / `verifyWebhook` when a delivery cannot be trusted. */
export class WebhookVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebhookVerificationError";
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * Builds the right error subclass from a non-2xx response.
 *
 * The API answers with `{success: false, error: {code, message, details, meta}}`.
 * Some sending endpoints answer with `{error: "message", code?, ...}`, and
 * framework-level failures may be plain text or HTML; all are handled.
 */
export function errorFromResponse(
  status: number,
  body: unknown,
  headers: Headers,
): ScrubiMailError {
  let code: string | undefined;
  let message: string | undefined;
  let details: ErrorDetail[] = [];
  let meta: Record<string, unknown> = {};

  const root = asRecord(body);
  const err = root?.error;
  const envelope = asRecord(err);
  if (envelope) {
    if (typeof envelope.code === "string") code = envelope.code;
    if (typeof envelope.message === "string") message = envelope.message;
    if (Array.isArray(envelope.details)) {
      details = envelope.details.filter(
        (d): d is ErrorDetail => !!asRecord(d) && typeof (d as ErrorDetail).issue === "string",
      );
    }
    meta = asRecord(envelope.meta) ?? {};
  } else if (typeof err === "string") {
    message = err;
    if (root && typeof root.code === "string") code = root.code;
    const { error: _e, code: _c, ...extras } = root ?? {};
    meta = extras;
  } else if (root && typeof root.detail === "string") {
    message = root.detail;
  }

  message ??= `Request failed with status ${status}`;

  const retryHeader = headers.get("retry-after");
  let retryAfter: number | undefined;
  if (retryHeader !== null) {
    const seconds = Number(retryHeader);
    if (Number.isFinite(seconds)) retryAfter = Math.max(0, seconds);
    else {
      const at = Date.parse(retryHeader);
      if (!Number.isNaN(at)) retryAfter = Math.max(0, Math.ceil((at - Date.now()) / 1000));
    }
  }
  if (retryAfter === undefined && typeof meta.retry_after === "number") retryAfter = meta.retry_after;

  const init: ScrubiMailErrorInit = {
    status,
    message,
    details,
    meta,
    body,
    ...(code !== undefined && { code }),
    ...(retryAfter !== undefined && { retryAfter }),
  };
  const requestId = headers.get("x-request-id");
  if (requestId) init.requestId = requestId;

  if (status === 401 || status === 403) return new AuthenticationError(init);
  if (status === 402) return new InsufficientCreditsError(init);
  if (status === 429) return new RateLimitError(init);
  if (status === 400 || status === 422) return new ValidationError(init);
  if (status === 404) return new NotFoundError(init);
  if (status >= 500) return new ServerError(init);
  return new ScrubiMailError(init);
}
