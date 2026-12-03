from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Dict, List, Mapping, Optional, Sequence, Union
from urllib.parse import quote

from ._http import HttpClient
from .types import (
    BulkValidationJob,
    BulkValidationStatus,
    Credits,
    EmailMessage,
    Page,
    SendingDomain,
    ValidationResult,
    WebhookEvent,
)
from .webhooks import verify_webhook

Json = Dict[str, Any]
Scheduled = Union[str, datetime, None]


def _q(value: str) -> str:
    return quote(str(value), safe="")


def _page(data: Any) -> Page:
    """Lists are paginated envelopes; tolerate a bare list too."""
    if isinstance(data, list):
        return {"count": len(data), "next": None, "previous": None, "results": data}
    return data  # type: ignore[no-any-return]


def _iso(value: Scheduled) -> Optional[str]:
    if isinstance(value, datetime):
        return value.isoformat()
    return value


def _body(**fields: Any) -> Json:
    """Drop None values so the API's defaults apply."""
    return {k: v for k, v in fields.items() if v is not None}


class _Resource:
    def __init__(self, http: HttpClient) -> None:
        self._http = http


class Emails(_Resource):
    def send(
        self,
        *,
        sending_domain_id: str,
        from_email: str,
        from_name: str,
        to_email: str,
        subject: str,
        html_content: str,
        to_name: Optional[str] = None,
        text_content: Optional[str] = None,
        reply_to: Optional[str] = None,
        tags: Optional[Sequence[str]] = None,
        variables: Optional[Mapping[str, str]] = None,
        attachments: Optional[Sequence[Mapping[str, Any]]] = None,
        list_unsubscribe: Optional[bool] = None,
        scheduled_at: Scheduled = None,
        idempotency_key: Optional[str] = None,
    ) -> EmailMessage:
        """Queue one email (1 sending credit).

        A fresh ``Idempotency-Key`` is generated unless you pass one, which
        makes automatic retries safe. ``scheduled_at`` needs the latest API.
        """
        body = _body(
            sending_domain_id=sending_domain_id,
            from_email=from_email,
            from_name=from_name,
            to_email=to_email,
            to_name=to_name,
            subject=subject,
            html_content=html_content,
            text_content=text_content,
            reply_to=reply_to,
            tags=list(tags) if tags is not None else None,
            variables=dict(variables) if variables is not None else None,
            attachments=[dict(a) for a in attachments] if attachments is not None else None,
            list_unsubscribe=list_unsubscribe,
            scheduled_at=_iso(scheduled_at),
        )
        return self._http.request(  # type: ignore[no-any-return]
            "POST", "/send/", body=body, idempotency_key=idempotency_key or str(uuid.uuid4())
        )

    def send_bulk(
        self,
        *,
        campaign_name: str,
        sending_domain_id: str,
        from_email: str,
        from_name: str,
        subject: str,
        html_content: str,
        recipients: Sequence[Mapping[str, Any]],
        text_content: Optional[str] = None,
        reply_to: Optional[str] = None,
        attachments: Optional[Sequence[Mapping[str, Any]]] = None,
        scheduled_at: Scheduled = None,
        idempotency_key: Optional[str] = None,
    ) -> Json:
        """Send to many recipients as a campaign (1 credit each). Returns the campaign."""
        body = _body(
            campaign_name=campaign_name,
            sending_domain_id=sending_domain_id,
            from_email=from_email,
            from_name=from_name,
            subject=subject,
            html_content=html_content,
            text_content=text_content,
            reply_to=reply_to,
            recipients=[dict(r) for r in recipients],
            attachments=[dict(a) for a in attachments] if attachments is not None else None,
            scheduled_at=_iso(scheduled_at),
        )
        return self._http.request(  # type: ignore[no-any-return]
            "POST", "/send/bulk/", body=body, idempotency_key=idempotency_key or str(uuid.uuid4())
        )

    def get(self, message_id: str) -> EmailMessage:
        """Delivery status of one message, by the ``message_id`` returned from ``send``."""
        return self._http.request("GET", f"/send/status/{_q(message_id)}/")  # type: ignore[no-any-return]

    def list(
        self,
        *,
        status: Optional[str] = None,
        to_email: Optional[str] = None,
        campaign_id: Optional[str] = None,
        from_date: Optional[str] = None,
        to_date: Optional[str] = None,
        page: Optional[int] = None,
        page_size: Optional[int] = None,
    ) -> Page:
        """Send history, newest first."""
        query = _body(
            status=status, to_email=to_email, campaign_id=campaign_id,
            from_date=from_date, to_date=to_date, page=page, page_size=page_size,
        )
        return _page(self._http.request("GET", "/send/history/", query=query))

    def cancel(self, message_id: str) -> EmailMessage:
        """Cancel a scheduled message before it is sent. Requires the latest API."""
        return self._http.request("POST", f"/send/{_q(message_id)}/cancel/")  # type: ignore[no-any-return]

    def analytics(self) -> Json:
        """Account-wide sending totals."""
        return self._http.request("GET", "/send/analytics/")  # type: ignore[no-any-return]


