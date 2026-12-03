import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ScrubiMail, WebhookVerificationError, verifyWebhook } from "../src/index.js";

interface Vectors {
  secret: string;
  tolerance: number;
  cases: { name: string; body: string; header: string; now: number; valid: boolean }[];
}
const vectors: Vectors = JSON.parse(
  readFileSync(new URL("../../webhook-test-vectors.json", import.meta.url), "utf8"),
);

for (const c of vectors.cases) {
  test(`vector: ${c.name}`, () => {
    const headers = { "scrubimail-signature": c.header };
    const run = () => verifyWebhook(c.body, headers, vectors.secret, { now: c.now, tolerance: vectors.tolerance });
    if (c.valid) {
      const event = run();
      assert.match(event.id, /^evt_[0-9a-f]{32}$/);
      // The same bytes as a Buffer verify too.
      assert.ok(verifyWebhook(Buffer.from(c.body, "utf8"), headers, vectors.secret, { now: c.now }));
    } else {
      assert.throws(run, WebhookVerificationError);
    }
  });
}

test("accepts Headers, plain objects with any casing, and arrays", () => {
  const c = vectors.cases[0]!;
  const opts = { now: c.now };
  assert.ok(verifyWebhook(c.body, new Headers({ "ScrubiMail-Signature": c.header }), vectors.secret, opts));
  assert.ok(verifyWebhook(c.body, { "SCRUBIMAIL-SIGNATURE": c.header }, vectors.secret, opts));
  assert.ok(verifyWebhook(c.body, { "scrubimail-signature": [c.header] }, vectors.secret, opts));
});

test("rejects a parsed object and a missing header or secret", () => {
  const c = vectors.cases[0]!;
  assert.throws(() => verifyWebhook({ a: 1 } as never, { "scrubimail-signature": c.header }, vectors.secret), WebhookVerificationError);
  assert.throws(() => verifyWebhook(c.body, {}, vectors.secret, { now: c.now }), WebhookVerificationError);
  assert.throws(() => verifyWebhook(c.body, { "scrubimail-signature": c.header }, "", { now: c.now }), WebhookVerificationError);
});

test("tolerance is configurable", () => {
  const c = vectors.cases[0]!;
  const headers = { "scrubimail-signature": c.header };
  assert.throws(() => verifyWebhook(c.body, headers, vectors.secret, { now: c.now, tolerance: 5 }), WebhookVerificationError);
  assert.ok(verifyWebhook(c.body, headers, vectors.secret, { now: c.now, tolerance: 60 }));
});

test("webhooks.verify on the client delegates to the same code", () => {
  const c = vectors.cases[0]!;
  const client = new ScrubiMail("k");
  assert.equal(client.webhooks.verify(c.body, { "scrubimail-signature": c.header }, vectors.secret, { now: c.now }).type, "email.delivered");
});
