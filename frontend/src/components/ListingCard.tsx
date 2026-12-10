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

function sourceBadgeMeta(source: string): { label: string } | null {
  switch (source) {
    case 'inside_airbnb':
      return { label: 'Airbnb' };
    case 'nuitee':
      return { label: 'Hotel' };
    case 'clip':
      return { label: 'My Clip' };
    case 'spareroom':
      return { label: 'SpareRoom' };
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
        className={`group flex w-full gap-3 rounded-panel border p-2.5 text-left transition focus-visible:outline-2 focus-visible:outline-accent ${
          isGone ? 'opacity-65' : ''
        } ${
          isSelected
            ? 'border-accent bg-accent-soft/60 ring-1 ring-accent/25'
            : isHovered
              ? 'border-line-strong bg-surface shadow-surface'
              : 'border-line bg-surface hover:border-line-strong'
        }`}
      >
        {/* Thumbnail */}
        <div className="relative h-22 w-24 shrink-0 overflow-hidden rounded-control bg-surface-subtle">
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
            <div className="flex h-full w-full items-center justify-center text-ink-subtle/50">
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
              className="absolute left-1.5 top-1.5 inline-flex items-center gap-0.5 rounded-pin px-1.5 py-0.5 text-[9px] font-bold text-white shadow-surface"
              style={{ backgroundColor: savedGroup.color }}
              title={`Saved in ${savedGroup.name}`}
            >
              <Heart className="h-2.5 w-2.5 fill-white" aria-hidden="true" />
            </span>
          ) : isNew && !isGone ? (
            <span className="absolute left-1.5 top-1.5 rounded-pin bg-signal-new px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white shadow-surface">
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
                  <span className="text-xs font-bold text-accent">
                    Check live rate
                  </span>
                ) : (
                  <>
                    <span
                      className={`font-mono text-sm font-bold tabular-nums ${
                        isGone ? 'text-ink-subtle line-through' : 'text-ink'
                      }`}
                    >
                      £{price.toLocaleString()}
                    </span>
                    <span className="text-[10px] font-medium text-ink-muted">
                      {isShortStay ? '/nt' : 'pcm'}
                    </span>
                  </>
                )}
                {isPriceDrop && !isGone && (
                  <span className="rounded-pin bg-signal-new-soft px-1.5 py-0.25 text-[9px] font-bold text-signal-new">
                    ↓ Drop
                  </span>
                )}
              </div>

              <span
                className="inline-flex shrink-0 items-center gap-1 rounded-pin border px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-ink"
                style={{
                  backgroundColor: bandColor.cssFill,
                  borderColor: bandColor.cssBorder,
                }}
              >
                {bandLabel}
              </span>
            </div>

            {/* Title */}
            <h3 className="mt-1 line-clamp-2 text-xs font-semibold leading-snug text-ink">
              {listing.title}
            </h3>
          </div>

          {/* Footer metadata */}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-ink-muted">
            {locationText && (
              <span className="inline-flex min-w-0 items-center gap-0.5 truncate">
                <MapPin className="h-2.5 w-2.5 shrink-0 text-ink-subtle" aria-hidden="true" />
                <span className="truncate">{locationText}</span>
              </span>
            )}

            {isShortStay && listing.rating != null && listing.rating > 0 && (
              <span className="inline-flex shrink-0 items-center gap-0.5 font-semibold text-ink">
                <Star className="h-2.5 w-2.5 fill-signal-warn text-signal-warn" aria-hidden="true" />
                {listing.rating.toFixed(1)}
              </span>
            )}

            {isShortStay && listing.starRating != null && listing.starRating > 0 && !listing.rating && (
              <span className="shrink-0 font-semibold text-accent">
                {listing.starRating}★ hotel
              </span>
            )}

            {!isShortStay && listing.billsIncluded && (
              <span className="inline-flex shrink-0 items-center gap-0.5 font-medium text-signal-new">
                <CheckCircle2 className="h-2.5 w-2.5" aria-hidden="true" />
                Bills incl.
              </span>
            )}

            {sourceBadge && (
              <span className="ml-auto shrink-0 rounded-pin border border-line bg-surface-subtle px-1.5 py-0.25 text-[9px] font-semibold text-ink-muted">
                {sourceBadge.label}
              </span>
            )}
          </div>
        </div>
      </button>
    </li>
  );
}
