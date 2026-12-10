import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LocateFixed, Minus, Plus } from 'lucide-react';
import Map, { Marker, useControl } from 'react-map-gl/maplibre';
import type { MapRef } from 'react-map-gl/maplibre';
import { MapboxOverlay } from '@deck.gl/mapbox';
import type { MapboxOverlayProps } from '@deck.gl/mapbox';
import { GeoJsonLayer, PathLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import type { PickingInfo } from '@deck.gl/core';
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import { BAND_PALETTE } from '../utils/isochroneBands';
import type { MatchedListing } from '../utils/listingFilter';
import type { MapBounds } from '../utils/listingSort';
import {
  buildSuperclusterIndex,
  computeMapMarkers,
  DEFAULT_MAP_PIN_LIMIT,
  SUPERCLUSTER_MAX_ZOOM,
} from '../utils/mapCluster';
import type { MapCluster, MapPinLimit, PanLead } from '../utils/mapCluster';
import type { PostcodeFreshness } from '../services/apiClient';
import { ListingPinMarker } from './ListingPinMarker';
import type {
  IsochroneBandProperties,
  IsochroneResponse,
  NetworkSegment,
  ReachableStation,
  Station,
  TransitLine,
} from '../types/transit';

interface LondonMapProps {
  stations: Station[];
  segments: NetworkSegment[];
  stationById: Map<string, Station>;
  lineById: Map<string, TransitLine>;
  isochrone: IsochroneResponse;
  visibleBands: FeatureCollection<Polygon | MultiPolygon, IsochroneBandProperties>;
  matchedListings: MatchedListing[];
  showListings: boolean;
  mapPinLimit?: MapPinLimit;
  showFreshness: boolean;
  freshnessPostcodes: PostcodeFreshness[];
  selectedListingId: string | null;
  hoveredListingId?: string | null;
  hoveredStationId: string | null;
  inspectedStationId: string | null;
  leftOffsetPx?: number;
  rightOffsetPx?: number;
  onHoverStation: (stationId: string | null) => void;
  onInspectStation: (station: Station) => void;
  onSelectListing: (matched: MatchedListing) => void;
  onHoverListing?: (listingId: string | null) => void;
  onBoundsChange?: (bounds: MapBounds) => void;
}

interface PostcodePolygonProps {
  postcode: string;
  lon: number;
  lat: number;
}

type PostcodeGeoJSON = FeatureCollection<Polygon | MultiPolygon, PostcodePolygonProps>;

let cachedPostcodeGeoJSON: PostcodeGeoJSON | null = null;

// OpenFreeMap Positron place layers whose font size scales up aggressively with zoom
// (e.g. giant "London", "Westminster", "City of London" labels). Kept hidden so only
// subtle neighbourhood labels (`label_other`) and our interactive overlays remain.
const HIDDEN_BASEMAP_LABEL_LAYERS = [
  'label_city_capital',
  'label_city',
  'label_town',
  'label_village',
  'label_state',
  'label_country_1',
  'label_country_2',
  'label_country_3',
] as const;

function hideScalingBasemapPlaceLabels(map: MapRef | null) {
  const glMap = map?.getMap();
  if (!glMap) return;
  for (const layerId of HIDDEN_BASEMAP_LABEL_LAYERS) {
    if (glMap.getLayer(layerId)) {
      glMap.setLayoutProperty(layerId, 'visibility', 'none');
    }
  }
}

function freshnessColor(lastSyncedAt?: string): [number, number, number, number] {
  if (!lastSyncedAt) return [148, 163, 184, 70]; // slate (never scanned)
  const ageHours = (Date.now() - new Date(lastSyncedAt).getTime()) / (1000 * 60 * 60);
  if (ageHours <= 6) return [16, 185, 129, 115]; // emerald (<6h)
  if (ageHours <= 18) return [20, 184, 166, 100]; // teal (6-18h)
  if (ageHours <= 36) return [245, 158, 11, 105]; // amber (18-36h)
  return [244, 63, 94, 95]; // rose (>36h)
}

function formatAgeLabel(lastSyncedAt?: string): string {
  if (!lastSyncedAt) return 'Not scanned yet';
  const mins = Math.max(0, Math.round((Date.now() - new Date(lastSyncedAt).getTime()) / 60000));
  if (mins < 60) return `Updated ${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `Updated ${hrs}h ago`;
  return `Updated ${Math.round(hrs / 24)}d ago`;
}

interface SegmentDatum {
  lineId: string;
  fromStationId: string;
  toStationId: string;
  path: [[number, number], [number, number]];
  color: [number, number, number];
  isReachable: boolean;
}

function DeckOverlay(props: MapboxOverlayProps) {
  const overlay = useControl<MapboxOverlay>(() => new MapboxOverlay(props));
  overlay.setProps(props);
  return null;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const PAN_REFRESH_MS = 60;
const NEUTRAL_PAN_LEAD: PanLead = { x: 0, y: 0 };

export function LondonMap({
  stations,
  segments,
  stationById,
  lineById,
  isochrone,
  visibleBands,
  matchedListings,
  showListings,
  mapPinLimit = DEFAULT_MAP_PIN_LIMIT,
  showFreshness,
  freshnessPostcodes,
  selectedListingId,
  hoveredListingId: externalHoveredListingId = null,
  hoveredStationId,
  inspectedStationId,
  leftOffsetPx = 0,
  rightOffsetPx = 0,
  onHoverStation,
  onInspectStation,
  onSelectListing,
  onHoverListing,
  onBoundsChange,
}: LondonMapProps) {
  const mapRef = useRef<MapRef>(null);
  const panTimerRef = useRef<number | null>(null);
  const lastPanFlushRef = useRef(0);
  const lastPanCenterRef = useRef<{ lng: number; lat: number } | null>(null);
  const panStartZoomRef = useRef(11.6);
  // layoutZoom only updates when the camera settles so zoom gestures do not
  // thrash React state or reshuffle clusters mid-zoom.
  const [layoutZoom, setLayoutZoom] = useState(11.6);
  const [viewportBounds, setViewportBounds] = useState<MapBounds | null>(null);
  const [panLead, setPanLead] = useState<PanLead>(NEUTRAL_PAN_LEAD);
  const [pinHoveredListingId, setPinHoveredListingId] = useState<string | null>(null);
  const [hoveredClusterId, setHoveredClusterId] = useState<string | null>(null);
  const [hoveredFreshness, setHoveredFreshness] = useState<{
    x: number;
    y: number;
    item: PostcodeFreshness;
  } | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{
    x: number;
    y: number;
    station: Station;
    reachable?: ReachableStation;
  } | null>(null);
  const [postcodeShapes, setPostcodeShapes] = useState<PostcodeGeoJSON | null>(
    () => cachedPostcodeGeoJSON
  );

  const readVisibleBounds = (): MapBounds | null => {
    const map = mapRef.current;
    if (!map) return null;

    const container = map.getContainer?.();
    if (container && container.clientWidth > 1 && container.clientHeight > 1) {
      const mapRect = container.getBoundingClientRect();
      const scaleX = mapRect.width > 0 ? container.clientWidth / mapRect.width : 1;
      // Sidebars overlay the full-bleed map. Measure the ones actually open so
      // "in map view" matches the strip you can see, not the canvas underneath.
      let leftCover = 0;
      let rightCover = 0;
      if (mapRect.width > 0 && mapRect.height > 0) {
        for (const el of document.querySelectorAll('aside')) {
          const panel = el.getBoundingClientRect();
          const overlapH =
            Math.min(mapRect.bottom, panel.bottom) - Math.max(mapRect.top, panel.top);
          if (overlapH < mapRect.height * 0.5) continue;
          if (panel.left <= mapRect.left + 2) {
            leftCover = Math.max(leftCover, panel.right - mapRect.left);
          }
          if (panel.right >= mapRect.right - 2) {
            rightCover = Math.max(rightCover, mapRect.right - panel.left);
          }
        }
      }
      if (leftCover === 0 && leftOffsetPx > 0) leftCover = leftOffsetPx / scaleX;
      if (rightCover === 0 && rightOffsetPx > 0) rightCover = rightOffsetPx / scaleX;

      const leftPx = Math.min(Math.max(0, leftCover * scaleX), container.clientWidth - 2);
      const rightPx = Math.max(
        leftPx + 1,
        container.clientWidth - Math.max(0, rightCover * scaleX)
      );
      const sw = map.unproject([leftPx, container.clientHeight]);
      const ne = map.unproject([rightPx, 0]);
      return {
        west: Math.min(sw.lng, ne.lng),
        south: Math.min(sw.lat, ne.lat),
        east: Math.max(sw.lng, ne.lng),
        north: Math.max(sw.lat, ne.lat),
      };
    }
    const b = map.getBounds();
    if (!b) return null;
    return {
      west: b.getWest(),
      south: b.getSouth(),
      east: b.getEast(),
      north: b.getNorth(),
    };
  };

  const cancelPanRefresh = () => {
    if (panTimerRef.current !== null) {
      window.clearTimeout(panTimerRef.current);
      panTimerRef.current = null;
    }
  };

  const syncViewport = () => {
    cancelPanRefresh();
    const map = mapRef.current;
    if (!map) return;
    const z = map.getZoom();
    setLayoutZoom(Math.round(z * 4) / 4);
    setPanLead(NEUTRAL_PAN_LEAD);

    const next = readVisibleBounds();
    if (!next) return;
    setViewportBounds(next);
    onBoundsChange?.(next);
  };

  const flushPanBounds = () => {
    panTimerRef.current = null;
    const map = mapRef.current;
    if (!map) return;
    const z = map.getZoom();
    // Skip mid-gesture refresh while zooming so clusters never reshuffle mid-zoom.
    if (
      Math.abs(z - panStartZoomRef.current) >= 0.05 ||
      Math.floor(z) !== Math.floor(layoutZoom)
    ) {
      return;
    }
    const next = readVisibleBounds();
    if (!next) return;

    const center = map.getCenter();
    const prev = lastPanCenterRef.current;
    lastPanCenterRef.current = { lng: center.lng, lat: center.lat };
    if (prev) {
      const dlng = center.lng - prev.lng;
      const dlat = center.lat - prev.lat;
      const mag = Math.hypot(dlng, dlat);
      if (mag > 1e-6) {
        setPanLead({ x: dlng / mag, y: dlat / mag });
      }
    }
    lastPanFlushRef.current = performance.now();
    setViewportBounds(next);
  };

  const handleMoveStart = () => {
    clearTransientMapHover();
    const map = mapRef.current;
    if (!map) return;
    const center = map.getCenter();
    lastPanCenterRef.current = { lng: center.lng, lat: center.lat };
    panStartZoomRef.current = map.getZoom();
  };

  const handleMove = () => {
    const map = mapRef.current;
    if (!map) return;
    const z = map.getZoom();
    if (
      Math.abs(z - panStartZoomRef.current) >= 0.05 ||
      Math.floor(z) !== Math.floor(layoutZoom)
    ) {
      return;
    }
    const elapsed = performance.now() - lastPanFlushRef.current;
    if (elapsed >= PAN_REFRESH_MS) {
      cancelPanRefresh();
      flushPanBounds();
    } else if (panTimerRef.current === null) {
      panTimerRef.current = window.setTimeout(flushPanBounds, PAN_REFRESH_MS - elapsed);
    }
  };

  const handleMapLoad = () => {
    hideScalingBasemapPlaceLabels(mapRef.current);
    syncViewport();
  };

  const clearTransientMapHover = () => {
    setHoveredClusterId(null);
    setPinHoveredListingId(null);
    setHoverInfo(null);
    setHoveredFreshness(null);
  };

  const handlePinHoverChange = useCallback(
    (listingId: string, hovered: boolean) => {
      if (hovered) {
        setPinHoveredListingId(listingId);
        onHoverListing?.(listingId);
      } else {
        setPinHoveredListingId((prev) => (prev === listingId ? null : prev));
        onHoverListing?.(null);
      }
    },
    [onHoverListing]
  );

  useEffect(() => {
    hideScalingBasemapPlaceLabels(mapRef.current);
    return () => cancelPanRefresh();
  }, []);

  // Recompute unobstructed viewport bounds whenever left or right sidebars open/close
  useEffect(() => {
    syncViewport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leftOffsetPx, rightOffsetPx]);

  // Lazy-load London postcode district polygons only when freshness heatmap is toggled ON
  useEffect(() => {
    if (!showFreshness || postcodeShapes) return;
    let cancelled = false;
    fetch('/london-postcodes.geojson')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: PostcodeGeoJSON | null) => {
        if (!cancelled && data && Array.isArray(data.features)) {
          cachedPostcodeGeoJSON = data;
          setPostcodeShapes(data);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showFreshness, postcodeShapes]);

  // Build progressive Supercluster index whenever listings are displayed
  const superclusterIndex = useMemo(
    () => (showListings ? buildSuperclusterIndex(matchedListings) : null),
    [showListings, matchedListings]
  );

  const mapMarkers = useMemo(() => {
    if (!showListings || matchedListings.length === 0) {
      return {
        pills: [] as MatchedListing[],
        clusters: [] as MapCluster[],
        totalInView: 0,
        shownCount: 0,
        cappedCount: 0,
      };
    }
    const pinned = new Set<string>();
    if (selectedListingId) pinned.add(selectedListingId);
    if (externalHoveredListingId) pinned.add(externalHoveredListingId);
    if (pinHoveredListingId) pinned.add(pinHoveredListingId);
    return computeMapMarkers(
      matchedListings,
      viewportBounds,
      layoutZoom,
      pinned,
      superclusterIndex,
      mapPinLimit,
      panLead
    );
  }, [
    showListings,
    matchedListings,
    viewportBounds,
    layoutZoom,
    selectedListingId,
    externalHoveredListingId,
    pinHoveredListingId,
    superclusterIndex,
    mapPinLimit,
    panLead,
  ]);

  const freshnessByPostcode = useMemo(() => {
    const m = new globalThis.Map<string, PostcodeFreshness>();
    for (const p of freshnessPostcodes) {
      m.set(p.postcode.toUpperCase(), p);
    }
    return m;
  }, [freshnessPostcodes]);

  const postcodeLabelPoints = useMemo(() => {
    if (!postcodeShapes) return [];
    return postcodeShapes.features.map((f) => ({
      postcode: f.properties.postcode,
      lon: f.properties.lon,
      lat: f.properties.lat,
    }));
  }, [postcodeShapes]);

  const reachableMap = useMemo(() => {
    const map = new globalThis.Map<string, ReachableStation>();
    for (const r of isochrone.reachableStations) {
      map.set(r.station.id, r);
    }
    return map;
  }, [isochrone]);

  // Smoothly pan to destination when changed
  useEffect(() => {
    mapRef.current?.flyTo({
      center: [isochrone.destination.lon, isochrone.destination.lat],
      duration: 700,
      essential: true,
    });
  }, [isochrone.destination.id, isochrone.destination.lon, isochrone.destination.lat]);

  function handleRecenterLondon() {
    mapRef.current?.flyTo({
      center: [isochrone.destination.lon, isochrone.destination.lat],
      zoom: 11.6,
      bearing: 0,
      pitch: 0,
      duration: 650,
      essential: true,
    });
  }

  function handleZoomIn() {
    mapRef.current?.zoomIn({ duration: 220 });
  }

  function handleZoomOut() {
    mapRef.current?.zoomOut({ duration: 220 });
  }

  const usedEdgeKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const r of isochrone.reachableStations) {
      for (let i = 0; i < r.pathStationIds.length - 1; i += 1) {
        const a = r.pathStationIds[i];
        const b = r.pathStationIds[i + 1];
        const lineId = r.pathLineIds[i];
        if (!lineId) continue;
        const [u, v] = a < b ? [a, b] : [b, a];
        keys.add(`${lineId}|${u}|${v}`);
      }
    }
    return keys;
  }, [isochrone.reachableStations]);

  const segmentsData = useMemo<SegmentDatum[]>(() => {
    return segments.flatMap((seg) => {
      const from = stationById.get(seg.fromStationId);
      const to = stationById.get(seg.toStationId);
      if (!from || !to) return [];
      const line = lineById.get(seg.lineId);
      const color = hexToRgb(line?.color ?? '#475569');
      const [u, v] = from.id < to.id ? [from.id, to.id] : [to.id, from.id];
      const isReachable = usedEdgeKeys.has(`${seg.lineId}|${u}|${v}`);
      return [
        {
          lineId: seg.lineId,
          fromStationId: from.id,
          toStationId: to.id,
          path: [
            [from.lon, from.lat],
            [to.lon, to.lat],
          ],
          color,
          isReachable,
        },
      ];
    });
  }, [segments, stationById, lineById, usedEdgeKeys]);

  const highlightedRouteSegments = useMemo(() => {
    const activeId = hoveredStationId ?? inspectedStationId;
    if (!activeId) return [];
    const r = reachableMap.get(activeId);
    if (!r || r.pathStationIds.length < 2) return [];

    const paths: Array<{ path: [[number, number], [number, number]]; color: [number, number, number] }> = [];
    for (let i = 0; i < r.pathStationIds.length - 1; i += 1) {
      const a = stationById.get(r.pathStationIds[i]);
      const b = stationById.get(r.pathStationIds[i + 1]);
      if (!a || !b) continue;
      const line = lineById.get(r.pathLineIds[i]);
      paths.push({
        path: [
          [a.lon, a.lat],
          [b.lon, b.lat],
        ],
        color: hexToRgb(line?.color ?? '#0f766e'),
      });
    }
    return paths;
  }, [hoveredStationId, inspectedStationId, reachableMap, stationById, lineById]);

  const displayStations = useMemo(() => {
    if (isochrone.destination.id === 'custom-address') {
      return [...stations, isochrone.destination];
    }
    return stations;
  }, [stations, isochrone.destination]);

  const showFreshnessLabels = showFreshness && layoutZoom >= 10.6;

  const layers = useMemo(() => {
    // Disable depth testing/writing on all 2D overlay layers so deck.gl renders
    // in strict, glitch-free painter's order:
    // 1. MapLibre basemap (below deck.gl canvas)
    // 2. Isochrone travel-time shapes
    // 3. Tube network (faded -> white casing -> reachable -> highlighted route -> stations -> labels)
    // 4. Rental <Marker> pins (DOM layer above deck.gl canvas)
    const flat2DParams = {
      depthCompare: 'always' as const,
      depthWriteEnabled: false,
    };

    const fadedSegments = segmentsData.filter((d) => !d.isReachable);
    const reachableSegments = segmentsData.filter((d) => d.isReachable);

    return [
      new GeoJsonLayer({
        id: 'isochrone-bands',
        data: visibleBands,
        pickable: false,
        stroked: true,
        filled: true,
        lineWidthMinPixels: 1,
        parameters: flat2DParams,
        getLineColor: (f) => {
          const idx = (f.properties as { bandIndex?: number })?.bandIndex ?? 0;
          return BAND_PALETTE[idx % BAND_PALETTE.length].stroke;
        },
        getFillColor: (f) => {
          const idx = (f.properties as { bandIndex?: number })?.bandIndex ?? 0;
          return BAND_PALETTE[idx % BAND_PALETTE.length].rgba;
        },
      }),

      ...(showFreshness && postcodeShapes
        ? [
            new GeoJsonLayer<PostcodePolygonProps>({
              id: 'postcode-freshness-jigsaw',
              data: postcodeShapes,
              pickable: true,
              stroked: true,
              filled: true,
              autoHighlight: true,
              highlightColor: [15, 23, 42, 40],
              lineWidthMinPixels: 1,
              parameters: flat2DParams,
              getFillColor: (f) => {
                const code = (f.properties as PostcodePolygonProps)?.postcode?.toUpperCase() ?? '';
                const rec = freshnessByPostcode.get(code);
                return freshnessColor(rec?.lastSyncedAt);
              },
              getLineColor: [255, 255, 255, 220],
              updateTriggers: {
                getFillColor: [freshnessPostcodes],
              },
              onHover: (info) => {
                const props = (info.object as { properties?: PostcodePolygonProps } | undefined)?.properties;
                if (props?.postcode) {
                  const rec = freshnessByPostcode.get(props.postcode.toUpperCase()) ?? {
                    postcode: props.postcode,
                    cardsSeen: 0,
                    newSaved: 0,
                    lat: props.lat,
                    lon: props.lon,
                  };
                  setHoveredFreshness({ x: info.x, y: info.y, item: rec });
                } else {
                  setHoveredFreshness(null);
                }
              },
            }),
            new TextLayer<PostcodePolygonProps>({
              id: 'postcode-freshness-labels',
              data: postcodeLabelPoints,
              pickable: false,
              parameters: flat2DParams,
              getPosition: (d) => [d.lon, d.lat],
              getText: (d) => (showFreshnessLabels ? d.postcode : ''),
              getSize: 10,
              getColor: [15, 23, 42, 215],
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              fontWeight: 700,
              outlineWidth: 2.5,
              outlineColor: [255, 255, 255, 235],
            }),
          ]
        : []),

      new PathLayer<SegmentDatum>({
        id: 'tube-network-faded',
        data: fadedSegments,
        pickable: false,
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
        parameters: flat2DParams,
        getPath: (d) => d.path,
        getWidth: 2,
        getColor: (d) => [d.color[0], d.color[1], d.color[2], 70],
      }),

      new PathLayer<SegmentDatum>({
        id: 'tube-network-casing',
        data: reachableSegments,
        pickable: false,
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
        parameters: flat2DParams,
        getPath: (d) => d.path,
        getWidth: 5.5,
        getColor: [255, 255, 255, 200],
      }),

      new PathLayer<SegmentDatum>({
        id: 'tube-network-reachable',
        data: reachableSegments,
        pickable: false,
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
        parameters: flat2DParams,
        getPath: (d) => d.path,
        getWidth: 3.5,
        getColor: (d) => [d.color[0], d.color[1], d.color[2], 240],
      }),

      new PathLayer<{ path: [[number, number], [number, number]]; color: [number, number, number] }>({
        id: 'hovered-route-highlight',
        data: highlightedRouteSegments,
        pickable: false,
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
        parameters: flat2DParams,
        getPath: (d) => d.path,
        getWidth: 6.5,
        getColor: (d) => [d.color[0], d.color[1], d.color[2], 255],
      }),

      new ScatterplotLayer<Station>({
        id: 'tube-stations',
        data: displayStations,
        pickable: true,
        radiusUnits: 'pixels',
        stroked: true,
        parameters: flat2DParams,
        getPosition: (d) => [d.lon, d.lat],
        getRadius: (d) => {
          if (d.id === isochrone.destination.id) return 9;
          if (d.id === inspectedStationId || d.id === hoveredStationId) return 7.5;
          return reachableMap.has(d.id) ? 5.5 : 4;
        },
        getLineWidth: (d) => (d.id === isochrone.destination.id || d.id === inspectedStationId ? 3 : 2),
        getFillColor: (d) => {
          if (d.id === isochrone.destination.id) return [0, 54, 136, 255];
          if (d.id === inspectedStationId) return [217, 119, 6, 255];
          if (reachableMap.has(d.id)) return [255, 255, 255, 255];
          return [226, 232, 240, 210];
        },
        getLineColor: (d) => {
          if (d.id === isochrone.destination.id) return [255, 255, 255, 255];
          if (d.id === inspectedStationId || d.id === hoveredStationId) return [0, 54, 136, 255];
          if (reachableMap.has(d.id)) return [15, 23, 42, 235];
          return [100, 116, 139, 150];
        },
        onHover: (info: PickingInfo<Station>) => {
          if (info.object) {
            onHoverStation(info.object.id);
            setHoverInfo({
              x: info.x,
              y: info.y,
              station: info.object,
              reachable: reachableMap.get(info.object.id),
            });
          } else {
            onHoverStation(null);
            setHoverInfo(null);
          }
        },
        onClick: (info: PickingInfo<Station>) => {
          if (info.object && info.object.id !== isochrone.destination.id) {
            onInspectStation(info.object);
          }
        },
      }),

      new TextLayer<Station>({
        id: 'station-labels',
        data: displayStations.filter(
          (d) =>
            d.id === inspectedStationId ||
            (d.id === hoveredStationId && hoverInfo === null)
        ),
        pickable: false,
        parameters: flat2DParams,
        getPosition: (d) => [d.lon, d.lat],
        getText: (d) => d.name,
        getSize: 11,
        getPixelOffset: [0, -14],
        getColor: (d) =>
          d.id === isochrone.destination.id
            ? [0, 54, 136, 255]
            : reachableMap.has(d.id)
              ? [15, 23, 42, 235]
              : [100, 116, 139, 160],
        fontFamily: 'system-ui, -apple-system, sans-serif',
        fontWeight: 600,
        outlineWidth: 3,
        outlineColor: [255, 255, 255, 235],
      }),
    ];
  }, [
    displayStations,
    visibleBands,
    showFreshness,
    showFreshnessLabels,
    postcodeShapes,
    postcodeLabelPoints,
    freshnessByPostcode,
    freshnessPostcodes,
    isochrone.destination.id,
    segmentsData,
    highlightedRouteSegments,
    reachableMap,
    hoveredStationId,
    inspectedStationId,
    hoverInfo,
    onHoverStation,
    onInspectStation,
  ]);

  const handleClickCluster = (cluster: MapCluster) => {
    const map = mapRef.current;
    if (!map) return;
    setHoveredClusterId(null);
    const currentZoom = map.getZoom();
    map.flyTo({
      center: [cluster.lon, cluster.lat],
      zoom: Math.min(
        SUPERCLUSTER_MAX_ZOOM + 0.5,
        Math.max(currentZoom + 1.2, cluster.expansionZoom)
      ),
      duration: 420,
    });
  };

  return (
    <div className="relative h-full w-full">
      <Map
        ref={mapRef}
        initialViewState={{
          latitude: isochrone.destination.lat,
          longitude: isochrone.destination.lon,
          zoom: 11.6,
        }}
        minZoom={9.5}
        maxZoom={16}
        style={{ width: '100%', height: '100%' }}
        mapStyle="https://tiles.openfreemap.org/styles/positron"
        canvasContextAttributes={{ antialias: true }}
        cursor={hoverInfo ? 'pointer' : 'grab'}
        onLoad={handleMapLoad}
        onResize={syncViewport}
        onMoveStart={handleMoveStart}
        onMove={handleMove}
        onMoveEnd={syncViewport}
      >
        <DeckOverlay layers={layers} interleaved={false} />

        {showListings &&
          mapMarkers.clusters.map((cluster) => {
            const bandColor = BAND_PALETTE[cluster.minBandIndex % BAND_PALETTE.length];
            const isClusterHovered = hoveredClusterId === cluster.id;
            const unitLabel = cluster.isShortStay ? '/nt' : '/mo';
            const rangeLabel =
              cluster.minPrice > 0
                ? cluster.maxPrice > cluster.minPrice
                  ? `£${cluster.minPrice.toLocaleString()}–£${cluster.maxPrice.toLocaleString()}${unitLabel}`
                  : `£${cluster.minPrice.toLocaleString()}${unitLabel}`
                : 'Live price on click';
            const sizeClass =
              cluster.count >= 100
                ? 'h-10 min-w-10 px-2.5 text-xs'
                : cluster.count >= 30
                  ? 'h-9 min-w-9 px-2 text-xs'
                  : 'h-8 min-w-8 px-2 text-[11px]';
            const colorClass = isClusterHovered
              ? 'scale-105 bg-accent-hover text-accent-ink border-surface shadow-popover ring-2 ring-accent/25'
              : 'bg-accent text-accent-ink border-surface shadow-floating hover:scale-105 hover:bg-accent-hover';

            return (
              <Marker
                key={cluster.id}
                longitude={cluster.lon}
                latitude={cluster.lat}
                anchor="center"
                style={{ zIndex: isClusterHovered ? 35 : cluster.hasSaved ? 20 : 14 }}
              >
                <div className="relative flex flex-col items-center">
                  {isClusterHovered && (
                    <div className="pointer-events-none absolute bottom-full left-1/2 z-40 mb-2 w-48 -translate-x-1/2 rounded-panel border border-line bg-surface px-3 py-2 text-left shadow-popover">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-ink">
                          {cluster.count} {cluster.isShortStay ? 'stays' : 'rentals'}
                        </span>
                        <span
                          className="rounded-pin border px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink"
                          style={{
                            backgroundColor: bandColor.cssFill,
                            borderColor: bandColor.cssBorder,
                          }}
                        >
                          {cluster.bandLabel}
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-[11px] font-semibold tabular-nums text-ink-muted">
                        {rangeLabel}
                      </div>
                      <div className="mt-1 text-[10px] font-semibold text-accent">
                        Click to zoom in
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    aria-label={`${cluster.count} ${cluster.isShortStay ? 'stays' : 'rentals'}, ${rangeLabel}, click to expand`}
                    onMouseEnter={() => setHoveredClusterId(cluster.id)}
                    onMouseLeave={() =>
                      setHoveredClusterId((prev) => (prev === cluster.id ? null : prev))
                    }
                    onFocus={() => setHoveredClusterId(cluster.id)}
                    onBlur={() =>
                      setHoveredClusterId((prev) => (prev === cluster.id ? null : prev))
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      handleClickCluster(cluster);
                    }}
                    className={`relative flex cursor-pointer items-center justify-center rounded-pin border-2 font-sans font-bold tracking-tight tabular-nums transition-all focus-visible:outline-2 focus-visible:outline-accent ${sizeClass} ${colorClass}`}
                  >
                    <span className="leading-none">{cluster.count}</span>
                    {cluster.hasSaved && (
                      <span
                        className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border border-surface bg-signal-saved shadow-surface"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                </div>
              </Marker>
            );
          })}

        {showListings &&
          mapMarkers.pills.map((m) => (
            <ListingPinMarker
              key={m.listing.id}
              matched={m}
              isPinHovered={pinHoveredListingId === m.listing.id}
              isListHovered={externalHoveredListingId === m.listing.id}
              isSelected={selectedListingId === m.listing.id}
              onPinHoverChange={handlePinHoverChange}
              onSelect={onSelectListing}
            />
          ))}
      </Map>

      {showListings && mapMarkers.cappedCount > 0 && (
        <div
          role="status"
          className="pointer-events-none absolute bottom-4 left-1/2 z-20 -translate-x-1/2 rounded-pin border border-line bg-surface px-3 py-1 text-[11px] font-semibold text-ink shadow-floating"
        >
          Top {mapMarkers.shownCount} of {mapMarkers.totalInView.toLocaleString()} shown · hover list to preview others
        </div>
      )}

      {hoverInfo && (
        <div
          className="pointer-events-none absolute z-40 max-w-xs -translate-x-1/2 -translate-y-[calc(100%+6px)] rounded-panel border border-line bg-surface px-3 py-2 shadow-popover"
          style={{ left: hoverInfo.x, top: hoverInfo.y }}
        >
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-bold text-ink">{hoverInfo.station.name}</span>
            <span className="rounded-pin bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-muted">
              Zone {hoverInfo.station.zone}
            </span>
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-1">
            {hoverInfo.station.lines.map((lineId) => {
              const line = lineById.get(lineId);
              if (!line) return null;
              return (
                <span
                  key={lineId}
                  className="rounded-pin px-1.5 py-0.5 text-[10px] font-semibold"
                  style={{
                    backgroundColor: line.color,
                    color: line.textColor ?? '#FFFFFF',
                  }}
                >
                  {line.name}
                </span>
              );
            })}
          </div>

          <div className="mt-1.5 text-xs">
            {hoverInfo.station.id === isochrone.destination.id ? (
              <span className="font-semibold text-accent">Selected destination</span>
            ) : hoverInfo.reachable ? (
              <span className="font-medium text-ink-muted">
                <strong className="font-mono text-accent">
                  {hoverInfo.reachable.totalMinutes} min
                </strong>{' '}
                to {isochrone.destination.name}
                {hoverInfo.reachable.changes > 0
                  ? ` · ${hoverInfo.reachable.changes} change${hoverInfo.reachable.changes > 1 ? 's' : ''}`
                  : ' · Direct'}
              </span>
            ) : (
              <span className="text-ink-subtle">
                Beyond {isochrone.maxMinutes} min budget
              </span>
            )}
          </div>
          {hoverInfo.station.id !== isochrone.destination.id && (
            <div className="mt-0.5 text-[10px] text-ink-subtle">
              Click station for route details
            </div>
          )}
        </div>
      )}

      {showFreshness && hoveredFreshness && !hoverInfo && (
        <div
          className="pointer-events-none absolute z-40 -translate-x-1/2 -translate-y-[calc(100%+6px)] rounded-panel border border-line bg-surface px-2.5 py-1.5 text-xs shadow-popover"
          style={{ left: hoveredFreshness.x, top: hoveredFreshness.y }}
        >
          <div className="font-mono font-bold text-ink">{hoveredFreshness.item.postcode}</div>
          <div className="text-[11px] text-ink-muted">
            {formatAgeLabel(hoveredFreshness.item.lastSyncedAt)}
          </div>
          {hoveredFreshness.item.lastSyncedAt && (
            <div className="font-mono text-[10px] text-ink-subtle">
              {hoveredFreshness.item.cardsSeen} ads · +{hoveredFreshness.item.newSaved} new
            </div>
          )}
        </div>
      )}

      {showFreshness && (
        <div className="pointer-events-auto absolute bottom-4 left-1/2 z-20 -translate-x-1/2 rounded-panel border border-line bg-surface px-3 py-2 text-[10px] shadow-floating">
          <div className="mb-1 text-center font-bold uppercase tracking-wider text-ink-muted">
            Scan Freshness
          </div>
          <div className="flex flex-wrap items-center gap-2.5 font-medium text-ink">
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-signal-new" />
              &lt; 6h
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-teal-600" />
              6–18h
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-signal-warn" />
              18–36h
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-signal-saved" />
              &gt; 36h
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-ink-subtle" />
              Pending
            </span>
          </div>
        </div>
      )}

      {/* Unified map controls (Zoom In, Zoom Out, Recenter London) */}
      <div
        role="group"
        aria-label="Map navigation controls"
        style={{ right: `${12 + rightOffsetPx}px` }}
        className="pointer-events-auto absolute bottom-11 z-20 flex flex-col overflow-hidden rounded-panel border border-line bg-surface shadow-floating transition-[right] duration-200"
      >
        <button
          type="button"
          onClick={handleZoomIn}
          title="Zoom in"
          aria-label="Zoom in"
          className="inline-flex h-8 w-8 items-center justify-center border-b border-line text-ink-muted transition hover:bg-canvas hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={handleZoomOut}
          title="Zoom out"
          aria-label="Zoom out"
          className="inline-flex h-8 w-8 items-center justify-center border-b border-line text-ink-muted transition hover:bg-canvas hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Minus className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={handleRecenterLondon}
          title="Recenter on London"
          aria-label="Recenter map on London"
          className="inline-flex h-8 w-8 items-center justify-center text-ink-muted transition hover:bg-canvas hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
        >
          <LocateFixed className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
