import { useId, useState } from 'react';
import { ExternalLink, Footprints, Loader2, Sparkles, Star, TrainFront, X } from 'lucide-react';
import type { DrilldownResult, ListingCategory, StayFilters } from '../services/apiClient';
import type { Station } from '../types/transit';
import {
  buildRentalDeepLinks,
  buildShortStayDeepLinks,
  cleanStationPlaceName,
} from '../utils/deeplinks';

interface DrilldownDrawerProps {
  station: Station;
  destination: Station;
  mode: ListingCategory;
  stayFilters: StayFilters;
  maxRentPcm?: number;
  bookingAffiliateId?: string;
  commuteDirection: 'Arriving' | 'Departing';
  commuteTime: string;
  dayType: 'weekday' | 'weekend';
  isShortlisted: boolean;
  isBackendLive: boolean;
  loading: boolean;
  error: string | null;
  result: DrilldownResult | null;
  onRunDrilldown: (officeAddress?: string) => void;
  onToggleShortlist: () => void;
  onClose: () => void;
  docked?: boolean;
}

export function DrilldownDrawer({
  station,
  destination,
  mode,
  stayFilters,
  maxRentPcm,
  bookingAffiliateId,
  commuteDirection,
  commuteTime,
  dayType,
  isShortlisted,
  isBackendLive,
  loading,
  error,
  result,
  onRunDrilldown,
  onToggleShortlist,
  onClose,
  docked = false,
}: DrilldownDrawerProps) {
  const addressId = useId();
  const [officeAddress, setOfficeAddress] = useState('');
  const cleanName = cleanStationPlaceName(station.name);
  const deepLinks =
    mode === 'short_stay'
      ? buildShortStayDeepLinks({
          placeName: station.name,
          lat: station.lat,
          lon: station.lon,
          checkIn: stayFilters.checkIn,
          checkOut: stayFilters.checkOut,
          guests: stayFilters.guests,
          maxPricePerNight: stayFilters.maxPrice,
          bookingAffiliateId,
        })
      : buildRentalDeepLinks({
          placeName: station.name,
          maxRentPcm,
        });

  return (
    <aside
      aria-label="Station high-resolution route details"
      className={
        docked
          ? 'pointer-events-auto absolute bottom-0 right-0 top-0 z-20 flex w-[336px] max-w-[calc(100vw-2rem)] flex-col border-l border-line bg-surface shadow-surface'
          : 'pointer-events-auto absolute right-4 top-4 z-20 flex max-h-[calc(100vh-2rem)] w-[calc(100vw-2rem)] max-w-sm flex-col rounded-panel border border-line bg-surface shadow-popover'
      }
    >
      <div className="flex items-start justify-between gap-2 border-b border-line px-4 py-3.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <h2 className="truncate text-sm font-bold text-ink">{station.name}</h2>
          </div>
          <p className="mt-0.5 text-[11px] text-ink-muted">
            {commuteDirection === 'Departing'
              ? `${officeAddress.trim() || destination.name} → ${station.name} · Leave ${commuteTime}`
              : `${station.name} → ${officeAddress.trim() || destination.name} · Arrive ${commuteTime}`}{' '}
            ({dayType})
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onToggleShortlist}
            aria-label={isShortlisted ? 'Remove from shortlist' : 'Add to shortlist'}
            title={isShortlisted ? 'Remove from shortlist' : 'Save to shortlist'}
            className={`inline-flex min-h-7 min-w-7 items-center justify-center rounded-control border transition focus-visible:outline-2 focus-visible:outline-accent ${
              isShortlisted
                ? 'border-signal-warn/50 bg-signal-warn-soft text-signal-warn'
                : 'border-line bg-surface text-ink-subtle hover:border-line-strong hover:bg-canvas hover:text-ink'
            }`}
          >
            <Star className={`h-3.5 w-3.5 ${isShortlisted ? 'fill-signal-warn' : ''}`} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close station details"
            className="inline-flex min-h-7 min-w-7 items-center justify-center rounded-control border border-line bg-surface text-ink-subtle transition hover:border-line-strong hover:bg-canvas hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="space-y-3 overflow-y-auto px-4 py-3.5">
        {/* Optional exact office address for Google Routes API */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onRunDrilldown(officeAddress);
          }}
          className="space-y-1.5"
        >
          <label
            htmlFor={addressId}
            className="block text-[11px] font-semibold uppercase tracking-wider text-ink-subtle"
          >
            Optional Exact Office Address
          </label>
          <div className="flex gap-1.5">
            <input
              id={addressId}
              type="text"
              value={officeAddress}
              onChange={(e) => setOfficeAddress(e.target.value)}
              placeholder="e.g. 100 Bishopsgate, London"
              className="min-h-8 flex-1 rounded-control border border-line bg-surface px-2.5 text-xs text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-2 focus:outline-accent/20"
            />
            <button
              type="submit"
              disabled={loading || !isBackendLive}
              className="min-h-8 shrink-0 rounded-control bg-accent px-3 text-xs font-semibold text-accent-ink shadow-surface transition hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
            >
              {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : 'Check'}
            </button>
          </div>
        </form>

        {!isBackendLive && (
          <div className="rounded-control border border-signal-warn/40 bg-signal-warn-soft px-3 py-2 text-xs text-ink">
            Start the Go backend (<code className="font-mono">go run ./cmd/server</code>) to run
            targeted high-resolution checks.
          </div>
        )}

        {error && (
          <div className="rounded-control border border-signal-saved/30 bg-signal-saved-soft px-3 py-2 text-xs text-signal-saved">
            {error}
          </div>
        )}

        {loading && !result && (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-ink-muted">
            <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
            Fetching high-resolution route...
          </div>
        )}

        {result && (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-panel border border-accent-border bg-accent-soft px-3 py-2.5">
              <div>
                <div className="font-mono text-lg font-bold tabular-nums text-accent">
                  {result.totalMinutes} min
                </div>
                <div className="text-[11px] text-ink-muted">
                  {(result.distanceMeters / 1000).toFixed(1)} km door-to-door
                </div>
              </div>
              <span className="rounded-pin border border-accent-border bg-surface px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-accent">
                {result.provider === 'google-routes' ? 'Google Routes' : 'TfL Journey'}
              </span>
            </div>

            <ol className="space-y-1.5">
              {result.steps.map((step, idx) => {
                const isWalk = step.mode === 'walk' || step.mode === 'walking';
                return (
                  <li
                    key={idx}
                    className="flex items-start justify-between gap-2 rounded-control border border-line bg-canvas px-2.5 py-2 text-xs"
                  >
                    <div className="flex min-w-0 items-start gap-2">
                      {isWalk ? (
                        <Footprints className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-subtle" aria-hidden="true" />
                      ) : (
                        <TrainFront className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                      )}
                      <div className="min-w-0">
                        <div className="font-medium text-ink">
                          {step.instruction || (isWalk ? 'Walk' : step.lineName || 'Transit')}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-ink-muted">
                          {step.lineName && (
                            <span
                              className="rounded-pin px-1.5 py-0.5 font-semibold text-white"
                              style={{ backgroundColor: step.lineColor || '#003688' }}
                            >
                              {step.lineName}
                            </span>
                          )}
                          {step.stopCount ? <span>{step.stopCount} stops</span> : null}
                          {step.distanceMeters > 0 && <span>{step.distanceMeters}m</span>}
                        </div>
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-ink">
                      {step.durationMinutes}m
                    </span>
                  </li>
                );
              })}
            </ol>
          </div>
        )}

        {/* Catchment Deep-Link Launcher (both Short Stays and Rentals) */}
        <div className="rounded-panel border border-line bg-canvas p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-ink-subtle">
            {mode === 'short_stay'
              ? `Search live stays near ${cleanName}`
              : `Search rentals near ${cleanName}`}
          </div>
          {mode === 'short_stay' && (
            <p className="mt-0.5 text-[10px] text-ink-muted">
              Pre-filled for {stayFilters.checkIn} → {stayFilters.checkOut} · {stayFilters.guests}{' '}
              {stayFilters.guests === 1 ? 'guest' : 'guests'}
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-1.5">
            {deepLinks.map((link) => (
              <a
                key={link.provider}
                href={link.href}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={link.ariaLabel}
                className="inline-flex min-h-7 items-center gap-1 rounded-control border border-line bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink transition hover:border-line-strong hover:bg-accent-soft hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
              >
                {link.label}
                <ExternalLink className="h-3 w-3 opacity-75" aria-hidden="true" />
              </a>
            ))}
          </div>
        </div>
      </div>
    </aside>
  );
}
