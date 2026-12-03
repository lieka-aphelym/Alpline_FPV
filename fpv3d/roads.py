"""Roads and paths for the flat maps: OpenStreetMap ways, sorted into four kinds and kept as plain lines.

Asked for after the field test of 29 Nov 2026: on a map with only contours, a road or a path is often the quickest way
to tell where one stands. They are drawn without a legend, like on any paper map:
    major   motorways down to secondary roads
    road    smaller roads, streets, service roads
    track   farm and forest tracks
    path    footpaths, bridleways, cycle paths, steps

The area plus up to 2 km around it is asked for (the flat map shows the surroundings too), in one Overpass query
cached for 30 days like the buildings. The result, scenes/<name>/roads.json, is
    {"items": [{"k": "<kind>", "p": [[x, y], ...]}, ...]}  in local metres (x east, y north from the south-west corner).
"""
from __future__ import annotations

import hashlib
import json
import time
from pathlib import Path

import numpy as np

from .buildings import MAX_AGE_S, _overpass, log
from .geo import Grid, project
from .safefile import write_atomic

KINDS = {
    "major": {"motorway", "trunk", "primary", "secondary", "motorway_link", "trunk_link", "primary_link", "secondary_link"},
    "road": {"tertiary", "tertiary_link", "unclassified", "residential", "living_street", "service", "road", "pedestrian"},
    "track": {"track"},
    "path": {"path", "footway", "bridleway", "cycleway", "steps"},
}
KIND_OF = {v: k for k, vs in KINDS.items() for v in vs}
AROUND_M = 2000.0


def roads_box(grid: Grid) -> Grid:
    """The area and up to 2 km around it (less for a small area: as wide as the area itself)."""
    span = max(grid.max_e - grid.min_e, grid.max_n - grid.min_n)
    m = min(AROUND_M, max(500.0, span))
    return Grid(grid.min_e - m, grid.min_n - m, grid.max_e + m, grid.max_n + m, grid.res, grid.crs)


def fetch_osm_roads(box: Grid, cache: Path, refresh=False) -> dict:
    """Overpass JSON with every highway way in the box (cached 30 days)."""
    lo1, la1, lo2, la2 = box.wgs84_bbox()
    key = hashlib.sha1(f"roads {la1:.5f},{lo1:.5f},{la2:.5f},{lo2:.5f}".encode()).hexdigest()[:16]
    f = cache / "roads" / f"osm_{key}.json"
    if f.exists() and not refresh and time.time() - f.stat().st_mtime < MAX_AGE_S:
        return json.loads(f.read_text(encoding="utf-8"))
    kinds = "|".join(sorted(KIND_OF))
    q = f'[out:json][timeout:120];way["highway"~"^({kinds})$"]({la1},{lo1},{la2},{lo2});out geom;'
    try:
        data = _overpass(q, "roads", tries=2, timeout=90, max_wait=10)
    except Exception:
        if f.exists():                      # offline: an older copy is better than nothing
            return json.loads(f.read_text(encoding="utf-8"))
        raise
    f.parent.mkdir(parents=True, exist_ok=True)
    write_atomic(f, json.dumps(data))
    return data


def build_roads(grid: Grid, cache: Path, refresh=False) -> list:
    """[{k, p}] lines in the scene's local metres, inside the roads box, rounded to half a metre."""
    box = roads_box(grid)
    data = fetch_osm_roads(box, cache, refresh)
    x0, y0, x1, y1 = box.min_e - grid.min_e, box.min_n - grid.min_n, box.max_e - grid.min_e, box.max_n - grid.min_n
    out = []
    for el in data.get("elements", []):
        kind = KIND_OF.get((el.get("tags") or {}).get("highway"))
        geom = el.get("geometry") or []
        if kind is None or len(geom) < 2 or (el.get("tags") or {}).get("tunnel") in ("yes", "building_passage"):
            continue
        e, n = project(np.array([p["lat"] for p in geom]), np.array([p["lon"] for p in geom]), grid.crs)
        x, y = np.asarray(e) - grid.min_e, np.asarray(n) - grid.min_n
        if x.max() < x0 or y.max() < y0 or x.min() > x1 or y.min() > y1:
            continue
        pts = np.round(np.stack([x, y], 1) * 2) / 2
        out.append(dict(k=kind, p=pts.tolist()))
    return out


def write_scene_roads(out_dir: Path, grid: Grid, cache: Path, refresh=False) -> dict:
    """roads.json in the scene folder; the scene.json entry, or an `error` entry when OpenStreetMap could not be
    reached (the map is drawn without roads then)."""
    t0 = time.time()
    try:
        items = build_roads(grid, cache, refresh)
    except Exception as ex:  # noqa: BLE001 - roads are a nice-to-have: never fail a build for them
        log(f"[roads] OpenStreetMap unavailable ({ex}) - no roads this time")
        return dict(count=0, error=str(ex)[:200], when=time.strftime("%Y-%m-%d %H:%M"))
    write_atomic(out_dir / "roads.json", json.dumps(dict(items=items), separators=(",", ":")))
    log(f"[roads] {len(items)} roads and paths from OpenStreetMap ({time.time() - t0:.1f}s)")
    return dict(file="roads.json", count=len(items), source="OpenStreetMap")
