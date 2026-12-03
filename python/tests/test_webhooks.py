import json
from pathlib import Path

import pytest

from scrubimail import ScrubiMail, WebhookVerificationError, verify_webhook

VECTORS = json.loads((Path(__file__).resolve().parents[2] / "webhook-test-vectors.json").read_text("utf-8"))
SECRET = VECTORS["secret"]
CASES = VECTORS["cases"]


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_vector(case):
    headers = {"scrubimail-signature": case["header"]}
    kwargs = dict(now=case["now"], tolerance=VECTORS["tolerance"])
    if case["valid"]:
        event = verify_webhook(case["body"], headers, SECRET, **kwargs)
        assert event["id"].startswith("evt_") and len(event["id"]) == 36
        # bytes work too
        assert verify_webhook(case["body"].encode("utf-8"), headers, SECRET, now=case["now"])
    else:
        with pytest.raises(WebhookVerificationError):
            verify_webhook(case["body"], headers, SECRET, **kwargs)


def test_header_lookup_is_case_insensitive_and_supports_get_only_objects():
    c = CASES[0]

    class GetOnly:  # like werkzeug.datastructures.Headers
        def get(self, name):
            return c["header"] if name.lower() == "scrubimail-signature" else None

    assert verify_webhook(c["body"], {"ScrubiMail-Signature": c["header"]}, SECRET, now=c["now"])
    assert verify_webhook(c["body"], {"SCRUBIMAIL-SIGNATURE": c["header"]}, SECRET, now=c["now"])
    assert verify_webhook(c["body"], GetOnly(), SECRET, now=c["now"])


def test_rejects_parsed_payload_missing_header_and_empty_secret():
    c = CASES[0]
    h = {"scrubimail-signature": c["header"]}
    with pytest.raises(WebhookVerificationError):
        verify_webhook({"a": 1}, h, SECRET)  # type: ignore[arg-type]
    with pytest.raises(WebhookVerificationError):
        verify_webhook(c["body"], {}, SECRET, now=c["now"])
    with pytest.raises(WebhookVerificationError):
        verify_webhook(c["body"], h, "", now=c["now"])


def test_tolerance_is_configurable():
    c = CASES[0]
    h = {"scrubimail-signature": c["header"]}
    with pytest.raises(WebhookVerificationError):
        verify_webhook(c["body"], h, SECRET, now=c["now"], tolerance=5)
    assert verify_webhook(c["body"], h, SECRET, now=c["now"], tolerance=60)


def test_client_webhooks_verify_delegates():
    c = CASES[0]
    client = ScrubiMail("k")
    event = client.webhooks.verify(c["body"], {"scrubimail-signature": c["header"]}, SECRET, now=c["now"])
    assert event["type"] == "email.delivered"
