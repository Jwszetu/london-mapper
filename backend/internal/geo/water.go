package geo

import (
	_ "embed"
	"encoding/json"
	"math"
)

// london-water.geojson is built by backend/scripts/extract_water.py from the
// Valhalla Greater London OSM extract. It holds rivers, docks, basins, canals,
// and buffered open waterways used only to keep map pins off water.
//
//go:embed london-water.geojson
var waterGeoJSON []byte

const (
	metersPerDegLat = 111_320
	minShiftM       = 60
	shiftSpanM      = 80 // pins land 60–140m from the stored coordinate
)

type waterPoly struct {
	minLon, minLat, maxLon, maxLat float64
	xs, ys                         []float64
}

type waterGrid struct {
	originLon, originLat float64
	cell                 float64
	cols, rows           int
	buckets              [][]int
	polys                []waterPoly
}

var waters *waterGrid

func init() {
	waters = mustLoadWater(waterGeoJSON)
}

type featureCollection struct {
	Features []struct {
		Geometry struct {
			Type        string        `json:"type"`
			Coordinates [][][]float64 `json:"coordinates"`
		} `json:"geometry"`
	} `json:"features"`
}

func mustLoadWater(raw []byte) *waterGrid {
	var fc featureCollection
	if err := json.Unmarshal(raw, &fc); err != nil {
		panic("london water: " + err.Error())
	}
	polys := make([]waterPoly, 0, len(fc.Features))
	minLon, minLat := math.Inf(1), math.Inf(1)
	maxLon, maxLat := math.Inf(-1), math.Inf(-1)
	for _, f := range fc.Features {
		if f.Geometry.Type != "Polygon" || len(f.Geometry.Coordinates) == 0 {
			continue
		}
		ring := f.Geometry.Coordinates[0]
		if len(ring) < 4 {
			continue
		}
		p := waterPoly{xs: make([]float64, len(ring)), ys: make([]float64, len(ring))}
		p.minLon, p.minLat = math.Inf(1), math.Inf(1)
		p.maxLon, p.maxLat = math.Inf(-1), math.Inf(-1)
		for i, pt := range ring {
			if len(pt) < 2 {
				continue
			}
			p.xs[i], p.ys[i] = pt[0], pt[1]
			if pt[0] < p.minLon {
				p.minLon = pt[0]
			}
			if pt[0] > p.maxLon {
				p.maxLon = pt[0]
			}
			if pt[1] < p.minLat {
				p.minLat = pt[1]
			}
			if pt[1] > p.maxLat {
				p.maxLat = pt[1]
			}
		}
		polys = append(polys, p)
		if p.minLon < minLon {
			minLon = p.minLon
		}
		if p.minLat < minLat {
			minLat = p.minLat
		}
		if p.maxLon > maxLon {
			maxLon = p.maxLon
		}
		if p.maxLat > maxLat {
			maxLat = p.maxLat
		}
	}
	const cell = 0.015
	cols := int((maxLon-minLon)/cell) + 1
	rows := int((maxLat-minLat)/cell) + 1
	g := &waterGrid{
		originLon: minLon,
		originLat: minLat,
		cell:      cell,
		cols:      cols,
		rows:      rows,
		buckets:   make([][]int, cols*rows),
		polys:     polys,
	}
	for id, p := range polys {
		c0 := clamp(int((p.minLon-minLon)/cell), 0, cols-1)
		c1 := clamp(int((p.maxLon-minLon)/cell), 0, cols-1)
		r0 := clamp(int((p.minLat-minLat)/cell), 0, rows-1)
		r1 := clamp(int((p.maxLat-minLat)/cell), 0, rows-1)
		for r := r0; r <= r1; r++ {
			for c := c0; c <= c1; c++ {
				g.buckets[r*cols+c] = append(g.buckets[r*cols+c], id)
			}
		}
	}
	return g
}

func clamp(v, lo, hi int) int {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

// ContainsWater reports whether the coordinate sits inside an exclusion polygon.
func ContainsWater(lon, lat float64) bool {
	return waters.contains(lon, lat)
}

func (g *waterGrid) contains(lon, lat float64) bool {
	c := int((lon - g.originLon) / g.cell)
	r := int((lat - g.originLat) / g.cell)
	if c < 0 || r < 0 || c >= g.cols || r >= g.rows {
		return false
	}
	for _, id := range g.buckets[r*g.cols+c] {
		p := &g.polys[id]
		if lon < p.minLon || lon > p.maxLon || lat < p.minLat || lat > p.maxLat {
			continue
		}
		if pointInRing(p.xs, p.ys, lon, lat) {
			return true
		}
	}
	return false
}

func pointInRing(xs, ys []float64, lon, lat float64) bool {
	n := len(xs)
	if n < 3 || n != len(ys) {
		return false
	}
	if xs[0] == xs[n-1] && ys[0] == ys[n-1] {
		n--
	}
	inside := false
	j := n - 1
	for i := 0; i < n; i++ {
		yi, yj := ys[i], ys[j]
		if (yi > lat) != (yj > lat) {
			xi, xj := xs[i], xs[j]
			if lon < (xj-xi)*(lat-yi)/(yj-yi)+xi {
				inside = !inside
			}
		}
		j = i
	}
	return inside
}

// PlacePin returns a stable display coordinate 60–140m from the stored point.
// The stored lat/lon is left unchanged for commute matching. Offsets that would
// land in water, or cross water to the other bank, are rejected.
func PlacePin(id string, lon, lat float64) (float64, float64) {
	if !waters.contains(lon, lat) {
		h := hashString(id)
		dist := minShiftM + float64(h%uint32(shiftSpanM+1))
		base := float64((h>>8)%360) * math.Pi / 180
		for i := 0; i < 8; i++ {
			angle := base + float64(i)*math.Pi/4
			clon, clat := moveMeters(lon, lat, math.Cos(angle)*dist, math.Sin(angle)*dist)
			if segmentDry(lon, lat, clon, clat) {
				return clon, clat
			}
		}
		return lon, lat
	}

	h := hashString(id)
	base := float64((h>>8)%360) * math.Pi / 180
	for step := 1; step <= 12; step++ {
		dist := float64(step) * 40
		for i := 0; i < 16; i++ {
			angle := base + float64(i)*math.Pi/8
			clon, clat := moveMeters(lon, lat, math.Cos(angle)*dist, math.Sin(angle)*dist)
			if !waters.contains(clon, clat) {
				return clon, clat
			}
		}
	}
	return lon, lat
}

func segmentDry(lon, lat, clon, clat float64) bool {
	if waters.contains(clon, clat) {
		return false
	}
	for _, t := range []float64{1.0 / 3, 0.5, 2.0 / 3} {
		if waters.contains(lon+(clon-lon)*t, lat+(clat-lat)*t) {
			return false
		}
	}
	return true
}

func hashString(value string) uint32 {
	h := uint32(2166136261)
	for i := 0; i < len(value); i++ {
		h ^= uint32(value[i])
		h *= 16777619
	}
	return h
}

func moveMeters(lon, lat, eastM, northM float64) (float64, float64) {
	kx := metersPerDegLat * math.Cos(lat*math.Pi/180)
	return lon + eastM/kx, lat + northM/metersPerDegLat
}
