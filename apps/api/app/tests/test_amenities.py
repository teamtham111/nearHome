"""Google's clinics and supermarkets: which are kept, and how the build is stored and served."""

from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete

sys.path.insert(0, str(Path(__file__).resolve().parents[4]))

from data_pipeline.google_amenities import clinics, merge, street, supermarkets, tidy_name  # noqa: E402

from app.core.config import settings  # noqa: E402
from app.db.session import SessionLocal  # noqa: E402
from app.jobs.load_amenities import check, store  # noqa: E402
from app.main import app  # noqa: E402
from app.models.orm import AmenityDatasetORM  # noqa: E402

HERE = (1.3300, 103.8500)


def _google(
    name,
    group="family_clinic",
    kind="medical_clinic",
    north=0.0,
    address="Blk 1 Toa Payoh Lor 1, Singapore 310001",
    status="OPERATIONAL",
):
    """``north`` is in metres."""
    return {
        "displayName": {"text": name},
        "location": {"latitude": HERE[0] + north / 110_574, "longitude": HERE[1]},
        "primaryType": kind,
        "types": [kind],
        "businessStatus": status,
        "formattedAddress": address,
        "groups": [group],
    }


@pytest.mark.parametrize(
    "name",
    [
        "Pinnacle Family Clinic (Clementi)",
        "KINGSWAY MEDICAL CLINIC (BEAUTY WORLD)",
        "Acehealth Medical | CHAS clinic",
        "Medipoint Medical Centre (Woodlands Branch)",
        "OEI & KHO CLINIC AND SURGERY",
        "Raffles Medical",
        "Minmed Clinic",
        "Pang Ah San Dr",
        "Lee Family Clinic for Women & Children",
        "DR+ Medical & Paincare Bishan",
        "MyDoctor@Balestier",
        "JR Family Clinic and Acupuncture Centre",
        "Goodhealth Medical & Surgery",
        "Looi Surgery Pte Ltd",
    ],
)
def test_family_doctors_are_kept(name: str) -> None:
    assert len(clinics([_google(name)])) == 1


@pytest.mark.parametrize(
    "name",
    [
        "Dr Sulaiman Yusof Colorectal Doctor",
        "Common TCM Clinic, Somerset Orchard",
        "Kids Clinic @ Bishan by SMG",
        "Hera Clinic - Medical Aesthetic CBD",
        "Women's Clinic of Singapore",
        "NHG Sembawang Polyclinic",
        "SGH Staff Clinic",
        "Nam Sang Veterinary Clinic Pte Ltd",
        "Eye Care Clinic Bishan",
        "Gamesberry",
        "Charles Tan Surgery",
        "Bernard EE Cardiac Clinic",
        "CGH Medical Centre",
        "Gibson Medical Hall",
        "Singapore Paincare Center",
        "Raffles Internal Medicine Centre",
        "College Of Family Physicians Singapore",
    ],
)
def test_other_places_are_dropped(name: str) -> None:
    assert clinics([_google(name)]) == []


def test_one_clinic_listed_several_ways_counts_once() -> None:
    found = clinics(
        [
            _google("Chua Family Clinic"),
            _google("CHUA FAMILY CLINIC", north=50),
            _google("Dr Chua Beng", kind="doctor", north=20),
            _google("Tan Medical Clinic", north=20),
        ]
    )
    assert sorted(place.name for place in found) == ["Chua Family Clinic", "Tan Medical Clinic"]


def test_neighbours_that_share_an_area_name_are_both_kept() -> None:
    def at(name, unit, north=0.0):
        return _google(name, north=north, address=f"Blk 1 Bedok South Ave 1, #{unit}, Singapore 460001")

    neighbours = [at("Bedok Medical Centre", "01-65"), at("Carelite Medical Clinic (Bedok)", "01-67", 10)]
    assert len(clinics(neighbours)) == 2
    # The same unit is one clinic, and so is the same name at two units.
    assert len(clinics([at("Carelite Clinic", "01-67"), at("Carelite Medical Clinic (Bedok)", "1-67", 10)])) == 1
    assert len(clinics([at("Carelite Clinic", "01-67"), at("CARELITE CLINIC", "01-69", 10)])) == 1


def test_an_odd_google_type_needs_a_clear_name() -> None:
    assert len(clinics([_google("Soh Well Clinic & Surgery", kind="skin_care_clinic")])) == 1
    assert clinics([_google("Glow Clinic", kind="skin_care_clinic")]) == []
    assert clinics([_google("Smile Family Clinic", kind="dentist")]) == []


