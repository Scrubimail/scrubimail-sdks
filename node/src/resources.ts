import type { HttpClient } from "./http.js";
import { randomUUID } from "node:crypto";
import { verifyWebhook, type HeadersInput, type VerifyWebhookOptions } from "./webhook-verify.js";
import type {
  BulkValidationJob,
  BulkValidationStatus,
  Campaign,
  CampaignParams,
  Credits,
  EmailMessage,
  EmailTemplate,
  ListEmailsParams,
  PageParams,
  Paginated,
  RequestExtras,
  SendAnalytics,
  SendBulkParams,
  SendEmailParams,
  SendOptions,
  SendingDomain,
  StarterTemplate,
  StoredValidation,
  Suppression,
  TemplateParams,
  ValidationResult,
  VerifyOptions,
  Webhook,
  WebhookDelivery,
  WebhookEvent,
  WebhookParams,
} from "./types.js";

const enc = encodeURIComponent;

/** Lists are paginated envelopes; tolerate a bare array too. */
function page<T>(data: Paginated<T> | T[]): Paginated<T> {
  return Array.isArray(data) ? { count: data.length, next: null, previous: null, results: data } : data;
}

function iso(value: string | Date | null | undefined): string | null | undefined {
  return value instanceof Date ? value.toISOString() : value;
}

function withSchedule<T extends { scheduled_at?: string | Date | null }>(params: T) {
  if (params.scheduled_at === undefined) return params;
  return { ...params, scheduled_at: iso(params.scheduled_at) };
}

class Resource {
  constructor(protected readonly http: HttpClient) {}
}

export class Emails extends Resource {
  /**
   * Queues one email (1 sending credit). A fresh `Idempotency-Key` is generated
   * unless you pass your own, which makes automatic retries safe.
   */
  send(params: SendEmailParams, options: SendOptions = {}): Promise<EmailMessage> {
    return this.http.request({
      method: "POST",
      path: "/send/",
      body: withSchedule(params),
      idempotencyKey: options.idempotencyKey ?? randomUUID(),
      signal: options.signal,
    });
  }

  /** Sends to many recipients as a campaign (1 credit per recipient). Returns the campaign. */
  sendBulk(params: SendBulkParams, options: SendOptions = {}): Promise<Campaign> {
    return this.http.request({
      method: "POST",
      path: "/send/bulk/",
      body: withSchedule(params),
      idempotencyKey: options.idempotencyKey ?? randomUUID(),
      signal: options.signal,
    });
  }

  /** Delivery status of one message, by the `message_id` returned from `send`. */
  get(messageId: string, options: RequestExtras = {}): Promise<EmailMessage> {
    return this.http.request({ method: "GET", path: `/send/status/${enc(messageId)}/`, signal: options.signal });
  }

  /** Send history, newest first. */
  async list(params: ListEmailsParams = {}, options: RequestExtras = {}): Promise<Paginated<EmailMessage>> {
    return page(await this.http.request({ method: "GET", path: "/send/history/", query: params, signal: options.signal }));
  }

  /**
   * Cancels a scheduled message before it is sent.
   * Requires the latest API: older deployments answer 404.
   */
  cancel(messageId: string, options: RequestExtras = {}): Promise<EmailMessage> {
    return this.http.request({ method: "POST", path: `/send/${enc(messageId)}/cancel/`, signal: options.signal });
  }

  /** Account-wide sending totals. */
  analytics(options: RequestExtras = {}): Promise<SendAnalytics> {
    return this.http.request({ method: "GET", path: "/send/analytics/", signal: options.signal });
  }
}

export class Validation extends Resource {
  /** Validates one address (1 validation credit). Deep mode by default. */
  verify(email: string, options: VerifyOptions = {}): Promise<ValidationResult> {
    return this.http.request({
      method: "POST",
      path: "/validate/",
      query: { mode: options.mode, details: options.details ? "true" : undefined },
      body: { email },
      signal: options.signal,
    });
  }

  /** A stored single validation by id. */
  get(id: string, options: { details?: boolean } & RequestExtras = {}): Promise<StoredValidation> {
    return this.http.request({
      method: "GET",
      path: `/status/${enc(id)}/`,
      query: { details: options.details ? "true" : undefined },
      signal: options.signal,
    });
  }

  /** Queues a bulk job (up to 10,000 addresses, 1 credit each as they are processed). */
  createBulk(emails: string[], options: RequestExtras = {}): Promise<BulkValidationJob> {
    return this.http.request({ method: "POST", path: "/validate-bulk/", body: { emails }, signal: options.signal });
  }

