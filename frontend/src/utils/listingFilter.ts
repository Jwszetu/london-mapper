import { booleanPointInPolygon, point } from '@turf/turf';
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type {
  Listing,
  ListingGroup,
  SavedListing,
  SpareRoomFilters,
  StayFilters,
} from '../services/apiClient';
import type { IsochroneBandProperties, ReachableStation } from '../types/transit';
import { countTripNights } from './deeplinks';

export interface MatchedListing {
  listing: Listing;
  bandIndex: number;
  bandLabel: string;
  minMinutes: number;
  maxMinutes: number;
  isNew: boolean;
  isPriceDrop: boolean;
  isGone: boolean;
  savedGroup?: ListingGroup;
  savedNote?: string;
}

export function isListingNew(listing: Listing): boolean {
  if (!listing.firstSeenAt || listing.source === 'sample') return false;
  const ts = Date.parse(listing.firstSeenAt);
  if (Number.isNaN(ts)) return false;
  return Date.now() - ts <= 24 * 60 * 60 * 1000;
}

export function isListingPriceDrop(listing: Listing): boolean {
  return Boolean(listing.prevPricePcm && listing.prevPricePcm > listing.pricePcm);
}

/**
 * Filters rental listings to only those whose coordinates fall inside one of
 * the currently visible disjoint travel-time polygons AND match local DB filters.
 */
export function filterListingsInBands(
  listings: Listing[],
  visibleBands: FeatureCollection<Polygon | MultiPolygon, IsochroneBandProperties>,
  filters: SpareRoomFilters,
  savedByListingId?: Map<string, SavedListing>,
  groupById?: Map<string, ListingGroup>
): MatchedListing[] {
  if (listings.length === 0 || visibleBands.features.length === 0) {
    return [];
  }

  const sortedBands = [...visibleBands.features].sort(
    (a, b) => a.properties.bandIndex - b.properties.bandIndex
  );

  const kw = (filters.keyword ?? '').trim().toLowerCase();
  const matched: MatchedListing[] = [];

  for (const listing of listings) {
    const saved = savedByListingId?.get(listing.id);
    const savedGroup = saved && groupById ? groupById.get(saved.groupId) : undefined;

    if (filters.onlySaved && !savedGroup) continue;
    if (filters.selectedGroupId && savedGroup?.id !== filters.selectedGroupId) continue;

    const isGone = listing.status === 'gone';
    if (isGone && !filters.includeGone) continue;

    const isNew = isListingNew(listing);
    const isPriceDrop = isListingPriceDrop(listing);
    if (filters.onlyNew && !isNew) continue;
    if (filters.onlyPriceDrops && !isPriceDrop) continue;

    if (filters.minRentPcm && listing.pricePcm < filters.minRentPcm) continue;
    if (filters.maxRentPcm && listing.pricePcm > filters.maxRentPcm) continue;
    if (filters.billsIncluded && !listing.billsIncluded) continue;

    const rt = listing.roomType.toLowerCase();
    const text = `${listing.title} ${listing.description} ${listing.area} ${listing.postcode}`.toLowerCase();

    if (filters.roomType === 'double' && !rt.includes('double') && !text.includes('double')) continue;
    if (filters.roomType === 'single' && !rt.includes('single') && !text.includes('single')) continue;
    if (
      filters.ensuite &&
      !listing.ensuite &&
      !rt.includes('en-suite') &&
      !text.includes('en-suite') &&
      !text.includes('ensuite')
    ) {
      continue;
    }
    if (filters.furnished && listing.furnished && listing.furnished !== filters.furnished) continue;
    if (filters.livingRoom && !listing.livingRoom) continue;
    if (filters.parking && !listing.parking) continue;
    if (filters.petsAllowed && !listing.petsAllowed) continue;
    if (filters.smoking === 'Y' && !listing.smokingOk) continue;
    if (filters.shortLets && !listing.shortLets) continue;
    if (filters.freeToContact && !listing.freeToContact) continue;
    if (filters.shareType && listing.shareType && listing.shareType !== filters.shareType) continue;
    if (filters.genderFilter && listing.genderPref && listing.genderPref !== filters.genderFilter) continue;
    if (filters.minBeds && (!listing.roomsInProperty || listing.roomsInProperty < filters.minBeds)) continue;
    if (filters.maxBeds && (!listing.roomsInProperty || listing.roomsInProperty > filters.maxBeds)) continue;
    if (filters.maxFlatmates && listing.numFlatmates && listing.numFlatmates > filters.maxFlatmates) continue;
    if (kw && !text.includes(kw)) continue;

    const pt = point([listing.lon, listing.lat]);
    for (const band of sortedBands) {
      try {
        if (booleanPointInPolygon(pt, band)) {
          matched.push({
            listing,
            bandIndex: band.properties.bandIndex,
            bandLabel: band.properties.label,
            minMinutes: band.properties.minMinutes,
            maxMinutes: band.properties.maxMinutes,
            isNew,
            isPriceDrop,
            isGone,
            savedGroup,
            savedNote: saved?.note || undefined,
          });
          break;
        }
      } catch {
        // Ignore malformed geometry
      }
    }
  }

  return matched;
}

/**
 * Returns every unique reachable Tube/rail station name in the active search
 * space (stripping "Underground/DLR/Rail Station" suffixes) so Sync Radius
 * covers every reachable stop across the entire graph.
 */
