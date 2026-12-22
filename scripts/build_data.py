# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "scipy", "shapely>=2.1", "rasterio", "pillow"]
# ///
"""Turns the raw sources in .cache into compact per-tile binaries + global graph for the browser.
usage: build_data.py [images|tiles|graph|outer]   (default: everything; stages are independent)"""
import json, math, sys, zlib, multiprocessing as mp
import numpy as np, shapely
from shapely import affinity
from shapely.geometry import Polygon, MultiPolygon, LineString, Point, box
from shapely import line_merge
from shapely.ops import unary_union, polygonize
from shapely.strtree import STRtree
from scipy import ndimage as ndi
from rasterio.features import rasterize, shapes
from rasterio.transform import from_origin
from PIL import Image
from geo import *

W, H = X1 - X0, N1 - N0
NX, NY = W // TILE, H // TILE
GS = 8            # terrain grid spacing
Q = 24            # int16 fixed point: 1/24 m, so +-1365 m leaves room for footprints that cross a tile edge
WATER_BED = -2.0
G = {}            # globals shared with forked workers

# ---------------------------------------------------------------- loading
def load(name):
    p = CACHE / f"osm_{name}.json"
    return json.loads(p.read_text())["elements"]

def line(geom): return [to_local(p["lon"], p["lat"]) for p in geom if p]

def polys(e):
    """OSM way/relation -> shapely polygons in local metres."""
    if e["type"] == "way":
        g = line(e["geometry"])
        if len(g) < 4 or g[0] != g[-1]: return []
        rs, holes = [Polygon(g)], []
    else:
        def rings(role):
            ls = [LineString(line(m["geometry"])) for m in e.get("members", []) if m.get("role") == role and m.get("geometry") and len(m["geometry"]) > 1]
            return list(polygonize(unary_union(ls))) if ls else []
        rs, holes = rings("outer"), rings("inner")
    out = []
    for r in rs:
        r = shapely.make_valid(r)
        if holes: r = r.difference(unary_union(holes))
        out += [p for p in getattr(r, "geoms", [r]) if p.geom_type == "Polygon" and p.area > 4]
    return out

WIDTH = dict(motorway=15.5, motorway_link=6, trunk=14, primary=15, secondary=13.5, tertiary=11.5, unclassified=10, residential=10,
             living_street=8, primary_link=6, secondary_link=6, tertiary_link=6, service=4.6, pedestrian=6, track=3)
CLS = {k: i for i, k in enumerate(["motorway", "motorway_link", "primary", "secondary", "tertiary", "residential", "service", "pedestrian"])}
WALK = {"primary", "secondary", "tertiary", "residential", "unclassified", "living_street"}

def ground(x, n):
    g = G["grid"]
    fx = np.clip((np.asarray(x) - X0) / GS, 0, g.shape[1] - 1.001); fy = np.clip((N1 - np.asarray(n)) / GS, 0, g.shape[0] - 1.001)
    c, r = fx.astype(int), fy.astype(int); u, v = fx - c, fy - r
    a, b, cc, d = g[r, c], g[r, c+1], g[r+1, c], g[r+1, c+1]
    return np.where(u + v <= 1, a + u*(b-a) + v*(cc-a), d + (1-u)*(cc-d) + (1-v)*(b-d))

def resample(pts, step):
    ls = LineString(pts); k = max(1, math.ceil(ls.length / step))
    return np.array([ls.interpolate(i / k, normalized=True).coords[0] for i in range(k + 1)])

def deck_heights(p):
    """Bridge deck from the lidar surface, median filtered across cars/railings, pinned to grade at both ends."""
    r = np.clip((N1 - p[:, 1]).astype(int), 2, H-3); c = np.clip((p[:, 0] - X0).astype(int), 2, W-3)
    g = ground(p[:, 0], p[:, 1])
    y = np.array([np.nanmedian(G["dsm"][a-2:a+3, b-2:b+3]) for a, b in zip(r, c)])
    y = np.where(np.isfinite(y), y, g); y = np.clip(y, g, g + 16)
    y = ndi.gaussian_filter1d(ndi.median_filter(y, 5, mode="nearest"), 1.5, mode="nearest")
    return np.maximum(y, g) + .15

def bike_level(t):
    """2 = signed bike route, bike boulevard, lane or track; 1 = shared-lane markings; 0 = ordinary street."""
    c = [v for k, v in t.items() if k in ("cycleway", "cycleway:both", "cycleway:left", "cycleway:right")]
    if t.get("bicycle_road") == "yes" or t.get("lcn") == "yes" or t.get("bicycle") == "designated" or any(v in ("lane", "track") for v in c): return 2
    return 1 if "shared_lane" in c else 0

