import { useEffect, useId, useRef, useState } from 'react';
import {
  BedDouble,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Heart,
  Home,
  Loader2,
  MapPin,
  Navigation,
  Star,
  TrainFront,
  Trash2,
  X,
} from 'lucide-react';
import { fetchListingDetails } from '../services/apiClient';
import type {
  ListingDetails,
  ListingGroup,
  ListingSpecPair,
  StayFilters,
} from '../services/apiClient';
import { BAND_PALETTE } from '../utils/isochroneBands';
import { buildListingLiveLinks, countTripNights } from '../utils/deeplinks';
import { getListingPrice, parseListingAttributes } from '../utils/listingFilter';
import type { MatchedListing } from '../utils/listingFilter';

interface SpecSection {
  title: string;
  items: ListingSpecPair[];
}

function groupListingSpecs(specs: ListingSpecPair[]): SpecSection[] {
  const rentAndTerm: ListingSpecPair[] = [];
  const amenities: ListingSpecPair[] = [];
  const household: ListingSpecPair[] = [];
  const preferences: ListingSpecPair[] = [];

  let inPreferences = false;

  for (const sp of specs) {
    const k = sp.key.toLowerCase();

    if (
      k.includes('couples') ||
      k.includes('smoking ok') ||
      k.includes('pets suitable') ||
      k.includes('references') ||
      k.includes('min age') ||
      k.includes('max age') ||
      k.includes('vegetarian') ||
      k.includes('dss')
    ) {
      inPreferences = true;
      preferences.push(sp);
      continue;
    }

    if (inPreferences) {
      preferences.push(sp);
      continue;
    }

    if (
      k.startsWith('£') ||
      k.includes('available') ||
      k.includes('term') ||
      k.includes('deposit') ||
      k.includes('bills') ||
      k.includes('short let') ||
      k.includes('security')
    ) {
      rentAndTerm.push(sp);
    } else if (
      k.includes('furnish') ||
      k.includes('parking') ||
      k.includes('garage') ||
      k.includes('garden') ||
      k.includes('balcony') ||
      k.includes('terrace') ||
      k.includes('disabled') ||
      k.includes('living room') ||
      k.includes('wifi') ||
      k.includes('broadband') ||
      k.includes('en-suite') ||
      k.includes('ensuite') ||
      k.includes('total')
    ) {
      amenities.push(sp);
    } else {
      household.push(sp);
    }
  }

  return [
    { title: 'Rent, Term & Availability', items: rentAndTerm },
    { title: 'Property & Amenities', items: amenities },
    { title: 'Current Household', items: household },
    { title: 'New Housemate Preferences', items: preferences },
  ].filter((sec) => sec.items.length > 0);
}

function formatSpecValueBadge(value: string) {
  const v = value.trim().toLowerCase();
  if (v === 'yes') {
    return (
      <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.25 text-[11px] font-semibold text-emerald-800">
        Yes
      </span>
    );
  }
  if (v === 'no') {
    return (
      <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.25 text-[11px] font-medium text-slate-500">
        No
      </span>
    );
  }
  return <span className="font-semibold text-slate-900">{value}</span>;
}

interface ListingModalProps {
  matched: MatchedListing | null;
  destinationName: string;
  isSignedIn: boolean;
  groups: ListingGroup[];
  stayFilters?: StayFilters;
  bookingAffiliateId?: string;
  airbnbAttribution?: string;
  onSaveToGroup: (listingId: string, groupId: string, note: string) => void;
  onUnsave: (listingId: string) => void;
  onDeleteClip?: (listingId: string) => void;
  onRequestAuth: (reason?: string) => void;
  onClose: () => void;
  onInspectNearestStation?: (stationName: string) => void;
}

