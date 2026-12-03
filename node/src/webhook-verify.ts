import { createHmac, timingSafeEqual } from "node:crypto";
import { WebhookVerificationError } from "./errors.js";
import type { WebhookEvent } from "./types.js";

export const SIGNATURE_HEADER = "ScrubiMail-Signature";
export const EVENT_ID_HEADER = "ScrubiMail-Event-Id";
export const DEFAULT_TOLERANCE_SECONDS = 300;

export type HeadersInput =
  | Headers
  | Record<string, string | string[] | undefined>
  | Iterable<readonly [string, string]>;

export interface VerifyWebhookOptions {
  /** Maximum clock difference in seconds. Default 300. */
  tolerance?: number;
  /** Receiver clock in unix seconds. For tests; defaults to the current time. */
  now?: number;
}

function getHeader(headers: HeadersInput, name: string): string | undefined {
  const wanted = name.toLowerCase();
  if (typeof (headers as Headers).get === "function") {
    return (headers as Headers).get(name) ?? undefined;
  }
  const entries: Iterable<readonly [string, unknown]> =
    Symbol.iterator in Object(headers)
      ? (headers as Iterable<readonly [string, string]>)
      : Object.entries(headers as Record<string, unknown>);
  for (const [key, value] of entries) {
    if (key.toLowerCase() !== wanted) continue;
    if (Array.isArray(value)) return value.join(",");
    return value === undefined ? undefined : String(value);
  }
  return undefined;
}

function parseSignature(header: string): { timestamp: number; signatures: string[] } {
  let timestamp: number | undefined;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key === "t" && /^\d{1,15}$/.test(value)) timestamp = Number(value);
    else if (key === "v1" && value) signatures.push(value);
  }
  if (timestamp === undefined) throw new WebhookVerificationError("Signature header has no valid timestamp (t=).");
  if (signatures.length === 0) throw new WebhookVerificationError("Signature header has no v1 signature.");
  return { timestamp, signatures };
}

/**
 * Verifies a ScrubiMail webhook delivery and returns the parsed event.
 *
 * Pass the RAW request body, exactly as received: parsing and re-serialising
 * it changes the bytes and the signature will not match.
 *
 * @throws WebhookVerificationError when the signature or timestamp is wrong.
 */
export function verifyWebhook<T extends WebhookEvent = WebhookEvent>(
  payload: string | Uint8Array,
  headers: HeadersInput,
  secret: string,
  options: VerifyWebhookOptions = {},
): T {
  if (typeof payload !== "string" && !(payload instanceof Uint8Array)) {
    throw new WebhookVerificationError(
      "Payload must be the raw request body (string or Buffer), not a parsed object.",
    );
  }
  if (!secret) throw new WebhookVerificationError("Webhook secret is missing.");
  const header = getHeader(headers, SIGNATURE_HEADER);
  if (!header) throw new WebhookVerificationError(`Missing ${SIGNATURE_HEADER} header.`);

  const { timestamp, signatures } = parseSignature(header);
  const body = typeof payload === "string" ? Buffer.from(payload, "utf8") : Buffer.from(payload);

  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.`, "utf8")
    .update(body)
    .digest();

  let matched = false;
  for (const candidate of signatures) {
    // Only well-formed hex of the right length can match; the length is not secret.
    if (!/^[0-9a-fA-F]{64}$/.test(candidate)) continue;
    if (timingSafeEqual(expected, Buffer.from(candidate, "hex"))) matched = true;
  }
  if (!matched) throw new WebhookVerificationError("No matching signature found.");

  const tolerance = options.tolerance ?? DEFAULT_TOLERANCE_SECONDS;
  const now = options.now ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - timestamp) > tolerance) {
    throw new WebhookVerificationError("Timestamp is outside the tolerance window.");
  }

  try {
    return JSON.parse(body.toString("utf8")) as T;
  } catch {
    throw new WebhookVerificationError("Payload is not valid JSON.");
  }
}
