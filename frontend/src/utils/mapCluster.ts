import { bbox as turfBbox, booleanPointInPolygon, point } from '@turf/turf';
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import { getListingPrice } from './listingFilter';
import type { MatchedListing } from './listingFilter';
import type { MapBounds } from './listingSort';

export interface PostcodePolygonProps {
  postcode: string;
  lon: number;
  lat: number;
}

export type PostcodeGeoJSON = FeatureCollection<Polygon | MultiPolygon, PostcodePolygonProps>;

interface PostcodeEntry {
  postcode: string;
  lon: number;
  lat: number;
  bbox: [number, number, number, number]; // [west, south, east, north]
  feature: Feature<Polygon | MultiPolygon, PostcodePolygonProps>;
}

export interface PostcodeIndex {
  entries: PostcodeEntry[];
  byCode: Map<string, PostcodeEntry>;
}

export interface MapCluster {
  id: string;
  postcode: string;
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
export const CLUSTER_BREAKUP_ZOOM = 13.8;

/**
 * Builds a fast lookup index from london-postcodes.geojson (called once when loaded).
 */
export function buildPostcodeIndex(geojson: PostcodeGeoJSON): PostcodeIndex {
  const entries: PostcodeEntry[] = [];
  const byCode = new Map<string, PostcodeEntry>();

  for (const feature of geojson.features) {
    const code = (feature.properties?.postcode || '').trim().toUpperCase();
    if (!code) continue;
    let b: [number, number, number, number];
    try {
      const raw = turfBbox(feature);
      b = [raw[0], raw[1], raw[2], raw[3]];
    } catch {
      const lon = feature.properties.lon;
      const lat = feature.properties.lat;
      b = [lon - 0.01, lat - 0.01, lon + 0.01, lat + 0.01];
    }
    const entry: PostcodeEntry = {
      postcode: code,
      lon: feature.properties.lon,
      lat: feature.properties.lat,
      bbox: b,
      feature,
    };
    entries.push(entry);
    byCode.set(code, entry);
  }

  return { entries, byCode };
}

function expandBounds(bounds: MapBounds, marginRatio = 0.12): MapBounds {
  const dLon = Math.max(0.005, (bounds.east - bounds.west) * marginRatio);
  const dLat = Math.max(0.005, (bounds.north - bounds.south) * marginRatio);
  return {
    west: bounds.west - dLon,
    east: bounds.east + dLon,
    south: bounds.south - dLat,
    north: bounds.north + dLat,
  };
}

function matchPostcodeFromString(raw: string, byCode: Map<string, PostcodeEntry>): PostcodeEntry | null {
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) return null;
  const outward = trimmed.split(/\s+/)[0].replace(/[^A-Z0-9]/g, '');
  if (!outward) return null;
  const exact = byCode.get(outward);
  if (exact) return exact;
  // Central London sub-districts like WC2H, EC2N, SW1A, W1T, N1C -> WC2, EC2, SW1, W1, N1
  if (outward.length >= 3 && /[A-Z]$/.test(outward)) {
    const stripped = outward.slice(0, -1);
    const match = byCode.get(stripped);
    if (match) return match;
  }
  return null;
}

function resolvePostcodeForListing(
  listing: MatchedListing['listing'],
  index: PostcodeIndex
): PostcodeEntry | null {
  if (listing.postcode) {
    const fromStr = matchPostcodeFromString(listing.postcode, index.byCode);
    if (fromStr) return fromStr;
  }

  const lon = listing.lon;
  const lat = listing.lat;
  const pt = point([lon, lat]);

  for (const entry of index.entries) {
    const [w, s, e, n] = entry.bbox;
    if (lon < w || lon > e || lat < s || lat > n) continue;
    try {
      if (booleanPointInPolygon(pt, entry.feature)) {
        return entry;
      }
    } catch {
      // Ignore malformed geometry
    }
  }

  // Fallback: snap to nearest postcode center within ~6km (riverbank / boundary edges)
  let best: PostcodeEntry | null = null;
  let bestDistSq = 0.08 * 0.08;
  for (const entry of index.entries) {
    const dLon = (entry.lon - lon) * 0.62; // rough cos(51.5°) longitude scaling
    const dLat = entry.lat - lat;
    const dSq = dLon * dLon + dLat * dLat;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      best = entry;
    }
  }
  return best;
}

