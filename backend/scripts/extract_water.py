#!/usr/bin/env python3
"""Build backend/internal/geo/london-water.geojson from the local Valhalla OSM extract.

Source (gitignored): valhalla/custom_files/greater-london-latest.osm.pbf

Requires the osmium Python package. Water polygons (rivers, docks, reservoirs,
canals, Canada Water, the Lea) are kept as areas. Open waterways are buffered
into thin exclusion corridors so a nudged pin cannot sit in the channel.
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import osmium

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_PBF = ROOT / "valhalla" / "custom_files" / "greater-london-latest.osm.pbf"
OUT = ROOT / "backend" / "internal" / "geo" / "london-water.geojson"

LINE_BUFFER_M = {
    "river": 28,
    "canal": 18,
    "dock": 22,
    "stream": 12,
    "drain": 10,
}
MIN_POLYGON_M2 = 600
SIMPLIFY_M = 8


def meters_per_deg_lon(lat: float) -> float:
    return 111_320 * math.cos(math.radians(lat))


def hypot_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    kx = meters_per_deg_lon((lat1 + lat2) / 2)
    return math.hypot((lon2 - lon1) * kx, (lat2 - lat1) * 111_320)


def ring_area_m2(ring: list[list[float]]) -> float:
    if len(ring) < 4:
        return 0
    lat = sum(p[1] for p in ring) / len(ring)
    kx = meters_per_deg_lon(lat)
    area = 0.0
    for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
        area += (x1 * kx) * (y2 * 111_320) - (x2 * kx) * (y1 * 111_320)
    return abs(area) / 2


def closed(coords: list[tuple[float, float]]) -> bool:
    return len(coords) >= 4 and coords[0] == coords[-1]


def simplify(ring: list[list[float]], epsilon_m: float) -> list[list[float]]:
    if len(ring) < 5:
        return ring
    lat = ring[0][1]
    kx = meters_per_deg_lon(lat)

    def dist(p, a, b) -> float:
        ax, ay = a[0] * kx, a[1] * 111_320
        bx, by = b[0] * kx, b[1] * 111_320
        px, py = p[0] * kx, p[1] * 111_320
        dx, dy = bx - ax, by - ay
        len2 = dx * dx + dy * dy
        if len2 == 0:
            return math.hypot(px - ax, py - ay)
        t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / len2))
        return math.hypot(px - (ax + t * dx), py - (ay + t * dy))

    def rec(points: list[list[float]]) -> list[list[float]]:
        if len(points) < 3:
            return points
        end = len(points) - 1
        worst_i, worst_d = 0, 0.0
        for i in range(1, end):
            d = dist(points[i], points[0], points[end])
            if d > worst_d:
                worst_i, worst_d = i, d
        if worst_d <= epsilon_m:
            return [points[0], points[end]]
        left = rec(points[: worst_i + 1])
        right = rec(points[worst_i:])
        return left[:-1] + right

    simplified = rec(ring)
    if simplified[0] != simplified[-1]:
        simplified.append(simplified[0])
    return simplified if len(simplified) >= 4 else ring


def round_ring(ring: list[list[float]]) -> list[list[float]]:
    out = [[round(p[0], 5), round(p[1], 5)] for p in ring]
    if out[0] != out[-1]:
        out.append(out[0])
    # drop consecutive duplicates
    deduped = [out[0]]
    for p in out[1:]:
        if p != deduped[-1]:
            deduped.append(p)
    if len(deduped) >= 4 and deduped[0] != deduped[-1]:
        deduped.append(deduped[0])
    return deduped


def buffer_line(coords: list[tuple[float, float]], meters: float) -> list[list[float]] | None:
    if len(coords) < 2:
        return None
    left: list[list[float]] = []
    right: list[list[float]] = []
    for i, (lon, lat) in enumerate(coords):
        if i == 0:
            dx = coords[1][0] - lon
            dy = coords[1][1] - lat
        elif i == len(coords) - 1:
            dx = lon - coords[i - 1][0]
            dy = lat - coords[i - 1][1]
        else:
            dx = coords[i + 1][0] - coords[i - 1][0]
            dy = coords[i + 1][1] - coords[i - 1][1]
        kx = meters_per_deg_lon(lat)
        dxm, dym = dx * kx, dy * 111_320
        length = math.hypot(dxm, dym) or 1
        ox, oy = -dym / length * meters, dxm / length * meters
        left.append([lon + ox / kx, lat + oy / 111_320])
        right.append([lon - ox / kx, lat - oy / 111_320])
    ring = left + list(reversed(right))
    ring.append(ring[0])
    return ring


def stitch(parts: list[list[tuple[float, float]]]) -> list[list[list[float]]]:
    unused = [list(part) for part in parts if len(part) >= 2]
    rings: list[list[list[float]]] = []
    while unused:
        ring = unused.pop(0)
        progressed = True
        while progressed and ring[0] != ring[-1]:
            progressed = False
            for i, seg in enumerate(unused):
                if seg[0] == ring[-1]:
                    ring.extend(seg[1:])
                    unused.pop(i)
                    progressed = True
                    break
                if seg[-1] == ring[-1]:
                    ring.extend(reversed(seg[:-1]))
                    unused.pop(i)
                    progressed = True
                    break
        if ring[0] == ring[-1] and len(ring) >= 4:
            rings.append([[p[0], p[1]] for p in ring])
    return rings


def is_water_relation(tags) -> bool:  # noqa: ANN001
    return (
        tags.get("natural") == "water"
        or tags.get("waterway") == "riverbank"
        or tags.get("landuse") == "reservoir"
        or tags.get("water") not in (None, "")
    )


class CollectRelations(osmium.SimpleHandler):
    def __init__(self) -> None:
        super().__init__()
        self.way_ids: set[int] = set()
        self.members: list[list[int]] = []

    def relation(self, r) -> None:  # noqa: ANN001
        if not is_water_relation(r.tags):
            return
        refs: list[int] = []
        for m in r.members:
            if m.type == "w" and m.role in ("outer", ""):
                self.way_ids.add(m.ref)
                refs.append(m.ref)
        if refs:
            self.members.append(refs)


class Extract(osmium.SimpleHandler):
    def __init__(self, relation_way_ids: set[int]) -> None:
        super().__init__()
        self.relation_way_ids = relation_way_ids
        self.ways: dict[int, list[tuple[float, float]]] = {}
        self.way_tags: dict[int, dict[str, str]] = {}
        self.polygons: list[list[list[float]]] = []

    def way(self, w) -> None:  # noqa: ANN001
        natural = w.tags.get("natural", "")
        waterway = w.tags.get("waterway", "")
        landuse = w.tags.get("landuse", "")
        interesting = (
            natural == "water"
            or landuse == "reservoir"
            or waterway in LINE_BUFFER_M
            or waterway == "riverbank"
            or w.id in self.relation_way_ids
        )
        if not interesting:
            return
        try:
            coords = [(n.lon, n.lat) for n in w.nodes]
        except osmium.InvalidLocationError:
            return
        if len(coords) < 2:
            return
        self.ways[w.id] = coords
        self.way_tags[w.id] = {k: v for k, v in w.tags}

    def add_relations(self, members: list[list[int]]) -> None:
        for refs in members:
            parts = [self.ways[ref] for ref in refs if ref in self.ways]
            for ring in stitch(parts):
                self._keep_polygon(ring)

    def finish_ways(self) -> None:
        for wid, coords in self.ways.items():
            tags = self.way_tags.get(wid, {})
            as_lists = [[lon, lat] for lon, lat in coords]
            if closed(coords) and (
                tags.get("natural") == "water"
                or tags.get("landuse") == "reservoir"
                or tags.get("waterway") == "riverbank"
            ):
                if as_lists[0] != as_lists[-1]:
                    as_lists.append(as_lists[0])
                self._keep_polygon(as_lists)
                continue
            waterway = tags.get("waterway", "")
            if waterway in LINE_BUFFER_M and not closed(coords):
                ring = buffer_line(coords, LINE_BUFFER_M[waterway])
                if ring:
                    self._keep_polygon(ring)

    def _keep_polygon(self, ring: list[list[float]]) -> None:
        if ring_area_m2(ring) < MIN_POLYGON_M2:
            return
        simplified = round_ring(simplify(ring, SIMPLIFY_M))
        if len(simplified) >= 4 and ring_area_m2(simplified) >= MIN_POLYGON_M2:
            self.polygons.append(simplified)


def main() -> None:
    pbf = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_PBF
    if not pbf.exists():
        sys.exit(f"OSM extract not found: {pbf}")
    collected = CollectRelations()
    collected.apply_file(str(pbf))
    handler = Extract(collected.way_ids)
    handler.apply_file(str(pbf), locations=True)
    handler.add_relations(collected.members)
    handler.finish_ways()
    features = [
        {
            "type": "Feature",
            "properties": {},
            "geometry": {"type": "Polygon", "coordinates": [ring]},
        }
        for ring in handler.polygons
    ]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(
        json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":"))
    )
    print(f"wrote {len(features)} polygons to {OUT} ({OUT.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
