package router

import (
	"container/heap"
	"context"
	"fmt"
	"math"
	"sort"
	"strings"
	"sync"

	"london-mapper/backend/internal/models"
)

type StreetPolygonProvider interface {
	GetStationWalkingPolygons(ctx context.Context, st models.Station, walkMinutes float64) ([][][][2]float64, bool)
	GetPedestrianWalkMinutes(ctx context.Context, fromLat, fromLon, toLat, toLon float64) (float64, bool)
}

type edge struct {
	to      string
	lineID  string
	minutes float64
}

type Engine struct {
	mu           sync.RWMutex
	snapshot     *models.NetworkSnapshot
	stationsByID map[string]models.Station
	adj          map[string][]edge
	polygons     StreetPolygonProvider
}

func NewEngine(snap *models.NetworkSnapshot) *Engine {
	e := &Engine{}
	e.Reload(snap)
	return e
}

func (e *Engine) SetPolygonProvider(p StreetPolygonProvider) {
	e.mu.Lock()
	e.polygons = p
	e.mu.Unlock()
}

func (e *Engine) Reload(snap *models.NetworkSnapshot) {
	stationsByID := make(map[string]models.Station, len(snap.Stations))
	for _, st := range snap.Stations {
		stationsByID[st.ID] = st
	}

	adj := make(map[string][]edge, len(snap.Stations))
	for _, seg := range snap.Segments {
		adj[seg.FromStationID] = append(adj[seg.FromStationID], edge{
			to:      seg.ToStationID,
			lineID:  seg.LineID,
			minutes: seg.Minutes,
		})
		adj[seg.ToStationID] = append(adj[seg.ToStationID], edge{
			to:      seg.FromStationID,
			lineID:  seg.LineID,
			minutes: seg.Minutes,
		})
	}

	e.mu.Lock()
	e.snapshot = snap
	e.stationsByID = stationsByID
	e.adj = adj
	e.mu.Unlock()
}

func (e *Engine) Snapshot() *models.NetworkSnapshot {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return e.snapshot
}

func (e *Engine) FindStation(id string) (models.Station, bool) {
	e.mu.RLock()
	defer e.mu.RUnlock()
	st, ok := e.stationsByID[id]
	return st, ok
}

func (e *Engine) SearchStations(query string, limit int) []models.Station {
	e.mu.RLock()
	defer e.mu.RUnlock()

	if limit <= 0 {
		limit = 12
	}
	q := strings.ToLower(strings.TrimSpace(query))
	out := make([]models.Station, 0, limit)
	for _, st := range e.snapshot.Stations {
		if q == "" ||
			strings.Contains(strings.ToLower(st.Name), q) ||
			strings.Contains(strings.ToLower(st.Area), q) ||
			strings.Contains(strings.ToLower(st.OutwardCode), q) {
			out = append(out, st)
			if len(out) >= limit {
				break
			}
		}
	}
	return out
}

type pqItem struct {
	stationID      string
	lineID         string
	cost           float64
	changes        int
	pathStationIDs []string
	pathLineIDs    []string
}

type minHeap []pqItem

func (h minHeap) Len() int           { return len(h) }
func (h minHeap) Less(i, j int) bool { return h[i].cost < h[j].cost }
func (h minHeap) Swap(i, j int)      { h[i], h[j] = h[j], h[i] }
func (h *minHeap) Push(x any)        { *h = append(*h, x.(pqItem)) }
func (h *minHeap) Pop() any {
	old := *h
	n := len(old)
	it := old[n-1]
	*h = old[:n-1]
	return it
}

func (e *Engine) ComputeReverseReachability(req models.IsochroneRequest) (*models.IsochroneResponse, error) {
	e.mu.RLock()
	stationsByID := e.stationsByID
	e.mu.RUnlock()

	dest, ok := stationsByID[req.DestinationStationID]
	if !ok {
		return nil, fmt.Errorf("unknown destination station: %s", req.DestinationStationID)
	}

	seeds := []pqItem{{
		stationID:      dest.ID,
		lineID:         "",
		cost:           0,
		changes:        0,
		pathStationIDs: []string{dest.ID},
		pathLineIDs:    nil,
	}}
	return e.computeFromSeeds(dest, seeds, req)
}

