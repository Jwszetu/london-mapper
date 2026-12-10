import type { IsochroneRequest, IsochroneResponse, NetworkSegment, Station, TransitLine } from '../types/transit';

export interface NetworkPayload {
  lines: TransitLine[];
  stations: Station[];
  segments: NetworkSegment[];
  source: string;
}

export interface UsagePayload {
  hasGoogleKey: boolean;
  valhallaHealthy?: boolean;
  cachedStreetIsochrones?: number;
  month: string;
  used: number;
  limit: number;
  remaining: number;
  bySku: Record<string, number>;
}

export interface ShortlistItem {
  stationId: string;
  stationName: string;
  note: string;
  createdAt: string;
}

export interface DrilldownStep {
  mode: string;
  instruction: string;
  durationMinutes: number;
  distanceMeters: number;
  lineName?: string;
  lineColor?: string;
  stopCount?: number;
}

export interface DrilldownResult {
  provider: string;
  totalMinutes: number;
  distanceMeters: number;
  steps: DrilldownStep[];
  usage?: {
    month: string;
    used: number;
    limit: number;
    remaining: number;
    bySku: Record<string, number>;
  };
}

export async function fetchNetwork(signal?: AbortSignal): Promise<NetworkPayload> {
  const res = await fetch('/api/network', { signal });
  if (!res.ok) {
    throw new Error(`GET /api/network failed: ${res.status}`);
  }
  return res.json();
}

export interface GeocodeResult {
  label: string;
  lat: number;
  lon: number;
  postcode?: string;
  source: string;
}

export async function fetchGeocode(query: string, signal?: AbortSignal): Promise<GeocodeResult[]> {
  const res = await fetch(`/api/geocode?q=${encodeURIComponent(query)}`, { signal });
  if (!res.ok) return [];
  const data = await res.json();
  return data.results ?? [];
}

export async function fetchIsochrone(
  req: IsochroneRequest & {
    customDestination?: { label: string; lat: number; lon: number } | null;
    timeIs?: 'Arriving' | 'Departing';
    time?: string;
    dayType?: 'weekday' | 'weekend';
  },
  signal?: AbortSignal
): Promise<IsochroneResponse> {
  const params = new URLSearchParams({
    maxMinutes: String(req.maxMinutes),
  });
  if (req.customDestination) {
    params.set('lat', String(req.customDestination.lat));
    params.set('lon', String(req.customDestination.lon));
    params.set('label', req.customDestination.label);
  } else {
    params.set('destination', req.destinationStationId);
  }
  if (req.maxChanges !== undefined) {
    params.set('maxChanges', String(req.maxChanges));
  }
  if (req.walkToStationMinutes !== undefined) {
    params.set('walkToStationMinutes', String(req.walkToStationMinutes));
  }
  if (req.timeIs) {
    params.set('timeIs', req.timeIs);
  }
  if (req.time) {
    params.set('time', req.time);
  }
  if (req.dayType) {
    params.set('dayType', req.dayType);
  }
  const res = await fetch(`/api/isochrone?${params.toString()}`, { signal });
  if (!res.ok) {
    throw new Error(`GET /api/isochrone failed: ${res.status}`);
  }
  return res.json();
}

export async function fetchUsage(signal?: AbortSignal): Promise<UsagePayload> {
  const res = await fetch('/api/usage', { signal });
  if (!res.ok) throw new Error(`GET /api/usage failed: ${res.status}`);
  return res.json();
}

export async function fetchShortlist(signal?: AbortSignal): Promise<ShortlistItem[]> {
  const res = await fetch('/api/shortlist', { signal });
  if (!res.ok) throw new Error(`GET /api/shortlist failed: ${res.status}`);
  const data = await res.json();
  return data.items ?? [];
}

export async function addShortlist(stationId: string, stationName: string): Promise<ShortlistItem[]> {
  const res = await fetch('/api/shortlist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stationId, stationName }),
  });
  if (!res.ok) throw new Error(`POST /api/shortlist failed: ${res.status}`);
  const data = await res.json();
  return data.items ?? [];
}

