import { useEffect, useMemo, useRef, useState } from 'react';
import Map, { NavigationControl, useControl } from 'react-map-gl/maplibre';
import type { MapRef } from 'react-map-gl/maplibre';
import { MapboxOverlay } from '@deck.gl/mapbox';
import type { MapboxOverlayProps } from '@deck.gl/mapbox';
import { GeoJsonLayer, PathLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import type { PickingInfo } from '@deck.gl/core';
import { LINE_BY_ID, NETWORK_SEGMENTS, STATION_BY_ID, STATIONS } from '../data/londonTransit';
import type { IsochroneResponse, ReachableStation, Station } from '../types/transit';

interface LondonMapProps {
  isochrone: IsochroneResponse;
  hoveredStationId: string | null;
  onHoverStation: (stationId: string | null) => void;
  onSelectDestination: (station: Station) => void;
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

// Perceptual teal -> emerald -> amber -> coral ramp for stepped bands
const BAND_COLORS: Array<[number, number, number, number]> = [
  [15, 118, 110, 95],   // 0-10m: deep teal
  [16, 185, 129, 75],   // 10-20m: emerald
  [245, 158, 11, 65],   // 20-30m: amber
  [249, 115, 22, 55],   // 30-40m: orange
  [239, 68, 68, 45],    // 40-50m: coral
  [168, 85, 247, 40],   // 50-60m: violet
];

export function LondonMap({
  isochrone,
  hoveredStationId,
  onHoverStation,
  onSelectDestination,
}: LondonMapProps) {
  const mapRef = useRef<MapRef>(null);
  const [zoom, setZoom] = useState(11.6);
  const [hoverInfo, setHoverInfo] = useState<{
    x: number;
    y: number;
    station: Station;
    reachable?: ReachableStation;
  } | null>(null);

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

  const segmentsData = useMemo<SegmentDatum[]>(() => {
    return NETWORK_SEGMENTS.flatMap((seg) => {
      const from = STATION_BY_ID.get(seg.fromStationId);
      const to = STATION_BY_ID.get(seg.toStationId);
      if (!from || !to) return [];
      const line = LINE_BY_ID.get(seg.lineId);
      const color = hexToRgb(line?.color ?? '#475569');
      const isReachable = reachableMap.has(from.id) && reachableMap.has(to.id);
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
  }, [reachableMap]);

  const highlightedRouteSegments = useMemo(() => {
    if (!hoveredStationId) return [];
    const r = reachableMap.get(hoveredStationId);
    if (!r || r.pathStationIds.length < 2) return [];

    const paths: Array<{ path: [[number, number], [number, number]]; color: [number, number, number] }> = [];
    for (let i = 0; i < r.pathStationIds.length - 1; i += 1) {
      const a = STATION_BY_ID.get(r.pathStationIds[i]);
      const b = STATION_BY_ID.get(r.pathStationIds[i + 1]);
      if (!a || !b) continue;
      const line = LINE_BY_ID.get(r.pathLineIds[i]);
      paths.push({
        path: [
          [a.lon, a.lat],
          [b.lon, b.lat],
        ],
        color: hexToRgb(line?.color ?? '#0f766e'),
      });
    }
    return paths;
  }, [hoveredStationId, reachableMap]);

  const layers = useMemo(() => {
    return [
      new GeoJsonLayer({
        id: 'isochrone-bands',
        data: isochrone.isochroneBands,
        pickable: false,
        stroked: true,
        filled: true,
        lineWidthMinPixels: 1,
        getLineColor: (f) => {
          const idx = (f.properties as { bandIndex?: number })?.bandIndex ?? 0;
          const base = BAND_COLORS[idx % BAND_COLORS.length];
          return [base[0], base[1], base[2], 140];
        },
        getFillColor: (f) => {
          const idx = (f.properties as { bandIndex?: number })?.bandIndex ?? 0;
          return BAND_COLORS[idx % BAND_COLORS.length];
        },
      }),

      new PathLayer<SegmentDatum>({
        id: 'tube-network',
        data: segmentsData,
        pickable: false,
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
        getPath: (d) => d.path,
        getWidth: (d) => (d.isReachable ? 3.5 : 2),
        getColor: (d) =>
          d.isReachable
            ? [d.color[0], d.color[1], d.color[2], 215]
            : [d.color[0], d.color[1], d.color[2], 55],
      }),

      new PathLayer<{ path: [[number, number], [number, number]]; color: [number, number, number] }>({
        id: 'hovered-route-highlight',
        data: highlightedRouteSegments,
        pickable: false,
        widthUnits: 'pixels',
        capRounded: true,
        getPath: (d) => d.path,
        getWidth: 6.5,
        getColor: (d) => [d.color[0], d.color[1], d.color[2], 255],
      }),

      new ScatterplotLayer<Station>({
        id: 'tube-stations',
        data: STATIONS,
        pickable: true,
        radiusUnits: 'pixels',
        stroked: true,
        getPosition: (d) => [d.lon, d.lat],
        getRadius: (d) => {
          if (d.id === isochrone.destination.id) return 9;
          if (d.id === hoveredStationId) return 7.5;
          return reachableMap.has(d.id) ? 5.5 : 4;
        },
        getLineWidth: (d) => (d.id === isochrone.destination.id ? 3 : 2),
        getFillColor: (d) => {
          if (d.id === isochrone.destination.id) return [15, 118, 110, 255];
          if (reachableMap.has(d.id)) return [255, 255, 255, 255];
          return [226, 232, 240, 210];
        },
        getLineColor: (d) => {
          if (d.id === isochrone.destination.id) return [255, 255, 255, 255];
          if (d.id === hoveredStationId) return [15, 118, 110, 255];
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
          if (info.object) {
            onSelectDestination(info.object);
          }
        },
      }),

      new TextLayer<Station>({
        id: 'station-labels',
        data: STATIONS,
        pickable: false,
        getPosition: (d) => [d.lon, d.lat],
        getText: (d) => {
          if (d.id === isochrone.destination.id || d.id === hoveredStationId) return d.name;
          if (zoom >= 12.1) return d.name;
          if (zoom >= 11.2 && d.lines.length >= 3) return d.name;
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
    isochrone,
    segmentsData,
    highlightedRouteSegments,
    reachableMap,
    hoveredStationId,
    zoom,
    onHoverStation,
    onSelectDestination,
  ]);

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
        onZoom={(e) => setZoom(e.viewState.zoom)}
      >
        <NavigationControl position="bottom-right" />
        <DeckOverlay layers={layers} interleaved={true} />
      </Map>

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
              const line = LINE_BY_ID.get(lineId);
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
              Click station to set as destination
            </div>
          )}
        </div>
      )}
    </div>
  );
}
