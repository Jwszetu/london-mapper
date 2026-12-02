package google

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"london-mapper/backend/internal/store"
)

// Routes API v2 endpoint (replaces legacy Directions API).
// Docs: https://developers.google.com/maps/documentation/routes/compute_route_directions?utm_campaign=gmp_git_agentskills_v1
const computeRoutesURL = "https://routes.googleapis.com/directions/v2:computeRoutes"

const computeRoutesFieldMask = "routes.duration,routes.distanceMeters,routes.legs.duration,routes.legs.distanceMeters,routes.legs.steps.staticDuration,routes.legs.steps.distanceMeters,routes.legs.steps.navigationInstruction,routes.legs.steps.travelMode,routes.legs.steps.transitDetails"

type RoutesClient struct {
	apiKey       string
	monthlyLimit int
	store        *store.Store
	httpClient   *http.Client
}

func NewRoutesClient(apiKey string, monthlyLimit int, st *store.Store) *RoutesClient {
	return &RoutesClient{
		apiKey:       strings.TrimSpace(apiKey),
		monthlyLimit: monthlyLimit,
		store:        st,
		httpClient:   &http.Client{Timeout: 15 * time.Second},
	}
}

func (c *RoutesClient) Enabled() bool {
	return c.apiKey != ""
}

type LatLng struct {
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
}

type Waypoint struct {
	Location *struct {
		LatLng LatLng `json:"latLng"`
	} `json:"location,omitempty"`
	Address string `json:"address,omitempty"`
}

func CoordWaypoint(lat, lon float64) Waypoint {
	return Waypoint{
		Location: &struct {
			LatLng LatLng `json:"latLng"`
		}{
			LatLng: LatLng{Latitude: lat, Longitude: lon},
		},
	}
}

func AddressWaypoint(addr string) Waypoint {
	return Waypoint{Address: strings.TrimSpace(addr)}
}

type DrilldownStep struct {
	Mode            string `json:"mode"`
	Instruction     string `json:"instruction"`
	DurationMinutes int    `json:"durationMinutes"`
	DistanceMeters  int    `json:"distanceMeters"`
	LineName        string `json:"lineName,omitempty"`
	LineColor       string `json:"lineColor,omitempty"`
	StopCount       int    `json:"stopCount,omitempty"`
}

type DrilldownResult struct {
	Provider        string              `json:"provider"`
	TotalMinutes    int                 `json:"totalMinutes"`
	DistanceMeters  int                 `json:"distanceMeters"`
	Steps           []DrilldownStep     `json:"steps"`
	Usage           *store.UsageSummary `json:"usage,omitempty"`
}

type computeRoutesRequest struct {
	Origin        Waypoint `json:"origin"`
	Destination   Waypoint `json:"destination"`
	TravelMode    string   `json:"travelMode"`
	ArrivalTime   string   `json:"arrivalTime,omitempty"`
	DepartureTime string   `json:"departureTime,omitempty"`
}

type computeRoutesResponse struct {
	Routes []struct {
		Duration       string `json:"duration"`
		DistanceMeters int    `json:"distanceMeters"`
		Legs           []struct {
			Duration       string `json:"duration"`
			DistanceMeters int    `json:"distanceMeters"`
			Steps          []struct {
				StaticDuration        string `json:"staticDuration"`
				DistanceMeters        int    `json:"distanceMeters"`
				TravelMode            string `json:"travelMode"`
				NavigationInstruction *struct {
					Instructions string `json:"instructions"`
				} `json:"navigationInstruction"`
				TransitDetails *struct {
					StopCount   int `json:"stopCount"`
					TransitLine *struct {
						Name      string `json:"name"`
						NameShort string `json:"nameShort"`
						Color     string `json:"color"`
					} `json:"transitLine"`
				} `json:"transitDetails"`
			} `json:"steps"`
		} `json:"legs"`
	} `json:"routes"`
}