export async function removeShortlist(stationId: string): Promise<ShortlistItem[]> {
  const res = await fetch(`/api/shortlist/${encodeURIComponent(stationId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error(`DELETE /api/shortlist failed: ${res.status}`);
  const data = await res.json();
  return data.items ?? [];
}

export type ListingCategory = 'rental' | 'short_stay';

export interface Listing {
  id: string;
  source: string;
  category?: ListingCategory;
  stayType?: string;
  title: string;
  description: string;
  pricePcm: number;
  prevPricePcm?: number;
  priceAmount?: number;
  priceUnit?: 'pcm' | 'per_week' | 'per_night' | string;
  currency?: string;
  billsIncluded: boolean;
  roomType: string;
  area: string;
  postcode: string;
  lat: number;
  lon: number;
  /** Map pin. Commute matching keeps lat/lon. */
  pinLat?: number;
  pinLon?: number;
  url: string;
  imageUrl?: string;
  availableFrom?: string;
  nearestStation?: string;
  status?: 'active' | 'gone';
  firstSeenAt?: string;
  lastSeenAt?: string;
  ensuite?: boolean;
  furnished?: string;
  livingRoom?: boolean;
  parking?: boolean;
  petsAllowed?: boolean;
  smokingOk?: boolean;
  shortLets?: boolean;
  freeToContact?: boolean;
  postedBy?: string;
  shareType?: string;
  genderPref?: string;
  roomsInProperty?: number;
  numFlatmates?: number;
  rating?: number;
  reviewCount?: number;
  starRating?: number;
  minNights?: number;
  ownerUserId?: string;
  attributesJson?: string;
  qualityScore?: number;
  createdAt?: string;
}

export interface StayFilters {
  checkIn: string; // YYYY-MM-DD
  checkOut: string; // YYYY-MM-DD
  guests: number;
  sources: string[]; // e.g. ['inside_airbnb', 'nuitee', 'clip']
  minPrice?: number;
  maxPrice?: number;
  includeUnpriced: boolean;
  stayTypes: string[]; // e.g. ['hotel', 'entire_place', 'private_room', 'hostel']
  minRating?: number;
  minStars?: number;
  superhostOnly?: boolean;
  keyword?: string;
  onlySaved?: boolean;
  selectedGroupId?: string;
}

export interface ProviderSummary {
  name: string;
  category: ListingCategory;
  enabled: boolean;
  itemCount: number;
  lastSyncedAt?: string;
  snapshotDate?: string;
  attribution?: string;
  lastError?: string;
}

export interface ProviderStatusPayload {
  appEnv: string;
  scrapersEnabled: boolean;
  liveRatesEnabled: boolean;
  liveRatesMode: string;
  bookingAffiliateId?: string;
  countsByCategory: Record<string, number>;
  providers: ProviderSummary[];
}

export interface CreateUserClipParams {
  category: ListingCategory;
  stayType?: string;
  title: string;
  description?: string;
  url?: string;
  priceAmount?: number;
  priceUnit?: 'pcm' | 'per_night';
  area?: string;
  postcode?: string;
  lat?: number;
  lon?: number;
  groupId?: string;
  note?: string;
}

export interface ListingStats {
  active: number;
  gone: number;
  newLast24h: number;
  priceDrops: number;
}

export interface SyncJobStatus {
  running: boolean;
  mode: string;
  startedAt?: string;
  finishedAt?: string;
  areasTotal: number;
  areasDone: number;
  currentArea?: string;
  cardsSeen: number;
  newSaved: number;
  touchedExisting: number;
  markedGone: number;
  errors: number;
  lastError?: string;
  stats: ListingStats;
}

export interface ListingGroup {
  id: string;
  name: string;
  color: string;
  createdAt?: string;
}

export interface SavedListing {
  listingId: string;
  groupId: string;
  note: string;
  createdAt?: string;
}

export interface ListingGroupsPayload {
  groups: ListingGroup[];
  saved: SavedListing[];
  requiresAuth?: boolean;
}

export type UserRole = 'admin' | 'operator' | 'user';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  role?: UserRole;
  createdAt: string;
  isAdmin?: boolean;
  isOperator?: boolean;
  isBootstrapAdmin?: boolean;
}

export interface AuthStatusPayload {
  user: AuthUser | null;
  inviteRequired: boolean;
  smtpConfigured: boolean;
}

export interface InviteCode {
  code: string;
  label: string;
  role?: UserRole;
  createdBy: string;
  maxUses: number;
  usesCount: number;
  expiresAt?: string;
  revoked: boolean;
  createdAt: string;
}

export interface ListingStats {
  active: number;
  gone: number;
  newLast24h: number;
  priceDrops: number;
}

export interface DripStatus {
  enabled: boolean;
  activeNow: boolean;
  quietHoursActive?: boolean;
  consecutiveErrors?: number;
  backoffUntil?: string;
  cycleTotal: number;
  cycleDone: number;
  lastArea?: string;
  lastRunAt?: string;
  nextArea?: string;
  nextRunAt?: string;
  cycleStartedAt?: string;
  intervalMinMin: number;
  intervalMaxMin: number;
}

export interface PostcodeFreshness {
  postcode: string;
  lastSyncedAt?: string;
  cardsSeen: number;
  newSaved: number;
  lat: number;
  lon: number;
}

export interface ProviderSyncRecord {
  provider: string;
  category: string;
  lastSyncedAt?: string;
  snapshotDate?: string;
  attribution?: string;
  itemCount: number;
  lastError?: string;
  updatedAt?: string;
}

export interface InsideAirbnbImportResult {
  rowsRead: number;
  imported: number;
  skipped: number;
  snapshotDate: string;
  attribution: string;
}

export interface NuiteeSyncResult {
  synced: number;
  skipped: number;
  mode: string;
  attribution: string;
}

export interface LiveRate {
  hotelId: string;
  pricePerNight: number;
  totalPrice: number;
  currency: string;
  available: boolean;
  isSandbox?: boolean;
  provider: string;
}

export interface LiveRatesResponse {
  mode: string;
  count: number;
  rates: Record<string, LiveRate>;
}

export interface AdminOverviewPayload {
  appEnv?: string;
  scrapersEnabled?: boolean;
  inviteOnly: boolean;
  hasStaticInviteCode: boolean;
  smtpConfigured: boolean;
  invites: InviteCode[];
  users: AuthUser[];
  listingStats: ListingStats;
  listingTotal: number;
  countsByCategory?: Record<string, number>;
  providerStatuses?: ProviderSyncRecord[];
  nuiteeMode?: string;
  nuiteeEnabled?: boolean;
  cachedStreetIsochrones: number;
  syncStatus: SyncJobStatus;
  dripStatus: DripStatus;
}

export interface MapperFilterState {
  destinationStationId?: string;
  customDestination?: GeocodeResult | null;
  maxMinutes?: number;
  maxChanges?: number;
  commuteDirection?: 'Arriving' | 'Departing';
  commuteTime?: string;
  dayType?: 'weekday' | 'weekend';
}

export type SavedFilterKind = 'mapper' | 'spareroom' | 'coupled';

export interface SavedFilterPreset {
  id: string;
  userId: string;
  name: string;
  kind: SavedFilterKind;
  mapperFilterId?: string;
  spareroomFilterId?: string;
  mapper: MapperFilterState;
  spareroom: SpareRoomFilters;
  createdAt: string;
  updatedAt: string;
}

export interface ActiveFilterState {
  mapper: MapperFilterState;
  spareroom: SpareRoomFilters;
}

export interface SpareRoomFilters {
  minRentPcm?: number;
  maxRentPcm?: number;
  billsIncluded?: boolean;
  noDeposit?: boolean;
  showRooms?: boolean;
  showOneBeds?: boolean;
  showBuddyUps?: boolean;
  roomType?: '' | 'double' | 'single';
  minBeds?: number;
  maxBeds?: number;
  maxFlatmates?: number;
  ensuite?: boolean;
  furnished?: '' | 'Y' | 'N';
  minTermMonths?: number;
  maxTermMonths?: number;
  shortLets?: boolean;
  daysAvailable?: '' | '7 days a week' | 'Mon to Fri only' | 'Weekends only';
  livingRoom?: boolean;
  parking?: boolean;
  disabledAccess?: boolean;
  photosOnly?: boolean;
  freeToContact?: boolean;
  postedBy?: '' | 'private_landlords' | 'flatmates' | 'live_in' | 'live_out';
  roomsFor?: '' | 'females' | 'males' | 'couples';
  excludeCouples?: boolean;
  shareType?: '' | 'P' | 'S';
  genderFilter?: '' | 'females' | 'males' | 'mixed';
  smoking?: '' | 'Y' | 'N';
  petsAllowed?: boolean;
  vegetarians?: boolean;
  gayShare?: boolean;
  minAge?: number;
  maxAge?: number;
  keyword?: string;
  // Local DB lifecycle & saved group filters
  onlyNew?: boolean;
  onlyPriceDrops?: boolean;
  includeGone?: boolean;
  onlySaved?: boolean;
  selectedGroupId?: string;
}

export interface ScrapeSpareRoomResult {
  fetchedCards: number;
  newSaved: number;
  skippedExisting: number;
  errors: number;
  total: number;
  listings: Listing[];
}

export interface ListingSpecPair {
  key: string;
  value: string;
}

export interface ListingDetails {
  photos: string[];
  fullDescription: string;
  specs: ListingSpecPair[];
}

export async function fetchListingDetails(
  id: string,
  signal?: AbortSignal
): Promise<ListingDetails> {
  const res = await fetch(`/api/listings/${encodeURIComponent(id)}/details`, { signal });
  if (!res.ok) throw new Error(`GET /api/listings/${id}/details failed: ${res.status}`);
  return res.json();
}

export interface FetchListingsOptions {
  category?: ListingCategory;
  includeGone?: boolean;
  sources?: string[];
  stayTypes?: string[];
  minPrice?: number;
  maxPrice?: number;
  includeUnpriced?: boolean;
  minRating?: number;
  maxMinNights?: number;
  minGuests?: number;
  bbox?: [number, number, number, number];
  limit?: number;
}

export async function fetchListings(
  includeGoneOrOpts: boolean | FetchListingsOptions = false,
  signal?: AbortSignal
): Promise<Listing[]> {
  const opts: FetchListingsOptions =
    typeof includeGoneOrOpts === 'boolean'
      ? { includeGone: includeGoneOrOpts, category: 'rental' }
      : includeGoneOrOpts;

  const params = new URLSearchParams();
  if (opts.category && opts.category !== 'rental') {
    params.set('category', opts.category);
  }
  if (opts.includeGone) params.set('includeGone', 'true');
  if (opts.sources && opts.sources.length > 0) params.set('sources', opts.sources.join(','));
  if (opts.stayTypes && opts.stayTypes.length > 0) params.set('stayTypes', opts.stayTypes.join(','));
  if (opts.minPrice && opts.minPrice > 0) params.set('minPrice', String(opts.minPrice));
  if (opts.maxPrice && opts.maxPrice > 0) params.set('maxPrice', String(opts.maxPrice));
  if (opts.includeUnpriced !== undefined) {
    params.set('includeUnpriced', opts.includeUnpriced ? 'true' : 'false');
  }
  if (opts.minRating && opts.minRating > 0) params.set('minRating', String(opts.minRating));
  if (opts.maxMinNights && opts.maxMinNights > 0) params.set('maxMinNights', String(opts.maxMinNights));
  if (opts.minGuests && opts.minGuests > 1) params.set('minGuests', String(opts.minGuests));
  if (opts.bbox) params.set('bbox', opts.bbox.join(','));
  if (opts.limit && opts.limit > 0) params.set('limit', String(opts.limit));

  const qs = params.toString();
  const res = await fetch(`/api/listings${qs ? `?${qs}` : ''}`, { signal });
  if (!res.ok) throw new Error(`GET /api/listings failed: ${res.status}`);
  const data = await res.json();
  return data.listings ?? [];
}

export async function fetchProvidersStatus(signal?: AbortSignal): Promise<ProviderStatusPayload | null> {
  const res = await fetch('/api/providers/status', { signal });
  if (!res.ok) return null;
  return res.json();
}

export async function fetchLiveHotelRates(params: {
  hotelIds: string[];
  checkIn: string;
  checkOut: string;
  adults: number;
  currency?: string;
}): Promise<LiveRatesResponse> {
  const res = await fetch('/api/stays/live-rates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Live hotel rates failed (${res.status})`);
  }
  return data;
}

