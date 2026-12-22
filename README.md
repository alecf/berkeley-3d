# Berkeley in miniature

A living 3D model of Berkeley, California (8 × 6 km, Bay to ridgeline) in Three.js.

```sh
npm install
npm run dev        # http://localhost:5188
```

| What you see | Where it comes from |
| --- | --- |
| Streets, sidewalks, crosswalks, signals, rail, building footprints and names | OpenStreetMap (Geofabrik extract) |
| Building heights, tiers and roof pitch, 187,782 trees, stadium bowl, moored boats | USGS 3DEP lidar, 2021 |
| Terrain | USGS 3DEP elevation (Bay Area backdrop: Terrarium tiles) |
| Ground and roof colour | USDA NAIP aerials (backdrop: USGS imagery) |
| Sun, moon, stars, haze | `@takram/three-atmosphere`, for Berkeley's true position and date |
| Tree models | `@dgreenheck/ez-tree`, baked to impostors at a distance |
| Facades, asphalt, concrete, shingles, water | Painted on canvas at load, with derived normal and roughness maps |

**Invented, not surveyed:** facade styles and wall colours (chosen by building type), traffic, pedestrians, parked cars, street-light positions and signal timing. The Campanile, Sather Gate and the bridges are simplified hand-built models.

## Commands

- `node scripts/shots.mjs [dir] [view ...]` renders named views; `node scripts/check.mjs` runs behaviour checks. Both need the dev server and Google Chrome.
- `uv run scripts/fetch_data.py`, then `uv run scripts/build_data.py`, rebuilds `public/data` (about 1 GB of downloads into `.cache`). `public/data/stars.bin` is copied from `@takram/three-atmosphere/assets`.

three is held at 0.187 because stable `postprocessing` 6.39 does not yet accept 0.188.

Map data © OpenStreetMap contributors, ODbL. USGS and USDA data are public domain.