/**
 * Postcode-centered clusterer + user-selectable pin cap for MapLibre DOM markers.
 *
 * - Expects `rankedListings` to already be sorted by Best Match (or active sort).
 * - Limits map display to `pinLimit` highest-ranked listings in the current viewport
 *   (default 200; `0` = All), while ALWAYS injecting `pinnedIds` (hovered in the left list
 *   or selected) so hovering an item outside the cap immediately reveals its pin on the map.
 * - Never clusters when `<= 200` pins are shown in view (so default Top 200 shows crisp
 *   individual price pills right away).
 * - When the user raises the cap above 200 (`500` or `All`) and `> 200` pins fall in the
 *   viewport (below street zoom 13.8), groups into postcode district circles centered on
 *   each district's `(lon, lat)` from `london-postcodes.geojson`.
 */
export function clusterListingsForMap(
  rankedListings: MatchedListing[],
  bounds: MapBounds | null,
  zoom: number,
  pinnedIds: Set<string>,
  postcodeIndex: PostcodeIndex | null,
  pinLimit: MapPinLimit = DEFAULT_MAP_PIN_LIMIT
): MapClusterResult {
  if (rankedListings.length === 0) {
    return { singles: [], clusters: [], totalInView: 0, shownCount: 0, cappedCount: 0 };
  }

  const padded = bounds ? expandBounds(bounds, 0.12) : null;
  const inView: MatchedListing[] = [];
  const pinnedOutsideTop: MatchedListing[] = [];

  for (const m of rankedListings) {
    const isPinned = pinnedIds.has(m.listing.id);
    const inside =
      !padded ||
      (m.listing.lon >= padded.west &&
        m.listing.lon <= padded.east &&
        m.listing.lat >= padded.south &&
        m.listing.lat <= padded.north);

    if (inside) {
      inView.push(m);
    } else if (isPinned) {
      pinnedOutsideTop.push(m);
    }
  }

  const totalInView = inView.length;
  if (totalInView === 0 && pinnedOutsideTop.length === 0) {
    return { singles: [], clusters: [], totalInView: 0, shownCount: 0, cappedCount: 0 };
  }

  const effectiveLimit = pinLimit > 0 ? pinLimit : inView.length;
  const topInView = inView.slice(0, effectiveLimit);
  const topIds = new Set(topInView.map((m) => m.listing.id));

  // Always reveal any currently hovered/selected listing even if ranked past the pin cap
  const extraPinned: MatchedListing[] = [...pinnedOutsideTop];
  for (let i = effectiveLimit; i < inView.length; i++) {
    if (pinnedIds.has(inView[i].listing.id) && !topIds.has(inView[i].listing.id)) {
      extraPinned.push(inView[i]);
    }
  }

  const cappedCount = Math.max(0, totalInView - topInView.length);
  const shownCount = topInView.length;

  // Only cluster when > 200 pins are being shown in view (and below street zoom)
  if (
    topInView.length <= CLUSTER_TRIGGER_COUNT ||
    zoom >= CLUSTER_BREAKUP_ZOOM ||
    !postcodeIndex
  ) {
    return {
      singles: [...topInView, ...extraPinned],
      clusters: [],
      totalInView,
      shownCount,
      cappedCount,
    };
  }

  // Zoomed out & dense: group into outward postcode district centers
  const pinnedSingles: MatchedListing[] = [...extraPinned];
  const buckets = new Map<string, { entry: PostcodeEntry | null; items: MatchedListing[] }>();

  for (const m of topInView) {
    if (pinnedIds.has(m.listing.id)) {
      pinnedSingles.push(m);
      continue;
    }
    const entry = resolvePostcodeForListing(m.listing, postcodeIndex);
    const key = entry ? entry.postcode : 'OTHER';
    const existing = buckets.get(key);
    if (existing) {
      existing.items.push(m);
    } else {
      buckets.set(key, { entry, items: [m] });
    }
  }

  const singles: MatchedListing[] = [...pinnedSingles];
  const clusters: MapCluster[] = [];

  for (const [code, { entry, items }] of buckets) {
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
      id: `pc-${code}`,
      postcode: code === 'OTHER' ? 'Area' : code,
      // Center badge on the postcode district's official center from london-postcodes.geojson
      lat: entry ? entry.lat : sumLat / items.length,
      lon: entry ? entry.lon : sumLon / items.length,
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

  return {
    singles,
    clusters,
    totalInView,
    shownCount,
    cappedCount,
  };
}
