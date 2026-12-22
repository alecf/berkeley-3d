# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "requests", "laspy[lazrs]", "pillow", "tifffile", "imagecodecs", "osmium"]
# ///
"""Downloads all raw sources into .cache (idempotent): OSM, 3DEP elevation, NAIP aerials, USGS lidar."""
import io, json, sys, time
from concurrent.futures import ThreadPoolExecutor
import numpy as np, requests, laspy, tifffile
from PIL import Image
from geo import *

S = requests.Session()
S.headers["User-Agent"] = "geodata-build-script/1.0"
S.mount("https://", requests.adapters.HTTPAdapter(pool_maxsize=32, max_retries=requests.adapters.Retry(5, backoff_factor=1, status_forcelist=[429, 500, 502, 503, 504])))

def get(url, **kw):
    r = S.get(url, timeout=180, **kw); r.raise_for_status(); return r

PBF_URL = "https://download.geofabrik.de/north-america/us/california/norcal-latest.osm.pbf"

def download(url, f):
    if f.exists(): return
    tmp = f.with_suffix(".part")
    with S.get(url, stream=True, timeout=180) as r, tmp.open("wb") as o:
        r.raise_for_status()
        for c in r.iter_content(1 << 20): o.write(c)
    tmp.rename(f); print("downloaded", f.name, f.stat().st_size >> 20, "MB", flush=True)

def fetch_osm():
    """One Geofabrik extract, filtered locally into the layers the build needs (public Overpass is not for bulk use)."""
    names = ("buildings", "roads", "rail", "points", "areas", "skyline")
    if all((CACHE / f"osm_{n}.json").exists() for n in names): return
    import osmium
    pbf = CACHE / "norcal.osm.pbf"; download(PBF_URL, pbf)
    w, s = lonlat(X0 - 60, N0 - 60); e, n = lonlat(X1 + 60, N1 + 60)
    out = {k: [] for k in names}; rels, members = [], {}
    def area_layer(t):
        if "building" in t or "building:part" in t: return "buildings"
        if "leisure" in t or "natural" in t or "landuse" in t or t.get("man_made") == "pier" or t.get("amenity") in ("parking", "university", "school"): return "areas"
    for o in osmium.FileProcessor(pbf, osmium.osm.RELATION):
        k = area_layer(o.tags)
        if k:
            ms = [(m.ref, m.role) for m in o.members if m.type == "w"]
            if ms: rels.append((k, o.id, dict(o.tags), ms)); members.update((m[0], None) for m in ms)
    print("relations", len(rels), flush=True)
    for o in osmium.FileProcessor(pbf, osmium.osm.NODE | osmium.osm.WAY).with_locations():
        if o.is_node():
            if not o.tags: continue
            x, y = o.location.lon, o.location.lat
            if not (w < x < e and s < y < n): continue
            t = o.tags
            if t.get("highway") in ("traffic_signals", "stop") or t.get("natural") == "tree" or t.get("railway") == "station" or "place" in t or ("name" in t and ("amenity" in t or "shop" in t)):
                out["points"].append(dict(type="node", id=o.id, lat=y, lon=x, tags=dict(t)))
            continue
        need = o.id in members
        if not need and not o.tags: continue
        L = o.nodes[0].location if len(o.nodes) else None
        if L is None or not L.valid(): continue
        near = w - .01 < L.lon < e + .01 and s - .01 < L.lat < n + .01; far = -122.45 < L.lon < -122.24 and 37.74 < L.lat < 37.86
        if not (near or far): continue
        g = [dict(lat=p.lat, lon=p.lon) for p in o.nodes if p.location.valid()]
        if need: members[o.id] = g
        t = o.tags; rec = lambda: dict(type="way", id=o.id, nodes=[p.ref for p in o.nodes if p.location.valid()], geometry=g, tags=dict(t))
        if far and "building" in t and "height" in t:
            try:
                if float(t["height"].split()[0].rstrip("m")) >= 60: out["skyline"].append(rec())
            except ValueError: pass
        if not near or not any(w < p["lon"] < e and s < p["lat"] < n for p in g): continue
        if "highway" in t: out["roads"].append(rec())
        elif "railway" in t: out["rail"].append(rec())
        else:
            k = area_layer(t)
            if k: out[k].append(rec())
    for k, i, t, ms in rels:
        m = [dict(type="way", ref=r, role=role, geometry=members[r]) for r, role in ms if members.get(r)]
        if m and any(w < p["lon"] < e and s < p["lat"] < n for x in m for p in x["geometry"]): out[k].append(dict(type="relation", id=i, tags=t, members=m))
    for k, v in out.items(): (CACHE / f"osm_{k}.json").write_text(json.dumps(dict(elements=v))); print("osm", k, len(v), flush=True)