class Validation(_Resource):
    def verify(self, email: str, *, mode: Optional[str] = None, details: bool = False) -> ValidationResult:
        """Validate one address (1 validation credit). ``mode`` is ``"deep"`` (default) or ``"fast"``."""
        if mode not in (None, "deep", "fast"):
            raise ValueError('mode must be "deep" or "fast"')
        query = _body(mode=mode, details=True if details else None)
        return self._http.request(  # type: ignore[no-any-return]
            "POST", "/validate/", query=query, body={"email": email}
        )

    def get(self, validation_id: str, *, details: bool = False) -> Json:
        """A stored single validation by id."""
        return self._http.request(  # type: ignore[no-any-return]
            "GET", f"/status/{_q(validation_id)}/", query=_body(details=True if details else None)
        )

    def create_bulk(self, emails: Sequence[str]) -> BulkValidationJob:
        """Queue a bulk job (up to 10,000 addresses)."""
        return self._http.request("POST", "/validate-bulk/", body={"emails": list(emails)})  # type: ignore[no-any-return]

    def get_bulk(self, job_id: Union[str, int]) -> BulkValidationStatus:
        """Progress and summary of a bulk job."""
        return self._http.request("GET", f"/bulk-status/{_q(str(job_id))}/")  # type: ignore[no-any-return]


class Domains(_Resource):
    def list(self, *, page: Optional[int] = None, page_size: Optional[int] = None) -> Page:
        return _page(self._http.request("GET", "/send/domains/", query=_body(page=page, page_size=page_size)))

    def create(self, domain: str) -> SendingDomain:
        return self._http.request("POST", "/send/domains/", body={"domain": domain})  # type: ignore[no-any-return]

    def get(self, domain_id: str) -> SendingDomain:
        return self._http.request("GET", f"/send/domains/{_q(domain_id)}/")  # type: ignore[no-any-return]

    def verify(self, domain_id: str) -> SendingDomain:
        """Re-check SPF, DKIM and DMARC records and return the updated domain."""
        return self._http.request("POST", f"/send/domains/{_q(domain_id)}/verify/")  # type: ignore[no-any-return]

    def delete(self, domain_id: str) -> None:
        self._http.request("DELETE", f"/send/domains/{_q(domain_id)}/")


class Templates(_Resource):
    def list(self, *, page: Optional[int] = None, page_size: Optional[int] = None) -> Page:
        return _page(self._http.request("GET", "/send/templates/", query=_body(page=page, page_size=page_size)))

    def create(
        self,
        *,
        name: str,
        subject: str,
        html_content: str,
        text_content: Optional[str] = None,
        attachments: Optional[Sequence[Mapping[str, Any]]] = None,
    ) -> Json:
        body = _body(
            name=name, subject=subject, html_content=html_content, text_content=text_content,
            attachments=[dict(a) for a in attachments] if attachments is not None else None,
        )
        return self._http.request("POST", "/send/templates/", body=body)  # type: ignore[no-any-return]

    def get(self, template_id: str) -> Json:
        return self._http.request("GET", f"/send/templates/{_q(template_id)}/")  # type: ignore[no-any-return]

    def update(self, template_id: str, **fields: Any) -> Json:
        """Change any of name, subject, html_content, text_content, attachments."""
        return self._http.request("PATCH", f"/send/templates/{_q(template_id)}/", body=fields)  # type: ignore[no-any-return]

    def delete(self, template_id: str) -> None:
        self._http.request("DELETE", f"/send/templates/{_q(template_id)}/")

    def starters(self) -> List[Json]:
        """Ready-made templates you can copy into your account."""
        return self._http.request("GET", "/send/templates/starters/")  # type: ignore[no-any-return]

    def from_starter(self, key: str, *, name: Optional[str] = None) -> Json:
        return self._http.request(  # type: ignore[no-any-return]
            "POST", "/send/templates/from-starter/", body=_body(key=key, name=name)
        )


