"""Turn raw Google Places results into the clinics and supermarkets NearHome shows.

Google lists many specialists, beauty salons, people and single shops as
clinics, so a clinic is kept only when its name reads like a family doctor.
Supermarkets are limited to the main chains. Malls, parks, polyclinics and
hospitals stay with OpenStreetMap, which is cleaner for those.
"""

from __future__ import annotations

import math
import re
from collections.abc import Callable, Iterable
from typing import Any, NamedTuple

KY = 110_574.0
KX = 111_320.0 * math.cos(math.radians(1.35))


class GooglePlace(NamedTuple):
    name: str
    kind: str
    detail: str
    centre: tuple[float, float]


# Never a family doctor, whatever else the name says.
SPECIALIST = re.compile(
    r"dental|dentist|orthodon|\btcm\b|chinese (medic|physician)|sinseh|acupunct|physio|chiropr|osteopath|podiat|"
    r"\bvet\b|\bvets\b|veterinar|animal|derma|\beyes?\b|vision|ophthal|optic|lasik|cataract|ear,? nose|\bent\b|cardio|"
    r"heart (centre|center|clinic|specialist)|kidney|dialysis|renal|nephro|urolog|gastr|colorectal|endoscop|liver|"
    r"orthop|\bbones?\b|joints?\b|spine|sports|obstet|gyna?ec|\bo ?& ?g\b|fertility|\bivf\b|p(a)?ediat|psych|mental|"
    r"mind|neuro|cancer|onco|ha?ema|allerg|asthma|\blungs?\b|respirat|\bchest\b|endocrin|rheumat|radiolog|x-?ray|"
    r"imaging|diagnostic|\blab(s|oratory)?\b|specialist|hospital|polyclinic|nursing|hospice|rehab|pharmac|counsel|"
    r"surgeon|surgical|breast|hernia|vascular|vein|plastic|anaesth|wound|speech|sleep|staff clinic|medical cent(re|er) for "
    r"|\bmri\b|ultrasound|ambulance|medical (supplies|equipment|device|board|college)|homeo|ayurved|confinement|"
    r"foot ?care|massage|wellness spa|insurance|academy|association|society|foundation|temple|church|laundry",
    re.IGNORECASE,
)
# Usually not one, unless the name also says it is a family or general clinic.
DOUBTFUL = re.compile(
    r"wom[ae]n|\bkids?\b|child|\bbaby|babies|aesthet|\bbeauty\b(?! world)|\bskin|laser|\bhair|slim|screening|"
    r"\bpain|general surgery|\bheart\b|executive|vaccin|travel clinic|men'?s (health|clinic)|weight|corporate|"
    r"management|headquarters|\bhq\b|office|jobs?\b|training",
    re.IGNORECASE,
)
FAMILY_DOCTOR = re.compile(r"family (clinic|medic|doctor|practice|health|physician)|general practi|\bgps?\b|\b24[- ]?h|chas\b", re.IGNORECASE)
MEDICAL_WORD = re.compile(
    r"clinic|klinik|medical|medic|surgery|healthcare|health ?care|doctors|dispensary|physicians|raffles|parkway|health",
    re.IGNORECASE,
)
PERSON = re.compile(r"\bdrs?\b|\bdoctor\b", re.IGNORECASE)
CLINIC_TYPES = {"medical_clinic", "doctor", "medical_center", "health", "general_hospital", "hospital", None}
CLINIC_SEARCHES = {"family_clinic", "gp_clinic"}

CHAINS = {
    "FairPrice": r"fair ?price",
    "Sheng Siong": r"sheng ?siong|昇菘",
    "Giant": r"\bgiant\b",
    "Cold Storage": r"cold ?storage|\bcs fresh\b",
    "Prime": r"\bprime super ?market",
    "Hao Mart": r"\bhao ?mart\b",
    "U Stars": r"\bu ?-?stars?\b",
    "Ang Mo": r"\bang mo super ?market",
}
NOT_THE_SHOP = re.compile(
    r"singapore pools|\batm\b|pharmacy|\bunity\b|car ?park|office|warehouse|distribution|logistic|bus stop|xpress|cheers|"
    r"food ?(fare|court)|kopitiam|locker|collection|headquarter|trading|self[- ]checkout",
    re.IGNORECASE,
)
SAME_CHAIN_METRES = 150
SAME_SPOT_METRES = 60


