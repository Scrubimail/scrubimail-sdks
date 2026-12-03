import { ScrubiMail } from "./client.js";

export { ScrubiMail };
export default ScrubiMail;
export { DEFAULT_BASE_URL } from "./http.js";
export type { ClientOptions, FetchLike } from "./http.js";
export {
  AuthenticationError,
  ConnectionError,
  InsufficientCreditsError,
  NotFoundError,
  RateLimitError,
  ScrubiMailError,
  ServerError,
  ValidationError,
  WebhookVerificationError,
} from "./errors.js";
export type { ErrorDetail } from "./errors.js";
export { verifyWebhook, SIGNATURE_HEADER, EVENT_ID_HEADER } from "./webhook-verify.js";
export type { HeadersInput, VerifyWebhookOptions } from "./webhook-verify.js";
export { VERSION } from "./version.js";
export * from "./types.js";