export async function createUserClip(params: CreateUserClipParams): Promise<Listing> {
  const res = await fetch('/api/user/clips', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Failed to save clip (${res.status})`);
  }
  return data.listing;
}

export async function deleteUserClip(id: string): Promise<void> {
  const res = await fetch(`/api/user/clips/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Failed to delete clip (${res.status})`);
  }
}

export async function startLondonSync(params: {
  filters?: SpareRoomFilters;
  maxPagesPerArea?: number;
}): Promise<SyncJobStatus> {
  const res = await fetch('/api/listings/sync/london', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return res.json();
}

export async function startRadiusSync(params: {
  anchors: string[];
  filters?: SpareRoomFilters;
  milesRadius?: number;
  maxPagesPerAnchor?: number;
}): Promise<SyncJobStatus> {
  const res = await fetch('/api/listings/sync/radius', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return res.json();
}

export async function fetchSyncStatus(signal?: AbortSignal): Promise<SyncJobStatus> {
  const res = await fetch('/api/listings/sync/status', { signal });
  if (!res.ok) throw new Error(`GET /api/listings/sync/status failed: ${res.status}`);
  return res.json();
}

export async function stopSyncJob(): Promise<SyncJobStatus> {
  const res = await fetch('/api/listings/sync/stop', { method: 'POST' });
  return res.json();
}

export async function fetchListingGroups(signal?: AbortSignal): Promise<ListingGroupsPayload> {
  const res = await fetch('/api/listing-groups', { signal });
  if (!res.ok) throw new Error(`GET /api/listing-groups failed: ${res.status}`);
  return res.json();
}

export async function createListingGroup(name: string, color: string): Promise<ListingGroupsPayload> {
  const res = await fetch('/api/listing-groups', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, color }),
  });
  if (!res.ok) throw new Error(`POST /api/listing-groups failed: ${res.status}`);
  return res.json();
}

export async function deleteListingGroup(id: string): Promise<ListingGroupsPayload> {
  const res = await fetch(`/api/listing-groups/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error(`DELETE /api/listing-groups failed: ${res.status}`);
  return res.json();
}

export async function saveListingToGroup(
  listingId: string,
  groupId: string,
  note = ''
): Promise<ListingGroupsPayload> {
  const res = await fetch(`/api/listings/${encodeURIComponent(listingId)}/save`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ groupId, note }),
  });
  if (!res.ok) throw new Error(`POST /api/listings/${listingId}/save failed: ${res.status}`);
  return res.json();
}