def fetch_addresses():
    """Address points + the city limits from the same extract -> public/data/addresses.json (search runs offline in the browser)."""
    import osmium
    pbf = CACHE / "norcal.osm.pbf"; download(PBF_URL, pbf); streets, ring_ways = {}, []
    for o in osmium.FileProcessor(pbf, osmium.osm.RELATION).with_filter(osmium.filter.KeyFilter("boundary")):
        if o.id == 2833528: ring_ways = [m.ref for m in o.members if m.type == "w" and m.role in ("outer", "")]
    lines = {}
    for o in osmium.FileProcessor(pbf, osmium.osm.NODE | osmium.osm.WAY).with_locations().with_filter(osmium.filter.KeyFilter("addr:housenumber")):
        st, num = o.tags.get("addr:street"), o.tags.get("addr:housenumber")
        if not st or not num: continue
        ps = [(o.location.lon, o.location.lat)] if o.is_node() else [(p.location.lon, p.location.lat) for p in o.nodes if p.location.valid()]
        if not ps: continue
        if not o.is_node(): ps = ps[:-1] if len(ps) > 1 and ps[0] == ps[-1] else ps
        x, n = to_local(sum(a for a, _ in ps) / len(ps), sum(b for _, b in ps) / len(ps))
        if not (X0 < x < X1 and N0 < n < N1): continue
        L = streets.setdefault(st.strip(), [])
        for k in num.replace(",", ";").split(";"):
            k = k.strip()
            if k and not any(q[0] == k and abs(q[1] - x) + abs(q[2] + n) < 80 for q in L): L.append([k, round(x), round(-n)])
    for o in osmium.FileProcessor(pbf, osmium.osm.NODE | osmium.osm.WAY).with_locations().with_filter(osmium.filter.EntityFilter(osmium.osm.WAY)).with_filter(osmium.filter.IdFilter(ring_ways)):
        lines[o.id] = [to_local(p.lon, p.lat) for p in o.nodes]         # boundary ways are untagged, so look them up by id
    missing = [w for w in ring_ways if w not in lines]
    if not lines or missing: sys.exit(f"city boundary incomplete: missing ways {missing}")
    left = list(lines.values()); ring = left.pop(0)                      # chain the boundary ways into one ring
    while left:
        i = min(range(len(left)), key=lambda i: min(math.dist(ring[-1], left[i][0]), math.dist(ring[-1], left[i][-1]))); w = left.pop(i)
        if math.dist(ring[-1], w[0]) > math.dist(ring[-1], w[-1]): w = w[::-1]
        if math.dist(ring[-1], w[0]) > 1: sys.exit("city boundary does not close")
        ring += w[1:]
    if math.dist(ring[0], ring[-1]) > 1: sys.exit("city boundary does not close")
    key = lambda q: (int("".join(c for c in q[0] if c.isdigit()) or 0), q[0])
    out = dict(city=[round(v) for x, n in ring for v in (x, -n)], streets={k: [v for q in sorted(streets[k], key=key) for v in q] for k in sorted(streets)})
    (OUT / "addresses.json").write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False)); print("streets", len(streets), "addresses", sum(map(len, streets.values())), "ring", len(ring), flush=True)

def fetch_dem():
    f = CACHE / "dem.npy"
    if f.exists(): return
    res, W, H = 2, (X1 - X0) // 2, (N1 - N0) // 2
    out = np.zeros((H, W), np.float32)
    B = 1000
    for r in range(0, H, B):
        for c in range(0, W, B):
            h, w = min(B, H - r), min(B, W - c)
            a = merc(X0 + c * res, N1 - (r + h) * res); b = merc(X0 + (c + w) * res, N1 - r * res)
            q = dict(bbox=f"{a[0]},{a[1]},{b[0]},{b[1]}", bboxSR=3857, imageSR=3857, size=f"{w},{h}", format="tiff", pixelType="F32", interpolation="RSP_BilinearInterpolation", f="image")
            out[r:r+h, c:c+w] = tifffile.imread(io.BytesIO(get("https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage", params=q).content))
    np.save(f, out); print("dem", out.shape, out.min(), out.max())

