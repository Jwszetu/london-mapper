import { useEffect, useMemo, useRef, useState } from 'react';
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
import { getListingPrice } from '../utils/listingFilter';
import type { MapBounds } from '../utils/listingSort';
import {
  buildSuperclusterIndex,
  CLUSTER_TRIGGER_COUNT,
  computeMapMarkers,
  DEFAULT_MAP_PIN_LIMIT,
  SUPERCLUSTER_MAX_ZOOM,
} from '../utils/mapCluster';
import type { MapCluster, MapPinLimit } from '../utils/mapCluster';
import type { PostcodeFreshness } from '../services/apiClient';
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
  // labelZoom / layoutZoom only update when the camera settles so pan/zoom does not
  // thrash React state, remount DOM price pills, or rebuild every deck.gl layer.
  const [labelZoom, setLabelZoom] = useState(11.6);
  const [layoutZoom, setLayoutZoom] = useState(11.6);
  const [viewportBounds, setViewportBounds] = useState<MapBounds | null>(null);
  const [pinHoveredListingId, setPinHoveredListingId] = useState<string | null>(null);
  const [hoveredClusterId, setHoveredClusterId] = useState<string | null>(null);
  const [dotHoverInfo, setDotHoverInfo] = useState<{
    x: number;
    y: number;
    matched: MatchedListing;
  } | null>(null);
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

  const syncViewport = () => {
    const map = mapRef.current;
    if (!map) return;
    const z = map.getZoom();
    setLabelZoom(z);
    // Quantize for pill/dot de-overlap so tiny zoom noise does not reshuffle markers
    setLayoutZoom(Math.round(z * 4) / 4);

    const canvas = map.getCanvas?.();
    const rect = canvas?.getBoundingClientRect();
    if (rect && rect.width > 0 && rect.height > 0) {
      const leftPx = Math.min(Math.max(0, leftOffsetPx), rect.width - 2);
      const rightPx = Math.max(leftPx + 1, rect.width - Math.max(0, rightOffsetPx));
      const sw = map.unproject([leftPx, rect.height]);
      const ne = map.unproject([rightPx, 0]);
      const next: MapBounds = {
        west: Math.min(sw.lng, ne.lng),
        south: Math.min(sw.lat, ne.lat),
        east: Math.max(sw.lng, ne.lng),
        north: Math.max(sw.lat, ne.lat),
      };
      setViewportBounds(next);
      onBoundsChange?.(next);
      return;
    }
    const b = map.getBounds();
    if (!b) return;
    const next: MapBounds = {
      west: b.getWest(),
      south: b.getSouth(),
      east: b.getEast(),
      north: b.getNorth(),
    };
    setViewportBounds(next);
    onBoundsChange?.(next);
  };

  const clearTransientMapHover = () => {
    setDotHoverInfo(null);
    setHoveredClusterId(null);
    setPinHoveredListingId(null);
    setHoverInfo(null);
    setHoveredFreshness(null);
  };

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

  // Build progressive Supercluster index only when user enables >200 pins (500 or All)
  const needsSupercluster =
    showListings && (mapPinLimit === 0 || mapPinLimit > CLUSTER_TRIGGER_COUNT);

  const superclusterIndex = useMemo(
    () => (needsSupercluster ? buildSuperclusterIndex(matchedListings) : null),
    [needsSupercluster, matchedListings]
  );

  const mapMarkers = useMemo(() => {
    if (!showListings || matchedListings.length === 0) {
      return {
        pills: [] as MatchedListing[],
        dots: [] as MatchedListing[],
        clusters: [] as MapCluster[],
        totalInView: 0,
        shownCount: 0,
        cappedCount: 0,
      };
    }
    const pinned = new Set<string>();
    if (selectedListingId) pinned.add(selectedListingId);
    // List-panel hover may promote a capped/overlapped listing into a foreground pill.
    // Map-dot hover must NOT pin (see scatterplot onHover) or pills/dots oscillate every frame.
    if (externalHoveredListingId) pinned.add(externalHoveredListingId);
    if (pinHoveredListingId) pinned.add(pinHoveredListingId);
    return computeMapMarkers(
      matchedListings,
      viewportBounds,
      layoutZoom,
      pinned,
      superclusterIndex,
      mapPinLimit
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
              getText: (d) => (labelZoom >= 10.6 ? d.postcode : ''),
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

      ...(showListings && mapMarkers.dots.length > 0
        ? [
            new ScatterplotLayer<MatchedListing>({
              id: 'secondary-listing-dots',
              data: mapMarkers.dots,
              pickable: true,
              radiusUnits: 'pixels',
              stroked: true,
              parameters: flat2DParams,
              getPosition: (d) => [d.listing.lon, d.listing.lat],
              getRadius: (d) => {
                if (dotHoverInfo?.matched.listing.id === d.listing.id) return 6.5;
                return d.savedGroup ? 5.5 : 4.5;
              },
              getLineWidth: 1.5,
              getFillColor: (d) => {
                if (d.isGone) return [148, 163, 184, 150];
                if (d.savedGroup) return [...hexToRgb(d.savedGroup.color), 225];
                if (dotHoverInfo?.matched.listing.id === d.listing.id) return [15, 23, 42, 240];
                const band = BAND_PALETTE[d.bandIndex % BAND_PALETTE.length];
                return [band.stroke[0], band.stroke[1], band.stroke[2], 200];
              },
              getLineColor: [255, 255, 255, 235],
              updateTriggers: {
                getRadius: [dotHoverInfo?.matched.listing.id],
                getFillColor: [dotHoverInfo?.matched.listing.id],
              },
              onHover: (info: PickingInfo<MatchedListing>) => {
                // Tooltip only — do not call onHoverListing. Promoting the hovered
                // listing into a DOM pill removes it from this layer and clears hover,
                // which causes a visible flicker loop while the cursor stays still.
                if (info.object) {
                  setDotHoverInfo({ x: info.x, y: info.y, matched: info.object });
                } else {
                  setDotHoverInfo(null);
                }
              },
              onClick: (info: PickingInfo<MatchedListing>) => {
                if (info.object) {
                  setDotHoverInfo(null);
                  onSelectListing(info.object);
                }
              },
            }),
          ]
        : []),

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
          if (d.id === isochrone.destination.id) return [15, 118, 110, 255];
          if (d.id === inspectedStationId) return [245, 158, 11, 255];
          if (reachableMap.has(d.id)) return [255, 255, 255, 255];
          return [226, 232, 240, 210];
        },
        getLineColor: (d) => {
          if (d.id === isochrone.destination.id) return [255, 255, 255, 255];
          if (d.id === inspectedStationId || d.id === hoveredStationId) return [15, 118, 110, 255];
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
        data: displayStations,
        pickable: false,
        parameters: flat2DParams,
        getPosition: (d) => [d.lon, d.lat],
        getText: (d) => {
          if (d.id === isochrone.destination.id || d.id === hoveredStationId) return d.name;
          if (labelZoom >= 12.1) return d.name;
          if (labelZoom >= 11.2 && d.lines.length >= 3) return d.name;
          return '';
        },
        getSize: (d) => (d.id === isochrone.destination.id ? 13 : 11),
        getPixelOffset: [0, -14],
        getColor: (d) =>
          d.id === isochrone.destination.id
            ? [15, 118, 110, 255]
            : reachableMap.has(d.id)
              ? [15, 23, 42, 230]
              : [100, 116, 139, 160],
        fontFamily: 'system-ui, -apple-system, sans-serif',
        fontWeight: 600,
        outlineWidth: 3,
        outlineColor: [255, 255, 255, 230],
      }),
    ];
  }, [
    displayStations,
    visibleBands,
    showFreshness,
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
    labelZoom,
    showListings,
    mapMarkers.dots,
    dotHoverInfo?.matched.listing.id,
    onHoverStation,
    onInspectStation,
    onSelectListing,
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
        cursor={hoverInfo || dotHoverInfo ? 'pointer' : 'grab'}
        onLoad={syncViewport}
        onMoveStart={clearTransientMapHover}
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
                  : 'h-8 min-w-8 px-1.5 text-[11px]';
            const colorClass = isClusterHovered
              ? 'scale-105 bg-slate-900 text-white border-white shadow-md ring-2 ring-slate-900/20'
              : 'bg-slate-900/76 text-white/95 border-white/80 shadow-sm backdrop-blur-[3px] ring-1 ring-slate-900/12 hover:scale-105 hover:bg-slate-900/90 hover:border-white';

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
                    <div className="pointer-events-none absolute bottom-full left-1/2 z-40 mb-2 w-48 -translate-x-1/2 rounded-xl border border-slate-200/90 bg-white/96 px-3 py-2 text-left shadow-lg backdrop-blur-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900">
                          {cluster.count} {cluster.isShortStay ? 'stays' : 'rentals'}
                        </span>
                        <span
                          className="rounded-full border px-1.5 py-0.5 text-[10px] font-semibold text-slate-700"
                          style={{
                            backgroundColor: bandColor.cssFill,
                            borderColor: bandColor.cssBorder,
                          }}
                        >
                          {cluster.bandLabel}
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-[11px] font-semibold tabular-nums text-slate-600">
                        {rangeLabel}
                      </div>
                      <div className="mt-1 text-[10px] font-medium text-slate-400">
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
                    className={`relative flex items-center justify-center rounded-full border font-sans font-semibold tracking-tight tabular-nums transition-all focus-visible:outline-2 focus-visible:outline-slate-700 ${sizeClass} ${colorClass}`}
                  >
                    <span className="leading-none">{cluster.count}</span>
                    {cluster.hasSaved && (
                      <span
                        className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border border-white bg-rose-500 shadow-xs"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                </div>
              </Marker>
            );
          })}

        {showListings &&
          mapMarkers.pills.map((m) => {
            const isPinHovered = pinHoveredListingId === m.listing.id;
            const isListHovered = externalHoveredListingId === m.listing.id;
            const isSelected = selectedListingId === m.listing.id;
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

            return (
              <Marker
                key={m.listing.id}
                longitude={m.listing.lon}
                latitude={m.listing.lat}
                anchor="bottom"
                style={{ zIndex: active ? 40 : groupColor ? 22 : 10 }}
              >
                <div className="relative flex flex-col items-center">
                  {/* Hover preview card (Airbnb / Booking.com style) */}
                  {isPinHovered && (
                    <div className="pointer-events-none absolute bottom-full left-1/2 z-40 mb-2 w-64 -translate-x-1/2 rounded-xl border border-slate-200/90 bg-white/98 p-3 text-left shadow-xl backdrop-blur-sm">
                      {(m.savedGroup || sourceTag) && (
                        <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                          {sourceTag && (
                            <span
                              className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                m.listing.source === 'inside_airbnb'
                                  ? 'bg-rose-50 text-rose-700'
                                  : m.listing.source === 'nuitee'
                                    ? 'bg-indigo-50 text-indigo-700'
                                    : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {sourceTag}
                            </span>
                          )}
                          {m.savedGroup && (
                            <span
                              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold text-white"
                              style={{ backgroundColor: m.savedGroup.color }}
                            >
                              ♥ {m.savedGroup.name}
                            </span>
                          )}
                          {m.savedNote && (
                            <span className="truncate text-[10px] italic text-slate-500">
                              {m.savedNote}
                            </span>
                          )}
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2">
                        {isUnpricedHotel ? (
                          <span className="text-xs font-extrabold text-indigo-700">
                            {m.listing.starRating ? `${m.listing.starRating}★ Hotel` : 'Hotel'}
                            <span className="ml-1 font-normal text-[10px] text-slate-500">
                              · live price
                            </span>
                          </span>
                        ) : (
                          <span className="font-mono text-sm font-extrabold tabular-nums text-slate-900">
                            £{price.toLocaleString()}
                            <span className="ml-0.5 font-sans text-[10px] font-medium text-slate-500">
                              {isShortStay ? '/nt' : '/mo'}
                            </span>
                          </span>
                        )}
                        <span
                          className="rounded-full border px-1.5 py-0.5 text-[10px] font-semibold text-slate-800"
                          style={{
                            backgroundColor: bandColor.cssFill,
                            borderColor: bandColor.cssBorder,
                          }}
                        >
                          {m.bandLabel}
                        </span>
                      </div>
                      <div className="mt-1 line-clamp-1 text-xs font-bold text-slate-900">
                        {m.listing.title}
                      </div>
                      <div className="mt-0.5 text-[10px] font-medium text-slate-500">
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
                        <p className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-slate-600">
                          {m.listing.description}
                        </p>
                      )}
                      <div className="mt-1.5 text-[10px] font-semibold text-teal-700">
                        Click pin to view {isShortStay ? 'stay & live links' : 'listing'}
                      </div>
                    </div>
                  )}

                  {/* Price pill pin (colored by saved group when shortlisted/favourited) */}
                  <button
                    type="button"
                    aria-label={`${m.listing.title}, ${pinAriaPrice}, ${m.bandLabel}${m.savedGroup ? `, saved in ${m.savedGroup.name}` : ''}`}
                    onMouseEnter={() => {
                      setPinHoveredListingId(m.listing.id);
                      onHoverListing?.(m.listing.id);
                    }}
                    onMouseLeave={() => {
                      setPinHoveredListingId((prev) => (prev === m.listing.id ? null : prev));
                      onHoverListing?.(null);
                    }}
                    onFocus={() => {
                      setPinHoveredListingId(m.listing.id);
                      onHoverListing?.(m.listing.id);
                    }}
                    onBlur={() => {
                      setPinHoveredListingId((prev) => (prev === m.listing.id ? null : prev));
                      onHoverListing?.(null);
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectListing(m);
                    }}
                    style={
                      groupColor && !m.isGone
                        ? {
                            backgroundColor: groupColor,
                            borderColor: active ? '#0f172a' : groupColor,
                            color: '#ffffff',
                          }
                        : undefined
                    }
                    className={`group flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums shadow-sm transition-transform focus-visible:outline-2 focus-visible:outline-slate-700 ${
                      m.isGone
                        ? 'border-slate-300 bg-slate-100/90 text-slate-400 line-through opacity-75'
                        : groupColor
                          ? active
                            ? 'scale-110 ring-2 ring-white shadow-md'
                            : 'hover:scale-105'
                          : active
                            ? 'scale-110 border-slate-900 bg-slate-900 text-white shadow-md'
                            : isUnpricedHotel
                              ? 'border-slate-300/80 bg-white/95 text-slate-700 hover:scale-105 hover:border-slate-700 hover:text-slate-900'
                              : 'border-slate-300/80 bg-white/96 text-slate-900 hover:scale-105 hover:border-slate-800'
                    }`}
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
                        className={`text-[10px] font-bold ${groupColor ? 'text-white' : 'text-emerald-600'}`}
                        aria-label="Price drop"
                      >
                        ↓
                      </span>
                    )}
                    {m.isNew && !m.isGone && !groupColor && (
                      <span className="rounded bg-emerald-500 px-1 text-[8px] font-bold uppercase text-white">
                        New
                      </span>
                    )}
                  </button>
                  <span
                    style={
                      groupColor && !m.isGone
                        ? { borderTopColor: groupColor }
                        : undefined
                    }
                    className={`-mt-px h-0 w-0 border-x-[5px] border-t-[5px] border-x-transparent ${
                      groupColor && !m.isGone
                        ? ''
                        : active
                          ? 'border-t-slate-900'
                          : 'border-t-white'
                    }`}
                    aria-hidden="true"
                  />
                </div>
              </Marker>
            );
          })}
      </Map>

      {showListings && mapMarkers.cappedCount > 0 && (
        <div
          role="status"
          className="pointer-events-none absolute bottom-4 left-1/2 z-20 -translate-x-1/2 rounded-full border border-slate-200/90 bg-white/95 px-3 py-1 text-[11px] font-semibold text-slate-700 shadow-md backdrop-blur-sm"
        >
          Top {mapMarkers.shownCount} of {mapMarkers.totalInView.toLocaleString()} shown · hover list to preview others
        </div>
      )}

      {dotHoverInfo && (() => {
        const m = dotHoverInfo.matched;
        const bandColor = BAND_PALETTE[m.bandIndex % BAND_PALETTE.length];
        const isShortStay =
          m.listing.category === 'short_stay' || m.listing.priceUnit === 'per_night';
        const price = getListingPrice(m.listing);
        const isUnpricedHotel = isShortStay && price === 0;
        return (
          <div
            className="pointer-events-none fixed z-40 w-60 -translate-x-1/2 -translate-y-full rounded-xl border border-slate-200/90 bg-white/98 p-2.5 text-left shadow-xl backdrop-blur-sm"
            style={{ left: dotHoverInfo.x, top: dotHoverInfo.y - 12 }}
          >
            <div className="flex items-center justify-between gap-2">
              {isUnpricedHotel ? (
                <span className="text-xs font-extrabold text-indigo-700">
                  {m.listing.starRating ? `${m.listing.starRating}★ Hotel` : 'Hotel'}
                  <span className="ml-1 font-normal text-[10px] text-slate-500">· live price</span>
                </span>
              ) : (
                <span className="font-mono text-sm font-extrabold tabular-nums text-slate-900">
                  £{price.toLocaleString()}
                  <span className="ml-0.5 font-sans text-[10px] font-medium text-slate-500">
                    {isShortStay ? '/nt' : '/mo'}
                  </span>
                </span>
              )}
              <span
                className="rounded-full border px-1.5 py-0.5 text-[10px] font-semibold text-slate-800"
                style={{
                  backgroundColor: bandColor.cssFill,
                  borderColor: bandColor.cssBorder,
                }}
              >
                {m.bandLabel}
              </span>
            </div>
            <div className="mt-1 line-clamp-1 text-xs font-bold text-slate-900">
              {m.listing.title}
            </div>
            <div className="mt-0.5 text-[10px] font-medium text-slate-500">
              {[m.listing.roomType, m.listing.area, m.listing.postcode].filter(Boolean).join(' · ')}
            </div>
            <div className="mt-1 text-[10px] font-semibold text-teal-700">
              Click dot to view {isShortStay ? 'stay' : 'listing'}
            </div>
          </div>
        );
      })()}

      {hoverInfo && (
        <div
          className="pointer-events-none fixed z-40 max-w-xs -translate-x-1/2 -translate-y-full rounded-lg border border-slate-200/90 bg-white/95 px-3 py-2 shadow-lg backdrop-blur-sm"
          style={{ left: hoverInfo.x, top: hoverInfo.y - 14 }}
        >
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-bold text-slate-900">{hoverInfo.station.name}</span>
            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600">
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
                  className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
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
              <span className="font-semibold text-teal-700">Selected destination</span>
            ) : hoverInfo.reachable ? (
              <span className="font-medium text-slate-700">
                <strong className="font-mono text-teal-800">
                  {hoverInfo.reachable.totalMinutes} min
                </strong>{' '}
                to {isochrone.destination.name}
                {hoverInfo.reachable.changes > 0
                  ? ` · ${hoverInfo.reachable.changes} change${hoverInfo.reachable.changes > 1 ? 's' : ''}`
                  : ' · Direct'}
              </span>
            ) : (
              <span className="text-slate-500">
                Beyond {isochrone.maxMinutes} min budget
              </span>
            )}
          </div>
          {hoverInfo.station.id !== isochrone.destination.id && (
            <div className="mt-0.5 text-[10px] text-slate-400">
              Click station for route details
            </div>
          )}
        </div>
      )}

      {showFreshness && hoveredFreshness && !hoverInfo && (
        <div
          className="pointer-events-none fixed z-40 -translate-x-1/2 -translate-y-full rounded-lg border border-slate-200/90 bg-white/96 px-2.5 py-1.5 text-xs shadow-lg backdrop-blur-sm"
          style={{ left: hoveredFreshness.x, top: hoveredFreshness.y - 12 }}
        >
          <div className="font-mono font-bold text-slate-900">{hoveredFreshness.item.postcode}</div>
          <div className="text-[11px] text-slate-600">
            {formatAgeLabel(hoveredFreshness.item.lastSyncedAt)}
          </div>
          {hoveredFreshness.item.lastSyncedAt && (
            <div className="font-mono text-[10px] text-slate-400">
              {hoveredFreshness.item.cardsSeen} ads · +{hoveredFreshness.item.newSaved} new
            </div>
          )}
        </div>
      )}

      {showFreshness && (
        <div className="pointer-events-auto absolute bottom-4 left-1/2 z-20 -translate-x-1/2 rounded-xl border border-slate-200/90 bg-white/95 px-3 py-2 text-[10px] shadow-lg backdrop-blur-md">
          <div className="mb-1 text-center font-bold uppercase tracking-wider text-slate-600">
            Scan Freshness
          </div>
          <div className="flex flex-wrap items-center gap-2.5 font-medium text-slate-700">
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
              &lt; 6h
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-teal-500" />
              6–18h
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
              18–36h
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-rose-500" />
              &gt; 36h
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-slate-400" />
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
        className="pointer-events-auto absolute bottom-11 z-20 flex flex-col overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-lg transition-[right] duration-200"
      >
        <button
          type="button"
          onClick={handleZoomIn}
          title="Zoom in"
          aria-label="Zoom in"
          className="inline-flex h-8 w-8 items-center justify-center border-b border-slate-200/80 text-slate-700 transition hover:bg-slate-50 hover:text-teal-700 focus-visible:outline-2 focus-visible:outline-teal-700"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={handleZoomOut}
          title="Zoom out"
          aria-label="Zoom out"
          className="inline-flex h-8 w-8 items-center justify-center border-b border-slate-200/80 text-slate-700 transition hover:bg-slate-50 hover:text-teal-700 focus-visible:outline-2 focus-visible:outline-teal-700"
        >
          <Minus className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={handleRecenterLondon}
          title="Recenter on London"
          aria-label="Recenter map on London"
          className="inline-flex h-8 w-8 items-center justify-center text-slate-700 transition hover:bg-slate-50 hover:text-teal-700 focus-visible:outline-2 focus-visible:outline-teal-700"
        >
          <LocateFixed className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
