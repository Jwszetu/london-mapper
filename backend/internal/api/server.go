package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"london-mapper/backend/internal/config"
	"london-mapper/backend/internal/geocode"
	"london-mapper/backend/internal/google"
	"london-mapper/backend/internal/models"
	"london-mapper/backend/internal/router"
	"london-mapper/backend/internal/store"
	"london-mapper/backend/internal/tfl"
	"london-mapper/backend/internal/valhalla"
)

type journeyCacheEntry struct {
	data      json.RawMessage
	expiresAt time.Time
}

type Server struct {
	cfg          config.Config
	engine       *router.Engine
	tflClient    *tfl.Client
	googleRoutes *google.RoutesClient
	valhalla     *valhalla.Client
	geocoder     *geocode.Client
	store        *store.Store
	journeyMu    sync.RWMutex
	journeyCache map[string]journeyCacheEntry
}

func NewServer(
	cfg config.Config,
	engine *router.Engine,
	tflClient *tfl.Client,
	googleRoutes *google.RoutesClient,
	valhallaClient *valhalla.Client,
	st *store.Store,
) *Server {
	return &Server{
		cfg:          cfg,
		engine:       engine,
		tflClient:    tflClient,
		googleRoutes: googleRoutes,
		valhalla:     valhallaClient,
		geocoder:     geocode.NewClient(),
		store:        st,
		journeyCache: make(map[string]journeyCacheEntry),
	}
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("GET /api/network", s.handleNetwork)
	mux.HandleFunc("GET /api/stations/search", s.handleSearchStations)
	mux.HandleFunc("GET /api/geocode", s.handleGeocode)
	mux.HandleFunc("GET /api/isochrone", s.handleIsochrone)
	mux.HandleFunc("GET /api/journey", s.handleJourney)
	mux.HandleFunc("POST /api/network/refresh", s.handleRefresh)
	mux.HandleFunc("GET /api/usage", s.handleUsage)
	mux.HandleFunc("POST /api/drilldown", s.handleDrilldown)
	mux.HandleFunc("GET /api/shortlist", s.handleListShortlist)
	mux.HandleFunc("POST /api/shortlist", s.handleAddShortlist)
	mux.HandleFunc("DELETE /api/shortlist/{stationId}", s.handleDeleteShortlist)
	return withCORS(mux)
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	snap := s.engine.Snapshot()
	valhallaOK := s.valhalla != nil && s.valhalla.Healthy(r.Context())
	writeJSON(w, http.StatusOK, map[string]any{
		"status":                 "ok",
		"hasTflKey":              s.cfg.TflAppKey != "",
		"hasGoogleKey":           s.googleRoutes != nil && s.googleRoutes.Enabled(),
		"valhallaHealthy":        valhallaOK,
		"cachedStreetIsochrones": s.store.CountCachedIsochrones(),
		"lineCount":              len(snap.Lines),
		"stationCount":           len(snap.Stations),
		"segmentCount":           len(snap.Segments),
		"fetchedAt":              snap.FetchedAt,
		"source":                 snap.Source,
	})
}

func (s *Server) handleNetwork(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.engine.Snapshot())
}

func (s *Server) handleSearchStations(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query().Get("q")
	limit := 12
	if raw := r.URL.Query().Get("limit"); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 {
			limit = parsed
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"stations": s.engine.SearchStations(q, limit),
	})
}

func (s *Server) handleGeocode(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query().Get("q")
	results, err := s.geocoder.Search(r.Context(), q, 6)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"results": results})
}

