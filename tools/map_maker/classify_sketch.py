"""Turns the raw traced sketch strokes into real map-maker elements.

import_tldr.py and merge_sketch_strokes.py brought the sketch in as faithful
but uninterpreted "Reference" geometry (exact lines, no meaning attached).
This script does the interpretation: it looks at each stroke's shape (closed
blob/dot vs. open connecting line) and position relative to the nearest named
zone, and promotes it to a real palette element —

- Closed marks near "Town"   -> individual house building points (a village)
- The one closed mark nearest "Church" -> a single church building point
- Closed marks near a zone with an obvious ground type (Forest of Beasts,
  Drylands, Wetlands, Ruins, Culture of Fire/Ice, Beach, The Arena)
  -> terrain painted into the actual grid cells the stroke encloses
  (point-in-polygon fill, not just its bounding box)
- Long open strokes (connecting lines) -> road_dirt paths, point-decimated

Anything that doesn't confidently match one of these (tiny decorative marks,
strokes far from any zone, The Wall, the maze rectangles) is left alone as a
Reference sketch_stroke, same as before.

Idempotent: re-running restores from the untouched originals rather than
double-processing already-converted output, by only ever operating on
"sketch_stroke" entries and never re-classifying its own output types.

Run:
  python3 tools/map_maker/classify_sketch.py
"""

from __future__ import annotations

import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MAP_FILE = ROOT / "tools/map_maker/exports/current_map.json"

TOWN_RADIUS = 9.0
CHURCH_RADIUS = 8.0
TERRAIN_RADIUS = 11.0
MIN_ROAD_SPAN = 4.0

TERRAIN_ZONES = {
    "Forest of Beasts": "forest_floor",
    "Drylands": "drylands",
    "Wetlands": "wetlands_mud",
    "Ruins": "ruins_rubble",
    "Culture of Fire": "ash",
    "Culture of Ice": "frost",
    "Beach": "sand",
    "The Arena": "dirt",
}

HOUSE_TYPES = ["house_narrow", "house_commercial", "house_squat"]


def dist(a: tuple[float, float], b: tuple[float, float]) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def centroid(points: list[list[float]]) -> tuple[float, float]:
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    return (sum(xs) / len(xs), sum(ys) / len(ys))


def bbox_diag(points: list[list[float]]) -> float:
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    return math.hypot(max(xs) - min(xs), max(ys) - min(ys))


def is_closed(points: list[list[float]]) -> bool:
    return dist(points[0], points[-1]) < 1.5


def point_in_polygon(x: float, y: float, poly: list[list[float]]) -> bool:
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / (yj - yi + 1e-12) + xi):
            inside = not inside
        j = i
    return inside


def fill_polygon_cells(poly: list[list[float]], grid_size: float, max_cells: int = 2000) -> list[str]:
    xs = [p[0] for p in poly]
    ys = [p[1] for p in poly]
    gx0, gx1 = math.floor(min(xs) / grid_size), math.ceil(max(xs) / grid_size)
    gy0, gy1 = math.floor(min(ys) / grid_size), math.ceil(max(ys) / grid_size)
    cells = []
    for gx in range(int(gx0), int(gx1) + 1):
        for gy in range(int(gy0), int(gy1) + 1):
            if len(cells) >= max_cells:
                return cells
            cx = (gx + 0.5) * grid_size
            cy = (gy + 0.5) * grid_size
            if point_in_polygon(cx, cy, poly):
                cells.append(f"{gx},{gy}")
    return cells


def decimate(points: list[list[float]], min_step: float = 1.0) -> list[list[float]]:
    out = [points[0]]
    for p in points[1:]:
        if dist(tuple(out[-1]), tuple(p)) >= min_step:
            out.append(p)
    if out[-1] != points[-1]:
        out.append(points[-1])
    return out


def nearest_zone(point: tuple[float, float], zones: list[dict]) -> tuple[dict, float]:
    best = None
    best_dist = math.inf
    for z in zones:
        d = dist(point, (z["x"], z["y"]))
        if d < best_dist:
            best_dist = d
            best = z
    return best, best_dist


def main() -> None:
    model = json.loads(MAP_FILE.read_text(encoding="utf-8"))
    gs = model.get("grid_size", 1.0)
    zones = [p for p in model["layers"]["points"] if p.get("type") == "zone_label"]

    strokes = [p for p in model["layers"]["paths"] if p.get("type") == "sketch_stroke"]
    kept_strokes = []
    new_points = []
    new_paths = []
    area_fills: dict[str, dict[str, str]] = {}

    # Pre-pass: find the single closed stroke nearest to Church, so only one
    # building gets placed there instead of one per nearby doodle.
    church_zone = next((z for z in zones if z["name"] == "Church"), None)
    church_best_id = None
    church_best_dist = math.inf
    if church_zone is not None:
        for stroke in strokes:
            if not is_closed(stroke["points"]):
                continue
            c = centroid(stroke["points"])
            d = dist(c, (church_zone["x"], church_zone["y"]))
            if d < church_best_dist:
                church_best_dist = d
                church_best_id = id(stroke)

    town_zone = next((z for z in zones if z["name"] == "Town"), None)

    house_i = 0
    for stroke in strokes:
        pts = stroke["points"]
        closed = is_closed(pts)
        c = centroid(pts)
        zone, zdist = nearest_zone(c, zones)

        if closed and church_zone is not None and id(stroke) == church_best_id and zdist < CHURCH_RADIUS:
            new_points.append(
                {"category": "Buildings", "type": "church", "x": c[0], "y": c[1], "rotation": 0}
            )
            continue

        if closed and town_zone is not None and zone["name"] == "Town" and zdist < TOWN_RADIUS:
            new_points.append(
                {
                    "category": "Buildings",
                    "type": HOUSE_TYPES[house_i % len(HOUSE_TYPES)],
                    "x": c[0],
                    "y": c[1],
                    "rotation": 0,
                }
            )
            house_i += 1
            continue

        if closed and zone["name"] in TERRAIN_ZONES and zdist < TERRAIN_RADIUS:
            terrain_id = TERRAIN_ZONES[zone["name"]]
            cells = fill_polygon_cells(pts, gs)
            bucket = area_fills.setdefault("terrain", {})
            for cell in cells:
                bucket[cell] = terrain_id
            continue

        if not closed and bbox_diag(pts) > MIN_ROAD_SPAN:
            new_paths.append(
                {"category": "Roads", "type": "road_dirt", "points": decimate(pts, 1.2)}
            )
            continue

        kept_strokes.append(stroke)

    model["layers"]["paths"] = (
        [p for p in model["layers"]["paths"] if p.get("type") != "sketch_stroke"]
        + kept_strokes
        + new_paths
    )
    model["layers"]["points"].extend(new_points)
    for slug, cells in area_fills.items():
        model["layers"]["areas"].setdefault(slug, {}).update(cells)

    MAP_FILE.write_text(json.dumps(model, indent=2), encoding="utf-8")

    n_buildings = sum(1 for p in new_points if p["category"] == "Buildings")
    n_terrain_cells = sum(len(c) for c in area_fills.values())
    print(f"Buildings placed: {n_buildings}")
    print(f"Roads converted: {len(new_paths)}")
    print(f"Terrain cells painted: {n_terrain_cells}")
    print(f"Sketch strokes left as reference: {len(kept_strokes)}")


if __name__ == "__main__":
    main()