export async function unsaveListing(listingId: string): Promise<ListingGroupsPayload> {
  const res = await fetch(`/api/listings/${encodeURIComponent(listingId)}/save`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error(`DELETE /api/listings/${listingId}/save failed: ${res.status}`);
  return res.json();
}

export async function scrapeSpareRoomListings(params: {
  postcodes?: string[];
  searchUrl?: string;
  filters?: SpareRoomFilters;
  maxRentPcm?: number;
  maxListings?: number;
  replaceSample?: boolean;
  replaceAll?: boolean;
}): Promise<ScrapeSpareRoomResult> {
  const res = await fetch('/api/listings/scrape/spareroom', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.error || `POST /api/listings/scrape/spareroom failed: ${res.status}`);
  }
  return res.json();
}

export async function seedSampleListings(replace = true): Promise<Listing[]> {
  const res = await fetch(`/api/listings/seed${replace ? '?replace=true' : ''}`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error(`POST /api/listings/seed failed: ${res.status}`);
  const data = await res.json();
  return data.listings ?? [];
}

// Auth & User Profile API

export async function fetchAuthStatus(signal?: AbortSignal): Promise<AuthStatusPayload> {
  const res = await fetch('/api/auth/me', { signal });
  if (!res.ok) return { user: null, inviteRequired: false, smtpConfigured: false };
  const data = await res.json();
  return {
    user: data.user ?? null,
    inviteRequired: Boolean(data.inviteRequired),
    smtpConfigured: Boolean(data.smtpConfigured),
  };
}

export async function fetchCurrentUser(signal?: AbortSignal): Promise<AuthUser | null> {
  const status = await fetchAuthStatus(signal);
  return status.user;
}

export async function registerAccount(params: {
  email: string;
  password: string;
  displayName?: string;
  inviteCode?: string;
}): Promise<AuthUser> {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Registration failed (${res.status})`);
  }
  return data.user;
}

export async function loginAccount(params: {
  email: string;
  password: string;
}): Promise<AuthUser> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Sign in failed (${res.status})`);
  }
  return data.user;
}

