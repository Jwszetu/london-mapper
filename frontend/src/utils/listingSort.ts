import type { ListingCategory } from '../services/apiClient';
import { getListingPrice } from './listingFilter';
import type { MatchedListing } from './listingFilter';

export interface MapBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

export type ListingSortOption =
  | 'band_price'
  | 'price_asc'
  | 'price_desc'
  | 'newest'
  | 'rating_desc';

export interface SortOptionDescriptor {
  value: ListingSortOption;
  label: string;
  shortLabel: string;
}

export function getSortOptionsForMode(mode: ListingCategory): SortOptionDescriptor[] {
  const base: SortOptionDescriptor[] = [
    {
      value: 'band_price',
      label: 'Fastest first (Band → Price)',
      shortLabel: 'Band → Price',
    },
    {
      value: 'price_asc',
      label: 'Price: Low → High',
      shortLabel: 'Price ↑',
    },
    {
      value: 'price_desc',
      label: 'Price: High → Low',
      shortLabel: 'Price ↓',
    },
  ];
  if (mode === 'short_stay') {
    base.push({
      value: 'rating_desc',
      label: 'Highest rated',
      shortLabel: 'Top rated',
    });
  } else {
    base.push({
      value: 'newest',
      label: 'Newest first',
      shortLabel: 'Newest',
    });
  }
  return base;
}

/**
 * Filters already-matched listings to those inside the current visible map viewport.
 * When bounds is null (before initial map load), returns all matched listings.
 */
export function filterListingsInBounds(
  matched: MatchedListing[],
  bounds: MapBounds | null
): MatchedListing[] {
  if (!bounds) return matched;
  const { west, south, east, north } = bounds;
  return matched.filter(
    (m) =>
      m.listing.lon >= west &&
      m.listing.lon <= east &&
      m.listing.lat >= south &&
      m.listing.lat <= north
  );
}

function ascPriceKey(m: MatchedListing): number {
  const p = getListingPrice(m.listing);
  return p > 0 ? p : Number.POSITIVE_INFINITY;
}

function descPriceKey(m: MatchedListing): number {
  const p = getListingPrice(m.listing);
  return p > 0 ? p : -1;
}

function seenTimestamp(m: MatchedListing): number {
  const raw = m.listing.firstSeenAt || m.listing.lastSeenAt;
  if (!raw) return 0;
  const ts = Date.parse(raw);
  return Number.isNaN(ts) ? 0 : ts;
}

/**
 * Returns a newly sorted array of MatchedListing items according to the chosen sort option.
 * Unpriced static hotels (price === 0) are placed at the bottom of their band / list for ascending price sorts.
 */
export function sortMatchedListings(
  matched: MatchedListing[],
  sortBy: ListingSortOption
): MatchedListing[] {
  const copy = [...matched];
  copy.sort((a, b) => {
    // Keep gone listings at the very end when "includeGone" is enabled
    if (a.isGone !== b.isGone) return a.isGone ? 1 : -1;

    switch (sortBy) {
      case 'band_price': {
        if (a.bandIndex !== b.bandIndex) return a.bandIndex - b.bandIndex;
        const pa = ascPriceKey(a);
        const pb = ascPriceKey(b);
        if (pa !== pb) return pa - pb;
        return a.listing.id.localeCompare(b.listing.id);
      }
      case 'price_asc': {
        const pa = ascPriceKey(a);
        const pb = ascPriceKey(b);
        if (pa !== pb) return pa - pb;
        if (a.bandIndex !== b.bandIndex) return a.bandIndex - b.bandIndex;
        return a.listing.id.localeCompare(b.listing.id);
      }
      case 'price_desc': {
        const pa = descPriceKey(a);
        const pb = descPriceKey(b);
        if (pa !== pb) return pb - pa;
        if (a.bandIndex !== b.bandIndex) return a.bandIndex - b.bandIndex;
        return a.listing.id.localeCompare(b.listing.id);
      }
      case 'newest': {
        const ta = seenTimestamp(a);
        const tb = seenTimestamp(b);
        if (ta !== tb) return tb - ta;
        if (a.bandIndex !== b.bandIndex) return a.bandIndex - b.bandIndex;
        return ascPriceKey(a) - ascPriceKey(b);
      }
      case 'rating_desc': {
        const ra = a.listing.rating ?? -1;
        const rb = b.listing.rating ?? -1;
        if (ra !== rb) return rb - ra;
        const revA = a.listing.reviewCount ?? 0;
        const revB = b.listing.reviewCount ?? 0;
        if (revA !== revB) return revB - revA;
        if (a.bandIndex !== b.bandIndex) return a.bandIndex - b.bandIndex;
        return ascPriceKey(a) - ascPriceKey(b);
      }
      default:
        return 0;
    }
  });
  return copy;
}
