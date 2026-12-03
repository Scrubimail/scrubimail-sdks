import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  AuthenticationError,
  ConnectionError,
  InsufficientCreditsError,
  NotFoundError,
  RateLimitError,
  ScrubiMail,
  ScrubiMailError,
  ServerError,
  ValidationError,
  VERSION,
  type FetchLike,
} from "../src/index.js";
import { HttpClient } from "../src/http.js";

interface Call {
  url: URL;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

/** A fetch mock that replays `responses` in order and records every call. */
function mock(...responses: (Response | Error | (() => Response))[]) {
  const calls: Call[] = [];
  const fetchFn: FetchLike = async (input, init) => {
    calls.push({
      url: new URL(String(input)),
      method: init?.method ?? "GET",
      headers: { ...(init?.headers as Record<string, string>) },
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    const next = responses[Math.min(calls.length - 1, responses.length - 1)]!;
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next() : next.clone();
  };
  const client = new ScrubiMail("sk_test", { fetch: fetchFn, baseUrl: "https://api.test/v1/" });
  // Skip real backoff sleeps.
  const waits: number[] = [];
  const http = (client.emails as unknown as { http: HttpClient }).http;
  http.sleep = async (ms) => {
    waits.push(ms);
  };
  return { client, calls, waits };
}

const SEND = {
  sending_domain_id: "d1",
  from_email: "a@acme.test",
  from_name: "Acme",
  to_email: "b@example.com",
  subject: "Hi",
  html_content: "<p>Hi</p>",
};

test("sends the API key in X-API-Key, a user agent and a JSON body", async () => {
  const { client, calls } = mock(json({ message_id: "m1", status: "queued" }, 202));
  const res = await client.emails.send(SEND);
  assert.equal(res.message_id, "m1");
  const c = calls[0]!;
  assert.equal(c.url.toString(), "https://api.test/v1/send/");
  assert.equal(c.method, "POST");
  assert.equal(c.headers["X-API-Key"], "sk_test");
  assert.equal(c.headers["User-Agent"], `scrubimail-node/${VERSION}`);
  assert.equal(c.headers["Content-Type"], "application/json");
  assert.deepEqual(c.body, SEND);
});

test("package.json and VERSION agree", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.version, VERSION);
  assert.equal(pkg.name, "scrubimail");
});

test("API key comes from SCRUBIMAIL_API_KEY and a missing key throws", () => {
  const prev = process.env.SCRUBIMAIL_API_KEY;
  try {
    delete process.env.SCRUBIMAIL_API_KEY;
    assert.throws(() => new ScrubiMail(), /Missing API key/);
    process.env.SCRUBIMAIL_API_KEY = "sk_env";
    assert.doesNotThrow(() => new ScrubiMail());
  } finally {
    if (prev === undefined) delete process.env.SCRUBIMAIL_API_KEY;
    else process.env.SCRUBIMAIL_API_KEY = prev;
  }
});

test("send generates an idempotency key unless one is given; scheduled_at Date is serialised", async () => {
  const { client, calls } = mock(json({}, 202));
  await client.emails.send(SEND);
  await client.emails.send(SEND);
  await client.emails.send({ ...SEND, scheduled_at: new Date("2030-01-01T00:00:00Z") }, { idempotencyKey: "mine" });
  assert.match(calls[0]!.headers["Idempotency-Key"]!, /^[0-9a-f-]{36}$/);
  assert.notEqual(calls[0]!.headers["Idempotency-Key"], calls[1]!.headers["Idempotency-Key"]);
  assert.equal(calls[2]!.headers["Idempotency-Key"], "mine");
  assert.equal((calls[2]!.body as { scheduled_at: string }).scheduled_at, "2030-01-01T00:00:00.000Z");
});

test("retries 5xx with the same idempotency key, then succeeds", async () => {
  const { client, calls, waits } = mock(json({ error: "Sending service unavailable" }, 502), json({ message_id: "m2" }, 202));
  const res = await client.emails.send(SEND);
  assert.equal(res.message_id, "m2");
  assert.equal(calls.length, 2);
  assert.equal(calls[0]!.headers["Idempotency-Key"], calls[1]!.headers["Idempotency-Key"]);
  assert.equal(waits.length, 1);
});

test("gives up after maxRetries and throws ServerError", async () => {
  const { client, calls } = mock(json({ success: false, error: { code: "internal_error", message: "boom" } }, 500));
  await assert.rejects(client.emails.get("m1"), (e: unknown) => e instanceof ServerError && e.status === 500 && e.code === "internal_error");
  assert.equal(calls.length, 3); // 1 + default 2 retries
});

test("429 honours Retry-After and exposes retryAfter", async () => {
  const { client, calls, waits } = mock(
    json({ success: false, error: { code: "rate_limit_exceeded", message: "slow down", meta: { retry_after: 3 } } }, 429, { "Retry-After": "3" }),
    json({ count: 0, next: null, previous: null, results: [] }),
  );
  await client.emails.list();
  assert.equal(calls.length, 2);
  assert.ok(waits[0]! >= 3000);

  const m = mock(json({ error: "Daily limit", code: "daily_send_limit", limit: 100 }, 429, { "Retry-After": "3600" }));
  await assert.rejects(m.client.emails.get("x"), (e: unknown) => {
    assert.ok(e instanceof RateLimitError);
    assert.equal(e.retryAfter, 3600);
    assert.equal(e.code, "daily_send_limit");
    assert.equal(e.meta.limit, 100);
    return true;
  });
  assert.equal(m.calls.length, 1); // an hour is not waited out
});

test("POST without an idempotency key is never retried", async () => {
  const { client, calls } = mock(json({ error: "x" }, 503));
  await assert.rejects(client.domains.verify("d1"), ServerError);
  assert.equal(calls.length, 1);
  const m = mock(new TypeError("fetch failed"));
  await assert.rejects(m.client.domains.create("acme.test"), ConnectionError);
  assert.equal(m.calls.length, 1);
});

test("network errors on GET are retried, then reported as ConnectionError", async () => {
  const { client, calls } = mock(new TypeError("fetch failed"), json({ message_id: "m" }));
  assert.equal((await client.emails.get("m")).message_id, "m");
  assert.equal(calls.length, 2);
  const m = mock(new TypeError("fetch failed"));
  await assert.rejects(m.client.emails.get("m"), (e: unknown) => e instanceof ConnectionError && /fetch failed/.test((e as Error).message));
  assert.equal(m.calls.length, 3);
});

test("maxRetries: 0 disables retries", async () => {
  const calls: number[] = [];
  const client = new ScrubiMail("k", {
    maxRetries: 0,
    fetch: async () => {
      calls.push(1);
      return json({ error: "x" }, 500);
    },
  });
  await assert.rejects(client.credits.get(), ServerError);
  assert.equal(calls.length, 1);
});

test("timeout aborts the request", async () => {
  const client = new ScrubiMail("k", {
    timeout: 20,
    maxRetries: 0,
    fetch: (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      }),
  });
  await assert.rejects(client.credits.get(), (e: unknown) => e instanceof ConnectionError && /timed out/.test((e as Error).message));
});