export async function logoutAccount(): Promise<void> {
  await fetch('/api/auth/logout', { method: 'POST' });
}

export async function requestPasswordReset(email: string): Promise<{
  ok: boolean;
  smtpConfigured: boolean;
  message: string;
}> {
  const res = await fetch('/api/auth/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export async function resetPasswordWithToken(params: {
  token: string;
  newPassword: string;
}): Promise<void> {
  const res = await fetch('/api/auth/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Password reset failed (${res.status})`);
}

export async function fetchActiveFilterState(signal?: AbortSignal): Promise<ActiveFilterState | null> {
  const res = await fetch('/api/user/filters/active', { signal });
  if (!res.ok) return null;
  return res.json();
}

export async function saveActiveFilterState(state: ActiveFilterState): Promise<void> {
  await fetch('/api/user/filters/active', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(state),
  });
}

export async function fetchSavedFilters(signal?: AbortSignal): Promise<SavedFilterPreset[]> {
  const res = await fetch('/api/user/filters', { signal });
  if (!res.ok) return [];
  const data = await res.json();
  return data.filters ?? [];
}

export async function upsertSavedFilter(params: {
  id?: string;
  name: string;
  kind: SavedFilterKind;
  mapperFilterId?: string;
  spareroomFilterId?: string;
  mapper?: MapperFilterState;
  spareroom?: SpareRoomFilters;
}): Promise<SavedFilterPreset[]> {
  const res = await fetch('/api/user/filters', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Save filter failed (${res.status})`);
  }
  return data.filters ?? [];
}

export async function deleteSavedFilter(id: string): Promise<SavedFilterPreset[]> {
  const res = await fetch(`/api/user/filters/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Delete filter failed (${res.status})`);
  }
  return data.filters ?? [];
}

// Admin Control Panel API

export async function fetchAdminOverview(signal?: AbortSignal): Promise<AdminOverviewPayload> {
  const res = await fetch('/api/admin/overview', { signal });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `GET /api/admin/overview failed: ${res.status}`);
  return data;
}

export async function updateAdminSettings(params: { inviteOnly: boolean }): Promise<{ inviteOnly: boolean }> {
  const res = await fetch('/api/admin/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `POST /api/admin/settings failed: ${res.status}`);
  return data;
}

export async function importInsideAirbnbByUrl(params: {
  url: string;
  snapshotDate?: string;
  replace?: boolean;
}): Promise<InsideAirbnbImportResult> {
  const res = await fetch('/api/admin/providers/inside-airbnb/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Inside Airbnb import failed (${res.status})`);
  return data;
}

