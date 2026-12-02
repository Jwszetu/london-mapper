import { circle, featureCollection, union } from '@turf/turf';
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import { NETWORK_SEGMENTS, STATION_BY_ID, STATIONS } from '../data/londonTransit';
import type {
  IsochroneBandProperties,
  IsochroneRequest,
  IsochroneResponse,
  ReachableStation,
  Station,
} from '../types/transit';

interface Edge {
  to: string;
  lineId: string;
  minutes: number;
}

const ADJACENCY = new Map<string, Edge[]>();
for (const seg of NETWORK_SEGMENTS) {
  const fwd = ADJACENCY.get(seg.fromStationId) ?? [];
  fwd.push({ to: seg.toStationId, lineId: seg.lineId, minutes: seg.minutes });
  ADJACENCY.set(seg.fromStationId, fwd);

  const rev = ADJACENCY.get(seg.toStationId) ?? [];
  rev.push({ to: seg.fromStationId, lineId: seg.lineId, minutes: seg.minutes });
  ADJACENCY.set(seg.toStationId, rev);
}

interface QueueState {
  stationId: string;
  lineId: string | null;
  cost: number;
  changes: number;
  pathStationIds: string[];
  pathLineIds: string[];
}

function buildBandThresholds(maxMinutes: number): Array<{ min: number; max: number }> {
  const step = 10;
  const thresholds: number[] = [];
  for (let t = step; t < maxMinutes; t += step) {
    thresholds.push(t);
  }
  thresholds.push(maxMinutes);

  return thresholds.map((max, idx) => ({
    min: idx === 0 ? 0 : thresholds[idx - 1],
    max,
  }));
}

function mergeFeatures(
  features: Array<Feature<Polygon | MultiPolygon>>
): Feature<Polygon | MultiPolygon> | null {
  if (features.length === 0) return null;
  if (features.length === 1) return features[0];
  try {
    return union(featureCollection(features));
  } catch {
    return features[0];
  }
}

/**
 * Dummy in-memory reverse-routing provider implementing the Isochrone API contract.
 * Computes inbound travel times (origin -> destination) using reverse Dijkstra
 * with line-interchange penalties and builds dissolved walking catchment bands.
 */
