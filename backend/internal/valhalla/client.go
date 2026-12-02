package valhalla

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"strings"
	"sync"
	"time"

	"london-mapper/backend/internal/models"
	"london-mapper/backend/internal/store"
)

type Client struct {
	baseURL    string
	store      *store.Store
	httpClient *http.Client

	healthMu      sync.RWMutex
	lastHealthy   bool
	lastCheckedAt time.Time
}

func NewClient(baseURL string, st *store.Store) *Client {
	return &Client{
		baseURL: strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		store:   st,
		httpClient: &http.Client{
			Timeout: 6 * time.Second,
		},
	}
}

func (c *Client) Enabled() bool {
	return c.baseURL != ""
}

func (c *Client) Healthy(ctx context.Context) bool {
	if !c.Enabled() {
		return false
	}

	c.healthMu.RLock()
	if time.Since(c.lastCheckedAt) < 15*time.Second {
		ok := c.lastHealthy
		c.healthMu.RUnlock()
		return ok
	}
	c.healthMu.RUnlock()

	checkCtx, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
	defer cancel()

	req, err := http.NewRequestWithContext(checkCtx, http.MethodGet, c.baseURL+"/status", nil)
	if err != nil {
		return false
	}
	resp, err := c.httpClient.Do(req)
	ok := err == nil && resp != nil && resp.StatusCode >= 200 && resp.StatusCode < 300
	if resp != nil {
		_ = resp.Body.Close()
	}

	c.healthMu.Lock()
	c.lastHealthy = ok
	c.lastCheckedAt = time.Now()
	c.healthMu.Unlock()
	return ok
}

type isochroneReq struct {
	Locations []struct {
		Lat float64 `json:"lat"`
		Lon float64 `json:"lon"`
	} `json:"locations"`
	Costing    string `json:"costing"`
	Contours   []struct {
		Time int `json:"time"`
	} `json:"contours"`
	Polygons   bool    `json:"polygons"`
	Denoise    float64 `json:"denoise"`
	Generalize float64 `json:"generalize"`
}

type isochroneResp struct {
	Features []struct {
		Properties struct {
			Contour float64 `json:"contour"`
		} `json:"properties"`
		Geometry struct {
			Type        string          `json:"type"`
			Coordinates json.RawMessage `json:"coordinates"`
		} `json:"geometry"`
	} `json:"features"`
}

// QuantizeMinutes snaps a walk budget to 5, 10, or 15 minutes for high SQLite cache hit rates.
func QuantizeMinutes(minutes float64) int {
	switch {
	case minutes <= 6.5:
		return 5
	case minutes <= 11.5:
		return 10
	default:
		return 15
	}
}

// GetStationWalkingPolygons returns street-network walking polygons for a station,
// reading from SQLite first and querying local Valhalla (5/10/15m in one call) on cache miss.
func (c *Client) GetStationWalkingPolygons(ctx context.Context, st models.Station, walkMinutes float64) ([][][][2]float64, bool) {
	bucket := QuantizeMinutes(walkMinutes)

	if c.store != nil {
		if raw, ok, err := c.store.GetStationIsochrone(st.ID, "pedestrian", bucket); err == nil && ok {
			var polys [][][][2]float64
			if err := json.Unmarshal([]byte(raw), &polys); err == nil && len(polys) > 0 {
				return polys, true
			}
		}
	}

	if !c.Healthy(ctx) {
		return nil, false
	}

	reqBody := isochroneReq{
		Locations: []struct {
			Lat float64 `json:"lat"`
			Lon float64 `json:"lon"`
		}{{Lat: st.Lat, Lon: st.Lon}},
		Costing: "pedestrian",
		Contours: []struct {
			Time int `json:"time"`
		}{{Time: 5}, {Time: 10}, {Time: 15}},
		Polygons:   true,
		Denoise:    0.3,
		Generalize: 25,
	}

	payload, err := json.Marshal(reqBody)
	if err != nil {
		return nil, false
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+"/isochrone", bytes.NewReader(payload))
	if err != nil {
		return nil, false
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, false
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(resp.Body)
	if err != nil || resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, false
	}

	var parsed isochroneResp
	if err := json.Unmarshal(body, &parsed); err != nil {
		return nil, false
	}

	var matched [][][][2]float64
	for _, feat := range parsed.Features {
		mins := int(math.Round(feat.Properties.Contour))
		polys, err := parsePolygons(feat.Geometry.Type, feat.Geometry.Coordinates)
		if err != nil || len(polys) == 0 {
			continue
		}
		if c.store != nil {
			if encoded, err := json.Marshal(polys); err == nil {
				_ = c.store.SaveStationIsochrone(st.ID, "pedestrian", mins, string(encoded))
			}
		}
		if mins == bucket {
			matched = polys
		}
	}

	if len(matched) == 0 {
		return nil, false
	}
	return matched, true
}

// GetPedestrianWalkMinutes computes real OSM street walking time between two coordinates via Valhalla /route.
func (c *Client) GetPedestrianWalkMinutes(ctx context.Context, fromLat, fromLon, toLat, toLon float64) (float64, bool) {
	if !c.Healthy(ctx) {
		return 0, false
	}
	reqBody := map[string]any{
		"locations": []map[string]float64{
			{"lat": fromLat, "lon": fromLon},
			{"lat": toLat, "lon": toLon},
		},
		"costing": "pedestrian",
	}
	payload, err := json.Marshal(reqBody)
	if err != nil {
		return 0, false
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+"/route", bytes.NewReader(payload))
	if err != nil {
		return 0, false
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return 0, false
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return 0, false
	}
	var parsed struct {
		Trip struct {
			Summary struct {
				Time float64 `json:"time"` // seconds
			} `json:"summary"`
		} `json:"trip"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil || parsed.Trip.Summary.Time <= 0 {
		return 0, false
	}
	return math.Round((parsed.Trip.Summary.Time/60.0)*10) / 10, true
}

func parsePolygons(geomType string, raw json.RawMessage) ([][][][2]float64, error) {
	switch geomType {
	case "Polygon":
		var poly [][][2]float64
		if err := json.Unmarshal(raw, &poly); err != nil {
			return nil, err
		}
		return [][][][2]float64{poly}, nil
	case "MultiPolygon":
		var multi [][][][2]float64
		if err := json.Unmarshal(raw, &multi); err != nil {
			return nil, err
		}
		return multi, nil
	default:
		return nil, fmt.Errorf("unsupported geometry type: %s", geomType)
	}
}
