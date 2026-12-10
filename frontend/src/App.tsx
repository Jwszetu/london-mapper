import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { bbox as turfBbox } from '@turf/turf';
import {
  LINE_BY_ID as DUMMY_LINE_BY_ID,
  NETWORK_SEGMENTS as DUMMY_SEGMENTS,
  STATIONS as DUMMY_STATIONS,
  TRANSIT_LINES as DUMMY_LINES,
} from './data/londonTransit';
import { computeReverseReachability } from './services/dummyRouter';
import {
  addShortlist,
  createListingGroup,
  createUserClip,
  deleteListingGroup,
  deleteSavedFilter,
  deleteUserClip,
  fetchActiveFilterState,
  fetchAuthStatus,
  fetchIsochrone,
  fetchListingGroups,
  fetchListings,
  fetchListingsFreshness,
  fetchLiveHotelRates,
  fetchNetwork,
  fetchProvidersStatus,
  fetchSavedFilters,
  fetchShortlist,
  fetchSyncStatus,
  fetchUsage,
  logoutAccount,
  removeShortlist,
  requestDrilldown,
  saveActiveFilterState,
  saveListingToGroup,
  startLondonSync,
  startRadiusSync,
  stopSyncJob,
  unsaveListing,
  upsertSavedFilter,
} from './services/apiClient';
import type {
  AuthUser,
  CreateUserClipParams,
  DrilldownResult,
  GeocodeResult,
  Listing,
  ListingCategory,
  ListingGroup,
  LiveRate,
  MapperFilterState,
  PostcodeFreshness,
  ProviderStatusPayload,
  SavedFilterPreset,
  SavedListing,
  ShortlistItem,
  SpareRoomFilters,
  StayFilters,
  SyncJobStatus,
  UsagePayload,
} from './services/apiClient';
import { dissolveDisjointBands } from './utils/isochroneBands';
import { createDefaultStayFilters } from './utils/deeplinks';
import {
  extractReachableStationAnchors,
  filterListingsInBands,
  filterStaysInBands,
} from './utils/listingFilter';
import type { MatchedListing } from './utils/listingFilter';
import {
  filterListingsInBounds,
  sortMatchedListings,
} from './utils/listingSort';
import type { ListingSortOption, MapBounds } from './utils/listingSort';
import { DEFAULT_MAP_PIN_LIMIT, MAP_PIN_LIMIT_OPTIONS } from './utils/mapCluster';
import type { MapPinLimit } from './utils/mapCluster';
import { LondonMap } from './components/LondonMap';
import { DrilldownDrawer } from './components/DrilldownDrawer';
import { MapLegend } from './components/MapLegend';
import { SpareRoomFiltersPanel, countActiveFilters } from './components/SpareRoomFiltersPanel';
import { StayFiltersPanel, countActiveStayFilters } from './components/StayFiltersPanel';
import { ListingModal } from './components/ListingModal';
import { AuthModal } from './components/AuthModal';
import { AdminPage } from './components/AdminPage';
import { TopCommuteBar } from './components/TopCommuteBar';
import { ResultsPanel } from './components/ResultsPanel';
import { FiltersSidebar, RIGHT_SIDEBAR_WIDTH_PX } from './components/FiltersSidebar';
import type { CommuteDirection, DayType } from './components/CommuteTimeControl';
import type { IsochroneResponse, NetworkSegment, Station, TransitLine } from './types/transit';

const DEFAULT_DUMMY_STATION_ID = 'kings-cross';