def fetch_naip():
    d = CACHE / "naip"; d.mkdir(exist_ok=True)
    def one(t):
        i, j = t; f = d / f"{i}_{j}.png"
        if f.exists(): return
        a = merc(X0 + i * TILE, N1 - (j + 1) * TILE); b = merc(X0 + (i + 1) * TILE, N1 - j * TILE)
        q = dict(bbox=f"{a[0]},{a[1]},{b[0]},{b[1]}", bboxSR=3857, imageSR=3857, size="2048,2048", format="png", interpolation="RSP_BilinearInterpolation", bandIds="0,1,2", f="image")
        im = Image.open(io.BytesIO(get("https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage", params=q).content)).convert("RGB")
        im.save(f)
    with ThreadPoolExecutor(6) as ex: list(ex.map(one, [(i, j) for i in range((X1-X0)//TILE) for j in range((N1-N0)//TILE)]))
    print("naip", len(list(d.iterdir())))

def fetch_outer():
    """Wide Bay Area backdrop: terrarium elevation z11 + USGS imagery z12."""
    f = CACHE / "outer.npz"
    if f.exists(): return
    def mosaic(z, x0, x1, y0, y1, url):
        im = Image.new("RGB", ((x1-x0)*256, (y1-y0)*256))
        def one(t):
            x, y = t; return t, Image.open(io.BytesIO(get(url.format(z=z, x=x, y=y)).content)).convert("RGB")
        with ThreadPoolExecutor(12) as ex:
            for (x, y), t in ex.map(one, [(x, y) for x in range(x0, x1) for y in range(y0, y1)]): im.paste(t, ((x-x0)*256, (y-y0)*256))
        return im
    # z10 tile block around the bay
    z, x0, x1, y0, y1 = 10, 162, 166, 393, 397
    s = 2
    dem = np.asarray(mosaic(z+1, x0*2, x1*2, y0*2, y1*2, "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png")).astype(np.float32)
    dem = dem[..., 0]*256 + dem[..., 1] + dem[..., 2]/256 - 32768
    img = mosaic(z+2, x0*4, x1*4, y0*4, y1*4, "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}")
    img.save(CACHE / "outer.png")
    size = 2*math.pi*R / 2**z
    mx0, my1 = x0*size - math.pi*R, math.pi*R - y0*size
    np.savez(f, dem=dem, ext=np.array([(mx0-MX0)*K, (mx0+(x1-x0)*size-MX0)*K, (my1-(y1-y0)*size-MY0)*K, (my1-MY0)*K]))
    print("outer", dem.shape, img.size)

EPT = "https://s3-us-west-2.amazonaws.com/usgs-lidar-public/CA_AlamedaCo_3_2021"
def fetch_lidar(max_depth=9):
    """Rasterise first-return lidar to a 1 m max-height surface + multi-return (foliage) counters."""
    f = CACHE / "lidar.npz"
    if f.exists(): return
    meta = get(f"{EPT}/ept.json").json(); b = meta["bounds"]; size = b[3] - b[0]
    print("ept span", meta["span"], "size", size)
    a, c = merc(X0, N0), merc(X1, N1)
    def hits(k):
        d, x, y, z = map(int, k.split("-")); s = size / 2**d
        return b[0]+x*s < c[0] and b[0]+(x+1)*s > a[0] and b[1]+y*s < c[1] and b[1]+(y+1)*s > a[1]
    nodes, queue = {}, ["0-0-0-0"]
    while queue:
        with ThreadPoolExecutor(16) as ex: pages = list(ex.map(lambda k: get(f"{EPT}/ept-hierarchy/{k}.json").json(), queue))
        queue = []
        for p in pages:
            for k, v in p.items():
                if int(k.split("-")[0]) > max_depth or not hits(k): continue
                if v == -1: queue.append(k)
                else: nodes[k] = v
    print("lidar nodes", len(nodes), "points", sum(nodes.values()) / 1e6, "M", flush=True)
    W, H = X1 - X0, N1 - N0
    dsm = np.full(W*H, -999, np.float32); multi = np.zeros(W*H, np.uint16); cnt = np.zeros(W*H, np.uint16); done = 0
    def load(k):
        las = laspy.read(io.BytesIO(get(f"{EPT}/ept-data/{k}.laz").content))
        cl = np.asarray(las.classification)
        ok = (cl != 7) & (cl != 18)
        x = (np.asarray(las.x)[ok] - MX0) * K - X0; n = N1 - (np.asarray(las.y)[ok] - MY0) * K
        z = np.asarray(las.z)[ok].astype(np.float32); m = np.asarray(las.number_of_returns)[ok] > 1
        ins = (x >= 0) & (x < W) & (n >= 0) & (n < H)
        return n[ins].astype(np.int64) * W + x[ins].astype(np.int64), z[ins], m[ins], np.bincount(cl, minlength=32)[:32]
    classes = np.zeros(32, np.int64); ks = list(nodes)
    with ThreadPoolExecutor(20) as ex:
        for s in range(0, len(ks), 60):
            for i, z, m, h in ex.map(load, ks[s:s+60]):
                np.maximum.at(dsm, i, z); np.add.at(cnt, i, 1); np.add.at(multi, i[m], 1); classes += h
            done += 60; print(f"lidar {min(done, len(ks))}/{len(ks)}", flush=True)
    np.savez_compressed(f, dsm=dsm.reshape(H, W), multi=multi.reshape(H, W), cnt=cnt.reshape(H, W)); print("classes", classes, "coverage", (cnt > 0).mean())

if __name__ == "__main__":
    CACHE.mkdir(exist_ok=True)
    for step in (fetch_osm, fetch_addresses, fetch_dem, fetch_naip, fetch_outer, fetch_lidar):
        if len(sys.argv) < 2 or step.__name__.endswith(sys.argv[1]): step()