def metres(a: tuple[float, float], b: tuple[float, float]) -> float:
    return math.hypot((a[0] - b[0]) * KY, (a[1] - b[1]) * KX)


def chain(name: str) -> str | None:
    return next((brand for brand, pattern in CHAINS.items() if re.search(pattern, name, re.IGNORECASE)), None)


def _name(place: dict[str, Any]) -> str:
    return " ".join(str((place.get("displayName") or {}).get("text", "")).replace("\u2019", "'").split())


def _spot(place: dict[str, Any]) -> tuple[float, float]:
    return place["location"]["latitude"], place["location"]["longitude"]


def _in_singapore(place: dict[str, Any]) -> bool:
    # Woodlands and Johor Bahru overlap in latitude, so the address decides.
    address = place.get("formattedAddress", "")
    return "Malaysia" not in address and "Johor" not in address


def street(address: str) -> str:
    """"Blk 47 Lor 6 Toa Payoh, #01-138, Singapore 310047" -> "Lor 6 Toa Payoh"."""
    for part in address.split(","):
        part = re.sub(r"^\s*(blk|block)?\s*\d+[A-Za-z]?(?:[-/]\d+[A-Za-z]?)?\s+", "", part, flags=re.IGNORECASE).strip()
        if len(part) < 60 and re.search(r"[A-Za-z]{3}", part) and not re.search(r"#|https?:|singapore|^\s*(level|unit|blk|block)\b", part, re.IGNORECASE):
            return part
    return ""


def tidy_name(name: str) -> str:
    """The clinic's own name, without slogans, Chinese repeats or shouting."""
    name = re.split(r"\s*[|｜]\s*|\s+[-–—:]\s+(?=.*\b(?:gp|chas|health screening|24|after hours|clinic near|doctor)\b)", name, flags=re.IGNORECASE)[0]
    name = re.sub(r"[\u3400-\u9fff\uff00-\uffef]+", " ", name)
    name = re.sub(r"\bpte\.? ?(ltd|td)\b\.?|\(?\bchas\b( clinic)?\)?", " ", name, flags=re.IGNORECASE)
    name = re.sub(r"\(\s*\)", " ", name)
    name = re.sub(r"\s+", " ", name).strip(" ,-–:|.")
    if name.isupper():
        name = re.sub(r"[A-Z]+('S\b)?", lambda m: m[0] if len(m[0]) <= 3 and not re.search(r"[AEIOU]", m[0]) else m[0][0] + m[0][1:].lower(), name)
    return name


def family_clinic(place: dict[str, Any]) -> bool:
    name = _name(place)
    if not CLINIC_SEARCHES & set(place.get("groups", ())) or place.get("primaryType") not in CLINIC_TYPES:
        return False
    if SPECIALIST.search(name) or (DOUBTFUL.search(name) and not FAMILY_DOCTOR.search(name)):
        return False
    return bool(MEDICAL_WORD.search(name) or PERSON.search(name))


def _words(name: str) -> set[str]:
    plain = re.findall(r"[a-z0-9]+", name.casefold())
    return set(plain) - {"the", "and", "clinic", "clinics", "medical", "family", "surgery", "centre", "center", "group", "singapore", "at", "dr", "drs", "health", "healthcare"}


