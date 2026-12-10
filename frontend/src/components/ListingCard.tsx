import { BedDouble, CheckCircle2, Heart, Home, MapPin, Star } from 'lucide-react';
import { BAND_PALETTE } from '../utils/isochroneBands';
import { getListingPrice } from '../utils/listingFilter';
import type { MatchedListing } from '../utils/listingFilter';

interface ListingCardProps {
  matched: MatchedListing;
  isHovered: boolean;
  isSelected: boolean;
  deferRender: boolean;
  onHover: (listingId: string | null) => void;
  onSelect: (matched: MatchedListing) => void;
}

function sourceBadgeMeta(source: string): { label: string; className: string } | null {
  switch (source) {
    case 'inside_airbnb':
      return { label: 'Airbnb', className: 'bg-rose-50 text-rose-700 border-rose-200/80' };
    case 'nuitee':
      return { label: 'Hotel', className: 'bg-indigo-50 text-indigo-700 border-indigo-200/80' };
    case 'clip':
      return { label: 'My Clip', className: 'bg-slate-100 text-slate-700 border-slate-200' };
    case 'spareroom':
      return { label: 'SpareRoom', className: 'bg-teal-50 text-teal-800 border-teal-200/80' };
    default:
      return null;
  }
}

export function ListingCard({
  matched,
  isHovered,
  isSelected,
  deferRender,
  onHover,
  onSelect,
}: ListingCardProps) {
  const { listing, bandIndex, bandLabel, isNew, isPriceDrop, isGone, savedGroup } = matched;
  const bandColor = BAND_PALETTE[bandIndex % BAND_PALETTE.length];
  const isShortStay = listing.category === 'short_stay' || listing.priceUnit === 'per_night';
  const price = getListingPrice(listing);
  const isUnpricedHotel = isShortStay && price === 0;
  const sourceBadge = sourceBadgeMeta(listing.source);
  const thumb = listing.imageUrl;
  const locationText = [listing.area, listing.postcode].filter(Boolean).join(' · ');

  return (
    <li
      style={
        deferRender
          ? {
              contentVisibility: 'auto',
              containIntrinsicSize: 'auto none auto 118px',
            }
          : undefined
      }
    >
      <button
        type="button"
        onMouseEnter={() => onHover(listing.id)}
        onMouseLeave={() => onHover(null)}
        onFocus={() => onHover(listing.id)}
        onBlur={() => onHover(null)}
        onClick={() => onSelect(matched)}
        className={`group flex w-full gap-3 rounded-xl border p-2.5 text-left transition focus-visible:outline-2 focus-visible:outline-teal-700 ${
          isGone ? 'opacity-65' : ''
        } ${
          isSelected
            ? 'border-teal-600 bg-teal-50/40 ring-1 ring-teal-600/30'
            : isHovered
              ? 'border-slate-400 bg-slate-50/90 shadow-xs'
              : 'border-slate-200/90 bg-white hover:border-slate-300 hover:bg-slate-50/50'
        }`}
      >
        {/* Thumbnail */}
        <div className="relative h-22 w-24 shrink-0 overflow-hidden rounded-lg bg-slate-100">
          {thumb ? (
            <img
              src={thumb}
              alt=""
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-slate-300">
              {isShortStay ? (
                <BedDouble className="h-6 w-6" aria-hidden="true" />
              ) : (
                <Home className="h-6 w-6" aria-hidden="true" />
              )}
            </div>
          )}

          {/* Top-left quick badge on image */}
          {savedGroup ? (
            <span
              className="absolute left-1.5 top-1.5 inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[9px] font-bold text-white shadow-xs"
              style={{ backgroundColor: savedGroup.color }}
              title={`Saved in ${savedGroup.name}`}
            >
              <Heart className="h-2.5 w-2.5 fill-white" aria-hidden="true" />
            </span>
          ) : isNew && !isGone ? (
            <span className="absolute left-1.5 top-1.5 rounded bg-emerald-600 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white shadow-xs">
              New
            </span>
          ) : null}
        </div>

        {/* Details */}
        <div className="flex min-w-0 flex-1 flex-col justify-between">
          <div>
            {/* Price + Band row */}
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-baseline gap-1">
                {isUnpricedHotel ? (
                  <span className="text-xs font-bold text-indigo-700">
                    Check live rate
                  </span>
                ) : (
                  <>
                    <span
                      className={`font-mono text-sm font-extrabold tabular-nums ${
                        isGone ? 'text-slate-400 line-through' : 'text-slate-900'
                      }`}
                    >
                      £{price.toLocaleString()}
                    </span>
                    <span className="text-[10px] font-medium text-slate-500">
                      {isShortStay ? '/nt' : 'pcm'}
                    </span>
                  </>
                )}
                {isPriceDrop && !isGone && (
                  <span className="rounded bg-emerald-50 px-1 text-[9px] font-bold text-emerald-700">
                    ↓ Drop
                  </span>
                )}
              </div>

              <span
                className="inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums"
                style={{
                  backgroundColor: bandColor.cssFill,
                  borderColor: bandColor.cssBorder,
                  color: '#0f172a',
                }}
              >
                {bandLabel}
              </span>
            </div>

            {/* Title */}
            <h3 className="mt-1 line-clamp-2 text-xs font-semibold leading-snug text-slate-800 group-hover:text-slate-950">
              {listing.title}
            </h3>
          </div>

          {/* Footer metadata */}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-slate-500">
            {locationText && (
              <span className="inline-flex min-w-0 items-center gap-0.5 truncate">
                <MapPin className="h-2.5 w-2.5 shrink-0 text-slate-400" aria-hidden="true" />
                <span className="truncate">{locationText}</span>
              </span>
            )}

            {isShortStay && listing.rating != null && listing.rating > 0 && (
              <span className="inline-flex shrink-0 items-center gap-0.5 font-semibold text-amber-700">
                <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-500" aria-hidden="true" />
                {listing.rating.toFixed(1)}
              </span>
            )}

            {isShortStay && listing.starRating != null && listing.starRating > 0 && !listing.rating && (
              <span className="shrink-0 font-semibold text-indigo-700">
                {listing.starRating}★ hotel
              </span>
            )}

            {!isShortStay && listing.billsIncluded && (
              <span className="inline-flex shrink-0 items-center gap-0.5 font-medium text-emerald-700">
                <CheckCircle2 className="h-2.5 w-2.5" aria-hidden="true" />
                Bills incl.
              </span>
            )}

            {sourceBadge && (
              <span
                className={`ml-auto shrink-0 rounded border px-1.5 py-0.25 text-[9px] font-semibold ${sourceBadge.className}`}
              >
                {sourceBadge.label}
              </span>
            )}
          </div>
        </div>
      </button>
    </li>
  );
}
