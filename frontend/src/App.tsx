import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  ChevronDown,
  ChevronUp,
  LogIn,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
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
import { StationAutocomplete } from './components/StationAutocomplete';
import { TimeSlider } from './components/TimeSlider';
import { ChangesSlider } from './components/ChangesSlider';
import { LondonMap } from './components/LondonMap';
import { DrilldownDrawer } from './components/DrilldownDrawer';
import { MapLegend } from './components/MapLegend';
import { SettingsPopover } from './components/SettingsPopover';
import { CommuteTimeControl } from './components/CommuteTimeControl';
import { ModePillbox } from './components/ModePillbox';
import { SpareRoomFiltersPanel } from './components/SpareRoomFiltersPanel';
import { StayFiltersPanel } from './components/StayFiltersPanel';
import { ListingModal } from './components/ListingModal';
import { AuthModal } from './components/AuthModal';
import { UserProfileMenu } from './components/UserProfileMenu';
import { AdminPage } from './components/AdminPage';
import { LogoMark } from './components/LogoMark';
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
  const [mapperExpanded, setMapperExpanded] = useState<boolean>(true);

  const [backendIsochrone, setBackendIsochrone] = useState<IsochroneResponse | null>(null);
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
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
  const [addingPreset, setAddingPreset] = useState<boolean>(false);
  const [newPresetName, setNewPresetName] = useState<string>('');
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

  const hydrateUserSession = useCallback(
    async (user: AuthUser, availableStations?: Station[], signal?: AbortSignal) => {
      hydratedUserIdRef.current = null;
      setCurrentUser(user);
      const [groupsRes, presets, active, loadedListings, loadedStays, sync] = await Promise.all([
        fetchListingGroups(signal).catch(() => ({ groups: [], saved: [] })),
        fetchSavedFilters(signal).catch(() => []),
        fetchActiveFilterState(signal).catch(() => null),
        fetchListings(false, signal).catch(() => []),
        fetchListings({ category: 'short_stay', includeUnpriced: true, limit: 2000 }, signal).catch(
          () => []
        ),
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
    [applyMapperFilter]
  );

  const connectToBackend = useCallback((signal?: AbortSignal) => {
    setIsConnecting(true);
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
      })
      .finally(() => {
        setIsConnecting(false);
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
            fetchListings({ category: 'short_stay', includeUnpriced: true, limit: 2000 })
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
              className="mt-4 inline-flex min-h-9 items-center justify-center rounded-xl bg-teal-700 px-4 text-xs font-semibold text-white hover:bg-teal-800"
            >
              Back to Map
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-slate-100">
      {/* Isolated stacking context keeps all map tiles, deck.gl layers, and pins strictly below HUD panels */}
      <main className="relative z-0 isolate h-full w-full" aria-label="London reverse commute map">
        <LondonMap
          stations={stations}
          segments={segments}
          stationById={stationById}
          lineById={lineById}
          isochrone={isochrone}
          visibleBands={visibleBands}
          matchedListings={matchedListings}
          showListings={showListings}
          showFreshness={mode === 'rental' && showFreshness}
          freshnessPostcodes={freshnessPostcodes}
          selectedListingId={selectedListingId}
          hoveredStationId={hoveredStationId}
          inspectedStationId={inspectedStationId}
          onHoverStation={setHoveredStationId}
          onInspectStation={(st) => runStationDrilldown(st.id)}
          onSelectListing={(m) => setSelectedListingId(m.listing.id)}
        />
      </main>

      {/* Left-Hand Floating HUD Stack: Mode Pillbox + London Mapper + Active Mode Filters */}
      <aside
        aria-label="Search and filter controls"
        className="pointer-events-none absolute left-4 top-4 z-20 flex max-h-[calc(100vh-2rem)] w-[min(calc(100vw-2rem),22.5rem)] flex-col gap-2.5"
      >
        <ModePillbox
          mode={mode}
          rentalCount={currentUser ? listings.length : providerStatus?.countsByCategory?.rental}
          stayCount={currentUser ? stayListings.length : providerStatus?.countsByCategory?.short_stay}
          onChangeMode={handleChangeMode}
        />

        {/* Card 1: Collapsible London Mapper */}
        <section
          aria-label="London Mapper commute controls"
          className="pointer-events-auto flex shrink-0 flex-col rounded-2xl border border-slate-200/90 bg-white/94 shadow-xl backdrop-blur-md"
        >
          <div className={`px-4 py-3 ${mapperExpanded ? 'border-b border-slate-200/80' : ''}`}>
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setMapperExpanded((v) => !v)}
                aria-expanded={mapperExpanded}
                className="flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-2 focus-visible:outline-teal-700"
              >
                <LogoMark className="h-7 w-7 shrink-0 shadow-xs" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h1 className="text-sm font-bold tracking-tight text-slate-900">
                      London Mapper
                    </h1>
                    <span className="font-mono text-[10px] font-semibold tabular-nums text-teal-800">
                      {isochrone.reachableStations.length} stns
                    </span>
                  </div>
                  <p className="truncate text-[11px] text-slate-500">
                    {mapperExpanded
                      ? dataSource === 'dummy'
                        ? 'Reverse Tube · Dummy data'
                        : `TfL Network (${dataSource})`
                      : `${customDestination ? customDestination.label : selectedStation.name} · ${maxMinutes}m`}
                  </p>
                </div>
              </button>

              <div className="flex shrink-0 items-center gap-1">
                {dataSource === 'dummy' && (
                  <button
                    type="button"
                    onClick={() => connectToBackend()}
                    disabled={isConnecting}
                    title="Retry connecting to Go backend"
                    aria-label="Retry connecting to Go backend"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-amber-200 bg-amber-50 text-amber-700 transition hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-teal-700 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${isConnecting ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                )}
                <SettingsPopover
                  useGoogleRoutes={useGoogleRoutes}
                  onToggleGoogleRoutes={handleToggleGoogleRoutes}
                  usage={usage}
                />
                <button
                  type="button"
                  onClick={() => setMapperExpanded((v) => !v)}
                  title={mapperExpanded ? 'Collapse London Mapper' : 'Expand London Mapper'}
                  aria-label={mapperExpanded ? 'Collapse London Mapper' : 'Expand London Mapper'}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-50 hover:text-slate-800 focus-visible:outline-2 focus-visible:outline-teal-700"
                >
                  {mapperExpanded ? (
                    <ChevronUp className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {mapperExpanded && usage && (
              <div className="mt-2 flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1 text-[10px] text-slate-600">
                <span>
                  Street Shapes (Valhalla):{' '}
                  <strong className={usage.valhallaHealthy ? 'text-emerald-700' : 'text-slate-500'}>
                    {usage.valhallaHealthy ? 'OSM Streets Active' : 'Grid Fallback'}
                  </strong>
                </span>
                {typeof usage.cachedStreetIsochrones === 'number' && usage.cachedStreetIsochrones > 0 && (
                  <span className="font-mono tabular-nums text-slate-500">
                    {usage.cachedStreetIsochrones} cached
                  </span>
                )}
              </div>
            )}
          </div>

          {mapperExpanded && (
            <div className="space-y-3.5 px-4 py-3.5">
              <StationAutocomplete
                stations={stations}
                lineById={lineById}
                selectedLabel={customDestination ? customDestination.label : selectedStation.name}
                selectedStationId={customDestination ? '' : selectedStation.id}
                isBackendLive={dataSource !== 'dummy'}
                onSelectStation={handleSelectStation}
                onSelectAddress={handleSelectAddress}
              />

              <CommuteTimeControl
                direction={commuteDirection}
                time={commuteTime}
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
              />

              <TimeSlider
                value={maxMinutes}
                isPlaying={isPlaying}
                onChange={(m) => {
                  setIsPlaying(false);
                  setMaxMinutes(m);
                }}
                onTogglePlay={() => setIsPlaying((p) => !p)}
              />

              <ChangesSlider value={maxChanges} onChange={setMaxChanges} />

              {/* Saved London Mapper Commute Filters */}
              {dataSource !== 'dummy' && (
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700">
                      <Bookmark className="h-3 w-3 text-teal-700" aria-hidden="true" />
                      Saved Commute Filters
                    </span>
                    {currentUser ? (
                      <button
                        type="button"
                        onClick={() => setAddingPreset((v) => !v)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                      >
                        <Plus className="h-3 w-3" aria-hidden="true" />
                        Save current
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          openAuthModal('Sign in to save named London Mapper commute filters.')
                        }
                        className="text-[10px] font-semibold text-teal-700 hover:underline"
                      >
                        Sign in to save
                      </button>
                    )}
                  </div>

                  {currentUser && mapperPresets.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {mapperPresets.map((preset) => {
                        const isActive = activeMapperPresetId === preset.id;
                        return (
                          <div key={preset.id} className="inline-flex items-center">
                            <button
                              type="button"
                              onClick={() => handleApplyMapperPreset(preset)}
                              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-semibold transition ${
                                isActive
                                  ? 'border-teal-700 bg-teal-700 text-white'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              {preset.name}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteFilterPreset(preset.id)}
                              aria-label={`Delete saved commute filter ${preset.name}`}
                              className="ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                            >
                              <X className="h-2.5 w-2.5" aria-hidden="true" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {currentUser && mapperPresets.length === 0 && !addingPreset && (
                    <p className="mt-1 text-[10px] text-slate-400">
                      Save your destination &amp; travel time presets here, then couple with SpareRoom filters in your profile.
                    </p>
                  )}

                  {addingPreset && currentUser && (
                    <form
                      className="mt-2 flex items-center gap-1.5 border-t border-slate-200/70 pt-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const trimmed = newPresetName.trim();
                        if (!trimmed) return;
                        void handleSaveMapperPreset(trimmed);
                        setNewPresetName('');
                        setAddingPreset(false);
                      }}
                    >
                      <input
                        type="text"
                        value={newPresetName}
                        onChange={(e) => setNewPresetName(e.target.value)}
                        placeholder="Preset name (e.g. King's Cross 30m)"
                        className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-900 focus:border-teal-600 focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="rounded-lg bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-800"
                      >
                        Save
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Card 2: Active Mode Filters (Rentals vs Unified Short Stays) */}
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
          />
        ) : (
          <StayFiltersPanel
            currentUser={currentUser}
            filters={stayFilters}
            showListings={showListings}
            inRadiusCount={matchedListings.length}
            totalCount={stayListings.length}
            destinationName={customDestination ? customDestination.label : isochrone.destination.name}
            destinationLat={customDestination ? customDestination.lat : isochrone.destination.lat}
            destinationLon={customDestination ? customDestination.lon : isochrone.destination.lon}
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
          />
        )}
      </aside>

      {/* Map Travel Time Key */}
      <MapLegend
        bands={isochrone.isochroneBands.features.map((f) => f.properties)}
        hiddenBandIndices={hiddenBandIndices}
        onToggleBand={handleToggleBand}
        onShowAllBands={() => setHiddenBandIndices(new Set())}
      />

      {/* Top-Right Expandable User Profile / Sign-in Pill (yields to Route Details Drawer) */}
      {!inspectedStation && dataSource !== 'dummy' && (
        currentUser ? (
          <UserProfileMenu
            user={currentUser}
            mapperPresets={mapperPresets}
            spareroomPresets={spareroomPresets}
            coupledPresets={coupledPresets}
            activeMapperPresetId={activeMapperPresetId}
            activeSpareRoomPresetId={activeSpareRoomPresetId}
            activeCoupledPresetId={activeCoupledPresetId}
            groups={listingGroups}
            savedListings={savedListings}
            selectedGroupId={spareRoomFilters.selectedGroupId}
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
            onOpenAdmin={currentUser.isAdmin || currentUser.isOperator ? navigateToAdmin : undefined}
            onLogout={handleLogout}
          />
        ) : (
          <div className="pointer-events-auto absolute right-4 top-4 z-20">
            <button
              type="button"
              onClick={() => openAuthModal()}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/90 bg-white/95 px-3.5 py-2 text-xs font-bold text-slate-800 shadow-lg backdrop-blur-md transition hover:bg-white focus-visible:outline-2 focus-visible:outline-teal-700"
            >
              <LogIn className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
              Sign in
            </button>
          </div>
        )
      )}

      {/* Right-Hand Panel: Route Details Drawer (when inspecting a station) */}
      {inspectedStation && (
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
        />
      )}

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