export function extractReachableStationAnchors(
  reachableStations: ReachableStation[]
): string[] {
  const anchors: string[] = [];
  const seen = new Set<string>();

  for (const r of reachableStations) {
    const clean = r.station.name
      .replace(/\s+(Underground|DLR|Rail|Overground)?\s*Station$/i, '')
      .trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    anchors.push(clean);
  }

  return anchors;
}

/**
 * Safely extracts parsed JSON attributes from a multi-source listing.
 */
export function parseListingAttributes(listing: Listing): Record<string, unknown> {
  if (!listing.attributesJson) return {};
  try {
    const parsed = JSON.parse(listing.attributesJson);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Returns the canonical display price for either a rental (pricePcm) or short stay (priceAmount).
 */
export function getListingPrice(listing: Listing): number {
  if (typeof listing.priceAmount === 'number' && listing.priceAmount > 0) {
    return listing.priceAmount;
  }
  return listing.pricePcm || 0;
}

const SINGLE_OCCUPANT_OR_DORM_RE =
  /\b(single room|single occupant|single occupancy|for 1 person|bed in \d+-bed|mixed dorm|female dorm|male dorm|dormitory|bunk bed in)\b/i;

/**
 * Filters short-stay listings inside visible commute isochrone polygons using unified StayFilters.
 */
export function filterStaysInBands(
  listings: Listing[],
  visibleBands: FeatureCollection<Polygon | MultiPolygon, IsochroneBandProperties>,
  filters: StayFilters,
  savedByListingId?: Map<string, SavedListing>,
  groupById?: Map<string, ListingGroup>
): MatchedListing[] {
  if (listings.length === 0 || visibleBands.features.length === 0) {
    return [];
  }

  const sortedBands = [...visibleBands.features].sort(
    (a, b) => a.properties.bandIndex - b.properties.bandIndex
  );

  const kw = (filters.keyword ?? '').trim().toLowerCase();
  const tripNights = countTripNights(filters.checkIn, filters.checkOut);
  const sourceSet = filters.sources.length > 0 ? new Set(filters.sources) : null;
  const stayTypeSet = filters.stayTypes.length > 0 ? new Set(filters.stayTypes) : null;
  const matched: MatchedListing[] = [];

  for (const listing of listings) {
    if (listing.status === 'gone') continue;

    const saved = savedByListingId?.get(listing.id);
    const savedGroup = saved && groupById ? groupById.get(saved.groupId) : undefined;

    if (filters.onlySaved && !savedGroup) continue;
    if (filters.selectedGroupId && savedGroup?.id !== filters.selectedGroupId) continue;

    if (sourceSet && !sourceSet.has(listing.source)) continue;
    if (stayTypeSet && listing.stayType && !stayTypeSet.has(listing.stayType)) continue;

    const price = getListingPrice(listing);
    if (price === 0) {
      if (!filters.includeUnpriced) continue;
    } else {
      if (filters.minPrice && price < filters.minPrice) continue;
      if (filters.maxPrice && price > filters.maxPrice) continue;
    }

    if (filters.minRating && (listing.rating ?? 0) < filters.minRating) continue;
    if (filters.minStars && listing.stayType === 'hotel' && (listing.starRating ?? 0) < filters.minStars) {
      continue;
    }
    if (listing.minNights && listing.minNights > tripNights) continue;

    const attrs = parseListingAttributes(listing);
    const accommodates =
      typeof attrs.accommodates === 'number' && attrs.accommodates > 0 ? attrs.accommodates : 0;

    if (filters.guests > 1) {
      if (accommodates > 0 && accommodates < filters.guests) {
        continue;
      }
      // Fallback for summary CSV rows lacking `accommodates`: exclude single-occupant rooms & dorm beds
      if (accommodates === 0 && listing.source === 'inside_airbnb') {
        if (listing.stayType === 'hostel' || SINGLE_OCCUPANT_OR_DORM_RE.test(listing.title)) {
          continue;
        }
        if (filters.guests >= 3 && listing.stayType === 'private_room') {
          continue;
        }
      }
    }

    if (filters.superhostOnly) {
      // Graceful semantics: keep hotels if they have high rating >= 4.5, filter Airbnb to superhost
      if (listing.source === 'inside_airbnb' && !attrs.superhost) continue;
      if (listing.source === 'nuitee' && (listing.rating ?? 0) < 4.5) continue;
    }

    if (kw) {
      const text = `${listing.title} ${listing.description} ${listing.area} ${listing.postcode} ${listing.nearestStation ?? ''}`.toLowerCase();
      if (!text.includes(kw)) continue;
    }

    const pt = point([listing.lon, listing.lat]);
    for (const band of sortedBands) {
      try {
        if (booleanPointInPolygon(pt, band)) {
          matched.push({
            listing,
            bandIndex: band.properties.bandIndex,
            bandLabel: band.properties.label,
            minMinutes: band.properties.minMinutes,
            maxMinutes: band.properties.maxMinutes,
            isNew: false,
            isPriceDrop: false,
            isGone: false,
            savedGroup,
            savedNote: saved?.note || undefined,
          });
          break;
        }
      } catch {
        // Ignore malformed geometry
      }
    }
  }

  return matched;
}
