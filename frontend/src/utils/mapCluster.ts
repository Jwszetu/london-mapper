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
    features.push({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [m.pinLon, m.pinLat],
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

const OVERSCAN_BASE = 0.35;
const OVERSCAN_LEAD = 0.35;

export interface PanLead {
  /** Normalized horizontal pan direction in [-1, 1] (+1 = panning east). */
  x: number;
  /** Normalized vertical pan direction in [-1, 1] (+1 = panning north). */
  y: number;
}

function overscanQueryBBox(
  bounds: MapBounds | null,
  panLead?: PanLead
): [number, number, number, number] {
  if (!bounds) return [-180, -85, 180, 85];
  const width = Math.max(0.0001, bounds.east - bounds.west);
  const height = Math.max(0.0001, bounds.north - bounds.south);
  const lx = Math.max(-1, Math.min(1, panLead?.x ?? 0));
  const ly = Math.max(-1, Math.min(1, panLead?.y ?? 0));

  const padWest = width * (OVERSCAN_BASE + (lx < 0 ? -lx * OVERSCAN_LEAD : 0));
  const padEast = width * (OVERSCAN_BASE + (lx > 0 ? lx * OVERSCAN_LEAD : 0));
  const padSouth = height * (OVERSCAN_BASE + (ly < 0 ? -ly * OVERSCAN_LEAD : 0));
  const padNorth = height * (OVERSCAN_BASE + (ly > 0 ? ly * OVERSCAN_LEAD : 0));

  return [
    Math.max(-180, bounds.west - padWest),
    Math.max(-85, bounds.south - padSouth),
    Math.min(180, bounds.east + padEast),
    Math.min(85, bounds.north + padNorth),
  ];
}

/**
 * Pure progressive Supercluster layout (Roundel & Rail):
 * - Clusters the full matched set, so a badge's count only stays or falls as you zoom in.
 * - Clusters only form for `MIN_CLUSTER_POINTS` (10+) listings; pockets under 10 stay
 *   as individual price pills.
 * - Queries Supercluster with a directional overscan margin so incoming pins are already
 *   mounted as you pan, while `pinLimit` and counts remain scoped to the visible `bounds`.
 */
export function computeMapMarkers(
  rankedListings: MatchedListing[],
  bounds: MapBounds | null,
  zoom: number,
  pinnedIds: Set<string>,
  supercluster: SuperclusterBundle | null,
  pinLimit: MapPinLimit = DEFAULT_MAP_PIN_LIMIT,
  panLead?: PanLead
): MapMarkerResult {
  if (rankedListings.length === 0 || !supercluster) {
    return { pills: [], clusters: [], totalInView: 0, shownCount: 0, cappedCount: 0 };
  }

  const inView: MatchedListing[] = [];
  const pinnedAll: MatchedListing[] = [];

  for (const m of rankedListings) {
    if (pinnedIds.has(m.listing.id)) pinnedAll.push(m);
    if (pointInBounds(m.pinLon, m.pinLat, bounds)) {
      inView.push(m);
    }
  }

  const totalInView = inView.length;
  const queryBBox = overscanQueryBBox(bounds, panLead);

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

  const inViewPills: MatchedListing[] = [];
  const bufferPills: MatchedListing[] = [];
  for (const m of pills) {
    if (pointInBounds(m.pinLon, m.pinLat, bounds)) {
      inViewPills.push(m);
    } else {
      bufferPills.push(m);
    }
  }

  const shownInView = pinLimit > 0 ? inViewPills.slice(0, pinLimit) : inViewPills;
  const shownPills = shownInView.slice();
  const shownIds = new Set(shownPills.map((m) => m.listing.id));
  for (const m of pinnedAll) {
    if (shownIds.has(m.listing.id) || !seenPillIds.has(m.listing.id)) continue;
    shownPills.push(m);
    shownIds.add(m.listing.id);
  }

  // Pre-mount offscreen overscan pills so they glide in during panning
  // without taking pinLimit slots away from listings currently on screen.
  const bufferCap = pinLimit > 0 ? Math.min(pinLimit, 120) : bufferPills.length;
  for (let i = 0; i < bufferPills.length && i < bufferCap; i++) {
    const m = bufferPills[i];
    if (shownIds.has(m.listing.id)) continue;
    shownPills.push(m);
    shownIds.add(m.listing.id);
  }

  return {
    pills: shownPills,
    clusters,
    totalInView,
    shownCount: shownInView.length,
    cappedCount: Math.max(0, inViewPills.length - shownInView.length),
  };
}
