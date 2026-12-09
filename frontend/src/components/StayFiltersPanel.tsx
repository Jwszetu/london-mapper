import { useId, useState } from 'react';
import {
  BedDouble,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  Eye,
  EyeOff,
  Heart,
  Loader2,
  LogIn,
  Pin,
  Plus,
  RotateCcw,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  CreateUserClipParams,
  ListingGroup,
  ProviderSummary,
  SavedListing,
  StayFilters,
} from '../services/apiClient';
import { buildShortStayDeepLinks, countTripNights } from '../utils/deeplinks';

interface StayFiltersPanelProps {
  currentUser: AuthUser | null;
  filters: StayFilters;
  showListings: boolean;
  inRadiusCount: number;
  totalCount: number;
  destinationName: string;
  destinationLat: number;
  destinationLon: number;
  bookingAffiliateId?: string;
  airbnbProvider?: ProviderSummary;
  liveRatesEnabled?: boolean;
  liveRatesMode?: string;
  nuiteeInRadiusCount?: number;
  liveRatesLoadedCount?: number;
  liveRatesLoading?: boolean;
  liveRatesError?: string | null;
  groups: ListingGroup[];
  savedListings: SavedListing[];
  onChangeFilters: (next: StayFilters) => void;
  onResetFilters: () => void;
  onToggleShow: (next: boolean) => void;
  onFetchLiveRates?: () => void;
  onCreateGroup: (name: string, color: string) => void;
  onDeleteGroup: (id: string) => void;
  onCreateClip: (params: CreateUserClipParams) => Promise<void>;
  onRequestAuth: (reason?: string) => void;
  docked?: boolean;
  onCollapseSidebar?: () => void;
}

const GROUP_COLOR_SWATCHES = [
  '#e11d48',
  '#d97706',
  '#2563eb',
  '#7c3aed',
  '#059669',
  '#0891b2',
];

const SOURCE_OPTIONS = [
  { id: 'inside_airbnb', label: 'Airbnb' },
  { id: 'nuitee', label: 'Hotels' },
  { id: 'clip', label: 'My Clips' },
];

const STAY_TYPE_OPTIONS = [
  { id: 'hotel', label: 'Hotel' },
  { id: 'entire_place', label: 'Entire place' },
  { id: 'private_room', label: 'Private room' },
  { id: 'hostel', label: 'Hostel' },
];

const RATING_OPTIONS = [
  { value: 0, label: 'Any' },
  { value: 4.0, label: '4.0+' },
  { value: 4.5, label: '4.5+' },
  { value: 4.8, label: '4.8+' },
];

export function countActiveStayFilters(f: StayFilters): number {
  let n = 0;
  if (f.minPrice) n++;
  if (f.maxPrice) n++;
  if (!f.includeUnpriced) n++;
  if (f.sources.length > 0 && f.sources.length < SOURCE_OPTIONS.length) n++;
  if (f.stayTypes.length > 0) n++;
  if (f.minRating) n++;
  if (f.minStars) n++;
  if (f.superhostOnly) n++;
  if (f.keyword?.trim()) n++;
  if (f.onlySaved) n++;
  if (f.selectedGroupId) n++;
  return n;
}

