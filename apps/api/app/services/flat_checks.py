"""Which flats already have results, so a check only does what is missing."""

from __future__ import annotations

from collections.abc import Iterable
from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID

from app.domain.enums import EnrichmentStatus, EnrichmentType
from app.models.orm import EnrichmentRunORM

CheckState = Literal["new", "incomplete", "checked"]

SETTLED = {EnrichmentStatus.SUCCEEDED.value, EnrichmentStatus.UNAVAILABLE.value, EnrichmentStatus.FAILED.value}
# Checks that call a provider, so a missing result may only mean that the provider was down.
_PROVIDER_CHECKS = (
    EnrichmentType.GEOCODING.value,
    EnrichmentType.PUBLIC_TRANSPORT.value,
    EnrichmentType.DRIVING_ACCESS.value,
)
# How long a missing result stands before the next check asks for it again. Going back and forward never repeats it.
RETRY_MISSING_AFTER = timedelta(hours=1)


def check_state(runs: Iterable[EnrichmentRunORM], now: datetime | None = None) -> CheckState:
    """How far one flat has got, from its stage rows.

    ``new`` has no results yet. ``incomplete`` can be compared, but one of its
    checks never ran or came back empty a while ago, so the next check redoes it.
    """
    by_type = {run.enrichment_type: run for run in runs}
    price = by_type.get(EnrichmentType.FAIR_PRICE.value)
    if price is None or price.status not in SETTLED:
        return "new"
    retry_before = (now or datetime.now(UTC)) - RETRY_MISSING_AFTER
    for kind in _PROVIDER_CHECKS:
        run = by_type.get(kind)
        if run is None or run.status not in SETTLED:
            return "incomplete"
        if run.status != EnrichmentStatus.SUCCEEDED.value and (
            run.completed_at is None or run.completed_at < retry_before
        ):
            return "incomplete"
    return "checked"


def check_states(listing_ids: list[UUID], runs: Iterable[EnrichmentRunORM]) -> dict[UUID, CheckState]:
    grouped: dict[UUID, list[EnrichmentRunORM]] = {listing_id: [] for listing_id in listing_ids}
    for run in runs:
        if run.listing_id in grouped:
            grouped[run.listing_id].append(run)
    return {listing_id: check_state(rows) for listing_id, rows in grouped.items()}


def in_job(listing_ids: list[UUID], runs: Iterable[EnrichmentRunORM], job_created_at: datetime) -> list[UUID]:
    """The flats a running job is checking: those still waiting, and those it has already finished."""
    prices = {run.listing_id: run for run in runs if run.enrichment_type == EnrichmentType.FAIR_PRICE.value}
    return [
        listing_id
        for listing_id in listing_ids
        if (run := prices.get(listing_id)) is not None
        and (run.status not in SETTLED or (run.completed_at is not None and run.completed_at >= job_created_at))
    ]