// ComputeReverseReachabilityFromPoint seeds reverse Dijkstra from the nearest 5 stations
// around a custom address (lat, lon), weighting each station by its real street walk time
// to that address (via Valhalla when available, or Haversine walking speed fallback).
func (e *Engine) ComputeReverseReachabilityFromPoint(
	ctx context.Context,
	label string,
	lat, lon float64,
	req models.IsochroneRequest,
) (*models.IsochroneResponse, error) {
	e.mu.RLock()
	stations := e.snapshot.Stations
	polyProvider := e.polygons
	e.mu.RUnlock()

	if len(stations) == 0 {
		return nil, fmt.Errorf("no stations loaded")
	}

	type candidate struct {
		station models.Station
		distKm  float64
	}
	cands := make([]candidate, 0, len(stations))
	for _, st := range stations {
		cands = append(cands, candidate{
			station: st,
			distKm:  haversineKm(lat, lon, st.Lat, st.Lon),
		})
	}
	sort.Slice(cands, func(i, j int) bool {
		return cands[i].distKm < cands[j].distKm
	})

	maxSeeds := 5
	if len(cands) < maxSeeds {
		maxSeeds = len(cands)
	}

	walkSpeedKmh := req.WalkSpeedKmh
	if walkSpeedKmh <= 0 {
		walkSpeedKmh = 4.8
	}

	seeds := make([]pqItem, 0, maxSeeds)
	for i := 0; i < maxSeeds; i++ {
		c := cands[i]
		// Include closest station unconditionally, plus others within 2.5km
		if i > 0 && c.distKm > 2.5 {
			break
		}
		walkMins := math.Round((c.distKm/walkSpeedKmh)*60.0*10) / 10
		if polyProvider != nil {
			if realMins, ok := polyProvider.GetPedestrianWalkMinutes(ctx, c.station.Lat, c.station.Lon, lat, lon); ok {
				walkMins = realMins
			}
		}
		seeds = append(seeds, pqItem{
			stationID:      c.station.ID,
			lineID:         "",
			cost:           walkMins,
			changes:        0,
			pathStationIDs: []string{c.station.ID},
			pathLineIDs:    nil,
		})
	}

	dest := models.Station{
		ID:    "custom-address",
		Name:  label,
		Lat:   lat,
		Lon:   lon,
		Zone:  "Address",
		Lines: []string{},
	}
	return e.computeFromSeeds(dest, seeds, req)
}

func (e *Engine) computeFromSeeds(dest models.Station, seeds []pqItem, req models.IsochroneRequest) (*models.IsochroneResponse, error) {
	e.mu.RLock()
	stationsByID := e.stationsByID
	adj := e.adj
	e.mu.RUnlock()

	maxMinutes := req.MaxMinutes
	if maxMinutes < 5 {
		maxMinutes = 5
	}
	walkSpeedKmh := req.WalkSpeedKmh
	if walkSpeedKmh <= 0 {
		walkSpeedKmh = 4.8
	}
	maxWalkMinutes := req.MaxWalkMinutes
	if maxWalkMinutes <= 0 {
		maxWalkMinutes = 14
	}
	interchangePenalty := req.InterchangePenaltyMinutes
	if interchangePenalty <= 0 {
		interchangePenalty = 4
	}
	walkToStation := 0.0
	if req.WalkToStationMinutes != nil && *req.WalkToStationMinutes >= 0 {
		walkToStation = *req.WalkToStationMinutes
	}

	hasMaxChanges := req.MaxChanges != nil
	maxChanges := 0
	if hasMaxChanges {
		maxChanges = *req.MaxChanges
	}

	bestState := make(map[string]float64)
	bestStation := make(map[string]models.ReachableStation)

	pq := &minHeap{}
	*pq = append(*pq, seeds...)
	heap.Init(pq)

	for pq.Len() > 0 {
		cur := heap.Pop(pq).(pqItem)
		if cur.cost+walkToStation > maxMinutes || (hasMaxChanges && cur.changes > maxChanges) {
			continue
		}

		stateKey := fmt.Sprintf("%s::%s::%d", cur.stationID, cur.lineID, cur.changes)
		if prev, exists := bestState[stateKey]; exists && prev < cur.cost {
			continue
		}
		bestState[stateKey] = cur.cost

		if st, exists := stationsByID[cur.stationID]; exists {
			totalWithWalk := cur.cost + walkToStation
			prev, seen := bestStation[st.ID]
			if !seen || totalWithWalk < prev.TotalMinutes || (totalWithWalk == prev.TotalMinutes && cur.changes < prev.Changes) {
				bestStation[st.ID] = models.ReachableStation{
					Station:        st,
					TotalMinutes:   totalWithWalk,
					TransitMinutes: cur.cost,
					Changes:        cur.changes,
					PathStationIDs: reverseStrings(cur.pathStationIDs),
					PathLineIDs:    reverseStrings(cur.pathLineIDs),
				}
			}
		}

		for _, ed := range adj[cur.stationID] {
			isChange := cur.lineID != "" && cur.lineID != ed.lineID
			nextChanges := cur.changes
			if isChange {
				nextChanges++
			}
			if hasMaxChanges && nextChanges > maxChanges {
				continue
			}

			nextCost := cur.cost + ed.minutes
			if isChange {
				nextCost += interchangePenalty
			}
			if nextCost+walkToStation > maxMinutes {
				continue
			}

			nextKey := fmt.Sprintf("%s::%s::%d", ed.to, ed.lineID, nextChanges)
			if known, exists := bestState[nextKey]; exists && known <= nextCost {
				continue
			}
			bestState[nextKey] = nextCost

			nextStations := make([]string, len(cur.pathStationIDs)+1)
			copy(nextStations, cur.pathStationIDs)
			nextStations[len(cur.pathStationIDs)] = ed.to

			nextLines := make([]string, len(cur.pathLineIDs)+1)
			copy(nextLines, cur.pathLineIDs)
			nextLines[len(cur.pathLineIDs)] = ed.lineID

			heap.Push(pq, pqItem{
				stationID:      ed.to,
				lineID:         ed.lineID,
				cost:           nextCost,
				changes:        nextChanges,
				pathStationIDs: nextStations,
				pathLineIDs:    nextLines,
			})
		}
	}

	reachable := make([]models.ReachableStation, 0, len(bestStation))
	for _, r := range bestStation {
		reachable = append(reachable, r)
	}
	sort.Slice(reachable, func(i, j int) bool {
		if reachable[i].TotalMinutes != reachable[j].TotalMinutes {
			return reachable[i].TotalMinutes < reachable[j].TotalMinutes
		}
		return reachable[i].Station.Name < reachable[j].Station.Name
	})

	e.mu.RLock()
	polyProvider := e.polygons
	e.mu.RUnlock()

	var bands models.GeoJSONFeatureCollection
	if polyProvider != nil {
		if streetBands, ok := buildStreetIsochroneBands(context.Background(), polyProvider, reachable, maxMinutes, maxWalkMinutes); ok {
			bands = streetBands
		}
	}
	if len(bands.Features) == 0 {
		bands = buildIsochroneBands(reachable, maxMinutes, walkSpeedKmh, maxWalkMinutes)
	}
	searchAreas := aggregateSearchAreas(reachable)

	return &models.IsochroneResponse{
		Destination:       dest,
		MaxMinutes:        maxMinutes,
		ReachableStations: reachable,
		IsochroneBands:    bands,
		SearchAreas:       searchAreas,
	}, nil
}

