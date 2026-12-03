from __future__ import annotations

import random
import time
from typing import Any, Callable, Dict, Mapping, Optional

import httpx

from ._version import __version__
from .errors import ConnectionError, RateLimitError, ScrubiMailError, error_from_response

DEFAULT_BASE_URL = "https://api.scrubimail.com/scrubimail/api/v1"
DEFAULT_TIMEOUT = 30.0
DEFAULT_MAX_RETRIES = 2
#: A Retry-After longer than this is raised instead of waited out.
MAX_RETRY_WAIT_SECONDS = 60.0


def _clean_query(query: Optional[Mapping[str, Any]]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for key, value in (query or {}).items():
        if value is None:
            continue
        out[key] = ("true" if value else "false") if isinstance(value, bool) else value
    return out


class HttpClient:
    def __init__(
        self,
        api_key: str,
        *,
        base_url: str = DEFAULT_BASE_URL,
        timeout: float = DEFAULT_TIMEOUT,
        max_retries: int = DEFAULT_MAX_RETRIES,
        http_client: Optional[httpx.Client] = None,
    ) -> None:
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self.max_retries = max_retries
        self._owns_client = http_client is None
        self._client = http_client or httpx.Client()
        #: Replaceable in tests so backoff does not slow them down.
        self.sleep: Callable[[float], None] = time.sleep

    def close(self) -> None:
        if self._owns_client:
            self._client.close()

    @staticmethod
    def _backoff(attempt: int) -> float:
        base = min(8.0, 0.5 * 2**attempt)
        return float(base / 2 + random.random() * (base / 2))

    def request(
        self,
        method: str,
        path: str,
        *,
        query: Optional[Mapping[str, Any]] = None,
        body: Any = None,
        idempotency_key: Optional[str] = None,
        timeout: Optional[float] = None,
        max_retries: Optional[int] = None,
    ) -> Any:
        headers = {
            "X-API-Key": self.api_key,
            "Accept": "application/json",
            "User-Agent": f"scrubimail-python/{__version__}",
        }
        if idempotency_key:
            headers["Idempotency-Key"] = idempotency_key
        # A POST/PATCH may only be repeated when the server can de-duplicate it.
        replay_safe = method in ("GET", "DELETE", "PUT") or bool(idempotency_key)
        retries = (self.max_retries if max_retries is None else max_retries) if replay_safe else 0
        url = self.base_url + path
        params = _clean_query(query)

        attempt = 0
        while True:
            last = attempt >= retries
            try:
                response = self._client.request(
                    method,
                    url,
                    params=params or None,
                    json=body,
                    headers=headers,
                    timeout=self.timeout if timeout is None else timeout,
                )
            except httpx.TimeoutException as exc:
                if last:
                    raise ConnectionError("Request timed out.") from exc
                self.sleep(self._backoff(attempt))
                attempt += 1
                continue
            except httpx.TransportError as exc:
                if last:
                    raise ConnectionError(f"Network error: {exc}") from exc
                self.sleep(self._backoff(attempt))
                attempt += 1
                continue

            if response.is_success:
                return self._parse(response, ok=True)

            error = error_from_response(
                response.status_code, self._parse(response, ok=False), response.headers
            )
            retryable = response.status_code == 429 or response.status_code >= 500
            if not retryable or last:
                raise error
            wait = self._backoff(attempt)
            if isinstance(error, RateLimitError) and error.retry_after is not None:
                if error.retry_after > MAX_RETRY_WAIT_SECONDS:
                    raise error
                wait = max(wait, error.retry_after)
            self.sleep(wait)
            attempt += 1

    @staticmethod
    def _parse(response: httpx.Response, *, ok: bool) -> Any:
        if response.status_code == 204 or not response.content:
            return None
        try:
            return response.json()
        except ValueError:
            if ok:
                raise ScrubiMailError(
                    "The API returned a response that is not valid JSON.",
                    status=response.status_code,
                    body=response.text[:500],
                )
            return response.text[:500]
