import { memo, useLayoutEffect, useRef, useState } from 'react';
import { Marker } from 'react-map-gl/maplibre';
import { BAND_PALETTE } from '../utils/isochroneBands';
import type { MatchedListing } from '../utils/listingFilter';
import { getListingPrice } from '../utils/listingFilter';

interface MorphSnapshot {
  width: number;
  height: number;
  borderRadius: number;
  backgroundColor: string;
  borderColor: string;
  borderWidth: string;
  padding: string;
}

function captureSnapshot(el: HTMLElement): MorphSnapshot {
  const rect = el.getBoundingClientRect();
  const cs = window.getComputedStyle(el);
  const rawRadius = parseFloat(cs.borderTopLeftRadius) || 0;
  // Clamp huge pill radii (999px) to the visual pill cap (min(w, h) / 2) so
  // corner-radius interpolation progresses smoothly across 100% of the morph.
  const effectiveRadius = Math.min(rawRadius, Math.min(rect.width, rect.height) / 2);

  return {
    width: rect.width,
    height: rect.height,
    borderRadius: effectiveRadius,
    backgroundColor: cs.backgroundColor,
    borderColor: cs.borderTopColor,
    borderWidth: cs.borderTopWidth,
    padding: `${cs.paddingTop} ${cs.paddingRight} ${cs.paddingBottom} ${cs.paddingLeft}`,
  };
}

function allowsMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: no-preference)').matches
  );
}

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
  const buttonRef = useRef<HTMLButtonElement>(null);
  const cardBodyRef = useRef<HTMLDivElement>(null);
  const pillBodyRef = useRef<HTMLSpanElement>(null);
  const firstSnapshotRef = useRef<MorphSnapshot | null>(null);
  const shellAnimRef = useRef<Animation | null>(null);
  const contentAnimRef = useRef<Animation | null>(null);
  const [isMorphing, setIsMorphing] = useState(false);

  const bandColor = BAND_PALETTE[m.bandIndex % BAND_PALETTE.length];
  const active = isPinHovered || isListHovered || isSelected;
  const groupColor = m.savedGroup?.color;
  const isShortStay =
    m.listing.category === 'short_stay' || m.listing.priceUnit === 'per_night';
  const price = getListingPrice(m.listing);
  const isUnpricedHotel = isShortStay && price === 0;
  const sourceTag =
    m.listing.source === 'inside_airbnb'
      ? 'Airbnb'
      : m.listing.source === 'nuitee'
        ? 'Hotel'
        : m.listing.source === 'clip'
          ? 'My Clip'
          : null;
  const pinAriaPrice = isUnpricedHotel
    ? `${m.listing.starRating ? `${m.listing.starRating}-star ` : ''}hotel, live price on click`
    : isShortStay
      ? `£${price} per night`
      : `£${price} per month`;
  const isNewActive = m.isNew && !m.isGone;
  const newInsetShadow = isNewActive
    ? groupColor || active
      ? 'inset 0 0 0 2px #34d399'
      : 'inset 0 0 0 2px var(--color-signal-new)'
    : undefined;

  const beginTransition = (nextHovered: boolean) => {
    if (nextHovered === isPinHovered) return;
    const el = buttonRef.current;
    if (el && allowsMotion() && typeof el.animate === 'function') {
      // Snapshot the live visual geometry (including any mid-flight animation frame)
      // before cancelling so interrupted hover/leave transitions reverse seamlessly.
      firstSnapshotRef.current = captureSnapshot(el);
    } else {
      firstSnapshotRef.current = null;
    }
    shellAnimRef.current?.cancel();
    contentAnimRef.current?.cancel();
    onPinHoverChange(m.listing.id, nextHovered);
  };

  useLayoutEffect(() => {
    const el = buttonRef.current;
    const first = firstSnapshotRef.current;
    firstSnapshotRef.current = null;

    if (!el || !first || !allowsMotion() || typeof el.animate !== 'function') {
      return;
    }

    const last = captureSnapshot(el);
    if (
      Math.abs(first.width - last.width) < 1 &&
      Math.abs(first.height - last.height) < 1
    ) {
      return;
    }

    el.style.overflow = 'hidden';
    setIsMorphing(true);

    const shellAnim = el.animate(
      [
        {
          width: `${first.width}px`,
          height: `${first.height}px`,
          borderRadius: `${first.borderRadius}px`,
          backgroundColor: first.backgroundColor,
          borderColor: first.borderColor,
          borderWidth: first.borderWidth,
          padding: first.padding,
        },
        {
          width: `${last.width}px`,
          height: `${last.height}px`,
          borderRadius: `${last.borderRadius}px`,
          backgroundColor: last.backgroundColor,
          borderColor: last.borderColor,
          borderWidth: last.borderWidth,
          padding: last.padding,
        },
      ],
      {
        duration: isPinHovered ? 230 : 180,
        easing: isPinHovered
          ? 'cubic-bezier(0.22, 1, 0.36, 1)'
          : 'cubic-bezier(0.4, 0, 0.2, 1)',
      }
    );
    shellAnimRef.current = shellAnim;

    const cleanupShell = () => {
      if (shellAnimRef.current === shellAnim) {
        shellAnimRef.current = null;
        el.style.overflow = '';
        setIsMorphing(false);
      }
    };
    shellAnim.onfinish = cleanupShell;
    shellAnim.oncancel = cleanupShell;

    if (isPinHovered && cardBodyRef.current) {
      contentAnimRef.current = cardBodyRef.current.animate(
        [
          { opacity: 0, transform: 'translateY(6px)' },
          { opacity: 1, transform: 'translateY(0px)' },
        ],
        {
          duration: 150,
          delay: 50,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'backwards',
        }
      );
    } else if (!isPinHovered && pillBodyRef.current) {
      contentAnimRef.current = pillBodyRef.current.animate(
        [{ opacity: 0 }, { opacity: 1 }],
        {
          duration: 110,
          delay: 55,
          easing: 'ease-out',
          fill: 'backwards',
        }
      );
    }

    return () => {
      shellAnim.cancel();
      contentAnimRef.current?.cancel();
      el.style.overflow = '';
    };
  }, [isPinHovered]);

  // Border & pointer tip styling:
  // - Expanded card carries a crisp 2px group-colored border (and pointer tip) whenever
  //   the listing belongs to a saved group, or signal-new emerald when it is a new listing.
  const buttonStyle = isPinHovered
    ? groupColor
      ? { borderColor: groupColor }
      : undefined
    : groupColor && !m.isGone
      ? {
          backgroundColor: groupColor,
          borderColor: active ? '#0f172a' : groupColor,
          color: '#ffffff',
          boxShadow: newInsetShadow,
        }
      : newInsetShadow
        ? { boxShadow: newInsetShadow }
        : undefined;

  const buttonClassName = isPinHovered
    ? `block w-64 cursor-pointer rounded-panel bg-surface p-3 text-left shadow-popover focus-visible:outline-2 focus-visible:outline-accent ${
        groupColor
          ? 'border-2'
          : isNewActive
            ? 'border-2 border-signal-new'
            : 'border border-line-strong'
      }`
    : `group flex cursor-pointer items-center justify-center gap-1 rounded-pin border px-2.5 py-0.5 font-mono text-[11px] font-bold tabular-nums shadow-floating transition-transform focus-visible:outline-2 focus-visible:outline-accent ${
        m.isGone
          ? 'border-line bg-surface-subtle text-ink-subtle line-through opacity-75'
          : groupColor
            ? active
              ? 'scale-110 ring-2 ring-surface'
              : ''
            : active
              ? 'scale-110 border-accent bg-accent text-accent-ink'
              : isNewActive
                ? 'border-signal-new bg-surface text-ink'
                : isUnpricedHotel
                  ? 'border-line-strong bg-surface text-ink-muted'
                  : 'border-line-strong bg-surface text-ink'
      }`;

  const tipStyle =
    groupColor && (isPinHovered || !m.isGone)
      ? { borderTopColor: groupColor }
      : undefined;

  const tipClassName = `-mt-px h-0 w-0 border-x-[5px] border-t-[5px] border-x-transparent transition-colors duration-150 ${
    tipStyle
      ? ''
      : isPinHovered
        ? isNewActive
          ? 'border-t-signal-new'
          : 'border-t-surface drop-shadow-xs'
        : active
          ? 'border-t-accent'
          : isNewActive
            ? 'border-t-signal-new'
            : 'border-t-surface'
  }`;

  const zIndex = isPinHovered
    ? 50
    : isMorphing
      ? 45
      : active
        ? 40
        : groupColor
          ? 22
          : 10;

  return (
    <Marker
      longitude={m.listing.lon}
      latitude={m.listing.lat}
      anchor="bottom"
      style={{ zIndex }}
    >
      <div
        className="relative flex flex-col items-center"
        onMouseEnter={() => beginTransition(true)}
        onMouseLeave={() => beginTransition(false)}
      >
        <button
          ref={buttonRef}
          type="button"
          aria-label={`${m.listing.title}, ${pinAriaPrice}, ${m.bandLabel}${isNewActive ? ', new listing' : ''}${m.savedGroup ? `, saved in ${m.savedGroup.name}` : ''}`}
          onFocus={() => beginTransition(true)}
          onBlur={() => beginTransition(false)}
          onClick={(e) => {
            e.stopPropagation();
            onSelect(m);
          }}
          style={buttonStyle}
          className={buttonClassName}
        >
          {isPinHovered ? (
            <div ref={cardBodyRef} className="w-[228px]">
              {(isNewActive || m.savedGroup || sourceTag) && (
                <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                  {isNewActive && (
                    <span className="inline-flex items-center rounded-pin bg-signal-new px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                      New
                    </span>
                  )}
                  {sourceTag && (
                    <span className="inline-flex items-center rounded-pin border border-line bg-surface-subtle px-2 py-0.5 text-[10px] font-semibold text-ink-muted">
                      {sourceTag}
                    </span>
                  )}
                  {m.savedGroup && (
                    <span
                      className="inline-flex items-center gap-1 rounded-pin px-2 py-0.5 text-[10px] font-bold text-white"
                      style={{ backgroundColor: m.savedGroup.color }}
                    >
                      ♥ {m.savedGroup.name}
                    </span>
                  )}
                  {m.savedNote && (
                    <span className="truncate text-[10px] italic text-ink-subtle">
                      {m.savedNote}
                    </span>
                  )}
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                {isUnpricedHotel ? (
                  <span className="text-xs font-bold text-accent">
                    {m.listing.starRating ? `${m.listing.starRating}★ Hotel` : 'Hotel'}
                    <span className="ml-1 font-normal text-[10px] text-ink-subtle">
                      · live price
                    </span>
                  </span>
                ) : (
                  <span className="font-mono text-sm font-bold tabular-nums text-ink">
                    £{price.toLocaleString()}
                    <span className="ml-0.5 font-sans text-[10px] font-medium text-ink-muted">
                      {isShortStay ? '/nt' : '/mo'}
                    </span>
                    {m.isPriceDrop && !m.isGone && (
                      <span
                        className="ml-1 text-[11px] font-bold text-signal-new"
                        aria-label="Price drop"
                      >
                        ↓
                      </span>
                    )}
                  </span>
                )}
                <span
                  className="rounded-pin border px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink"
                  style={{
                    backgroundColor: bandColor.cssFill,
                    borderColor: bandColor.cssBorder,
                  }}
                >
                  {m.bandLabel}
                </span>
              </div>
              <div className="mt-1 line-clamp-1 text-xs font-semibold text-ink">
                {m.listing.title}
              </div>
              <div className="mt-0.5 text-[10px] font-medium text-ink-muted">
                {isShortStay
                  ? [
                      m.listing.roomType,
                      m.listing.rating ? `★ ${m.listing.rating.toFixed(1)}` : '',
                      m.listing.area,
                      m.listing.postcode,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : [
                      m.listing.roomType,
                      m.listing.roomsInProperty ? `${m.listing.roomsInProperty} rooms` : '',
                      m.listing.numFlatmates ? `${m.listing.numFlatmates} mates` : '',
                      m.listing.area,
                      m.listing.postcode,
                    ]
                      .filter(Boolean)
                      .join(' · ') + (m.listing.billsIncluded ? ' · Bills incl.' : '')}
              </div>
              {m.listing.description && (
                <p className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-ink-muted">
                  {m.listing.description}
                </p>
              )}
              <div className="mt-1.5 text-[10px] font-semibold text-accent">
                Click to view {isShortStay ? 'stay & live links' : 'listing'}
              </div>
            </div>
          ) : (
            <span
              ref={pillBodyRef}
              className="flex items-center gap-1 whitespace-nowrap"
            >
              {groupColor && !m.isGone ? (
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
                <span className="font-sans text-[10px] font-bold">
                  Hotel{m.listing.starRating ? ` · ${m.listing.starRating}★` : ''}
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
                  className={`text-[10px] font-bold ${groupColor || active ? 'text-white' : 'text-signal-new'}`}
                  aria-label="Price drop"
                >
                  ↓
                </span>
              )}
            </span>
          )}
        </button>
        <span style={tipStyle} className={tipClassName} aria-hidden="true" />
      </div>
    </Marker>
  );
});