def prepare():
    dem = np.load(CACHE / "dem.npy")
    rng = ndi.maximum_filter(dem, 5) - ndi.minimum_filter(dem, 5)
    wat = ndi.binary_opening((rng < .02) & (dem < 1.2), iterations=3)
    wat = ndi.binary_dilation(wat, iterations=4) & (dem < 1.6)
    lab, k = ndi.label(wat); sz = ndi.sum(wat, lab, range(1, k+1)); wat = np.isin(lab, 1 + np.flatnonzero(sz > 2500))
    G["water"] = wat
    d = np.where(wat, WATER_BED, np.maximum(dem, .6)); d = ndi.gaussian_filter(d, 1.2)
    p = np.pad(d, 1, mode="edge"); corner = (p[:-1, :-1] + p[1:, :-1] + p[:-1, 1:] + p[1:, 1:]) / 4
    G["grid"] = corner[::GS//2, ::GS//2].astype(np.float32)
    L = np.load(CACHE / "lidar.npz"); dsm, cnt = L["dsm"], L["cnt"]
    miss = cnt == 0; dsm = np.where(miss, np.nan, dsm)
    fill = np.where(miss, -999, dsm); m = ndi.maximum_filter(fill, 3); dsm = np.where(miss, np.where(m > -900, m, np.nan), dsm)
    G["dsm"] = dsm.astype(np.float32); G["fol"] = (L["multi"] / np.maximum(cnt, 1)).astype(np.float32)
    yy, xx = np.mgrid[0:H, 0:W]; G["dem1"] = ground(xx + X0 + .5, N1 - yy - .5).astype(np.float32)
    # campus / marina polygons
    A = load("areas"); G["campus"] = unary_union([q for e in A if "University of California, Berkeley" in e["tags"].get("name", "") for q in polys(e)] or [box(-0, 0, 0, 0)])
    # roads
    ways = []
    for e in load("roads"):
        t = e["tags"]; hw = t["highway"]
        if hw not in WIDTH or t.get("tunnel") in ("yes", "building_passage") or t.get("area") == "yes" or t.get("indoor") == "yes": continue
        if t.get("access") == "no" or len(e["geometry"]) < 2: continue
        w = WIDTH[hw]
        try: lanes = int(t.get("lanes", 0))
        except ValueError: lanes = 0
        if hw.startswith("motorway") and lanes: w = lanes * 3.7 + (4 if hw == "motorway" else 1.6)
        elif t.get("oneway") == "yes" and hw in ("primary", "secondary", "tertiary"): w = max(8, (lanes or 2) * 3.3 + 2)
        elif hw == "service" and t.get("service") in ("driveway", "parking_aisle"): w = 3.4
        ways.append(dict(id=e["id"], hw=hw, w=w, lanes=lanes, one=t.get("oneway") == "yes" or hw == "motorway", name=t.get("name", ""), bridge=t.get("bridge", "no") != "no",
                         drv=t.get("service") in ("driveway", "parking_aisle"), pts=line(e["geometry"]), nodes=e["nodes"], bike=bike_level(t)))
    G["ways"] = ways
    paths, G["routes"] = [], {0: [], 1: []}
    for e in load("roads"):
        t = e["tags"]
        if t["highway"] in ("footway", "path", "cycleway", "steps") and t.get("footway") not in ("sidewalk", "crossing") and t.get("tunnel") != "yes" and t.get("indoor") != "yes" and t.get("bridge", "no") == "no" and len(e["geometry"]) > 1:
            paths.append((line(e["geometry"]), 3 if t["highway"] == "cycleway" else 2.2))
            G["routes"][int(t["highway"] == "cycleway" or (t["highway"] != "steps" and t.get("bicycle") == "designated"))].append(LineString(paths[-1][0]))
    G["paths"] = paths
    # rail
    rail = []
    for e in load("rail"):
        t = e["tags"]
        if t["railway"] in ("rail", "subway", "light_rail") and t.get("tunnel", "no") == "no" and int(float(t.get("layer", "0"))) >= 0:
            rail.append(dict(kind=t["railway"], svc=t.get("service", ""), bridge=t.get("bridge", "no") != "no", pts=line(e["geometry"]), nodes=e["nodes"]))
    G["rail"] = rail
    # buildings
    B = []; STAD = []
    for e in load("buildings"):
        t = e["tags"]
        if "building" not in t or t["building"] in ("roof", "no", "bell_tower", "greenhouse_x") or t.get("location") == "underground": continue
        nm = t.get("name", "")
        if "Memorial Stadium" in nm and "Press" not in nm: continue
        for q in polys(e):
            c = q.representative_point()
            if X0 < c.x < X1 and N0 < c.y < N1: B.append((q, t))
    # stadium-like bowls come straight from the lidar surface
    for e in A:
        nm = e["tags"].get("name", "")
        if "Memorial Stadium" in nm: STAD += [("California Memorial Stadium", q) for q in polys(e)]
    if not STAD:
        for e in load("buildings"):
            if "Memorial Stadium" in e["tags"].get("name", "") and "Press" not in e["tags"]["name"]: STAD += [("California Memorial Stadium", q) for q in polys(e)]
    G["bowls"] = STAD
    if STAD:
        u = unary_union([q for _, q in STAD]); B = [b for b in B if b[0].intersection(u).area < .5 * b[0].area]
    # keep the larger of heavily overlapping duplicates
    B.sort(key=lambda b: -b[0].area); tr = STRtree([b[0] for b in B]); drop = set()
    for i, (q, _) in enumerate(B):
        if i in drop: continue
        for j in tr.query(q):
            if j > i and B[j][0].intersection(q).area > .6 * B[j][0].area: drop.add(j)
    B = [b for i, b in enumerate(B) if i not in drop]; G["B"] = B
    T = from_origin(X0, N1, 1, 1)
    G["bid"] = rasterize(((q, i + 1) for i, (q, _) in enumerate(B)), out_shape=(H, W), transform=T, dtype="int32")
    G["wat1"] = np.kron(wat, np.ones((2, 2), bool))
    print(f"buildings {len(B)} ways {len(ways)} paths {len(paths)} rail {len(rail)} bowls {[(n, round(q.area)) for n, q in STAD]} campus {G['campus'].area:.0f} water {wat.mean():.2f}", flush=True)

# ---------------------------------------------------------------- tile writer
def pack(path, arrays, meta):
    head, blobs, off = {}, [], 0
    for k, a in arrays.items():
        a = np.ascontiguousarray(a); b = a.tobytes(); pad = -len(b) % 4
        head[k] = [a.dtype.name, off, a.size]; blobs.append(b + b"\0" * pad); off += len(b) + pad
    j = json.dumps(dict(meta, arrays=head), separators=(",", ":"), ensure_ascii=False).encode(); j += b" " * (-len(j) % 4)
    path.write_bytes(np.uint32(len(j)).tobytes() + j + b"".join(blobs))

def tris(poly):
    """Constrained Delaunay -> (n,3,2)."""
    if poly.is_empty: return np.zeros((0, 3, 2))
    out = []
    for p in getattr(poly, "geoms", [poly]):
        if p.geom_type != "Polygon" or p.area < .02: continue
        c = shapely.get_coordinates(shapely.constrained_delaunay_triangles(p)).reshape(-1, 4, 2)[:, :3]
        out.append(c)
    if not out: return np.zeros((0, 3, 2))
    t = np.concatenate(out); a, b, c = t[:, 0], t[:, 1], t[:, 2]
    cw = (b[:, 0]-a[:, 0])*(c[:, 1]-a[:, 1]) - (b[:, 1]-a[:, 1])*(c[:, 0]-a[:, 0]) < 0
    t[cw] = t[cw][:, ::-1]
    return t     # CCW in (x, north) == front face up in three (z = -north)

def stable(*k): return zlib.crc32(repr(k).encode())

HOUSE = {"house", "detached", "semidetached_house", "terrace", "residential", "bungalow", "allotment_house"}
def classify(q, t, area, h):
    b = t["building"]; r = stable(round(q.centroid.x), round(q.centroid.y)) % 100; x = q.centroid.x
    if area < 45 or b in ("garage", "garages", "shed", "hut", "stable"): return 6
    if G["campus"].contains(q.representative_point()) and area > 200: return 5
    if b in ("industrial", "warehouse", "hangar") or (x < -2500 and area > 450 and h < 13 and b == "yes"): return 4
    if b in HOUSE or (area < 330 and h < 11.5 and b == "yes"): return 1 if r < (62 if x > 900 else 34) else 0
    if h > 15 or b == "office": return 3
    if b in ("apartments", "dormitory"): return 7
    return 2 if r < 60 else 7

def roof_faces(q, eave, ridge, pitched, gable):
    """Returns list of (tri3d array (n,3,3) as x,north,y ; kind 0 flat / 1 pitched / 2 wall-coloured gable)."""
    if not pitched:
        t = tris(q); return [(np.dstack([t, np.full(t.shape[:2], eave)]), 0)]
    o = q.buffer(.45, join_style="mitre"); rect = q.minimum_rotated_rectangle; out = []
    if q.area > .86 * rect.area:
        rc = np.array(rect.exterior.coords)[:4]; e0, e1 = np.linalg.norm(rc[1]-rc[0]), np.linalg.norm(rc[2]-rc[1])
        if e0 < e1: rc = np.roll(rc, -1, axis=0); e0, e1 = e1, e0      # long edge is 0->1
        if (rc[1][0]-rc[0][0])*(rc[2][1]-rc[1][1]) - (rc[1][1]-rc[0][1])*(rc[2][0]-rc[1][0]) < 0: rc = rc[[1, 0, 3, 2]]
        u = (rc[1]-rc[0]) / e0; v = (rc[2]-rc[1]) / e1; ov = .45; drop = (ridge-eave) / (e1/2) * ov
        c = [rc[0]-ov*u-ov*v, rc[1]+ov*u-ov*v, rc[2]+ov*u+ov*v, rc[3]-ov*u+ov*v]
        m0, m1 = (rc[0]+rc[3])/2, (rc[1]+rc[2])/2; ins = -ov if gable else min(e1/2, e0/2 - .1)
        r0, r1 = m0 + u*ins, m1 - u*ins; E = eave - drop
        P = lambda p, y: (p[0], p[1], y)
        f = [(P(c[0], E), P(c[1], E), P(r1, ridge)), (P(c[0], E), P(r1, ridge), P(r0, ridge)), (P(c[2], E), P(c[3], E), P(r0, ridge)), (P(c[2], E), P(r0, ridge), P(r1, ridge))]
        if gable:
            out.append((np.array([(P(rc[1], eave), P(rc[2], eave), P(m1, ridge)), (P(rc[3], eave), P(rc[0], eave), P(m0, ridge))]), 2))
        else: f += [(P(c[1], E), P(c[2], E), P(r1, ridge)), (P(c[3], E), P(c[0], E), P(r0, ridge))]
        out.append((np.array(f), 1)); return out
    lo, hi = 0, 40                                                     # inradius by bisection
    for _ in range(9):
        m = (lo+hi)/2
        if o.buffer(-m, join_style="mitre").is_empty: hi = m
        else: lo = m
    r = lo; slope = (ridge-eave) / max(r-.45, .8); prev = o; acc = []
    for f in (.55, .78, .95):
        nx = o.buffer(-r*f, join_style="mitre")
        acc.append(tris(prev.difference(nx))); prev = nx
    acc.append(tris(prev)); t = np.concatenate(acc)
    d = shapely.distance(shapely.points(t.reshape(-1, 2)), o.boundary).reshape(-1, 3)
    out.append((np.dstack([t, eave - .45*slope + d*slope]), 1)); return out

def build_tile(ij):
    i, j = ij; x0, n1 = X0 + i*TILE, N1 - j*TILE; n0 = n1 - TILE; cell = box(x0, n0, x0+TILE, n1); arr, meta = {}, {}
    q3 = lambda t: np.clip(np.round(np.stack([(t[..., 0]-x0)*Q, t[..., 2]*Q, (n1-t[..., 1])*Q], -1)), -32767, 32767).astype(np.int16).ravel()
    s = TILE // GS; g = G["grid"][j*s:(j+1)*s+1, i*s:(i+1)*s+1]; arr["terrain"] = np.round(g*Q).astype(np.int16)
    # ---- buildings
    pz, py, rings, ringn, pinfo, roofs, rkind, rpr, names = [], [], [], [], [], [], [], [], {}
    r0, c0 = max(0, j*TILE-80), max(0, i*TILE-80); r1, c1 = min(H, (j+1)*TILE+80), min(W, (i+1)*TILE+80)
    bid, dsm, fol = G["bid"][r0:r1, c0:c1], G["dsm"][r0:r1, c0:c1], G["fol"][r0:r1, c0:c1]
    inner = ndi.minimum_filter(bid, 3) == ndi.maximum_filter(bid, 3)
    objs = ndi.find_objects(bid); npr = 0
    def prism(poly, y0, y1, cls, seed, gy):
        nonlocal npr
        for p in getattr(poly, "geoms", [poly]):
            if p.geom_type != "Polygon" or p.area < 3: continue
            p = shapely.geometry.polygon.orient(p); rs = [p.exterior, *p.interiors]
            for r in rs:
                c = np.array(r.coords)[:-1]; rings.append(np.stack([np.round((c[:, 0]-x0)*Q), np.round((n1-c[:, 1])*Q)], 1).astype(np.int16)); ringn.append((len(c), npr))
            pinfo.append((round(y0*Q), round(y1*Q), round(gy*Q), cls, seed & 255)); npr += 1
        return npr - 1
    def add_roof(fs):
        for t, k in fs:
            if len(t): roofs.append(q3(t)); rkind.append(np.full(len(t), k, np.uint8)); rpr.append(np.full(len(t), npr-1, np.uint16))
    for b, (poly, t) in enumerate(G["B"]):
        c = poly.representative_point()
        if not (x0 <= c.x < x0+TILE and n0 <= c.y < n1): continue
        sl = objs[b] if b < len(objs) else None; seed = stable(round(c.x, 1), round(c.y, 1))
        q = poly.simplify(.35); q = q if q.geom_type == "Polygon" and q.is_valid and q.area > 4 else poly
        v = np.array(q.exterior.coords); gv = ground(v[:, 0], v[:, 1]); gy, gmin = float(np.median(gv)), float(gv.min()); area = q.area
        z = np.array([]); edge = z
        if sl:
            m = bid[sl] == b+1; zz = dsm[sl]; ok = m & np.isfinite(zz) & (fol[sl] < .6)
            if ok.sum() < 6: ok = m & np.isfinite(zz)
            z = zz[ok]; edge = z[~inner[sl][ok]]
        if len(z) < 5: z = np.full(6, gy + float(t.get("building:levels", "2").split(";")[0].split("-")[0] or 2)*3.1 if t.get("building:levels", "2")[:1].isdigit() else gy+6); edge = z
        p15, p50, p92 = np.percentile(z, [15, 50, 92]); h = p50 - gy
        if h < 2.2: p15 = p50 = p92 = gy + 3.2; h = 3.2; edge = z*0 + p50
        cls = classify(q, t, area, h); base = gmin - .6; nm = t.get("name"); first = npr
        spread = p92 - p15; small = area < 480 and h < 15
        if small and spread > .75 and area > 28:
            eave = float(np.clip(np.percentile(edge, 40) if len(edge) else p15, gy+2.2, p92-.7)); w = 2*area/(q.length/2+1e-3)
            ridge = float(min(p92+.25, eave + max(1.0, w*.62)))
            rect = q.minimum_rotated_rectangle; gable = False
            if area > .86*rect.area:
                rc = np.array(rect.exterior.coords); a, bb = rc[1]-rc[0], rc[2]-rc[1]
                if np.linalg.norm(a) < np.linalg.norm(bb): mids = [(rc[0]+rc[1])/2, (rc[2]+rc[3])/2]
                else: mids = [(rc[1]+rc[2])/2, (rc[3]+rc[0])/2]
                cen = (rc[0]+rc[2])/2; hs = []
                for mm in mids:
                    d = cen-mm; p = mm + d/np.linalg.norm(d)*1.3; rr, cc = int(N1-p[1]), int(p[0]-X0)
                    if 0 <= rr < H and 0 <= cc < W: hs.append(G["dsm"][rr, cc])
                gable = len(hs) == 2 and np.nanmean(hs) > eave + .5*(ridge-eave)
                q = rect if area > .94*rect.area else q
            prism(q, base, eave, cls, seed, gy); add_roof(roof_faces(q, eave, ridge, True, gable))
        else:
            def rec(poly2, mask, y0, depth, top0=None):
                hz = zz[mask & ok] if sl else z
                y = float(np.percentile(hz, 30 if depth < 3 else 50)) if len(hz) > 4 else float(p50)
                y = max(y, y0 + 2.4 if depth else gy + 2.6); prism(poly2, y0, y, cls, seed, gy); add_roof(roof_faces(poly2, y, y, False, False))
                if depth >= 3 or not sl or area < 260: return
                sub = ndi.binary_opening(mask & ok & (zz > y+2.8), iterations=2); lab, k = ndi.label(ndi.binary_dilation(sub, iterations=1) & mask)
                for w in range(1, k+1):
                    mm = lab == w
                    if mm.sum() < 45: continue
                    T = from_origin(X0+c0+sl[1].start, N1-r0-sl[0].start, 1, 1)
                    ps = [Polygon(s["coordinates"][0]) for s, val in shapes(mm.astype(np.uint8), mask=mm, transform=T)]
                    pp = max(ps, key=lambda a: a.area); rr = pp.minimum_rotated_rectangle
                    pp = rr if pp.area > .72*rr.area else pp.simplify(2.2).buffer(0)
                    pp = pp.intersection(poly2.buffer(-.15))
                    for g1 in getattr(pp, "geoms", [pp]):
                        if g1.geom_type == "Polygon" and g1.area > 40: rec(g1, mm, y, depth+1)
            rec(q, m if sl else None, base, 0)
        if nm and npr > first: names[first] = nm      # base volume carries the name; upper tiers follow it
    cat = lambda l, d: np.concatenate(l) if l else np.zeros(0, d)
    arr["ringXZ"] = cat([r.ravel() for r in rings], np.int16); arr["ringN"] = np.array(ringn, np.uint16).reshape(-1, 2)
    arr["prism"] = np.array(pinfo, np.int16).reshape(-1, 5); arr["roof"] = cat(roofs, np.int16); arr["roofKind"] = cat(rkind, np.uint8); arr["roofPrism"] = cat(rpr, np.uint16); meta["names"] = names
    # ---- roads: per 250 m cell unions so junctions, curbs and sidewalks are watertight
    wt = G["wtree"]; ptree = G["ptree"]; road, side, curb, path = [], [], [], []; C = 250
    lift = lambda t, dy: np.dstack([t, ground(t[..., 0], t[..., 1]) + dy])
    for a in range(4):
        for b in range(4):
            cb = box(x0+a*C, n0+b*C, x0+(a+1)*C, n0+(b+1)*C); eb = cb.buffer(14); ls = []; ws = []
            for k in wt.query(eb):
                w = G["ways"][k]
                if w["bridge"]: continue
                l = G["wlines"][k].intersection(eb)
                if not l.is_empty: ls.append((l, w))
            asp = unary_union([l.buffer(w["w"]/2, quad_segs=3) for l, w in ls]) if ls else Polygon()
            sw = unary_union([l.buffer(w["w"]/2 + (4.2 if w["hw"] in ("primary", "secondary") else 2.7), quad_segs=3) for l, w in ls if w["hw"] in WALK]) if ls else Polygon()
            asp = asp.buffer(1.2).buffer(-1.2) if ls else asp                 # fillet junction corners
            sw = sw.difference(asp).intersection(cb).simplify(.08) if ls else sw; aspc = asp.intersection(cb).simplify(.06) if ls else asp
            if not aspc.is_empty: road.append(lift(tris(aspc.segmentize(6)), .13))
            if not sw.is_empty:
                sg = sw.segmentize(6); side.append(lift(tris(sg), .28))
                edge = asp.boundary.intersection(sw.buffer(.12)).intersection(cb)
                for l in shapely.get_parts(shapely.line_merge(edge) if edge.geom_type == "MultiLineString" else edge):
                    if l.geom_type != "LineString" or l.length < .3: continue
                    p = np.array(l.simplify(.06).segmentize(6).coords); y = ground(p[:, 0], p[:, 1]); A, Bb = np.c_[p[:-1], y[:-1]], np.c_[p[1:], y[1:]]
                    lo, hi = np.array([0, 0, .1]), np.array([0, 0, .28]); curb.append(np.concatenate([np.stack([A+lo, Bb+lo, Bb+hi], 1), np.stack([A+lo, Bb+hi, A+hi], 1)]))
            pl = [LineString(G["paths"][k][0]).buffer(G["paths"][k][1]/2, cap_style="flat", quad_segs=2) for k in ptree.query(cb)]
            if pl:
                pu = unary_union(pl).intersection(cb).difference(unary_union([asp, sw])).simplify(.1)
                if not pu.is_empty: path.append(lift(tris(pu.segmentize(6)), .11))
    for k, l in dict(road=road, side=side, curb=curb, path=path).items(): arr[k] = q3(np.concatenate(l)) if l else np.zeros(0, np.int16)
    # ---- markings: quads along each centreline, trimmed at junctions. colour 0 white, 1 yellow
    mk, mc, br = [], [], []
    def strip(p, y, off, half, col, dash=0, gap=0):
        d = np.gradient(p, axis=0); d /= np.linalg.norm(d, axis=1, keepdims=True) + 1e-9; nrm = np.c_[-d[:, 1], d[:, 0]]
        a, b = p + nrm*(off+half), p + nrm*(off-half); A, Bb = np.c_[a, y], np.c_[b, y]
        idx = np.arange(len(p)-1)
        if dash: idx = idx[(idx % (dash+gap)) < dash]
        idx = idx[(p[idx, 0] >= x0) & (p[idx, 0] < x0+TILE) & (p[idx, 1] >= n0) & (p[idx, 1] < n1)]
        if len(idx): mk.append(np.concatenate([np.stack([Bb[idx], Bb[idx+1], A[idx+1]], 1), np.stack([Bb[idx], A[idx+1], A[idx]], 1)])); mc.append(np.full(2*len(idx), col, np.uint8))
    for e in G["edges"]:
        w = e["way"]; ls = e["line"]
        if not ls.intersects(cell): continue
        hw = w["hw"]; ped = hw in ("service", "pedestrian", "track") ; L = ls.length
        if w["bridge"]:
            p = resample(list(ls.coords), 5); y = deck_heights(p); hwid = w["w"]/2
            d = np.gradient(p, axis=0); d /= np.linalg.norm(d, axis=1, keepdims=True)+1e-9; nn = np.c_[-d[:, 1], d[:, 0]]
            a, b = np.c_[p+nn*hwid, y], np.c_[p-nn*hwid, y]; ix = np.arange(len(p)-1); ix = ix[(p[ix, 0] >= x0) & (p[ix, 0] < x0+TILE) & (p[ix, 1] >= n0) & (p[ix, 1] < n1)]
            quad = lambda A, Bb, Cc, D: np.concatenate([np.stack([A, Bb, Cc], 1), np.stack([A, Cc, D], 1)])
            if len(ix):
                up, dn = np.array([0, 0, .9]), np.array([0, 0, -1.1]); br.append((quad(b[ix], b[ix+1], a[ix+1], a[ix]), 0))
                for s0, s1 in ((a, 1), (b, -1)):
                    f = quad(s0[ix]+dn, s0[ix+1]+dn, s0[ix+1]+up, s0[ix]+up); br.append((np.concatenate([f, f[:, ::-1]]), 1))
        if ped: continue
        ta, tb = e["trim"]; sig = e["sig"]
        if L - ta - tb < 4: continue
        sub = shapely.ops.substring(ls, ta, L-tb); step = 1.0 if L < 1500 else 2
        p = resample(list(sub.coords), step); y = deck_heights(p)+.03 if w["bridge"] else ground(p[:, 0], p[:, 1]) + .165; hh = w["w"]/2
        if hw == "motorway":
            n = max(2, w["lanes"] or 4); strip(p, y, hh-1.4, .09, 1); strip(p, y, -hh+1.4, .09, 0)
            for k in range(1, n): strip(p, y, (k-n/2)*3.7, .08, 0, 3, 9)
        elif not w["one"] and hw in ("primary", "secondary", "tertiary"):
            strip(p, y, .14, .06, 1); strip(p, y, -.14, .06, 1)
            if hw != "tertiary": [strip(p, y, o, .06, 0, 3, 6) for o in (3.3, -3.3)]
            strip(p, y, hh-2.3, .05, 0); strip(p, y, -hh+2.3, .05, 0)
        elif w["one"] and hw in ("primary", "secondary"): strip(p, y, 0, .06, 0, 3, 6)
        if not hw.startswith("motorway") and not w["bridge"]:            # crosswalks + stop bars at signals / major junctions
            for end, on in enumerate(sig):
                if not on: continue
                base_p = p if end == 0 else p[::-1]
                if len(base_p) < 6: continue
                o = base_p[0]; d = base_p[3]-base_p[0]; d /= np.linalg.norm(d); nn = np.array([-d[1], d[0]])
                if not (x0 <= o[0] < x0+TILE and n0 <= o[1] < n1): continue
                def quadm(cx, half_u, half_v):
                    c4 = np.array([cx-d*half_u-nn*half_v, cx+d*half_u-nn*half_v, cx+d*half_u+nn*half_v, cx-d*half_u+nn*half_v]); yy = ground(c4[:, 0], c4[:, 1])+.165; c4 = np.c_[c4, yy]
                    mk.append(np.array([c4[[0, 1, 2]], c4[[0, 2, 3]]])); mc.append(np.zeros(2, np.uint8))
                s0 = np.arange(-hh+.7, hh-.3, 1.2)
                for s in s0: quadm(o - d*1.6 + nn*s, 1.5, .3)
                if hh > 4: quadm(o + d*1.4 + nn*(hh/2)*(1 if True else -1)*(-1 if False else 1), .22, hh/2-.4)
    arr["mark"] = q3(np.concatenate(mk)) if mk else np.zeros(0, np.int16); arr["markCol"] = cat(mc, np.uint8)
    arr["bridge"] = q3(np.concatenate([t for t, _ in br])) if br else np.zeros(0, np.int16); arr["bridgeKind"] = cat([np.full(len(t), k, np.uint8) for t, k in br], np.uint8)
    # ---- trees: canopy maxima from the lidar surface
    P = 12; r0, c0 = max(0, j*TILE-P), max(0, i*TILE-P); r1, c1 = min(H, (j+1)*TILE+P), min(W, (i+1)*TILE+P); S = np.s_[r0:r1, c0:c1]
    chm = np.nan_to_num(G["dsm"][S] - G["dem1"][S], nan=0); bad = ndi.binary_dilation(G["bid"][S] > 0, iterations=1) | G["wat1"][S]
    f = ndi.uniform_filter(G["fol"][S], 3); chm = np.where(bad | (f < .16) | (chm > 62), 0, chm); sm = ndi.gaussian_filter(chm, 1.0)
    pk = np.zeros(sm.shape, bool)
    for lo, hi, w in ((2.4, 7, 5), (7, 14, 7), (14, 70, 9)): pk |= (sm == ndi.maximum_filter(sm, w)) & (chm >= lo) & (chm < hi) & (sm > 1.3)
    rr, cc = np.nonzero(pk); X, N = cc+c0+X0+.5, N1-rr-r0-.5; hh = ndi.maximum_filter(chm, 3)[rr, cc]
    ins = (X >= x0) & (X < x0+TILE) & (N >= n0) & (N < n1); X, N, hh, rr, cc = X[ins], N[ins], hh[ins], rr[ins], cc[ins]
    # trunks belong at the kerb, not in the traffic lane
    near = [k for k in wt.query(cell) if not G["ways"][k]["bridge"] and G["ways"][k]["hw"] not in ("service", "track", "pedestrian")]; keep = np.ones(len(X), bool)
    if near and len(X):
        lt = STRtree([G["wlines"][k] for k in near]); pts = shapely.points(X, N); hit, idx = lt.query(pts, predicate="dwithin", distance=9)
        for a, b in zip(hit, idx):
            w = G["ways"][near[b]]; l = G["wlines"][near[b]]; pt = pts[a]; d = pt.distance(l); need = w["w"]/2 + 1.1
            if d >= need: continue
            if w["hw"].startswith("motorway"): keep[a] = False; continue
            o = l.interpolate(l.project(pt)); v = np.array([X[a]-o.x, N[a]-o.y]); v = v/d if d > .05 else np.array([1., 0]); X[a], N[a] = o.x+v[0]*need, o.y+v[1]*need
        rr2, cc2 = np.clip((N1-N).astype(int), 0, H-1), np.clip((X-X0).astype(int), 0, W-1); keep &= G["bid"][rr2, cc2] == 0
    X, N, hh, rr, cc = X[keep], N[keep], hh[keep], rr[keep], cc[keep]
    im = np.asarray(Image.open(CACHE / "naip" / f"{i}_{j}.png").resize((TILE, TILE), Image.BOX)).astype(np.float32); im = ndi.uniform_filter(im, (3, 3, 1))
    ic = im[np.clip((n1-N).astype(int), 0, TILE-1), np.clip((X-x0).astype(int), 0, TILE-1)] if len(X) else np.zeros((0, 3))
    rad = np.clip(.9 + hh*.27, 1.2, 7.5); rnd = np.random.default_rng(i*100+j).random(len(X)); hill = X > 1500
    kind = np.zeros(len(X), np.uint8); kind[(hh > 17) & (rnd < .55)] = 1; kind[(hh > 14) & (rnd > .62) & hill] = 2; kind[(hh > 6) & (hh <= 17) & (rnd < .10)] = 1; kind[(hh < 4)] = 3
    arr["treeP"] = np.stack([np.round((X-x0)*Q), np.round((ground(X, N)-.15)*Q), np.round((n1-N)*Q)], 1).astype(np.int16) if len(X) else np.zeros(0, np.int16)
    arr["treeS"] = np.stack([np.clip(hh*4, 0, 255), rad*20, kind], 1).astype(np.uint8); arr["treeC"] = np.clip(ic, 0, 255).astype(np.uint8)
    # ---- lidar-draped bowls (Memorial Stadium)
    bw = []
    for nm, q in G["bowls"]:
        if not (x0 <= q.centroid.x < x0+TILE and n0 <= q.centroid.y < n1): continue
        a, b, c, d = map(int, q.bounds); st = 2; xs, ns = np.arange(a-2, c+4, st), np.arange(b-2, d+4, st); XX, NN = np.meshgrid(xs, ns)
        zf = G["dsm"].copy()[N1-d-10:N1-b+10, a-10-X0:c+10-X0]; bad = ~np.isfinite(zf)
        if bad.any(): zf = zf[tuple(ndi.distance_transform_edt(bad, return_distances=False, return_indices=True))]
        zf = ndi.median_filter(zf, 3); Z = zf[np.clip(N1-NN-(N1-d-10), 0, zf.shape[0]-1), np.clip(XX-(a-10), 0, zf.shape[1]-1)]
        inq = shapely.contains_xy(q.buffer(1), XX, NN); Z = np.where(inq, Z, ground(XX, NN)-1); V = np.dstack([XX, NN, Z]).astype(float)
        ok = inq[:-1, :-1] | inq[1:, :-1] | inq[:-1, 1:] | inq[1:, 1:]; A, Bb, Cc, D = V[:-1, :-1][ok], V[:-1, 1:][ok], V[1:, 1:][ok], V[1:, :-1][ok]
        bw += [np.stack([A, Bb, Cc], 1), np.stack([A, Cc, D], 1)]
    arr["bowl"] = q3(np.concatenate(bw)) if bw else np.zeros(0, np.int16)
    pack(OUT / f"t_{i}_{j}.bin", arr, meta)
    return ij, npr, len(arr["roof"])//9, len(X), len(arr["road"])//9, len(arr["mark"])//9

# ---------------------------------------------------------------- network
def build_edges():
    ways = G["ways"]; use = {}; pos = {}
    for w in ways:
        for k, n in enumerate(w["nodes"]): use[n] = use.get(n, 0) + (2 if k in (0, len(w["nodes"])-1) else 1); pos[n] = w["pts"][k]
    big = {}; edges = []; deg = {}
    for w in ways:
        s = 0
        for k in range(1, len(w["nodes"])):
            if use[w["nodes"][k]] >= 2 or k == len(w["nodes"])-1:
                p = w["pts"][s:k+1]; ls = LineString(p)
                if ls.length > .5: edges.append(dict(way=w, line=ls, a=w["nodes"][s], b=w["nodes"][k]))
                s = k
    for e in edges:
        if e["way"]["hw"] in ("service", "pedestrian", "track"): continue
        for n in (e["a"], e["b"]): deg.setdefault(n, []).append(e["way"]["w"]/2)
    pts = [p for p in load("points") if p["tags"].get("highway") == "traffic_signals"]; junc = [n for n, d in deg.items() if len(d) >= 3]
    jt = STRtree([Point(pos[n]) for n in junc]); sig = set()
    for p in pts:
        q = Point(to_local(p["lon"], p["lat"])); k = jt.nearest(q)
        if Point(pos[junc[k]]).distance(q) < 28: sig.add(junc[k])
    for e in edges:
        f = lambda n: (max(deg[n]) + 4.2) if len(deg.get(n, [])) >= 3 else 0
        e["trim"] = (f(e["a"]), f(e["b"])); e["sig"] = (e["a"] in sig, e["b"] in sig)
    G["edges"], G["sig"], G["pos"], G["deg"] = edges, sig, pos, deg

def write_graph():
    ids, nodes = {}, []
    def nid(n):
        if n not in ids:
            ids[n] = len(nodes); x, y = G["pos"][n]; nodes.append([round(x, 1), round(-y, 1), 1 if n in G["sig"] else 0])
        return ids[n]
    names, E, L = {}, [], []
    for e in G["edges"]:
        w = e["way"]; hw = w["hw"].replace("unclassified", "residential").replace("living_street", "residential").replace("track", "service")
        if hw.endswith("_link") and hw != "motorway_link": hw = hw[:-5]
        if hw not in CLS or hw == "pedestrian" or w["drv"]: continue
        c = np.array(e["line"].coords)
        if not ((c[:, 0] > X0) & (c[:, 0] < X1) & (c[:, 1] > N0) & (c[:, 1] < N1)).all(): continue
        p = resample(c, 5 if w["bridge"] else 12) if len(c) < 3 or w["bridge"] else np.array(e["line"].segmentize(12).coords); y = deck_heights(p) if w["bridge"] else ground(p[:, 0], p[:, 1]) + .13
        fl = [v for a, b in zip(p, y) for v in (round(a[0], 1), round(float(b), 1), round(-a[1], 1))]
        E.append([nid(e["a"]), nid(e["b"]), CLS[hw], int(w["one"]), round(w["w"], 1), names.setdefault(w["name"], len(names)), fl, w["bike"], 0]); L.append(e["line"])
    # foot traffic: every shop, cafe, theatre... counts toward the street it fronts
    t4 = [i for i, e in enumerate(E) if 2 <= e[2] <= 5]; tree = STRtree([L[i] for i in t4]); quiet = {"public_bookcase", "parking", "fuel", "car_wash", "dentist", "clinic", "doctors", "veterinary", "school", "kindergarten"}
    for p in load("points") + load("buildings"):
        t = p["tags"]
        if not ("shop" in t or "amenity" in t) or t.get("amenity") in quiet or t.get("shop") in ("car_repair", "car", "tyres"): continue
        if p["type"] == "node": q = Point(to_local(p["lon"], p["lat"]))
        else:
            q = polys(p)
            if not q: continue
            q = q[0].centroid
        k = tree.nearest(q)
        if tree.geometries[k].distance(q) < 60: E[t4[k]][8] += 1
    # rail: chain ways into long runs
    runs = []
    for kind in ("rail", "subway"):
        ws = [r for r in G["rail"] if r["kind"] == kind and r["svc"] in ("", "crossover") and r["svc"] == ""]; left = list(ws)
        while left:
            w = left.pop(0); n, p, b = list(w["nodes"]), list(w["pts"]), [w["bridge"]]*len(w["pts"]); go = True
            while go:
                go = False
                for v in left:
                    vn, vp, vb = v["nodes"], v["pts"], [v["bridge"]]*len(v["pts"])
                    if vn[0] == n[-1]: n += vn[1:]; p += vp[1:]; b += vb[1:]
                    elif vn[-1] == n[-1]: n += vn[::-1][1:]; p += vp[::-1][1:]; b += vb[1:]
                    elif vn[-1] == n[0]: n = vn[:-1]+n; p = vp[:-1]+p; b = vb[:-1]+b
                    elif vn[0] == n[0]: n = vn[::-1][:-1]+n; p = vp[::-1][:-1]+p; b = vb[:-1]+b
                    else: continue
                    left.remove(v); go = True; break
            ls = LineString(p).intersection(box(X0+5, N0+5, X1-5, N1-5))
            for l in getattr(ls, "geoms", [ls]):
                if l.geom_type != "LineString" or l.length < 60: continue
                q = resample(list(l.coords), 8); br = any(b); y = deck_heights(q) + .25 if br else ndi.gaussian_filter1d(ground(q[:, 0], q[:, 1]), 2) + .35
                runs.append(dict(kind=kind, bridge=br, len=round(l.length), p=[v for a, c in zip(q, y) for v in (round(a[0], 1), round(float(c), 2), round(-a[1], 1))]))
    P = []
    for p in load("points"):
        t = p["tags"]; nm = t.get("name")
        if not nm: continue
        x, n = to_local(p["lon"], p["lat"])
        if t.get("place") in ("neighbourhood", "suburb", "quarter") or t.get("railway") == "station": P.append([nm, round(x), round(-n), t.get("place") or "station"])
    # moored boats: lidar blobs standing on marina water
    boats = []; chm = np.nan_to_num(G["dsm"], nan=0); wat = ndi.binary_erosion(G["wat1"], iterations=1)
    lab, k = ndi.label(wat & (chm > 1.2)); 
    for s, sl in enumerate(ndi.find_objects(lab)):
        rr, cc = np.nonzero(lab[sl] == s+1)
        if not 10 <= len(rr) <= 260: continue
        x = np.c_[cc, -rr].astype(float); m = x.mean(0); u, sv, vt = np.linalg.svd(x-m, full_matrices=False); L = 3.5*sv[0]/math.sqrt(len(rr)); wd = 3.5*sv[1]/math.sqrt(len(rr))
        if L < 5 or L > 26 or wd > 9 or L < 1.6*wd: continue
        d = vt[0]; boats.append([round(sl[1].start+m[0]+X0+.5, 1), round(-(N1-sl[0].start+m[1]-.5), 1), round(math.atan2(d[1], d[0]), 2), round(L, 1)])
    piers = []
    for e in load("areas"):
        if e["tags"].get("man_made") == "pier" and e["type"] == "way": 
            g = line(e["geometry"]); piers.append([[round(v, 1) for a in g for v in (a[0], -a[1])], int(g[0] == g[-1] and len(g) > 3), float(e["tags"].get("width", 2.4)) if e["tags"].get("width", "2").replace(".", "").isdigit() else 2.4])
    core = unary_union([G["campus"].buffer(20), box(-300, -900, 1300, 700)]); walks = []; ext = box(X0+5, N0+5, X1-5, N1-5)
    for kind, ls in G["routes"].items():        # kind 0: on foot, 1: bikes too. Third value: busy core
        m = line_merge(unary_union(ls)) if kind else None
        for l in (list(getattr(m, "geoms", [m])) if kind else ls):
            if l.length > 30 and ext.contains(l): walks.append([kind, int(core.contains(l)), [round(v, 1) for a in l.segmentize(15).coords for v in (a[0], -a[1])]])
    json.dump(dict(nodes=nodes, edges=E, names=list(names), rail=runs, places=P, boats=boats, piers=piers, walks=walks), (OUT / "graph.json").open("w"), separators=(",", ":"), ensure_ascii=False)
    print(f"graph nodes {len(nodes)} edges {len(E)} signals {len(G['sig'])} rail {[(r['kind'], r['len'], r['bridge']) for r in runs][:14]} boats {len(boats)} piers {len(piers)} places {len(P)}", flush=True)

# ---------------------------------------------------------------- imagery + backdrop
def grade(a):
    """NAIP is flat and hazy: lift black point, add contrast + saturation so it reads as albedo under PBR light."""
    a = a.astype(np.float32)/255; a = np.clip((a - np.array([.17, .19, .22]))/np.array([.80, .79, .78]), 0, 1)
    l = a @ np.array([.3, .59, .11], np.float32); a = l[..., None] + (a-l[..., None])*1.45; return (np.clip(a, 0, 1)**1.08*255).astype(np.uint8)
def image(ij):
    i, j = ij; a = grade(np.asarray(Image.open(CACHE / "naip" / f"{i}_{j}.png"))); im = Image.fromarray(a)
    im.save(OUT / f"a_{i}_{j}.webp", quality=80, method=4); im.resize((512, 512), Image.LANCZOS).save(OUT / f"b_{i}_{j}.webp", quality=80)
def grade_far(a):
    a = a.astype(np.float32)/255; l = a @ np.array([.3, .59, .11], np.float32); a = l[..., None] + (a-l[..., None])*.85
    return (np.clip((a-.05)/.95*np.array([.86, .93, .9]), 0, 1)*255).astype(np.uint8)
def write_outer():
    d = np.load(CACHE / "outer.npz"); dem, ext = d["dem"], d["ext"]; s = 4; k = dem.shape[0]//s
    e = dem.reshape(k, s, k, s).mean((1, 3)); e = np.where(e < 1.0, -12, e)
    im = grade_far(np.asarray(Image.open(CACHE / "outer.png"))); Image.fromarray(im).save(OUT / "outer.webp", quality=82)
    sky = []
    for b in load("skyline"):
        for q in polys(b):
            c = q.centroid; h = float(b["tags"]["height"].split()[0].rstrip("m"))
            if X0-50 < c.x < X1+50 and N0-50 < c.y < N1+50: continue
            r = np.array(q.minimum_rotated_rectangle.exterior.coords); u, v = r[1]-r[0], r[2]-r[1]
            sky.append([round(c.x), round(-c.y), round(float(np.linalg.norm(u))), round(float(np.linalg.norm(v))), round(h), round(math.atan2(u[1], u[0]), 2)])
    pack(OUT / "outer.bin", dict(h=np.round(e*8).astype(np.int16), sky=np.array(sky, np.float32)), dict(n=k, ext=ext.tolist())); print("outer", k, ext, "skyline", len(sky), flush=True)

if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True); st = sys.argv[1] if len(sys.argv) > 1 else "all"; ctx = mp.get_context("fork"); T = [(i, j) for i in range(NX) for j in range(NY)]
    if st in ("all", "images"):
        with ctx.Pool(8) as p: p.map(image, T)
        print("images done", flush=True)
    if st in ("all", "outer"): write_outer()
    if st in ("all", "tiles", "graph"):
        prepare(); build_edges(); G["wlines"] = [LineString(w["pts"]) for w in G["ways"]]; G["wtree"] = STRtree(G["wlines"]); G["ptree"] = STRtree([LineString(p) for p, _ in G["paths"]])
        if st != "tiles": write_graph()
        if st != "graph":
            tot = np.zeros(5, int)
            with ctx.Pool(8) as p:
                for r in p.imap_unordered(build_tile, T, chunksize=1): tot += r[1:]
            print("prisms, roof tris, trees, road tris, mark tris", tot, flush=True)
        json.dump(dict(x0=X0, z0=-N1, tile=TILE, nx=NX, ny=NY, gs=GS, q=Q, lat=LAT0, lon=LON0, r=R, k=K), (OUT / "meta.json").open("w"))
