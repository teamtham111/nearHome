"""Absolute buyer-fit scoring with separate shortlist ranking metadata."""

from __future__ import annotations

import math
from typing import Any
from uuid import UUID

from app.core.config import settings
from app.domain.enums import DataStatus, PriorityType
from app.domain.models import (
    BuyerProfile,
    ConfirmedListing,
    JourneyEstimate,
    MetricResult,
    PreferenceScore,
    Priority,
)
from app.engines.future_value import gain_score, net_gain

# The measurements behind each priority: the same ones the results page averages.
# TRANSPORT_MEASURES and DRIVING_MEASURES in the web's result-cards.tsx must match.
_BENCHMARK_FEATURE_SETS = {
    PriorityType.PUBLIC_TRANSPORT: ("public_transport",),
    # Nearest major road and next nearest major road, then the extra time at peak hour.
    PriorityType.DRIVING: ("driving_baseline", "driving_peak_delay"),
}

# The older bus corridor counts are used only where a block has no count of areas.
_REPLACED_MEASUREMENTS = {
    "pt_direct_bus_corridors": "pt_direct_bus_areas_within_60_min",
    "pt_one_transfer_bus_corridors": "pt_bus_areas_within_60_min",
}

TIE_THRESHOLD = 3.0  # absolute overall-fit points

# Priorities the results page can re-rank by without a new comparison.
RERANKABLE_PRIORITIES = (
    PriorityType.AFFORDABILITY,
    PriorityType.SPACE,
    PriorityType.LEASE,
    PriorityType.PUBLIC_TRANSPORT,
    PriorityType.DRIVING,
    PriorityType.SCHOOLS,
    PriorityType.FAIR_PRICE,
    PriorityType.FUTURE_VALUE,
)


