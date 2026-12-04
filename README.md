# ScrubiMail SDKs

Official SDKs for the [ScrubiMail](https://scrubimail.com) API: check that an email address is real before you send, then send transactional and campaign email from your own domain.

| Language | Folder | Package |
|---|---|---|
| Node.js (TypeScript, Node 18+) | [`node/`](node) | `scrubimail` on npm |
| Python (3.9+) | [`python/`](python) | `scrubimail` on PyPI |

Both cover validation, sending (single, bulk, scheduled), domains, templates, campaigns, suppressions, webhooks and credits. Both include automatic retries that never send an email twice, typed errors, and webhook signature verification.

The packages are new (0.1.x) and may change before 1.0.

## Getting started

1. Create an API key in the [ScrubiMail dashboard](https://app.scrubimail.com) under **API Keys** (shown once: copy it).
2. Set it as the environment variable `SCRUBIMAIL_API_KEY` on your server. Never put it in browser code.
3. To send email, add and verify your domain under **Send Email → Domains** and note its Domain ID.
4. Install the SDK and follow its README: [Node.js](node#before-you-start) or [Python](python#before-you-start).

## Quick look

```ts
import { ScrubiMail } from "scrubimail";

const client = new ScrubiMail(); // reads SCRUBIMAIL_API_KEY
const check = await client.validation.verify("ada@example.com");

await client.emails.send({
  sending_domain_id: process.env.SCRUBIMAIL_DOMAIN_ID!,
  from_email: "hello@yourcompany.com",
  from_name: "Your Company",
  to_email: "ada@example.com",
  subject: "Welcome",
  html_content: "<p>Thanks for signing up.</p>",
});
```

```python
import os
from scrubimail import ScrubiMail

client = ScrubiMail()  # reads SCRUBIMAIL_API_KEY
check = client.validation.verify("ada@example.com")

client.emails.send(
    sending_domain_id=os.environ["SCRUBIMAIL_DOMAIN_ID"],
    from_email="hello@yourcompany.com",
    from_name="Your Company",
    to_email="ada@example.com",
    subject="Welcome",
    html_content="<p>Thanks for signing up.</p>",
)
```

See each folder's README for installation and full examples, and the [API documentation](https://scrubimail.com/docs) for every endpoint.

## Webhook test vectors

[`webhook-test-vectors.json`](webhook-test-vectors.json) holds signed sample webhook requests, valid and invalid. Both SDKs test their verification against it. If you verify ScrubiMail webhooks in another language, you can test your code against the same file.

## Contributing

This repository is a read-only mirror: the SDKs are developed alongside the ScrubiMail API and copied here automatically, so pull requests can't be merged directly. Please open an issue for bugs or feature requests.

## License

MIT. See the `LICENSE` file in each package.
