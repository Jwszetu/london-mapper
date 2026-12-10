import type { Listing, ListingCategory } from '../services/apiClient';
import { getListingPrice, parseListingAttributes } from './listingFilter';
import type { MatchedListing } from './listingFilter';
import { mapPin } from './mapPin';

export interface MapBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

export type ListingSortOption =
  | 'best_match'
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

export interface BestMatchContext {
  mode: ListingCategory;
  guests?: number;
  nowMs?: number;
}

export function getSortOptionsForMode(mode: ListingCategory): SortOptionDescriptor[] {
  const base: SortOptionDescriptor[] = [
    {
      value: 'best_match',
      label: 'Best match (Recommended)',
      shortLabel: 'Best match',
    },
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
  return matched.filter((m) => {
    const pin = mapPin(m.listing);
    return pin.lon >= west && pin.lon <= east && pin.lat >= south && pin.lat <= north;
  });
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

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Scores price relative to the peer median in the same commute band & room/stay bucket.
 * Peaks at ~15-35% below median (ratio 0.65..0.85) and penalizes extreme low outliers
 * (dorm beds, Mon-Fri lets, misparsed weekly rents) as well as overpriced outliers.
 */
function medianValueFactor(price: number, median: number, lowOutlierThreshold: number): number {
  if (price <= 0 || median <= 0) return 0.5;
  const ratio = price / median;

  if (ratio < lowOutlierThreshold) {
    // Extreme low outlier penalty: 0.10 at <= 0.15x median, rising to 0.55 at threshold
    const span = Math.max(0.05, lowOutlierThreshold - 0.15);
    const t = clamp((ratio - 0.15) / span, 0, 1);
    return 0.1 + t * 0.45;
  }
  if (ratio < 0.65) {
    const t = clamp((ratio - lowOutlierThreshold) / (0.65 - lowOutlierThreshold), 0, 1);
    return 0.55 + t * 0.45;
  }
  if (ratio <= 0.85) {
    return 1.0;
  }
  if (ratio <= 1.0) {
    const t = (ratio - 0.85) / 0.15;
    return 1.0 - t * 0.18; // 1.0 -> 0.82
  }
  if (ratio <= 1.5) {
    const t = (ratio - 1.0) / 0.5;
    return 0.82 - t * 0.42; // 0.82 -> 0.40
  }
  if (ratio <= 2.2) {
    const t = (ratio - 1.5) / 0.7;
    return 0.4 - t * 0.3; // 0.40 -> 0.10
  }
  return 0.05;
}

function hotelStarEquivalent(starRating?: number): number {
  switch (starRating) {
    case 5:
      return 4.85;
    case 4:
      return 4.55;
    case 3:
      return 4.2;
    case 2:
      return 3.85;
    case 1:
      return 3.5;
    default:
      return 4.2;
  }
}

function rentalRoomBucket(listing: Listing): string {
  const rt = `${listing.roomType} ${listing.title}`.toLowerCase();
  if (listing.ensuite || rt.includes('en-suite') || rt.includes('ensuite')) {
    return 'ensuite';
  }
  if (rt.includes('double')) return 'double';
  if (rt.includes('single')) return 'single';
  return 'other';
}

function effectiveRentalPrice(listing: Listing): number {
  const base = getListingPrice(listing);
  if (base <= 0) return 0;
  return base + (listing.billsIncluded ? 0 : 150);
}

function substantiveDescriptionLen(l: Listing): number {
  const desc = (l.description ?? '').trim();
  if (!desc) return 0;
  const rt = (l.roomType ?? '').trim();
  const area = (l.area ?? '').trim();
  if (rt && desc === rt) return 0;
  if (rt && area && desc === `${rt} in ${area}.`) return 0;
  return desc.length;
}

const MON_FRI_RE = /\b(mon\s*[-–to]+\s*fri|monday\s+to\s+friday|weekday\s+only|weekdays\s+only)\b/i;

/**
 * Computes deterministic 0..100 band-free Best Match scores for all matched listings.
 * Travel-time bands are intentionally omitted from the score so users can judge
 * distance visually on the map (and pins spread organically across all reachable bands),
 * while peer price medians are still calculated per commute band for fair local value.
 *
 * - Short Stays: Bayesian trust & review proof (45%) + Value vs band median (35%) + Fit & completeness (20%)
 * - Rentals:     Effective value vs band median (40%) + Freshness & price-drop momentum (30%) + Quality proxies (30%)
 */
export function computeBestMatchScores(
  matched: MatchedListing[],
  ctx: BestMatchContext
): Map<string, number> {
  const scores = new Map<string, number>();
  if (matched.length === 0) return scores;

  const isShortStay = ctx.mode === 'short_stay';
  const guests = Math.max(1, ctx.guests ?? 2);
  const nowMs = ctx.nowMs ?? Date.now();

  // Precompute peer price medians grouped by (bandIndex, bucket), (bandIndex), and global
  const byBandBucket = new Map<string, number[]>();
  const byBand = new Map<number, number[]>();
  const allPrices: number[] = [];

  for (const m of matched) {
    const p = isShortStay ? getListingPrice(m.listing) : effectiveRentalPrice(m.listing);
    if (p <= 0) continue;
    const bucket = isShortStay
      ? m.listing.stayType || 'other'
      : rentalRoomBucket(m.listing);
    const key = `${m.bandIndex}:${bucket}`;
    const arr = byBandBucket.get(key);
    if (arr) arr.push(p);
    else byBandBucket.set(key, [p]);

    const bandArr = byBand.get(m.bandIndex);
    if (bandArr) bandArr.push(p);
    else byBand.set(m.bandIndex, [p]);

    allPrices.push(p);
  }

  const medianBandBucket = new Map<string, number>();
  for (const [k, vals] of byBandBucket) {
    if (vals.length >= 3) medianBandBucket.set(k, medianOf(vals));
  }
  const medianBand = new Map<number, number>();
  for (const [b, vals] of byBand) {
    if (vals.length >= 3) medianBand.set(b, medianOf(vals));
  }
  const globalMedian = medianOf(allPrices);

  const getPeerMedian = (bandIndex: number, bucket: string): number => {
    return (
      medianBandBucket.get(`${bandIndex}:${bucket}`) ??
      medianBand.get(bandIndex) ??
      globalMedian
    );
  };

  for (const m of matched) {
    const l = m.listing;

    if (isShortStay) {
      const attrs = parseListingAttributes(l);
      const isSuperhost = attrs.superhost === true;
      const accommodates =
        typeof attrs.accommodates === 'number' && attrs.accommodates > 0
          ? attrs.accommodates
          : 0;
      const isHotel = l.source === 'nuitee' || l.stayType === 'hotel';

      // 1. Bayesian Trust & Review Proof (0..45 pts)
      const C = 4.5;
      const priorM = 10;
      let rBayes: number;
      if ((l.rating ?? 0) > 0 && (l.reviewCount ?? 0) > 0) {
        const r = clamp(l.rating!, 1.0, 5.0);
        const v = l.reviewCount!;
        rBayes = (v / (v + priorM)) * r + (priorM / (v + priorM)) * C;
      } else if (isHotel && (l.starRating ?? 0) > 0) {
        const starEquiv =
          (l.rating ?? 0) > 0 ? clamp(l.rating!, 1.0, 5.0) : hotelStarEquivalent(l.starRating);
        const pseudoV = 12;
        rBayes = (pseudoV / (pseudoV + priorM)) * starEquiv + (priorM / (pseudoV + priorM)) * C;
      } else if ((l.rating ?? 0) > 0) {
        const r = clamp(l.rating!, 1.0, 5.0);
        rBayes = (2 / (2 + priorM)) * r + (priorM / (2 + priorM)) * C;
      } else {
        rBayes = 4.15;
      }

      const trustNorm = clamp((rBayes - 3.5) / 1.5, 0, 1);
      let trustPts = trustNorm * 35;

      // Review establishment proof (0..6 pts)
      if ((l.reviewCount ?? 0) > 0) {
        trustPts += Math.min(1, Math.log1p(l.reviewCount!) / Math.log1p(150)) * 6;
      } else if (isHotel && (l.starRating ?? 0) > 0) {
        trustPts += clamp((l.starRating ?? 0) / 5, 0.2, 1) * 3.5;
      }

      if (isSuperhost || (isHotel && (l.starRating ?? 0) >= 5 && rBayes >= 4.65)) {
        trustPts += 4;
      } else if (l.source === 'clip') {
        // Modest personal-intent bump for user-clipped stays
        trustPts += 4;
      }
      trustPts = clamp(trustPts, 0, 45);

      // 2. Value-for-Money vs Same-Band Median (0..35 pts)
      const price = getListingPrice(l);
      let valuePts: number;
      if (price <= 0) {
        // Static unpriced hotel awaiting live rate fetch sits at neutral mid-value
        valuePts = 17.5;
      } else {
        const peerMedian = getPeerMedian(m.bandIndex, l.stayType || 'other');
        valuePts = medianValueFactor(price, peerMedian, 0.4) * 35;
      }

      // 3. Fit & Completeness (0..20 pts)
      let fitPts = 0;
      if (l.imageUrl && l.imageUrl.trim() !== '') fitPts += 7;
      const descLen = substantiveDescriptionLen(l);
      if (descLen >= 140) fitPts += 5;
      else if (descLen >= 80) fitPts += 2.5;

      if (accommodates > 0) {
        const diff = accommodates - guests;
        if (diff >= 0 && diff <= 2) fitPts += 8;
        else if (diff >= 3 && diff <= 4) fitPts += 5.5;
        else if (diff >= 5) fitPts += 3;
      } else {
        fitPts += 4.5;
      }
      fitPts = clamp(fitPts, 0, 20);

      scores.set(l.id, Math.round((trustPts + valuePts + fitPts) * 100) / 100);
    } else {
      // Rentals Best Match (band-free)
      // 1. Effective Value-for-Money vs Same-Band Median (0..40 pts)
      const effRent = effectiveRentalPrice(l);
      const bucket = rentalRoomBucket(l);
      const peerMedian = getPeerMedian(m.bandIndex, bucket);
      let valueFactor = medianValueFactor(effRent, peerMedian, 0.45);
      if (
        peerMedian > 0 &&
        effRent > 0 &&
        effRent / peerMedian < 0.7 &&
        MON_FRI_RE.test(`${l.title} ${l.description}`)
      ) {
        valueFactor *= 0.65;
      }
      const valuePts = valueFactor * 40;

      // 2. Freshness & Price-Drop Momentum (0..30 pts)
      let freshPts = 1.5;
      const ts = seenTimestamp(m);
      if (ts > 0) {
        const ageHours = Math.max(0, (nowMs - ts) / (1000 * 60 * 60));
        if (ageHours <= 24) freshPts = 21;
        else if (ageHours <= 72) freshPts = 18;
        else if (ageHours <= 24 * 7) freshPts = 13;
        else if (ageHours <= 24 * 14) freshPts = 8;
        else if (ageHours <= 24 * 30) freshPts = 4;
      }
      if (l.prevPricePcm && l.pricePcm > 0 && l.prevPricePcm > l.pricePcm) {
        const dropPct = (l.prevPricePcm - l.pricePcm) / l.prevPricePcm;
        freshPts += Math.min(9, 6 + dropPct * 20);
      }
      freshPts = clamp(freshPts, 0, 30);

      // 3. Quality Proxies (0..30 pts)
      let qualPts = 0;
      if (l.imageUrl && l.imageUrl.trim() !== '') qualPts += 7.5;
      if (l.freeToContact) qualPts += 4.5;
      if (l.ensuite) qualPts += 4.5;
      if (l.livingRoom) qualPts += 3.5;
      if (l.billsIncluded) qualPts += 3;
      const descLen = (l.description ?? '').trim().length;
      if (descLen >= 160) qualPts += 4;
      else if (descLen >= 60) qualPts += 2;

      const mates = l.numFlatmates ?? 0;
      if (mates >= 1 && mates <= 4) qualPts += 3;
      else if (mates >= 5 && mates <= 6) qualPts += 1.5;
      else if (mates === 0) qualPts += 1.5;
      // 7+ HMO receives 0
      qualPts = clamp(qualPts, 0, 30);

      scores.set(l.id, Math.round((valuePts + freshPts + qualPts) * 100) / 100);
    }
  }

  return scores;
}

/**
 * Returns a newly sorted array of MatchedListing items according to the chosen sort option.
 * Unpriced static hotels (price === 0) are placed at the bottom of their band / list for ascending price sorts.
 */
export function sortMatchedListings(
  matched: MatchedListing[],
  sortBy: ListingSortOption,
  ctx?: BestMatchContext
): MatchedListing[] {
  const copy = [...matched];
  const inferredMode: ListingCategory =
    ctx?.mode ??
    (matched[0]?.listing.category === 'short_stay' || matched[0]?.listing.priceUnit === 'per_night'
      ? 'short_stay'
      : 'rental');

  const bestMatchScores =
    sortBy === 'best_match'
      ? computeBestMatchScores(matched, {
          mode: inferredMode,
          guests: ctx?.guests,
          nowMs: ctx?.nowMs,
        })
      : null;

  copy.sort((a, b) => {
    // Keep gone listings at the very end when "includeGone" is enabled
    if (a.isGone !== b.isGone) return a.isGone ? 1 : -1;

    switch (sortBy) {
      case 'best_match': {
        const sa = bestMatchScores?.get(a.listing.id) ?? 0;
        const sb = bestMatchScores?.get(b.listing.id) ?? 0;
        if (sa !== sb) return sb - sa;
        if (a.bandIndex !== b.bandIndex) return a.bandIndex - b.bandIndex;
        const pa = ascPriceKey(a);
        const pb = ascPriceKey(b);
        if (pa !== pb) return pa - pb;
        return a.listing.id.localeCompare(b.listing.id);
      }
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
