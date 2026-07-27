"""Merges the real, decoded freehand-stroke geometry from world_sketch.tldr
into the map maker's saved map, as "Reference" sketch_stroke paths.

Unlike import_tldr.py (which only reads plain-numeric text/rectangle shapes),
this consumes a pre-extracted JSON produced by actually running the sketch
through tldraw's own rendering engine (via a throwaway local Vite + Playwright
harness) and reading each draw shape's resolved vertices with
`editor.getShapeGeometry(shape).getVertices()`. That sidesteps tldraw's
undocumented compact binary point encoding entirely instead of guessing at it.

Run:
  python3 tools/map_maker/merge_sketch_strokes.py <extracted_strokes.json> [--scale 30]
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MAP_FILE = ROOT / "tools/map_maker/exports/current_map.json"

SRC_X_MIN = 248.0
SRC_Y_MIN = -1098.0


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("extracted_json", type=Path)
    parser.add_argument("--scale", type=float, default=30.0)
    args = parser.parse_args()

    extracted = json.loads(args.extracted_json.read_text(encoding="utf-8"))

    def to_world(tx: float, ty: float) -> tuple[float, float]:
        return (round((tx - SRC_X_MIN) / args.scale, 2), round((ty - SRC_Y_MIN) / args.scale, 2))

    model = json.loads(MAP_FILE.read_text(encoding="utf-8"))
    model["layers"]["paths"] = [
        p for p in model["layers"]["paths"] if p.get("type") != "sketch_stroke"
    ]

    count = 0
    for draw in extracted["draws"]:
        pts = [list(to_world(x, y)) for x, y in draw["points"]]
        if len(pts) < 2:
            continue
        model["layers"]["paths"].append(
            {"category": "Reference", "type": "sketch_stroke", "points": pts}
        )
        count += 1

    MAP_FILE.write_text(json.dumps(model, indent=2), encoding="utf-8")
    print(f"Merged {count} sketch strokes -> {MAP_FILE}")


if __name__ == "__main__":
    main()
