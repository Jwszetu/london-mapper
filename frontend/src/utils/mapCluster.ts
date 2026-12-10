import Supercluster from 'supercluster';
import type { ClusterProperties, PointFeature } from 'supercluster';
import { getListingPrice } from './listingFilter';
import type { MatchedListing } from './listingFilter';
import type { MapBounds } from './listingSort';

export interface MapCluster {
  id: string;
  clusterId: number;
  lat: number;
  lon: number;
  count: number;
  minPrice: number;
  maxPrice: number;
  minBandIndex: number;
  bandLabel: string;
  hasSaved: boolean;
  isShortStay: boolean;
  expansionZoom: number;
}

export interface MapMarkerResult {
  pills: MatchedListing[];
  dots: MatchedListing[];
  clusters: MapCluster[];
  totalInView: number;
  shownCount: number;
  cappedCount: number;
}

export type MapPinLimit = 50 | 100 | 200 | 500 | 0; // 0 = All

export const MAP_PIN_LIMIT_OPTIONS: { value: MapPinLimit; label: string }[] = [
  { value: 50, label: '50' },
  { value: 100, label: '100' },
  { value: 200, label: '200' },
  { value: 500, label: '500' },
  { value: 0, label: 'All' },
];

export const DEFAULT_MAP_PIN_LIMIT: MapPinLimit = 200;
export const CLUSTER_TRIGGER_COUNT = 200;
export const MIN_CLUSTER_POINTS = 10;
export const SUPERCLUSTER_MAX_ZOOM = 15;

interface LeafPointProps {
  listingId: string;
  minPrice: number;
  maxPrice: number;
  minBandIndex: number;
  bandLabel: string;
  hasSaved: boolean;
  isShortStay: boolean;
}

interface ClusterAggProps {
  minPrice: number;
  maxPrice: number;
  minBandIndex: number;
  bandLabel: string;
  hasSaved: boolean;
  isShortStay: boolean;
}

export interface SuperclusterBundle {
  index: Supercluster<LeafPointProps, ClusterAggProps>;
  byId: Map<string, MatchedListing>;
  rankById: Map<string, number>;
}

/**
 * Builds a progressive hierarchical Supercluster k-d tree over all matched listings
 * so clusters split smoothly on every integer zoom step (10 -> 11 -> 12 -> 13 -> 14 -> 15).
 * Only forms clusters when at least `MIN_CLUSTER_POINTS` (10) listings are grouped together;
 * smaller pockets are left split out as individual listings.
 */
export function buildSuperclusterIndex(
  rankedListings: MatchedListing[]
): SuperclusterBundle | null {
  if (rankedListings.length === 0) return null;

  const byId = new Map<string, MatchedListing>();
  const rankById = new Map<string, number>();
  const features: PointFeature<LeafPointProps>[] = [];

  for (let i = 0; i < rankedListings.length; i++) {
    const m = rankedListings[i];
    byId.set(m.listing.id, m);
    rankById.set(m.listing.id, i);
    const price = getListingPrice(m.listing);
    const isShortStay =
      m.listing.category === 'short_stay' || m.listing.priceUnit === 'per_night';
    features.push({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [m.listing.lon, m.listing.lat],
      },
      properties: {
        listingId: m.listing.id,
        minPrice: price,
        maxPrice: price,
        minBandIndex: m.bandIndex,
        bandLabel: m.bandLabel,
        hasSaved: Boolean(m.savedGroup),
        isShortStay,
      },
    });
  }

  const index = new Supercluster<LeafPointProps, ClusterAggProps>({
    radius: 62,
    maxZoom: SUPERCLUSTER_MAX_ZOOM,
    minPoints: MIN_CLUSTER_POINTS,
    map: (props): ClusterAggProps => ({
      minPrice: props.minPrice,
      maxPrice: props.maxPrice,
      minBandIndex: props.minBandIndex,
      bandLabel: props.bandLabel,
      hasSaved: props.hasSaved,
      isShortStay: props.isShortStay,
    }),
    reduce: (acc, props) => {
      if (props.minPrice > 0) {
        acc.minPrice = acc.minPrice > 0 ? Math.min(acc.minPrice, props.minPrice) : props.minPrice;
      }
      if (props.maxPrice > acc.maxPrice) {
        acc.maxPrice = props.maxPrice;
      }
      if (props.minBandIndex < acc.minBandIndex) {
        acc.minBandIndex = props.minBandIndex;
        acc.bandLabel = props.bandLabel;
      }
      if (props.hasSaved) acc.hasSaved = true;
      if (props.isShortStay) acc.isShortStay = true;
    },
  });

  index.load(features);
  return { index, byId, rankById };
}