export async function uploadInsideAirbnbFile(params: {
  file: File;
  snapshotDate?: string;
  replace?: boolean;
}): Promise<InsideAirbnbImportResult> {
  const form = new FormData();
  form.append('file', params.file);
  form.append('replace', params.replace === false ? 'false' : 'true');
  if (params.snapshotDate?.trim()) {
    form.append('snapshotDate', params.snapshotDate.trim());
  }
  const res = await fetch('/api/admin/providers/inside-airbnb/import', {
    method: 'POST',
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Inside Airbnb upload failed (${res.status})`);
  return data;
}

export async function syncNuiteeHotels(params?: {
  replace?: boolean;
  limit?: number;
}): Promise<NuiteeSyncResult> {
  const res = await fetch('/api/admin/providers/nuitee/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params ?? { replace: true }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Nuitée hotel sync failed (${res.status})`);
  return data;
}

export async function createInviteCode(params: {
  label?: string;
  role?: UserRole;
  maxUses: number;
  ttlHours: number;
}): Promise<{ invite: InviteCode; invites: InviteCode[] }> {
  const res = await fetch('/api/admin/invites', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `POST /api/admin/invites failed: ${res.status}`);
  return data;
}

export async function updateUserRole(userId: string, role: UserRole): Promise<AuthUser[]> {
  const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/role`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Update role failed (${res.status})`);
  return data.users ?? [];
}

