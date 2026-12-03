"""Response shapes, as typed dictionaries.

The SDK returns the API's JSON as plain ``dict`` objects; these types describe
the keys so editors and mypy can check them. All keys use the API's names.
Every TypedDict is ``total=False``: read optional keys with ``.get()``.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional, TypedDict


class Page(TypedDict, total=False):
    """Page-number pagination envelope used by list endpoints."""

    count: int
    next: Optional[str]
    previous: Optional[str]
    results: List[Dict[str, Any]]


class EmailMessage(TypedDict, total=False):
    id: str
    campaign: Optional[str]
    message_id: str
    to_email: str
    to_name: str
    from_email: str
    from_name: str
    subject: str
    #: queued, scheduled, sending, delivered, bounced, failed, canceled
    status: str
    sending_domain: str
    metadata: Dict[str, Any]
    sent_at: Optional[str]
    delivered_at: Optional[str]
    bounce_type: Optional[str]
    bounce_reason: str
    credits_consumed: int
    created_at: str
    updated_at: str


class ValidationResult(TypedDict, total=False):
    id: str
    email: str
    status: str
    score: int
    verdict: str
    is_valid: bool
    verification_status: Optional[str]
    sub_status: Optional[str]
    mode: str
    cached: bool
    verified_at: Optional[str]
    suggestions: List[str]
    warnings: List[str]
    validation_time: float
    request_time: float
    timing: Dict[str, float]
    breakdown: Dict[str, Any]
    metadata: Dict[str, Any]


class BulkValidationJob(TypedDict, total=False):
    job_id: Any
    total_emails: int
    status: str
    message: str
    status_url: str


class BulkValidationStatus(TypedDict, total=False):
    job_id: Any
    status: str
    progress: int
    total_emails: int
    total_processed: int
    summary: Dict[str, Any]
    created_at: str
    updated_at: str


class SendingDomain(TypedDict, total=False):
    id: str
    domain: str
    verified: bool
    spf_verified: bool
    dkim_verified: bool
    dmarc_verified: bool
    verification_details: Dict[str, Any]
    dkim_selector: str
    dkim_public_key: Optional[str]
    status: str
    created_at: str
    updated_at: str


class Credits(TypedDict, total=False):
    id: str
    #: Validation credits.
    credits_remaining: int
    sending_credits_remaining: int
    credit_balances: Dict[str, Any]
    credits_used_this_month: int
    sending_used_this_month: int
    daily_sending: Dict[str, Any]
    billing_status: str
    current_plan: Optional[Dict[str, Any]]


class WebhookEvent(TypedDict, total=False):
    """A verified webhook delivery."""

    #: ``evt_`` plus 32 hex characters. Stable across redeliveries: de-duplicate on it.
    id: str
    #: email.sent, email.delivered, email.delivery_delayed, email.bounced,
    #: email.complained, email.failed, email.opened, email.clicked,
    #: domain.verified, domain.failed
    type: str
    created_at: str
    data: Dict[str, Any]
