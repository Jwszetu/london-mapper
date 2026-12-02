package router

import (
	"context"
	"fmt"
	"math"
	"sync"

	"london-mapper/backend/internal/models"
)

func buildStreetIsochroneBands(
	ctx context.Context,
	provider StreetPolygonProvider,
	reachable []models.ReachableStation,
	maxMinutes float64,
	maxWalkMinutes float64,
) (models.GeoJSONFeatureCollection, bool) {
	fc := models.GeoJSONFeatureCollection{
		Type:     "FeatureCollection",
		Features: []models.GeoJSONFeature{},
	}
	if len(reachable) == 0 {
		return fc, false
	}

	// Pre-fetch / resolve street polygons concurrently for reachable stations (bounded to 8 workers)
	bands := buildBandThresholds(maxMinutes)

	// Quick probe on destination station so we immediately fall back if Valhalla is offline & uncached
	if _, ok := provider.GetStationWalkingPolygons(ctx, reachable[0].Station, 10); !ok {
		return fc, false
	}

	var mu sync.Mutex
	polyCache := make(map[string][][][][2]float64)
	sem := make(chan struct{}, 8)
	var wg sync.WaitGroup

	// Fetch street polygons for all (station, band) pairs
	for i := len(bands) - 1; i >= 0; i-- {
		b := bands[i]
		for _, r := range reachable {
			if r.TotalMinutes > b.max {
				continue
			}
			rem := math.Min(maxWalkMinutes, math.Max(5, b.max-r.TotalMinutes))
			bucketKey := fmt.Sprintf("%s::%.0f", r.Station.ID, math.Round(rem/5.0)*5.0)
			mu.Lock()
			_, seen := polyCache[bucketKey]
			if !seen {
				polyCache[bucketKey] = nil
			}
			mu.Unlock()
			if seen {
				continue
			}

			wg.Add(1)
			go func(st models.Station, walkMins float64, key string) {
				defer wg.Done()
				sem <- struct{}{}
				defer func() { <-sem }()
				if polys, ok := provider.GetStationWalkingPolygons(ctx, st, walkMins); ok {
					mu.Lock()
					polyCache[key] = polys
					mu.Unlock()
				}
			}(r.Station, rem, bucketKey)
		}
	}
	wg.Wait()

	for i := len(bands) - 1; i >= 0; i-- {
		b := bands[i]
		var bandPolys [][][][2]float64
		for _, r := range reachable {
			if r.TotalMinutes > b.max {
				continue
			}
			rem := math.Min(maxWalkMinutes, math.Max(5, b.max-r.TotalMinutes))
			bucketKey := fmt.Sprintf("%s::%.0f", r.Station.ID, math.Round(rem/5.0)*5.0)
			if polys := polyCache[bucketKey]; len(polys) > 0 {
				bandPolys = append(bandPolys, polys...)
			}
		}
		if len(bandPolys) == 0 {
			continue
		}
		fc.Features = append(fc.Features, models.GeoJSONFeature{
			Type: "Feature",
			Geometry: models.GeoJSONGeometry{
				Type:        "MultiPolygon",
				Coordinates: bandPolys,
			},
			Properties: models.IsochroneBandProperties{
				MinMinutes: b.min,
				MaxMinutes: b.max,
				BandIndex:  i,
				Label:      fmt.Sprintf("%.0f–%.0f min", b.min, b.max),
			},
		})
	}

	return fc, len(fc.Features) > 0
}

type bandRange struct {
	min float64
	max float64
}

func buildBandThresholds(maxMinutes float64) []bandRange {
	const step = 10.0
	var thresholds []float64
	for t := step; t < maxMinutes; t += step {
		thresholds = append(thresholds, t)
	}
	thresholds = append(thresholds, maxMinutes)

	out := make([]bandRange, len(thresholds))
	for i, mx := range thresholds {
		mn := 0.0
		if i > 0 {
			mn = thresholds[i-1]
		}
		out[i] = bandRange{min: mn, max: mx}
	}
	return out
}

