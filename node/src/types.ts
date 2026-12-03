/**
 * Request and response types. Field names are exactly what the API sends and
 * expects (snake_case), so the API reference applies one to one.
 */

/** DRF page-number pagination envelope used by every list endpoint. */
export interface Paginated<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
}

export interface PageParams {
  page?: number;
  /** Items per page. Default 20, max 100. */
  page_size?: number;
}

export interface RequestExtras {
  /** Abort the request (and any retries). */
  signal?: AbortSignal;
}

// ---------------------------------------------------------------- sending

export interface Attachment {
  filename: string;
  /** Base64-encoded file content. */
  content: string;
  content_type?: string;
  /** Set to embed the file as `<img src="cid:...">`. */
  content_id?: string;
}

export interface SendEmailParams {
  sending_domain_id: string;
  from_email: string;
  from_name: string;
  to_email: string;
  to_name?: string;
  subject: string;
  html_content: string;
  text_content?: string;
  reply_to?: string | null;
  tags?: string[];
  /** Values for `{{tags}}` in the subject and body. */
  variables?: Record<string, string>;
  attachments?: Attachment[];
  /** Adds a one-click unsubscribe header and link. Leave off for transactional mail. */
  list_unsubscribe?: boolean;
  /** ISO 8601 time to send at instead of now. Requires the latest API. */
  scheduled_at?: string | Date;
}

export interface SendOptions extends RequestExtras {
  /**
   * Sent as the `Idempotency-Key` header. Generated for you when omitted, so
   * automatic retries can never send the same email twice.
   */
  idempotencyKey?: string;
}

export interface BulkRecipient {
  email: string;
  name?: string;
  variables?: Record<string, string>;
}

export interface SendBulkParams {
  campaign_name: string;
  sending_domain_id: string;
  from_email: string;
  from_name: string;
  subject: string;
  html_content: string;
  text_content?: string;
  reply_to?: string | null;
  recipients: BulkRecipient[];
  attachments?: Attachment[];
  /** ISO 8601 time to send at instead of now. Requires the latest API. */
  scheduled_at?: string | Date;
}

export type MessageStatus =
  | "queued"
  | "scheduled"
  | "sending"
  | "delivered"
  | "bounced"
  | "failed"
  | "canceled"
  | (string & {});

export interface EmailMessage {
  id: string;
  /** Campaign id for bulk sends, otherwise null. */
  campaign: string | null;
  message_id: string;
  to_email: string;
  to_name: string;
  from_email: string;
  from_name: string;
  subject: string;
  status: MessageStatus;
  sending_domain: string;
  metadata: Record<string, unknown>;
  sent_at: string | null;
  delivered_at: string | null;
  bounce_type: "hard" | "soft" | null;
  bounce_reason: string;
  credits_consumed: number;
  created_at: string;
  updated_at: string;
  [extra: string]: unknown;
}

export interface ListEmailsParams extends PageParams {
  status?: MessageStatus;
  /** Substring match on the recipient. */
  to_email?: string;
  campaign_id?: string;
  /** YYYY-MM-DD */
  from_date?: string;
  /** YYYY-MM-DD */
  to_date?: string;
}

export interface SendAnalytics {
  total: number;
  delivered: number;
  bounced: number;
  failed: number;
  hard_bounces: number;
  soft_bounces: number;
  delivery_rate: number;
  bounce_rate: number;
  campaigns: number;
  suppressed: number;
}

// ---------------------------------------------------------------- domains

export interface DnsCheck {
  ok: boolean;
  reason: string;
}

export interface SendingDomain {
  id: string;
  domain: string;
  verified: boolean;
  spf_verified: boolean;
  dkim_verified: boolean;
  dmarc_verified: boolean;
  verification_details: {
    spf?: DnsCheck;
    dkim?: DnsCheck;
    dmarc?: DnsCheck;
    checked_at?: string;
  } & Record<string, unknown>;
  dkim_selector: string;
  dkim_public_key: string | null;
  status: "pending" | "active" | "suspended" | "failed" | (string & {});
  created_at: string;
  updated_at: string;
}

// -------------------------------------------------------------- templates

export interface EmailTemplate {
  id: string;
  name: string;
  subject: string;
  html_content: string;
  text_content: string;
  /** Custom `{{variables}}` found in the content. Derived by the API. */
  variables: string[];
  attachments: Attachment[];
  created_at: string;
  updated_at: string;
}

export interface TemplateParams {
  name: string;
  subject: string;
  html_content: string;
  text_content?: string;
  attachments?: Attachment[];
}

export interface StarterTemplate {
  key: string;
  name: string;
  subject: string;
  [extra: string]: unknown;
}

// -------------------------------------------------------------- campaigns

export type CampaignStatus =
  | "draft"
  | "scheduled"
  | "sending"
  | "paused"
  | "completed"
  | "failed"
  | (string & {});

