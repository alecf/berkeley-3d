# /// script
# requires-python = ">=3.11"
# dependencies = ["requests", "shapely>=2.1"]
# ///
"""Place labels -> public/data/labels.json: [name, x, z, style, reach]. `reach` is how far away (metres) a label can still be seen.
Names and kinds come from OpenStreetMap (.cache, see fetch_data.py); how widely a place is known comes from Wikidata (number of Wikipedia languages)."""
import json, math, collections, requests
from shapely.geometry import Polygon
from geo import *

load = lambda n: json.loads((CACHE / f"osm_{n}.json").read_text())["elements"]
def spot(e):
    """label point and area (m2) of any OSM element"""
    if e["type"] == "node": return *to_local(e["lon"], e["lat"]), 0
    rings = [e["geometry"]] if e["type"] == "way" else [m["geometry"] for m in e["members"] if m["role"] != "inner"]
    ps = [Polygon([to_local(p["lon"], p["lat"]) for p in g]).buffer(0) for g in rings if len(g) > 3]
    if not ps or max(p.area for p in ps) == 0: g = [to_local(p["lon"], p["lat"]) for r in rings for p in r]; return sum(a for a, _ in g) / len(g), sum(b for _, b in g) / len(g), 0
    q = max(ps, key=lambda p: p.area); c = q.centroid if q.contains(q.centroid) else q.representative_point(); return c.x, c.y, sum(p.area for p in ps)

def known(ids):
    """Wikidata id -> number of Wikipedia editions with an article"""
    f = CACHE / "wikidata_links.json"; have = json.loads(f.read_text()) if f.exists() else {}; todo = [i for i in ids if i not in have]
    for k in range(0, len(todo), 50):
        r = requests.get("https://www.wikidata.org/w/api.php", params=dict(action="wbgetentities", ids="|".join(todo[k:k+50]), props="sitelinks", format="json"), headers={"User-Agent": "geodata-build-script/1.0"}, timeout=60); r.raise_for_status()
        for i, v in r.json()["entities"].items(): have[i] = sum(s.endswith("wiki") and s != "commonswiki" for s in v.get("sitelinks", {}))
        for i in todo[k:k+50]: have.setdefault(i, 0)
    f.write_text(json.dumps(have)); return have

SKIP = {"parking", "public_bookcase", "parking_space", "toilets", "vending_machine", "bicycle_parking", "atm", "charging_station", "bench", "waste_basket", "loading_dock", "shelter", "drinking_water", "post_box", "telephone"}
def classify(t, area):
    """-> (style, reach) before fame is added"""
    side = math.sqrt(area)
    if t.get("place") == "town": return "area", 9000
    if t.get("place") in ("neighbourhood", "suburb", "quarter"): return "area", 7500 if "Berkeley" in t["name"] else 3600      # districts first, then neighbourhoods
    if t.get("railway") == "station": return "transit", 2600
    a, l, b = t.get("amenity"), t.get("leisure"), t.get("building")
    if a in SKIP or t.get("landuse") in ("construction", "brownfield", "residential", "industrial", "utility", "grass", "commercial"): return None
    if a == "university" and area > 2e5: return "landmark", 9000
    if l in ("park", "nature_reserve", "marina", "golf_course") or t.get("natural") in ("beach", "wood", "water", "bare_rock"): return "park", min(4500, max(500, side * 11))
    if l in ("garden", "playground", "dog_park", "pitch", "track", "swimming_pool", "swimming_area", "recreation_ground"): return "park", 420
    if l == "stadium" or t.get("tourism") in ("museum", "attraction") or a in ("townhall", "hospital"): return "landmark", 2000
    if a in ("library", "theatre", "arts_centre", "cinema", "music_venue", "events_venue") or t.get("tourism") in ("hotel", "gallery") or t.get("historic"): return "landmark", 850
    if a in ("school", "college", "university"): return "landmark", 1000 if area > 8000 else 380
    if a in ("place_of_worship", "community_centre", "post_office", "fire_station", "police", "marketplace") or l == "sports_centre": return "landmark", 480
    if "shop" in t or a or t.get("tourism"): return "local", 430 if t.get("shop") in ("supermarket", "department_store", "mall") else 300
    if b in ("university", "dormitory"): return "landmark", 620
    if b: return "local", 260
    return None

raw = []
for e in load("points") + load("areas") + load("buildings"):
    t = e["tags"]
    if "name" not in t or t.get("place") == "city": continue
    x, n, area = spot(e); k = classify(t, area)
    if k and X0 + 20 < x < X1 - 20 and N0 + 20 < n < N1 - 20: raw.append((t["name"].strip() + ("" if t.get("railway") != "station" else " BART" if t.get("station") == "subway" or "BART" in str(t) or "Bay Area Rapid" in str(t) else " station"), x, n, *k, t.get("wikidata")))
fame = known(sorted({r[5] for r in raw if r[5]})); out = []
for name, x, n, style, reach, w in raw:
    f = fame.get(w, 0) if w else 0
    if style not in ("area", "transit") and f: reach = max(reach, min(8000, 800 + 750 * math.log2(1 + f))); style = "landmark" if style == "local" else style
    out.append((name, x, n, style, round(reach)))
out.sort(key=lambda r: -r[4]); keep = []; seen = collections.defaultdict(list)
for r in out:                                      # one label per name and place: the most prominent wins
    if any(math.dist(p, r[1:3]) < 400 for p in seen[r[0].lower()]): continue
    seen[r[0].lower()].append(r[1:3]); keep.append([r[0], round(r[1]), round(-r[2]), r[3], r[4]])
(OUT / "labels.json").write_text(json.dumps(keep, separators=(",", ":"), ensure_ascii=False))
print(len(keep), "labels", collections.Counter(r[3] for r in keep)); print([(r[0], r[4]) for r in keep[:70]])
