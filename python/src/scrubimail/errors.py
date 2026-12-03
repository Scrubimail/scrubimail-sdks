"""Exceptions raised by the SDK."""

from __future__ import annotations

import time
from email.utils import parsedate_to_datetime
from typing import Any, Dict, List, Mapping, Optional


class ScrubiMailError(Exception):
    """Base class for every error raised by the SDK."""

    def __init__(
        self,
        message: str,
        *,
        status: Optional[int] = None,
        code: Optional[str] = None,
        request_id: Optional[str] = None,
        details: Optional[List[Dict[str, str]]] = None,
        meta: Optional[Dict[str, Any]] = None,
        body: Any = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        #: HTTP status, or None when no response was received.
        self.status = status
        #: Stable machine-readable code, e.g. ``"validation_error"``.
        self.code = code
        #: The ``X-Request-ID`` response header, when the API sent one.
        self.request_id = request_id
        #: Per-field problems: ``[{"field": ..., "issue": ...}]``.
        self.details = details or []
        #: ``error.meta`` plus any top-level extras (``limit``, ``resets_at``, ...).
        self.meta = meta or {}
        #: The parsed response body, or the raw text when it was not JSON.
        self.body = body

    # camelCase alias so snippets look the same across SDKs
    @property
    def requestId(self) -> Optional[str]:  # noqa: N802
        return self.request_id

    def __str__(self) -> str:
        parts = [self.message]
        if self.status is not None:
            parts.insert(0, f"[{self.status}]")
        return " ".join(parts)


class AuthenticationError(ScrubiMailError):
    """401 or 403: bad key, deactivated key, or a key without the endpoint's scope."""


class InsufficientCreditsError(ScrubiMailError):
    """402: not enough credits."""


class RateLimitError(ScrubiMailError):
    """429: plan rate limit or daily sending limit."""

    def __init__(self, message: str, *, retry_after: Optional[float] = None, **kwargs: Any) -> None:
        super().__init__(message, **kwargs)
        #: Seconds to wait, from the ``Retry-After`` header.
        self.retry_after = retry_after


class ValidationError(ScrubiMailError):
    """400 or 422: the request was rejected. See ``details``."""


class NotFoundError(ScrubiMailError):
    """404."""


class ServerError(ScrubiMailError):
    """5xx."""


class ConnectionError(ScrubiMailError):  # noqa: A001 - intentionally shadows the builtin inside this package
    """No response: DNS failure, connection reset or timeout."""


class WebhookVerificationError(Exception):
    """A webhook delivery could not be trusted."""


def parse_retry_after(value: Optional[str]) -> Optional[float]:
    if value is None:
        return None
    try:
        return max(0.0, float(value))
    except ValueError:
        pass
    try:
        return max(0.0, parsedate_to_datetime(value).timestamp() - time.time())
    except (TypeError, ValueError):
        return None


def error_from_response(status: int, body: Any, headers: Mapping[str, str]) -> ScrubiMailError:
    """Build the right error from a non-2xx response.

    Handles ``{"success": false, "error": {"code", "message", "details", "meta"}}``,
    ``{"error": "message", "code"?: ...}`` and non-JSON bodies.
    """
    code: Optional[str] = None
    message: Optional[str] = None
    details: List[Dict[str, str]] = []
    meta: Dict[str, Any] = {}

    root = body if isinstance(body, dict) else None
    err = root.get("error") if root else None
    if isinstance(err, dict):
        if isinstance(err.get("code"), str):
            code = err["code"]
        if isinstance(err.get("message"), str):
            message = err["message"]
        if isinstance(err.get("details"), list):
            details = [d for d in err["details"] if isinstance(d, dict) and isinstance(d.get("issue"), str)]
        if isinstance(err.get("meta"), dict):
            meta = err["meta"]
    elif isinstance(err, str) and root is not None:
        message = err
        if isinstance(root.get("code"), str):
            code = root["code"]
        meta = {k: v for k, v in root.items() if k not in ("error", "code")}
    elif root is not None and isinstance(root.get("detail"), str):
        message = root["detail"]

    if message is None:
        message = f"Request failed with status {status}"

    retry_after = parse_retry_after(headers.get("retry-after"))
    if retry_after is None and isinstance(meta.get("retry_after"), (int, float)):
        retry_after = float(meta["retry_after"])

    common: Dict[str, Any] = dict(
        status=status,
        code=code,
        request_id=headers.get("x-request-id"),
        details=details,
        meta=meta,
        body=body,
    )
    if status in (401, 403):
        return AuthenticationError(message, **common)
    if status == 402:
        return InsufficientCreditsError(message, **common)
    if status == 429:
        return RateLimitError(message, retry_after=retry_after, **common)
    if status in (400, 422):
        return ValidationError(message, **common)
    if status == 404:
        return NotFoundError(message, **common)
    if status >= 500:
        return ServerError(message, **common)
    return ScrubiMailError(message, **common)
