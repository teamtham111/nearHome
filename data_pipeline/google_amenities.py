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
    r"dental|dentist|orthodon|\btcm\b|chinese (medic|physician)|sinseh|physio|chiropr|osteopath|podiat|"
    r"\bvet\b|\bvets\b|veterinar|animal|derma|\beyes?\b|vision|ophthal|optic|lasik|cataract|ear,? nose|\bent\b|cardio|"
    r"heart (centre|center|clinic|specialist)|kidney|dialysis|renal|nephro|urolog|gastr|colorectal|endoscop|liver|"
    r"orthop|\bbones?\b|joints?\b|spine|sports|obstet|gyna?ec|\bo ?& ?g\b|fertility|\bivf\b|psych|mental|"
    r"mind|neuro|cancer|onco|ha?ema|allerg|asthma|\blungs?\b|respirat|\bchest\b|endocrin|rheumat|radiolog|"
    r"imaging|diagnostic|\blab(s|oratory)?\b|specialist|hospital|polyclinic|nursing|hospice|rehab|pharmac|counsel|"
    r"surgeon|surgical|breast|hernia|vascular|vein|plastic|anaesth|wound|speech|sleep|staff clinic|medical cent(re|er) for "
    r"|\bmri\b|ultrasound|ambulance|medical (supplies|equipment|device|board|college)|homeo|ayurved|confinement|"
    r"foot ?care|massage|wellness spa|insurance|academy|association|society|foundation|temple|church|laundry|"
    # Read off the December 2026 results: surgeons, Chinese medicine, hospital departments, services and lifestyle clinics.
    r"cardiac|digestive|urohealth|abortion|surgery centre|emergency|urgent care|fever clinic|medical hall|integrative|"
    r"\(chinese\)|sian chay|thong chai|directive|molnlycke|ask a doctor|assessment|enrichment|student health|home care|"
    r"health club|clinic things|kinder|babes|clinical services|\b(cgh|skh|nuh|sgh|ttsh|ktph)\b|woodlands health medical|"
    r"mount elizabeth medical|medicentre|ageless|innerglow|hisential|lifestyle|pulse clinic|hey taylor|novi health|"
    r"digital health|college of|internal medicine|^(?!dr\+).*paincare",
    re.IGNORECASE,
)
# Usually not one, unless the name also says it is a family or general clinic.
DOUBTFUL = re.compile(
    r"wom[ae]n|\bkids?\b|child|\bbaby|babies|aesthet|\bbeauty\b(?! world)|\bskin|laser|\bhair|slim|screening|"
    r"\bpain\b|p(a)?ediat|acupunct|x-?ray|general surgery|\bheart\b|executive|vaccin|travel clinic|men'?s (health|clinic)|weight|corporate|"
    r"management|headquarters|\bhq\b|office|jobs?\b|training",
    re.IGNORECASE,
)
FAMILY_DOCTOR = re.compile(r"family (clinic|medic|doctor|practice|health|physician|(&|and) aesthetic)|^ata medical|general practi|\bgps?\b|\b24[- ]?h|chas\b", re.IGNORECASE)
MEDICAL_WORD = re.compile(
    r"clinic|klinik|mydoctor|family practice|\bgp\b|medical|medic|surgery|healthcare|health ?care|doctors|dispensary|physicians|raffles|parkway|health",
    re.IGNORECASE,
)
PERSON = re.compile(r"\bdrs?\b|\bdoctor\b", re.IGNORECASE)
CLINIC_TYPES = {"medical_clinic", "doctor", "medical_center", "health", "general_hospital", "hospital", None}
# A few clinics carry an odd type, so a clear name is enough unless the type is one of another trade.
OTHER_TRADES = {
    "dental_clinic", "dentist", "chiropractor", "veterinary_care", "beauty_salon", "spa", "massage", "pharmacy", "drugstore",
    "physiotherapist", "point_of_interest", "establishment",
}
CLEAR_NAME = re.compile(r"clinic (&|and) surgery|medical (clinic|group)|family", re.IGNORECASE)
# A surgeon's practice ("Tan Surgery"), not a "Clinic & Surgery".
SURGEON = re.compile(r"^(?!.*(clinic|medical|family|(&|and) surgery)).*\bsurgery\b", re.IGNORECASE)
# Family doctors the rules above miss, checked by hand in December 2026.
CHECKED = re.compile(
    r"^(our bukit timah family clinic|soh well clinic|everest medical clinic|i-health medical clinic|medihealth clinic|"
    r"phoenix medical group|looi surgery|cavenagh medical clinic)",
    re.IGNORECASE,
)
CLINIC_SEARCHES = {"family_clinic", "gp_clinic"}

