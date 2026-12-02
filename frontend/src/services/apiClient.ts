import type { IsochroneRequest, IsochroneResponse, NetworkSegment, Station, TransitLine } from '../types/transit';

export interface NetworkPayload {
  lines: TransitLine[];
  stations: Station[];
  segments: NetworkSegment[];
  source: string;
}

export interface UsagePayload {
  hasGoogleKey: boolean;
  valhallaHealthy?: boolean;
  cachedStreetIsochrones?: number;
  month: string;
  used: number;
  limit: number;
  remaining: number;
  bySku: Record<string, number>;
}

export interface ShortlistItem {
  stationId: string;
  stationName: string;
  note: string;
  createdAt: string;
}

export interface DrilldownStep {
  mode: string;
  instruction: string;
  durationMinutes: number;
  distanceMeters: number;
  lineName?: string;
  lineColor?: string;
  stopCount?: number;
}

export interface DrilldownResult {
  provider: string;
  totalMinutes: number;
  distanceMeters: number;
  steps: DrilldownStep[];
  usage?: {
    month: string;
    used: number;
    limit: number;
    remaining: number;
    bySku: Record<string, number>;
  };
}

export async function fetchNetwork(signal?: AbortSignal): Promise<NetworkPayload> {
  const res = await fetch('/api/network', { signal });
  if (!res.ok) {
    throw new Error(`GET /api/network failed: ${res.status}`);
  }
  return res.json();
}

export interface GeocodeResult {
  label: string;
  lat: number;
  lon: number;
  postcode?: string;
  source: string;
}

export async function fetchGeocode(query: string, signal?: AbortSignal): Promise<GeocodeResult[]> {
  const res = await fetch(`/api/geocode?q=${encodeURIComponent(query)}`, { signal });
  if (!res.ok) return [];
  const data = await res.json();
  return data.results ?? [];
}

export async function fetchIsochrone(
  req: IsochroneRequest & {
    customDestination?: { label: string; lat: number; lon: number } | null;
    timeIs?: 'Arriving' | 'Departing';
    time?: string;
    dayType?: 'weekday' | 'weekend';
  },
  signal?: AbortSignal
): Promise<IsochroneResponse> {
  const params = new URLSearchParams({
    maxMinutes: String(req.maxMinutes),
  });
  if (req.customDestination) {
    params.set('lat', String(req.customDestination.lat));
    params.set('lon', String(req.customDestination.lon));
    params.set('label', req.customDestination.label);
  } else {
    params.set('destination', req.destinationStationId);
  }
  if (req.maxChanges !== undefined) {
    params.set('maxChanges', String(req.maxChanges));
  }
  if (req.walkToStationMinutes !== undefined) {
    params.set('walkToStationMinutes', String(req.walkToStationMinutes));
  }
  if (req.timeIs) {
    params.set('timeIs', req.timeIs);
  }
  if (req.time) {
    params.set('time', req.time);
  }
  if (req.dayType) {
    params.set('dayType', req.dayType);
  }
  const res = await fetch(`/api/isochrone?${params.toString()}`, { signal });
  if (!res.ok) {
    throw new Error(`GET /api/isochrone failed: ${res.status}`);
  }
  return res.json();
}

export async function fetchUsage(signal?: AbortSignal): Promise<UsagePayload> {
  const res = await fetch('/api/usage', { signal });
  if (!res.ok) throw new Error(`GET /api/usage failed: ${res.status}`);
  return res.json();
}

export async function fetchShortlist(signal?: AbortSignal): Promise<ShortlistItem[]> {
  const res = await fetch('/api/shortlist', { signal });
  if (!res.ok) throw new Error(`GET /api/shortlist failed: ${res.status}`);
  const data = await res.json();
  return data.items ?? [];
}

export async function addShortlist(stationId: string, stationName: string): Promise<ShortlistItem[]> {
  const res = await fetch('/api/shortlist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stationId, stationName }),
  });
  if (!res.ok) throw new Error(`POST /api/shortlist failed: ${res.status}`);
  const data = await res.json();
  return data.items ?? [];
}

export async function removeShortlist(stationId: string): Promise<ShortlistItem[]> {
  const res = await fetch(`/api/shortlist/${encodeURIComponent(stationId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error(`DELETE /api/shortlist failed: ${res.status}`);
  const data = await res.json();
  return data.items ?? [];
}

export async function requestDrilldown(params: {
  stationId: string;
  destinationStationId: string;
  destLat?: number;
  destLon?: number;
  officeAddress?: string;
  useGoogle?: boolean;
  timeIs?: 'Arriving' | 'Departing';
  time?: string;
  dayType?: 'weekday' | 'weekend';
}): Promise<DrilldownResult> {
  const res = await fetch('/api/drilldown', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.error || `POST /api/drilldown failed: ${res.status}`);
  }
  return res.json();
}
