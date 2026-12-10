import { memo } from 'react';
import { Marker } from 'react-map-gl/maplibre';
import { BAND_PALETTE } from '../utils/isochroneBands';
import type { MatchedListing } from '../utils/listingFilter';
import { getListingPrice } from '../utils/listingFilter';

export interface ListingPinMarkerProps {
  matched: MatchedListing;
  isPinHovered: boolean;
  isListHovered: boolean;
  isSelected: boolean;
  onPinHoverChange: (listingId: string, hovered: boolean) => void;
  onSelect: (matched: MatchedListing) => void;
}

export const ListingPinMarker = memo(function ListingPinMarker({
  matched: m,
  isPinHovered,
  isListHovered,
  isSelected,
  onPinHoverChange,
  onSelect,
}: ListingPinMarkerProps) {
  const bandColor = BAND_PALETTE[m.bandIndex % BAND_PALETTE.length];
  const groupColor = m.savedGroup?.color;
  const isShortStay =
    m.listing.category === 'short_stay' || m.listing.priceUnit === 'per_night';
  const price = getListingPrice(m.listing);
  const isUnpricedHotel = isShortStay && price === 0;
  const hasGuestRating = m.listing.rating != null && m.listing.rating > 0;
  const hotelRatingLabel = hasGuestRating
    ? `${m.listing.rating!.toFixed(1)}★`
    : m.listing.starRating
      ? `${m.listing.starRating}★`
      : null;
  const pinAriaPrice = isUnpricedHotel
    ? `${
        hasGuestRating
          ? `rated ${m.listing.rating!.toFixed(1)} out of 5, `
          : m.listing.starRating
            ? `${m.listing.starRating}-star `
            : ''
      }hotel, live price on click`
    : isShortStay
      ? `£${price} per night`
      : `£${price} per month`;
  const isNewActive = m.isNew && !m.isGone;
  const filledWithGroup = Boolean(groupColor) && !m.isGone;
  const marked = isPinHovered || isListHovered || isSelected;
  const ringColor = groupColor || 'var(--color-accent)';
  // A filled group pin needs a white gap or the ring matches the fill and disappears.
  const ring = !marked
    ? undefined
    : filledWithGroup
      ? `0 0 0 2px #fff, 0 0 0 ${isSelected ? 5 : 4}px ${groupColor}`
      : `0 0 0 ${isSelected ? 3 : 2}px ${ringColor}`;
  const newInsetShadow = isNewActive
    ? groupColor || marked
      ? 'inset 0 0 0 2px #34d399'
      : 'inset 0 0 0 2px var(--color-signal-new)'
    : undefined;
  const boxShadow = [newInsetShadow, ring].filter(Boolean).join(', ') || undefined;

  const buttonStyle = filledWithGroup
    ? {
        backgroundColor: groupColor,
        borderColor: groupColor,
        color: '#ffffff',
        boxShadow,
      }
    : boxShadow
      ? { boxShadow }
      : undefined;

  const buttonClassName = `flex cursor-pointer items-center justify-center gap-1 rounded-pin border px-2.5 py-0.5 font-mono text-[11px] font-bold tabular-nums shadow-floating motion-safe:transition-transform motion-safe:active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
    m.isGone
      ? 'border-line bg-surface-subtle text-ink-subtle line-through opacity-75'
      : filledWithGroup
        ? ''
        : isNewActive
          ? 'border-signal-new bg-surface text-ink'
          : isUnpricedHotel
            ? 'border-line-strong bg-surface text-ink-muted'
            : 'border-line-strong bg-surface text-ink'
  }`;

  const tipStyle = filledWithGroup ? { borderTopColor: groupColor } : undefined;
  const tipClassName = `-mt-px h-0 w-0 border-x-[5px] border-t-[5px] border-x-transparent ${
    tipStyle
      ? ''
      : isNewActive
        ? 'border-t-signal-new'
        : 'border-t-surface'
  }`;

  return (
    <Marker
      longitude={m.pinLon}
      latitude={m.pinLat}
      anchor="bottom"
      style={{ zIndex: marked ? 30 : filledWithGroup ? 22 : 10 }}
    >
      <div
        className="relative flex flex-col items-center"
        onMouseEnter={() => onPinHoverChange(m.listing.id, true)}
        onMouseLeave={() => onPinHoverChange(m.listing.id, false)}
      >
        <button
          type="button"
          aria-label={`${m.listing.title}, ${pinAriaPrice}, ${m.bandLabel}${isNewActive ? ', new listing' : ''}${m.savedGroup ? `, saved in ${m.savedGroup.name}` : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            onSelect(m);
          }}
          style={buttonStyle}
          className={buttonClassName}
        >
          <span className="flex items-center gap-1 whitespace-nowrap">
            {filledWithGroup ? (
              <span className="text-[10px] leading-none text-white" aria-hidden="true">
                ♥
              </span>
            ) : (
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: m.isGone ? '#94a3b8' : bandColor.cssBorder }}
                aria-hidden="true"
              />
            )}
            {isUnpricedHotel ? (
              <span className="font-sans text-[10px] font-bold tabular-nums">
                Hotel{hotelRatingLabel ? ` · ${hotelRatingLabel}` : ''}
              </span>
            ) : (
              <>
                £{price.toLocaleString()}
                {isShortStay && (
                  <span className="font-sans text-[9px] font-semibold opacity-75">/nt</span>
                )}
              </>
            )}
            {m.isPriceDrop && !m.isGone && (
              <span
                className={`text-[10px] font-bold ${filledWithGroup ? 'text-white' : 'text-signal-new'}`}
                aria-label="Price drop"
              >
                ↓
              </span>
            )}
          </span>
        </button>
        <span style={tipStyle} className={tipClassName} aria-hidden="true" />
      </div>
    </Marker>
  );
});
