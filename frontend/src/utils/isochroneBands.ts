import { difference, featureCollection, polygon, union } from '@turf/turf';
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type { IsochroneBandProperties } from '../types/transit';

export interface BandColorSpec {
  rgba: [number, number, number, number];
  stroke: [number, number, number, number];
  cssFill: string;
  cssBorder: string;
}

// Single source of truth for map fill + legend swatches (Swiss Transit harmonised ramp)
export const BAND_PALETTE: BandColorSpec[] = [
  {
    rgba: [0, 102, 94, 82],     // 0–10m: deep pine teal
    stroke: [0, 102, 94, 175],
    cssFill: 'rgba(0, 102, 94, 0.28)',
    cssBorder: 'rgb(0, 102, 94)',
  },
  {
    rgba: [43, 138, 110, 78],   // 10–20m: sage emerald
    stroke: [43, 138, 110, 165],
    cssFill: 'rgba(43, 138, 110, 0.26)',
    cssBorder: 'rgb(43, 138, 110)',
  },
  {
    rgba: [217, 138, 28, 76],   // 20–30m: ochre amber
    stroke: [194, 118, 16, 165],
    cssFill: 'rgba(217, 138, 28, 0.26)',
    cssBorder: 'rgb(194, 118, 16)',
  },
  {
    rgba: [204, 82, 51, 74],    // 30–40m: terracotta
    stroke: [184, 67, 38, 160],
    cssFill: 'rgba(204, 82, 51, 0.25)',
    cssBorder: 'rgb(184, 67, 38)',
  },
  {
    rgba: [184, 59, 94, 72],    // 40–50m: crimson rose
    stroke: [160, 44, 78, 155],
    cssFill: 'rgba(184, 59, 94, 0.24)',
    cssBorder: 'rgb(160, 44, 78)',
  },
  {
    rgba: [92, 75, 153, 72],    // 50–60m: slate violet
    stroke: [76, 61, 133, 155],
    cssFill: 'rgba(92, 75, 153, 0.24)',
    cssBorder: 'rgb(76, 61, 133)',
  },
  {
    rgba: [63, 81, 153, 70],    // 60–70m: deep indigo
    stroke: [48, 65, 132, 150],
    cssFill: 'rgba(63, 81, 153, 0.23)',
    cssBorder: 'rgb(48, 65, 132)',
  },
  {
    rgba: [93, 109, 126, 68],   // 70+m: cool slate
    stroke: [72, 87, 102, 145],
    cssFill: 'rgba(93, 109, 126, 0.22)',
    cssBorder: 'rgb(72, 87, 102)',
  },
];

function explodeToPolygons(feat: Feature<Polygon | MultiPolygon>): Array<Feature<Polygon>> {
  if (feat.geometry.type === 'Polygon') {
    return feat.geometry.coordinates.length > 0 ? [polygon(feat.geometry.coordinates)] : [];
  }
  const out: Array<Feature<Polygon>> = [];
  for (const coords of feat.geometry.coordinates) {
    if (coords.length > 0 && coords[0].length >= 4) {
      out.push(polygon(coords));
    }
  }
  return out;
}

function safeUnionAll(polys: Array<Feature<Polygon>>): Feature<Polygon | MultiPolygon> | null {
  if (polys.length === 0) return null;
  if (polys.length === 1) return polys[0];

  // Try batch union first (fast in Turf v7); fall back to incremental union if any ring is degenerate
  try {
    const merged = union(featureCollection(polys));
    if (merged) return merged;
  } catch {
    // fallback below
  }

  let acc: Feature<Polygon | MultiPolygon> = polys[0];
  for (let i = 1; i < polys.length; i += 1) {
    try {
      const next = union(featureCollection([acc, polys[i]]));
      if (next) acc = next;
    } catch {
      // Skip malformed individual polygon
    }
  }
  return acc;
}

/**
 * Dissolves overlapping station polygons within each time band AND subtracts
 * inner bands from outer bands so every pixel belongs to at most ONE color ring
 * (eliminating additive alpha darkening).
 */
export function dissolveDisjointBands(
  fc: FeatureCollection<Polygon | MultiPolygon, IsochroneBandProperties>
): FeatureCollection<Polygon | MultiPolygon, IsochroneBandProperties> {
  if (!fc.features || fc.features.length === 0) {
    return { type: 'FeatureCollection', features: [] };
  }

  // Sort innermost (0-10m) -> outermost
  const sorted = [...fc.features].sort(
    (a, b) => a.properties.bandIndex - b.properties.bandIndex
  );

  const disjointFeatures: Array<Feature<Polygon | MultiPolygon, IsochroneBandProperties>> = [];
  let cumulativeInner: Feature<Polygon | MultiPolygon> | null = null;

  for (const feat of sorted) {
    const dissolved = safeUnionAll(explodeToPolygons(feat));
    if (!dissolved) continue;

    let ringGeom: Feature<Polygon | MultiPolygon> | null = dissolved;
    if (cumulativeInner) {
      try {
        ringGeom = difference(featureCollection([dissolved, cumulativeInner]));
      } catch {
        ringGeom = dissolved;
      }
    }

    // Update cumulative inner mask so the next outer band doesn't overlap this one
    if (!cumulativeInner) {
      cumulativeInner = dissolved;
    } else {
      try {
        const combined: Feature<Polygon | MultiPolygon> | null = union(
          featureCollection([cumulativeInner, dissolved])
        );
        if (combined) cumulativeInner = combined;
      } catch {
        cumulativeInner = dissolved;
      }
    }

    if (ringGeom) {
      disjointFeatures.push({
        type: 'Feature',
        geometry: ringGeom.geometry,
        properties: feat.properties,
      });
    }
  }

  return {
    type: 'FeatureCollection',
    features: disjointFeatures,
  };
}