CHAINS = {
    "FairPrice": r"fair ?price|^ntuc$",
    "Sheng Siong": r"sheng ?siong|昇菘",
    "Giant": r"\bgiant\b",
    "Cold Storage": r"cold ?storage|\bcs fresh\b",
    "Prime": r"^prime$|\bprime super ?market",
    "Hao Mart": r"\bhao ?mart\b",
    "U Stars": r"\bu ?-?stars?\b",
    "Ang Mo": r"\bang mo super ?market",
}
NOT_THE_SHOP = re.compile(
    r"singapore pools|\batm\b|pharmacy|\bunity\b|car ?park|office|warehouse|distribution|logistic|bus stop|xpress|cheers|"
    r"food ?(fare|court)|kopitiam|locker|collection|headquarter|trading|\bsoy\b|self[- ]checkout",
    re.IGNORECASE,
)
# Company premises listed as shops.
NOT_A_SHOP_STREET = re.compile(r"defu lane|mandai link", re.IGNORECASE)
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
    for part in re.sub(r"\(?\bS(ingapore)?\b\)?\s*\d{6}\b", "", address).split(","):
        part = re.sub(r"^\s*(blk|block)?\s*\d+[A-Za-z]?(?:[-/]\d+[A-Za-z]?)?\s+", "", part, flags=re.IGNORECASE).strip()
        if len(part) < 60 and re.search(r"[A-Za-z]{3}", part) and not re.search(r"#|https?:|singapore|\btel\b|\d{7}|\bfloor\b|^\s*(level|unit|blk|block)\b", part, re.IGNORECASE):
            return part
    return ""


OTHER_SCRIPTS = re.compile(r"[\u0e00-\u0e7f\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uff00-\uffef]+")
KEEP_CAPITALS = {"AMK", "GP", "EI", "HMI", "ATA"}
KEEP_LOWER = {"AND", "OF", "THE"}


def _calm(word: re.Match[str]) -> str:
    text = word[0]
    if text in KEEP_CAPITALS or (len(text) == 3 and not re.search(r"[AEIOUY]", text)):
        return text
    if text in KEEP_LOWER and word.start():
        return text.lower()
    return text[0] + text[1:].lower()


def tidy_name(name: str) -> str:
    """The place's own name, without slogans, repeats in other scripts or shouting."""
    slogan = r"\s*[|｜]\s*|\s+[-–—:]\s+(?=.*\b(?:gp|chas|health screening|24|after hours|clinic near|doctor|open daily|child friendly|pain management)\b)"
    name = OTHER_SCRIPTS.sub(" ", re.split(slogan, name, flags=re.IGNORECASE)[0])
    name = re.sub(r"\bpte\.? ?(ltd|td|limited)\b\.?|\([^()]*\bchas\b[^()]*\)|\bchas\b( clinic)?", " ", name, flags=re.IGNORECASE)
    if name.count("(") > name.count(")"):
        name = name[: name.rindex("(")]
    name = re.sub(r"\s+", " ", re.sub(r"\(\s*\)", " ", name)).strip(" ,-–:|.")
    return re.sub(r"[A-Z]+('S\b)?", _calm, name) if name.isupper() else name


def family_clinic(place: dict[str, Any]) -> bool:
    name = _name(place)
    kind = place.get("primaryType")
    if not CLINIC_SEARCHES & set(place.get("groups", ())):
        return False
    if CHECKED.search(name):
        return True
    if kind not in CLINIC_TYPES and (kind in OTHER_TRADES or not CLEAR_NAME.search(name)):
        return False
    if SPECIALIST.search(name) or SURGEON.search(name) or (DOUBTFUL.search(name) and not FAMILY_DOCTOR.search(name)):
        return False
    return bool(MEDICAL_WORD.search(name) or PERSON.search(name))


