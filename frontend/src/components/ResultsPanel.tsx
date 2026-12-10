import { useEffect, useId, useState } from 'react';
import {
  ArrowUpDown,
  ChevronLeft,
  Eye,
  EyeOff,
  List,
  LogIn,
  MapPin,
} from 'lucide-react';
import { ListingCard } from './ListingCard';
import type { AuthUser, ListingCategory } from '../services/apiClient';
import type { MatchedListing } from '../utils/listingFilter';
import { getSortOptionsForMode } from '../utils/listingSort';
import type { ListingSortOption } from '../utils/listingSort';
import { MAP_PIN_LIMIT_OPTIONS } from '../utils/mapCluster';
import type { MapPinLimit } from '../utils/mapCluster';

const PAGE_SIZE = 40;

interface ResultsPanelProps {
  open: boolean;
  onToggleOpen: (open: boolean) => void;
  mode: ListingCategory;
  listings: MatchedListing[];
  inRadiusCount: number;
  inMapViewCount: number;
  onlyInMapView: boolean;
  onToggleOnlyInMapView: (next: boolean) => void;
  sortBy: ListingSortOption;
  onChangeSort: (next: ListingSortOption) => void;
  mapPinLimit: MapPinLimit;
  onChangeMapPinLimit: (next: MapPinLimit) => void;
  showListings: boolean;
  onToggleShowListings: (next: boolean) => void;
  hoveredListingId: string | null;
  selectedListingId: string | null;
  onHoverListing: (id: string | null) => void;
  onSelectListing: (matched: MatchedListing) => void;
  currentUser: AuthUser | null;
  isBackendLive: boolean;
  onOpenAuth: (reason?: string) => void;
}

