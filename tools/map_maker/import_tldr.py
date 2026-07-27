"""One-off importer: pulls the exact zone-label positions (and rough region
boxes) out of story/world_sketch.tldr and merges them into the map maker's
saved map as reference Marker points and Reference path outlines.

The tldr file also contains 204 freehand pen strokes. Those use tldraw's
internal compact path encoding for point data (not a plain point list) and
are deliberately NOT decoded here — reconstructing them without tldraw's own
decoder would be guesswork. Only the plain-numeric text and rectangle shapes
(the zone labels and their positions) are extracted, since those are the
only part of the sketch that can be recovered exactly.

Merges into the existing exports/current_map.json rather than overwriting it,
so anything already painted in the browser is kept.

Run:
  python3 tools/map_maker/import_tldr.py [--scale 30]
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TLDR_PATH = ROOT / "story/world_sketch.tldr"
MAP_FILE = ROOT / "tools/map_maker/exports/current_map.json"

# Same reference origin journal_map.gd already uses for this file.
SRC_X_MIN = 248.0
SRC_Y_MIN = -1098.0


def extract_text(shape: dict) -> str:
    text = ""

    def walk(node: dict) -> None:
        nonlocal text
        if not isinstance(node, dict):
            return
        if node.get("type") == "text" and "text" in node:
            text += node["text"]
        for child in node.get("content", []):
            walk(child)

    walk(shape.get("props", {}).get("richText", {}))
    return text.strip()


def rectangle_corners(x: float, y: float, w: float, h: float, rotation: float) -> list[tuple[float, float]]:
    """Local-space rectangle corners, rotated about the shape's own center."""
    cx, cy = w / 2.0, h / 2.0
    cos_r, sin_r = math.cos(rotation), math.sin(rotation)
    corners = []
    for lx, ly in [(0, 0), (w, 0), (w, h), (0, h), (0, 0)]:
        dx, dy = lx - cx, ly - cy
        rx = dx * cos_r - dy * sin_r
        ry = dx * sin_r + dy * cos_r
        corners.append((x + cx + rx, y + cy + ry))
    return corners


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--scale", type=float, default=30.0, help="tldr sketch units per map-maker meter"
    )
    args = parser.parse_args()

    data = json.loads(TLDR_PATH.read_text(encoding="utf-8"))
    records = data["records"]

    def to_world(tx: float, ty: float) -> tuple[float, float]:
        return ((tx - SRC_X_MIN) / args.scale, (ty - SRC_Y_MIN) / args.scale)

    if MAP_FILE.exists():
        model = json.loads(MAP_FILE.read_text(encoding="utf-8"))
    else:
        model = {}
    model.setdefault("version", 1)
    model.setdefault("grid_size", 1.0)
    model.setdefault("layers", {})
    model["layers"].setdefault("areas", {})
    model["layers"].setdefault("paths", [])
    model["layers"].setdefault("points", [])

    # Drop any previously-imported zone labels / region outlines so re-running
    # this script is idempotent instead of duplicating points on every run.
    model["layers"]["points"] = [
        p for p in model["layers"]["points"] if p.get("type") != "zone_label"
    ]
    model["layers"]["paths"] = [
        p for p in model["layers"]["paths"] if p.get("type") != "region_outline"
    ]

    zone_count = 0
    for r in records:
        if r.get("typeName") == "shape" and r.get("type") == "text":
            label = extract_text(r)
            if not label:
                continue
            wx, wy = to_world(r["x"], r["y"])
            model["layers"]["points"].append(
                {
                    "category": "Markers",
                    "type": "zone_label",
                    "name": label,
                    "x": round(wx, 2),
                    "y": round(wy, 2),
                    "rotation": 0,
                }
            )
            zone_count += 1

    region_count = 0
    for r in records:
        if (
            r.get("typeName") == "shape"
            and r.get("type") == "geo"
            and r.get("props", {}).get("geo") == "rectangle"
        ):
            props = r["props"]
            corners = rectangle_corners(
                r["x"], r["y"], props["w"], props["h"], r.get("rotation", 0.0)
            )
            world_points = [list(to_world(cx, cy)) for cx, cy in corners]
            world_points = [[round(x, 2), round(y, 2)] for x, y in world_points]
            model["layers"]["paths"].append(
                {
                    "category": "Reference",
                    "type": "region_outline",
                    "points": world_points,
                }
            )
            region_count += 1

    MAP_FILE.parent.mkdir(parents=True, exist_ok=True)
    MAP_FILE.write_text(json.dumps(model, indent=2), encoding="utf-8")
    print(f"Imported {zone_count} zone labels and {region_count} region outlines -> {MAP_FILE}")
    print(f"Scale: 1 map-maker meter = {args.scale} tldr sketch units")


if __name__ == "__main__":
    main()
