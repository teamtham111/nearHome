"""Collect clinics, hospitals and supermarkets near HDB blocks from Google Places, each request at most once.

Usage: python3 collect.py OUT nearby-amenities.json TEXT_CAP NEARBY_CAP [SOUTH WEST NORTH EAST]
"""
import json, math, os, sys, time, urllib.error, urllib.request
from pathlib import Path

out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
CAPS = {"text": int(sys.argv[3]), "nearby": int(sys.argv[4])}
AREA = tuple(map(float, sys.argv[5:9])) if len(sys.argv) > 5 else (1.23, 103.62, 1.48, 104.04)
KEY = os.environ["GOOGLE_MAPS_API_KEY"]
KY, KX = 110574.0, 111320.0 * math.cos(math.radians(1.35))
HOMES = [b["at"] for street in json.load(open(sys.argv[2]))["blocks"].values() for b in street.values()]
REACH = 1500  # metres from a block that still matter: more than a 15-minute walk
STEP = 0.0225  # about 2.5 km
FIELDS = ",".join("places." + f for f in ("id", "displayName", "location", "primaryType", "types", "businessStatus", "formattedAddress"))
TEXT = {"family_clinic": "family clinic", "gp_clinic": "general practitioner clinic", "hospital": "hospital"}
answers_file, count_file = out / "answers.jsonl", out / "count.json"
answers = dict(json.loads(line) for line in answers_file.read_text().splitlines()) if answers_file.exists() else {}
count = json.loads(count_file.read_text()) if count_file.exists() else {"text": 0, "nearby": 0}


def ask(kind, key, url, body, fields):
    if key not in answers:
        if count[kind] >= CAPS[kind]:
            finish(f"Stopped at the cap of {CAPS[kind]} {kind} requests.")
        count[kind] += 1; count_file.write_text(json.dumps(count))
        request = urllib.request.Request(url, json.dumps(body).encode(),
                                         {"Content-Type": "application/json", "X-Goog-Api-Key": KEY, "X-Goog-FieldMask": fields})
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                answers[key] = json.load(response)
        except (urllib.error.URLError, TimeoutError) as error:  # Not retried here; a rerun carries on from this point.
            detail = error.read().decode()[:600] if isinstance(error, urllib.error.HTTPError) else error
            finish(f"Request failed: {detail}")
        with answers_file.open("a") as f:
            f.write(json.dumps([key, answers[key]]) + "\n")
        time.sleep(0.05)
    return answers[key]


def text_search(group, box):
    s, w, n, e = box
    found, token = [], ""
    for page in range(3):
        body = {"textQuery": TEXT[group], "pageSize": 20, "regionCode": "SG", "languageCode": "en", "locationRestriction": {
            "rectangle": {"low": {"latitude": s, "longitude": w}, "high": {"latitude": n, "longitude": e}}}}
        if token:
            body["pageToken"] = token
        answer = ask("text", f"{group}|{box}|{page}", "https://places.googleapis.com/v1/places:searchText", body, FIELDS + ",nextPageToken")
        found += answer.get("places", []); token = answer.get("nextPageToken", "")
        if not token:
            break
    return found, len(found) >= 60


def nearby_search(group, box):
    s, w, n, e = box
    body = {"includedTypes": ["supermarket", "hypermarket"], "maxResultCount": 20, "regionCode": "SG", "rankPreference": "DISTANCE",
            "locationRestriction": {"circle": {"center": {"latitude": (s + n) / 2, "longitude": (w + e) / 2},
                                               "radius": math.hypot((n - s) * KY, (e - w) * KX) / 2}}}
    found = ask("nearby", f"{group}|{box}", "https://places.googleapis.com/v1/places:searchNearby", body, FIELDS).get("places", [])
    return found, len(found) == 20


places, unfinished = {}, []


def wanted(box):
    s, w, n, e = box
    return any(math.hypot(max(s - y, 0, y - n) * KY, max(w - x, 0, x - e) * KX) <= REACH for y, x in HOMES)


def cover(group, box):
    if not wanted(box):
        return
    found, full = (nearby_search if group == "supermarket" else text_search)(group, box)
    for p in found:
        places.setdefault(p["id"], {**p, "groups": []})["groups"].append(group)
    s, w, n, e = box
    if full and (n - s) * KY > 80:
        y, x = round((s + n) / 2, 7), round((w + e) / 2, 7)
        for part in ((s, w, y, x), (s, x, y, e), (y, w, n, x), (y, x, n, e)):
            cover(group, part)
    elif full:
        unfinished.append((group, box))


def finish(problem=None):
    rows = [{**p, "groups": sorted(set(p["groups"]))} for p in places.values()]
    (out / "places.json").write_text(json.dumps(rows, ensure_ascii=False))
    print("requests:", count, "places:", len(rows), "still full at the smallest box:", unfinished)
    sys.exit(problem)


for group in ("supermarket", *TEXT):
    before = dict(count)
    for i in range(math.ceil((AREA[2] - AREA[0]) / STEP - 1e-9)):
        for j in range(math.ceil((AREA[3] - AREA[1]) / STEP - 1e-9)):
            s, w = round(AREA[0] + i * STEP, 7), round(AREA[1] + j * STEP, 7)
            cover(group, (s, w, round(s + STEP, 7), round(w + STEP, 7)))
    print(group, "requests:", {k: count[k] - before[k] for k in count}, flush=True)
finish()
