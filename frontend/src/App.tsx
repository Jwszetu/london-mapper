import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  RefreshCw,
  Star,
  TrainFront,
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
  deleteListingGroup,
  fetchIsochrone,
  fetchListingGroups,
  fetchListings,
  fetchNetwork,
  fetchShortlist,
  fetchSyncStatus,
  fetchUsage,
  removeShortlist,
  requestDrilldown,
  saveListingToGroup,
  startLondonSync,
  startRadiusSync,
  stopSyncJob,
  unsaveListing,
} from './services/apiClient';
import type {
  DrilldownResult,
  GeocodeResult,
  Listing,
  ListingGroup,
  SavedListing,
  ShortlistItem,
  SpareRoomFilters,
  SyncJobStatus,
  UsagePayload,
} from './services/apiClient';
import { dissolveDisjointBands } from './utils/isochroneBands';
import { extractReachableStationAnchors, filterListingsInBands } from './utils/listingFilter';
import type { MatchedListing } from './utils/listingFilter';
import { StationAutocomplete } from './components/StationAutocomplete';
import { TimeSlider } from './components/TimeSlider';
import { ChangesSlider } from './components/ChangesSlider';
import { LondonMap } from './components/LondonMap';
import { DrilldownDrawer } from './components/DrilldownDrawer';
import { MapLegend } from './components/MapLegend';
import { SettingsPopover } from './components/SettingsPopover';
import { CommuteTimeControl } from './components/CommuteTimeControl';
import { SpareRoomFiltersPanel } from './components/SpareRoomFiltersPanel';
import { ListingModal } from './components/ListingModal';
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
  const [showSearchList, setShowSearchList] = useState<boolean>(true);
  const [copiedCodes, setCopiedCodes] = useState<boolean>(false);

  const [backendIsochrone, setBackendIsochrone] = useState<IsochroneResponse | null>(null);
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [usage, setUsage] = useState<UsagePayload | null>(null);
  const [shortlist, setShortlist] = useState<ShortlistItem[]>([]);

  // Stage 2: Targeted drill-down state
  const [inspectedStationId, setInspectedStationId] = useState<string | null>(null);
  const [drilldownLoading, setDrilldownLoading] = useState<boolean>(false);
  const [drilldownError, setDrilldownError] = useState<string | null>(null);
  const [drilldownResult, setDrilldownResult] = useState<DrilldownResult | null>(null);

  // Stage 3: Rental listings, saved groups & background sync state
  const [listings, setListings] = useState<Listing[]>([]);
  const [listingGroups, setListingGroups] = useState<ListingGroup[]>([]);
  const [savedListings, setSavedListings] = useState<SavedListing[]>([]);
  const [showListings, setShowListings] = useState<boolean>(true);
  const [spareRoomFilters, setSpareRoomFilters] = useState<SpareRoomFilters>({});
  const [selectedListingId, setSelectedListingId] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncJobStatus | null>(null);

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
        fetchListings(false, signal).then(setListings).catch(() => {});
        fetchListingGroups(signal)
          .then((res) => {
            setListingGroups(res.groups);
            setSavedListings(res.saved);
          })
          .catch(() => {});
        fetchSyncStatus(signal).then(setSyncStatus).catch(() => {});
      })
      .catch(() => {
        // Go backend not running yet — keep dummy dataset seamlessly
      })
      .finally(() => {
        setIsConnecting(false);
      });
  }, []);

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

  const matchedListings = useMemo(
    () =>
      filterListingsInBands(
        listings,
        visibleBands,
        spareRoomFilters,
        savedByListingId,
        groupById
      ),
    [listings, visibleBands, spareRoomFilters, savedByListingId, groupById]
  );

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

  // Re-fetch listings when user toggles "Show gone"
  useEffect(() => {
    if (dataSource === 'dummy') return;
    const controller = new AbortController();
    fetchListings(Boolean(spareRoomFilters.includeGone), controller.signal)
      .then(setListings)
      .catch(() => {});
    return () => controller.abort();
  }, [dataSource, spareRoomFilters.includeGone]);

  // Poll sync job status while running and stream newly saved listings onto the map
  useEffect(() => {
    if (dataSource === 'dummy' || !syncStatus?.running) return;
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

  async function handleCopyPostcodes() {
    const codes = isochrone.searchAreas.outwardCodes.map((c) => c.code).join(', ');
    if (!codes) return;
    try {
      await navigator.clipboard.writeText(codes);
      setCopiedCodes(true);
      window.setTimeout(() => setCopiedCodes(false), 1800);
    } catch {
      // Clipboard may be restricted
    }
  }

  const areaItems =
    isochrone.searchAreas.outwardCodes.length > 0
      ? isochrone.searchAreas.outwardCodes.map((c) => ({
          label: c.code,
          minMinutes: c.minMinutes,
        }))
      : isochrone.searchAreas.areas.map((a) => ({
          label: a.name,
          minMinutes: a.minMinutes,
        }));

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-slate-100">
      <main className="h-full w-full" aria-label="London reverse commute map">
        <LondonMap
          stations={stations}
          segments={segments}
          stationById={stationById}
          lineById={lineById}
          isochrone={isochrone}
          visibleBands={visibleBands}
          matchedListings={matchedListings}
          showListings={showListings}
          selectedListingId={selectedListingId}
          hoveredStationId={hoveredStationId}
          inspectedStationId={inspectedStationId}
          onHoverStation={setHoveredStationId}
          onInspectStation={(st) => runStationDrilldown(st.id)}
          onSelectListing={(m) => setSelectedListingId(m.listing.id)}
        />
      </main>

      {/* Top-Left Control HUD */}
      <aside
        aria-label="Commute search controls"
        className="pointer-events-auto absolute left-4 top-4 z-20 flex max-h-[calc(100vh-2rem)] w-[calc(100vw-2rem)] max-w-sm flex-col rounded-2xl border border-slate-200/90 bg-white/92 shadow-xl backdrop-blur-md"
      >
        <div className="border-b border-slate-200/80 px-4 pb-3 pt-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-teal-700 text-white shadow-xs">
                <TrainFront className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <h1 className="text-sm font-bold tracking-tight text-slate-900">
                  London Mapper
                </h1>
                <p className="text-[11px] text-slate-500">
                  {dataSource === 'dummy' ? 'Reverse Tube · Dummy data' : `TfL Network (${dataSource})`}
                </p>
              </div>
            </div>
            <div className="flex flex-col items-end gap-1">
              <div className="flex items-center gap-1">
                <span
                  title={
                    dataSource === 'dummy'
                      ? 'Go backend offline — using built-in dummy dataset'
                      : `Connected to Go backend (${dataSource})`
                  }
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                    dataSource === 'dummy'
                      ? 'border-amber-200 bg-amber-50 text-amber-800'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      dataSource === 'dummy' ? 'bg-amber-500' : 'bg-emerald-500'
                    }`}
                    aria-hidden="true"
                  />
                  {dataSource === 'dummy'
                    ? 'Dummy Data'
                    : dataSource === 'tfl-cached'
                      ? 'Live TfL (Cached)'
                      : 'Live TfL'}
                </span>
                {dataSource === 'dummy' && (
                  <button
                    type="button"
                    onClick={() => connectToBackend()}
                    disabled={isConnecting}
                    title="Retry connecting to Go backend"
                    aria-label="Retry connecting to Go backend"
                    className="inline-flex min-h-6 min-w-6 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-50 hover:text-slate-800 focus-visible:outline-2 focus-visible:outline-teal-700 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${isConnecting ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                )}
                <SettingsPopover
                  useGoogleRoutes={useGoogleRoutes}
                  onToggleGoogleRoutes={handleToggleGoogleRoutes}
                  usage={usage}
                />
              </div>
              <span className="font-mono text-[11px] font-semibold tabular-nums text-teal-800">
                {isochrone.reachableStations.length} stations
              </span>
            </div>
          </div>

          {usage && (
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

        <div className="space-y-4 px-4 py-3.5">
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
        </div>

        {/* Collapsible "Where to Search" Summary */}
        <div className="flex min-h-0 flex-1 flex-col border-t border-slate-200/80">
          <button
            type="button"
            aria-expanded={showSearchList}
            onClick={() => setShowSearchList((v) => !v)}
            className="flex min-h-10 w-full items-center justify-between px-4 py-2 text-left text-xs font-semibold uppercase tracking-wider text-slate-600 hover:bg-slate-50/80 focus-visible:outline-2 focus-visible:outline-teal-700"
          >
            <span>
              Where to Search ({areaItems.length} areas{shortlist.length > 0 ? ` · ${shortlist.length} ★` : ''})
            </span>
            {showSearchList ? (
              <ChevronUp className="h-4 w-4 text-slate-400" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden="true" />
            )}
          </button>

          {showSearchList && (
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-3.5">
              {/* Areas / Postcodes */}
              {areaItems.length > 0 && (
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-[11px] font-medium text-slate-500">
                      {isochrone.searchAreas.outwardCodes.length > 0
                        ? 'Outward Postcodes'
                        : 'Fare Zones'}
                    </span>
                    {isochrone.searchAreas.outwardCodes.length > 0 && (
                      <button
                        type="button"
                        onClick={handleCopyPostcodes}
                        className="inline-flex min-h-6 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-teal-700 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-teal-700"
                      >
                        {copiedCodes ? (
                          <>
                            <Check className="h-3 w-3" aria-hidden="true" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" aria-hidden="true" />
                            Copy all
                          </>
                        )}
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {areaItems.slice(0, 14).map((item) => (
                      <span
                        key={item.label}
                        title={`Fastest: ${Math.round(item.minMinutes)} min`}
                        className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700"
                      >
                        {item.label}
                      </span>
                    ))}
                    {areaItems.length > 14 && (
                      <span className="px-1 py-0.5 text-[11px] text-slate-400">
                        +{areaItems.length - 14} more
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* Reachable Stations List */}
              <div>
                <span className="mb-1.5 block text-[11px] font-medium text-slate-500">
                  Stations within {maxMinutes}m (click for route details)
                </span>
                <ul className="space-y-1">
                  {isochrone.reachableStations
                    .filter((r) => r.station.id !== selectedStation.id)
                    .slice(0, 20)
                    .map((r) => {
                      const starred = shortlistedIds.has(r.station.id);
                      const isInspected = inspectedStationId === r.station.id;
                      return (
                        <li key={r.station.id} className="flex items-center gap-1">
                          <button
                            type="button"
                            onMouseEnter={() => setHoveredStationId(r.station.id)}
                            onMouseLeave={() => setHoveredStationId(null)}
                            onClick={() => runStationDrilldown(r.station.id)}
                            className={`flex min-h-8 min-w-0 flex-1 items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-xs transition focus-visible:outline-2 focus-visible:outline-teal-700 ${
                              isInspected
                                ? 'bg-teal-50 ring-1 ring-teal-300'
                                : 'hover:bg-teal-50/70'
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className="flex shrink-0 items-center gap-0.5">
                                {r.station.lines.slice(0, 3).map((lineId) => {
                                  const line = lineById.get(lineId);
                                  if (!line) return null;
                                  return (
                                    <span
                                      key={lineId}
                                      className="h-2 w-2 rounded-full"
                                      style={{ backgroundColor: line.color }}
                                    />
                                  );
                                })}
                              </span>
                              <span className="truncate font-medium text-slate-800">
                                {r.station.name}
                              </span>
                            </div>
                            <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-teal-800">
                              {Math.round(r.totalMinutes)}m
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleToggleShortlist(r.station)}
                            title={starred ? 'Remove from shortlist' : 'Save to shortlist'}
                            aria-label={starred ? `Remove ${r.station.name} from shortlist` : `Save ${r.station.name} to shortlist`}
                            className={`inline-flex min-h-7 min-w-7 shrink-0 items-center justify-center rounded-md border transition focus-visible:outline-2 focus-visible:outline-teal-700 ${
                              starred
                                ? 'border-amber-300 bg-amber-50 text-amber-600'
                                : 'border-slate-200 bg-white text-slate-400 hover:text-slate-700'
                            }`}
                          >
                            <Star className={`h-3 w-3 ${starred ? 'fill-amber-400' : ''}`} aria-hidden="true" />
                          </button>
                        </li>
                      );
                    })}
                </ul>
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Map Travel Time Key */}
      <MapLegend
        bands={isochrone.isochroneBands.features.map((f) => f.properties)}
        hiddenBandIndices={hiddenBandIndices}
        onToggleBand={handleToggleBand}
        onShowAllBands={() => setHiddenBandIndices(new Set())}
      />

      {/* Right-Hand Panel: Route Details Drawer (when inspecting a station) OR SpareRoom Filters */}
      {inspectedStation ? (
        <DrilldownDrawer
          station={inspectedStation}
          destination={isochrone.destination}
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
      ) : (
        <SpareRoomFiltersPanel
          filters={spareRoomFilters}
          showListings={showListings}
          inRadiusCount={matchedListings.length}
          totalCount={listings.length}
          isBackendLive={dataSource !== 'dummy'}
          syncStatus={syncStatus}
          groups={listingGroups}
          savedListings={savedListings}
          onChangeFilters={setSpareRoomFilters}
          onResetFilters={() => setSpareRoomFilters({})}
          onToggleShow={setShowListings}
          onStartRadiusSync={handleStartRadiusSync}
          onStartLondonSync={handleStartLondonSync}
          onStopSync={handleStopSync}
          onCreateGroup={handleCreateListingGroup}
          onDeleteGroup={handleDeleteListingGroup}
        />
      )}

      {/* Stage 3: Rental Listing Detail Modal */}
      <ListingModal
        matched={selectedListing}
        destinationName={isochrone.destination.name}
        groups={listingGroups}
        onSaveToGroup={handleSaveListingToGroup}
        onUnsave={handleUnsaveListing}
        onClose={() => setSelectedListingId(null)}
        onInspectNearestStation={handleInspectNearestStationByName}
      />

      {/* Polite live region for screen reader updates */}
      <div className="visually-hidden" aria-live="polite">
        {selectedStation.name}, {maxMinutes} minutes: {isochrone.reachableStations.length} stations
        reachable.
      </div>
    </div>
  );
}
