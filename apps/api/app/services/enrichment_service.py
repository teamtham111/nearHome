"""Enrichment orchestration — runs independent jobs per listing."""

from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import replace
from datetime import date, datetime, timedelta
from uuid import UUID

from sqlalchemy.orm import Session

from app.adapters.base import GeocodeResult
from app.adapters.factory import (
    get_free_routing_provider,
    get_geocoding_adapter,
    get_journey_routes_adapter,
    get_routing_provider,
    get_transactions_adapter,
)
from app.adapters.parking.hdb_availability import CarparkAvailabilityProvider
from app.core.config import settings
from app.core.logging import get_logger
from app.domain.enums import (
    ComponentStatus,
    DataStatus,
    EnrichmentStatus,
    EnrichmentType,
    JourneyMode,
    Provenance,
)
from app.domain.models import BuyerProfile, ConfirmedListing, ImportantLocation, JourneyEstimate
from app.domain.transport_models import ComponentResult, ModelRollup
from app.engines.driving.engine import (
    assemble_driving_rollup,
    compute_driving_baseline,
    compute_driving_paid_evidence,
    paid_evidence_not_requested,
)
from app.engines.driving.stored_evidence import stored_peak_access_penalty, stored_route_connectivity
from app.engines.fair_price import FairPriceEngine
from app.engines.fair_price_comparables import (
    derive_lease_commencement_from_transactions,
    derive_town_match_evidence,
    infer_flat_model_from_transactions,
)
from app.engines.public_transport.engine import compute_public_transport_model
from app.engines.schools import SchoolsEngine
from app.models.orm import ConfirmedListingORM, JourneyEstimateORM
from app.repositories.block_repository import BlockRepository
from app.repositories.carpark_repository import CarparkRepository
from app.repositories.enrichment_repository import EnrichmentRepository
from app.repositories.journey_cache_repository import JourneyCacheRepository, location_key
from app.repositories.mappers import confirmed_listing_from_orm
from app.repositories.session_repository import SessionRepository
from app.services.block_features import (
    BlockFeatureOutcome,
    BlockFeatureService,
    BlockIdentity,
    payload_provenance,
    registry_geocode,
    resolve_block,
)
from app.services.enrichment_metrics import collect_enrichment_metrics, measure_stage
from app.services.flat_checks import CheckState, check_states
from app.services.journey.timestamp_resolver import resolve_departure_timestamp
from app.services.lease_estimation import LeaseEvidenceCache, estimate_remaining_lease
from app.services.smart_paste.flat_attributes import normalise_listing_subtype
from app.utils.hdb_address import canonical_hdb_address_key

logger = get_logger(__name__)


def resolve_flat_model_for_enrichment(
    listing: ConfirmedListing,
    transaction_records: list,
) -> tuple[str | None, str | None]:
    """Resolve explicit listing evidence before conservative transaction fallback."""
    if listing.flat_model:
        return listing.flat_model, listing.flat_model_source
    subtype = normalise_listing_subtype(listing.raw_listing_subtype or listing.listing_flat_subtype)
    if subtype.flat_model:
        return subtype.flat_model, "derived_from_subtype"
    if transaction_records:
        return infer_flat_model_from_transactions(transaction_records, listing)
    return None, None


def _rollup_to_field(rollup: ModelRollup) -> dict:
    """Serialise a Public Transport / Driving `ModelRollup` for storage in
    `enriched_fields`. `overall_score` is only populated when
    `counts_toward_recommendation` is True — `PreferenceScoringEngine`
    reads this key and correctly drops `None` per listing, so an
    incomplete assessment can never silently influence the recommendation.
    """
    return {
        "overall_score": rollup.overall_score,
        "display_score": rollup.display_score,
        "unrounded_score": rollup.unrounded_score,
        "is_complete": rollup.is_complete,
        "counts_toward_recommendation": rollup.counts_toward_recommendation,
        "coverage_ratio": rollup.coverage_ratio,
        "assessed_components": rollup.assessed_component_names,
        "excluded_components": rollup.excluded_component_names,
        "warnings": rollup.warnings,
        "incomplete_routing": rollup.incomplete_routing,
        "components": [c.to_dict() for c in rollup.components],
    }


def _component_from_dict(data: dict) -> ComponentResult:
    """Rebuild a stored component so per-listing persistence can reuse it."""
    return ComponentResult(
        name=data["name"],
        value=data.get("value"),
        score=data.get("score"),
        weight=data.get("weight", 0.0),
        status=ComponentStatus(data.get("status", "not_assessed")),
        explanation=data.get("explanation", ""),
        strengths=data.get("strengths") or [],
        limitations=data.get("limitations") or [],
        evidence=data.get("evidence") or [],
        source=data.get("source"),
        provenance=Provenance(data.get("provenance", "CALCULATED")),
        confidence=data.get("confidence", "unavailable"),
    )


def _first_component(outcome: BlockFeatureOutcome | None) -> ComponentResult | None:
    if outcome is None:
        return None
    components = (outcome.payload or {}).get("components") or []
    return _component_from_dict(components[0]) if components else None


def _rollup_provenance(rollup: ModelRollup) -> str:
    provenances = {c.provenance.value for c in rollup.components if c.is_assessed}
    if not provenances:
        return "unavailable"
    if "ROUTED_LIVE" in provenances:
        return "ROUTED_LIVE"
    return sorted(provenances)[0]


def _trip_modes(trip: ImportantLocation) -> list[str]:
    return [
        mode.value
        for mode in (JourneyMode.PUBLIC_TRANSPORT, JourneyMode.DRIVING)
        if trip.transport_mode in (mode, JourneyMode.BOTH)
    ]


