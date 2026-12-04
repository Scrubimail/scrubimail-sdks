# scrubimail (Node.js)

Official Node.js and TypeScript SDK for [ScrubiMail](https://scrubimail.com): email validation, sending and webhooks.

This is a new package (0.1.0). The API it wraps is stable, but expect small changes to the SDK surface before 1.0. It has no runtime dependencies, uses the built-in `fetch`, and needs Node 18 or later. Use it on your server only: never ship your API key to a browser.

```sh
npm install scrubimail
```

## Before you start

You need three things from your ScrubiMail account. Validation only needs the first.

1. **An API key.** Sign in at [app.scrubimail.com](https://app.scrubimail.com), open **API Keys** and create a key. The full key is shown **once**: copy it straight away, because ScrubiMail only stores a hash of it. You can limit a key to certain scopes (for example `send` and `history` only); a key with no scopes selected can call everything.
2. **A verified sending domain** (for sending only). Go to **Send Email → Domains**, add your domain, publish the DNS records it shows (SPF, DKIM and DMARC), and click **Verify**. The [sending setup guide](https://scrubimail.com/docs/sending-setup) walks through it.
3. **The domain's ID.** It's shown on the domain's card under **Send Email → Domains**, and you pass it as `sending_domain_id` when you send. You can also look it up with the SDK: `await scrubimail.domains.list()`.

Keep the key out of your code. Put it in an environment variable, for example in a `.env` file that is not committed:

```sh
SCRUBIMAIL_API_KEY=your_api_key_here
SCRUBIMAIL_DOMAIN_ID=your_domain_id_here   # optional: only your own code reads this
```

Then `new ScrubiMail()` picks it up automatically, or pass it yourself with `new ScrubiMail(process.env.SCRUBIMAIL_API_KEY)`. Node does not read `.env` files on its own: use `node --env-file=.env app.js` (Node 20.6+), `dotenv`, or your framework's env support (Next.js, Remix and others load `.env` for you).

Use the SDK on your server only. Anyone who sees your API key can send email as you, so never put it in browser or mobile app code.

## Quickstart

```ts
import { ScrubiMail } from "scrubimail";

const scrubimail = new ScrubiMail(process.env.SCRUBIMAIL_API_KEY); // or omit: reads SCRUBIMAIL_API_KEY

// Validate an address
const check = await scrubimail.validation.verify("ada@example.com"); // { mode: "fast" } skips the SMTP probe
console.log(check.verification_status, check.is_valid);

// Send an email (needs a verified sending domain)
const message = await scrubimail.emails.send({
  sending_domain_id: "a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
  from_email: "hello@yourcompany.com",
  from_name: "Your Company",
  to_email: "ada@example.com",
  subject: "Welcome, {{first_name|there}}",
  html_content: "<p>Thanks for signing up.</p>",
  variables: { first_name: "Ada" },
});
console.log(message.message_id, message.status);

// Later
const status = await scrubimail.emails.get(message.message_id);
```

Request and response fields use the API's own names (`to_email`, `html_content`, ...), so the [API reference](https://scrubimail.com/docs/sending-api) applies one to one. SDK-level options such as `idempotencyKey` are camelCase.

Options: `new ScrubiMail(apiKey, { baseUrl, timeout, maxRetries, fetch })`. `timeout` is per attempt, in milliseconds (default 30000).

## Resources

| | |
|---|---|
| `emails` | `send`, `sendBulk`, `get(messageId)`, `list(filters)`, `cancel(messageId)`*, `analytics()` |
| `validation` | `verify(email, { mode, details })`, `get(id)`, `createBulk(emails)`, `getBulk(jobId)` |
| `domains` | `list`, `create`, `get`, `verify`, `delete` |
| `templates` | `list`, `create`, `get`, `update`, `delete`, `starters`, `fromStarter` |
| `campaigns` | `list`, `create`, `get`, `update`, `delete`, `start`, `pause` |
| `suppressions` | `list`, `create`, `delete` |
| `webhooks` | `list`, `create`, `get`, `update`, `delete`, `rotateSecret`, `test`, `deliveries`, `retryDelivery`, `eventTypes`, `verify` |
| `credits` | `get()` |

\* `emails.cancel`, `scheduled_at` on sends, and the `webhooks` endpoints need the latest API. Against an older deployment they answer 404.

Lists return `{ count, next, previous, results }`; pass `page` and `page_size` to move through them.

## Verify a webhook

Pass the **raw** request body. If you parse the JSON first and re-serialise it, the signature will not match. `verify` checks the HMAC-SHA256 signature in constant time, accepts any of several `v1=` values (used while a secret is being rotated) and rejects timestamps more than 5 minutes off (`tolerance`, in seconds). It returns the parsed event or throws `WebhookVerificationError`. Respond `2xx` quickly and de-duplicate on `event.id`.

```ts
import { verifyWebhook } from "scrubimail"; // or scrubimail.webhooks.verify(...)
```

**Express**

```ts
import express from "express";
import { verifyWebhook, WebhookVerificationError } from "scrubimail";

const app = express();

app.post("/webhooks/scrubimail", express.raw({ type: "application/json" }), (req, res) => {
  try {
    const event = verifyWebhook(req.body, req.headers, process.env.SCRUBIMAIL_WEBHOOK_SECRET!);
    if (event.type === "email.bounced") console.log("bounced", event.data);
    res.sendStatus(204);
  } catch (err) {
    if (err instanceof WebhookVerificationError) return res.sendStatus(400);
    throw err;
  }
});
```

**Next.js route handler** (`app/api/webhooks/scrubimail/route.ts`, Node.js runtime)

```ts
import { verifyWebhook, WebhookVerificationError } from "scrubimail";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = await request.text(); // raw body
  try {
    const event = verifyWebhook(body, request.headers, process.env.SCRUBIMAIL_WEBHOOK_SECRET!);
    // handle event
    return new Response(null, { status: 204 });
  } catch (err) {
    if (err instanceof WebhookVerificationError) return new Response("Invalid signature", { status: 400 });
    throw err;
  }
}
```

The signing secret (`whsec_...`) is returned once when you create the endpoint or rotate its secret.

## Errors

Every failure throws a subclass of `ScrubiMailError` with `status`, `code`, `message`, `requestId` (when the API sends one), `details` (per-field problems) and `meta`.

| Class | When |
|---|---|
| `AuthenticationError` | 401, 403: bad key, or a key without the endpoint's scope |
| `InsufficientCreditsError` | 402 |
| `RateLimitError` | 429. `retryAfter` is in seconds |
| `ValidationError` | 400, 422. See `details` |
| `NotFoundError` | 404 |
| `ServerError` | 5xx |
| `ConnectionError` | no response: DNS, reset, timeout |

```ts
import { ScrubiMail, RateLimitError, ValidationError, InsufficientCreditsError } from "scrubimail";

try {
  await scrubimail.emails.send({ /* ... */ });
} catch (err) {
  if (err instanceof RateLimitError) console.log("retry in", err.retryAfter, "s");
  else if (err instanceof InsufficientCreditsError) console.log("top up credits");
  else if (err instanceof ValidationError) console.log(err.details); // [{ field, issue }]
  else throw err;
}
```

## Retries and idempotency

The SDK retries network errors, timeouts, `429` and `5xx` up to `maxRetries` times (default 2) with exponential backoff and jitter, and waits out `Retry-After` when it is 60 seconds or less. A longer wait, such as a daily sending limit, is thrown as a `RateLimitError` instead.

`POST` requests are only retried when they carry an `Idempotency-Key`. `emails.send` and `emails.sendBulk` generate one for you, and every retry reuses it, so a retry cannot send twice. Pass your own to make a send idempotent across your own retries, queue replays or process restarts:

```ts
await scrubimail.emails.send(params, { idempotencyKey: `order-${order.id}-receipt` });
```

Idempotency-Key handling needs the latest API. Other writes (creating a domain, verifying, starting a campaign) are not retried unless you pass an `idempotencyKey` where the method accepts one.

Pass `signal` in the options of any call to cancel it. Set `maxRetries: 0` to turn retries off.

## Development

```sh
npm install
npm run typecheck
npm test        # node:test, fetch is mocked
npm run build   # ESM + CJS + types in dist/
```

The webhook tests read `../webhook-test-vectors.json`, which the Python SDK and the backend can share.

MIT licensed.