test("error classes map from status and parse both body shapes", async () => {
  const cases: [number, unknown, new (...a: never[]) => ScrubiMailError][] = [
    [401, { success: false, error: { code: "invalid_credentials", message: "Invalid API key." } }, AuthenticationError],
    [403, { success: false, error: { code: "permission_denied", message: "scope" } }, AuthenticationError],
    [402, { error: "Insufficient credits. Please purchase more credits." }, InsufficientCreditsError],
    [400, { success: false, error: { code: "validation_error", message: "email: Enter a valid email address.", details: [{ field: "email", issue: "Enter a valid email address." }] } }, ValidationError],
    [422, { error: "nope" }, ValidationError],
    [404, { error: "Message not found" }, NotFoundError],
    [413, { success: false, error: { code: "payload_too_large", message: "big" } }, ScrubiMailError],
  ];
  for (const [status, body, cls] of cases) {
    const { client } = mock(json(body, status, { "X-Request-ID": "req_1" }));
    await assert.rejects(client.credits.get(), (e: unknown) => {
      assert.ok(e instanceof cls, `${status} -> ${cls.name}`);
      assert.ok(e instanceof ScrubiMailError);
      assert.equal((e as ScrubiMailError).status, status);
      assert.equal((e as ScrubiMailError).requestId, "req_1");
      return true;
    });
  }
  const { client } = mock(json(cases[3]![1], 400));
  await assert.rejects(client.credits.get(), (e: unknown) => {
    const err = e as ValidationError;
    assert.equal(err.code, "validation_error");
    assert.equal(err.message, "email: Enter a valid email address.");
    assert.deepEqual(err.details, [{ field: "email", issue: "Enter a valid email address." }]);
    return true;
  });
  // Non-JSON failure body (e.g. an HTML 404 from a missing trailing slash).
  const html = mock(new Response("<html>Not Found</html>", { status: 404 }));
  await assert.rejects(html.client.credits.get(), (e: unknown) => e instanceof NotFoundError && /404/.test((e as Error).message));
});

