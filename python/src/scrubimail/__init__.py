"""Official Python SDK for the ScrubiMail email validation and sending API."""

from ._client import ScrubiMail
from ._http import DEFAULT_BASE_URL
from ._version import __version__
from .errors import (
    AuthenticationError,
    ConnectionError,
    InsufficientCreditsError,
    NotFoundError,
    RateLimitError,
    ScrubiMailError,
    ServerError,
    ValidationError,
    WebhookVerificationError,
)
from .webhooks import EVENT_ID_HEADER, SIGNATURE_HEADER, verify_webhook

__all__ = [
    "ScrubiMail",
    "DEFAULT_BASE_URL",
    "__version__",
    "ScrubiMailError",
    "AuthenticationError",
    "InsufficientCreditsError",
    "RateLimitError",
    "ValidationError",
    "NotFoundError",
    "ServerError",
    "ConnectionError",
    "WebhookVerificationError",
    "verify_webhook",
    "SIGNATURE_HEADER",
    "EVENT_ID_HEADER",
]