class EnrichmentService:
    def __init__(self, db: Session) -> None:
        self.db = db
        self.repo = EnrichmentRepository(db)
        self.carpark_repo = CarparkRepository(db)
        self.session_repo = SessionRepository(db)
        self.lease_cache = LeaseEvidenceCache()
        self.block_repo = BlockRepository(db)
        self.block_features = BlockFeatureService(self.block_repo)
        self.free_routing = None

    def _geocode_listing(self, address: str) -> GeocodeResult:
        """Use the stored block location; ask OneMap only for a block we do not hold."""
        if not settings.demo_mode:
            try:
                stored = registry_geocode(self.block_repo, address)
            except Exception as exc:  # registry problems must never block enrichment
                logger.warning("registry_geocode_failed", error_type=type(exc).__name__)
                stored = None
            if stored is not None:
                return stored
        return get_geocoding_adapter().geocode(address)

    def _resolve_block(self, listing: ConfirmedListing, geo) -> BlockIdentity | None:
        """Associate the listing with its HDB block and persist the link."""
        if not settings.block_feature_reuse_enabled:
            return None
        try:
            identity = resolve_block(
                self.block_repo,
                address=listing.address,
                geocode_postal_code=getattr(geo, "postal_code", None),
                geocode_block=getattr(geo, "block", None),
                geocode_street=getattr(geo, "street", None),
                geocode_latitude=getattr(geo, "latitude", None),
                geocode_longitude=getattr(geo, "longitude", None),
            )
        except Exception as exc:  # registry problems must never block enrichment
            logger.warning("block_resolution_failed", error_type=type(exc).__name__)
            return None
        if identity is None:
            return None
        listing_orm = self.db.get(ConfirmedListingORM, listing.listing_id)
        if listing_orm is not None:
            listing_orm.block_key = identity.block_key
        self.repo.save_enriched_field(
            listing.listing_id,
            "block_identity",
            identity.to_dict(),
            DataStatus.AVAILABLE.value,
            "HDB_BLOCK_REGISTRY" if identity.in_registry else "LISTING_ADDRESS",
            provenance="OFFICIAL" if identity.in_registry else "CALCULATED",
        )
        return identity

    def _block_completion_year(self, identity: BlockIdentity | None) -> int | None:
        """Completion year from the HDB registry, used only when nothing better gives the lease."""
        if identity is None or not identity.in_registry:
            return None
        try:
            block = self.block_repo.get_block(identity.block_key)
        except Exception as exc:  # registry problems must never block enrichment
            logger.warning("block_completion_year_failed", error_type=type(exc).__name__)
            return None
        return block.year_completed if block is not None else None

    def _block_feature(
        self,
        identity: BlockIdentity | None,
        feature_set: str,
        fallback_origin: tuple[float, float],
        compute: Callable[[float, float], dict],
        *,
        reuse: bool = True,
    ) -> dict:
        """Reuse the block's stored result, or calculate once from the block origin."""
        if (
            identity is None
            or identity.origin_latitude is None
            or identity.origin_longitude is None
            or identity.origin_source is None
        ):
            return compute(*fallback_origin)
        outcome = self.block_features.get_or_compute(
            identity.block_key,
            feature_set,
            (identity.origin_latitude, identity.origin_longitude),
            identity.origin_source,
            compute,
            reuse=reuse,
        )
        payload = dict(outcome.payload)
        payload["block_feature"] = {
            "block_key": identity.block_key,
            "reused": outcome.reused,
            "origin_latitude": outcome.origin_latitude,
            "origin_longitude": outcome.origin_longitude,
            "calculation_version": outcome.calculation_version,
            "source_fingerprint": outcome.source_fingerprint,
            "computed_at": outcome.computed_at.isoformat(),
        }
        return payload

    def _free_provider(self):
        if self.free_routing is None:
            self.free_routing = get_free_routing_provider()
        return self.free_routing

    def _driving_field(
        self,
        identity: BlockIdentity | None,
        fallback_origin: tuple[float, float],
        listing: ConfirmedListing,
        paid_routing,
        availability_provider: CarparkAvailabilityProvider | None,
    ) -> dict:
        """Free baseline block result plus paid Google evidence for this shortlisted home."""
        baseline = self._block_feature(
            identity,
            "driving_baseline",
            fallback_origin,
            lambda la, lo: {
                "components": [
                    c.to_dict()
                    for c in compute_driving_baseline(
                        la,
                        lo,
                        self._free_provider(),
                        availability_provider=availability_provider,
                        history_lookup=self.carpark_repo.historical_summary,
                        listing_address=listing.address,
                    )
                ],
                "routing_provider": self._free_provider().provider_name,
            },
        )
        components = [_component_from_dict(c) for c in baseline.get("components") or []]
        major = next((c for c in components if c.name == "major_road_access"), None)
        anchor = ((major.value or {}).get("selected_entry") or {}).get("candidate_id") if major else None
        stored_meta = None
        if not settings.google_driving_evidence_enabled:
            # Route flexibility (OSRM) and peak-hour delay (Mapbox) are
            # precomputed for every HDB block by the nationwide run, so a
            # listing reads them from storage and makes no routing call.
            paid, stored_meta = self._stored_driving_evidence(identity)
            paid_meta = None
        elif major is None or paid_routing is None:
            paid = [c.to_dict() for c in paid_evidence_not_requested("Major-road access was not calculated.")]
            paid_meta = None
        else:

            def compute_paid(la: float, lo: float) -> dict:
                return {
                    "components": [c.to_dict() for c in compute_driving_paid_evidence(la, lo, paid_routing, major)],
                    "anchor_candidate_id": anchor,
                    "routing_provider": paid_routing.provider_name,
                }

            # Reuse stored Google evidence only when it was anchored on the
            # same baseline entry; otherwise request it again.
            evidence = self._block_feature(identity, "driving_google_evidence", fallback_origin, compute_paid)
            if evidence.get("anchor_candidate_id") != anchor:
                evidence = self._block_feature(
                    identity, "driving_google_evidence", fallback_origin, compute_paid, reuse=False
                )
            paid = evidence.get("components") or []
            paid_meta = evidence.get("block_feature")
        rollup = assemble_driving_rollup(components + [_component_from_dict(c) for c in paid])
        field = _rollup_to_field(rollup)
        field["block_feature"] = baseline.get("block_feature")
        field["google_evidence"] = paid_meta
        field["stored_driving_evidence"] = stored_meta
        field["routing_providers"] = {
            "baseline": baseline.get("routing_provider"),
            "flexibility_and_peak": getattr(paid_routing, "provider_name", None)
            if settings.google_driving_evidence_enabled
            else "osrm+mapbox (precomputed per block)",
        }
        return field

    def _stored_driving_evidence(self, identity: BlockIdentity | None) -> tuple[list[dict], dict | None]:
        """Route flexibility and peak delay from the block's stored OSRM and Mapbox results."""
        stored: dict[str, BlockFeatureOutcome | None] = {"driving_route_flexibility": None, "driving_peak_delay": None}
        if identity is not None:
            for feature_set in stored:
                try:
                    stored[feature_set] = self.block_features.cached(identity.block_key, feature_set)
                except Exception as exc:  # a storage problem must not fail the listing
                    logger.warning(
                        "stored_driving_evidence_unavailable", feature_set=feature_set, error=type(exc).__name__
                    )
        components = [
            stored_route_connectivity(_first_component(stored["driving_route_flexibility"])),
            stored_peak_access_penalty(_first_component(stored["driving_peak_delay"])),
        ]
        meta = {
            feature_set: (
                {"computed_at": outcome.computed_at.isoformat(), "calculation_version": outcome.calculation_version}
                if outcome is not None
                else None
            )
            for feature_set, outcome in stored.items()
        }
        return [c.to_dict() for c in components], meta

    def plan_enrichments(self, session_id: UUID, profile: BuyerProfile | None) -> list[str]:
        """Return enrichment types needed for this session."""
        types = [
            EnrichmentType.GEOCODING.value,
            EnrichmentType.PROPERTY_DATA.value,
            EnrichmentType.TRANSACTION_DATA.value,
            EnrichmentType.LEASE.value,
            EnrichmentType.FAIR_PRICE.value,
        ]
        if profile:
            # The comparison always shows both; the buyer's usual way only decides which comes first.
            types += [EnrichmentType.PUBLIC_TRANSPORT.value, EnrichmentType.DRIVING_ACCESS.value]
            if profile.schools_matter:
                types.append(EnrichmentType.SCHOOLS.value)
            for loc in profile.important_locations:
                if not loc.is_complete:
                    continue
                if loc.transport_mode in (JourneyMode.PUBLIC_TRANSPORT, JourneyMode.BOTH):
                    types.append(EnrichmentType.IMPORTANT_LOCATION_PT.value)
                if loc.transport_mode in (JourneyMode.DRIVING, JourneyMode.BOTH):
                    types.append(EnrichmentType.IMPORTANT_LOCATION_DRIVING.value)
        return list(dict.fromkeys(types))

    def run_session_enrichment(
        self,
        session_id: UUID,
        simulate_delay: bool = True,
        progress_callback: Callable[[str], None] | None = None,
        job_id: UUID | None = None,
    ) -> dict:
        """Run one session with request-scoped performance diagnostics."""
        # Free provider (OneMap) for block measurements; paid provider (Google)
        # only for shortlisted-home driving evidence and personal journeys.
        routing_provider = get_routing_provider()
        self.free_routing = get_free_routing_provider()
        try:
            with collect_enrichment_metrics(job_id=str(job_id) if job_id else None, session_id=str(session_id)):
                return self._run_session_enrichment(
                    session_id,
                    simulate_delay=simulate_delay,
                    progress_callback=progress_callback,
                    routing_provider=routing_provider,
                )
        finally:
            for provider in (routing_provider, self.free_routing):
                close = getattr(provider, "close", None)
                if callable(close):
                    close()

    def _run_session_enrichment(
        self,
        session_id: UUID,
        simulate_delay: bool = True,
        progress_callback: Callable[[str], None] | None = None,
        routing_provider=None,
    ) -> dict:
        """Check the flats that have no results yet, with optional durable job-stage updates.

        Flats that were checked before keep their results, and so do their trips.

        The callback deliberately reports only coarse safe stages. It never
        receives raw listing text, provider credentials, or exception details.
        """

        def report(stage: str) -> None:
            if progress_callback is not None:
                progress_callback(stage)

        session = self.session_repo.get_session(session_id)
        if not session:
            raise ValueError("Session not found")
        profile = self.session_repo.get_buyer_profile(session_id)
        listings = session.listings
        states = self.check_states(listings)
        results = {"listings": [], "errors": []}
        report("preparing_data")

        availability_provider = CarparkAvailabilityProvider()

        for listing_orm in listings:
            if states[listing_orm.id] == "checked":
                continue
            listing = confirmed_listing_from_orm(listing_orm)
            # Status transitions commit before provider calls; subsequent
            # related field writes are coalesced until the next transition.
            with self.repo.batch():
                listing_result = self._enrich_listing(
                    listing,
                    profile,
                    simulate_delay,
                    availability_provider,
                    routing_provider,
                    progress_callback=report,
                )
            results["listings"].append(listing_result)

        if profile and profile.important_locations:
            report("calculating_journeys")
            with self.repo.batch():
                self._enrich_journeys(listings, profile, simulate_delay)

        report("finalising_results")
        return results

    def _enrich_listing(
        self,
        listing: ConfirmedListing,
        profile: BuyerProfile | None,
        simulate_delay: bool,
        availability_provider: CarparkAvailabilityProvider | None = None,
        routing_provider=None,
        progress_callback: Callable[[str], None] | None = None,
    ) -> dict:
        lid = listing.listing_id
        town: str | None = None
        town_source: str | None = None
        town_derivation: dict[str, object] | None = None
        lat: float | None = None
        lng: float | None = None
        identity: BlockIdentity | None = None
        transaction_records = []
        with measure_stage("transaction_fixture_loading", listing_id=str(lid)):
            try:
                transaction_records = get_transactions_adapter().all_records()
            except Exception:
                transaction_records = []

        if progress_callback is not None:
            progress_callback("geocoding_and_property")
        # Geocoding
        self.repo.upsert_run(lid, EnrichmentType.GEOCODING.value, EnrichmentStatus.RUNNING.value)
        if simulate_delay:
            time.sleep(0.05)
        try:
            with measure_stage("geocoding", listing_id=str(lid)):
                geo = self._geocode_listing(listing.address)
            if geo.town:
                town = geo.town
                town_source = "reverse_geocode"
                address_key = canonical_hdb_address_key(listing.address)
                town_derivation = {
                    "raw_listing_address": listing.address,
                    "canonical_address_key": (
                        {"block": address_key[0], "street": address_key[1]} if address_key else None
                    ),
                    "matching_transaction_count": None,
                    "matched_towns": [geo.town],
                    "town": geo.town,
                    "source": "reverse_geocode",
                    "reason": "authoritative_geocoder_town",
                }
            else:
                town_derivation = derive_town_match_evidence(transaction_records, listing.address)
                town = town_derivation["town"]
                town_source = town_derivation["source"]
            lat, lng = geo.latitude, geo.longitude
            self.repo.save_enriched_field(
                lid,
                "geocode",
                {
                    "latitude": geo.latitude,
                    "longitude": geo.longitude,
                    "formatted_address": geo.formatted_address,
                    "postal_code": geo.postal_code,
                    "town": town,
                    "town_source": town_source,
                    "town_derivation": town_derivation,
                    "provider": geo.provider,
                    "provenance": geo.provenance,
                },
                DataStatus.AVAILABLE.value,
                geo.provider,
                provenance=geo.provenance,
            )
            identity = self._resolve_block(listing, geo)
            self.repo.upsert_run(lid, EnrichmentType.GEOCODING.value, EnrichmentStatus.SUCCEEDED.value)
        except Exception as e:
            self.repo.upsert_run(lid, EnrichmentType.GEOCODING.value, EnrichmentStatus.FAILED.value, str(e))

        # Resolve one canonical, source-aware lease estimate. Persist the
        # result as well as passing the enriched copy to valuation so every
        # downstream API consumer sees the same canonical lease fields.
        self.repo.upsert_run(lid, EnrichmentType.LEASE.value, EnrichmentStatus.RUNNING.value)
        valuation_listing = listing
        if listing.lease_commencement_year is None:
            commencement_year, _ = derive_lease_commencement_from_transactions(
                transaction_records,
                listing.address,
            )
            if commencement_year is not None:
                valuation_listing = replace(valuation_listing, lease_commencement_year=commencement_year)

        lease_estimate = estimate_remaining_lease(
            valuation_listing,
            transaction_records,
            cache=self.lease_cache,
            block_completion_year=self._block_completion_year(identity),
        )
        if lease_estimate.remaining_lease_months is not None:
            months = lease_estimate.remaining_lease_months
            valuation_listing = replace(
                valuation_listing,
                remaining_lease_months=months,
                remaining_lease_years=round(months / 12, 2),
                remaining_lease_source=lease_estimate.source,
                remaining_lease_confidence=lease_estimate.confidence,
                remaining_lease_as_of_date=date.fromisoformat(lease_estimate.as_of_date),
                remaining_lease_status=DataStatus.AVAILABLE,
                lease_commencement_year=lease_estimate.lease_commencement_year
                or valuation_listing.lease_commencement_year,
            )
        else:
            valuation_listing = replace(
                valuation_listing,
                remaining_lease_months=None,
                remaining_lease_years=None,
                remaining_lease_source="unavailable",
                remaining_lease_confidence="unavailable",
                remaining_lease_as_of_date=date.fromisoformat(lease_estimate.as_of_date),
                remaining_lease_status=DataStatus.NOT_PROVIDED_BY_USER,
            )
        self.session_repo.update_lease_estimate(
            lid,
            lease_commencement_year=valuation_listing.lease_commencement_year,
            remaining_lease_months=valuation_listing.remaining_lease_months,
            remaining_lease_years=valuation_listing.remaining_lease_years,
            remaining_lease_source=valuation_listing.remaining_lease_source or lease_estimate.source,
            remaining_lease_confidence=valuation_listing.remaining_lease_confidence or lease_estimate.confidence,
            remaining_lease_as_of_date=valuation_listing.remaining_lease_as_of_date
            or date.fromisoformat(lease_estimate.as_of_date),
            remaining_lease_status=valuation_listing.remaining_lease_status,
            commit=False,
        )
        self.repo.save_enriched_field(
            lid,
            "remaining_lease_estimate",
            lease_estimate.to_dict(),
            DataStatus.AVAILABLE.value
            if lease_estimate.remaining_lease_months is not None
            else DataStatus.UNAVAILABLE.value,
            "HDB_LEASE_ESTIMATOR",
            confidence=lease_estimate.confidence.upper(),
            provenance=lease_estimate.source.upper(),
        )
        if lease_estimate.lease_commencement_year is not None:
            self.repo.save_enriched_field(
                lid,
                "lease_commencement_year",
                lease_estimate.lease_commencement_year,
                DataStatus.AVAILABLE.value,
                "HDB_LEASE_ESTIMATOR",
                confidence=lease_estimate.confidence.upper(),
                provenance=lease_estimate.source.upper(),
            )
        if lease_estimate.remaining_lease_months is not None:
            self.repo.save_enriched_field(
                lid,
                "remaining_lease_months",
                lease_estimate.remaining_lease_months,
                DataStatus.AVAILABLE.value,
                "HDB_LEASE_ESTIMATOR",
                confidence=lease_estimate.confidence.upper(),
                provenance=lease_estimate.source.upper(),
            )
        resolved_model, model_source = resolve_flat_model_for_enrichment(valuation_listing, transaction_records)
        if not listing.flat_model and resolved_model:
            # Re-resolve deterministic subtype evidence for listings confirmed
            # before subtype-derived flat models were persisted. Explicit codes
            # win over historical inference, which remains fallback-only.
            valuation_listing = replace(
                valuation_listing,
                flat_model=resolved_model,
                flat_model_source=model_source,
            )
            self.repo.save_enriched_field(
                lid,
                "hdb_flat_attributes",
                {"flat_model": resolved_model, "flat_model_source": model_source},
                DataStatus.AVAILABLE.value,
                "LISTING_FLAT_CODE" if model_source == "derived_from_subtype" else "HDB_TRANSACTIONS",
                confidence="HIGH" if model_source == "derived_from_subtype" else "MEDIUM",
                provenance="DERIVED_FROM_SUBTYPE" if model_source == "derived_from_subtype" else "INFERRED",
            )
        lease_provenance = lease_estimate.source.upper()
        self.repo.upsert_run(lid, EnrichmentType.LEASE.value, EnrichmentStatus.SUCCEEDED.value)

        if progress_callback is not None:
            progress_callback("calculating_fair_price")
        # Fair price
        self.repo.upsert_run(lid, EnrichmentType.FAIR_PRICE.value, EnrichmentStatus.RUNNING.value)
        with measure_stage("fair_price_prediction", listing_id=str(lid)):
            fp = FairPriceEngine.estimate(valuation_listing, town, town_source=town_source, records=transaction_records)
        if settings.app_env == "development":
            filter_status = fp.filter_status or {}
            applied = [
                name
                for name, state in filter_status.items()
                if isinstance(state, dict) and state.get("status") == "applied"
            ]
            omitted = [
                name
                for name, state in filter_status.items()
                if isinstance(state, dict) and state.get("status") == "omitted_missing"
            ]
            logger.info(
                "FAIR_PRICE_FILTER_DIAGNOSTIC",
                confirmed_listing={
                    "town": town,
                    "town_source": town_source,
                    "flat_type": valuation_listing.flat_type,
                    "listing_flat_subtype": valuation_listing.listing_flat_subtype,
                    "flat_model": valuation_listing.flat_model,
                    "storey_range": valuation_listing.storey_range,
                },
                filters_applied=applied,
                filters_omitted=omitted,
                relaxation_steps=filter_status.get("relaxation_steps", []),
                comparable_count_by_stage=fp.comparable_count_by_stage or {},
            )
        self.repo.save_enriched_field(
            lid,
            "fair_price",
            {
                "central_estimate": fp.central_estimate,
                "range_low": fp.range_low,
                "range_high": fp.range_high,
                "asking_difference_dollars": fp.asking_difference_dollars,
                "asking_difference_pct": fp.asking_difference_pct,
                "value_gap_percentage": fp.value_gap_percentage,
                "confidence": fp.confidence.value,
                "confidence_reasons": fp.confidence_reasons,
                "comparables": fp.comparables,
                "displayed_comparables": fp.comparables,
                "eligible_transaction_count": (fp.evidence or {}).get("eligible_comparable_count", 0),
                "all_comparables": fp.all_comparables or [],
                "method": fp.method,
                "status": fp.status.value,
                "model_version": fp.model_version,
                "final_estimate": fp.central_estimate,
                "warnings": fp.warnings or [],
                "comparable_evidence": fp.evidence or {},
                "comparable_model_version": fp.comparable_model_version,
                "filter_status": fp.filter_status or {},
                "filter_messages": fp.filter_messages or [],
                "warning_details": fp.warning_details or [],
                "comparable_count_by_stage": fp.comparable_count_by_stage or {},
                "town": town,
                "town_source": town_source,
                "flat_model_used": valuation_listing.flat_model,
                "flat_model_source": valuation_listing.flat_model_source,
                "remaining_lease_years_used": valuation_listing.remaining_lease_years,
                "remaining_lease_months_used": valuation_listing.remaining_lease_months,
                "remaining_lease_status": valuation_listing.remaining_lease_status.value,
                "remaining_lease_provenance": lease_provenance,
                "remaining_lease_source": lease_estimate.source,
                "remaining_lease_confidence": lease_estimate.confidence,
                "remaining_lease_as_of_date": lease_estimate.as_of_date,
                "remaining_lease_estimate": lease_estimate.to_dict(),
            },
            fp.status.value,
            "FAIR_PRICE_ENGINE",
            confidence=fp.confidence.value,
        )
        self.repo.upsert_run(
            lid,
            EnrichmentType.FAIR_PRICE.value,
            EnrichmentStatus.SUCCEEDED.value
            if fp.status != DataStatus.INSUFFICIENT_EVIDENCE
            else EnrichmentStatus.UNAVAILABLE.value,
        )

        if progress_callback is not None:
            progress_callback("calculating_transport")
        # Public transport
        if profile:
            self.repo.upsert_run(lid, EnrichmentType.PUBLIC_TRANSPORT.value, EnrichmentStatus.RUNNING.value)
            if lat is None or lng is None:
                self.repo.upsert_run(
                    lid,
                    EnrichmentType.PUBLIC_TRANSPORT.value,
                    EnrichmentStatus.UNAVAILABLE.value,
                    "Coordinates unavailable",
                )
            else:
                with measure_stage("public_transport_enrichment", listing_id=str(lid)):
                    pt_field = self._block_feature(
                        identity,
                        "public_transport",
                        (lat, lng),
                        lambda la, lo: {
                            **_rollup_to_field(compute_public_transport_model(la, lo, self._free_provider())),
                            "routing_provider": self._free_provider().provider_name,
                        },
                    )
                pt_available = pt_field.get("display_score") is not None
                self.repo.save_enriched_field(
                    lid,
                    "public_transport",
                    pt_field,
                    DataStatus.AVAILABLE.value if pt_available else DataStatus.UNAVAILABLE.value,
                    "PUBLIC_TRANSPORT_ENGINE",
                    provenance=payload_provenance("public_transport", pt_field),
                )
                self.repo.upsert_run(
                    lid,
                    EnrichmentType.PUBLIC_TRANSPORT.value,
                    EnrichmentStatus.SUCCEEDED.value if pt_available else EnrichmentStatus.UNAVAILABLE.value,
                )

        if progress_callback is not None:
            progress_callback("calculating_driving")
        # Driving
        if profile:
            self.repo.upsert_run(lid, EnrichmentType.DRIVING_ACCESS.value, EnrichmentStatus.RUNNING.value)
            if lat is None or lng is None:
                self.repo.upsert_run(
                    lid,
                    EnrichmentType.DRIVING_ACCESS.value,
                    EnrichmentStatus.UNAVAILABLE.value,
                    "Coordinates unavailable",
                )
            else:
                with measure_stage("driving_enrichment", listing_id=str(lid)):
                    dr_field = self._driving_field(
                        identity, (lat, lng), listing, routing_provider, availability_provider
                    )
                parking_data = next(
                    (c for c in dr_field.get("components") or [] if c.get("name") == "parking_convenience"), None
                )
                if parking_data is not None:
                    try:
                        parking_component = _component_from_dict(parking_data)
                        self.carpark_repo.save_matches_and_metric(lid, parking_component, commit=False)
                    except Exception as exc:
                        self.repo.save_enriched_field(
                            lid,
                            "parking_persistence_warning",
                            {"message": str(exc)},
                            DataStatus.TEMPORARILY_UNAVAILABLE.value,
                            "HDB_CARPARK_DATABASE",
                        )
                dr_available = dr_field.get("display_score") is not None
                self.repo.save_enriched_field(
                    lid,
                    "driving_access",
                    dr_field,
                    DataStatus.AVAILABLE.value if dr_available else DataStatus.UNAVAILABLE.value,
                    "DRIVING_ENGINE",
                    provenance=payload_provenance("driving_baseline", dr_field),
                )
                self.repo.upsert_run(
                    lid,
                    EnrichmentType.DRIVING_ACCESS.value,
                    EnrichmentStatus.SUCCEEDED.value if dr_available else EnrichmentStatus.UNAVAILABLE.value,
                )

        if progress_callback is not None:
            progress_callback("checking_schools")
        # Schools
        if profile and profile.schools_matter:
            self.repo.upsert_run(lid, EnrichmentType.SCHOOLS.value, EnrichmentStatus.RUNNING.value)
            self._check_schools(lid, lat, lng, profile)

        self.repo.upsert_run(lid, EnrichmentType.TRANSACTION_DATA.value, EnrichmentStatus.SUCCEEDED.value)
        self.repo.upsert_run(lid, EnrichmentType.PROPERTY_DATA.value, EnrichmentStatus.SUCCEEDED.value)

        return {"listing_id": str(lid), "town": town, "lat": lat, "lng": lng}

    def check_states(self, listings: list[ConfirmedListingORM]) -> dict[UUID, CheckState]:
        ids = [listing.id for listing in listings]
        return check_states(ids, self.repo.get_runs_for_session_listings(ids))

    def compared_listings(self, listings: list[ConfirmedListingORM]) -> list[ConfirmedListingORM]:
        """The flats to compare: a flat added since the last check waits, once two others have results."""
        states = self.check_states(listings)
        ready = [listing for listing in listings if states[listing.id] != "new"]
        return ready if len(ready) >= 2 else list(listings)

    def trips_to_time(self, session_id: UUID) -> list[ImportantLocation]:
        """Saved trips that a compared flat has no answer for at the trip's day, time and way of travel."""
        session = self.session_repo.get_session(session_id)
        profile = self.session_repo.get_buyer_profile(session_id)
        if session is None or profile is None:
            return []
        states = self.check_states(session.listings)
        ids = [listing.id for listing in session.listings if states[listing.id] != "new"]
        answered = {
            (row.listing_id, row.important_location_id, row.mode, row.requested_day_type, row.requested_time_local)
            for row in self.repo.get_journey_estimates(ids)
        }
        return [
            trip
            for trip in profile.important_locations
            if trip.is_complete
            and trip.usual_day_type is not None
            and any(
                (listing_id, trip.important_location_id, mode, trip.usual_day_type.value, trip.departure_time_local)
                not in answered
                for listing_id in ids
                for mode in _trip_modes(trip)
            )
        ]

    def refresh_schools(self, session_id: UUID) -> None:
        """Measure the chosen schools from every flat with a known place. Needs no provider, so it is instant."""
        session = self.session_repo.get_session(session_id)
        profile = self.session_repo.get_buyer_profile(session_id)
        if session is None or profile is None or not profile.schools_matter:
            return
        with self.repo.batch():
            for listing in session.listings:
                geocode = self.repo.get_field(listing.id, "geocode")
                if geocode is not None and geocode.value_json:
                    self._check_schools(
                        listing.id, geocode.value_json["latitude"], geocode.value_json["longitude"], profile
                    )

    def _check_schools(self, lid: UUID, lat: float | None, lng: float | None, profile: BuyerProfile) -> None:
        with measure_stage("school_enrichment", listing_id=str(lid)):
            schools = SchoolsEngine.compute(lid, lat, lng, named_schools=profile.school_names)
        self.repo.save_enriched_field(
            lid,
            "schools",
            SchoolsEngine.to_dict(schools),
            schools.status.value,
            "SCHOOLS_ENGINE",
            provenance=schools.provenance.value,
        )
        self.repo.upsert_run(
            lid,
            EnrichmentType.SCHOOLS.value,
            EnrichmentStatus.SUCCEEDED.value if schools.score is not None else EnrichmentStatus.UNAVAILABLE.value,
        )

    def time_trip(self, session_id: UUID, trip: ImportantLocation) -> None:
        """Time one saved place from every flat, leaving everything else about the comparison as it is."""
        session = self.session_repo.get_session(session_id)
        profile = self.session_repo.get_buyer_profile(session_id)
        if session is None or profile is None:
            return
        self._enrich_journeys(
            self.compared_listings(session.listings), replace(profile, important_locations=[trip]), simulate_delay=False
        )
        for mode in (JourneyMode.PUBLIC_TRANSPORT, JourneyMode.DRIVING):
            if trip.transport_mode not in (mode, JourneyMode.BOTH):
                self.repo.delete_journey_estimates(trip.important_location_id, mode.value)

    def _enrich_journeys(
        self, listings: list[ConfirmedListingORM], profile: BuyerProfile, simulate_delay: bool
    ) -> None:
        routes = get_journey_routes_adapter()
        try:
            self._enrich_journeys_with(routes, listings, profile, simulate_delay)
        finally:
            close = getattr(routes, "close", None)
            if callable(close):
                close()

    def _enrich_journeys_with(
        self, routes, listings: list[ConfirmedListingORM], profile: BuyerProfile, simulate_delay: bool
    ) -> None:
        coords: list[tuple[float, float]] = []
        listing_ids: list[UUID] = []
        cacheable: list[bool] = []
        located_at: dict[UUID, datetime | None] = {}

        for listing_orm in listings:
            listing = confirmed_listing_from_orm(listing_orm)
            geo_field = self.repo.get_field(listing.listing_id, "geocode")
            if geo_field and geo_field.value_json:
                coords.append((geo_field.value_json["latitude"], geo_field.value_json["longitude"]))
                listing_ids.append(listing.listing_id)
                cacheable.append(True)
                located_at[listing.listing_id] = geo_field.retrieved_at
            else:
                coords.append((1.3521, 103.8498))
                listing_ids.append(listing.listing_id)
                # A placeholder location must never be stored as this home's journey.
                cacheable.append(False)

        for loc in profile.important_locations:
            if not loc.is_complete or loc.latitude is None or loc.longitude is None:
                continue
            if loc.usual_day_type is None or loc.departure_time_local is None:
                continue

            departure = resolve_departure_timestamp(loc.usual_day_type, loc.departure_time_local)
            dest = (loc.latitude, loc.longitude)
            for mode in _trip_modes(loc):
                etype = (
                    EnrichmentType.IMPORTANT_LOCATION_PT.value
                    if mode == "PUBLIC_TRANSPORT"
                    else EnrichmentType.IMPORTANT_LOCATION_DRIVING.value
                )
                saved = self._saved_times(loc, mode, located_at, getattr(routes, "gives_routes", False))
                asked = [index for index, lid in enumerate(listing_ids) if lid not in saved]
                for index in asked:
                    self.repo.upsert_run(listing_ids[index], etype, EnrichmentStatus.RUNNING.value)

                if simulate_delay:
                    time.sleep(0.05)

                outcomes = self._journey_durations(
                    routes,
                    [coords[index] for index in asked],
                    [cacheable[index] for index in asked],
                    dest,
                    mode,
                    loc.usual_day_type.value,
                    loc.departure_time_local,
                    departure,
                )
                available = [o["duration_seconds"] for o in outcomes if o["duration_seconds"] is not None]
                available += [row.duration_seconds for row in saved.values() if row.duration_seconds is not None]
                fastest = min(available) if available else None
                for row in saved.values():
                    if row.duration_seconds is not None and fastest is not None:
                        row.difference_from_fastest_seconds = row.duration_seconds - fastest
                        row.is_fastest = row.duration_seconds == fastest

                for lid, outcome in zip([listing_ids[index] for index in asked], outcomes, strict=True):
                    if outcome["failed"]:
                        # Keep a local, destination-scoped failure record so
                        # the UI can explain the journey failure without
                        # invalidating general transport/driving scores.
                        self.repo.save_journey_estimate(
                            listing_id=lid,
                            important_location_id=loc.important_location_id,
                            mode=mode,
                            requested_day_type=loc.usual_day_type.value,
                            requested_time_local=loc.departure_time_local,
                            timezone=loc.timezone,
                            resolved_departure_at=departure,
                            duration_seconds=None,
                            difference_from_fastest_seconds=None,
                            is_fastest=None,
                            status=DataStatus.TEMPORARILY_UNAVAILABLE.value,
                            provider=outcome["provider"],
                            provider_status=outcome["provider_status"],
                        )
                        self.repo.upsert_run(
                            lid,
                            etype,
                            EnrichmentStatus.FAILED.value,
                            "Route provider unavailable",
                        )
                        continue
                    dur = outcome["duration_seconds"]
                    diff = (dur - fastest) if dur is not None and fastest is not None else None
                    is_fastest = dur == fastest if dur is not None else None
                    status = DataStatus.AVAILABLE.value if dur is not None else DataStatus.TEMPORARILY_UNAVAILABLE.value

                    self.repo.save_journey_estimate(
                        listing_id=lid,
                        important_location_id=loc.important_location_id,
                        mode=mode,
                        requested_day_type=loc.usual_day_type.value,
                        requested_time_local=loc.departure_time_local,
                        timezone=loc.timezone,
                        resolved_departure_at=outcome["resolved_departure_at"],
                        duration_seconds=dur,
                        difference_from_fastest_seconds=diff,
                        is_fastest=is_fastest,
                        status=status,
                        provider=outcome["provider"],
                        provider_status=outcome["provider_status"],
                        route=outcome["route"],
                    )
                    self.repo.upsert_run(lid, etype, EnrichmentStatus.SUCCEEDED.value)

    def _saved_times(
        self, loc: ImportantLocation, mode: str, located_at: dict[UUID, datetime | None], gives_routes: bool
    ) -> dict[UUID, JourneyEstimateORM]:
        """This trip's times that still stand, by flat: same day and time, from where the flat is now known to be."""
        saved = {}
        for row in self.repo.get_journey_estimates(list(located_at)):
            located = located_at[row.listing_id]
            if (
                row.important_location_id == loc.important_location_id
                and row.mode == mode
                and loc.usual_day_type is not None
                and row.requested_day_type == loc.usual_day_type.value
                and row.requested_time_local == loc.departure_time_local
                and row.duration_seconds is not None
                and (row.route_json is not None or not gives_routes)
                # A time from before the flat was located was measured from a placeholder.
                and (located is None or (row.retrieved_at is not None and row.retrieved_at >= located))
            ):
                saved[row.listing_id] = row
        return saved

    def _journey_durations(
        self,
        routes,
        coords: list[tuple[float, float]],
        cacheable: list[bool],
        dest: tuple[float, float],
        mode: str,
        day_type: str,
        departure_time_local,
        departure: datetime,
    ) -> list[dict]:
        """Journey time from each home to one saved place, reusing stored trips.

        A home whose trip to this place (same mode, day type and departure
        time) was calculated in the last ``journey_cache_max_age_days`` is
        answered from storage; only the remaining homes go to the paid route
        matrix, in a single request. Only successful times are stored, so a
        failed or capped request is retried on a later run.
        """
        destination_key = location_key(*dest)
        origin_keys = [location_key(*coord) for coord in coords]
        cache = JourneyCacheRepository(self.db)
        cached = cache.get_many(
            [key for key, ok in zip(origin_keys, cacheable, strict=True) if ok],
            destination_key,
            mode,
            day_type,
            departure_time_local,
            timedelta(days=settings.journey_cache_max_age_days),
        )
        outcomes: list[dict | None] = [None] * len(coords)
        missing: list[int] = []
        for idx, (key, ok) in enumerate(zip(origin_keys, cacheable, strict=True)):
            row = cached.get(key) if ok else None
            # A trip timed before routes were kept is asked for again, once, to get its route.
            if row is None or (row.route_json is None and getattr(routes, "gives_routes", False)):
                missing.append(idx)
                continue
            outcomes[idx] = {
                "failed": False,
                "duration_seconds": row.duration_seconds,
                "provider": row.provider,
                "provider_status": row.provider_status,
                "route": row.route_json,
                "resolved_departure_at": departure,
            }
        if missing:
            try:
                with measure_stage("important_location_journey_matrix"):
                    matrix = routes.route_matrix([coords[i] for i in missing], dest, mode, departure)
            except Exception as exc:
                for idx in missing:
                    outcomes[idx] = {
                        "failed": True,
                        "duration_seconds": None,
                        "provider": getattr(routes, "provider_name", getattr(routes, "provider", "ROUTE_PROVIDER")),
                        "provider_status": str(exc)[:100],
                        "resolved_departure_at": departure,
                    }
            else:
                by_origin = {elem.origin_index: elem for elem in matrix.elements}
                for position, idx in enumerate(missing):
                    elem = by_origin.get(position)
                    dur = elem.duration_seconds if elem else None
                    outcomes[idx] = {
                        "failed": False,
                        "duration_seconds": dur,
                        "provider": matrix.provider,
                        "provider_status": elem.provider_status if elem else None,
                        "route": elem.route if elem else None,
                        "resolved_departure_at": matrix.resolved_departure_at,
                    }
                    if dur is not None and cacheable[idx]:
                        cache.put(
                            origin_key=origin_keys[idx],
                            destination_key=destination_key,
                            mode=mode,
                            day_type=day_type,
                            departure_time_local=departure_time_local,
                            duration_seconds=dur,
                            provider=matrix.provider,
                            provider_status=elem.provider_status if elem else None,
                            retrieved_at=matrix.retrieved_at,
                            route=elem.route if elem else None,
                        )
        return [outcome for outcome in outcomes if outcome is not None]

    def get_status(self, session_id: UUID) -> list[dict]:
        session = self.session_repo.get_session(session_id)
        if not session:
            return []
        listing_ids = [l.id for l in session.listings]
        runs = self.repo.get_runs_for_session_listings(listing_ids)
        return [
            {
                "listing_id": str(r.listing_id),
                "enrichment_type": r.enrichment_type,
                "status": r.status,
                "error_message": r.error_message,
            }
            for r in runs
        ]

    def journey_estimates_domain(self, listing_ids: list[UUID]) -> list[JourneyEstimate]:
        from app.domain.enums import DayType

        rows = self.repo.get_journey_estimates(listing_ids)
        return [
            JourneyEstimate(
                journey_estimate_id=r.id,
                listing_id=r.listing_id,
                important_location_id=r.important_location_id,
                mode=JourneyMode(r.mode),
                requested_day_type=DayType(r.requested_day_type),
                requested_time_local=r.requested_time_local,
                timezone=r.timezone,
                resolved_departure_at=r.resolved_departure_at.isoformat() if r.resolved_departure_at else None,
                duration_seconds=r.duration_seconds,
                difference_from_fastest_seconds=r.difference_from_fastest_seconds,
                is_fastest=r.is_fastest,
                status=DataStatus(r.status),
                provider=r.provider,
                provider_status=r.provider_status,
                retrieved_at=r.retrieved_at,
                route=r.route_json,
            )
            for r in rows
        ]
