import json
import re
from datetime import datetime, timezone
from typing import Any, Callable, List, Union

import httpx
import pytest

import scrubimail
from scrubimail import (
    AuthenticationError,
    ConnectionError,
    InsufficientCreditsError,
    NotFoundError,
    RateLimitError,
    ScrubiMail,
    ScrubiMailError,
    ServerError,
    ValidationError,
)

Reply = Union[httpx.Response, Exception]

SEND = dict(
    sending_domain_id="d1",
    from_email="a@acme.test",
    from_name="Acme",
    to_email="b@example.com",
    subject="Hi",
    html_content="<p>Hi</p>",
)


def make(*replies: Reply, **kwargs: Any):
    calls: List[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        reply = replies[min(len(calls) - 1, len(replies) - 1)]
        if isinstance(reply, Exception):
            raise reply
        return reply

    client = ScrubiMail(
        "sk_test",
        base_url="https://api.test/v1/",
        http_client=httpx.Client(transport=httpx.MockTransport(handler)),
        **kwargs,
    )
    waits: List[float] = []
    client._http.sleep = waits.append
    return client, calls, waits


def body(request: httpx.Request) -> Any:
    return json.loads(request.content) if request.content else None


def test_headers_and_body():
    client, calls, _ = make(httpx.Response(202, json={"message_id": "m1", "status": "queued"}))
    res = client.emails.send(**SEND)
    assert res["message_id"] == "m1"
    r = calls[0]
    assert str(r.url) == "https://api.test/v1/send/"
    assert r.method == "POST"
    assert r.headers["x-api-key"] == "sk_test"
    assert r.headers["user-agent"] == f"scrubimail-python/{scrubimail.__version__}"
    assert body(r) == SEND  # None-valued optionals are dropped


def test_version_matches_pyproject():
    from pathlib import Path

    text = (Path(__file__).resolve().parents[1] / "pyproject.toml").read_text()
    assert f'version = "{scrubimail.__version__}"' in text


def test_api_key_from_env(monkeypatch):
    monkeypatch.delenv("SCRUBIMAIL_API_KEY", raising=False)
    with pytest.raises(ValueError):
        ScrubiMail()
    monkeypatch.setenv("SCRUBIMAIL_API_KEY", "sk_env")
    assert ScrubiMail()._http.api_key == "sk_env"


def test_idempotency_key_generated_or_passed_and_scheduled_at_datetime():
    client, calls, _ = make(httpx.Response(202, json={}))
    client.emails.send(**SEND)
    client.emails.send(**SEND)
    client.emails.send(**SEND, idempotency_key="mine", scheduled_at=datetime(2030, 1, 1, tzinfo=timezone.utc))
    assert re.fullmatch(r"[0-9a-f-]{36}", calls[0].headers["idempotency-key"])
    assert calls[0].headers["idempotency-key"] != calls[1].headers["idempotency-key"]
    assert calls[2].headers["idempotency-key"] == "mine"
    assert body(calls[2])["scheduled_at"] == "2030-01-01T00:00:00+00:00"


def test_retries_5xx_with_same_idempotency_key():
    client, calls, waits = make(
        httpx.Response(502, json={"error": "Sending service unavailable"}),
        httpx.Response(202, json={"message_id": "m2"}),
    )
    assert client.emails.send(**SEND)["message_id"] == "m2"
    assert len(calls) == 2
    assert calls[0].headers["idempotency-key"] == calls[1].headers["idempotency-key"]
    assert len(waits) == 1


def test_gives_up_after_max_retries():
    client, calls, _ = make(
        httpx.Response(500, json={"success": False, "error": {"code": "internal_error", "message": "boom"}})
    )
    with pytest.raises(ServerError) as info:
        client.emails.get("m1")
    assert info.value.status == 500 and info.value.code == "internal_error"
    assert len(calls) == 3


def test_429_honours_retry_after():
    envelope = {"success": False, "error": {"code": "rate_limit_exceeded", "message": "slow", "meta": {"retry_after": 3}}}
    client, calls, waits = make(
        httpx.Response(429, json=envelope, headers={"Retry-After": "3"}),
        httpx.Response(200, json={"count": 0, "next": None, "previous": None, "results": []}),
    )
    client.emails.list()
    assert len(calls) == 2 and waits[0] >= 3

    client, calls, _ = make(
        httpx.Response(429, json={"error": "Daily limit", "code": "daily_send_limit", "limit": 100}, headers={"Retry-After": "3600"})
    )
    with pytest.raises(RateLimitError) as info:
        client.emails.get("x")
    assert info.value.retry_after == 3600
    assert info.value.code == "daily_send_limit"
    assert info.value.meta["limit"] == 100
    assert len(calls) == 1  # an hour is not waited out


def test_post_without_idempotency_key_is_not_retried():
    client, calls, _ = make(httpx.Response(503, json={"error": "x"}))
    with pytest.raises(ServerError):
        client.domains.verify("d1")
    assert len(calls) == 1
    client, calls, _ = make(httpx.ConnectError("boom"))
    with pytest.raises(ConnectionError):
        client.domains.create("acme.test")
    assert len(calls) == 1


def test_network_errors_retried_on_get_then_connection_error():
    client, calls, _ = make(httpx.ConnectError("boom"), httpx.Response(200, json={"message_id": "m"}))
    assert client.emails.get("m")["message_id"] == "m"
    assert len(calls) == 2
    client, calls, _ = make(httpx.ReadTimeout("slow"))
    with pytest.raises(ConnectionError, match="timed out"):
        client.emails.get("m")
    assert len(calls) == 3


def test_max_retries_zero():
    client, calls, _ = make(httpx.Response(500, json={"error": "x"}), max_retries=0)
    with pytest.raises(ServerError):
        client.credits.get()
    assert len(calls) == 1


ENV = lambda code, msg, **extra: {"success": False, "error": {"code": code, "message": msg, **extra}}  # noqa: E731


@pytest.mark.parametrize(
    "status,payload,cls",
    [
        (401, ENV("invalid_credentials", "Invalid API key."), AuthenticationError),
        (403, ENV("permission_denied", "scope"), AuthenticationError),
        (402, {"error": "Insufficient credits. Please purchase more credits."}, InsufficientCreditsError),
        (400, ENV("validation_error", "email: bad", details=[{"field": "email", "issue": "bad"}]), ValidationError),
        (422, {"error": "nope"}, ValidationError),
        (404, {"error": "Message not found"}, NotFoundError),
        (413, ENV("payload_too_large", "big"), ScrubiMailError),
    ],
)
def test_error_mapping(status, payload, cls):
    client, _, _ = make(httpx.Response(status, json=payload, headers={"X-Request-ID": "req_1"}))
    with pytest.raises(cls) as info:
        client.credits.get()
    err = info.value
    assert type(err) is cls
    assert err.status == status and err.request_id == "req_1"
    if status == 400:
        assert err.code == "validation_error"
        assert err.message == "email: bad"
        assert err.details == [{"field": "email", "issue": "bad"}]
    if status == 402:
        assert err.message.startswith("Insufficient credits")


def test_non_json_error_body():
    client, _, _ = make(httpx.Response(404, text="<html>Not Found</html>"))
    with pytest.raises(NotFoundError, match="404"):
        client.credits.get()


def test_validation_verify_query_and_body():
    client, calls, _ = make(httpx.Response(200, json={"is_valid": True}))
    client.validation.verify("a@b.co", mode="fast", details=True)
    client.validation.verify("a@b.co")
    assert calls[0].url.path == "/v1/validate/"
    assert dict(calls[0].url.params) == {"mode": "fast", "details": "true"}
    assert body(calls[0]) == {"email": "a@b.co"}
    assert calls[1].url.query == b""
    with pytest.raises(ValueError):
        client.validation.verify("a@b.co", mode="slow")


def test_bulk_validation():
    client, calls, _ = make(httpx.Response(202, json={"job_id": 7}), httpx.Response(200, json={"status": "completed"}))
    client.validation.create_bulk(["a@b.co", "c@d.co"])
    client.validation.get_bulk(7)
    assert calls[0].url.path == "/v1/validate-bulk/" and body(calls[0]) == {"emails": ["a@b.co", "c@d.co"]}
    assert calls[1].url.path == "/v1/bulk-status/7/"


def test_routes():
    client, calls, _ = make(httpx.Response(200, json={}))
    client.emails.list(status="bounced", page_size=5)
    client.emails.cancel("m 1")
    client.credits.get()
    assert calls[0].url.path + "?" + calls[0].url.query.decode() == "/v1/send/history/?status=bounced&page_size=5"
    assert calls[1].method == "POST" and calls[1].url.raw_path == b"/v1/send/m%201/cancel/"
    assert calls[2].url.path == "/v1/credits/"

    client, calls, _ = make(httpx.Response(200, json={}))
    w = client.webhooks
    w.list()
    w.create(url="https://x.test/h", events=["email.bounced"])
    w.get("w1")
    w.update("w1", enabled=False)
    w.rotate_secret("w1")
    w.test("w1")
    w.deliveries("w1")
    w.retry_delivery("w1", "dl1")
    w.event_types()
    client.domains.verify("d1")
    client.campaigns.start("c1")
    client.campaigns.pause("c1")
    client.emails.get("m1")
    assert [f"{c.method} {c.url.path}" for c in calls] == [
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
    ]


def test_delete_204_and_bare_list_wrapped():
    client, _, _ = make(httpx.Response(204), httpx.Response(200, json=[{"id": "1"}]))
    assert client.domains.delete("d1") is None
    page = client.domains.list()
    assert page["count"] == 1 and page["results"][0]["id"] == "1"


def test_context_manager_closes_owned_client():
    with ScrubiMail("k") as client:
        assert client._http._owns_client
    assert client._http._client.is_closed
