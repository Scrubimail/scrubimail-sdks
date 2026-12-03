import { HttpClient, type ClientOptions } from "./http.js";
import {
  Campaigns,
  CreditsResource,
  Domains,
  Emails,
  Suppressions,
  Templates,
  Validation,
  Webhooks,
} from "./resources.js";

export class ScrubiMail {
  readonly emails: Emails;
  readonly validation: Validation;
  readonly domains: Domains;
  readonly templates: Templates;
  readonly campaigns: Campaigns;
  readonly suppressions: Suppressions;
  readonly webhooks: Webhooks;
  readonly credits: CreditsResource;

  /**
   * @param apiKey Your API key. Falls back to the `SCRUBIMAIL_API_KEY` environment variable.
   * Keep it on your server: never ship it to a browser.
   */
  constructor(apiKey?: string, options: ClientOptions = {}) {
    const key = apiKey ?? (typeof process !== "undefined" ? process.env?.SCRUBIMAIL_API_KEY : undefined);
    if (!key) {
      throw new Error("Missing API key. Pass it to new ScrubiMail(key) or set SCRUBIMAIL_API_KEY.");
    }
    const http = new HttpClient(key, options);
    this.emails = new Emails(http);
    this.validation = new Validation(http);
    this.domains = new Domains(http);
    this.templates = new Templates(http);
    this.campaigns = new Campaigns(http);
    this.suppressions = new Suppressions(http);
    this.webhooks = new Webhooks(http);
    this.credits = new CreditsResource(http);
  }
}