export function StayFiltersPanel({
  currentUser,
  filters,
  showListings,
  inRadiusCount,
  totalCount,
  destinationName,
  destinationLat,
  destinationLon,
  bookingAffiliateId,
  airbnbProvider,
  liveRatesEnabled,
  liveRatesMode,
  nuiteeInRadiusCount = 0,
  liveRatesLoadedCount = 0,
  liveRatesLoading = false,
  liveRatesError = null,
  groups,
  savedListings,
  onChangeFilters,
  onResetFilters,
  onToggleShow,
  onFetchLiveRates,
  onCreateGroup,
  onDeleteGroup,
  onCreateClip,
  onRequestAuth,
  docked = false,
  onCollapseSidebar,
}: StayFiltersPanelProps) {
  const [expanded, setExpanded] = useState(true);
  const [addingGroup, setAddingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupColor, setNewGroupColor] = useState(GROUP_COLOR_SWATCHES[0]);
  const [addingClip, setAddingClip] = useState(false);
  const [clipTitle, setClipTitle] = useState('');
  const [clipUrl, setClipUrl] = useState('');
  const [clipPostcode, setClipPostcode] = useState('');
  const [clipPrice, setClipPrice] = useState('');
  const [clipType, setClipType] = useState<'hotel' | 'entire_place' | 'private_room'>('hotel');
  const [clipGroupId, setClipGroupId] = useState('');
  const [clipBusy, setClipBusy] = useState(false);
  const [clipStatus, setClipStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const checkInId = useId();
  const checkOutId = useId();
  const guestsId = useId();
  const minPriceId = useId();
  const maxPriceId = useId();
  const keywordId = useId();
  const unpricedId = useId();
  const clipTitleId = useId();
  const clipUrlId = useId();
  const clipPostcodeId = useId();
  const clipPriceId = useId();
  const clipTypeId = useId();
  const clipGroupSelectId = useId();

  const activeCount = countActiveStayFilters(filters);
  const tripNights = countTripNights(filters.checkIn, filters.checkOut);
  const savedCountByGroup = new Map<string, number>();
  for (const s of savedListings) {
    savedCountByGroup.set(s.groupId, (savedCountByGroup.get(s.groupId) ?? 0) + 1);
  }

  const destDeepLinks = buildShortStayDeepLinks({
    placeName: destinationName,
    lat: destinationLat,
    lon: destinationLon,
    checkIn: filters.checkIn,
    checkOut: filters.checkOut,
    guests: filters.guests,
    maxPricePerNight: filters.maxPrice,
    bookingAffiliateId,
  });

  const toggleSource = (srcId: string) => {
    const exists = filters.sources.includes(srcId);
    const next = exists
      ? filters.sources.filter((s) => s !== srcId)
      : [...filters.sources, srcId];
    // Prevent turning off all sources accidentally
    if (next.length === 0) return;
    onChangeFilters({ ...filters, sources: next });
  };

  const toggleStayType = (typeId: string) => {
    const exists = filters.stayTypes.includes(typeId);
    const next = exists
      ? filters.stayTypes.filter((t) => t !== typeId)
      : [...filters.stayTypes, typeId];
    onChangeFilters({ ...filters, stayTypes: next });
  };

  async function handleSubmitClip(e: React.FormEvent) {
    e.preventDefault();
    if (!currentUser) {
      onRequestAuth('Sign in to pin external stays onto your map.');
      return;
    }
    setClipStatus(null);
    setClipBusy(true);
    try {
      await onCreateClip({
        category: 'short_stay',
        stayType: clipType,
        title: clipTitle.trim(),
        url: clipUrl.trim(),
        postcode: clipPostcode.trim(),
        priceAmount: clipPrice ? Number(clipPrice) : 0,
        priceUnit: 'per_night',
        groupId: clipGroupId || undefined,
      });
      setClipTitle('');
      setClipUrl('');
      setClipPostcode('');
      setClipPrice('');
      setClipStatus({ kind: 'ok', text: 'Pinned to your Short Stays map.' });
    } catch (err) {
      setClipStatus({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Could not pin stay.',
      });
    } finally {
      setClipBusy(false);
    }
  }

  const isOpen = docked || expanded;

  return (
    <search
      aria-label="Short stays unified filters"
      className={
        docked
          ? 'flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-white'
          : 'pointer-events-auto flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white/94 shadow-xl backdrop-blur-md'
      }
    >
      {/* Collapsible Card Header */}
      <div
        className={`flex shrink-0 items-center justify-between gap-2 px-3.5 py-2.5 ${
          isOpen ? 'border-b border-slate-200/80' : ''
        }`}
      >
        {docked ? (
          <div className="flex min-w-0 flex-1 items-center gap-2 text-left">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-xs">
              <BedDouble className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="truncate text-xs font-bold tracking-tight text-slate-900">
                  Short Stays Filters
                </h2>
                {activeCount > 0 && (
                  <span className="rounded-full bg-indigo-600 px-1.5 py-0.25 font-mono text-[10px] font-bold text-white">
                    {activeCount}
                  </span>
                )}
              </div>
              <p className="truncate font-mono text-[10px] tabular-nums text-slate-500">
                {inRadiusCount} in radius · {totalCount} stays · {tripNights}n
              </p>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-2 focus-visible:outline-indigo-600"
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-xs">
              <BedDouble className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="truncate text-sm font-bold tracking-tight text-slate-900">
                  Short Stays Filters
                </h2>
                {activeCount > 0 && (
                  <span className="rounded-full bg-indigo-600 px-1.5 py-0.25 font-mono text-[10px] font-bold text-white">
                    {activeCount}
                  </span>
                )}
              </div>
              <p className="truncate font-mono text-[10px] tabular-nums text-slate-500">
                {inRadiusCount} in radius · {totalCount} stays · {tripNights}n
              </p>
            </div>
          </button>
        )}

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onToggleShow(!showListings)}
            aria-pressed={showListings}
            aria-label={showListings ? 'Hide stay pins on map' : 'Show stay pins on map'}
            className={`inline-flex min-h-7 min-w-7 items-center justify-center rounded-lg border transition focus-visible:outline-2 focus-visible:outline-indigo-600 ${
              showListings
                ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                : 'border-slate-200 bg-white text-slate-400 hover:bg-slate-50'
            }`}
          >
            {showListings ? (
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={() => (docked ? onCollapseSidebar?.() : setExpanded((v) => !v))}
            aria-label={
              docked
                ? 'Collapse filters sidebar'
                : expanded
                  ? 'Collapse Short Stays filters'
                  : 'Expand Short Stays filters'
            }
            title={docked ? 'Collapse filters sidebar' : undefined}
            className="inline-flex min-h-7 min-w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-50 hover:text-slate-800 focus-visible:outline-2 focus-visible:outline-indigo-600"
          >
            {docked ? (
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            ) : expanded ? (
              <ChevronUp className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {isOpen && (
        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto overscroll-contain px-3.5 py-3.5">
          {/* Trip Dates & Guests */}
          <div className="rounded-xl border border-indigo-100 bg-indigo-50/40 p-2.5">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-900/80">
                Trip Dates &amp; Guests
              </span>
              <span className="rounded-full bg-white px-2 py-0.25 font-mono text-[10px] font-semibold text-indigo-700 shadow-2xs">
                {tripNights} {tripNights === 1 ? 'night' : 'nights'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <div>
                <label htmlFor={checkInId} className="block text-[10px] font-medium text-slate-600">
                  Check-in
                </label>
                <input
                  id={checkInId}
                  type="date"
                  value={filters.checkIn}
                  onChange={(e) => {
                    const nextIn = e.target.value;
                    const nextOut =
                      nextIn && filters.checkOut && filters.checkOut <= nextIn
                        ? nextIn
                        : filters.checkOut;
                    onChangeFilters({ ...filters, checkIn: nextIn, checkOut: nextOut });
                  }}
                  className="mt-0.5 min-h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-2 focus:outline-indigo-500/20"
                />
              </div>
              <div>
                <label htmlFor={checkOutId} className="block text-[10px] font-medium text-slate-600">
                  Check-out
                </label>
                <input
                  id={checkOutId}
                  type="date"
                  min={filters.checkIn}
                  value={filters.checkOut}
                  onChange={(e) => onChangeFilters({ ...filters, checkOut: e.target.value })}
                  className="mt-0.5 min-h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-2 focus:outline-indigo-500/20"
                />
              </div>
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <label htmlFor={guestsId} className="text-[10px] font-medium text-slate-600">
                Guests
              </label>
              <select
                id={guestsId}
                value={filters.guests}
                onChange={(e) => onChangeFilters({ ...filters, guests: Number(e.target.value) })}
                className="min-h-7 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 focus:border-indigo-500 focus:outline-2 focus:outline-indigo-500/20"
              >
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={n}>
                    {n} {n === 1 ? 'guest' : 'guests'}
                  </option>
                ))}
              </select>
            </div>
            {liveRatesEnabled && onFetchLiveRates && nuiteeInRadiusCount > 0 && (
              <div className="mt-2 border-t border-indigo-200/70 pt-2">
                <button
                  type="button"
                  disabled={liveRatesLoading}
                  onClick={onFetchLiveRates}
                  className="inline-flex min-h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-2.5 text-[11px] font-semibold text-white shadow-2xs transition hover:bg-indigo-700 disabled:opacity-50"
                >
                  {liveRatesLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {liveRatesLoading
                    ? 'Checking hotel rates…'
                    : liveRatesLoadedCount > 0
                      ? `Refresh live hotel rates (${liveRatesLoadedCount} loaded)`
                      : `Check live hotel rates (${nuiteeInRadiusCount} in radius)`}
                  {liveRatesMode && liveRatesMode !== 'live' && (
                    <span className="rounded bg-white/20 px-1 py-0.25 text-[9px] uppercase">
                      {liveRatesMode}
                    </span>
                  )}
                </button>
                {liveRatesError && (
                  <p role="status" className="mt-1 text-[10px] font-medium text-red-700">
                    {liveRatesError}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Unified Source Filter Chips */}
          <div>
            <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Sources
            </span>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {SOURCE_OPTIONS.map((src) => {
                const active = filters.sources.includes(src.id);
                return (
                  <button
                    key={src.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleSource(src.id)}
                    className={`min-h-7 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition focus-visible:outline-2 focus-visible:outline-indigo-600 ${
                      active
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {src.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Nightly Budget */}
          <div className="space-y-1.5">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Nightly Budget (£ / night)
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              <div>
                <label htmlFor={minPriceId} className="block text-[10px] text-slate-500">
                  Min £/nt
                </label>
                <input
                  id={minPriceId}
                  type="text"
                  inputMode="numeric"
                  value={filters.minPrice ?? ''}
                  placeholder="Any"
                  onChange={(e) => {
                    const v = e.target.value.replace(/\D/g, '');
                    onChangeFilters({ ...filters, minPrice: v ? Number(v) : undefined });
                  }}
                  className="mt-0.5 min-h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-2 focus:outline-indigo-500/20"
                />
              </div>
              <div>
                <label htmlFor={maxPriceId} className="block text-[10px] text-slate-500">
                  Max £/nt
                </label>
                <input
                  id={maxPriceId}
                  type="text"
                  inputMode="numeric"
                  value={filters.maxPrice ?? ''}
                  placeholder="e.g. 160"
                  onChange={(e) => {
                    const v = e.target.value.replace(/\D/g, '');
                    onChangeFilters({ ...filters, maxPrice: v ? Number(v) : undefined });
                  }}
                  className="mt-0.5 min-h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-2 focus:outline-indigo-500/20"
                />
              </div>
            </div>
            <div className="flex items-center gap-2 pt-0.5">
              <input
                id={unpricedId}
                type="checkbox"
                checked={filters.includeUnpriced}
                onChange={(e) =>
                  onChangeFilters({ ...filters, includeUnpriced: e.target.checked })
                }
                className="h-4 w-4 rounded border-slate-300 accent-indigo-600"
              />
              <label htmlFor={unpricedId} className="cursor-pointer text-[11px] text-slate-600">
                Include hotels (live price on click)
              </label>
            </div>
          </div>

          {/* Normalized Stay Type */}
          <div>
            <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Stay Type
            </span>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {STAY_TYPE_OPTIONS.map((opt) => {
                const active = filters.stayTypes.includes(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleStayType(opt.id)}
                    className={`min-h-7 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition focus-visible:outline-2 focus-visible:outline-indigo-600 ${
                      active
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Rating & Quality */}
          <div className="space-y-1.5">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Minimum Rating
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {RATING_OPTIONS.map((opt) => {
                const active = (filters.minRating ?? 0) === opt.value;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      onChangeFilters({
                        ...filters,
                        minRating: opt.value > 0 ? opt.value : undefined,
                      })
                    }
                    className={`inline-flex min-h-7 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition focus-visible:outline-2 focus-visible:outline-indigo-600 ${
                      active
                        ? 'border-amber-500 bg-amber-50 text-amber-900'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {opt.value > 0 && (
                      <Star className="h-3 w-3 fill-amber-400 text-amber-500" aria-hidden="true" />
                    )}
                    {opt.label}
                  </button>
                );
              })}
              <button
                type="button"
                aria-pressed={Boolean(filters.superhostOnly)}
                onClick={() =>
                  onChangeFilters({ ...filters, superhostOnly: !filters.superhostOnly })
                }
                className={`min-h-7 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition focus-visible:outline-2 focus-visible:outline-indigo-600 ${
                  filters.superhostOnly
                    ? 'border-rose-600 bg-rose-50 text-rose-800'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                Superhost / Top-rated
              </button>
            </div>
          </div>

          {/* Keyword */}
          <div>
            <label
              htmlFor={keywordId}
              className="block text-[10px] font-bold uppercase tracking-wider text-slate-500"
            >
              Keyword / Area
            </label>
            <input
              id={keywordId}
              type="search"
              value={filters.keyword ?? ''}
              placeholder="e.g. Greenwich, Novotel, balcony..."
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(e) => onChangeFilters({ ...filters, keyword: e.target.value })}
              className="mt-1 min-h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-2 focus:outline-indigo-500/20"
            />
          </div>

          {/* Shared Shortlist Groups */}
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-700">
                <Heart className="h-3.5 w-3.5 text-rose-500" aria-hidden="true" />
                Shortlists &amp; Groups
              </span>
              {currentUser ? (
                <button
                  type="button"
                  onClick={() => setAddingGroup((v) => !v)}
                  className="inline-flex min-h-6 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-50"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  New group
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onRequestAuth('Sign in to save stays into trip groups.')}
                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-700 hover:underline"
                >
                  <LogIn className="h-3 w-3" aria-hidden="true" />
                  Sign in
                </button>
              )}
            </div>

            {currentUser && (
              <div className="mt-2 flex flex-wrap gap-1">
                <button
                  type="button"
                  aria-pressed={Boolean(filters.onlySaved && !filters.selectedGroupId)}
                  onClick={() =>
                    onChangeFilters({
                      ...filters,
                      onlySaved: !(filters.onlySaved && !filters.selectedGroupId),
                      selectedGroupId: undefined,
                    })
                  }
                  className={`min-h-6 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition ${
                    filters.onlySaved && !filters.selectedGroupId
                      ? 'border-rose-600 bg-rose-600 text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  Saved only ({savedListings.length})
                </button>

                {groups.map((g) => {
                  const active = filters.selectedGroupId === g.id;
                  const cnt = savedCountByGroup.get(g.id) ?? 0;
                  return (
                    <div key={g.id} className="inline-flex items-center">
                      <button
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          onChangeFilters({
                            ...filters,
                            selectedGroupId: active ? undefined : g.id,
                            onlySaved: !active,
                          })
                        }
                        style={
                          active
                            ? { backgroundColor: g.color, borderColor: g.color, color: '#ffffff' }
                            : undefined
                        }
                        className={`inline-flex min-h-6 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition ${
                          active ? '' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {!active && (
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: g.color }}
                            aria-hidden="true"
                          />
                        )}
                        {g.name} ({cnt})
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteGroup(g.id)}
                        aria-label={`Delete group ${g.name}`}
                        className="ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                      >
                        <X className="h-2.5 w-2.5" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {addingGroup && currentUser && (
              <form
                className="mt-2 space-y-1.5 border-t border-slate-200/70 pt-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const name = newGroupName.trim();
                  if (!name) return;
                  onCreateGroup(name, newGroupColor);
                  setNewGroupName('');
                  setAddingGroup(false);
                }}
              >
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={newGroupName}
                    onChange={(e) => setNewGroupName(e.target.value)}
                    placeholder="e.g. O2 Concert Weekend"
                    aria-label="New group name"
                    className="min-h-7 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] text-slate-900"
                  />
                  <button
                    type="submit"
                    className="min-h-7 rounded-lg bg-indigo-600 px-2.5 text-[11px] font-semibold text-white hover:bg-indigo-700"
                  >
                    Add
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  {GROUP_COLOR_SWATCHES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`Pick color ${c}`}
                      onClick={() => setNewGroupColor(c)}
                      style={{ backgroundColor: c }}
                      className={`h-4 w-4 rounded-full ${
                        newGroupColor === c ? 'ring-2 ring-slate-900 ring-offset-1' : ''
                      }`}
                    />
                  ))}
                </div>
              </form>
            )}
          </div>

          {/* Pin External Stay (Private User Clip) */}
          <div className="rounded-xl border border-slate-200/80 bg-white p-2.5">
            <button
              type="button"
              aria-expanded={addingClip}
              onClick={() => {
                if (!currentUser) {
                  onRequestAuth('Sign in to pin external stays onto your map.');
                  return;
                }
                setAddingClip((v) => !v);
                setClipStatus(null);
              }}
              className="flex min-h-7 w-full items-center justify-between text-left text-[11px] font-bold text-slate-800 focus-visible:outline-2 focus-visible:outline-indigo-600"
            >
              <span className="inline-flex items-center gap-1.5">
                <Pin className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
                Pin External Stay (Booking / Airbnb / Hotel)
              </span>
              {addingClip ? (
                <ChevronUp className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              ) : (
                <Plus className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              )}
            </button>

            {addingClip && currentUser && (
              <form onSubmit={handleSubmitClip} className="mt-2 space-y-2 border-t border-slate-100 pt-2">
                <div>
                  <label htmlFor={clipTitleId} className="block text-[10px] font-medium text-slate-600">
                    Stay title *
                  </label>
                  <input
                    id={clipTitleId}
                    type="text"
                    required
                    value={clipTitle}
                    onChange={(e) => setClipTitle(e.target.value)}
                    placeholder="e.g. Boutique Loft near O2"
                    className="mt-0.5 min-h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor={clipUrlId} className="block text-[10px] font-medium text-slate-600">
                    Listing URL
                  </label>
                  <input
                    id={clipUrlId}
                    type="url"
                    value={clipUrl}
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    onChange={(e) => setClipUrl(e.target.value)}
                    placeholder="https://www.booking.com/..."
                    className="mt-0.5 min-h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-900"
                  />
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label htmlFor={clipPostcodeId} className="block text-[10px] font-medium text-slate-600">
                      Postcode / Area *
                    </label>
                    <input
                      id={clipPostcodeId}
                      type="text"
                      required
                      autoCorrect="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      value={clipPostcode}
                      onChange={(e) => setClipPostcode(e.target.value)}
                      placeholder="SE10 0DX"
                      className="mt-0.5 min-h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor={clipPriceId} className="block text-[10px] font-medium text-slate-600">
                      Price (£/night)
                    </label>
                    <input
                      id={clipPriceId}
                      type="text"
                      inputMode="numeric"
                      value={clipPrice}
                      onChange={(e) => setClipPrice(e.target.value.replace(/\D/g, ''))}
                      placeholder="135"
                      className="mt-0.5 min-h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-900"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label htmlFor={clipTypeId} className="block text-[10px] font-medium text-slate-600">
                      Type
                    </label>
                    <select
                      id={clipTypeId}
                      value={clipType}
                      onChange={(e) =>
                        setClipType(e.target.value as 'hotel' | 'entire_place' | 'private_room')
                      }
                      className="mt-0.5 min-h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-900"
                    >
                      <option value="hotel">Hotel</option>
                      <option value="entire_place">Entire place</option>
                      <option value="private_room">Private room</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor={clipGroupSelectId} className="block text-[10px] font-medium text-slate-600">
                      Save to group
                    </label>
                    <select
                      id={clipGroupSelectId}
                      value={clipGroupId}
                      onChange={(e) => setClipGroupId(e.target.value)}
                      className="mt-0.5 min-h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-900"
                    >
                      <option value="">None</option>
                      {groups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {clipStatus && (
                  <p
                    role="status"
                    aria-live="polite"
                    className={`rounded-lg px-2 py-1 text-[11px] font-medium ${
                      clipStatus.kind === 'ok'
                        ? 'bg-emerald-50 text-emerald-800'
                        : 'bg-red-50 text-red-700'
                    }`}
                  >
                    {clipStatus.text}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={clipBusy}
                  className="inline-flex min-h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {clipBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Pin className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Pin to my map
                </button>
              </form>
            )}
          </div>

          {/* Catchment Deep-Link Launcher (around active destination) */}
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Live Availability Near {destinationName}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {destDeepLinks.map((link) => (
                <a
                  key={link.provider}
                  href={link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={link.ariaLabel}
                  className={`inline-flex min-h-7 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition focus-visible:outline-2 focus-visible:outline-indigo-600 ${link.accentClass}`}
                >
                  {link.label}
                  <ExternalLink className="h-3 w-3 opacity-75" aria-hidden="true" />
                </a>
              ))}
            </div>
            <p className="mt-1 text-[10px] text-slate-400">
              Tip: click any reachable Tube station on the map for station-specific live links.
            </p>
          </div>

          {/* Reset & Attribution Footer */}
          <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
            {activeCount > 0 ? (
              <button
                type="button"
                onClick={onResetFilters}
                className="inline-flex min-h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                Reset filters
              </button>
            ) : (
              <span className="text-[10px] text-slate-400">All sources shown</span>
            )}
            {airbnbProvider?.attribution && (
              <a
                href="https://insideairbnb.com/london/"
                target="_blank"
                rel="noopener noreferrer"
                className="truncate text-[10px] text-slate-400 underline-offset-2 hover:text-slate-600 hover:underline"
              >
                {airbnbProvider.attribution}
              </a>
            )}
          </div>
        </div>
      )}
    </search>
  );
}
