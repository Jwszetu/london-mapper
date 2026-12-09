import type { Listing, StayFilters } from '../services/apiClient';

interface TemporalPlainDateLike {
  year: number;
  month: number;
  day: number;
  dayOfWeek: number; // 1 = Mon .. 7 = Sun
  add(duration: { days?: number }): TemporalPlainDateLike;
  until(other: TemporalPlainDateLike, options?: { largestUnit?: string }): { days: number };
  toString(): string;
}

interface TemporalGlobalLike {
  Now?: { plainDateISO(): TemporalPlainDateLike };
  PlainDate?: { from(iso: string): TemporalPlainDateLike };
}

function getTemporal(): TemporalGlobalLike | undefined {
  return (globalThis as unknown as { Temporal?: TemporalGlobalLike }).Temporal;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatYMD(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function parseYMD(iso: string): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return [y, mo, d];
}

function addDaysYMD(iso: string, deltaDays: number): string {
  const T = getTemporal();
  if (T?.PlainDate) {
    try {
      return T.PlainDate.from(iso).add({ days: deltaDays }).toString();
    } catch {
      // fall through to integer calendar math
    }
  }
  const parts = parseYMD(iso);
  if (!parts) return iso;
  // Pure UTC-noon calendar shift avoids DST & local timezone drift
  const ms = Date.UTC(parts[0], parts[1] - 1, parts[2], 12, 0, 0) + deltaDays * 86_400_000;
  const dt = new Date(ms);
  return formatYMD(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/**
 * Computes default upcoming Friday -> Sunday calendar dates (location-agnostic YYYY-MM-DD)
 * using Temporal.PlainDate when available, with a TZ-safe calendar fallback.
 */
export function getDefaultWeekendDates(): { checkIn: string; checkOut: string } {
  const T = getTemporal();
  if (T?.Now) {
    try {
      const today = T.Now.plainDateISO();
      // dayOfWeek: 1=Mon..5=Fri..7=Sun
      const daysUntilFri = (5 - today.dayOfWeek + 7) % 7 || 7;
      const fri = today.add({ days: daysUntilFri });
      const sun = fri.add({ days: 2 });
      return { checkIn: fri.toString(), checkOut: sun.toString() };
    } catch {
      // fall through
    }
  }
  const now = new Date();
  const todayISO = formatYMD(now.getFullYear(), now.getMonth() + 1, now.getDate());
  const jsDow = now.getDay(); // 0=Sun..5=Fri..6=Sat
  const daysUntilFri = (5 - jsDow + 7) % 7 || 7;
  const checkIn = addDaysYMD(todayISO, daysUntilFri);
  const checkOut = addDaysYMD(checkIn, 2);
  return { checkIn, checkOut };
}

/**
 * Returns the number of calendar nights between two YYYY-MM-DD strings without local TZ drift.
 */
export function countTripNights(checkIn: string, checkOut: string): number {
  const T = getTemporal();
  if (T?.PlainDate) {
    try {
      const a = T.PlainDate.from(checkIn);
      const b = T.PlainDate.from(checkOut);
      const days = a.until(b, { largestUnit: 'days' }).days;
      return days >= 1 ? days : 1;
    } catch {
      // fall through
    }
  }
  const a = parseYMD(checkIn);
  const b = parseYMD(checkOut);
  if (!a || !b) return 1;
  const msA = Date.UTC(a[0], a[1] - 1, a[2], 12, 0, 0);
  const msB = Date.UTC(b[0], b[1] - 1, b[2], 12, 0, 0);
  const days = Math.round((msB - msA) / 86_400_000);
  return days >= 1 ? days : 1;
}

export function createDefaultStayFilters(): StayFilters {
  const { checkIn, checkOut } = getDefaultWeekendDates();
  return {
    checkIn,
    checkOut,
    guests: 2,
    sources: ['inside_airbnb', 'nuitee', 'clip'],
    includeUnpriced: true,
    stayTypes: [],
  };
}

export interface DeepLinkTarget {
  provider: string;
  label: string;
  ariaLabel: string;
  href: string;
  accentClass: string;
}

export function cleanStationPlaceName(name: string): string {
  return name
    .replace(/\s+(Underground|DLR|Rail|Overground)?\s*Station$/i, '')
    .trim();
}

/**
 * Builds 1-click live stay search links (Booking.com, Airbnb, Google Hotels) scoped to a
 * London station / coordinate catchment and pre-filled with the user's trip dates & guests.
 */
export function buildShortStayDeepLinks(params: {
  placeName: string;
  lat: number;
  lon: number;
  checkIn: string;
  checkOut: string;
  guests: number;
  maxPricePerNight?: number;
  bookingAffiliateId?: string;
}): DeepLinkTarget[] {
  const place = cleanStationPlaceName(params.placeName) || 'London';
  const guests = Math.max(1, params.guests || 2);

  // ~0.012 deg lat (~1.3km) x 0.019 deg lon (~1.3km) viewport around station
  const dLat = 0.012;
  const dLon = 0.019;
  const neLat = (params.lat + dLat).toFixed(5);
  const swLat = (params.lat - dLat).toFixed(5);
  const neLng = (params.lon + dLon).toFixed(5);
  const swLng = (params.lon - dLon).toFixed(5);

  const bookingParams = new URLSearchParams({
    ss: `${place}, London, United Kingdom`,
    checkin: params.checkIn,
    checkout: params.checkOut,
    group_adults: String(guests),
    no_rooms: '1',
    search_latitude: params.lat.toFixed(5),
    search_longitude: params.lon.toFixed(5),
  });
  if (params.bookingAffiliateId) {
    bookingParams.set('aid', params.bookingAffiliateId);
  }

  const airbnbParams = new URLSearchParams({
    checkin: params.checkIn,
    checkout: params.checkOut,
    adults: String(guests),
    ne_lat: neLat,
    ne_lng: neLng,
    sw_lat: swLat,
    sw_lng: swLng,
    search_by_map: 'true',
  });
  if (params.maxPricePerNight && params.maxPricePerNight > 0) {
    airbnbParams.set('price_max', String(params.maxPricePerNight));
  }

  const gHotelsParams = new URLSearchParams({
    q: `hotels near ${place}, London`,
  });
  if (params.checkIn && params.checkOut) {
    gHotelsParams.set('dates', `${params.checkIn},${params.checkOut}`);
  }

  return [
    {
      provider: 'booking',
      label: 'Booking.com',
      ariaLabel: `Search Booking.com near ${place} for ${params.checkIn} to ${params.checkOut}`,
      href: `https://www.booking.com/searchresults.html?${bookingParams.toString()}`,
      accentClass: 'border-blue-200 bg-blue-50/80 text-blue-800 hover:bg-blue-100',
    },
    {
      provider: 'airbnb',
      label: 'Airbnb',
      ariaLabel: `Search Airbnb near ${place} for ${params.checkIn} to ${params.checkOut}`,
      href: `https://www.airbnb.co.uk/s/London/homes?${airbnbParams.toString()}`,
      accentClass: 'border-rose-200 bg-rose-50/80 text-rose-800 hover:bg-rose-100',
    },
    {
      provider: 'google-hotels',
      label: 'Google Hotels',
      ariaLabel: `Compare live prices on Google Hotels near ${place}`,
      href: `https://www.google.com/travel/hotels?${gHotelsParams.toString()}`,
      accentClass: 'border-emerald-200 bg-emerald-50/80 text-emerald-800 hover:bg-emerald-100',
    },
  ];
}

/**
 * Builds 1-click long-term rental search links (OpenRent, Rightmove, Zoopla, OnTheMarket)
 * for a reachable London station / area, pre-filled with optional max monthly rent.
 */
export function buildRentalDeepLinks(params: {
  placeName: string;
  maxRentPcm?: number;
}): DeepLinkTarget[] {
  const place = cleanStationPlaceName(params.placeName) || 'London';
  const slug = place
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  const openRentParams = new URLSearchParams({ term: `${place}, London` });
  if (params.maxRentPcm && params.maxRentPcm > 0) {
    openRentParams.set('prices_max', String(params.maxRentPcm));
  }

  const zooplaParams = new URLSearchParams({ q: `${place}, London` });
  if (params.maxRentPcm && params.maxRentPcm > 0) {
    zooplaParams.set('price_max', String(params.maxRentPcm));
  }

  const rightmoveParams = new URLSearchParams({
    searchLocation: `${place}, London`,
    useLocationIdentifier: 'false',
    channel: 'RENT',
  });
  if (params.maxRentPcm && params.maxRentPcm > 0) {
    rightmoveParams.set('maxPrice', String(params.maxRentPcm));
  }

  const otmParams = new URLSearchParams();
  if (params.maxRentPcm && params.maxRentPcm > 0) {
    otmParams.set('max-price', String(params.maxRentPcm));
  }
  const otmQs = otmParams.toString();

  return [
    {
      provider: 'openrent',
      label: 'OpenRent',
      ariaLabel: `Search OpenRent rentals near ${place}`,
      href: `https://www.openrent.co.uk/properties-to-rent/?${openRentParams.toString()}`,
      accentClass: 'border-teal-200 bg-teal-50/80 text-teal-800 hover:bg-teal-100',
    },
    {
      provider: 'rightmove',
      label: 'Rightmove',
      ariaLabel: `Search Rightmove rentals near ${place}`,
      href: `https://www.rightmove.co.uk/property-to-rent/find.html?${rightmoveParams.toString()}`,
      accentClass: 'border-emerald-200 bg-emerald-50/80 text-emerald-800 hover:bg-emerald-100',
    },
    {
      provider: 'zoopla',
      label: 'Zoopla',
      ariaLabel: `Search Zoopla rentals near ${place}`,
      href: `https://www.zoopla.co.uk/to-rent/property/london/?${zooplaParams.toString()}`,
      accentClass: 'border-violet-200 bg-violet-50/80 text-violet-800 hover:bg-violet-100',
    },
    {
      provider: 'onthemarket',
      label: 'OnTheMarket',
      ariaLabel: `Search OnTheMarket rentals near ${place}`,
      href: `https://www.onthemarket.com/to-rent/property/${encodeURIComponent(slug || 'london')}/${otmQs ? `?${otmQs}` : ''}`,
      accentClass: 'border-amber-200 bg-amber-50/80 text-amber-800 hover:bg-amber-100',
    },
  ];
}

/**
 * Builds direct per-listing live-availability deep-links (e.g. Airbnb room URL with
 * check_in/check_out/adults pre-filled, or Google Hotels / Booking.com for a hotel pin).
 */
export function buildListingLiveLinks(
  listing: Listing,
  stayFilters: StayFilters,
  bookingAffiliateId?: string
): DeepLinkTarget[] {
  const guests = Math.max(1, stayFilters.guests || 2);

  if (listing.source === 'inside_airbnb' && listing.url) {
    let airbnbHref = listing.url;
    try {
      const u = new URL(listing.url);
      if (stayFilters.checkIn) u.searchParams.set('check_in', stayFilters.checkIn);
      if (stayFilters.checkOut) u.searchParams.set('check_out', stayFilters.checkOut);
      u.searchParams.set('adults', String(guests));
      airbnbHref = u.toString();
    } catch {
      // keep raw URL
    }
    return [
      {
        provider: 'airbnb',
        label: 'Check live dates on Airbnb',
        ariaLabel: `Check live dates for ${listing.title} on Airbnb`,
        href: airbnbHref,
        accentClass: 'bg-rose-600 text-white hover:bg-rose-700 border-rose-600',
      },
    ];
  }

  if (listing.source === 'nuitee' || listing.stayType === 'hotel') {
    const gParams = new URLSearchParams({ q: `${listing.title}, London` });
    if (stayFilters.checkIn && stayFilters.checkOut) {
      gParams.set('dates', `${stayFilters.checkIn},${stayFilters.checkOut}`);
    }
    const bParams = new URLSearchParams({
      ss: `${listing.title}, London`,
      checkin: stayFilters.checkIn,
      checkout: stayFilters.checkOut,
      group_adults: String(guests),
      no_rooms: '1',
    });
    if (bookingAffiliateId) {
      bParams.set('aid', bookingAffiliateId);
    }
    return [
      {
        provider: 'google-hotels',
        label: 'Compare live prices on Google Hotels',
        ariaLabel: `Compare live prices for ${listing.title} on Google Hotels`,
        href: `https://www.google.com/travel/hotels?${gParams.toString()}`,
        accentClass: 'bg-teal-700 text-white hover:bg-teal-800 border-teal-700',
      },
      {
        provider: 'booking',
        label: 'Check on Booking.com',
        ariaLabel: `Check live availability for ${listing.title} on Booking.com`,
        href: `https://www.booking.com/searchresults.html?${bParams.toString()}`,
        accentClass: 'border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100',
      },
    ];
  }

  if (listing.url) {
    return [
      {
        provider: listing.source || 'external',
        label: 'Open saved listing',
        ariaLabel: `Open ${listing.title} on external site`,
        href: listing.url,
        accentClass: 'bg-teal-700 text-white hover:bg-teal-800 border-teal-700',
      },
    ];
  }

  return [];
}