  /** Progress and summary of a bulk job. Poll until `status` is no longer pending/processing. */
  getBulk(jobId: string | number, options: RequestExtras = {}): Promise<BulkValidationStatus> {
    return this.http.request({ method: "GET", path: `/bulk-status/${enc(String(jobId))}/`, signal: options.signal });
  }
}

export class Domains extends Resource {
  async list(params: PageParams = {}, options: RequestExtras = {}): Promise<Paginated<SendingDomain>> {
    return page(await this.http.request({ method: "GET", path: "/send/domains/", query: params, signal: options.signal }));
  }
  create(domain: string, options: RequestExtras = {}): Promise<SendingDomain> {
    return this.http.request({ method: "POST", path: "/send/domains/", body: { domain }, signal: options.signal });
  }
  get(id: string, options: RequestExtras = {}): Promise<SendingDomain> {
    return this.http.request({ method: "GET", path: `/send/domains/${enc(id)}/`, signal: options.signal });
  }
  /** Re-checks SPF, DKIM and DMARC records and returns the updated domain. */
  verify(id: string, options: RequestExtras = {}): Promise<SendingDomain> {
    return this.http.request({ method: "POST", path: `/send/domains/${enc(id)}/verify/`, signal: options.signal });
  }
  async delete(id: string, options: RequestExtras = {}): Promise<void> {
    await this.http.request({ method: "DELETE", path: `/send/domains/${enc(id)}/`, signal: options.signal });
  }
}

export class Templates extends Resource {
  async list(params: PageParams = {}, options: RequestExtras = {}): Promise<Paginated<EmailTemplate>> {
    return page(await this.http.request({ method: "GET", path: "/send/templates/", query: params, signal: options.signal }));
  }
  create(params: TemplateParams, options: RequestExtras = {}): Promise<EmailTemplate> {
    return this.http.request({ method: "POST", path: "/send/templates/", body: params, signal: options.signal });
  }
  get(id: string, options: RequestExtras = {}): Promise<EmailTemplate> {
    return this.http.request({ method: "GET", path: `/send/templates/${enc(id)}/`, signal: options.signal });
  }
  update(id: string, params: Partial<TemplateParams>, options: RequestExtras = {}): Promise<EmailTemplate> {
    return this.http.request({ method: "PATCH", path: `/send/templates/${enc(id)}/`, body: params, signal: options.signal });
  }
  async delete(id: string, options: RequestExtras = {}): Promise<void> {
    await this.http.request({ method: "DELETE", path: `/send/templates/${enc(id)}/`, signal: options.signal });
  }
  /** Ready-made templates you can copy into your account. */
  starters(options: RequestExtras = {}): Promise<StarterTemplate[]> {
    return this.http.request({ method: "GET", path: "/send/templates/starters/", signal: options.signal });
  }
  fromStarter(key: string, name?: string, options: RequestExtras = {}): Promise<EmailTemplate> {
    return this.http.request({
      method: "POST",
      path: "/send/templates/from-starter/",
      body: { key, ...(name !== undefined && { name }) },
      signal: options.signal,
    });
  }
}

export class Campaigns extends Resource {
  async list(params: PageParams = {}, options: RequestExtras = {}): Promise<Paginated<Campaign>> {
    return page(await this.http.request({ method: "GET", path: "/send/campaigns/", query: params, signal: options.signal }));
  }
  create(params: CampaignParams, options: RequestExtras = {}): Promise<Campaign> {
    return this.http.request({ method: "POST", path: "/send/campaigns/", body: withSchedule(params), signal: options.signal });
  }
  get(id: string, options: RequestExtras = {}): Promise<Campaign> {
    return this.http.request({ method: "GET", path: `/send/campaigns/${enc(id)}/`, signal: options.signal });
  }
  /** Only draft or paused campaigns can be edited. */
  update(id: string, params: Partial<CampaignParams>, options: RequestExtras = {}): Promise<Campaign> {
    return this.http.request({ method: "PATCH", path: `/send/campaigns/${enc(id)}/`, body: withSchedule(params), signal: options.signal });
  }
  async delete(id: string, options: RequestExtras = {}): Promise<void> {
    await this.http.request({ method: "DELETE", path: `/send/campaigns/${enc(id)}/`, signal: options.signal });
  }
  /** Starts (or resumes) a campaign. Charges 1 credit per recipient on first start. */
  start(id: string, options: SendOptions = {}): Promise<Campaign> {
    return this.http.request({
      method: "POST",
      path: `/send/campaigns/${enc(id)}/start/`,
      idempotencyKey: options.idempotencyKey,
      signal: options.signal,
    });
  }
  pause(id: string, options: RequestExtras = {}): Promise<Campaign> {
    return this.http.request({ method: "POST", path: `/send/campaigns/${enc(id)}/pause/`, signal: options.signal });
  }
}

