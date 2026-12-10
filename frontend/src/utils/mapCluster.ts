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
export const MIN_CLUSTER_POINTS = 10;
export const SUPERCLUSTER_MAX_ZOOM = 15;
const SUPERCLUSTER_RADIUS = 56;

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
 * Pure progressive Supercluster layout (Roundel & Rail):
 * - Respects the user's `pinLimit` cap within the unobstructed viewport (`50/100/200/500/All`).
 * - Clusters overlapping pins into circular Underground Blue badges that split on every zoom step.
 * - Renders every unclustered leaf (and any hovered/selected listing) as a stadium price pill.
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
    if (pointInBounds(m.listing.lon, m.listing.lat, bounds)) {
      inView.push(m);
    }
  }

  const totalInView = inView.length;
  if (totalInView === 0 && pinnedAll.length === 0) {
    return { pills: [], clusters: [], totalInView: 0, shownCount: 0, cappedCount: 0 };
  }

  const isCapped = pinLimit > 0 && totalInView > pinLimit;
  const shownCount = isCapped ? pinLimit : totalInView;
  const cappedCount = Math.max(0, totalInView - shownCount);

  let activeBundle: SuperclusterBundle = supercluster;
  if (isCapped) {
    const topInView = inView.slice(0, pinLimit);
    const topIds = new Set(topInView.map((m) => m.listing.id));
    const extraPinned = pinnedAll.filter((m) => !topIds.has(m.listing.id));
    const subBundle = buildSuperclusterIndex([...topInView, ...extraPinned]);
    if (subBundle) activeBundle = subBundle;
  }

  const queryBBox: [number, number, number, number] = bounds
    ? [bounds.west, bounds.south, bounds.east, bounds.north]
    : [-180, -85, 180, 85];

  const rawFeatures = activeBundle.index.getClusters(queryBBox, Math.floor(zoom));

  const clusters: MapCluster[] = [];
  const pills: MatchedListing[] = [];
  const seenPillIds = new Set<string>();

  for (const f of rawFeatures) {
    const [lon, lat] = f.geometry.coordinates;
    const props = f.properties as
      | (ClusterProperties & ClusterAggProps)
      | LeafPointProps;

    if ('cluster' in props && props.cluster) {
      // Never render a cluster smaller than MIN_CLUSTER_POINTS (10) — split it out as individual pins
      if (props.point_count < MIN_CLUSTER_POINTS) {
        const leaves = activeBundle.index.getLeaves(props.cluster_id, MIN_CLUSTER_POINTS);
        for (const leafFeature of leaves) {
          const leafProps = leafFeature.properties as LeafPointProps;
          const leaf = activeBundle.byId.get(leafProps.listingId);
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
          activeBundle.index.getClusterExpansionZoom(props.cluster_id)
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
      const leaf = activeBundle.byId.get((props as LeafPointProps).listingId);
      if (leaf && !seenPillIds.has(leaf.listing.id)) {
        seenPillIds.add(leaf.listing.id);
        pills.push(leaf);
      }
    }
  }

  for (const m of pinnedAll) {
    if (!seenPillIds.has(m.listing.id)) {
      seenPillIds.add(m.listing.id);
      pills.push(m);
    }
  }

  pills.sort(
    (a, b) =>
      (activeBundle.rankById.get(a.listing.id) ?? Number.MAX_SAFE_INTEGER) -
      (activeBundle.rankById.get(b.listing.id) ?? Number.MAX_SAFE_INTEGER)
  );

  return {
    pills,
    clusters,
    totalInView,
    shownCount,
    cappedCount,
  };
}