export interface Campaign {
  id: string;
  name: string;
  template_id: string | null;
  sending_domain_id: string;
  from_name: string;
  from_email: string;
  reply_to: string | null;
  status: CampaignStatus;
  total_recipients: number;
  sent_count: number;
  delivered_count: number;
  bounced_count: number;
  opened_count: number;
  clicked_count: number;
  scheduled_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  recipient_list: BulkRecipient[];
  created_at: string;
  updated_at: string;
}

export interface CampaignParams {
  name: string;
  sending_domain_id: string;
  from_name: string;
  from_email: string;
  template_id?: string | null;
  reply_to?: string | null;
  recipient_list?: BulkRecipient[];
  scheduled_at?: string | Date | null;
}

// ----------------------------------------------------------- suppressions

export interface Suppression {
  id: string;
  email: string;
  reason: string;
  created_at: string;
  updated_at: string;
}

// ------------------------------------------------------------- validation

export type ValidationMode = "deep" | "fast";

export interface VerifyOptions extends RequestExtras {
  /** "deep" (default) runs an SMTP probe; "fast" skips it and answers in under 100 ms. */
  mode?: ValidationMode;
  /** Include `breakdown` and `metadata` in the result. */
  details?: boolean;
}

export interface ValidationResult {
  id: string;
  email: string;
  status: string;
  score: number;
  verdict: string;
  is_valid: boolean;
  /** valid, invalid, risky, unknown, ... */
  verification_status: string | null;
  sub_status: string | null;
  mode: ValidationMode;
  cached: boolean;
  verified_at: string | null;
  suggestions: string[];
  warnings: string[];
  validation_time: number;
  request_time: number;
  timing: Record<string, number>;
  breakdown?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface StoredValidation {
  id: string;
  email: string;
  status: string;
  score: number;
  verdict: string | null;
  is_valid: boolean | null;
  suggestions: string[];
  warnings: string[];
  validation_time: number;
  created_at: string;
  updated_at: string;
  breakdown?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface BulkValidationJob {
  job_id: string;
  total_emails: number;
  status: string;
  message: string;
  status_url: string;
}

export interface BulkValidationStatus {
  job_id: string;
  status: string;
  progress: number;
  total_emails: number;
  total_processed: number;
  summary: {
    total_validations: number;
    completed_validations: number;
    valid_emails: number;
    invalid_emails: number;
    risky_emails: number;
    avg_score: number;
  };
  created_at: string;
  updated_at: string;
}

// --------------------------------------------------------------- webhooks

export type EmailEventType =
  | "email.sent"
  | "email.delivered"
  | "email.delivery_delayed"
  | "email.bounced"
  | "email.complained"
  | "email.failed"
  | "email.opened"
  | "email.clicked";

export type DomainEventType = "domain.verified" | "domain.failed";
export type WebhookEventType = EmailEventType | DomainEventType;

export interface Webhook {
  id: string;
  url: string;
  events: string[];
  description?: string;
  enabled?: boolean;
  /** Only returned when the endpoint is created or its secret is rotated. */
  secret?: string;
  /** Masked secret shown everywhere else, e.g. "whsec_…abcd". */
  secret_hint?: string;
  last_delivery?: {
    status: "pending" | "succeeded" | "failed";
    event_type: string;
    status_code: number | null;
    created_at: string;
  } | null;
  created_at?: string;
  updated_at?: string;
  [extra: string]: unknown;
}

export interface WebhookParams {
  url: string;
  /** Event types to subscribe to. Empty or omitted = every event. */
  events?: string[];
  description?: string;
  enabled?: boolean;
}

export interface WebhookDelivery {
  id: string;
  event_id: string;
  event_type: string;
  status: "pending" | "succeeded" | "failed";
  attempts: number;
  last_status_code: number | null;
  last_error: string;
  next_attempt_at: string | null;
  delivered_at: string | null;
  created_at: string;
  payload: WebhookEvent;
  [extra: string]: unknown;
}

export interface EmailEventData {
  message_id: string;
  to: string;
  from: string;
  subject: string;
  campaign_id: string | null;
  status: string;
  /** Tags sent as a list are reported as { tag: true }. */
  tags: Record<string, string | boolean>;
  bounce?: { type: string; reason: string };
  click?: { url: string; user_agent: string; ip: string };
  open?: { user_agent: string; ip: string };
}

export interface WebhookEvent<T = Record<string, unknown>> {
  /** `evt_` plus 32 hex characters. Stable across redeliveries: de-duplicate on it. */
  id: string;
  type: WebhookEventType | (string & {});
  /** ISO 8601, UTC. */
  created_at: string;
  data: T;
}

export type EmailWebhookEvent = WebhookEvent<EmailEventData> & { type: EmailEventType };

// ---------------------------------------------------------------- credits

export interface Credits {
  id: string;
  /** Validation credits. */
  credits_remaining: number;
  sending_credits_remaining: number;
  credit_balances: Record<string, unknown>;
  credits_used_this_month: number;
  sending_used_this_month: number;
  sending_usage_percentage: number;
  daily_sending: Record<string, unknown>;
  billing_status: string;
  current_plan: Record<string, unknown> | null;
  [extra: string]: unknown;
}