test("validation.verify builds query and body", async () => {
  const { client, calls } = mock(json({ is_valid: true }));
  await client.validation.verify("a@b.co", { mode: "fast", details: true });
  assert.equal(calls[0]!.url.pathname, "/v1/validate/");
  assert.equal(calls[0]!.url.searchParams.get("mode"), "fast");
  assert.equal(calls[0]!.url.searchParams.get("details"), "true");
  assert.deepEqual(calls[0]!.body, { email: "a@b.co" });
  await client.validation.verify("a@b.co");
  assert.equal(calls[1]!.url.search, "");
});

test("bulk validation endpoints", async () => {
  const { client, calls } = mock(json({ job_id: 7 }, 202), json({ status: "completed" }));
  await client.validation.createBulk(["a@b.co", "c@d.co"]);
  await client.validation.getBulk(7);
  assert.equal(calls[0]!.url.pathname, "/v1/validate-bulk/");
  assert.deepEqual(calls[0]!.body, { emails: ["a@b.co", "c@d.co"] });
  assert.equal(calls[1]!.url.pathname, "/v1/bulk-status/7/");
});

test("resource routes", async () => {
  const { client, calls } = mock(json({}), json({}), json({}));
  await client.emails.list({ status: "bounced", page_size: 5 });
  await client.emails.cancel("m 1");
  await client.credits.get();
  assert.equal(calls[0]!.url.pathname + calls[0]!.url.search, "/v1/send/history/?status=bounced&page_size=5");
  assert.equal(calls[1]!.method, "POST");
  assert.equal(calls[1]!.url.pathname, "/v1/send/m%201/cancel/");
  assert.equal(calls[2]!.url.pathname, "/v1/credits/");

  const m = mock(json({}));
  const w = m.client.webhooks;
  await w.list();
  await w.create({ url: "https://x.test/h", events: ["email.bounced"] });
  await w.get("w1");
  await w.update("w1", { enabled: false });
  await w.rotateSecret("w1");
  await w.test("w1");
  await w.deliveries("w1");
  await w.retryDelivery("w1", "dl1");
  await w.eventTypes();
  await m.client.domains.verify("d1");
  await m.client.campaigns.start("c1");
  await m.client.campaigns.pause("c1");
  await m.client.emails.get("m1");
  const seen = m.calls.map((c) => `${c.method} ${c.url.pathname}`);
  assert.deepEqual(seen, [
    "GET /v1/send/webhooks/",
    "POST /v1/send/webhooks/",
    "GET /v1/send/webhooks/w1/",
    "PATCH /v1/send/webhooks/w1/",
    "POST /v1/send/webhooks/w1/rotate-secret/",
    "POST /v1/send/webhooks/w1/test/",
    "GET /v1/send/webhooks/w1/deliveries/",
    "POST /v1/send/webhooks/w1/deliveries/dl1/retry/",
    "GET /v1/send/webhooks/event-types/",
    "POST /v1/send/domains/d1/verify/",
    "POST /v1/send/campaigns/c1/start/",
    "POST /v1/send/campaigns/c1/pause/",
    "GET /v1/send/status/m1/",
  ]);
});

test("delete returns void on 204 and bare arrays are wrapped as pages", async () => {
  const { client } = mock(new Response(null, { status: 204 }), json([{ id: "1" }]));
  assert.equal(await client.domains.delete("d1"), undefined);
  const page = await client.domains.list();
  assert.equal(page.count, 1);
  assert.equal(page.results[0]!.id, "1");
});