function pointInBounds(lon: number, lat: number, bounds: MapBounds | null): boolean {
  if (!bounds) return true;
  return (
    lon >= bounds.west &&
    lon <= bounds.east &&
    lat >= bounds.south &&
    lat <= bounds.north
  );
}

function lonToWorldX(lon: number, scale: number): number {
  return ((lon + 180) / 360) * scale;
}

function latToWorldY(lat: number, scale: number): number {
  const sin = Math.sin((lat * Math.PI) / 180);
  const clamped = Math.max(-0.9999, Math.min(0.9999, sin));
  return (0.5 - Math.log((1 + clamped) / (1 - clamped)) / (4 * Math.PI)) * scale;
}

// Half-dimensions of a price pill marker in screen pixels for collision avoidance
const PILL_HALF_W = 36;
const PILL_HALF_H = 15;

/**
 * Airbnb-style screen-space de-overlapping:
 * Places priority listings (`pinnedIds`, then `Best Match` rank order) as full non-overlapping
 * price pills. Any lower-ranked listing whose pill would collide with an already-placed pill
 * becomes a subtle clickable GPU dot that progressively blooms into a full pill as you zoom in.
 */
function deoverlapToPillsAndDots(
  candidates: MatchedListing[],
  zoom: number,
  pinnedIds: Set<string>,
  obstacles: Array<{ lon: number; lat: number; halfW: number; halfH: number }> = []
): { pills: MatchedListing[]; dots: MatchedListing[] } {
  const scale = 256 * Math.pow(2, zoom);
  const placedBoxes: Array<{ x: number; y: number; halfW: number; halfH: number }> =
    obstacles.map((o) => ({
      x: lonToWorldX(o.lon, scale),
      y: latToWorldY(o.lat, scale),
      halfW: o.halfW,
      halfH: o.halfH,
    }));
  const pills: MatchedListing[] = [];
  const dots: MatchedListing[] = [];

  const pinnedFirst: MatchedListing[] = [];
  const rest: MatchedListing[] = [];
  for (const m of candidates) {
    if (pinnedIds.has(m.listing.id)) pinnedFirst.push(m);
    else rest.push(m);
  }

  // Always show hovered/selected items as full foreground pills
  for (const m of pinnedFirst) {
    const x = lonToWorldX(m.listing.lon, scale);
    const y = latToWorldY(m.listing.lat, scale);
    placedBoxes.push({ x, y, halfW: PILL_HALF_W, halfH: PILL_HALF_H });
    pills.push(m);
  }

  for (const m of rest) {
    const x = lonToWorldX(m.listing.lon, scale);
    const y = latToWorldY(m.listing.lat, scale);

    let collides = false;
    for (let i = 0; i < placedBoxes.length; i++) {
      const box = placedBoxes[i];
      if (
        Math.abs(x - box.x) < PILL_HALF_W + box.halfW &&
        Math.abs(y - box.y) < PILL_HALF_H + box.halfH
      ) {
        collides = true;
        break;
      }
    }

    if (!collides) {
      placedBoxes.push({ x, y, halfW: PILL_HALF_W, halfH: PILL_HALF_H });
      pills.push(m);
    } else {
      dots.push(m);
    }
  }

  return { pills, dots };
}

/**
 * Combined Airbnb-style de-overlapping (A) + Progressive Supercluster (C):
 *
 * - Under `<= 200` visible pins (default `200`, or zoomed in under `500`/`All`):
 *   Renders non-overlapping `Best Match` price pills + clickable GPU dots that progressively
 *   bloom into full price pills on every zoom notch as screen space opens up.
 * - Under `> 200` visible pins (`500` or `All` cap below street zoom 15):
 *   Uses Supercluster's hierarchical k-d tree so clusters split smoothly on every single
 *   zoom step and dissolve into Airbnb pills + dots as soon as `<= 200` listings are in view.
 */