func (s *Server) handleIsochrone(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	dest := q.Get("destination")
	latRaw := q.Get("lat")
	lonRaw := q.Get("lon")

	maxMinutes := 30.0
	if raw := q.Get("maxMinutes"); raw != "" {
		if parsed, err := strconv.ParseFloat(raw, 64); err == nil && parsed > 0 {
			maxMinutes = parsed
		}
	}

	var maxChanges *int
	if raw := q.Get("maxChanges"); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed >= 0 {
			maxChanges = &parsed
		}
	}

	var walkToStation *float64
	if raw := q.Get("walkToStationMinutes"); raw != "" {
		if parsed, err := strconv.ParseFloat(raw, 64); err == nil && parsed >= 0 {
			walkToStation = &parsed
		}
	}

	// Adjust interchange wait penalty slightly for off-peak/weekend or late-night headways
	interchangePenalty := computeInterchangePenalty(q.Get("time"), q.Get("dayType"))

	req := models.IsochroneRequest{
		DestinationStationID:      dest,
		MaxMinutes:                maxMinutes,
		MaxChanges:                maxChanges,
		WalkToStationMinutes:      walkToStation,
		InterchangePenaltyMinutes: interchangePenalty,
	}

	if latRaw != "" && lonRaw != "" {
		lat, err1 := strconv.ParseFloat(latRaw, 64)
		lon, err2 := strconv.ParseFloat(lonRaw, 64)
		if err1 != nil || err2 != nil {
			writeError(w, http.StatusBadRequest, "invalid lat/lon query parameters")
			return
		}
		label := q.Get("label")
		if label == "" {
			label = fmt.Sprintf("%.4f, %.4f", lat, lon)
		}
		res, err := s.engine.ComputeReverseReachabilityFromPoint(r.Context(), label, lat, lon, req)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, res)
		return
	}

	if dest == "" {
		writeError(w, http.StatusBadRequest, "missing required query parameter: destination or lat/lon")
		return
	}

	res, err := s.engine.ComputeReverseReachability(req)
	if err != nil {
		writeError(w, http.StatusNotFound, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleUsage(w http.ResponseWriter, r *http.Request) {
	summary, err := s.store.GetUsageSummary(s.cfg.GoogleMonthlyQuotaLimit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	valhallaOK := s.valhalla != nil && s.valhalla.Healthy(r.Context())
	writeJSON(w, http.StatusOK, map[string]any{
		"hasGoogleKey":           s.googleRoutes != nil && s.googleRoutes.Enabled(),
		"valhallaHealthy":        valhallaOK,
		"cachedStreetIsochrones": s.store.CountCachedIsochrones(),
		"month":                  summary.Month,
		"used":                   summary.Used,
		"limit":                  summary.Limit,
		"remaining":              summary.Remaining,
		"bySku":                  summary.BySKU,
	})
}

type drilldownRequest struct {
	StationID            string   `json:"stationId"`
	DestinationStationID string   `json:"destinationStationId"`
	DestLat              *float64 `json:"destLat,omitempty"`
	DestLon              *float64 `json:"destLon,omitempty"`
	OfficeAddress        string   `json:"officeAddress,omitempty"`
	UseGoogle            bool     `json:"useGoogle,omitempty"`
	TimeIs               string   `json:"timeIs,omitempty"`  // "Arriving" (to work) or "Departing" (going home)
	Time                 string   `json:"time,omitempty"`    // "09:00", "17:30", etc.
	DayType              string   `json:"dayType,omitempty"` // "weekday" or "weekend"
}

func (s *Server) handleDrilldown(w http.ResponseWriter, r *http.Request) {
	var req drilldownRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	if req.StationID == "" {
		writeError(w, http.StatusBadRequest, "stationId is required")
		return
	}

	originSt, ok := s.engine.FindStation(req.StationID)
	if !ok {
		writeError(w, http.StatusNotFound, "unknown origin station: "+req.StationID)
		return
	}

	var destLat, destLon float64
	if req.DestLat != nil && req.DestLon != nil {
		destLat = *req.DestLat
		destLon = *req.DestLon
	} else {
		destSt, ok := s.engine.FindStation(req.DestinationStationID)
		if !ok {
			writeError(w, http.StatusNotFound, "unknown destination station: "+req.DestinationStationID)
			return
		}
		destLat = destSt.Lat
		destLon = destSt.Lon
	}

	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()

	timeIs := req.TimeIs
	if timeIs != "Departing" {
		timeIs = "Arriving"
	}
	hhmm := req.Time
	if hhmm == "" {
		hhmm = "09:00"
	}
	dayType := req.DayType
	if dayType == "" {
		dayType = "weekday"
	}

	// Use Google Routes API only when explicitly enabled in Settings and key is configured
	if req.UseGoogle && s.googleRoutes != nil && s.googleRoutes.Enabled() {
		stationWP := google.CoordWaypoint(originSt.Lat, originSt.Lon)
		workWP := google.CoordWaypoint(destLat, destLon)
		if strings.TrimSpace(req.OfficeAddress) != "" {
			workWP = google.AddressWaypoint(req.OfficeAddress)
		}

		fromWP, toWP := stationWP, workWP
		if timeIs == "Departing" {
			// Evening commute home: Work -> Home Station
			fromWP, toWP = workWP, stationWP
		}

		res, err := s.googleRoutes.ComputeTransitRoute(ctx, fromWP, toWP, timeIs, hhmm, dayType)
		if err != nil {
			if errors.Is(err, store.ErrQuotaExceeded) {
				writeError(w, http.StatusTooManyRequests, err.Error())
				return
			}
			writeError(w, http.StatusBadGateway, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, res)
		return
	}

	// Default free route via TfL Journey Planner (resolving custom officeAddress via free geocoder if provided)
	if strings.TrimSpace(req.OfficeAddress) != "" {
		if matches, err := s.geocoder.Search(ctx, req.OfficeAddress, 1); err == nil && len(matches) > 0 {
			destLat = matches[0].Lat
			destLon = matches[0].Lon
		}
	}

	// Start from the station's canonical TfL ID (e.g. HUBPAD) so TfL uses station platforms directly
	stationParam := originSt.ID
	if stationParam == "" {
		stationParam = fmt.Sprintf("%.5f,%.5f", originSt.Lat, originSt.Lon)
	}
	workParam := fmt.Sprintf("%.5f,%.5f", destLat, destLon)

	fromParam, toParam := stationParam, workParam
	if timeIs == "Departing" {
		// Evening commute home: Work -> Home Station
		fromParam, toParam = workParam, stationParam
	}
	raw, err := s.tflClient.GetJourneyResults(ctx, fromParam, toParam, timeIs, hhmm, dayType)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}

	var tflResp struct {
		Journeys []struct {
			Duration int `json:"duration"`
			Legs     []struct {
				Duration    int `json:"duration"`
				Distance    float64 `json:"distance"`
				Mode        struct{ ID string `json:"id"` } `json:"mode"`
				Instruction struct{ Summary string `json:"summary"` } `json:"instruction"`
				RouteOptions []struct {
					Name string `json:"name"`
				} `json:"routeOptions"`
			} `json:"legs"`
		} `json:"journeys"`
	}
	if err := json.Unmarshal(raw, &tflResp); err != nil || len(tflResp.Journeys) == 0 {
		writeError(w, http.StatusBadGateway, "unable to parse TfL journey results")
		return
	}

	j := tflResp.Journeys[0]
	steps := make([]google.DrilldownStep, 0, len(j.Legs))
	totalDist := 0
	for _, leg := range j.Legs {
		dist := int(leg.Distance)
		totalDist += dist
		lineName := ""
		if len(leg.RouteOptions) > 0 {
			lineName = leg.RouteOptions[0].Name
		}
		steps = append(steps, google.DrilldownStep{
			Mode:            leg.Mode.ID,
			Instruction:     leg.Instruction.Summary,
			DurationMinutes: leg.Duration,
			DistanceMeters:  dist,
			LineName:        lineName,
		})
	}

	usage, _ := s.store.GetUsageSummary(s.cfg.GoogleMonthlyQuotaLimit)
	writeJSON(w, http.StatusOK, &google.DrilldownResult{
		Provider:       "tfl-journey",
		TotalMinutes:   j.Duration,
		DistanceMeters: totalDist,
		Steps:          steps,
		Usage:          &usage,
	})
}

func (s *Server) handleListShortlist(w http.ResponseWriter, r *http.Request) {
	items, err := s.store.ListShortlist()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleAddShortlist(w http.ResponseWriter, r *http.Request) {
	var body struct {
		StationID   string `json:"stationId"`
		StationName string `json:"stationName"`
		Note        string `json:"note"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.StationID == "" {
		writeError(w, http.StatusBadRequest, "stationId is required")
		return
	}
	if body.StationName == "" {
		if st, ok := s.engine.FindStation(body.StationID); ok {
			body.StationName = st.Name
		} else {
			body.StationName = body.StationID
		}
	}
	if err := s.store.AddShortlist(body.StationID, body.StationName, body.Note); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	items, _ := s.store.ListShortlist()
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleDeleteShortlist(w http.ResponseWriter, r *http.Request) {
	stationID := r.PathValue("stationId")
	if stationID == "" {
		writeError(w, http.StatusBadRequest, "missing stationId")
		return
	}
	if err := s.store.RemoveShortlist(stationID); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	items, _ := s.store.ListShortlist()
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleJourney(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	from := q.Get("from")
	to := q.Get("to")
	if from == "" || to == "" {
		writeError(w, http.StatusBadRequest, "missing required query parameters: from, to")
		return
	}
	arriveTime := q.Get("time")
	cacheKey := from + "|" + to + "|" + arriveTime

	s.journeyMu.RLock()
	cached, ok := s.journeyCache[cacheKey]
	s.journeyMu.RUnlock()
	if ok && time.Now().Before(cached.expiresAt) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(cached.data)
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()

	raw, err := s.tflClient.GetJourneyResults(ctx, from, to, q.Get("timeIs"), arriveTime, q.Get("dayType"))
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}

	s.journeyMu.Lock()
	s.journeyCache[cacheKey] = journeyCacheEntry{
		data:      raw,
		expiresAt: time.Now().Add(10 * time.Minute),
	}
	s.journeyMu.Unlock()

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(raw)
}

func (s *Server) handleRefresh(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()

	snap, err := tfl.LoadOrIngest(ctx, s.tflClient, s.cfg.TflModes, s.cfg.CacheDir, true)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	s.engine.Reload(snap)
	writeJSON(w, http.StatusOK, map[string]any{
		"status":       "refreshed",
		"lineCount":    len(snap.Lines),
		"stationCount": len(snap.Stations),
		"segmentCount": len(snap.Segments),
		"fetchedAt":    snap.FetchedAt,
	})
}

func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func computeInterchangePenalty(hhmm, dayType string) float64 {
	clean := strings.ReplaceAll(strings.TrimSpace(hhmm), ":", "")
	hour := 9
	if len(clean) >= 2 {
		if h, err := strconv.Atoi(clean[:2]); err == nil && h >= 0 && h <= 23 {
			hour = h
		}
	}
	// Late-night reduced frequencies
	if hour >= 22 || hour < 6 {
		return 7.0
	}
	// Weekend headways
	if strings.EqualFold(dayType, "weekend") {
		return 5.5
	}
	// Weekday peak vs off-peak
	if (hour >= 7 && hour < 10) || (hour >= 16 && hour < 20) {
		return 4.0
	}
	return 5.0
}