export function ResultsPanel({
  open,
  onToggleOpen,
  mode,
  listings,
  inRadiusCount,
  inMapViewCount,
  onlyInMapView,
  onToggleOnlyInMapView,
  sortBy,
  onChangeSort,
  mapPinLimit,
  onChangeMapPinLimit,
  showListings,
  onToggleShowListings,
  hoveredListingId,
  selectedListingId,
  onHoverListing,
  onSelectListing,
  currentUser,
  isBackendLive,
  onOpenAuth,
}: ResultsPanelProps) {
  const sortSelectId = useId();
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [sortAnnouncement, setSortAnnouncement] = useState('');

  const sortOptions = getSortOptionsForMode(mode);

  // Reset incremental page count whenever list or sort changes
  useEffect(() => {
    setVisibleLimit(PAGE_SIZE);
  }, [listings, sortBy]);

  const handleSortChange = (next: ListingSortOption) => {
    onChangeSort(next);
    const descriptor = sortOptions.find((o) => o.value === next);
    if (descriptor) {
      setSortAnnouncement(
        `Sorted by ${descriptor.label}, ${listings.length} item${listings.length === 1 ? '' : 's'}`
      );
    }
  };

  if (!open) {
    return (
      <div className="pointer-events-auto absolute left-3 top-3 z-20">
        <button
          type="button"
          onClick={() => onToggleOpen(true)}
          aria-expanded={false}
          aria-label="Open listings list"
          className="inline-flex items-center gap-2 rounded-panel border border-line bg-surface px-3 py-2 text-xs font-semibold text-ink shadow-floating transition hover:border-line-strong hover:bg-canvas focus-visible:outline-2 focus-visible:outline-accent"
        >
          <List className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
          <span>Listings</span>
          <span className="rounded-pin bg-accent-soft px-1.5 py-0.25 font-mono text-[10px] font-bold tabular-nums text-accent">
            {listings.length}
          </span>
        </button>
      </div>
    );
  }

  const displayed = listings.slice(0, visibleLimit);
  const remaining = listings.length - displayed.length;
  const needsAuth = isBackendLive && !currentUser;

  return (
    <aside
      aria-label={onlyInMapView ? 'Listings in current map view' : 'Listings in commute radius'}
      className="pointer-events-auto absolute bottom-0 left-0 top-0 z-20 flex w-[348px] max-w-[calc(100vw-2rem)] flex-col border-r border-line bg-surface shadow-surface"
    >
      {/* Visually hidden single status announcement for dynamic sort */}
      <p role="status" className="sr-only">
        {sortAnnouncement}
      </p>

      {/* Header */}
      <div className="shrink-0 border-b border-line bg-surface px-3.5 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="text-xs font-bold tracking-tight text-ink">
                {mode === 'short_stay' ? 'Short Stays' : 'Rentals'}
              </h2>
              <span className="rounded-pin bg-surface-subtle px-1.5 py-0.25 font-mono text-[10px] font-bold tabular-nums text-ink-muted">
                {listings.length}
              </span>
            </div>
            <p className="mt-0.5 font-mono text-[10px] tabular-nums text-ink-subtle">
              {onlyInMapView
                ? `${inMapViewCount} in map view · ${inRadiusCount} in radius`
                : `${inRadiusCount} in commute radius · ${inMapViewCount} on screen`}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => onToggleShowListings(!showListings)}
              aria-pressed={showListings}
              title={showListings ? 'Hide pins on map' : 'Show pins on map'}
              aria-label={showListings ? 'Hide pins on map' : 'Show pins on map'}
              className={`inline-flex h-7 w-7 items-center justify-center rounded-control border transition focus-visible:outline-2 focus-visible:outline-accent ${
                showListings
                  ? 'border-accent-border bg-accent-soft text-accent'
                  : 'border-line bg-surface text-ink-subtle hover:border-line-strong hover:text-ink'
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
              onClick={() => onToggleOpen(false)}
              aria-expanded={true}
              aria-label="Collapse listings sidebar"
              title="Collapse listings sidebar"
              className="inline-flex h-7 w-7 items-center justify-center rounded-control border border-line bg-surface text-ink-muted transition hover:border-line-strong hover:bg-canvas hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Sort Bar */}
        <div className="mt-2.5 flex items-center gap-2">
          <label
            htmlFor={sortSelectId}
            className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-ink-muted"
          >
            <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
            Sort
          </label>
          <select
            id={sortSelectId}
            value={sortBy}
            onChange={(e) => handleSortChange(e.target.value as ListingSortOption)}
            className="h-8 min-w-0 flex-1 rounded-control border border-line bg-canvas px-2 text-xs font-semibold text-ink transition hover:border-line-strong hover:bg-surface focus:border-accent focus:bg-surface focus:outline-none"
          >
            {sortOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {/* Map pin limit selector */}
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-ink-muted">
            <MapPin className="h-3 w-3" aria-hidden="true" />
            Map pins
          </span>
          <div
            role="group"
            aria-label="Maximum pins shown on map"
            className="inline-flex items-center rounded-control border border-line bg-surface-subtle p-0.5"
          >
            {MAP_PIN_LIMIT_OPTIONS.map((opt) => {
              const active = mapPinLimit === opt.value;
              return (
                <button
                  key={opt.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChangeMapPinLimit(opt.value)}
                  className={`rounded-[6px] px-2 py-0.5 font-mono text-[10px] font-bold transition focus-visible:outline-2 focus-visible:outline-accent ${
                    active
                      ? 'bg-accent text-accent-ink shadow-surface'
                      : 'text-ink-muted hover:bg-surface hover:text-ink'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Map-viewport scope toggle */}
        <div className="mt-2 flex items-center justify-between gap-2">
          <label className="inline-flex cursor-pointer select-none items-center gap-1.5 text-[11px] font-medium text-ink-muted">
            <input
              type="checkbox"
              checked={onlyInMapView}
              onChange={(e) => onToggleOnlyInMapView(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-accent"
            />
            <span>Only show listings in map view</span>
          </label>
        </div>
      </div>

      {/* Scrollable Listing Cards */}
      <div className="flex-1 overflow-y-auto overscroll-contain bg-canvas/45 p-2.5">
        {needsAuth ? (
          <div className="flex flex-col items-center justify-center rounded-panel border border-dashed border-line bg-surface px-4 py-10 text-center">
            <LogIn className="h-6 w-6 text-accent" aria-hidden="true" />
            <p className="mt-2 text-xs font-bold text-ink">
              {mode === 'short_stay'
                ? 'Sign in to browse short stays'
                : 'Sign in to browse rental listings'}
            </p>
            <p className="mt-1 text-[11px] text-ink-muted">
              {mode === 'short_stay'
                ? 'Your commute map is live, and signing in unlocks Airbnb, hotel pins, live rates, and saved clips.'
                : 'Your commute map is live, and signing in unlocks SpareRoom pins, filters, and shortlists.'}
            </p>
            <button
              type="button"
              onClick={() =>
                onOpenAuth(
                  mode === 'short_stay'
                    ? 'Sign in to view short-stay listings.'
                    : 'Sign in to view SpareRoom rental listings.'
                )
              }
              className="mt-3 inline-flex items-center gap-1.5 rounded-control bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink transition hover:bg-accent-hover"
            >
              <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
              Sign in
            </button>
          </div>
        ) : listings.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-panel border border-dashed border-line bg-surface px-4 py-10 text-center">
            <MapPin className="h-6 w-6 text-ink-subtle" aria-hidden="true" />
            <p className="mt-2 text-xs font-bold text-ink">
              {onlyInMapView && inRadiusCount > 0
                ? 'No listings in this map view'
                : 'No matching listings'}
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-ink-muted">
              {onlyInMapView && inRadiusCount > 0
                ? `Pan or zoom out — ${inRadiusCount} listing${inRadiusCount === 1 ? '' : 's'} fall inside your commute radius outside this viewport.`
                : 'Try widening your travel-time budget or relaxing filters in the right sidebar.'}
            </p>
            {onlyInMapView && inRadiusCount > 0 && (
              <button
                type="button"
                onClick={() => onToggleOnlyInMapView(false)}
                className="mt-3 inline-flex items-center rounded-control border border-line bg-surface px-3 py-1.5 text-[11px] font-semibold text-ink transition hover:border-line-strong hover:bg-canvas"
              >
                Show all {inRadiusCount} in radius
              </button>
            )}
          </div>
        ) : (
          <>
            <ul className="space-y-2">
              {displayed.map((matched, index) => (
                <ListingCard
                  key={matched.listing.id}
                  matched={matched}
                  isHovered={hoveredListingId === matched.listing.id}
                  isSelected={selectedListingId === matched.listing.id}
                  deferRender={index >= 8}
                  onHover={onHoverListing}
                  onSelect={onSelectListing}
                />
              ))}
            </ul>

            {remaining > 0 && (
              <div className="mt-3 pb-2 text-center">
                <button
                  type="button"
                  onClick={() => setVisibleLimit((n) => n + PAGE_SIZE)}
                  className="inline-flex w-full items-center justify-center rounded-control border border-line bg-surface px-3 py-2 text-xs font-semibold text-ink transition hover:border-line-strong hover:bg-canvas focus-visible:outline-2 focus-visible:outline-accent"
                >
                  Show more ({Math.min(PAGE_SIZE, remaining)} of {remaining} remaining)
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
