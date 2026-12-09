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
          ? 'pointer-events-auto absolute bottom-0 right-0 top-0 z-20 flex w-[336px] max-w-[calc(100vw-2rem)] flex-col border-l border-slate-200 bg-white shadow-lg'
          : 'pointer-events-auto absolute right-4 top-4 z-20 flex max-h-[calc(100vh-2rem)] w-[calc(100vw-2rem)] max-w-sm flex-col rounded-2xl border border-slate-200/90 bg-white/95 shadow-xl backdrop-blur-md'
      }
    >
      <div className="flex items-start justify-between gap-2 border-b border-slate-200/80 px-4 py-3.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-4 w-4 shrink-0 text-teal-700" aria-hidden="true" />
            <h2 className="truncate text-sm font-bold text-slate-900">{station.name}</h2>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-500">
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
            className={`inline-flex min-h-7 min-w-7 items-center justify-center rounded-lg border transition focus-visible:outline-2 focus-visible:outline-teal-700 ${
              isShortlisted
                ? 'border-amber-300 bg-amber-50 text-amber-600'
                : 'border-slate-200 bg-white text-slate-400 hover:bg-slate-50 hover:text-slate-700'
            }`}
          >
            <Star className={`h-3.5 w-3.5 ${isShortlisted ? 'fill-amber-400' : ''}`} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close station details"
            className="inline-flex min-h-7 min-w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400 transition hover:bg-slate-50 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-teal-700"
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
            className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500"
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
              className="min-h-8 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-teal-600 focus:outline-2 focus:outline-teal-600/20"
            />
            <button
              type="submit"
              disabled={loading || !isBackendLive}
              className="min-h-8 shrink-0 rounded-lg bg-teal-700 px-3 text-xs font-semibold text-white shadow-xs transition hover:bg-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-50"
            >
              {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : 'Check'}
            </button>
          </div>
        </form>

        {!isBackendLive && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Start the Go backend (<code className="font-mono">go run ./cmd/server</code>) to run
            targeted high-resolution checks.
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}

        {loading && !result && (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-teal-700" aria-hidden="true" />
            Fetching high-resolution route...
          </div>
        )}

        {result && (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-xl bg-teal-50/80 px-3 py-2.5">
              <div>
                <div className="font-mono text-lg font-bold tabular-nums text-teal-900">
                  {result.totalMinutes} min
                </div>
                <div className="text-[11px] text-teal-700">
                  {(result.distanceMeters / 1000).toFixed(1)} km door-to-door
                </div>
              </div>
              <span className="rounded-full border border-teal-200 bg-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-teal-800">
                {result.provider === 'google-routes' ? 'Google Routes' : 'TfL Journey'}
              </span>
            </div>

            <ol className="space-y-1.5">
              {result.steps.map((step, idx) => {
                const isWalk = step.mode === 'walk' || step.mode === 'walking';
                return (
                  <li
                    key={idx}
                    className="flex items-start justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/70 px-2.5 py-2 text-xs"
                  >
                    <div className="flex min-w-0 items-start gap-2">
                      {isWalk ? (
                        <Footprints className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                      ) : (
                        <TrainFront className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-700" aria-hidden="true" />
                      )}
                      <div className="min-w-0">
                        <div className="font-medium text-slate-800">
                          {step.instruction || (isWalk ? 'Walk' : step.lineName || 'Transit')}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500">
                          {step.lineName && (
                            <span
                              className="rounded px-1.5 py-0.5 font-semibold text-white"
                              style={{ backgroundColor: step.lineColor || '#0f766e' }}
                            >
                              {step.lineName}
                            </span>
                          )}
                          {step.stopCount ? <span>{step.stopCount} stops</span> : null}
                          {step.distanceMeters > 0 && <span>{step.distanceMeters}m</span>}
                        </div>
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-slate-700">
                      {step.durationMinutes}m
                    </span>
                  </li>
                );
              })}
            </ol>
          </div>
        )}

        {/* Catchment Deep-Link Launcher (both Short Stays and Rentals) */}
        <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            {mode === 'short_stay'
              ? `Search live stays near ${cleanName}`
              : `Search rentals near ${cleanName}`}
          </div>
          {mode === 'short_stay' && (
            <p className="mt-0.5 text-[10px] text-slate-500">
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
                className={`inline-flex min-h-7 items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition focus-visible:outline-2 focus-visible:outline-teal-700 ${link.accentClass}`}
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
