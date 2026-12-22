"""Shared projection + extent. Local frame: metres east (x) / north (n) of downtown Berkeley.
Web-Mercator scaled by cos(lat0), so it is conformal and lines up with every tile/raster source."""
import math, pathlib
LAT0, LON0 = 37.8715, -122.2730
R = 6378137.0
K = math.cos(math.radians(LAT0))
MX0 = R * math.radians(LON0)
MY0 = R * math.log(math.tan(math.pi / 4 + math.radians(LAT0) / 2))
X0, X1, N0, N1 = -4600, 3400, -2800, 3200   # local extent, metres
TILE = 1000
CACHE = pathlib.Path(__file__).resolve().parent.parent / ".cache"
OUT = pathlib.Path(__file__).resolve().parent.parent / "public" / "data"

def to_local(lon, lat):
    mx = R * math.radians(lon)
    my = R * math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))
    return (mx - MX0) * K, (my - MY0) * K

def merc(x, n):
    return x / K + MX0, n / K + MY0

def lonlat(x, n):
    mx, my = merc(x, n)
    return math.degrees(mx / R), math.degrees(2 * math.atan(math.exp(my / R)) - math.pi / 2)