export function computeReverseReachability(req: IsochroneRequest): IsochroneResponse {
  const destination = STATION_BY_ID.get(req.destinationStationId);
  if (!destination) {
    throw new Error(`Unknown destination station: ${req.destinationStationId}`);
  }

  const maxMinutes = Math.max(5, req.maxMinutes);
  const maxChanges = req.maxChanges ?? Number.POSITIVE_INFINITY;
  const walkToStationMinutes = req.walkToStationMinutes ?? 0;
  const walkSpeedKmh = req.walkSpeedKmh ?? 4.8;
  const maxWalkMinutes = req.maxWalkMinutes ?? 14;
  const interchangePenalty = req.interchangePenaltyMinutes ?? 4;

  // Best state per (stationId, lineId, changes)
  const bestStateCost = new Map<string, number>();
  const bestStationResult = new Map<string, ReachableStation>();

  const queue: QueueState[] = [
    {
      stationId: destination.id,
      lineId: null,
      cost: 0,
      changes: 0,
      pathStationIds: [destination.id],
      pathLineIds: [],
    },
  ];

  while (queue.length > 0) {
    // Simple min-pop (fast enough for ~80 stations)
    let minIdx = 0;
    for (let i = 1; i < queue.length; i += 1) {
      if (queue[i].cost < queue[minIdx].cost) minIdx = i;
    }
    const current = queue.splice(minIdx, 1)[0];

    if (current.cost + walkToStationMinutes > maxMinutes || current.changes > maxChanges) continue;

    const stateKey = `${current.stationId}::${current.lineId ?? 'START'}::${current.changes}`;
    const prevCost = bestStateCost.get(stateKey);
    if (prevCost !== undefined && prevCost < current.cost) continue;
    bestStateCost.set(stateKey, current.cost);

    const station = STATION_BY_ID.get(current.stationId);
    if (station) {
      const totalWithWalk = current.cost + walkToStationMinutes;
      const existing = bestStationResult.get(station.id);
      if (
        !existing ||
        totalWithWalk < existing.totalMinutes ||
        (totalWithWalk === existing.totalMinutes && current.changes < existing.changes)
      ) {
        bestStationResult.set(station.id, {
          station,
          totalMinutes: totalWithWalk,
          transitMinutes: current.cost,
          changes: current.changes,
          // Reverse path so it reads Origin -> Destination
          pathStationIds: [...current.pathStationIds].reverse(),
          pathLineIds: [...current.pathLineIds].reverse(),
        });
      }
    }

    const neighbors = ADJACENCY.get(current.stationId) ?? [];
    for (const edge of neighbors) {
      const isLineChange = current.lineId !== null && current.lineId !== edge.lineId;
      const nextChanges = current.changes + (isLineChange ? 1 : 0);
      if (nextChanges > maxChanges) continue;

      const nextCost = current.cost + edge.minutes + (isLineChange ? interchangePenalty : 0);

      if (nextCost + walkToStationMinutes > maxMinutes) continue;

      const nextKey = `${edge.to}::${edge.lineId}::${nextChanges}`;
      const known = bestStateCost.get(nextKey);
      if (known !== undefined && known <= nextCost) continue;

      bestStateCost.set(nextKey, nextCost);
      queue.push({
        stationId: edge.to,
        lineId: edge.lineId,
        cost: nextCost,
        changes: nextChanges,
        pathStationIds: [...current.pathStationIds, edge.to],
        pathLineIds: [...current.pathLineIds, edge.lineId],
      });
    }
  }

  const reachableStations = Array.from(bestStationResult.values()).sort(
    (a, b) => a.totalMinutes - b.totalMinutes || a.station.name.localeCompare(b.station.name)
  );

  // Build stepped isochrone bands (from outermost to innermost for clean layering)
  const walkKmPerMin = walkSpeedKmh / 60;
  const bands = buildBandThresholds(maxMinutes);
  const bandFeatures: Array<Feature<Polygon | MultiPolygon, IsochroneBandProperties>> = [];

  for (let i = bands.length - 1; i >= 0; i -= 1) {
    const band = bands[i];
    const circles: Array<Feature<Polygon | MultiPolygon>> = [];

    for (const item of reachableStations) {
      if (item.totalMinutes > band.max) continue;
      const remainingMinutes = Math.min(maxWalkMinutes, Math.max(0, band.max - item.totalMinutes));
      const radiusKm = Math.max(0.24, remainingMinutes * walkKmPerMin);
      circles.push(
        circle([item.station.lon, item.station.lat], radiusKm, {
          steps: 24,
          units: 'kilometers',
        })
      );
    }

    const merged = mergeFeatures(circles);
    if (merged) {
      bandFeatures.push({
        type: 'Feature',
        geometry: merged.geometry,
        properties: {
          minMinutes: band.min,
          maxMinutes: band.max,
          bandIndex: i,
          label: `${band.min}–${band.max} min`,
        },
      });
    }
  }

  const isochroneBands: FeatureCollection<Polygon | MultiPolygon, IsochroneBandProperties> = {
    type: 'FeatureCollection',
    features: bandFeatures,
  };

  // Aggregate outward codes and areas for apartment search
  const codeMap = new Map<string, { minMinutes: number; stationCount: number }>();
  const areaMap = new Map<string, { minMinutes: number; stationCount: number }>();

  for (const item of reachableStations) {
    const code = item.station.outwardCode;
    if (code) {
      const prev = codeMap.get(code);
      codeMap.set(code, {
        minMinutes: prev ? Math.min(prev.minMinutes, item.totalMinutes) : item.totalMinutes,
        stationCount: (prev?.stationCount ?? 0) + 1,
      });
    }
    const area = item.station.area;
    if (area) {
      const prev = areaMap.get(area);
      areaMap.set(area, {
        minMinutes: prev ? Math.min(prev.minMinutes, item.totalMinutes) : item.totalMinutes,
        stationCount: (prev?.stationCount ?? 0) + 1,
      });
    }
  }

  const outwardCodes = Array.from(codeMap.entries())
    .map(([code, v]) => ({ code, ...v }))
    .sort((a, b) => a.minMinutes - b.minMinutes || a.code.localeCompare(b.code));

  const areas = Array.from(areaMap.entries())
    .map(([name, v]) => ({ name, ...v }))
    .sort((a, b) => a.minMinutes - b.minMinutes || a.name.localeCompare(b.name));

  return {
    destination,
    maxMinutes,
    reachableStations,
    isochroneBands,
    searchAreas: {
      outwardCodes,
      areas,
    },
  };
}

export function searchStations(query: string): Station[] {
  const q = query.trim().toLowerCase();
  if (!q) return STATIONS.slice(0, 12);
  return STATIONS.filter(
    (s) =>
      s.name.toLowerCase().includes(q) ||
      (s.area && s.area.toLowerCase().includes(q)) ||
      (s.outwardCode && s.outwardCode.toLowerCase().includes(q))
  ).slice(0, 12);
}
