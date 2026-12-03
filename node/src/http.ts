import { ConnectionError, ScrubiMailError, errorFromResponse } from "./errors.js";
import { VERSION } from "./version.js";

export const DEFAULT_BASE_URL = "https://api.scrubimail.com/scrubimail/api/v1";
export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_RETRIES = 2;
/** A Retry-After longer than this is surfaced as an error instead of being waited out. */
const MAX_RETRY_WAIT_SECONDS = 60;

export type FetchLike = typeof fetch;

export interface ClientOptions {
  /** API root. Defaults to https://api.scrubimail.com/scrubimail/api/v1 */
  baseUrl?: string;
  /** Per-attempt timeout in milliseconds. Default 30000. */
  timeout?: number;
  /** Retries after the first attempt for network errors, 429 and 5xx. Default 2. */
  maxRetries?: number;
  /** Custom fetch implementation (proxies, tests). Defaults to the global fetch. */
  fetch?: FetchLike;
}

export interface RequestOptions {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  query?: object | undefined;
  body?: unknown;
  idempotencyKey?: string | undefined;
  /** Per-call overrides. */
  timeout?: number | undefined;
  maxRetries?: number | undefined;
  signal?: AbortSignal | undefined;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class HttpClient {
  readonly baseUrl: string;
  readonly timeout: number;
  readonly maxRetries: number;
  private readonly apiKey: string;
  private readonly fetchImpl: FetchLike;
  /** Overridable in tests so backoff does not slow them down. */
  sleep: (ms: number) => Promise<void> = sleep;

  constructor(apiKey: string, options: ClientOptions = {}) {
    this.apiKey = apiKey;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    const f = options.fetch ?? (typeof fetch === "function" ? fetch : undefined);
    if (!f) throw new Error("No global fetch found. Use Node 18+ or pass a fetch implementation.");
    this.fetchImpl = f;
  }

  private url(path: string, query?: object): string {
    const url = new URL(this.baseUrl + path);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value === undefined || value === null) continue;
      url.searchParams.set(key, String(value));
    }
    return url.toString();
  }

  /** Delay before retry number `attempt` (0-based): exponential, capped at 8 s, full jitter on the upper half. */
  private backoff(attempt: number): number {
    const base = Math.min(8000, 500 * 2 ** attempt);
    return base / 2 + Math.random() * (base / 2);
  }

  async request<T>(opts: RequestOptions): Promise<T> {
    const headers: Record<string, string> = {
      "X-API-Key": this.apiKey,
      Accept: "application/json",
      "User-Agent": `scrubimail-node/${VERSION}`,
    };
    let body: string | undefined;
    if (opts.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(opts.body);
    }
    if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;

    // A POST/PATCH may only be repeated when the server can de-duplicate it.
    const replaySafe =
      opts.method === "GET" || opts.method === "DELETE" || opts.method === "PUT" || !!opts.idempotencyKey;
    const maxRetries = replaySafe ? (opts.maxRetries ?? this.maxRetries) : 0;
    const timeout = opts.timeout ?? this.timeout;
    const url = this.url(opts.path, opts.query);

    for (let attempt = 0; ; attempt++) {
      const last = attempt >= maxRetries;
      let response: Response;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error("timeout")), timeout);
      const onAbort = () => controller.abort(opts.signal?.reason);
      opts.signal?.addEventListener("abort", onAbort, { once: true });
      try {
        if (opts.signal?.aborted) throw opts.signal.reason ?? new Error("aborted");
        response = await this.fetchImpl(url, {
          method: opts.method,
          headers,
          ...(body !== undefined && { body }),
          signal: controller.signal,
        });
      } catch (cause) {
        clearTimeout(timer);
        opts.signal?.removeEventListener("abort", onAbort);
        if (opts.signal?.aborted) throw cause; // the caller cancelled: never retry
        if (last) {
          const timedOut = controller.signal.aborted;
          throw new ConnectionError(
            timedOut ? `Request timed out after ${timeout} ms` : `Network error: ${(cause as Error)?.message ?? cause}`,
            cause,
          );
        }
        await this.sleep(this.backoff(attempt));
        continue;
      }
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);

      if (response.ok) return (await parseBody(response)) as T;

      const error = errorFromResponse(response.status, await parseBody(response), response.headers);
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || last) throw error;

      let wait = this.backoff(attempt);
      const retryAfter = (error as { retryAfter?: number }).retryAfter;
      if (retryAfter !== undefined) {
        if (retryAfter > MAX_RETRY_WAIT_SECONDS) throw error;
        wait = Math.max(wait, retryAfter * 1000);
      }
      await this.sleep(wait);
    }
  }
}

async function parseBody(response: Response): Promise<unknown> {
  if (response.status === 204) return null;
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    if (response.ok) {
      throw new ScrubiMailError({
        status: response.status,
        message: "The API returned a response that is not valid JSON.",
        body: text.slice(0, 500),
      });
    }
    return text.slice(0, 500);
  }
}
