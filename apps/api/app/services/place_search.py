"""Google Places search for a buyer's saved places, answered from storage first.

Each search text and each place is requested from Google once and then read
from the database. NearHome has Google's permission to store these results.
The web app falls back to OneMap when this service has no answer.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import asdict
from datetime import UTC, datetime

from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.adapters.base import AdapterError, PlaceDetails, PlaceSuggestion
from app.models.orm import PlaceDetailsORM, PlaceSearchORM

# Matches important_locations.place_id, where a chosen place is saved.
_MAX_PLACE_ID_LENGTH = 255


def query_key(query: str) -> str:
    """One key for searches that differ only in capitals or spacing."""
    return " ".join(query.split()).casefold()


class PlaceSearchService:
    """``allow_request`` is asked before each request to Google, never for stored answers."""

    def __init__(self, db: Session, adapter, allow_request: Callable[[], bool] = lambda: True) -> None:
        self.db = db
        self.adapter = adapter
        self.allow_request = allow_request

    def _check_allowed(self) -> None:
        if not self.allow_request():
            raise AdapterError("Daily place search limit reached.", error_code="usage_cap_reached")

    def search(self, query: str) -> list[PlaceSuggestion]:
        key = query_key(query)
        stored = self.db.get(PlaceSearchORM, key)
        if stored is not None:
            return [PlaceSuggestion(**item) for item in stored.suggestions_json]
        self._check_allowed()
        suggestions = [s for s in self.adapter.autocomplete(key) if len(s.place_id) <= _MAX_PLACE_ID_LENGTH]
        # An empty answer is not stored, so a place Google adds later can still be found.
        if suggestions:
            self._store(
                PlaceSearchORM,
                query_key=key,
                suggestions_json=[asdict(s) for s in suggestions],
                provider=self.adapter.provider,
            )
        return suggestions

    def details(self, place_id: str) -> PlaceDetails:
        stored = self.db.get(PlaceDetailsORM, place_id)
        if stored is not None:
            return PlaceDetails(
                place_id=stored.place_id,
                formatted_address=stored.formatted_address,
                latitude=stored.latitude,
                longitude=stored.longitude,
                provider=stored.provider,
            )
        self._check_allowed()
        details = self.adapter.get_details(place_id)
        # Google can answer with a newer ID for the same place. Keep the one asked for.
        details.place_id = place_id
        self._store(PlaceDetailsORM, **asdict(details))
        return details

    def _store(self, model, **values) -> None:
        # Two buyers can search for the same text at once; the first answer stays.
        self.db.execute(insert(model).values(retrieved_at=datetime.now(UTC), **values).on_conflict_do_nothing())
        self.db.commit()
