import Supercluster from 'supercluster';
import type { ClusterProperties, PointFeature } from 'supercluster';
import { getListingPrice } from './listingFilter';
import type { MatchedListing } from './listingFilter';
import { mapPin } from './mapPin';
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
/** Hard product invariant: never render a cluster badge for fewer than 10 listings. */
export const MIN_CLUSTER_POINTS = 10;
export const SUPERCLUSTER_MAX_ZOOM = 15;
const SUPERCLUSTER_RADIUS = 64;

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
 * Builds a progressive hierarchical Supercluster k-d tree over listings so
 * nearby pins merge cleanly into circular Roundel cluster badges and split
 * smoothly on every zoom step (10 -> 11 -> 12 -> 13 -> 14 -> 15).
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
    const pin = mapPin(m.listing);
    features.push({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [pin.lon, pin.lat],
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
    radius: SUPERCLUSTER_RADIUS,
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

/**
 * Supercluster's badge sits on the average of its members, which can fall in
 * the river. Members are already on dry pins, so the badge takes the nearest one.
 */
function clusterBadgePosition(
  index: Supercluster<LeafPointProps, ClusterAggProps>,
  clusterId: number,
  lon: number,
  lat: number
): { lon: number; lat: number } {
  let bestLon = lon;
  let bestLat = lat;
  let best = Number.POSITIVE_INFINITY;
  const stack = [clusterId];
  let seen = 0;
  while (stack.length > 0 && seen < 8000) {
    const id = stack.pop();
    if (id == null) break;
    let children: ReturnType<Supercluster<LeafPointProps, ClusterAggProps>['getChildren']>;
    try {
      children = index.getChildren(id);
    } catch {
      break;
    }
    for (const child of children) {
      seen += 1;
      const [x, y] = child.geometry.coordinates;
      if ('cluster' in child.properties && child.properties.cluster) {
        stack.push(child.properties.cluster_id);
        continue;
      }
      const d = (x - lon) * (x - lon) + (y - lat) * (y - lat);
      if (d < best) {
        best = d;
        bestLon = x;
        bestLat = y;
      }
    }
  }
  return { lon: bestLon, lat: bestLat };
}

/**
 * Pure progressive Supercluster layout (Roundel & Rail):
 * - Clusters the full matched set, so a badge's count only stays or falls as you zoom in.
 * - Clusters only form for `MIN_CLUSTER_POINTS` (10+) listings; pockets under 10 stay
 *   as individual price pills.
 * - The pin cap limits unclustered pills only. It never rebuilds the cluster index.
 */
export function computeMapMarkers(
  rankedListings: MatchedListing[],
  bounds: MapBounds | null,
  zoom: number,
  pinnedIds: Set<string>,
  supercluster: SuperclusterBundle | null,
  pinLimit: MapPinLimit = DEFAULT_MAP_PIN_LIMIT
): MapMarkerResult {
  if (rankedListings.length === 0 || !supercluster) {
    return { pills: [], clusters: [], totalInView: 0, shownCount: 0, cappedCount: 0 };
  }

  const inView: MatchedListing[] = [];
  const pinnedAll: MatchedListing[] = [];

  for (const m of rankedListings) {
    if (pinnedIds.has(m.listing.id)) pinnedAll.push(m);
    const pin = mapPin(m.listing);
    if (pointInBounds(pin.lon, pin.lat, bounds)) {
      inView.push(m);
    }
  }

  const totalInView = inView.length;
  if (totalInView === 0 && pinnedAll.length === 0) {
    return { pills: [], clusters: [], totalInView: 0, shownCount: 0, cappedCount: 0 };
  }

  const queryBBox: [number, number, number, number] = bounds
    ? [bounds.west, bounds.south, bounds.east, bounds.north]
    : [-180, -85, 180, 85];

  const rawFeatures = supercluster.index.getClusters(queryBBox, Math.floor(zoom));

  const clusters: MapCluster[] = [];
  const pills: MatchedListing[] = [];
  const seenPillIds = new Set<string>();

  for (const f of rawFeatures) {
    const [lon, lat] = f.geometry.coordinates;
    const props = f.properties as
      | (ClusterProperties & ClusterAggProps)
      | LeafPointProps;

    if ('cluster' in props && props.cluster) {
      if (props.point_count < MIN_CLUSTER_POINTS) {
        const leaves = supercluster.index.getLeaves(props.cluster_id, MIN_CLUSTER_POINTS);
        for (const leafFeature of leaves) {
          const leafProps = leafFeature.properties as LeafPointProps;
          const leaf = supercluster.byId.get(leafProps.listingId);
          if (leaf && !seenPillIds.has(leaf.listing.id)) {
            seenPillIds.add(leaf.listing.id);
            pills.push(leaf);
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

      const clusterPin = clusterBadgePosition(supercluster.index, props.cluster_id, lon, lat);
      clusters.push({
        id: `sc-${props.cluster_id}`,
        clusterId: props.cluster_id,
        lat: clusterPin.lat,
        lon: clusterPin.lon,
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
      if (leaf && !seenPillIds.has(leaf.listing.id)) {
        seenPillIds.add(leaf.listing.id);
        pills.push(leaf);
      }
    }
  }

  pills.sort(
    (a, b) =>
      (supercluster.rankById.get(a.listing.id) ?? Number.MAX_SAFE_INTEGER) -
      (supercluster.rankById.get(b.listing.id) ?? Number.MAX_SAFE_INTEGER)
  );

  const shownPills = pinLimit > 0 ? pills.slice(0, pinLimit) : pills.slice();
  const shownIds = new Set(shownPills.map((m) => m.listing.id));
  for (const m of pinnedAll) {
    if (shownIds.has(m.listing.id) || !seenPillIds.has(m.listing.id)) continue;
    shownPills.push(m);
    shownIds.add(m.listing.id);
  }

  return {
    pills: shownPills,
    clusters,
    totalInView,
    shownCount: shownPills.length,
    cappedCount: Math.max(0, pills.length - shownPills.length),
  };
}
