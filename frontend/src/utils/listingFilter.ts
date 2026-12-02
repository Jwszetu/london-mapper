import { booleanPointInPolygon, point } from '@turf/turf';
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type {
  Listing,
  ListingGroup,
  SavedListing,
  SpareRoomFilters,
} from '../services/apiClient';
import type { IsochroneBandProperties, ReachableStation } from '../types/transit';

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