class PreferenceScoringEngine:
    SCORING_VERSION = settings.scoring_version

    @classmethod
    def score(
        cls,
        listings: list[ConfirmedListing],
        eligible_ids: list[UUID],
        buyer_profile: BuyerProfile,
        immediate_metrics: list[MetricResult],
        journey_estimates: list[JourneyEstimate] | None = None,
        enriched_fields_by_listing: dict[UUID, dict[str, Any]] | None = None,
        benchmarks_by_listing: dict[Any, dict[str, Any]] | None = None,
    ) -> list[PreferenceScore]:
        if not buyer_profile.priorities:
            return []

        eligible = [l for l in listings if l.listing_id in eligible_ids]
        if not eligible:
            return []

        journey_estimates = journey_estimates or []
        enriched_fields_by_listing = enriched_fields_by_listing or {}
        raw_by_listing: dict[UUID, dict[str, float | None]] = {l.listing_id: {} for l in eligible}
        absolute_by_listing: dict[UUID, dict[str, float]] = {l.listing_id: {} for l in eligible}
        basis_by_listing: dict[UUID, dict[str, str]] = {l.listing_id: {} for l in eligible}
        percentiles_by_listing: dict[UUID, dict[str, dict[str, float]]] = {l.listing_id: {} for l in eligible}

        def score_priority(priority: Priority, record: bool = True) -> dict[UUID, float]:
            """Score one priority for every eligible listing; records raw values and basis."""
            pid = priority.identifier
            values = cls._collect_raw_values(
                priority,
                eligible,
                immediate_metrics,
                journey_estimates,
                enriched_fields_by_listing,
            )
            feature_sets = _BENCHMARK_FEATURE_SETS.get(priority.priority_type)
            if feature_sets:
                # One scale per priority: percentiles only if every listing that has
                # a value here also has percentiles; otherwise the composite for all.
                scored = [lid for lid, value in values.items() if value is not None]
                found = {
                    lid: cls._benchmark_percentiles(
                        (benchmarks_by_listing or {}).get(lid) or (benchmarks_by_listing or {}).get(str(lid)),
                        feature_sets,
                    )
                    for lid in values
                }
                use_percentiles = any(found.values()) and all(found[lid] for lid in scored)
                if use_percentiles:
                    for lid, percentiles in found.items():
                        if percentiles and not record:
                            values[lid] = sum(percentiles.values()) / len(percentiles)
                        elif percentiles:
                            # Each measurement is its own comparison, weighted equally inside this priority.
                            values[lid] = sum(percentiles.values()) / len(percentiles)
                            basis_by_listing[lid][pid] = "benchmark_percentiles"
                            percentiles_by_listing[lid][pid] = percentiles
                elif record:
                    for lid in scored:
                        basis_by_listing[lid][pid] = "composite_fallback"
            if record:
                for lid, val in values.items():
                    raw_by_listing[lid][pid] = val
            return cls._absolute_scores(priority, values, buyer_profile)

        for priority in buyer_profile.priorities:
            for lid, score in score_priority(priority).items():
                absolute_by_listing[lid][priority.identifier] = score

        # Every re-rankable priority, chosen or not, so the results page can
        # re-order the flats when the buyer taps a different priority.
        all_by_listing: dict[UUID, dict[str, float]] = {l.listing_id: {} for l in eligible}
        for priority_type in RERANKABLE_PRIORITIES:
            chosen = next((p for p in buyer_profile.priorities if p.priority_type == priority_type), None)
            if chosen is not None:
                for lid in all_by_listing:
                    if chosen.identifier in absolute_by_listing[lid]:
                        all_by_listing[lid][chosen.identifier] = absolute_by_listing[lid][chosen.identifier]
                continue
            probe = Priority(priority_type=priority_type, rank=0, weight=0.0)
            for lid, score in score_priority(probe, record=False).items():
                all_by_listing[lid][probe.identifier] = score

        scores: list[PreferenceScore] = []
        totals: list[float] = []
        for listing in eligible:
            lid = listing.listing_id
            listing_scores = absolute_by_listing[lid]
            weight_total = sum(
                p.weight for p in buyer_profile.priorities if p.identifier in listing_scores
            )
            weights = {
                p.identifier: p.weight / weight_total
                for p in buyer_profile.priorities
                if p.identifier in listing_scores and weight_total
            }
            sub_scores = {pid: score for pid, score in listing_scores.items() if pid in weights}
            total = sum(score * weights[pid] for pid, score in sub_scores.items()) if sub_scores else 0.0
            totals.append(total)
            scores.append(
                PreferenceScore(
                    listing_id=lid,
                    total_score=round(total, 2),
                    sub_scores={k: round(v, 2) for k, v in sub_scores.items()},
                    weights=weights,
                    raw_values=raw_by_listing[lid],
                    coverage=cls._coverage(listing_scores, buyer_profile.priorities),
                    is_tie_candidate=False,
                    trade_off_flags=[],
                    scoring_version=cls.SCORING_VERSION,
                    overall_fit_score=round(total, 2) if sub_scores else None,
                    score_basis={k: v for k, v in basis_by_listing[lid].items() if k in sub_scores},
                    benchmark_percentiles={
                        k: v for k, v in percentiles_by_listing[lid].items() if k in sub_scores
                    },
                    all_priority_scores={k: round(v, 2) for k, v in all_by_listing[lid].items()},
                )
            )

        if len(totals) >= 2:
            max_t = max(totals)
            min_t = min(totals)
            tie = max_t - min_t <= TIE_THRESHOLD and max_t > 0
            for ps in scores:
                ps.is_tie_candidate = tie

        rank = 0
        previous_score: float | None = None
        ranked_scores = sorted(
            scores,
            key=lambda item: item.overall_fit_score if item.overall_fit_score is not None else -1,
            reverse=True,
        )
        for index, ps in enumerate(ranked_scores, start=1):
            score = ps.overall_fit_score
            if previous_score is None or score is None or abs(score - previous_score) > 0.01:
                rank = index
            ps.rank = rank
            previous_score = score

        return scores

    @staticmethod
    def _benchmark_percentiles(benchmarks: dict[str, Any] | None, feature_sets: tuple[str, ...]) -> dict[str, float]:
        """Singapore "better than" percentages for the measurements of these feature sets.

        Only measurements with an available comparison count; unavailable or
        withheld ones are left out rather than treated as zero.
        """
        found: dict[str, float] = {}
        for measurement in (benchmarks or {}).get("measurements") or []:
            if measurement.get("feature_set") not in feature_sets:
                continue
            if measurement.get("value_status") not in ("measured", "worst"):
                continue
            national = measurement.get("national") or {}
            pct = national.get("better_than_pct")
            if national.get("status") == "available" and isinstance(pct, (int, float)) and math.isfinite(pct):
                found[str(measurement["key"])] = float(pct)
        for old, new in _REPLACED_MEASUREMENTS.items():
            if new in found:
                found.pop(old, None)
        return found

    @classmethod
    def _collect_raw_values(
        cls,
        priority: Priority,
        listings: list[ConfirmedListing],
        metrics: list[MetricResult],
        journeys: list[JourneyEstimate],
        enriched_fields_by_listing: dict[UUID, dict[str, Any]],
    ) -> dict[UUID, float | None]:
        priority_type = priority.priority_type
        result: dict[UUID, float | None] = {}

        for listing in listings:
            lid = listing.listing_id
            if priority_type == PriorityType.AFFORDABILITY:
                result[lid] = listing.asking_price
            elif priority_type == PriorityType.SPACE:
                result[lid] = listing.floor_area_sqm
            elif priority_type == PriorityType.LEASE:
                result[lid] = cls._lease_months(listing, metrics)
            elif priority_type == PriorityType.IMPORTANT_LOCATION_JOURNEY:
                loc_journeys = [
                    j
                    for j in journeys
                    if j.listing_id == lid
                    and j.important_location_id == priority.important_location_id
                    and j.status == DataStatus.AVAILABLE
                    and j.duration_seconds is not None
                ]
                durations = [j.duration_seconds for j in loc_journeys if j.duration_seconds is not None]
                result[lid] = float(min(durations)) if durations else None
            elif priority_type in (PriorityType.PUBLIC_TRANSPORT, PriorityType.DRIVING):
                field_name = (
                    "public_transport"
                    if priority_type == PriorityType.PUBLIC_TRANSPORT
                    else "driving_access"
                )
                field = enriched_fields_by_listing.get(lid, {}).get(field_name) or {}
                # Both Public Transport and Driving store the recommendation-eligible
                # score under "overall_score" — None whenever assessed data coverage
                # falls below the model's minimum threshold (see ModelRollup).
                value = field.get("overall_score")
                result[lid] = (
                    float(value)
                    if isinstance(value, (int, float)) and math.isfinite(value)
                    else None
                )
            elif priority_type == PriorityType.FAIR_PRICE:
                field = enriched_fields_by_listing.get(lid, {}).get("fair_price") or {}
                estimate = cls._fair_price_estimate(field)
                if estimate is not None:
                    gap = (estimate - listing.asking_price) / estimate
                    confidence = str(field.get("confidence", "LOW")).upper()
                    multiplier = {"HIGH": 1.0, "MEDIUM": 0.8, "LOW": 0.5}.get(confidence, 0.25)
                    result[lid] = gap * multiplier
                else:
                    result[lid] = None
            elif priority_type == PriorityType.FUTURE_VALUE:
                field = enriched_fields_by_listing.get(lid, {}).get("fair_price") or {}
                estimate = cls._fair_price_estimate(field)
                # The estimate may rest on a lease worked out from the block, which the listing lacks.
                used = field.get("remaining_lease_months_used")
                months = used if isinstance(used, (int, float)) else cls._lease_months(listing, metrics)
                result[lid] = (
                    net_gain(listing.asking_price, estimate, months / 12)
                    if estimate is not None and months is not None and listing.asking_price
                    else None
                )
            elif priority_type == PriorityType.SCHOOLS:
                field = enriched_fields_by_listing.get(lid, {}).get("schools") or {}
                value = field.get("score")
                result[lid] = (
                    float(value)
                    if isinstance(value, (int, float)) and math.isfinite(value)
                    else None
                )
            else:
                result[lid] = None
        return result

    @staticmethod
    def _lease_months(listing: ConfirmedListing, metrics: list[MetricResult]) -> float | None:
        if listing.remaining_lease_months is not None:
            return float(listing.remaining_lease_months)
        if listing.remaining_lease_years is not None:
            return float(listing.remaining_lease_years) * 12
        metric = next(
            (
                m
                for m in metrics
                if m.listing_id == listing.listing_id
                and m.metric_name in {"remaining_lease_months", "remaining_lease_years"}
            ),
            None,
        )
        if metric is None or not isinstance(metric.raw_value, (int, float)):
            return None
        if metric.metric_name == "remaining_lease_years":
            return float(metric.raw_value) * 12
        return float(metric.raw_value)

    @staticmethod
    def _fair_price_estimate(field: dict[str, Any]) -> float | None:
        estimate = field.get("final_estimate", field.get("central_estimate"))
        if (
            isinstance(estimate, (int, float))
            and math.isfinite(estimate)
            and estimate > 0
            and field.get("status") == DataStatus.AVAILABLE.value
        ):
            return float(estimate)
        return None

    @classmethod
    def _absolute_scores(
        cls,
        priority: Priority,
        values: dict[UUID, float | None],
        buyer_profile: BuyerProfile,
    ) -> dict[UUID, float]:
        available = {
            key: value
            for key, value in values.items()
            if value is not None and math.isfinite(value)
        }
        if not available:
            return {}
        return {
            key: round(cls._absolute_score(priority.priority_type, value, buyer_profile.max_budget), 2)
            for key, value in available.items()
        }

    @staticmethod
    def _absolute_score(priority_type: PriorityType, value: float, max_budget: float) -> float:
        """Return a stable 0–100 score that does not depend on peer listings."""
        if priority_type == PriorityType.AFFORDABILITY:
            ratio = value / max_budget if max_budget > 0 else math.inf
            score = 100 - max(0.0, ratio - 0.75) * 200
        elif priority_type == PriorityType.SPACE:
            score = (value - 60) / 60 * 100
        elif priority_type == PriorityType.LEASE:
            score = (value / 12 - 40) / 40 * 100
        elif priority_type == PriorityType.IMPORTANT_LOCATION_JOURNEY:
            score = 100 - (value / 60 - 15) / 60 * 100
        elif priority_type == PriorityType.FAIR_PRICE:
            score = 50 + value * 500
        elif priority_type == PriorityType.FUTURE_VALUE:
            score = gain_score(value)
        else:
            score = value
        return max(0.0, min(100.0, score))

    @staticmethod
    def _coverage(sub_scores: dict[str, float], priorities: list[Priority]) -> float:
        if not priorities:
            return 0.0
        covered = sum(1 for priority in priorities if priority.identifier in sub_scores)
        return round(covered / len(priorities), 2)