class Campaigns(_Resource):
    def list(self, *, page: Optional[int] = None, page_size: Optional[int] = None) -> Page:
        return _page(self._http.request("GET", "/send/campaigns/", query=_body(page=page, page_size=page_size)))

    def create(
        self,
        *,
        name: str,
        sending_domain_id: str,
        from_name: str,
        from_email: str,
        template_id: Optional[str] = None,
        reply_to: Optional[str] = None,
        recipient_list: Optional[Sequence[Mapping[str, Any]]] = None,
        scheduled_at: Scheduled = None,
    ) -> Json:
        body = _body(
            name=name, sending_domain_id=sending_domain_id, from_name=from_name, from_email=from_email,
            template_id=template_id, reply_to=reply_to,
            recipient_list=[dict(r) for r in recipient_list] if recipient_list is not None else None,
            scheduled_at=_iso(scheduled_at),
        )
        return self._http.request("POST", "/send/campaigns/", body=body)  # type: ignore[no-any-return]

    def get(self, campaign_id: str) -> Json:
        return self._http.request("GET", f"/send/campaigns/{_q(campaign_id)}/")  # type: ignore[no-any-return]

    def update(self, campaign_id: str, **fields: Any) -> Json:
        """Only draft or paused campaigns can be edited."""
        if "scheduled_at" in fields:
            fields["scheduled_at"] = _iso(fields["scheduled_at"])
        return self._http.request("PATCH", f"/send/campaigns/{_q(campaign_id)}/", body=fields)  # type: ignore[no-any-return]

    def delete(self, campaign_id: str) -> None:
        self._http.request("DELETE", f"/send/campaigns/{_q(campaign_id)}/")

    def start(self, campaign_id: str, *, idempotency_key: Optional[str] = None) -> Json:
        """Start or resume a campaign. Charges 1 credit per recipient on first start."""
        return self._http.request(  # type: ignore[no-any-return]
            "POST", f"/send/campaigns/{_q(campaign_id)}/start/", idempotency_key=idempotency_key
        )

    def pause(self, campaign_id: str) -> Json:
        return self._http.request("POST", f"/send/campaigns/{_q(campaign_id)}/pause/")  # type: ignore[no-any-return]


class Suppressions(_Resource):
    def list(self, *, page: Optional[int] = None, page_size: Optional[int] = None) -> Page:
        return _page(self._http.request("GET", "/send/suppressions/", query=_body(page=page, page_size=page_size)))

    def create(self, email: str, *, reason: Optional[str] = None) -> Json:
        return self._http.request(  # type: ignore[no-any-return]
            "POST", "/send/suppressions/", body=_body(email=email, reason=reason)
        )

    def delete(self, suppression_id: str) -> None:
        self._http.request("DELETE", f"/send/suppressions/{_q(suppression_id)}/")


class Webhooks(_Resource):
    def list(self, *, page: Optional[int] = None, page_size: Optional[int] = None) -> Page:
        return _page(self._http.request("GET", "/send/webhooks/", query=_body(page=page, page_size=page_size)))

    def create(
        self,
        *,
        url: str,
        events: Optional[Sequence[str]] = None,
        description: Optional[str] = None,
        enabled: Optional[bool] = None,
    ) -> Json:
        """The response includes the signing ``secret``. It is shown once: store it.

        ``events`` empty or omitted subscribes the endpoint to every event."""
        body = _body(
            url=url, events=list(events) if events is not None else None, description=description, enabled=enabled
        )
        return self._http.request("POST", "/send/webhooks/", body=body)  # type: ignore[no-any-return]

    def get(self, webhook_id: str) -> Json:
        return self._http.request("GET", f"/send/webhooks/{_q(webhook_id)}/")  # type: ignore[no-any-return]

    def update(self, webhook_id: str, **fields: Any) -> Json:
        """Change any of url, events, description, enabled."""
        return self._http.request("PATCH", f"/send/webhooks/{_q(webhook_id)}/", body=fields)  # type: ignore[no-any-return]

    def delete(self, webhook_id: str) -> None:
        self._http.request("DELETE", f"/send/webhooks/{_q(webhook_id)}/")

    def rotate_secret(self, webhook_id: str) -> Json:
        """Issue a new signing secret."""
        return self._http.request("POST", f"/send/webhooks/{_q(webhook_id)}/rotate-secret/")  # type: ignore[no-any-return]

    def test(self, webhook_id: str) -> Json:
        """Send a test event to the endpoint."""
        return self._http.request("POST", f"/send/webhooks/{_q(webhook_id)}/test/")  # type: ignore[no-any-return]

    def deliveries(self, webhook_id: str, *, page: Optional[int] = None, page_size: Optional[int] = None) -> Page:
        return _page(
            self._http.request(
                "GET", f"/send/webhooks/{_q(webhook_id)}/deliveries/", query=_body(page=page, page_size=page_size)
            )
        )

    def retry_delivery(self, webhook_id: str, delivery_id: str) -> Json:
        return self._http.request(  # type: ignore[no-any-return]
            "POST", f"/send/webhooks/{_q(webhook_id)}/deliveries/{_q(delivery_id)}/retry/"
        )

    def event_types(self) -> Any:
        """Event types you can subscribe to."""
        return self._http.request("GET", "/send/webhooks/event-types/")

    @staticmethod
    def verify(
        payload: Union[str, bytes],
        headers: Any,
        secret: str,
        *,
        tolerance: int = 300,
        now: Optional[float] = None,
    ) -> WebhookEvent:
        """Verify a delivery with the raw body, headers and the endpoint's secret."""
        return verify_webhook(payload, headers, secret, tolerance=tolerance, now=now)


class CreditsResource(_Resource):
    def get(self) -> Credits:
        """Current balances and usage."""
        return self._http.request("GET", "/credits/")  # type: ignore[no-any-return]