export default function App() {
  const [lines, setLines] = useState<TransitLine[]>(DUMMY_LINES);
  const [stations, setStations] = useState<Station[]>(DUMMY_STATIONS);
  const [segments, setSegments] = useState<NetworkSegment[]>(DUMMY_SEGMENTS);
  const [dataSource, setDataSource] = useState<string>('dummy');

  const [destinationId, setDestinationId] = useState<string>(DEFAULT_DUMMY_STATION_ID);
  const [customDestination, setCustomDestination] = useState<GeocodeResult | null>(null);
  const [useGoogleRoutes, setUseGoogleRoutes] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('london-mapper:use-google-routes') === 'true';
    } catch {
      return false;
    }
  });
  const [maxMinutes, setMaxMinutes] = useState<number>(30);
  const [maxChanges, setMaxChanges] = useState<number>(3);
  const [commuteDirection, setCommuteDirection] = useState<CommuteDirection>('Arriving');
  const [commuteTime, setCommuteTime] = useState<string>('09:00');
  const [dayType, setDayType] = useState<DayType>('weekday');
  const [hiddenBandIndices, setHiddenBandIndices] = useState<Set<number>>(() => new Set());
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [hoveredStationId, setHoveredStationId] = useState<string | null>(null);
  const [hoveredListingId, setHoveredListingId] = useState<string | null>(null);
  const [mapBounds, setMapBounds] = useState<MapBounds | null>(null);
  const [onlyInMapView, setOnlyInMapView] = useState<boolean>(false);
  const [sortBy, setSortBy] = useState<ListingSortOption>('best_match');
  const [mapPinLimit, setMapPinLimit] = useState<MapPinLimit>(() => {
    try {
      const raw = window.localStorage.getItem('london-mapper:map-pin-limit');
      if (raw !== null) {
        const parsed = Number(raw);
        if (MAP_PIN_LIMIT_OPTIONS.some((o) => o.value === parsed)) {
          return parsed as MapPinLimit;
        }
      }
    } catch {
      // Ignore storage errors
    }
    return DEFAULT_MAP_PIN_LIMIT;
  });

  const handleChangeMapPinLimit = useCallback((next: MapPinLimit) => {
    setMapPinLimit(next);
    try {
      window.localStorage.setItem('london-mapper:map-pin-limit', String(next));
    } catch {
      // Ignore storage errors
    }
  }, []);
  const [leftSidebarOpen, setLeftSidebarOpen] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('london-mapper:left-sidebar-open');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [rightSidebarOpen, setRightSidebarOpen] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('london-mapper:right-sidebar-open');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  const handleToggleLeftSidebar = useCallback((next: boolean) => {
    setLeftSidebarOpen(next);
    try {
      window.localStorage.setItem('london-mapper:left-sidebar-open', String(next));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleToggleRightSidebar = useCallback((next: boolean) => {
    setRightSidebarOpen(next);
    try {
      window.localStorage.setItem('london-mapper:right-sidebar-open', String(next));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const [backendIsochrone, setBackendIsochrone] = useState<IsochroneResponse | null>(null);
  const [usage, setUsage] = useState<UsagePayload | null>(null);
  const [shortlist, setShortlist] = useState<ShortlistItem[]>([]);

  // Auth, user profile & saved filter presets
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [inviteRequired, setInviteRequired] = useState<boolean>(false);
  const [urlInviteCode, setUrlInviteCode] = useState<string>(() => {
    try {
      return new URLSearchParams(window.location.search).get('invite')?.trim() ?? '';
    } catch {
      return '';
    }
  });
  const [urlResetToken, setUrlResetToken] = useState<string>(() => {
    try {
      return new URLSearchParams(window.location.search).get('reset')?.trim() ?? '';
    } catch {
      return '';
    }
  });
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);
  const [authModalReason, setAuthModalReason] = useState<string | null>(null);
  const [authChecked, setAuthChecked] = useState<boolean>(false);
  const [adminOpen, setAdminOpen] = useState<boolean>(() => {
    try {
      return window.location.pathname === '/admin';
    } catch {
      return false;
    }
  });
  const [savedFilters, setSavedFilters] = useState<SavedFilterPreset[]>([]);
  const [activeMapperPresetId, setActiveMapperPresetId] = useState<string | null>(null);
  const [activeSpareRoomPresetId, setActiveSpareRoomPresetId] = useState<string | null>(null);
  const [activeCoupledPresetId, setActiveCoupledPresetId] = useState<string | null>(null);
  const hydratedUserIdRef = useRef<string | null>(null);
  const stationsRef = useRef<Station[]>(stations);
  stationsRef.current = stations;

  const mapperPresets = useMemo(
    () => savedFilters.filter((f) => f.kind === 'mapper'),
    [savedFilters]
  );
  const spareroomPresets = useMemo(
    () => savedFilters.filter((f) => f.kind === 'spareroom'),
    [savedFilters]
  );
  const coupledPresets = useMemo(
    () => savedFilters.filter((f) => f.kind === 'coupled' || !f.kind),
    [savedFilters]
  );

  // Stage 2: Targeted drill-down state
  const [inspectedStationId, setInspectedStationId] = useState<string | null>(null);
  const [drilldownLoading, setDrilldownLoading] = useState<boolean>(false);
  const [drilldownError, setDrilldownError] = useState<string | null>(null);
  const [drilldownResult, setDrilldownResult] = useState<DrilldownResult | null>(null);

  // Stage 3 / Multi-source: Rentals + Short Stays, saved groups & background sync state
  const [mode, setMode] = useState<ListingCategory>('rental');
  const [listings, setListings] = useState<Listing[]>([]);
  const [stayListings, setStayListings] = useState<Listing[]>([]);
  const [providerStatus, setProviderStatus] = useState<ProviderStatusPayload | null>(null);
  const [listingGroups, setListingGroups] = useState<ListingGroup[]>([]);
  const [savedListings, setSavedListings] = useState<SavedListing[]>([]);
  const [showListings, setShowListings] = useState<boolean>(true);
  const [showFreshness, setShowFreshness] = useState<boolean>(false);
  const [freshnessPostcodes, setFreshnessPostcodes] = useState<PostcodeFreshness[]>([]);
  const [spareRoomFilters, setSpareRoomFilters] = useState<SpareRoomFilters>({});
  const [stayFilters, setStayFilters] = useState<StayFilters>(createDefaultStayFilters);
  const [liveRatesById, setLiveRatesById] = useState<Record<string, LiveRate>>({});
  const [liveRatesLoading, setLiveRatesLoading] = useState<boolean>(false);
  const [liveRatesError, setLiveRatesError] = useState<string | null>(null);
  const [selectedListingId, setSelectedListingId] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncJobStatus | null>(null);

  const applyMapperFilter = useCallback(
    (m: MapperFilterState | undefined, availableStations?: Station[]) => {
      if (!m) return;
      if (m.destinationStationId) {
        const list = availableStations ?? stationsRef.current;
        if (list.some((s) => s.id === m.destinationStationId)) {
          setDestinationId(m.destinationStationId);
        }
      }
      if (m.customDestination !== undefined) {
        setCustomDestination(m.customDestination ?? null);
      }
      if (typeof m.maxMinutes === 'number' && m.maxMinutes >= 5 && m.maxMinutes <= 75) {
        setMaxMinutes(m.maxMinutes);
      }
      if (typeof m.maxChanges === 'number' && m.maxChanges >= 0 && m.maxChanges <= 3) {
        setMaxChanges(m.maxChanges);
      }
      if (m.commuteDirection === 'Arriving' || m.commuteDirection === 'Departing') {
        setCommuteDirection(m.commuteDirection);
      }
      if (typeof m.commuteTime === 'string' && m.commuteTime) {
        setCommuteTime(m.commuteTime);
      }
      if (m.dayType === 'weekday' || m.dayType === 'weekend') {
        setDayType(m.dayType);
      }
    },
    []
  );

  const fetchAllStayListings = useCallback(
    async (
      signal?: AbortSignal,
      minGuests?: number,
      bbox?: [number, number, number, number]
    ): Promise<Listing[]> => {
      const [airbnb, hotels, clips] = await Promise.all([
        fetchListings(
          {
            category: 'short_stay',
            sources: ['inside_airbnb'],
            minGuests: minGuests && minGuests > 1 ? minGuests : undefined,
            bbox,
            limit: 1500,
          },
          signal
        ).catch(() => []),
        fetchListings(
          {
            category: 'short_stay',
            sources: ['nuitee'],
            includeUnpriced: true,
            bbox,
            limit: 1500,
          },
          signal
        ).catch(() => []),
        fetchListings(
          { category: 'short_stay', sources: ['clip'], includeUnpriced: true, limit: 500 },
          signal
        ).catch(() => []),
      ]);
      return [...airbnb, ...hotels, ...clips];
    },
    []
  );

  const hydrateUserSession = useCallback(
    async (user: AuthUser, availableStations?: Station[], signal?: AbortSignal) => {
      hydratedUserIdRef.current = null;
      setCurrentUser(user);
      const [groupsRes, presets, active, loadedListings, loadedStays, sync] = await Promise.all([
        fetchListingGroups(signal).catch(() => ({ groups: [], saved: [] })),
        fetchSavedFilters(signal).catch(() => []),
        fetchActiveFilterState(signal).catch(() => null),
        fetchListings(false, signal).catch(() => []),
        fetchAllStayListings(signal),
        user.isAdmin || user.isOperator ? fetchSyncStatus(signal).catch(() => null) : Promise.resolve(null),
      ]);
      setListingGroups(groupsRes.groups);
      setSavedListings(groupsRes.saved);
      setSavedFilters(presets);
      setListings(loadedListings);
      setStayListings(loadedStays);
      setSyncStatus(sync);
      if (active) {
        applyMapperFilter(active.mapper, availableStations);
        if (active.spareroom && Object.keys(active.spareroom).length > 0) {
          setSpareRoomFilters(active.spareroom);
        }
      }
      hydratedUserIdRef.current = user.id;
    },
    [applyMapperFilter, fetchAllStayListings]
  );

  const connectToBackend = useCallback((signal?: AbortSignal) => {
    fetchNetwork(signal)
      .then((net) => {
        if (net.stations.length === 0) return;
        setLines(net.lines);
        setStations(net.stations);
        setSegments(net.segments);
        setDataSource(net.source || 'tfl-live');

        const kx = net.stations.find((s) => s.name.toLowerCase().includes("king's cross"));
        setDestinationId((kx ?? net.stations[0]).id);

        fetchUsage(signal).then(setUsage).catch(() => {});
        fetchShortlist(signal).then(setShortlist).catch(() => {});
        fetchProvidersStatus(signal).then(setProviderStatus).catch(() => {});
        fetchAuthStatus(signal)
          .then(({ user, inviteRequired: req }) => {
            setInviteRequired(req);
            if (user) {
              void hydrateUserSession(user, net.stations, signal);
            } else {
              setCurrentUser(null);
              setListings([]);
              setStayListings([]);
              setSyncStatus(null);
              setListingGroups([]);
              setSavedListings([]);
              setSavedFilters([]);
            }
          })
          .catch(() => {})
          .finally(() => {
            if (!signal?.aborted) setAuthChecked(true);
          });
      })
      .catch(() => {
        // Go backend not running yet — keep dummy dataset seamlessly
      });
  }, [hydrateUserSession]);

  useEffect(() => {
    const controller = new AbortController();
    connectToBackend(controller.signal);
    return () => controller.abort();
  }, [connectToBackend]);

  const lineById = useMemo(() => {
    if (dataSource === 'dummy') return DUMMY_LINE_BY_ID;
    return new Map<string, TransitLine>(lines.map((l) => [l.id, l]));
  }, [lines, dataSource]);

  const stationById = useMemo(
    () => new Map<string, Station>(stations.map((s) => [s.id, s])),
    [stations]
  );

  const shortlistedIds = useMemo(
    () => new Set(shortlist.map((it) => it.stationId)),
    [shortlist]
  );

  const selectedStation = stationById.get(destinationId) ?? stations[0];
  const inspectedStation = inspectedStationId ? stationById.get(inspectedStationId) ?? null : null;

  useEffect(() => {
    if (dataSource === 'dummy' || !selectedStation) return;
    const controller = new AbortController();
    fetchIsochrone(
      {
        destinationStationId: selectedStation.id,
        customDestination,
        maxMinutes,
        maxChanges: maxChanges >= 3 ? undefined : maxChanges,
        walkToStationMinutes: 0,
        timeIs: commuteDirection,
        time: commuteTime,
        dayType,
      },
      controller.signal
    )
      .then((res) => setBackendIsochrone(res))
      .catch(() => {});
    return () => controller.abort();
  }, [dataSource, selectedStation, customDestination, maxMinutes, maxChanges, commuteDirection, commuteTime, dayType]);

  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      setMaxMinutes((prev) => {
        if (prev >= 75) return 5;
        return Math.min(75, prev + 2);
      });
    }, 400);
    return () => window.clearInterval(timer);
  }, [isPlaying]);

  const dummyIsochrone = useMemo(() => {
    if (dataSource !== 'dummy') return null;
    return computeReverseReachability({
      destinationStationId: selectedStation.id,
      maxMinutes,
      maxChanges: maxChanges >= 3 ? undefined : maxChanges,
      walkToStationMinutes: 0,
    });
  }, [dataSource, selectedStation.id, maxMinutes, maxChanges]);

  const isochrone: IsochroneResponse = useMemo(() => {
    if (dataSource !== 'dummy' && backendIsochrone) {
      return backendIsochrone;
    }
    if (dummyIsochrone) return dummyIsochrone;
    return {
      destination: selectedStation,
      maxMinutes,
      reachableStations: [],
      isochroneBands: { type: 'FeatureCollection', features: [] },
      searchAreas: { outwardCodes: [], areas: [] },
    };
  }, [dataSource, backendIsochrone, dummyIsochrone, selectedStation, maxMinutes]);

  const disjointBands = useMemo(
    () => dissolveDisjointBands(isochrone.isochroneBands),
    [isochrone.isochroneBands]
  );

  const visibleBands = useMemo(
    () => ({
      ...disjointBands,
      features: disjointBands.features.filter(
        (f) => !hiddenBandIndices.has(f.properties.bandIndex)
      ),
    }),
    [disjointBands, hiddenBandIndices]
  );

  const groupById = useMemo(
    () => new Map<string, ListingGroup>(listingGroups.map((g) => [g.id, g])),
    [listingGroups]
  );

  const savedByListingId = useMemo(
    () => new Map<string, SavedListing>(savedListings.map((s) => [s.listingId, s])),
    [savedListings]
  );

  const airbnbProvider = useMemo(
    () => providerStatus?.providers.find((p) => p.name === 'inside_airbnb'),
    [providerStatus]
  );

  // Clear cached live hotel rates whenever trip dates or guest count change
  useEffect(() => {
    setLiveRatesById({});
    setLiveRatesError(null);
  }, [stayFilters.checkIn, stayFilters.checkOut, stayFilters.guests]);

  // Bounding box of the active commute isochrone (slightly padded) for bbox-scoped SQLite candidate retrieval
  const isochroneBBox = useMemo<[number, number, number, number] | null>(() => {
    if (isochrone.isochroneBands.features.length === 0) return null;
    try {
      const [minX, minY, maxX, maxY] = turfBbox(isochrone.isochroneBands);
      if (
        !Number.isFinite(minX) ||
        !Number.isFinite(minY) ||
        !Number.isFinite(maxX) ||
        !Number.isFinite(maxY)
      ) {
        return null;
      }
      const pad = 0.003;
      return [
        Math.round((minX - pad) * 1000) / 1000,
        Math.round((minY - pad) * 1000) / 1000,
        Math.round((maxX + pad) * 1000) / 1000,
        Math.round((maxY + pad) * 1000) / 1000,
      ];
    } catch {
      return null;
    }
  }, [isochrone.isochroneBands]);

  const isochroneBBoxKey = isochroneBBox ? isochroneBBox.join(',') : '';

  // Re-fetch short stays scoped to the active commute isochrone bbox + guest count
  // so SQLite top-K (ordered by quality_score) returns the best candidates inside the reachable area.
  useEffect(() => {
    if (!currentUser || dataSource === 'dummy' || mode !== 'short_stay' || isPlaying) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetchAllStayListings(controller.signal, stayFilters.guests, isochroneBBox ?? undefined)
        .then((loaded) => {
          if (!controller.signal.aborted) {
            setStayListings(loaded);
          }
        })
        .catch(() => {});
    }, 220);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    currentUser,
    dataSource,
    mode,
    isPlaying,
    stayFilters.guests,
    isochroneBBoxKey,
    fetchAllStayListings,
  ]);

  const effectiveStayListings = useMemo(() => {
    const keys = Object.keys(liveRatesById);
    if (keys.length === 0) return stayListings;
    return stayListings.map((it) => {
      const rate = liveRatesById[it.id];
      if (!rate || rate.pricePerNight <= 0) return it;
      return {
        ...it,
        priceAmount: rate.pricePerNight,
        priceUnit: 'per_night',
        currency: rate.currency || 'GBP',
      };
    });
  }, [stayListings, liveRatesById]);

  const matchedListings = useMemo(() => {
    if (mode === 'short_stay') {
      return filterStaysInBands(
        effectiveStayListings,
        visibleBands,
        stayFilters,
        savedByListingId,
        groupById
      );
    }
    return filterListingsInBands(
      listings,
      visibleBands,
      spareRoomFilters,
      savedByListingId,
      groupById
    );
  }, [
    mode,
    listings,
    effectiveStayListings,
    visibleBands,
    spareRoomFilters,
    stayFilters,
    savedByListingId,
    groupById,
  ]);

  const nuiteeInRadiusIds = useMemo(() => {
    if (mode !== 'short_stay') return [];
    return matchedListings
      .filter((m) => m.listing.source === 'nuitee')
      .map((m) => m.listing.id)
      .slice(0, 200);
  }, [mode, matchedListings]);

  async function handleFetchLiveHotelRates() {
    if (!currentUser) {
      openAuthModal('Sign in to check live hotel rates for your dates.');
      return;
    }
    if (nuiteeInRadiusIds.length === 0) return;
    setLiveRatesLoading(true);
    setLiveRatesError(null);
    try {
      const res = await fetchLiveHotelRates({
        hotelIds: nuiteeInRadiusIds,
        checkIn: stayFilters.checkIn,
        checkOut: stayFilters.checkOut,
        adults: stayFilters.guests,
        currency: 'GBP',
      });
      setLiveRatesById((prev) => ({ ...prev, ...res.rates }));
    } catch (err) {
      setLiveRatesError(err instanceof Error ? err.message : 'Failed to fetch live hotel rates');
    } finally {
      setLiveRatesLoading(false);
    }
  }

  function handleChangeMode(next: ListingCategory) {
    setMode(next);
    setSelectedListingId(null);
    if (next === 'short_stay') {
      setShowFreshness(false);
    }
  }

  async function handleCreateUserClip(params: CreateUserClipParams) {
    const created = await createUserClip(params);
    if (created.category === 'short_stay') {
      setStayListings((prev) => [created, ...prev]);
    } else {
      setListings((prev) => [created, ...prev]);
    }
    if (params.groupId) {
      const groupsRes = await fetchListingGroups().catch(() => null);
      if (groupsRes) {
        setListingGroups(groupsRes.groups);
        setSavedListings(groupsRes.saved);
      }
    }
    fetchProvidersStatus().then(setProviderStatus).catch(() => {});
  }

  async function handleDeleteUserClip(listingId: string) {
    try {
      await deleteUserClip(listingId);
      setStayListings((prev) => prev.filter((it) => it.id !== listingId));
      setListings((prev) => prev.filter((it) => it.id !== listingId));
      setSavedListings((prev) => prev.filter((s) => s.listingId !== listingId));
      if (selectedListingId === listingId) setSelectedListingId(null);
    } catch {
      // Ignore
    }
  }

  const selectedListing: MatchedListing | null = useMemo(() => {
    if (!selectedListingId) return null;
    return matchedListings.find((m) => m.listing.id === selectedListingId) ?? null;
  }, [selectedListingId, matchedListings]);

  async function handleSaveListingToGroup(listingId: string, groupId: string, note: string) {
    try {
      const res = await saveListingToGroup(listingId, groupId, note);
      setListingGroups(res.groups);
      setSavedListings(res.saved);
    } catch {
      // Ignore
    }
  }

  async function handleUnsaveListing(listingId: string) {
    try {
      const res = await unsaveListing(listingId);
      setListingGroups(res.groups);
      setSavedListings(res.saved);
    } catch {
      // Ignore
    }
  }

  async function handleCreateListingGroup(name: string, color: string) {
    try {
      const res = await createListingGroup(name, color);
      setListingGroups(res.groups);
      setSavedListings(res.saved);
    } catch {
      // Ignore
    }
  }

  async function handleDeleteListingGroup(id: string) {
    try {
      const res = await deleteListingGroup(id);
      setListingGroups(res.groups);
      setSavedListings(res.saved);
    } catch {
      // Ignore
    }
  }

  // Fetch postcode freshness heatmap data when toggled ON
  useEffect(() => {
    if (!showFreshness || !currentUser || dataSource === 'dummy') return;
    const controller = new AbortController();
    fetchListingsFreshness(controller.signal)
      .then((res) => setFreshnessPostcodes(res.postcodes))
      .catch(() => {});
    return () => controller.abort();
  }, [showFreshness, currentUser, dataSource]);

  // Re-fetch listings when signed-in user toggles "Show gone"
  useEffect(() => {
    if (dataSource === 'dummy' || !currentUser) return;
    const controller = new AbortController();
    fetchListings(Boolean(spareRoomFilters.includeGone), controller.signal)
      .then(setListings)
      .catch(() => {});
    return () => controller.abort();
  }, [dataSource, currentUser, spareRoomFilters.includeGone]);

  // Poll sync job status while running (admin/operator) and stream newly saved listings onto the map
  useEffect(() => {
    if (dataSource === 'dummy' || !(currentUser?.isAdmin || currentUser?.isOperator) || !syncStatus?.running) return;
    let lastSaved = syncStatus.newSaved;
    const timer = window.setInterval(async () => {
      try {
        const next = await fetchSyncStatus();
        setSyncStatus(next);
        if (next.newSaved !== lastSaved || !next.running) {
          lastSaved = next.newSaved;
          const fresh = await fetchListings(Boolean(spareRoomFilters.includeGone));
          setListings(fresh);
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [dataSource, syncStatus?.running, syncStatus?.newSaved, spareRoomFilters.includeGone]);

  async function handleStartRadiusSync() {
    const anchors = extractReachableStationAnchors(isochrone.reachableStations);
    try {
      const st = await startRadiusSync({
        anchors,
        filters: spareRoomFilters,
        milesRadius: 1,
        maxPagesPerAnchor: 2,
      });
      setSyncStatus(st);
      setShowListings(true);
    } catch {
      // Ignore
    }
  }

  async function handleStartLondonSync() {
    try {
      const st = await startLondonSync({
        filters: spareRoomFilters,
        maxPagesPerArea: 4,
      });
      setSyncStatus(st);
      setShowListings(true);
    } catch {
      // Ignore
    }
  }

  async function handleStopSync() {
    try {
      const st = await stopSyncJob();
      setSyncStatus(st);
      const fresh = await fetchListings(Boolean(spareRoomFilters.includeGone));
      setListings(fresh);
    } catch {
      // Ignore
    }
  }

  function handleInspectNearestStationByName(stationName: string) {
    const q = stationName.toLowerCase().trim();
    const match =
      stations.find((s) => s.name.toLowerCase() === q) ??
      stations.find((s) => s.name.toLowerCase().includes(q));
    if (match) {
      runStationDrilldown(match.id);
    }
  }

  function handleSelectStation(station: Station) {
    setCustomDestination(null);
    setDestinationId(station.id);
    setHoveredStationId(null);
  }

  function handleSelectAddress(addr: GeocodeResult) {
    setCustomDestination(addr);
    setHoveredStationId(null);
  }

  function handleToggleBand(bandIndex: number) {
    setHiddenBandIndices((prev) => {
      const next = new Set(prev);
      if (next.has(bandIndex)) {
        next.delete(bandIndex);
      } else {
        next.add(bandIndex);
      }
      return next;
    });
  }

  function handleToggleGoogleRoutes(enabled: boolean) {
    setUseGoogleRoutes(enabled);
    try {
      window.localStorage.setItem('london-mapper:use-google-routes', String(enabled));
    } catch {
      // Ignore storage errors
    }
  }

  const runStationDrilldown = useCallback(
    async (
      stationId: string,
      officeAddress?: string,
      overrides?: { direction?: CommuteDirection; time?: string; day?: DayType }
    ) => {
      setInspectedStationId(stationId);
      setDrilldownError(null);
      setDrilldownResult(null);

      if (dataSource === 'dummy') return;

      setDrilldownLoading(true);
      try {
        const res = await requestDrilldown({
          stationId,
          destinationStationId: selectedStation.id,
          destLat: customDestination?.lat,
          destLon: customDestination?.lon,
          officeAddress: officeAddress || undefined,
          useGoogle: useGoogleRoutes,
          timeIs: overrides?.direction ?? commuteDirection,
          time: overrides?.time ?? commuteTime,
          dayType: overrides?.day ?? dayType,
        });
        setDrilldownResult(res);
        if (res.usage) {
          setUsage((prev) =>
            prev
              ? { ...prev, ...res.usage }
              : {
                  hasGoogleKey: res.provider === 'google-routes',
                  ...res.usage!,
                }
          );
        }
      } catch (err) {
        setDrilldownError(err instanceof Error ? err.message : 'Drill-down request failed');
      } finally {
        setDrilldownLoading(false);
      }
    },
    [dataSource, selectedStation.id, customDestination, useGoogleRoutes, commuteDirection, commuteTime, dayType]
  );

  async function handleToggleShortlist(station: Station) {
    const exists = shortlistedIds.has(station.id);
    if (dataSource === 'dummy') {
      setShortlist((prev) =>
        exists
          ? prev.filter((it) => it.stationId !== station.id)
          : [
              {
                stationId: station.id,
                stationName: station.name,
                note: '',
                createdAt: new Date().toISOString(),
              },
              ...prev,
            ]
      );
      return;
    }
    try {
      const updated = exists
        ? await removeShortlist(station.id)
        : await addShortlist(station.id, station.name);
      setShortlist(updated);
    } catch {
      // Ignore transient errors
    }
  }

  // Auto-save active London Mapper + SpareRoom filter state for signed-in users
  useEffect(() => {
    if (!currentUser || hydratedUserIdRef.current !== currentUser.id) return;
    const timer = window.setTimeout(() => {
      const mapper: MapperFilterState = {
        destinationStationId: destinationId,
        customDestination,
        maxMinutes,
        maxChanges,
        commuteDirection,
        commuteTime,
        dayType,
      };
      void saveActiveFilterState({ mapper, spareroom: spareRoomFilters }).catch(() => {});
    }, 700);
    return () => window.clearTimeout(timer);
  }, [
    currentUser,
    destinationId,
    customDestination,
    maxMinutes,
    maxChanges,
    commuteDirection,
    commuteTime,
    dayType,
    spareRoomFilters,
  ]);

  function openAuthModal(reason?: string) {
    setAuthModalReason(reason ?? null);
    setAuthModalOpen(true);
  }

  // If visitor opened a shareable /?invite=CODE or /?reset=TOKEN link, open AuthModal
  useEffect(() => {
    if (dataSource === 'dummy') return;
    if (urlResetToken) {
      setAuthModalOpen(true);
      return;
    }
    if (urlInviteCode && !currentUser) {
      setAuthModalReason('You have been invited to join London Mapper.');
      setAuthModalOpen(true);
    }
  }, [urlInviteCode, urlResetToken, dataSource, currentUser]);

  async function handleLogout() {
    await logoutAccount().catch(() => {});
    hydratedUserIdRef.current = null;
    setCurrentUser(null);
    setAdminOpen(false);
    setListings([]);
    setShowFreshness(false);
    setFreshnessPostcodes([]);
    setStayListings([]);
    setSelectedListingId(null);
    setSyncStatus(null);
    setListingGroups([]);
    setSavedListings([]);
    setSavedFilters([]);
    setActiveMapperPresetId(null);
    setActiveSpareRoomPresetId(null);
    setActiveCoupledPresetId(null);
    setSpareRoomFilters((prev) => ({
      ...prev,
      onlySaved: undefined,
      selectedGroupId: undefined,
    }));
    setStayFilters((prev) => ({
      ...prev,
      onlySaved: undefined,
      selectedGroupId: undefined,
    }));
  }

  function currentMapperState(): MapperFilterState {
    return {
      destinationStationId: destinationId,
      customDestination,
      maxMinutes,
      maxChanges,
      commuteDirection,
      commuteTime,
      dayType,
    };
  }

  async function handleSaveMapperPreset(name: string) {
    if (!currentUser) {
      openAuthModal('Sign in to save named London Mapper commute presets.');
      return;
    }
    try {
      const updated = await upsertSavedFilter({
        name,
        kind: 'mapper',
        mapper: currentMapperState(),
      });
      setSavedFilters(updated);
      const created = updated.find((p) => p.kind === 'mapper' && p.name === name.trim());
      if (created) setActiveMapperPresetId(created.id);
    } catch {
      // Ignore
    }
  }

  async function handleSaveSpareRoomPreset(name: string) {
    if (!currentUser) {
      openAuthModal('Sign in to save named SpareRoom filter presets.');
      return;
    }
    try {
      const updated = await upsertSavedFilter({
        name,
        kind: 'spareroom',
        spareroom: spareRoomFilters,
      });
      setSavedFilters(updated);
      const created = updated.find((p) => p.kind === 'spareroom' && p.name === name.trim());
      if (created) setActiveSpareRoomPresetId(created.id);
    } catch {
      // Ignore
    }
  }

  async function handleCreateCoupledPreset(
    name: string,
    mapperPreset: SavedFilterPreset,
    spareroomPreset: SavedFilterPreset
  ) {
    if (!currentUser) return;
    try {
      const updated = await upsertSavedFilter({
        name,
        kind: 'coupled',
        mapperFilterId: mapperPreset.id,
        spareroomFilterId: spareroomPreset.id,
        mapper: mapperPreset.mapper,
        spareroom: spareroomPreset.spareroom,
      });
      setSavedFilters(updated);
      const created = updated.find((p) => p.kind === 'coupled' && p.name === name.trim());
      if (created) setActiveCoupledPresetId(created.id);
    } catch {
      // Ignore
    }
  }

  function handleApplyMapperPreset(preset: SavedFilterPreset) {
    applyMapperFilter(preset.mapper);
    setActiveMapperPresetId(preset.id);
    setActiveCoupledPresetId(null);
  }

  function handleApplySpareRoomPreset(preset: SavedFilterPreset) {
    setSpareRoomFilters(preset.spareroom ?? {});
    setActiveSpareRoomPresetId(preset.id);
    setActiveCoupledPresetId(null);
  }

  function handleApplyCoupledPreset(preset: SavedFilterPreset) {
    const linkedMapper = preset.mapperFilterId
      ? mapperPresets.find((m) => m.id === preset.mapperFilterId)
      : undefined;
    const linkedSR = preset.spareroomFilterId
      ? spareroomPresets.find((s) => s.id === preset.spareroomFilterId)
      : undefined;

    applyMapperFilter(linkedMapper?.mapper ?? preset.mapper);
    setSpareRoomFilters(linkedSR?.spareroom ?? preset.spareroom ?? {});
    setActiveCoupledPresetId(preset.id);
    setActiveMapperPresetId(linkedMapper?.id ?? null);
    setActiveSpareRoomPresetId(linkedSR?.id ?? null);
  }

  async function handleDeleteFilterPreset(id: string) {
    try {
      const updated = await deleteSavedFilter(id);
      setSavedFilters(updated);
      if (activeMapperPresetId === id) setActiveMapperPresetId(null);
      if (activeSpareRoomPresetId === id) setActiveSpareRoomPresetId(null);
      if (activeCoupledPresetId === id) setActiveCoupledPresetId(null);
    } catch {
      // Ignore
    }
  }

  const navigateToAdmin = useCallback(() => {
    try {
      if (window.location.pathname !== '/admin') {
        window.history.pushState({ view: 'admin' }, '', '/admin');
      }
    } catch {
      // Ignore history API errors
    }
    setAdminOpen(true);
  }, []);

  const navigateToMap = useCallback(() => {
    try {
      if (window.location.pathname === '/admin') {
        window.history.pushState({ view: 'map' }, '', '/');
      }
    } catch {
      // Ignore history API errors
    }
    setAdminOpen(false);
  }, []);

  // Keep /admin route synced with browser Back/Forward buttons and document title
  useEffect(() => {
    const onPopState = () => {
      setAdminOpen(window.location.pathname === '/admin');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    document.title = adminOpen ? 'Admin Control Panel | London Mapper' : 'London Mapper';
  }, [adminOpen]);

  // Sorted results list: all listings in commute radius by default, or optionally narrowed to current map view
  const effectiveSortBy: ListingSortOption =
    mode === 'short_stay' && sortBy === 'newest'
      ? 'best_match'
      : mode === 'rental' && sortBy === 'rating_desc'
        ? 'best_match'
        : sortBy;

  const rankedMatchedListings = useMemo(
    () =>
      sortMatchedListings(matchedListings, effectiveSortBy, {
        mode,
        guests: stayFilters.guests,
      }),
    [matchedListings, effectiveSortBy, mode, stayFilters.guests]
  );

  const inMapViewListings = useMemo(
    () => filterListingsInBounds(rankedMatchedListings, mapBounds),
    [rankedMatchedListings, mapBounds]
  );

  const listListings = useMemo(
    () => (onlyInMapView ? inMapViewListings : rankedMatchedListings),
    [onlyInMapView, inMapViewListings, rankedMatchedListings]
  );

  // Top-level /admin page: completely unmounts the WebGL map canvas so scrolling is 100% native
  if (adminOpen) {
    if (currentUser && (currentUser.isAdmin || currentUser.isOperator)) {
      return (
        <AdminPage
          currentUser={currentUser}
          syncStatus={syncStatus}
          reachableStationCount={isochrone.reachableStations.length}
          onStartRadiusSync={handleStartRadiusSync}
          onStartLondonSync={handleStartLondonSync}
          onStopSync={handleStopSync}
          onListingsChanged={() => {
            fetchListings(Boolean(spareRoomFilters.includeGone))
              .then(setListings)
              .catch(() => {});
            fetchAllStayListings(undefined, stayFilters.guests, isochroneBBox ?? undefined)
              .then(setStayListings)
              .catch(() => {});
            fetchProvidersStatus().then(setProviderStatus).catch(() => {});
          }}
          onInviteOnlyChanged={setInviteRequired}
          onClose={navigateToMap}
        />
      );
    }

    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4 text-slate-900">
        <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <h1 className="text-base font-bold text-slate-900">
            {!authChecked ? 'Loading Admin Panel…' : 'Admin Access Required'}
          </h1>
          <p className="mt-1.5 text-xs text-slate-500">
            {!authChecked
              ? 'Checking your session permissions.'
              : 'Sign in with an admin or operator account from the map to access this page.'}
          </p>
          {authChecked && (
            <button
              type="button"
              onClick={navigateToMap}
              className="mt-4 inline-flex min-h-9 items-center justify-center rounded-control bg-accent px-4 text-xs font-semibold text-accent-ink hover:bg-accent-hover"
            >
              Back to Map
            </button>
          )}
        </div>
      </div>
    );
  }

  const activeRightFilterCount =
    mode === 'rental'
      ? countActiveFilters(spareRoomFilters)
      : countActiveStayFilters(stayFilters);

  const rightOffsetPx = inspectedStation || rightSidebarOpen ? RIGHT_SIDEBAR_WIDTH_PX : 0;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-100">
      {/* Top Commute Command Bar — drives the map, list, and filters below */}
      <TopCommuteBar
        mode={mode}
        rentalCount={
          currentUser ? listings.length : (providerStatus?.countsByCategory?.rental ?? 0)
        }
        stayCount={
          (providerStatus?.countsByCategory?.short_stay ?? 0) > 0
            ? providerStatus!.countsByCategory.short_stay
            : stayListings.length
        }
        onChangeMode={handleChangeMode}
        stations={stations}
        lineById={lineById}
        selectedLabel={customDestination ? customDestination.label : selectedStation.name}
        selectedStationId={customDestination ? '' : selectedStation.id}
        isBackendLive={dataSource !== 'dummy'}
        onSelectStation={handleSelectStation}
        onSelectAddress={handleSelectAddress}
        maxMinutes={maxMinutes}
        isPlaying={isPlaying}
        onChangeMaxMinutes={(m) => {
          setIsPlaying(false);
          setMaxMinutes(m);
        }}
        onTogglePlay={() => setIsPlaying((p) => !p)}
        maxChanges={maxChanges}
        onChangeMaxChanges={setMaxChanges}
        commuteDirection={commuteDirection}
        commuteTime={commuteTime}
        dayType={dayType}
        onChangeDirection={(dir) => {
          setCommuteDirection(dir);
          if (inspectedStationId) {
            const nextTime =
              dir === 'Departing' && commuteTime === '09:00'
                ? '17:30'
                : dir === 'Arriving' && commuteTime === '17:30'
                  ? '09:00'
                  : commuteTime;
            runStationDrilldown(inspectedStationId, undefined, { direction: dir, time: nextTime });
          }
        }}
        onChangeTime={(t) => {
          setCommuteTime(t);
          if (inspectedStationId) {
            runStationDrilldown(inspectedStationId, undefined, { time: t });
          }
        }}
        onChangeDayType={(d) => {
          setDayType(d);
          if (inspectedStationId) {
            runStationDrilldown(inspectedStationId, undefined, { day: d });
          }
        }}
        useGoogleRoutes={useGoogleRoutes}
        onToggleGoogleRoutes={handleToggleGoogleRoutes}
        usage={usage}
        currentUser={currentUser}
        mapperPresets={mapperPresets}
        spareroomPresets={spareroomPresets}
        coupledPresets={coupledPresets}
        activeMapperPresetId={activeMapperPresetId}
        activeSpareRoomPresetId={activeSpareRoomPresetId}
        activeCoupledPresetId={activeCoupledPresetId}
        groups={listingGroups}
        savedListings={savedListings}
        selectedGroupId={spareRoomFilters.selectedGroupId}
        onSaveMapperPreset={handleSaveMapperPreset}
        onApplyMapperPreset={handleApplyMapperPreset}
        onApplySpareRoomPreset={handleApplySpareRoomPreset}
        onApplyCoupledPreset={handleApplyCoupledPreset}
        onCreateCoupledPreset={handleCreateCoupledPreset}
        onDeletePreset={handleDeleteFilterPreset}
        onSelectGroup={(groupId) =>
          setSpareRoomFilters((prev) => ({
            ...prev,
            selectedGroupId: groupId,
            onlySaved: groupId ? true : false,
          }))
        }
        onCreateGroup={handleCreateListingGroup}
        onDeleteGroup={handleDeleteListingGroup}
        onOpenAuth={openAuthModal}
        onOpenAdmin={
          currentUser && (currentUser.isAdmin || currentUser.isOperator)
            ? navigateToAdmin
            : undefined
        }
        onLogout={handleLogout}
      />

      {/* Workspace Area: Full-Bleed Map Underlay + Docked Collapsible Left/Right Sidebars */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {/* Isolated stacking context keeps all map tiles, deck.gl layers, and pins strictly below sidebars */}
        <main className="relative z-0 isolate h-full w-full" aria-label="London reverse commute map">
          <LondonMap
            stations={stations}
            segments={segments}
            stationById={stationById}
            lineById={lineById}
            isochrone={isochrone}
            visibleBands={visibleBands}
            matchedListings={rankedMatchedListings}
            showListings={showListings}
            mapPinLimit={mapPinLimit}
            showFreshness={mode === 'rental' && showFreshness}
            freshnessPostcodes={freshnessPostcodes}
            selectedListingId={selectedListingId}
            hoveredListingId={hoveredListingId}
            hoveredStationId={hoveredStationId}
            inspectedStationId={inspectedStationId}
            leftOffsetPx={leftSidebarOpen ? 348 : 0}
            rightOffsetPx={rightOffsetPx}
            onHoverStation={setHoveredStationId}
            onInspectStation={(st) => runStationDrilldown(st.id)}
            onSelectListing={(m) => setSelectedListingId(m.listing.id)}
            onHoverListing={setHoveredListingId}
            onBoundsChange={setMapBounds}
          />
        </main>

        {/* Left Docked Collapsible Sidebar: Commute Radius / Map-View Results List */}
        <ResultsPanel
          open={leftSidebarOpen}
          onToggleOpen={handleToggleLeftSidebar}
          mode={mode}
          listings={listListings}
          inRadiusCount={matchedListings.length}
          inMapViewCount={inMapViewListings.length}
          onlyInMapView={onlyInMapView}
          onToggleOnlyInMapView={setOnlyInMapView}
          sortBy={effectiveSortBy}
          onChangeSort={setSortBy}
          mapPinLimit={mapPinLimit}
          onChangeMapPinLimit={handleChangeMapPinLimit}
          showListings={showListings}
          onToggleShowListings={setShowListings}
          hoveredListingId={hoveredListingId}
          selectedListingId={selectedListingId}
          onHoverListing={setHoveredListingId}
          onSelectListing={(m) => setSelectedListingId(m.listing.id)}
          currentUser={currentUser}
          isBackendLive={dataSource !== 'dummy'}
          onOpenAuth={openAuthModal}
        />

        {/* Right Docked Slot: Station Route Details OR Collapsible Filters Sidebar */}
        {inspectedStation ? (
          <DrilldownDrawer
            station={inspectedStation}
            destination={isochrone.destination}
            mode={mode}
            stayFilters={stayFilters}
            maxRentPcm={spareRoomFilters.maxRentPcm}
            bookingAffiliateId={providerStatus?.bookingAffiliateId}
            commuteDirection={commuteDirection}
            commuteTime={commuteTime}
            dayType={dayType}
            isShortlisted={shortlistedIds.has(inspectedStation.id)}
            isBackendLive={dataSource !== 'dummy'}
            loading={drilldownLoading}
            error={drilldownError}
            result={drilldownResult}
            onRunDrilldown={(addr) => runStationDrilldown(inspectedStation.id, addr)}
            onToggleShortlist={() => handleToggleShortlist(inspectedStation)}
            onClose={() => setInspectedStationId(null)}
            docked
          />
        ) : (
          <FiltersSidebar
            open={rightSidebarOpen}
            onToggleOpen={handleToggleRightSidebar}
            mode={mode}
            activeFilterCount={activeRightFilterCount}
          >
            {mode === 'rental' ? (
              <SpareRoomFiltersPanel
                currentUser={currentUser}
                filters={spareRoomFilters}
                showListings={showListings}
                showFreshness={showFreshness}
                inRadiusCount={matchedListings.length}
                totalCount={listings.length}
                isBackendLive={dataSource !== 'dummy'}
                groups={listingGroups}
                savedListings={savedListings}
                savedSpareRoomFilters={spareroomPresets}
                activeSpareRoomPresetId={activeSpareRoomPresetId}
                onChangeFilters={setSpareRoomFilters}
                onResetFilters={() => {
                  setSpareRoomFilters({});
                  setActiveSpareRoomPresetId(null);
                  setActiveCoupledPresetId(null);
                }}
                onToggleShow={setShowListings}
                onToggleFreshness={setShowFreshness}
                onCreateGroup={handleCreateListingGroup}
                onDeleteGroup={handleDeleteListingGroup}
                onSaveSpareRoomPreset={handleSaveSpareRoomPreset}
                onApplySpareRoomPreset={handleApplySpareRoomPreset}
                onDeleteSpareRoomPreset={handleDeleteFilterPreset}
                onRequestAuth={openAuthModal}
                docked
                onCollapseSidebar={() => handleToggleRightSidebar(false)}
              />
            ) : (
              <StayFiltersPanel
                currentUser={currentUser}
                filters={stayFilters}
                showListings={showListings}
                inRadiusCount={matchedListings.length}
                totalCount={stayListings.length}
                destinationName={
                  customDestination ? customDestination.label : isochrone.destination.name
                }
                destinationLat={
                  customDestination ? customDestination.lat : isochrone.destination.lat
                }
                destinationLon={
                  customDestination ? customDestination.lon : isochrone.destination.lon
                }
                bookingAffiliateId={providerStatus?.bookingAffiliateId}
                airbnbProvider={airbnbProvider}
                liveRatesEnabled={providerStatus?.liveRatesEnabled}
                liveRatesMode={providerStatus?.liveRatesMode}
                nuiteeInRadiusCount={nuiteeInRadiusIds.length}
                liveRatesLoadedCount={Object.keys(liveRatesById).length}
                liveRatesLoading={liveRatesLoading}
                liveRatesError={liveRatesError}
                groups={listingGroups}
                savedListings={savedListings}
                onChangeFilters={setStayFilters}
                onResetFilters={() => setStayFilters(createDefaultStayFilters())}
                onToggleShow={setShowListings}
                onFetchLiveRates={() => void handleFetchLiveHotelRates()}
                onCreateGroup={handleCreateListingGroup}
                onDeleteGroup={handleDeleteListingGroup}
                onCreateClip={handleCreateUserClip}
                onRequestAuth={openAuthModal}
                docked
                onCollapseSidebar={() => handleToggleRightSidebar(false)}
              />
            )}
          </FiltersSidebar>
        )}

        {/* Map Travel Time Key (automatically shifts when right sidebar is open) */}
        <MapLegend
          bands={isochrone.isochroneBands.features.map((f) => f.properties)}
          hiddenBandIndices={hiddenBandIndices}
          rightOffsetPx={rightOffsetPx}
          onToggleBand={handleToggleBand}
          onShowAllBands={() => setHiddenBandIndices(new Set())}
        />
      </div>

      {/* Listing / Short Stay Detail Modal */}
      <ListingModal
        matched={selectedListing}
        destinationName={isochrone.destination.name}
        isSignedIn={Boolean(currentUser)}
        groups={listingGroups}
        stayFilters={stayFilters}
        bookingAffiliateId={providerStatus?.bookingAffiliateId}
        airbnbAttribution={airbnbProvider?.attribution}
        onSaveToGroup={handleSaveListingToGroup}
        onUnsave={handleUnsaveListing}
        onDeleteClip={handleDeleteUserClip}
        onRequestAuth={openAuthModal}
        onClose={() => setSelectedListingId(null)}
        onInspectNearestStation={handleInspectNearestStationByName}
      />

      {/* User Account Sign-In / Register / Password Reset Modal */}
      <AuthModal
        open={authModalOpen}
        initialInviteCode={urlInviteCode}
        initialResetToken={urlResetToken}
        reason={authModalReason}
        inviteRequired={inviteRequired || Boolean(urlInviteCode)}
        onResetComplete={() => {
          setUrlResetToken('');
          try {
            const url = new URL(window.location.href);
            url.searchParams.delete('reset');
            window.history.replaceState({}, '', url.toString());
          } catch {
            // Ignore
          }
        }}
        onSuccess={(user) => {
          if (urlInviteCode) {
            setUrlInviteCode('');
            try {
              const url = new URL(window.location.href);
              url.searchParams.delete('invite');
              window.history.replaceState({}, '', url.toString());
            } catch {
              // Ignore
            }
          }
          void hydrateUserSession(user);
        }}
        onClose={() => setAuthModalOpen(false)}
      />

      {/* Polite live region for screen reader updates */}
      <div className="visually-hidden" aria-live="polite">
        {selectedStation.name}, {maxMinutes} minutes: {isochrone.reachableStations.length} stations
        reachable.
      </div>
    </div>
  );
}