func reverseStrings(in []string) []string {
	out := make([]string, len(in))
	for i := range in {
		out[i] = in[len(in)-1-i]
	}
	return out
}

func haversineKm(lat1, lon1, lat2, lon2 float64) float64 {
	const earthRadiusKm = 6371.0
	dLat := (lat2 - lat1) * math.Pi / 180.0
	dLon := (lon2 - lon1) * math.Pi / 180.0
	a := math.Sin(dLat/2)*math.Sin(dLat/2) +
		math.Cos(lat1*math.Pi/180.0)*math.Cos(lat2*math.Pi/180.0)*math.Sin(dLon/2)*math.Sin(dLon/2)
	return 2 * earthRadiusKm * math.Atan2(math.Sqrt(a), math.Sqrt(1-a))
}

func aggregateSearchAreas(reachable []models.ReachableStation) models.SearchAreas {
	type agg struct {
		minMinutes float64
		count      int
	}
	codeMap := make(map[string]agg)
	areaMap := make(map[string]agg)

	for _, r := range reachable {
		if r.Station.OutwardCode != "" {
			prev, ok := codeMap[r.Station.OutwardCode]
			if !ok || r.TotalMinutes < prev.minMinutes {
				prev.minMinutes = r.TotalMinutes
			}
			prev.count++
			codeMap[r.Station.OutwardCode] = prev
		}
		areaKey := r.Station.Area
		if areaKey == "" {
			areaKey = "Zone " + r.Station.Zone
		}
		prev, ok := areaMap[areaKey]
		if !ok || r.TotalMinutes < prev.minMinutes {
			prev.minMinutes = r.TotalMinutes
		}
		prev.count++
		areaMap[areaKey] = prev
	}

	codes := make([]models.SearchAreaCount, 0, len(codeMap))
	for k, v := range codeMap {
		codes = append(codes, models.SearchAreaCount{
			Code:         k,
			MinMinutes:   v.minMinutes,
			StationCount: v.count,
		})
	}
	sort.Slice(codes, func(i, j int) bool {
		if codes[i].MinMinutes != codes[j].MinMinutes {
			return codes[i].MinMinutes < codes[j].MinMinutes
		}
		return codes[i].Code < codes[j].Code
	})

	areas := make([]models.SearchAreaCount, 0, len(areaMap))
	for k, v := range areaMap {
		areas = append(areas, models.SearchAreaCount{
			Name:         k,
			MinMinutes:   v.minMinutes,
			StationCount: v.count,
		})
	}
	sort.Slice(areas, func(i, j int) bool {
		if areas[i].MinMinutes != areas[j].MinMinutes {
			return areas[i].MinMinutes < areas[j].MinMinutes
		}
		return areas[i].Name < areas[j].Name
	})

	return models.SearchAreas{
		OutwardCodes: codes,
		Areas:        areas,
	}
}