def _words(name: str) -> set[str]:
    plain = re.findall(r"[a-z0-9]+", name.casefold())
    return set(plain) - {"the", "and", "clinic", "clinics", "medical", "family", "surgery", "centre", "center", "group", "singapore", "at", "dr", "drs", "health", "healthcare"}


def _unit(place: dict[str, Any]) -> str | None:
    found = re.search(r"#\s*([A-Z]?\d+)\s*-\s*(\w+)", place.get("formattedAddress", ""), re.IGNORECASE)
    return "-".join(part.upper().lstrip("0") for part in found.groups()) if found else None


def _same_clinic(a: GooglePlace, a_unit: str | None, b: GooglePlace, b_unit: str | None) -> bool:
    """Neighbouring clinics often share only an area name, so different units need the very same name."""
    if a.name.casefold() == b.name.casefold():
        return True
    ours, theirs = _words(a.name), _words(b.name)
    if a_unit and b_unit:
        return a_unit == b_unit and bool(ours and theirs) and (ours <= theirs or theirs <= ours)
    return bool(ours) and ours == theirs


def clinics(places: Iterable[dict[str, Any]]) -> list[GooglePlace]:
    found = [
        (GooglePlace(tidy_name(_name(p)), "Clinic", street(p.get("formattedAddress", "")), _spot(p)), _unit(p))
        for p in places
        if _in_singapore(p) and p.get("businessStatus", "OPERATIONAL") == "OPERATIONAL" and family_clinic(p)
    ]

    def order(item: tuple[GooglePlace, str | None]) -> tuple[Any, ...]:
        # Clinics first, so that a doctor listed by name at the same address counts as a repeat.
        place = item[0]
        return not MEDICAL_WORD.search(place.name), -len(place.detail), len(place.name), place.name, place.centre

    kept: list[tuple[GooglePlace, str | None]] = []
    for place, unit in sorted((item for item in found if item[0].name), key=order):
        person = not MEDICAL_WORD.search(place.name)
        if not any(
            metres(place.centre, other.centre) <= (80 if _same_clinic(place, unit, other, other_unit) else 40 if person else -1)
            for other, other_unit in kept
        ):
            kept.append((place, unit))
    return [place for place, _ in kept]


def supermarkets(places: Iterable[dict[str, Any]]) -> list[GooglePlace]:
    """Open main-chain supermarkets, one for each chain at a spot."""
    kept: list[GooglePlace] = []
    for p in sorted(places, key=lambda p: (len(_name(p)), _name(p), _spot(p))):
        name = _name(p)
        brand = chain(name)
        if not brand or "supermarket" not in p.get("groups", ()) or NOT_THE_SHOP.search(name) or NOT_A_SHOP_STREET.search(p.get("formattedAddress", "")) or not _in_singapore(p):
            continue
        if p.get("businessStatus", "OPERATIONAL") != "OPERATIONAL" or not {"supermarket", "hypermarket", "grocery_store"} & {p.get("primaryType"), *p.get("types", ())}:
            continue
        place = GooglePlace(tidy_name(name), "Supermarket", street(p.get("formattedAddress", "")), _spot(p))
        if all(chain(other.name) != brand or metres(place.centre, other.centre) > SAME_SPOT_METRES for other in kept):
            kept.append(place)
    return kept


def merge(ours: list[Any], raw: list[dict[str, Any]], make: Callable[[GooglePlace], Any]) -> tuple[list[Any], dict[str, list[str]]]:
    """Our places with Google's clinics and main-chain supermarkets, and what changed.

    ``ours`` are objects with ``name``, ``kind`` and ``centre``; ``make`` builds one from a Google place.
    """
    google_clinics, google_shops = clinics(raw), supermarkets(raw)
    changes: dict[str, list[str]] = {"clinics removed": [], "shops replaced": [], "shops added": []}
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
        kept.append(place)
    shops = [place for place in kept if place.kind == "Supermarket"]
    for shop in google_shops:
        if all(chain(p.name) != chain(shop.name) or metres(p.centre, shop.centre) > SAME_CHAIN_METRES for p in shops):
            changes["shops added"].append(shop.name)
            kept.append(make(shop))
    kept.extend(make(clinic) for clinic in google_clinics)
    return kept, changes
