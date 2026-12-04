# ScrubiMail SDKs

Official SDKs for the [ScrubiMail](https://scrubimail.com) API: check that an email address is real before you send, then send transactional and campaign email from your own domain.

| Language | Folder | Package |
|---|---|---|
| Node.js (TypeScript, Node 18+) | [`node/`](node) | `scrubimail` on npm |
| Python (3.9+) | [`python/`](python) | `scrubimail` on PyPI |

Both cover validation, sending (single, bulk, scheduled), domains, templates, campaigns, suppressions, webhooks and credits. Both include automatic retries that never send an email twice, typed errors, and webhook signature verification.

The packages are new (0.1.x) and may change before 1.0.

## Quick look

```ts
import { ScrubiMail } from "scrubimail";

const client = new ScrubiMail(); // reads SCRUBIMAIL_API_KEY
const check = await client.validation.verify("ada@example.com");
```

```python
from scrubimail import ScrubiMail

client = ScrubiMail()  # reads SCRUBIMAIL_API_KEY
check = client.validation.verify("ada@example.com")
```

See each folder's README for installation and full examples, and the [API documentation](https://scrubimail.com/docs) for every endpoint.

## Webhook test vectors

[`webhook-test-vectors.json`](webhook-test-vectors.json) holds signed sample webhook requests, valid and invalid. Both SDKs test their verification against it. If you verify ScrubiMail webhooks in another language, you can test your code against the same file.

## Contributing

This repository is a read-only mirror: the SDKs are developed alongside the ScrubiMail API and copied here automatically, so pull requests can't be merged directly. Please open an issue for bugs or feature requests.

## License

MIT. See the `LICENSE` file in each package.