// ComputeTransitRoute calls Google Routes API (v2) with quota enforcement via SQLite.
func (c *RoutesClient) ComputeTransitRoute(ctx context.Context, origin, destination Waypoint, timeIs, hhmm, dayType string) (*DrilldownResult, error) {
	if !c.Enabled() {
		return nil, fmt.Errorf("GOOGLE_MAPS_API_KEY is not configured")
	}

	usage, err := c.store.CheckAndReserveQuota("routes_compute_transit", 1, c.monthlyLimit)
	if err != nil {
		return nil, err
	}

	payload := computeRoutesRequest{
		Origin:      origin,
		Destination: destination,
		TravelMode:  "TRANSIT",
	}
	if ts := buildTargetRFC3339(hhmm, dayType); ts != "" {
		if timeIs == "Departing" {
			payload.DepartureTime = ts
		} else {
			payload.ArrivalTime = ts
		}
	}
	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, computeRoutesURL, bytes.NewReader(bodyBytes))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Goog-Api-Key", c.apiKey)
	req.Header.Set("X-Goog-FieldMask", computeRoutesFieldMask)

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("Google Routes API returned %d: %s", resp.StatusCode, strings.TrimSpace(string(respBytes)))
	}

	var parsed computeRoutesResponse
	if err := json.Unmarshal(respBytes, &parsed); err != nil {
		return nil, fmt.Errorf("decode Google Routes response: %w", err)
	}
	if len(parsed.Routes) == 0 {
		return nil, fmt.Errorf("no transit routes returned by Google Routes API")
	}

	route := parsed.Routes[0]
	steps := make([]DrilldownStep, 0)
	for _, leg := range route.Legs {
		for _, st := range leg.Steps {
			instr := ""
			if st.NavigationInstruction != nil {
				instr = st.NavigationInstruction.Instructions
			}
			ds := DrilldownStep{
				Mode:            strings.ToLower(st.TravelMode),
				Instruction:     instr,
				DurationMinutes: parseDurationMinutes(st.StaticDuration),
				DistanceMeters:  st.DistanceMeters,
			}
			if st.TransitDetails != nil {
				ds.StopCount = st.TransitDetails.StopCount
				if st.TransitDetails.TransitLine != nil {
					if st.TransitDetails.TransitLine.NameShort != "" {
						ds.LineName = st.TransitDetails.TransitLine.NameShort
					} else {
						ds.LineName = st.TransitDetails.TransitLine.Name
					}
					ds.LineColor = st.TransitDetails.TransitLine.Color
				}
			}
			if ds.Instruction == "" && ds.LineName != "" {
				ds.Instruction = "Take " + ds.LineName
			}
			steps = append(steps, ds)
		}
	}

	return &DrilldownResult{
		Provider:       "google-routes",
		TotalMinutes:   parseDurationMinutes(route.Duration),
		DistanceMeters: route.DistanceMeters,
		Steps:          steps,
		Usage:          &usage,
	}, nil
}

func parseDurationMinutes(raw string) int {
	raw = strings.TrimSuffix(strings.TrimSpace(raw), "s")
	secs, err := strconv.ParseFloat(raw, 64)
	if err != nil || secs <= 0 {
		return 0
	}
	return int(math.Round(secs / 60.0))
}

func buildTargetRFC3339(hhmm, dayType string) string {
	clean := strings.ReplaceAll(strings.TrimSpace(hhmm), ":", "")
	if len(clean) != 4 {
		return ""
	}
	h, err1 := strconv.Atoi(clean[:2])
	m, err2 := strconv.Atoi(clean[2:])
	if err1 != nil || err2 != nil || h < 0 || h > 23 || m < 0 || m > 59 {
		return ""
	}
	loc, err := time.LoadLocation("Europe/London")
	if err != nil {
		loc = time.UTC
	}
	t := time.Now().In(loc).AddDate(0, 0, 1)
	if strings.EqualFold(dayType, "weekend") {
		for t.Weekday() != time.Saturday && t.Weekday() != time.Sunday {
			t = t.AddDate(0, 0, 1)
		}
	} else {
		for t.Weekday() == time.Saturday || t.Weekday() == time.Sunday {
			t = t.AddDate(0, 0, 1)
		}
	}
	target := time.Date(t.Year(), t.Month(), t.Day(), h, m, 0, 0, loc)
	return target.UTC().Format(time.RFC3339)
}