def clinics(places: Iterable[dict[str, Any]]) -> list[GooglePlace]:
    found = [
        GooglePlace(tidy_name(_name(p)), "Clinic", street(p.get("formattedAddress", "")), _spot(p))
        for p in places
        if _in_singapore(p) and p.get("businessStatus", "OPERATIONAL") == "OPERATIONAL" and family_clinic(p)
    ]
    # Clinics first, so that a doctor listed by name at the same address counts as a repeat.
    found = sorted((p for p in found if p.name), key=lambda p: (not MEDICAL_WORD.search(p.name), -len(p.detail), len(p.name), p.name, p.centre))
    kept: list[GooglePlace] = []
    for place in found:
        person = not MEDICAL_WORD.search(place.name)
        words = _words(place.name)
        repeat = False
        for other in kept:
            distance = metres(place.centre, other.centre)
            theirs = _words(other.name)
            alike = place.name.casefold() == other.name.casefold() or (words and theirs and (words <= theirs or theirs <= words))
            if distance <= (80 if alike else 40 if person else 0):
                repeat = True
                break
        if not repeat:
            kept.append(place)
    return kept


def supermarkets(places: Iterable[dict[str, Any]]) -> list[GooglePlace]:
    """Open main-chain supermarkets, one for each chain at a spot."""
    kept: list[GooglePlace] = []
    for p in sorted(places, key=lambda p: (len(_name(p)), _name(p), _spot(p))):
        name = _name(p)
        brand = chain(name)
        if not brand or "supermarket" not in p.get("groups", ()) or NOT_THE_SHOP.search(name) or not _in_singapore(p):
            continue
        if p.get("businessStatus", "OPERATIONAL") != "OPERATIONAL" or not {"supermarket", "hypermarket", "grocery_store"} & {p.get("primaryType"), *p.get("types", ())}:
            continue
        place = GooglePlace(tidy_name(name), "Supermarket", street(p.get("formattedAddress", "")), _spot(p))
        if all(chain(other.name) != brand or metres(place.centre, other.centre) > SAME_SPOT_METRES for other in kept):
            kept.append(place)
    return kept


def closed_supermarkets(places: Iterable[dict[str, Any]]) -> list[tuple[str, tuple[float, float]]]:
    return [(_name(p), _spot(p)) for p in places if "supermarket" in p.get("groups", ()) and p.get("businessStatus", "").startswith("CLOSED")]


def merge(ours: list[Any], raw: list[dict[str, Any]], make: Callable[[GooglePlace], Any]) -> tuple[list[Any], dict[str, list[str]]]:
    """Our places with Google's clinics and main-chain supermarkets, and what changed.

    ``ours`` are objects with ``name``, ``kind`` and ``centre``; ``make`` builds one from a Google place.
    """
    google_clinics, google_shops = clinics(raw), supermarkets(raw)
    closed = closed_supermarkets(raw)
    changes: dict[str, list[str]] = {"clinics removed": [], "shops replaced": [], "shops closed": [], "shops added": []}
    kept: list[Any] = []
    for place in ours:
        if place.kind == "Clinic":
            # Google replaces the whole list: it has over three times as many, and ours are often out of date.
            changes["clinics removed"].append(place.name)
            continue
        if place.kind == "Supermarket":
            brand = chain(place.name)
            here = [shop for shop in google_shops if metres(shop.centre, place.centre) <= SAME_SPOT_METRES]
            same_brand = any(chain(shop.name) == brand and metres(shop.centre, place.centre) <= SAME_CHAIN_METRES for shop in google_shops)
            if brand and here and not same_brand:
                changes["shops replaced"].append(f"{place.name} -> {here[0].name}")
                continue
            words = _words(place.name)
            if not same_brand and any(metres(spot, place.centre) <= SAME_CHAIN_METRES and words & _words(name) for name, spot in closed):
                changes["shops closed"].append(place.name)
                continue
        kept.append(place)
    shops = [place for place in kept if place.kind == "Supermarket"]
    for shop in google_shops:
        if all(chain(p.name) != chain(shop.name) or metres(p.centre, shop.centre) > SAME_CHAIN_METRES for p in shops):
            changes["shops added"].append(shop.name)
            kept.append(make(shop))
    kept.extend(make(clinic) for clinic in google_clinics)
    return kept, changes
