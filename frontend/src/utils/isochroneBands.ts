import { difference, featureCollection, polygon, union } from '@turf/turf';
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type { IsochroneBandProperties } from '../types/transit';

export interface BandColorSpec {
  rgba: [number, number, number, number];
  stroke: [number, number, number, number];
  cssFill: string;
  cssBorder: string;
}

// Single source of truth for map fill + legend swatches (non-additive, uniform ~32% alpha)
export const BAND_PALETTE: BandColorSpec[] = [
  {
    rgba: [15, 118, 110, 88],   // 0–10m: deep teal
    stroke: [15, 118, 110, 175],
    cssFill: 'rgba(15, 118, 110, 0.35)',
    cssBorder: 'rgb(15, 118, 110)',
  },
  {
    rgba: [16, 185, 129, 82],   // 10–20m: emerald
    stroke: [16, 185, 129, 165],
    cssFill: 'rgba(16, 185, 129, 0.32)',
    cssBorder: 'rgb(16, 185, 129)',
  },
  {
    rgba: [245, 158, 11, 82],   // 20–30m: amber
    stroke: [217, 119, 6, 165],
    cssFill: 'rgba(245, 158, 11, 0.32)',
    cssBorder: 'rgb(217, 119, 6)',
  },
  {
    rgba: [249, 115, 22, 82],   // 30–40m: orange
    stroke: [234, 88, 12, 165],
    cssFill: 'rgba(249, 115, 22, 0.32)',
    cssBorder: 'rgb(234, 88, 12)',
  },
  {
    rgba: [239, 68, 68, 78],    // 40–50m: coral/red
    stroke: [220, 38, 38, 160],
    cssFill: 'rgba(239, 68, 68, 0.31)',
    cssBorder: 'rgb(220, 38, 38)',
  },
  {
    rgba: [139, 92, 246, 78],   // 50–60m: violet
    stroke: [124, 58, 237, 160],
    cssFill: 'rgba(139, 92, 246, 0.31)',
    cssBorder: 'rgb(124, 58, 237)',
  },
  {
    rgba: [99, 102, 241, 74],   // 60–70m: indigo
    stroke: [79, 70, 229, 155],
    cssFill: 'rgba(99, 102, 241, 0.29)',
    cssBorder: 'rgb(79, 70, 229)',
  },
  {
    rgba: [100, 116, 139, 72],  // 70+m: slate
    stroke: [71, 85, 105, 150],
    cssFill: 'rgba(100, 116, 139, 0.28)',
    cssBorder: 'rgb(71, 85, 105)',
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