export async function generateUserResetLink(userId: string): Promise<{
  token: string;
  expiresAt: string;
  email: string;
}> {
  const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/reset-link`, {
    method: 'POST',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Generate reset link failed (${res.status})`);
  return data;
}

export async function revokeInviteCode(code: string): Promise<InviteCode[]> {
  const res = await fetch(`/api/admin/invites/${encodeURIComponent(code)}/revoke`, {
    method: 'POST',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Revoke invite failed: ${res.status}`);
  return data.invites ?? [];
}

export async function deleteInviteCode(code: string): Promise<InviteCode[]> {
  const res = await fetch(`/api/admin/invites/${encodeURIComponent(code)}`, {
    method: 'DELETE',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Delete invite failed: ${res.status}`);
  return data.invites ?? [];
}

export async function clearAllListings(): Promise<void> {
  const res = await fetch('/api/listings', { method: 'DELETE' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `DELETE /api/listings failed: ${res.status}`);
}

export async function refreshTflNetwork(): Promise<{ stationCount: number; lineCount: number }> {
  const res = await fetch('/api/network/refresh', { method: 'POST' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `POST /api/network/refresh failed: ${res.status}`);
  return data;
}

export async function toggleAdminDrip(enabled: boolean): Promise<DripStatus> {
  const res = await fetch('/api/admin/drip', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `POST /api/admin/drip failed: ${res.status}`);
  return data.dripStatus;
}

export async function fetchListingsFreshness(signal?: AbortSignal): Promise<{
  postcodes: PostcodeFreshness[];
  dripStatus: DripStatus;
}> {
  const res = await fetch('/api/listings/freshness', { signal });
  if (!res.ok) return { postcodes: [], dripStatus: { enabled: false, activeNow: false, cycleTotal: 0, cycleDone: 0, intervalMinMin: 8, intervalMaxMin: 12 } };
  return res.json();
}

export async function requestDrilldown(params: {
  stationId: string;
  destinationStationId: string;
  destLat?: number;
  destLon?: number;
  officeAddress?: string;
  useGoogle?: boolean;
  timeIs?: 'Arriving' | 'Departing';
  time?: string;
  dayType?: 'weekday' | 'weekend';
}): Promise<DrilldownResult> {
  const res = await fetch('/api/drilldown', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.error || `POST /api/drilldown failed: ${res.status}`);
  }
  return res.json();
}