// buildIsochroneBands computes a travel-time scalar field around reachable stations
// and extracts closed GeoJSON MultiPolygon contours using marching squares.
func buildIsochroneBands(
	reachable []models.ReachableStation,
	maxMinutes float64,
	walkSpeedKmh float64,
	maxWalkMinutes float64,
) models.GeoJSONFeatureCollection {
	fc := models.GeoJSONFeatureCollection{
		Type:     "FeatureCollection",
		Features: []models.GeoJSONFeature{},
	}
	if len(reachable) == 0 {
		return fc
	}

	walkKmPerMin := walkSpeedKmh / 60.0
	maxWalkKm := maxWalkMinutes * walkKmPerMin
	if maxWalkKm < 0.3 {
		maxWalkKm = 0.3
	}

	// Bounding box around reachable stations + walking padding
	minLat, maxLat := reachable[0].Station.Lat, reachable[0].Station.Lat
	minLon, maxLon := reachable[0].Station.Lon, reachable[0].Station.Lon
	for _, r := range reachable[1:] {
		if r.Station.Lat < minLat {
			minLat = r.Station.Lat
		}
		if r.Station.Lat > maxLat {
			maxLat = r.Station.Lat
		}
		if r.Station.Lon < minLon {
			minLon = r.Station.Lon
		}
		if r.Station.Lon > maxLon {
			maxLon = r.Station.Lon
		}
	}

	padLat := maxWalkKm/111.0 + 0.015
	padLon := maxWalkKm/(111.0*math.Cos(minLat*math.Pi/180.0)) + 0.02
	minLat -= padLat
	maxLat += padLat
	minLon -= padLon
	maxLon += padLon

	const rows = 140
	const cols = 170
	dLat := (maxLat - minLat) / float64(rows-1)
	dLon := (maxLon - minLon) / float64(cols-1)

	// Padded scalar grid (+1 border of +Inf so all contours close cleanly)
	pRows := rows + 2
	pCols := cols + 2
	grid := make([][]float64, pRows)
	for r := 0; r < pRows; r++ {
		grid[r] = make([]float64, pCols)
		for c := 0; c < pCols; c++ {
			grid[r][c] = math.Inf(1)
		}
	}

	cosLat := math.Cos(((minLat + maxLat) / 2.0) * math.Pi / 180.0)
	for _, st := range reachable {
		stLat := st.Station.Lat
		stLon := st.Station.Lon
		// Minimum ~240m radius so every reachable station is visible even at exact maxMinutes
		remWalk := math.Min(maxWalkMinutes, math.Max(0, maxMinutes-st.TotalMinutes))
		radiusKm := math.Max(0.24, remWalk*walkKmPerMin)

		rMin := int(math.Floor(((stLat - radiusKm/111.0) - minLat) / dLat))
		rMax := int(math.Ceil(((stLat + radiusKm/111.0) - minLat) / dLat))
		cMin := int(math.Floor(((stLon - radiusKm/(111.0*cosLat)) - minLon) / dLon))
		cMax := int(math.Ceil(((stLon + radiusKm/(111.0*cosLat)) - minLon) / dLon))

		if rMin < 0 {
			rMin = 0
		}
		if rMax >= rows {
			rMax = rows - 1
		}
		if cMin < 0 {
			cMin = 0
		}
		if cMax >= cols {
			cMax = cols - 1
		}

		for r := rMin; r <= rMax; r++ {
			lat := minLat + float64(r)*dLat
			dyKm := (lat - stLat) * 111.0
			for c := cMin; c <= cMax; c++ {
				lon := minLon + float64(c)*dLon
				dxKm := (lon - stLon) * 111.0 * cosLat
				distKm := math.Hypot(dxKm, dyKm)
				if distKm > radiusKm {
					continue
				}
				walkMins := distKm / walkKmPerMin
				if walkMins > maxWalkMinutes {
					continue
				}
				total := st.TotalMinutes + walkMins
				if distKm <= 0.24 && total > st.TotalMinutes {
					// Ensure minimum visible hub halo at station's arrival time
					total = st.TotalMinutes
				}
				if total < grid[r+1][c+1] {
					grid[r+1][c+1] = total
				}
			}
		}
	}

	bands := buildBandThresholds(maxMinutes)
	for i := len(bands) - 1; i >= 0; i-- {
		b := bands[i]
		polys := extractContours(grid, pRows, pCols, minLat-dLat, minLon-dLon, dLat, dLon, b.max)
		if len(polys) == 0 {
			continue
		}
		fc.Features = append(fc.Features, models.GeoJSONFeature{
			Type: "Feature",
			Geometry: models.GeoJSONGeometry{
				Type:        "MultiPolygon",
				Coordinates: polys,
			},
			Properties: models.IsochroneBandProperties{
				MinMinutes: b.min,
				MaxMinutes: b.max,
				BandIndex:  i,
				Label:      fmt.Sprintf("%.0f–%.0f min", b.min, b.max),
			},
		})
	}

	return fc
}

type edgeKey struct {
	r2 int
	c2 int
}

type contourSegment struct {
	from edgeKey
	to   edgeKey
}

