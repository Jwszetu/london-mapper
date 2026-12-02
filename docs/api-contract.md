# API & Data Contracts (Frontend <-> Backend)

This contract defines the shared shapes used by the React frontend today (backed by an in-memory dummy/mock provider) and the Go backend later.

## 1. Core Domain Types

### `TransitLine`
```ts
export interface TransitLine {
  id: string;        // e.g. 'victoria', 'central', 'elizabeth', 'jubilee'
  name: string;      // e.g. 'Victoria', 'Elizabeth line'
  mode: 'tube' | 'elizabeth-line' | 'overground' | 'dlr';
  color: string;     // Official TfL hex color, e.g. '#0098D4'
  textColor?: string;
}
```

### `Station`
```ts
export interface Station {
  id: string;        // NaPTAN ID or canonical hub ID, e.g. '940GZZLUKSX'
  name: string;      // e.g. "King's Cross St. Pancras"
  lat: number;
  lon: number;
  zone: string;      // e.g. '1', '2', '2/3'
  lines: string[];   // Line IDs serving this station
  outwardCode?: string; // e.g. 'N1C', 'E8', 'SW4'
  area?: string;     // Human-readable neighbourhood, e.g. 'Camden', 'Dalston'
}
```

### `NetworkSegment`
Ordered station-to-station connections for rendering the Tube/rail overlay and running reverse shortest-path calculations:
```ts
export interface NetworkSegment {
  lineId: string;
  fromStationId: string;
  toStationId: string;
  minutes: number;   // Typical in-vehicle runtime in minutes
}
```

---

## 2. Reverse Isochrone Query & Response

### Request: `GET /api/isochrone` (or `computeReverseReachability(...)`)
```ts
export interface IsochroneRequest {
  destinationStationId: string;
  maxMinutes: number;       // e.g. 30 (range 5..75)
  maxChanges?: number;      // e.g. 0 = direct only, 1, 2; undefined = unlimited
  walkToStationMinutes?: number; // default 5 min walk from home to origin station
  walkSpeedKmh?: number;    // default ~4.8 km/h
  maxWalkMinutes?: number;  // max last-mile walk from origin to station
  interchangePenaltyMinutes?: number; // default ~4 min per line change
}
```

### Response: `IsochroneResponse`
```ts
export interface ReachableStation {
  station: Station;
  totalMinutes: number;     // Inbound travel time (station -> destination)
  transitMinutes: number;
  changes: number;
  pathStationIds: string[]; // Ordered path from this station -> destination
  pathLineIds: string[];    // Line IDs used along the path
}

export interface IsochroneResponse {
  destination: Station;
  maxMinutes: number;
  reachableStations: ReachableStation[];
  // GeoJSON FeatureCollection of dissolved/merged time bands or station catchments
  isochroneBands: GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, {
    minMinutes: number;
    maxMinutes: number;
    bandIndex: number;
  }>;
  // Aggregated "what to search" summary
  searchAreas: {
    outwardCodes: Array<{ code: string; minMinutes: number; stationCount: number }>;
    areas: Array<{ name: string; minMinutes: number; stationCount: number }>;
  };
}
```
