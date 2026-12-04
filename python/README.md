# scrubimail (Python)

Official Python SDK for [ScrubiMail](https://scrubimail.com): email validation, sending and webhooks.

This is a new package (0.1.0). The API it wraps is stable, but expect small changes to the SDK surface before 1.0. It needs Python 3.9+ and one dependency, [`httpx`](https://www.python-httpx.org/), for connection pooling and timeouts. Use it on your server only: never ship your API key to a browser.

```sh
pip install scrubimail
```

## Before you start

You need three things from your ScrubiMail account. Validation only needs the first.

1. **An API key.** Sign in at [app.scrubimail.com](https://app.scrubimail.com), open **API Keys** and create a key. The full key is shown **once**: copy it straight away, because ScrubiMail only stores a hash of it. You can limit a key to certain scopes (for example `send` and `history` only); a key with no scopes selected can call everything.
2. **A verified sending domain** (for sending only). Go to **Send Email → Domains**, add your domain, publish the DNS records it shows (SPF, DKIM and DMARC), and click **Verify**. The [sending setup guide](https://scrubimail.com/docs/sending-setup) walks through it.
3. **The domain's ID.** It's shown on the domain's card under **Send Email → Domains**, and you pass it as `sending_domain_id` when you send. You can also look it up with the SDK: `client.domains.list()`.

Keep the key out of your code. Put it in an environment variable, for example in a `.env` file that is not committed:

```sh
SCRUBIMAIL_API_KEY=your_api_key_here
SCRUBIMAIL_DOMAIN_ID=your_domain_id_here   # optional: only your own code reads this
```

Then `ScrubiMail()` picks it up automatically, or pass it yourself with `ScrubiMail(os.environ["SCRUBIMAIL_API_KEY"])`. Python does not read `.env` files on its own: use `python-dotenv`, or your framework's settings (Django settings via `os.environ`, Flask's `python-dotenv` support, Pydantic settings in FastAPI).

Use the SDK on your server only. Anyone who sees your API key can send email as you, so never put it in browser or mobile app code.

## Quickstart

```python
import os
from scrubimail import ScrubiMail

client = ScrubiMail(os.environ["SCRUBIMAIL_API_KEY"])  # or ScrubiMail(): reads SCRUBIMAIL_API_KEY

# Validate an address
check = client.validation.verify("ada@example.com")  # mode="fast" skips the SMTP probe
print(check["verification_status"], check["is_valid"])

# Send an email (needs a verified sending domain)
message = client.emails.send(
    sending_domain_id="a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
    from_email="hello@yourcompany.com",
    from_name="Your Company",
    to_email="ada@example.com",
    subject="Welcome, {{first_name|there}}",
    html_content="<p>Thanks for signing up.</p>",
    variables={"first_name": "Ada"},
)
print(message["message_id"], message["status"])

status = client.emails.get(message["message_id"])
```

Methods take keyword arguments named exactly like the API's fields and return the API's JSON as plain dicts (typed with `TypedDict`s in `scrubimail.types`), so the [API reference](https://scrubimail.com/docs/sending-api) applies one to one.

Options: `ScrubiMail(api_key, base_url=..., timeout=30.0, max_retries=2, http_client=None)`. Use it as a context manager (`with ScrubiMail() as client:`) or call `client.close()` to release connections. The client is synchronous; call it from a thread pool in async code.

## Resources

| | |
|---|---|
| `emails` | `send`, `send_bulk`, `get(message_id)`, `list(**filters)`, `cancel(message_id)`*, `analytics()` |
| `validation` | `verify(email, mode=, details=)`, `get(id)`, `create_bulk(emails)`, `get_bulk(job_id)` |
| `domains` | `list`, `create`, `get`, `verify`, `delete` |
| `templates` | `list`, `create`, `get`, `update`, `delete`, `starters`, `from_starter` |
| `campaigns` | `list`, `create`, `get`, `update`, `delete`, `start`, `pause` |
| `suppressions` | `list`, `create`, `delete` |
| `webhooks` | `list`, `create`, `get`, `update`, `delete`, `rotate_secret`, `test`, `deliveries`, `retry_delivery`, `event_types`, `verify` |
| `credits` | `get()` |

\* `emails.cancel`, `scheduled_at` on sends, and the `webhooks` endpoints need the latest API. Against an older deployment they answer 404.

Lists return `{"count", "next", "previous", "results"}`; pass `page=` and `page_size=` to move through them.

## Verify a webhook

Pass the **raw** request body. If you parse the JSON first and re-serialise it, the signature will not match. `verify_webhook` checks the HMAC-SHA256 signature in constant time, accepts any of several `v1=` values (used while a secret is being rotated) and rejects timestamps more than 5 minutes off (`tolerance=`, in seconds). It returns the parsed event or raises `WebhookVerificationError`. Respond `2xx` quickly and de-duplicate on `event["id"]`.

```python
from scrubimail import verify_webhook, WebhookVerificationError  # or client.webhooks.verify(...)
```

**Flask**

```python
from flask import Flask, request, abort
from scrubimail import verify_webhook, WebhookVerificationError

app = Flask(__name__)

@app.post("/webhooks/scrubimail")
def scrubimail_webhook():
    try:
        event = verify_webhook(request.get_data(), request.headers, SECRET)
    except WebhookVerificationError:
        abort(400)
    if event["type"] == "email.bounced":
        ...
    return "", 204
```

**FastAPI**

```python
from fastapi import FastAPI, HTTPException, Request
from scrubimail import verify_webhook, WebhookVerificationError

app = FastAPI()

@app.post("/webhooks/scrubimail", status_code=204)
async def scrubimail_webhook(request: Request):
    raw = await request.body()  # raw bytes: do not take a pydantic model here
    try:
        event = verify_webhook(raw, request.headers, SECRET)
    except WebhookVerificationError:
        raise HTTPException(status_code=400)
    ...
```

**Django**

```python
from django.http import HttpResponse, HttpResponseBadRequest
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST
from scrubimail import verify_webhook, WebhookVerificationError

@csrf_exempt
@require_POST
def scrubimail_webhook(request):
    try:
        event = verify_webhook(request.body, request.headers, SECRET)
    except WebhookVerificationError:
        return HttpResponseBadRequest()
    ...
    return HttpResponse(status=204)
```

The signing secret (`whsec_...`) is returned once when you create the endpoint or rotate its secret.

## Errors

Every failure raises a subclass of `ScrubiMailError` with `.status`, `.code`, `.message`, `.request_id` (when the API sends one), `.details` (per-field problems) and `.meta`.

| Class | When |
|---|---|
| `AuthenticationError` | 401, 403: bad key, or a key without the endpoint's scope |
| `InsufficientCreditsError` | 402 |
| `RateLimitError` | 429. `.retry_after` is in seconds |
| `ValidationError` | 400, 422. See `.details` |
| `NotFoundError` | 404 |
| `ServerError` | 5xx |
| `ConnectionError` | no response: DNS, reset, timeout (shadows the builtin only if you import it unqualified) |

```python
from scrubimail import RateLimitError, ValidationError, InsufficientCreditsError

try:
    client.emails.send(...)
except RateLimitError as e:
    print("retry in", e.retry_after, "s")
except InsufficientCreditsError:
    print("top up credits")
except ValidationError as e:
    print(e.details)  # [{"field": ..., "issue": ...}]
```

## Retries and idempotency

The SDK retries network errors, timeouts, `429` and `5xx` up to `max_retries` times (default 2) with exponential backoff and jitter, and waits out `Retry-After` when it is 60 seconds or less. A longer wait, such as a daily sending limit, is raised as a `RateLimitError` instead.

`POST` requests are only retried when they carry an `Idempotency-Key`. `emails.send` and `emails.send_bulk` generate one for you, and every retry reuses it, so a retry cannot send twice. Pass your own to make a send idempotent across your own retries, queue replays or process restarts:

```python
client.emails.send(..., idempotency_key=f"order-{order.id}-receipt")
```

Idempotency-Key handling needs the latest API. Other writes (creating a domain, verifying) are not retried.

## Development

```sh
pip install -e ".[dev]"
pytest          # httpx.MockTransport, no network
mypy src
```

The webhook tests read `../webhook-test-vectors.json`, which the Node.js SDK and the backend can share.

MIT licensed.