func extractContours(
	grid [][]float64,
	pRows, pCols int,
	originLat, originLon, dLat, dLon float64,
	threshold float64,
) [][][][2]float64 {
	adj := make(map[edgeKey][]edgeKey)
	coords := make(map[edgeKey][2]float64)

	interp := func(v1, v2 float64) float64 {
		if math.IsInf(v1, 1) && math.IsInf(v2, 1) {
			return 0.5
		}
		if math.IsInf(v1, 1) {
			return 0.85
		}
		if math.IsInf(v2, 1) {
			return 0.15
		}
		diff := v2 - v1
		if math.Abs(diff) < 1e-9 {
			return 0.5
		}
		t := (threshold - v1) / diff
		if t < 0.05 {
			return 0.05
		}
		if t > 0.95 {
			return 0.95
		}
		return t
	}

	addSeg := func(a, b edgeKey, pa, pb [2]float64) {
		adj[a] = append(adj[a], b)
		coords[a] = pa
		coords[b] = pb
	}

	for r := 0; r < pRows-1; r++ {
		for c := 0; c < pCols-1; c++ {
			vTL := grid[r][c]
			vTR := grid[r][c+1]
			vBR := grid[r+1][c+1]
			vBL := grid[r+1][c]

			var mask int
			if vTL <= threshold {
				mask |= 8
			}
			if vTR <= threshold {
				mask |= 4
			}
			if vBR <= threshold {
				mask |= 2
			}
			if vBL <= threshold {
				mask |= 1
			}
			if mask == 0 || mask == 15 {
				continue
			}

			topKey := edgeKey{r2: 2 * r, c2: 2*c + 1}
			rightKey := edgeKey{r2: 2*r + 1, c2: 2 * (c + 1)}
			bottomKey := edgeKey{r2: 2 * (r + 1), c2: 2*c + 1}
			leftKey := edgeKey{r2: 2*r + 1, c2: 2 * c}

			topPt := [2]float64{originLon + (float64(c)+interp(vTL, vTR))*dLon, originLat + float64(r)*dLat}
			rightPt := [2]float64{originLon + float64(c+1)*dLon, originLat + (float64(r)+interp(vTR, vBR))*dLat}
			bottomPt := [2]float64{originLon + (float64(c)+interp(vBL, vBR))*dLon, originLat + float64(r+1)*dLat}
			leftPt := [2]float64{originLon + float64(c)*dLon, originLat + (float64(r)+interp(vTL, vBL))*dLat}

			var segs []contourSegment
			pts := map[edgeKey][2]float64{
				topKey:    topPt,
				rightKey:  rightPt,
				bottomKey: bottomPt,
				leftKey:   leftPt,
			}

			switch mask {
			case 1:
				segs = []contourSegment{{leftKey, bottomKey}}
			case 2:
				segs = []contourSegment{{bottomKey, rightKey}}
			case 3:
				segs = []contourSegment{{leftKey, rightKey}}
			case 4:
				segs = []contourSegment{{rightKey, topKey}}
			case 5:
				segs = []contourSegment{{leftKey, topKey}, {bottomKey, rightKey}}
			case 6:
				segs = []contourSegment{{bottomKey, topKey}}
			case 7:
				segs = []contourSegment{{leftKey, topKey}}
			case 8:
				segs = []contourSegment{{topKey, leftKey}}
			case 9:
				segs = []contourSegment{{topKey, bottomKey}}
			case 10:
				segs = []contourSegment{{topKey, rightKey}, {leftKey, bottomKey}}
			case 11:
				segs = []contourSegment{{topKey, rightKey}}
			case 12:
				segs = []contourSegment{{rightKey, leftKey}}
			case 13:
				segs = []contourSegment{{rightKey, bottomKey}}
			case 14:
				segs = []contourSegment{{bottomKey, leftKey}}
			}

			for _, s := range segs {
				addSeg(s.from, s.to, pts[s.from], pts[s.to])
			}
		}
	}

	var polygons [][][][2]float64
	visited := make(map[edgeKey]bool)

	for start := range adj {
		if visited[start] {
			continue
		}
		var ring [][2]float64
		curr := start
		closed := false
		for steps := 0; steps < len(adj)+2; steps++ {
			visited[curr] = true
			ring = append(ring, coords[curr])
			nexts := adj[curr]
			if len(nexts) == 0 {
				break
			}
			var next edgeKey
			found := false
			for _, cand := range nexts {
				if cand == start && len(ring) >= 3 {
					closed = true
					break
				}
				if !visited[cand] {
					next = cand
					found = true
					break
				}
			}
			if closed {
				ring = append(ring, coords[start])
				break
			}
			if !found {
				break
			}
			curr = next
		}

		if closed && len(ring) >= 4 {
			polygons = append(polygons, [][][2]float64{ring})
		}
	}

	return polygons
}
