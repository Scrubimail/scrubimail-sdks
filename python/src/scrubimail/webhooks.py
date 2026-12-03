"""Webhook signature verification.

``ScrubiMail-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, f"{t}.{raw_body}")>``.
The key is the whole secret string, ``whsec_`` prefix included.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import re
import time
from typing import Any, List, Mapping, Optional, Tuple, Union, cast

from .errors import WebhookVerificationError
from .types import WebhookEvent

SIGNATURE_HEADER = "ScrubiMail-Signature"
EVENT_ID_HEADER = "ScrubiMail-Event-Id"
DEFAULT_TOLERANCE = 300

_HEX64 = re.compile(r"^[0-9a-fA-F]{64}$")


def _get_header(headers: Any, name: str) -> Optional[str]:
    wanted = name.lower()
    if isinstance(headers, Mapping):
        for key, value in headers.items():
            if str(key).lower() == wanted:
                if isinstance(value, (list, tuple)):
                    return ",".join(str(v) for v in value)
                return None if value is None else str(value)
        return None
    # Flask/Werkzeug headers and similar: case-insensitive .get()
    getter = getattr(headers, "get", None)
    if callable(getter):
        value = getter(name)
        return None if value is None else str(value)
    return None


def _parse(header: str) -> Tuple[int, List[str]]:
    timestamp: Optional[int] = None
    signatures: List[str] = []
    for part in header.split(","):
        key, sep, value = part.partition("=")
        if not sep:
            continue
        key, value = key.strip(), value.strip()
        if key == "t" and re.fullmatch(r"\d{1,15}", value):
            timestamp = int(value)
        elif key == "v1" and value:
            signatures.append(value)
    if timestamp is None:
        raise WebhookVerificationError("Signature header has no valid timestamp (t=).")
    if not signatures:
        raise WebhookVerificationError("Signature header has no v1 signature.")
    return timestamp, signatures


def verify_webhook(
    payload: Union[str, bytes, bytearray, memoryview],
    headers: Any,
    secret: str,
    *,
    tolerance: int = DEFAULT_TOLERANCE,
    now: Optional[float] = None,
) -> WebhookEvent:
    """Verify a webhook delivery and return the parsed event.

    ``payload`` must be the RAW request body exactly as received. Parsing and
    re-serialising it changes the bytes and the signature will not match.
    ``headers`` is any mapping (or Flask/Werkzeug headers); lookup is
    case-insensitive. ``now`` is the receiver clock in unix seconds, for tests.

    Raises :class:`WebhookVerificationError` when the delivery cannot be trusted.
    """
    if isinstance(payload, str):
        body = payload.encode("utf-8")
    elif isinstance(payload, (bytes, bytearray, memoryview)):
        body = bytes(payload)
    else:
        raise WebhookVerificationError(
            "Payload must be the raw request body (str or bytes), not a parsed object."
        )
    if not secret:
        raise WebhookVerificationError("Webhook secret is missing.")
    header = _get_header(headers, SIGNATURE_HEADER)
    if not header:
        raise WebhookVerificationError(f"Missing {SIGNATURE_HEADER} header.")

    timestamp, signatures = _parse(header)
    expected = hmac.new(
        secret.encode("utf-8"), f"{timestamp}.".encode("ascii") + body, hashlib.sha256
    ).hexdigest()

    matched = False
    for candidate in signatures:
        if not _HEX64.match(candidate):
            continue
        if hmac.compare_digest(expected, candidate.lower()):
            matched = True
    if not matched:
        raise WebhookVerificationError("No matching signature found.")

    current = time.time() if now is None else now
    if abs(current - timestamp) > tolerance:
        raise WebhookVerificationError("Timestamp is outside the tolerance window.")

    try:
        return cast(WebhookEvent, json.loads(body.decode("utf-8")))
    except ValueError as exc:
        raise WebhookVerificationError("Payload is not valid JSON.") from exc
