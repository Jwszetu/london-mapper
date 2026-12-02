import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';

export interface TransitLine {
  id: string;
  name: string;
  mode: 'tube' | 'elizabeth-line' | 'overground' | 'dlr';
  color: string;
  textColor?: string;
}

export interface Station {
  id: string;
  name: string;
  lat: number;
  lon: number;
  zone: string;
  lines: string[];
  outwardCode?: string;
  area?: string;
}

export interface NetworkSegment {
  lineId: string;
  fromStationId: string;
  toStationId: string;
  minutes: number;
}

export interface IsochroneRequest {
  destinationStationId: string;
  maxMinutes: number;
  maxChanges?: number;
  walkToStationMinutes?: number;
  walkSpeedKmh?: number;
  maxWalkMinutes?: number;
  interchangePenaltyMinutes?: number;
}

export interface ReachableStation {
  station: Station;
  totalMinutes: number;
  transitMinutes: number;
  changes: number;
  pathStationIds: string[];
  pathLineIds: string[];
}

export interface IsochroneBandProperties {
  minMinutes: number;
  maxMinutes: number;
  bandIndex: number;
  label: string;
}

export interface IsochroneResponse {
  destination: Station;
  maxMinutes: number;
  reachableStations: ReachableStation[];
  isochroneBands: FeatureCollection<Polygon | MultiPolygon, IsochroneBandProperties>;
  searchAreas: {
    outwardCodes: Array<{ code: string; minMinutes: number; stationCount: number }>;
    areas: Array<{ name: string; minMinutes: number; stationCount: number }>;
  };
}