export function computeMapMarkers(
  rankedListings: MatchedListing[],
  bounds: MapBounds | null,
  zoom: number,
  pinnedIds: Set<string>,
  supercluster: SuperclusterBundle | null,
  pinLimit: MapPinLimit = DEFAULT_MAP_PIN_LIMIT
): MapMarkerResult {
  if (rankedListings.length === 0) {
    return { pills: [], dots: [], clusters: [], totalInView: 0, shownCount: 0, cappedCount: 0 };
  }

  const inView: MatchedListing[] = [];
  const pinnedAll: MatchedListing[] = [];

  for (const m of rankedListings) {
    if (pinnedIds.has(m.listing.id)) pinnedAll.push(m);
    if (pointInBounds(m.listing.lon, m.listing.lat, bounds)) {
      inView.push(m);
    }
  }

  const totalInView = inView.length;
  if (totalInView === 0 && pinnedAll.length === 0) {
    return { pills: [], dots: [], clusters: [], totalInView: 0, shownCount: 0, cappedCount: 0 };
  }

  const effectiveLimit = pinLimit > 0 ? pinLimit : inView.length;
  const shownInView = Math.min(totalInView, effectiveLimit);

  // Mode A: Airbnb-style non-overlapping price pills + blooming GPU dots
  if (
    shownInView <= CLUSTER_TRIGGER_COUNT ||
    zoom >= SUPERCLUSTER_MAX_ZOOM ||
    !supercluster ||
    !bounds
  ) {
    const topInView = inView.slice(0, effectiveLimit);
    const topIds = new Set(topInView.map((m) => m.listing.id));
    const extraPinned = pinnedAll.filter((m) => !topIds.has(m.listing.id));
    const { pills, dots } = deoverlapToPillsAndDots(
      [...topInView, ...extraPinned],
      zoom,
      pinnedIds
    );

    return {
      pills,
      dots,
      clusters: [],
      totalInView,
      shownCount: topInView.length,
      cappedCount: Math.max(0, totalInView - topInView.length),
    };
  }

  // Mode C: Progressive hierarchical Supercluster (> 200 visible pins)
  const rawFeatures = supercluster.index.getClusters(
    [bounds.west, bounds.south, bounds.east, bounds.north],
    Math.floor(zoom)
  );

  const clusters: MapCluster[] = [];
  const leafListings: MatchedListing[] = [];
  const seenLeafIds = new Set<string>();

  for (const f of rawFeatures) {
    const [lon, lat] = f.geometry.coordinates;
    const props = f.properties as
      | (ClusterProperties & ClusterAggProps)
      | LeafPointProps;

    if ('cluster' in props && props.cluster) {
      // Never render a cluster smaller than MIN_CLUSTER_POINTS — split it into individual pins
      if (props.point_count < MIN_CLUSTER_POINTS) {
        const leaves = supercluster.index.getLeaves(props.cluster_id, MIN_CLUSTER_POINTS);
        for (const leafFeature of leaves) {
          const leafProps = leafFeature.properties as LeafPointProps;
          const leaf = supercluster.byId.get(leafProps.listingId);
          if (leaf && !seenLeafIds.has(leaf.listing.id)) {
            seenLeafIds.add(leaf.listing.id);
            leafListings.push(leaf);
          }
        }
        continue;
      }

      let expansionZoom = Math.min(SUPERCLUSTER_MAX_ZOOM, Math.floor(zoom) + 2);
      try {
        expansionZoom = Math.min(
          SUPERCLUSTER_MAX_ZOOM + 0.5,
          supercluster.index.getClusterExpansionZoom(props.cluster_id)
        );
      } catch {
        // Fallback zoom if cluster_id unavailable
      }

      clusters.push({
        id: `sc-${props.cluster_id}`,
        clusterId: props.cluster_id,
        lat,
        lon,
        count: props.point_count,
        minPrice: props.minPrice ?? 0,
        maxPrice: props.maxPrice ?? 0,
        minBandIndex: props.minBandIndex ?? 0,
        bandLabel: props.bandLabel ?? '',
        hasSaved: Boolean(props.hasSaved),
        isShortStay: Boolean(props.isShortStay),
        expansionZoom,
      });
    } else {
      const leaf = supercluster.byId.get((props as LeafPointProps).listingId);
      if (leaf && !seenLeafIds.has(leaf.listing.id)) {
        seenLeafIds.add(leaf.listing.id);
        leafListings.push(leaf);
      }
    }
  }

  for (const m of pinnedAll) {
    if (!seenLeafIds.has(m.listing.id)) {
      seenLeafIds.add(m.listing.id);
      leafListings.push(m);
    }
  }

  // Keep Best Match / active sort order so top-ranked listings win full price pills
  leafListings.sort(
    (a, b) =>
      (supercluster.rankById.get(a.listing.id) ?? Number.MAX_SAFE_INTEGER) -
      (supercluster.rankById.get(b.listing.id) ?? Number.MAX_SAFE_INTEGER)
  );

  // Reserve cluster badge footprints so price pills never collide on top of a cluster
  const clusterObstacles = clusters.map((c) => {
    const r = c.count >= 100 ? 22 : c.count >= 30 ? 20 : 18;
    return { lon: c.lon, lat: c.lat, halfW: r, halfH: r };
  });

  const { pills, dots } = deoverlapToPillsAndDots(
    leafListings,
    zoom,
    pinnedIds,
    clusterObstacles
  );

  return {
    pills,
    dots,
    clusters,
    totalInView,
    shownCount: totalInView,
    cappedCount: 0,
  };
}