export function ListingModal({
  matched,
  destinationName,
  isSignedIn,
  groups,
  stayFilters,
  bookingAffiliateId,
  airbnbAttribution,
  onSaveToGroup,
  onUnsave,
  onDeleteClip,
  onRequestAuth,
  onClose,
  onInspectNearestStation,
}: ListingModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [details, setDetails] = useState<ListingDetails | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [photoIdx, setPhotoIdx] = useState(0);
  const [noteDraft, setNoteDraft] = useState('');

  const matchedId = matched?.listing.id ?? null;
  const matchedSource = matched?.listing.source ?? null;

  // Open/close native modal via showModal() / close() — keyed on listing ID so
  // re-renders (e.g. saving to a group or background updates) never wipe details or reset scroll.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (matchedId) {
      setPhotoIdx(0);
      setDetails(null);
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [matchedId]);

  useEffect(() => {
    setNoteDraft(matched?.savedNote ?? '');
  }, [matchedId, matched?.savedNote]);

  // Fetch full native photo gallery, untruncated description, and specs when opened
  useEffect(() => {
    if (!matchedId || matchedSource !== 'spareroom') return;
    const controller = new AbortController();
    setLoadingDetails(true);
    fetchListingDetails(matchedId, controller.signal)
      .then((res) => {
        setDetails(res);
        setPhotoIdx(0);
      })
      .catch(() => {
        // Keep card summary fallback if detail fetch fails
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingDetails(false);
      });
    return () => controller.abort();
  }, [matchedId, matchedSource]);

  // Listen to native close event and reset returnValue
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, [onClose]);

  // Mandatory fallback for browsers without native closedby="any" (e.g. Safari)
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    const outside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = outside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && outside(e) && dialog.open) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  const listing = matched?.listing;
  const bandColor = matched
    ? BAND_PALETTE[matched.bandIndex % BAND_PALETTE.length]
    : BAND_PALETTE[0];
  const isShortStay =
    listing?.category === 'short_stay' || listing?.priceUnit === 'per_night';
  const displayPrice = listing ? getListingPrice(listing) : 0;
  const attrs = listing ? parseListingAttributes(listing) : {};
  const tripNights =
    stayFilters && isShortStay
      ? countTripNights(stayFilters.checkIn, stayFilters.checkOut)
      : 1;
  const liveLinks =
    listing && isShortStay && stayFilters
      ? buildListingLiveLinks(listing, stayFilters, bookingAffiliateId)
      : [];

  const sourceLabel =
    listing?.source === 'spareroom'
      ? 'SpareRoom'
      : listing?.source === 'inside_airbnb'
        ? 'Airbnb'
        : listing?.source === 'nuitee'
          ? 'Hotel'
          : listing?.source === 'clip'
            ? 'My Clip'
            : listing?.source === 'rightmove'
              ? 'Rightmove'
              : listing?.source === 'zoopla'
                ? 'Zoopla'
                : listing?.source === 'sample'
                  ? 'Sample Data'
                  : 'Listing';

  const liveBillsSpec = details?.specs
    .find((s) => s.key.toLowerCase().includes('bills included'))
    ?.value.trim()
    .toLowerCase();
  const billsState: 'yes' | 'some' | 'no' = liveBillsSpec
    ? liveBillsSpec.startsWith('yes')
      ? 'yes'
      : liveBillsSpec.startsWith('some')
        ? 'some'
        : 'no'
    : listing?.billsIncluded
      ? 'yes'
      : 'no';

  const photos =
    details && details.photos.length > 0
      ? details.photos
      : listing?.imageUrl
        ? [listing.imageUrl]
        : [];
  const activePhoto = photos[photoIdx] ?? photos[0];
  const descriptionText =
    details?.fullDescription || listing?.description || 'No description provided.';

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="listing-dialog m-auto max-h-[90vh] w-[min(94vw,42rem)] overflow-hidden rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl"
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      {listing && matched && (
        <div className="flex max-h-[90vh] flex-col">
          {/* Pinned Header */}
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200/80 bg-white px-5 py-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-700">
                  {isShortStay ? (
                    <BedDouble className="h-3 w-3 text-indigo-600" aria-hidden="true" />
                  ) : (
                    <Home className="h-3 w-3 text-slate-500" aria-hidden="true" />
                  )}
                  {listing.roomType || (isShortStay ? 'Stay' : 'Room')}
                </span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                  {sourceLabel}
                </span>
                <span
                  className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold text-slate-800"
                  style={{
                    backgroundColor: bandColor.cssFill,
                    borderColor: bandColor.cssBorder,
                  }}
                >
                  {matched.bandLabel} to {destinationName}
                </span>
                {matched.isNew && (
                  <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                    New
                  </span>
                )}
                {matched.isPriceDrop && listing.prevPricePcm && (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                    Price drop (was £{listing.prevPricePcm.toLocaleString()})
                  </span>
                )}
                {matched.isGone && (
                  <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-600">
                    Gone / Let
                  </span>
                )}
              </div>

              <h1
                id={titleId}
                className="mt-2 text-base font-bold leading-snug text-slate-900"
              >
                {listing.title}
              </h1>

              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                {(listing.area || listing.postcode) && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                    {[listing.area, listing.postcode].filter(Boolean).join(' · ')}
                  </span>
                )}
                {listing.availableFrom && (
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                    Available {listing.availableFrom}
                  </span>
                )}
              </div>
            </div>

            <form method="dialog">
              <button
                type="submit"
                autoFocus
                aria-label="Close listing details"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-teal-700"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </form>
          </div>

          {/* Dedicated Inner Scrollable Body */}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {/* Price banner */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50/90 px-5 py-3">
            {isShortStay ? (
              displayPrice > 0 ? (
                <div className="flex flex-wrap items-baseline gap-2">
                  <div className="flex items-baseline gap-1">
                    <span className="font-mono text-2xl font-extrabold tabular-nums text-slate-900">
                      £{displayPrice.toLocaleString()}
                    </span>
                    <span className="text-xs font-medium text-slate-500">/ night</span>
                  </div>
                  {tripNights > 1 && (
                    <span className="rounded-full bg-indigo-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-indigo-800">
                      ≈ £{(displayPrice * tripNights).toLocaleString()} for {tripNights} nights
                    </span>
                  )}
                </div>
              ) : (
                <div className="flex items-baseline gap-2">
                  <span className="text-base font-bold text-indigo-900">
                    Live price on click
                  </span>
                  <span className="text-xs text-slate-500">
                    Use Google Hotels or Booking.com below for exact dates
                  </span>
                </div>
              )
            ) : (
              <div className="flex items-baseline gap-1.5">
                <span className="font-mono text-2xl font-extrabold tabular-nums text-slate-900">
                  £{displayPrice.toLocaleString()}
                </span>
                <span className="text-xs font-medium text-slate-500">pcm</span>
              </div>
            )}

            {isShortStay ? (
              <div className="flex items-center gap-1.5">
                {listing.starRating ? (
                  <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-800">
                    {listing.starRating}-star hotel
                  </span>
                ) : null}
                {listing.rating ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900">
                    <Star className="h-3 w-3 fill-amber-400 text-amber-500" aria-hidden="true" />
                    {listing.rating.toFixed(2)}
                    {listing.reviewCount ? (
                      <span className="font-normal text-amber-800/80">
                        ({listing.reviewCount.toLocaleString()})
                      </span>
                    ) : null}
                  </span>
                ) : null}
              </div>
            ) : billsState === 'yes' ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                Bills included
              </span>
            ) : billsState === 'some' ? (
              <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800">
                Some bills included
              </span>
            ) : (
              <span className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600">
                Bills excluded
              </span>
            )}
          </div>

          {/* Save / Shortlist Group Picker */}
          {!isSignedIn ? (
            <div className="flex items-center justify-between gap-2 border-y border-slate-200/80 bg-white px-5 py-2.5">
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                <Heart className="h-3.5 w-3.5 text-rose-500" aria-hidden="true" />
                Sign in to save this room to your shortlist groups
              </span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRequestAuth('Sign in to save listings and organise them into groups.');
                }}
                className="rounded-lg bg-teal-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-teal-800"
              >
                Sign in
              </button>
            </div>
          ) : groups.length > 0 && (
            <div className="border-y border-slate-200/80 bg-white px-5 py-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <Heart className="h-3 w-3 text-rose-500" aria-hidden="true" />
                  Save to
                </span>
                {groups.map((g) => {
                  const isAssigned = matched.savedGroup?.id === g.id;
                  return (
                    <button
                      key={g.id}
                      type="button"
                      aria-pressed={isAssigned}
                      onClick={() => {
                        if (isAssigned) {
                          onUnsave(listing.id);
                        } else {
                          onSaveToGroup(listing.id, g.id, noteDraft);
                        }
                      }}
                      style={
                        isAssigned
                          ? { backgroundColor: g.color, borderColor: g.color, color: '#ffffff' }
                          : { borderColor: `${g.color}55` }
                      }
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition focus-visible:outline-2 focus-visible:outline-teal-700 ${
                        isAssigned ? 'shadow-xs' : 'bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: isAssigned ? '#ffffff' : g.color }}
                        aria-hidden="true"
                      />
                      {g.name}
                    </button>
                  );
                })}
              </div>

              {matched.savedGroup && (
                <div className="mt-2 flex items-center gap-1.5">
                  <input
                    type="text"
                    value={noteDraft}
                    onChange={(e) => setNoteDraft(e.target.value)}
                    onBlur={() => {
                      if (matched.savedGroup && noteDraft !== (matched.savedNote ?? '')) {
                        onSaveToGroup(listing.id, matched.savedGroup.id, noteDraft);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && matched.savedGroup) {
                        onSaveToGroup(listing.id, matched.savedGroup.id, noteDraft);
                      }
                    }}
                    placeholder="Add a note (e.g. Messaged landlord, Viewing Thu 6pm)…"
                    className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-800 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none"
                  />
                </div>
              )}
            </div>
          )}

          {/* Body */}
          <div className="space-y-4 px-5 py-4">
            {/* Native Photo Gallery Carousel */}
            {photos.length > 0 && (
              <div className="space-y-2">
                <div className="relative overflow-hidden rounded-xl bg-slate-100">
                  <img
                    src={activePhoto}
                    alt={`${listing.title} — photo ${photoIdx + 1} of ${photos.length}`}
                    referrerPolicy="no-referrer"
                    className="h-64 w-full object-cover"
                  />
                  {photos.length > 1 && (
                    <>
                      <button
                        type="button"
                        aria-label="Previous photo"
                        onClick={() =>
                          setPhotoIdx((i) => (i - 1 + photos.length) % photos.length)
                        }
                        className="absolute left-2.5 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-slate-900/70 text-white shadow-md backdrop-blur-xs transition hover:bg-slate-900 focus-visible:outline-2 focus-visible:outline-white"
                      >
                        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label="Next photo"
                        onClick={() => setPhotoIdx((i) => (i + 1) % photos.length)}
                        className="absolute right-2.5 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-slate-900/70 text-white shadow-md backdrop-blur-xs transition hover:bg-slate-900 focus-visible:outline-2 focus-visible:outline-white"
                      >
                        <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <span className="absolute bottom-2.5 right-2.5 rounded-full bg-slate-900/75 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-white">
                        {photoIdx + 1} / {photos.length}
                      </span>
                    </>
                  )}
                </div>

                {photos.length > 1 && (
                  <div className="flex gap-1.5 overflow-x-auto pb-1">
                    {photos.map((src, idx) => (
                      <button
                        key={src}
                        type="button"
                        onClick={() => setPhotoIdx(idx)}
                        aria-label={`View photo ${idx + 1}`}
                        aria-current={idx === photoIdx ? 'true' : undefined}
                        className={`h-12 w-16 shrink-0 overflow-hidden rounded-lg border-2 transition ${
                          idx === photoIdx
                            ? 'border-teal-700 opacity-100'
                            : 'border-transparent opacity-65 hover:opacity-100'
                        }`}
                      >
                        <img
                          src={src}
                          alt=""
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Quick attribute tags */}
            <div className="flex flex-wrap gap-1.5">
              {Boolean(attrs.superhost) && (
                <span className="rounded-md bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-800">
                  Superhost
                </span>
              )}
              {typeof attrs.accommodates === 'number' && attrs.accommodates > 0 && (
                <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-800">
                  Sleeps up to {attrs.accommodates}
                </span>
              )}
              {typeof attrs.chain_name === 'string' && attrs.chain_name && (
                <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-800">
                  {attrs.chain_name}
                </span>
              )}
              {listing.minNights ? (
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                  Min {listing.minNights} {listing.minNights === 1 ? 'night' : 'nights'}
                </span>
              ) : null}
              {listing.roomsInProperty ? (
                <span className="rounded-md bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-900">
                  {listing.roomsInProperty}-room property
                </span>
              ) : null}
              {listing.numFlatmates ? (
                <span className="rounded-md bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-900">
                  {listing.numFlatmates} current housemate{listing.numFlatmates > 1 ? 's' : ''}
                </span>
              ) : null}
              {listing.ensuite && (
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                  En-suite
                </span>
              )}
              {listing.furnished === 'Y' && (
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                  Furnished
                </span>
              )}
              {listing.furnished === 'N' && (
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                  Unfurnished
                </span>
              )}
              {listing.livingRoom && (
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                  Shared living room
                </span>
              )}
              {listing.parking && (
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                  Parking
                </span>
              )}
              {listing.petsAllowed && (
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                  Pets OK
                </span>
              )}
              {listing.freeToContact && (
                <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                  Free to contact
                </span>
              )}
            </div>

            {listing.nearestStation && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5">
                <div className="flex items-center gap-2 text-xs text-slate-700">
                  <TrainFront className="h-4 w-4 text-teal-700" aria-hidden="true" />
                  <span>
                    Nearest station: <strong className="text-slate-900">{listing.nearestStation}</strong>
                  </span>
                </div>
                {onInspectNearestStation && (
                  <button
                    type="button"
                    onClick={() => {
                      dialogRef.current?.close();
                      onInspectNearestStation(listing.nearestStation!);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-teal-800 shadow-2xs ring-1 ring-slate-200 transition hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-teal-700"
                  >
                    <Navigation className="h-3 w-3" aria-hidden="true" />
                    Check route
                  </button>
                )}
              </div>
            )}

            {/* Full Description */}
            <div>
              <div className="flex items-center justify-between">
                <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Description
                </h2>
                {loadingDetails && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-teal-700">
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    Loading full advert…
                  </span>
                )}
              </div>
              <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-slate-700">
                {descriptionText}
              </p>
              {listing.source === 'sample' && (
                <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800">
                  This is a starter sample pin. Click <strong>Sync Radius</strong> or <strong>Sync London</strong> in the SpareRoom Filters panel to fetch real individual SpareRoom listings with full photo galleries and direct advert URLs.
                </p>
              )}
              {listing.source === 'inside_airbnb' && (
                <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600">
                  Typical nightly rate from{' '}
                  <a
                    href="https://insideairbnb.com/london/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-slate-800 underline"
                  >
                    {airbnbAttribution || 'Inside Airbnb (CC BY 4.0)'}
                  </a>
                  {typeof attrs.snapshot_date === 'string' && attrs.snapshot_date
                    ? ` · Snapshot ${attrs.snapshot_date}`
                    : ''}
                  . Click below to verify live availability for your dates.
                </p>
              )}
            </div>

            {/* Grouped SpareRoom Specs Sections */}
            {details && details.specs.length > 0 && (
              <div className="space-y-3">
                {groupListingSpecs(details.specs).map((section) => (
                  <div
                    key={section.title}
                    className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3"
                  >
                    <h2 className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                      {section.title}
                    </h2>
                    <dl className="mt-2 grid grid-cols-1 gap-x-5 gap-y-1.5 text-xs sm:grid-cols-2">
                      {section.items.map((sp, i) => {
                        const isWide =
                          sp.key.toLowerCase().includes('interest') || sp.value.length > 26;
                        return (
                          <div
                            key={`${sp.key}-${i}`}
                            className={`flex items-baseline justify-between gap-3 border-b border-slate-200/60 pb-1 ${
                              isWide ? 'sm:col-span-2' : ''
                            }`}
                          >
                            <dt className="shrink-0 text-slate-500">{sp.key}</dt>
                            <dd className="text-right">{formatSpecValueBadge(sp.value)}</dd>
                          </div>
                        );
                      })}
                    </dl>
                  </div>
                ))}
              </div>
            )}
          </div>
          </div>

          {/* Pinned Footer actions */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 bg-slate-50/90 px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-2">
              {isShortStay && liveLinks.length > 0 ? (
                liveLinks.map((link) => (
                  <a
                    key={link.provider}
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={link.ariaLabel}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold shadow-xs transition focus-visible:outline-2 focus-visible:outline-indigo-600 ${link.accentClass}`}
                  >
                    {link.label}
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                ))
              ) : listing.url ? (
                <a
                  href={listing.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-teal-800 focus-visible:outline-2 focus-visible:outline-teal-700"
                >
                  Open on {sourceLabel}
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              ) : (
                <span className="text-xs text-slate-400">No external URL in listing</span>
              )}

              {listing.source === 'clip' && onDeleteClip && (
                <button
                  type="button"
                  onClick={() => {
                    onDeleteClip(listing.id);
                    dialogRef.current?.close();
                  }}
                  className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-red-600"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Remove clip
                </button>
              )}
            </div>

            <form method="dialog">
              <button
                type="submit"
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-teal-700"
              >
                Close
              </button>
            </form>
          </div>
        </div>
      )}
    </dialog>
  );
}