def test_places_outside_singapore_or_closed_are_dropped() -> None:
    assert clinics([_google("Klinik Family", address="Johor Bahru, Malaysia")]) == []
    assert clinics([_google("Lee Family Clinic", status="CLOSED_TEMPORARILY")]) == []


def test_names_and_streets_are_tidied() -> None:
    assert tidy_name("I-Health Medical Clinic - after hours GP clinic") == "I-Health Medical Clinic"
    assert tidy_name("MY FAMILY CLINIC (ST GEORGE)") == "My Family Clinic (St George)"
    assert tidy_name("Digital Clinic (Holland Village MRT | Teleconsult)") == "Digital Clinic"
    assert tidy_name("THK Family Clinic (CHAS, HSG accredited, On-site X-ray)") == "THK Family Clinic"
    assert street("Blk 283 Bishan Street 22 (S)570283") == "Bishan Street 22"
    assert tidy_name("FairPrice Finest 职总平价") == "FairPrice Finest"
    assert street("https://maps.app.goo.gl/8x, BLK 51 Lor 6 Toa Payoh, #01-86, Singapore 310051") == "Lor 6 Toa Payoh"


def test_supermarkets_are_limited_to_the_chains() -> None:
    names = ["Sheng Siong", "Singapore Pools @FairPrice Changi", "Palani mart", "Prime Mart Trading Pte Ltd"]
    raw = [_google(name, "supermarket", "supermarket") for name in names]
    assert [p.name for p in supermarkets(raw)] == ["Sheng Siong"]


def test_merge_replaces_clinics_and_shops_that_changed_chain() -> None:
    def ours(name, kind, north=0.0):
        return SimpleNamespace(name=name, kind=kind, centre=(HERE[0] + north / 110_574, HERE[1]))

    raw = [
        _google("Sheng Siong Supermarket", "supermarket", "supermarket"),
        _google("FairPrice Finest", "supermarket", "supermarket", north=1000),
        _google("Cold Storage", "supermarket", "supermarket", north=3000),
        _google("Prime Supermarket", "supermarket", "supermarket", north=5040),
        _google("Lee Family Clinic"),
    ]
    before = [
        ours("Giant", "Supermarket", 20),
        ours("FairPrice", "Supermarket", 1100),
        ours("Mei Tang", "Supermarket", 10),
        ours("Prime", "Supermarket", 5000),
        ours("Old Clinic", "Clinic"),
        ours("Thye Hua Kwan Hospital", "Hospital"),
    ]
    after, changes = merge(before, raw, lambda p: p)
    assert {p.name for p in after} == {
        "FairPrice",
        "Mei Tang",
        "Prime",
        "Thye Hua Kwan Hospital",
        "Sheng Siong Supermarket",
        "Cold Storage",
        "Lee Family Clinic",
    }
    assert len(after) == 7
    assert changes["shops replaced"] == ["Giant -> Sheng Siong Supermarket"]


DATA = {
    "places": [{"name": "Lee Family Clinic", "kind": "Clinic", "detail": "", "at": [1.33, 103.85]}],
    "blocks": {"BISHAN STREET 12": {"123": {"at": [1.35, 103.85], "near": [[1, [[0, 200]]]]}}},
    "postal": {},
}


def test_an_incomplete_build_is_refused() -> None:
    with pytest.raises(ValueError, match="Only 1 blocks"):
        check(DATA)
    broken = {**DATA, "places": []}
    with pytest.raises(ValueError, match="not in the file"):
        check(broken, 1, {})


def test_the_newest_build_is_served_only_with_the_token(monkeypatch) -> None:
    client = TestClient(app)
    url = "/api/v1/amenity-data"
    with SessionLocal() as db:
        db.execute(delete(AmenityDatasetORM))
        db.commit()
        try:
            for name in ("first", "second", "newest"):
                store(db, {**DATA, "postal": {"570123": name}}, 1)
            assert db.query(AmenityDatasetORM).count() == 2

            assert client.get(url).status_code == 404
            assert client.get(url, headers={"X-Amenity-Token": ""}).status_code == 404
            monkeypatch.setattr(settings, "amenity_data_token", "secret-token")
            assert client.get(url, headers={"X-Amenity-Token": "wrong"}).status_code == 404
            answer = client.get(url, headers={"X-Amenity-Token": "secret-token"})
            assert answer.status_code == 200
            assert answer.json()["postal"] == {"570123": "newest"}
        finally:
            db.execute(delete(AmenityDatasetORM))
            db.commit()
