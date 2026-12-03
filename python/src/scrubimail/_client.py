from __future__ import annotations

import os
from types import TracebackType
from typing import Optional, Type

import httpx

from ._http import DEFAULT_BASE_URL, DEFAULT_MAX_RETRIES, DEFAULT_TIMEOUT, HttpClient
from .resources import (
    Campaigns,
    CreditsResource,
    Domains,
    Emails,
    Suppressions,
    Templates,
    Validation,
    Webhooks,
)


class ScrubiMail:
    """Synchronous ScrubiMail client.

    ``api_key`` falls back to the ``SCRUBIMAIL_API_KEY`` environment variable.
    Keep the key on your server. Use the client as a context manager (or call
    ``close()``) to release the connection pool.
    """

    def __init__(
        self,
        api_key: Optional[str] = None,
        *,
        base_url: str = DEFAULT_BASE_URL,
        timeout: float = DEFAULT_TIMEOUT,
        max_retries: int = DEFAULT_MAX_RETRIES,
        http_client: Optional[httpx.Client] = None,
    ) -> None:
        key = api_key or os.environ.get("SCRUBIMAIL_API_KEY")
        if not key:
            raise ValueError(
                "Missing API key. Pass it to ScrubiMail(api_key) or set SCRUBIMAIL_API_KEY."
            )
        self._http = HttpClient(
            key, base_url=base_url, timeout=timeout, max_retries=max_retries, http_client=http_client
        )
        self.emails = Emails(self._http)
        self.validation = Validation(self._http)
        self.domains = Domains(self._http)
        self.templates = Templates(self._http)
        self.campaigns = Campaigns(self._http)
        self.suppressions = Suppressions(self._http)
        self.webhooks = Webhooks(self._http)
        self.credits = CreditsResource(self._http)

    def close(self) -> None:
        self._http.close()

    def __enter__(self) -> "ScrubiMail":
        return self

    def __exit__(
        self,
        exc_type: Optional[Type[BaseException]],
        exc: Optional[BaseException],
        tb: Optional[TracebackType],
    ) -> None:
        self.close()