export class Suppressions extends Resource {
  async list(params: PageParams = {}, options: RequestExtras = {}): Promise<Paginated<Suppression>> {
    return page(await this.http.request({ method: "GET", path: "/send/suppressions/", query: params, signal: options.signal }));
  }
  create(params: { email: string; reason?: string }, options: RequestExtras = {}): Promise<Suppression> {
    return this.http.request({ method: "POST", path: "/send/suppressions/", body: params, signal: options.signal });
  }
  async delete(id: string, options: RequestExtras = {}): Promise<void> {
    await this.http.request({ method: "DELETE", path: `/send/suppressions/${enc(id)}/`, signal: options.signal });
  }
}

export class Webhooks extends Resource {
  async list(params: PageParams = {}, options: RequestExtras = {}): Promise<Paginated<Webhook>> {
    return page(await this.http.request({ method: "GET", path: "/send/webhooks/", query: params, signal: options.signal }));
  }
  /** The response includes the signing `secret`. It is shown once: store it. */
  create(params: WebhookParams, options: RequestExtras = {}): Promise<Webhook> {
    return this.http.request({ method: "POST", path: "/send/webhooks/", body: params, signal: options.signal });
  }
  get(id: string, options: RequestExtras = {}): Promise<Webhook> {
    return this.http.request({ method: "GET", path: `/send/webhooks/${enc(id)}/`, signal: options.signal });
  }
  update(id: string, params: Partial<WebhookParams>, options: RequestExtras = {}): Promise<Webhook> {
    return this.http.request({ method: "PATCH", path: `/send/webhooks/${enc(id)}/`, body: params, signal: options.signal });
  }
  async delete(id: string, options: RequestExtras = {}): Promise<void> {
    await this.http.request({ method: "DELETE", path: `/send/webhooks/${enc(id)}/`, signal: options.signal });
  }
  /** Issues a new signing secret. */
  rotateSecret(id: string, options: RequestExtras = {}): Promise<Webhook> {
    return this.http.request({ method: "POST", path: `/send/webhooks/${enc(id)}/rotate-secret/`, signal: options.signal });
  }
  /** Sends a test event to the endpoint. */
  test(id: string, options: RequestExtras = {}): Promise<Record<string, unknown>> {
    return this.http.request({ method: "POST", path: `/send/webhooks/${enc(id)}/test/`, signal: options.signal });
  }
  async deliveries(id: string, params: PageParams = {}, options: RequestExtras = {}): Promise<Paginated<WebhookDelivery>> {
    return page(
      await this.http.request({ method: "GET", path: `/send/webhooks/${enc(id)}/deliveries/`, query: params, signal: options.signal }),
    );
  }
  retryDelivery(id: string, deliveryId: string, options: RequestExtras = {}): Promise<WebhookDelivery> {
    return this.http.request({
      method: "POST",
      path: `/send/webhooks/${enc(id)}/deliveries/${enc(deliveryId)}/retry/`,
      signal: options.signal,
    });
  }
  /** Event types you can subscribe to. */
  eventTypes(options: RequestExtras = {}): Promise<unknown> {
    return this.http.request({ method: "GET", path: "/send/webhooks/event-types/", signal: options.signal });
  }

  /**
   * Verifies a delivery with the raw body, the request headers and the
   * endpoint's secret. Returns the parsed event or throws WebhookVerificationError.
   */
  verify<T extends WebhookEvent = WebhookEvent>(
    payload: string | Uint8Array,
    headers: HeadersInput,
    secret: string,
    options?: VerifyWebhookOptions,
  ): T {
    return verifyWebhook<T>(payload, headers, secret, options);
  }
}

export class CreditsResource extends Resource {
  /** Current balances and usage. */
  get(options: RequestExtras = {}): Promise<Credits> {
    return this.http.request({ method: "GET", path: "/credits/", signal: options.signal });
  }
}
