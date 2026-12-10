import { getListingPrice } from './listingFilter';
import type { MatchedListing } from './listingFilter';
import type { MapBounds } from './listingSort';

export interface MapCluster {
  id: string;
  lat: number;
  lon: number;
  count: number;
  minPrice: number;
  maxPrice: number;
  minBandIndex: number;
  bandLabel: string;
  hasSaved: boolean;
  isShortStay: boolean;
  bounds: [number, number, number, number]; // [west, south, east, north]
}

export interface MapClusterResult {
  singles: MatchedListing[];
  clusters: MapCluster[];
  totalInView: number;
  cappedCount: number;
}

const MAX_INDIVIDUAL_PINS = 160;
const CLUSTER_DISABLE_ZOOM = 14.5;
const CLUSTER_MIN_VIEWPORT_COUNT = 55;

function lonToWorldX(lon: number, scale: number): number {
  return ((lon + 180) / 360) * scale;
}

function latToWorldY(lat: number, scale: number): number {
  const sin = Math.sin((lat * Math.PI) / 180);
  const clamped = Math.max(-0.9999, Math.min(0.9999, sin));
  return (0.5 - Math.log((1 + clamped) / (1 - clamped)) / (4 * Math.PI)) * scale;
}

function expandBounds(bounds: MapBounds, marginRatio = 0.15): MapBounds {
  const dLon = Math.max(0.005, (bounds.east - bounds.west) * marginRatio);
  const dLat = Math.max(0.005, (bounds.north - bounds.south) * marginRatio);
  return {
    west: bounds.west - dLon,
    east: bounds.east + dLon,
    south: bounds.south - dLat,
    north: bounds.north + dLat,
  };
}

/**
 * Spatial grid clusterer + top-K pin capper for MapLibre DOM markers.
 *
 * - Expects `rankedListings` to already be ordered by priority (Best Match or active sort).
 * - Always keeps `pinnedIds` (hovered in left list / selected) as unclustered foreground pins
 *   so bidirectional card <-> pin sync works at every zoom level.
 * - Zoomed in (>= 14.5) or low density (<= 55 in viewport): renders individual pins capped at 160.
 * - Zoomed out & dense: groups nearby pins into screen-space cells (~52-64px) showing
 *   count + starting price pills that zoom in smoothly on click.
 */
export function clusterListingsForMap(
  rankedListings: MatchedListing[],
  bounds: MapBounds | null,
  zoom: number,
  pinnedIds: Set<string>
): MapClusterResult {
  if (rankedListings.length === 0) {
    return { singles: [], clusters: [], totalInView: 0, cappedCount: 0 };
  }

  const padded = bounds ? expandBounds(bounds, 0.15) : null;
  const inView: MatchedListing[] = [];
  for (const m of rankedListings) {
    if (
      !padded ||
      pinnedIds.has(m.listing.id) ||
      (m.listing.lon >= padded.west &&
        m.listing.lon <= padded.east &&
        m.listing.lat >= padded.south &&
        m.listing.lat <= padded.north)
    ) {
      inView.push(m);
    }
  }

  const totalInView = inView.length;
  if (totalInView === 0) {
    return { singles: [], clusters: [], totalInView: 0, cappedCount: 0 };
  }

  // High zoom or low pin density: render individual pins up to safety cap
  if (zoom >= CLUSTER_DISABLE_ZOOM || totalInView <= CLUSTER_MIN_VIEWPORT_COUNT) {
    if (totalInView <= MAX_INDIVIDUAL_PINS) {
      return { singles: inView, clusters: [], totalInView, cappedCount: 0 };
    }
    const pinned: MatchedListing[] = [];
    const saved: MatchedListing[] = [];
    const rest: MatchedListing[] = [];
    for (const m of inView) {
      if (pinnedIds.has(m.listing.id)) pinned.push(m);
      else if (m.savedGroup) saved.push(m);
      else rest.push(m);
    }
    const selected = [...pinned, ...saved, ...rest].slice(0, MAX_INDIVIDUAL_PINS);
    return {
      singles: selected,
      clusters: [],
      totalInView,
      cappedCount: totalInView - selected.length,
    };
  }

  // Screen-space grid clustering using Web Mercator world coordinates
  const scale = 256 * Math.pow(2, zoom);
  const cellPx = zoom < 11.5 ? 64 : zoom < 13 ? 58 : 52;

  const pinnedSingles: MatchedListing[] = [];
  const buckets = new Map<string, MatchedListing[]>();

  for (const m of inView) {
    if (pinnedIds.has(m.listing.id)) {
      pinnedSingles.push(m);
      continue;
    }
    const gx = Math.floor(lonToWorldX(m.listing.lon, scale) / cellPx);
    const gy = Math.floor(latToWorldY(m.listing.lat, scale) / cellPx);
    const key = `${gx}:${gy}`;
    const bucket = buckets.get(key);
    if (bucket) bucket.push(m);
    else buckets.set(key, [m]);
  }

  const singles: MatchedListing[] = [...pinnedSingles];
  const clusters: MapCluster[] = [];

  for (const [key, items] of buckets) {
    if (items.length === 1) {
      singles.push(items[0]);
      continue;
    }

    let sumLat = 0;
    let sumLon = 0;
    let west = Number.POSITIVE_INFINITY;
    let east = Number.NEGATIVE_INFINITY;
    let south = Number.POSITIVE_INFINITY;
    let north = Number.NEGATIVE_INFINITY;
    let minPrice = Number.POSITIVE_INFINITY;
    let maxPrice = 0;
    let minBandIndex = Number.POSITIVE_INFINITY;
    let bandLabel = items[0].bandLabel;
    let hasSaved = false;
    let isShortStay = false;

    for (const m of items) {
      sumLat += m.listing.lat;
      sumLon += m.listing.lon;
      if (m.listing.lon < west) west = m.listing.lon;
      if (m.listing.lon > east) east = m.listing.lon;
      if (m.listing.lat < south) south = m.listing.lat;
      if (m.listing.lat > north) north = m.listing.lat;

      const p = getListingPrice(m.listing);
      if (p > 0) {
        if (p < minPrice) minPrice = p;
        if (p > maxPrice) maxPrice = p;
      }
      if (m.bandIndex < minBandIndex) {
        minBandIndex = m.bandIndex;
        bandLabel = m.bandLabel;
      }
      if (m.savedGroup) hasSaved = true;
      if (m.listing.category === 'short_stay' || m.listing.priceUnit === 'per_night') {
        isShortStay = true;
      }
    }

    clusters.push({
      id: `cluster-${key}`,
      lat: sumLat / items.length,
      lon: sumLon / items.length,
      count: items.length,
      minPrice: Number.isFinite(minPrice) ? minPrice : 0,
      maxPrice,
      minBandIndex: Number.isFinite(minBandIndex) ? minBandIndex : 0,
      bandLabel,
      hasSaved,
      isShortStay,
      bounds: [west, south, east, north],
    });
  }

  // Keep isolated singles bounded in extreme sparse-spread cases
  let cappedCount = 0;
  let finalSingles = singles;
  if (singles.length > MAX_INDIVIDUAL_PINS) {
    cappedCount = singles.length - MAX_INDIVIDUAL_PINS;
    finalSingles = singles.slice(0, MAX_INDIVIDUAL_PINS);
  }

  return {
    singles: finalSingles,
    clusters,
    totalInView,
    cappedCount,
  };
}
