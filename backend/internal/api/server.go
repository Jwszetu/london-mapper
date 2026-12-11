package api

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"london-mapper/backend/internal/config"
	"london-mapper/backend/internal/geo"
	"london-mapper/backend/internal/geocode"
	"london-mapper/backend/internal/google"
	"london-mapper/backend/internal/listings"
	"london-mapper/backend/internal/models"
	"london-mapper/backend/internal/providers"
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
	scraper      *listings.SpareRoomScraper
	syncManager  *listings.SyncManager
	insideAirbnb *listings.InsideAirbnbProvider
	nuitee       *listings.NuiteeProvider
	providers    *providers.Registry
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
	scraper := listings.NewSpareRoomScraper()
	syncMgr := listings.NewSyncManager(scraper, st)
	insideAirbnb := listings.NewInsideAirbnbProvider(st)
	nuitee := listings.NewNuiteeProvider(st, cfg.NuiteeAPIKey, cfg.NuiteeMode)
	reg := providers.NewRegistry()
	reg.RegisterCatalog(listings.NewSpareRoomCatalogProvider(syncMgr, cfg.EnableScrapers))
	reg.RegisterCatalog(insideAirbnb)
	reg.RegisterCatalog(nuitee)
	if nuitee.Enabled() {
		reg.SetLiveRateProvider(nuitee)
	}
	return &Server{
		cfg:          cfg,
		engine:       engine,
		tflClient:    tflClient,
		googleRoutes: googleRoutes,
		valhalla:     valhallaClient,
		geocoder:     geocode.NewClient(),
		scraper:      scraper,
		syncManager:  syncMgr,
		insideAirbnb: insideAirbnb,
		nuitee:       nuitee,
		providers:    reg,
		store:        st,
		journeyCache: make(map[string]journeyCacheEntry),
	}
}

// StartDripScheduler starts the low-noise background London postcode sweep when scrapers are enabled.
func (s *Server) StartDripScheduler() {
	if !s.cfg.EnableScrapers {
		log.Printf("auto-drip scheduler disabled (ENABLE_SCRAPERS=false)")
		return
	}
	s.syncManager.StartDripLoop()
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("POST /api/auth/register", s.handleAuthRegister)
	mux.HandleFunc("POST /api/auth/login", s.handleAuthLogin)
	mux.HandleFunc("POST /api/auth/logout", s.handleAuthLogout)
	mux.HandleFunc("GET /api/auth/me", s.handleAuthMe)
	mux.HandleFunc("POST /api/auth/forgot-password", s.handleForgotPassword)
	mux.HandleFunc("POST /api/auth/reset-password", s.handleResetPassword)
	mux.HandleFunc("GET /api/admin/overview", s.handleAdminOverview)
	mux.HandleFunc("POST /api/admin/settings", s.handleAdminSettings)
	mux.HandleFunc("POST /api/admin/drip", s.handleAdminDripToggle)
	mux.HandleFunc("POST /api/admin/providers/inside-airbnb/import", s.handleAdminImportInsideAirbnb)
	mux.HandleFunc("POST /api/admin/providers/nuitee/sync", s.handleAdminSyncNuitee)
	mux.HandleFunc("GET /api/admin/invites", s.handleListInvites)
	mux.HandleFunc("POST /api/admin/invites", s.handleCreateInvite)
	mux.HandleFunc("POST /api/admin/invites/{code}/revoke", s.handleRevokeInvite)
	mux.HandleFunc("DELETE /api/admin/invites/{code}", s.handleDeleteInvite)
	mux.HandleFunc("POST /api/admin/users/{id}/role", s.handleUpdateUserRole)
	mux.HandleFunc("POST /api/admin/users/{id}/reset-link", s.handleAdminGenerateResetLink)
	mux.HandleFunc("GET /api/user/filters/active", s.handleGetActiveFilter)
	mux.HandleFunc("PUT /api/user/filters/active", s.handleSaveActiveFilter)
	mux.HandleFunc("GET /api/user/filters", s.handleListSavedFilters)
	mux.HandleFunc("POST /api/user/filters", s.handleUpsertSavedFilter)
	mux.HandleFunc("DELETE /api/user/filters/{id}", s.handleDeleteSavedFilter)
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
	mux.HandleFunc("GET /api/listings", s.handleListListings)
	mux.HandleFunc("GET /api/providers/status", s.handleProvidersStatus)
	mux.HandleFunc("POST /api/stays/live-rates", s.handleFetchLiveRates)
	mux.HandleFunc("POST /api/user/clips", s.handleCreateUserClip)
	mux.HandleFunc("DELETE /api/user/clips/{id}", s.handleDeleteUserClip)
	mux.HandleFunc("GET /api/listings/freshness", s.handleListingsFreshness)
	mux.HandleFunc("GET /api/listings/{id}/details", s.handleListingDetails)
	mux.HandleFunc("POST /api/listings/{id}/save", s.handleSaveListing)
	mux.HandleFunc("DELETE /api/listings/{id}/save", s.handleUnsaveListing)
	mux.HandleFunc("GET /api/listing-groups", s.handleListListingGroups)
	mux.HandleFunc("POST /api/listing-groups", s.handleUpsertListingGroup)
	mux.HandleFunc("DELETE /api/listing-groups/{id}", s.handleDeleteListingGroup)
	mux.HandleFunc("POST /api/listings/scrape/spareroom", s.handleScrapeSpareRoom)
	mux.HandleFunc("POST /api/listings/sync/london", s.handleStartLondonSync)
	mux.HandleFunc("POST /api/listings/sync/radius", s.handleStartRadiusSync)
	mux.HandleFunc("GET /api/listings/sync/status", s.handleSyncStatus)
	mux.HandleFunc("POST /api/listings/sync/stop", s.handleStopSync)
	mux.HandleFunc("POST /api/listings/seed", s.handleSeedListings)
	mux.HandleFunc("DELETE /api/listings", s.handleClearListings)
	return withSecurityMiddleware(mux, s.cfg.AllowedOrigins)
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	snap := s.engine.Snapshot()
	valhallaOK := s.valhalla != nil && s.valhalla.Healthy(r.Context())
	writeJSON(w, http.StatusOK, map[string]any{
		"status":                 "ok",
		"appEnv":                 s.cfg.AppEnv,
		"scrapersEnabled":        s.cfg.EnableScrapers,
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

	// Use Google Routes API only when user is authenticated, enabled in Settings, and key is configured
	_, isAuthed := s.currentUser(r)
	if isAuthed && req.UseGoogle && s.googleRoutes != nil && s.googleRoutes.Enabled() {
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
				Duration int     `json:"duration"`
				Distance float64 `json:"distance"`
				Mode     struct {
					ID string `json:"id"`
				} `json:"mode"`
				Instruction struct {
					Summary string `json:"summary"`
				} `json:"instruction"`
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
	if _, ok := s.requireUser(w, r); !ok {
		return
	}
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
	if _, ok := s.requireUser(w, r); !ok {
		return
	}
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
	if _, ok := s.requireOperator(w, r); !ok {
		return
	}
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

func parseCSVQuery(raw string) []string {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if trimmed := strings.TrimSpace(p); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}

func parseBBoxQuery(raw string) *[4]float64 {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	parts := strings.Split(raw, ",")
	if len(parts) != 4 {
		return nil
	}
	var bbox [4]float64
	for i := 0; i < 4; i++ {
		v, err := strconv.ParseFloat(strings.TrimSpace(parts[i]), 64)
		if err != nil {
			return nil
		}
		bbox[i] = v
	}
	if bbox[0] > bbox[2] || bbox[1] > bbox[3] {
		return nil
	}
	return &bbox
}

func (s *Server) handleProvidersStatus(w http.ResponseWriter, r *http.Request) {
	syncRows, _ := s.store.ListProviderSyncStatuses()
	syncByName := make(map[string]store.ProviderSyncStatus, len(syncRows))
	for _, row := range syncRows {
		syncByName[row.Provider] = row
	}
	countsBySource := s.store.CountListingsBySource()

	catalogList := s.providers.ListCatalog()
	summaries := make([]providers.ProviderSummary, 0, len(catalogList))
	for _, p := range catalogList {
		name := p.Name()
		row := syncByName[name]
		itemCount := countsBySource[name]
		if name == "spareroom" {
			// Include sample rentals in rental count when running dev fixtures
			itemCount += countsBySource["sample"]
		}
		summaries = append(summaries, providers.ProviderSummary{
			Name:         name,
			Category:     p.Category(),
			Enabled:      p.Enabled(),
			ItemCount:    itemCount,
			LastSyncedAt: row.LastSyncedAt,
			SnapshotDate: row.SnapshotDate,
			Attribution:  row.Attribution,
			LastError:    row.LastError,
		})
	}

	liveEnabled := false
	liveMode := "disabled"
	if lp := s.providers.LiveRateProvider(); lp != nil && lp.Enabled() {
		liveEnabled = true
		liveMode = lp.Mode()
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"appEnv":             s.cfg.AppEnv,
		"scrapersEnabled":    s.cfg.EnableScrapers,
		"liveRatesEnabled":   liveEnabled,
		"liveRatesMode":      liveMode,
		"bookingAffiliateId": s.cfg.BookingAffiliateID,
		"countsByCategory":   s.store.CountListingsByCategory(),
		"providers":          summaries,
	})
}

func (s *Server) handleFetchLiveRates(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireAdmin(w, r); !ok {
		return
	}
	lp := s.providers.LiveRateProvider()
	if lp == nil || !lp.Enabled() {
		writeError(w, http.StatusServiceUnavailable, "live hotel rates are not enabled (set NUITEE_API_KEY or NUITEE_MODE=mock)")
		return
	}

	var body struct {
		HotelIDs []string `json:"hotelIds"`
		CheckIn  string   `json:"checkIn"`
		CheckOut string   `json:"checkOut"`
		Adults   int      `json:"adults"`
		Currency string   `json:"currency"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	if len(body.HotelIDs) == 0 {
		writeJSON(w, http.StatusOK, map[string]any{
			"mode":  lp.Mode(),
			"rates": map[string]providers.LiveRate{},
		})
		return
	}
	if err := listings.ValidateLiveRateDates(body.CheckIn, body.CheckOut); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if body.Adults <= 0 {
		body.Adults = 2
	}
	if body.Currency == "" {
		body.Currency = "GBP"
	}

	rates, err := lp.FetchRates(r.Context(), providers.LiveRateRequest{
		HotelIDs: body.HotelIDs,
		CheckIn:  strings.TrimSpace(body.CheckIn),
		CheckOut: strings.TrimSpace(body.CheckOut),
		Adults:   body.Adults,
		Currency: strings.ToUpper(strings.TrimSpace(body.Currency)),
	})
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}

	byListingID := make(map[string]providers.LiveRate, len(rates))
	for _, rt := range rates {
		listingID := rt.HotelID
		if !strings.HasPrefix(listingID, "nuitee-") {
			listingID = "nuitee-" + listingID
		}
		byListingID[listingID] = rt
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"mode":  lp.Mode(),
		"count": len(byListingID),
		"rates": byListingID,
	})
}

func (s *Server) handleListListings(w http.ResponseWriter, r *http.Request) {
	u, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	q := r.URL.Query()
	category := strings.TrimSpace(q.Get("category"))
	switch category {
	case "", "rental":
		category = "rental"
	case "short_stay", "all":
	default:
		writeError(w, http.StatusBadRequest, "invalid category (expected rental, short_stay, or all)")
		return
	}

	minPrice := 0
	maxPrice := 0
	if raw := q.Get("minPrice"); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil && v > 0 {
			minPrice = v
		}
	}
	if raw := q.Get("maxPrice"); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil && v > 0 {
			maxPrice = v
		}
	}
	minRating := 0.0
	if raw := q.Get("minRating"); raw != "" {
		if v, err := strconv.ParseFloat(raw, 64); err == nil && v > 0 {
			minRating = v
		}
	}
	maxMinNights := 0
	if raw := q.Get("maxMinNights"); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil && v > 0 {
			maxMinNights = v
		}
	}
	minGuests := 0
	if raw := q.Get("minGuests"); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil && v > 0 {
			minGuests = v
		}
	}
	limit := 0
	if raw := q.Get("limit"); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil && v > 0 {
			limit = v
		}
	}
	if category == "short_stay" && limit == 0 {
		limit = 2000
	}
	if limit > 5000 {
		limit = 5000
	}

	includeUnpriced := q.Get("includeUnpriced") == "true"
	if category == "short_stay" && q.Get("includeUnpriced") == "" {
		includeUnpriced = true
	}

	items, err := s.store.QueryListings(store.ListingQuery{
		Category:        category,
		Sources:         parseCSVQuery(q.Get("sources")),
		StayTypes:       parseCSVQuery(q.Get("stayTypes")),
		MinPrice:        minPrice,
		MaxPrice:        maxPrice,
		IncludeUnpriced: includeUnpriced,
		MinRating:       minRating,
		MaxMinNights:    maxMinNights,
		MinGuests:       minGuests,
		IncludeGone:     q.Get("includeGone") == "true",
		ViewerUserID:    u.ID,
		BBox:            parseBBoxQuery(q.Get("bbox")),
		Limit:           limit,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	annotateListingPins(items)
	writeJSON(w, http.StatusOK, map[string]any{
		"category": category,
		"listings": items,
		"total":    len(items),
		"stats":    s.store.GetListingStatsByCategory(category),
	})
}

func (s *Server) handleListingDetails(w http.ResponseWriter, r *http.Request) {
	u, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeError(w, http.StatusBadRequest, "missing listing id")
		return
	}
	item, ok, err := s.store.GetListingByIDForUser(id, u.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if !ok {
		writeError(w, http.StatusNotFound, "listing not found")
		return
	}

	// Cache parsed details in journeyCache for 15 minutes
	cacheKey := "listing-details:" + id
	s.journeyMu.RLock()
	if entry, found := s.journeyCache[cacheKey]; found && time.Now().Before(entry.expiresAt) {
		s.journeyMu.RUnlock()
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(entry.data)
		return
	}
	s.journeyMu.RUnlock()

	if !s.cfg.EnableScrapers || item.Source != "spareroom" || item.URL == "" {
		photos := []string{}
		if item.ImageURL != "" {
			photos = append(photos, item.ImageURL)
		}
		writeJSON(w, http.StatusOK, listings.ListingDetails{
			Photos:          photos,
			FullDescription: item.Description,
			Specs:           []listings.SpecPair{},
		})
		return
	}

	details, err := s.scraper.FetchListingDetails(r.Context(), item.URL)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	if len(details.Photos) == 0 && item.ImageURL != "" {
		details.Photos = []string{item.ImageURL}
	}
	if details.FullDescription == "" {
		details.FullDescription = item.Description
	}

	if raw, err := json.Marshal(details); err == nil {
		s.journeyMu.Lock()
		s.journeyCache[cacheKey] = journeyCacheEntry{
			data:      raw,
			expiresAt: time.Now().Add(15 * time.Minute),
		}
		s.journeyMu.Unlock()
	}

	writeJSON(w, http.StatusOK, details)
}

func (s *Server) handleListListingGroups(w http.ResponseWriter, r *http.Request) {
	u, ok := s.currentUser(r)
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{
			"groups":       []store.ListingGroup{},
			"saved":        []store.SavedListing{},
			"requiresAuth": true,
		})
		return
	}
	groups, err := s.store.ListUserListingGroups(u.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	saved, err := s.store.ListUserSavedListings(u.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"groups":       groups,
		"saved":        saved,
		"requiresAuth": false,
	})
}

func (s *Server) handleUpsertListingGroup(w http.ResponseWriter, r *http.Request) {
	u, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	var body struct {
		ID    string `json:"id"`
		Name  string `json:"name"`
		Color string `json:"color"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	if _, err := s.store.UpsertUserListingGroup(u.ID, body.ID, body.Name, body.Color); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	s.handleListListingGroups(w, r)
}

func (s *Server) handleDeleteListingGroup(w http.ResponseWriter, r *http.Request) {
	u, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeError(w, http.StatusBadRequest, "missing group id")
		return
	}
	if err := s.store.DeleteUserListingGroup(u.ID, id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.handleListListingGroups(w, r)
}

func (s *Server) handleSaveListing(w http.ResponseWriter, r *http.Request) {
	u, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	listingID := strings.TrimSpace(r.PathValue("id"))
	if listingID == "" {
		writeError(w, http.StatusBadRequest, "missing listing id")
		return
	}
	var body struct {
		GroupID string `json:"groupId"`
		Note    string `json:"note"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	groupID := strings.TrimSpace(body.GroupID)
	if groupID == "" {
		writeError(w, http.StatusBadRequest, "groupId is required")
		return
	}
	if err := s.store.SaveUserListingToGroup(u.ID, listingID, groupID, strings.TrimSpace(body.Note)); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "group not found")
			return
		}
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.handleListListingGroups(w, r)
}

func (s *Server) handleUnsaveListing(w http.ResponseWriter, r *http.Request) {
	u, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	listingID := strings.TrimSpace(r.PathValue("id"))
	if listingID == "" {
		writeError(w, http.StatusBadRequest, "missing listing id")
		return
	}
	if err := s.store.UnsaveUserListing(u.ID, listingID); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.handleListListingGroups(w, r)
}

type createUserClipPayload struct {
	Category    string  `json:"category"`
	StayType    string  `json:"stayType"`
	Title       string  `json:"title"`
	Description string  `json:"description"`
	URL         string  `json:"url"`
	PriceAmount int     `json:"priceAmount"`
	PriceUnit   string  `json:"priceUnit"`
	Area        string  `json:"area"`
	Postcode    string  `json:"postcode"`
	Lat         float64 `json:"lat"`
	Lon         float64 `json:"lon"`
	GroupID     string  `json:"groupId"`
	Note        string  `json:"note"`
}

func (s *Server) handleCreateUserClip(w http.ResponseWriter, r *http.Request) {
	u, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	var body createUserClipPayload
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}

	category := strings.TrimSpace(body.Category)
	if category == "" {
		category = "short_stay"
	}
	if category != "rental" && category != "short_stay" {
		writeError(w, http.StatusBadRequest, "category must be rental or short_stay")
		return
	}

	rawURL := strings.TrimSpace(body.URL)
	if rawURL != "" {
		parsed, err := url.Parse(rawURL)
		if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
			writeError(w, http.StatusBadRequest, "url must be a valid http(s) URL")
			return
		}
	}

	title := strings.TrimSpace(body.Title)
	if title == "" {
		if rawURL != "" {
			if parsed, err := url.Parse(rawURL); err == nil && parsed.Host != "" {
				title = "Saved stay (" + strings.TrimPrefix(parsed.Host, "www.") + ")"
			}
		}
	}
	if title == "" {
		writeError(w, http.StatusBadRequest, "title is required")
		return
	}

	lat, lon := body.Lat, body.Lon
	area := strings.TrimSpace(body.Area)
	postcode := strings.ToUpper(strings.TrimSpace(body.Postcode))
	if lat == 0 && lon == 0 {
		geoQuery := postcode
		if geoQuery == "" {
			geoQuery = area
		}
		if geoQuery == "" {
			writeError(w, http.StatusBadRequest, "provide a London postcode, area, or lat/lon coordinates")
			return
		}
		geoCtx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
		results, err := s.geocoder.Search(geoCtx, geoQuery, 1)
		cancel()
		if err != nil || len(results) == 0 {
			writeError(w, http.StatusBadRequest, "could not locate that postcode or area in London — try a full postcode like SE10 0DX")
			return
		}
		lat = results[0].Lat
		lon = results[0].Lon
		if postcode == "" && results[0].Postcode != "" {
			postcode = results[0].Postcode
		}
		if area == "" {
			area = results[0].Label
		}
	}

	priceUnit := strings.TrimSpace(body.PriceUnit)
	if priceUnit == "" {
		if category == "rental" {
			priceUnit = "pcm"
		} else {
			priceUnit = "per_night"
		}
	}
	stayType := strings.TrimSpace(body.StayType)
	if stayType == "" {
		if category == "rental" {
			stayType = "room"
		} else {
			stayType = "entire_place"
		}
	}
	roomType := stayType
	switch stayType {
	case "hotel":
		roomType = "Hotel"
	case "entire_place":
		roomType = "Entire place"
	case "private_room":
		roomType = "Private room"
	case "hostel":
		roomType = "Hostel"
	case "room":
		roomType = "Double room"
	}

	var rnd [6]byte
	_, _ = rand.Read(rnd[:])
	clipID := "clip-" + hex.EncodeToString(rnd[:])

	listing := store.Listing{
		ID:          clipID,
		Source:      "clip",
		Category:    category,
		StayType:    stayType,
		Title:       title,
		Description: strings.TrimSpace(body.Description),
		PriceAmount: max(0, body.PriceAmount),
		PriceUnit:   priceUnit,
		Currency:    "GBP",
		RoomType:    roomType,
		Area:        area,
		Postcode:    postcode,
		Lat:         lat,
		Lon:         lon,
		URL:         rawURL,
		Status:      "active",
		OwnerUserID: u.ID,
	}
	if category == "rental" {
		listing.PricePCM = listing.PriceAmount
	}

	if _, err := s.store.UpsertListings([]store.Listing{listing}); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if gid := strings.TrimSpace(body.GroupID); gid != "" {
		_ = s.store.SaveUserListingToGroup(u.ID, clipID, gid, strings.TrimSpace(body.Note))
	}

	saved, _, _ := s.store.GetListingByIDForUser(clipID, u.ID)
	saved.PinLon, saved.PinLat = geo.PlacePin(saved.ID, saved.Lon, saved.Lat)
	writeJSON(w, http.StatusCreated, map[string]any{"listing": saved})
}

func (s *Server) handleDeleteUserClip(w http.ResponseWriter, r *http.Request) {
	u, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeError(w, http.StatusBadRequest, "missing clip id")
		return
	}
	deleted, err := s.store.DeleteUserClip(u.ID, id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if !deleted {
		writeError(w, http.StatusNotFound, "clip not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true, "id": id})
}

func (s *Server) handleStartLondonSync(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireOperator(w, r); !ok {
		return
	}
	if !s.cfg.EnableScrapers {
		writeError(w, http.StatusForbidden, "scrapers are disabled in this environment (ENABLE_SCRAPERS=false)")
		return
	}
	var body struct {
		Filters         listings.SpareRoomFilters `json:"filters"`
		MaxPagesPerArea int                       `json:"maxPagesPerArea"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)

	st, err := s.syncManager.StartLondonSync(body.Filters, body.MaxPagesPerArea)
	if errors.Is(err, listings.ErrSyncAlreadyRunning) {
		writeJSON(w, http.StatusConflict, st)
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusAccepted, st)
}

func (s *Server) handleStartRadiusSync(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireOperator(w, r); !ok {
		return
	}
	if !s.cfg.EnableScrapers {
		writeError(w, http.StatusForbidden, "scrapers are disabled in this environment (ENABLE_SCRAPERS=false)")
		return
	}
	var body struct {
		Anchors           []string                  `json:"anchors"`
		Filters           listings.SpareRoomFilters `json:"filters"`
		MilesRadius       int                       `json:"milesRadius"`
		MaxPagesPerAnchor int                       `json:"maxPagesPerAnchor"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)

	st, err := s.syncManager.StartRadiusSync(body.Anchors, body.Filters, body.MilesRadius, body.MaxPagesPerAnchor)
	if errors.Is(err, listings.ErrSyncAlreadyRunning) {
		writeJSON(w, http.StatusConflict, st)
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusAccepted, st)
}

func (s *Server) handleSyncStatus(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireOperator(w, r); !ok {
		return
	}
	writeJSON(w, http.StatusOK, s.syncManager.Status())
}

func (s *Server) handleStopSync(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireOperator(w, r); !ok {
		return
	}
	writeJSON(w, http.StatusOK, s.syncManager.Stop())
}

type scrapeSpareRoomPayload struct {
	Postcodes     []string                  `json:"postcodes"`
	SearchURL     string                    `json:"searchUrl"`
	Filters       listings.SpareRoomFilters `json:"filters"`
	MaxRentPCM    int                       `json:"maxRentPcm"` // backward-compat shortcut
	MaxListings   int                       `json:"maxListings"`
	ReplaceSample bool                      `json:"replaceSample"`
	ReplaceAll    bool                      `json:"replaceAll"`
}

func (s *Server) handleScrapeSpareRoom(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireOperator(w, r); !ok {
		return
	}
	if !s.cfg.EnableScrapers {
		writeError(w, http.StatusForbidden, "scrapers are disabled in this environment (ENABLE_SCRAPERS=false)")
		return
	}
	var body scrapeSpareRoomPayload
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	if body.MaxRentPCM > 0 && body.Filters.MaxRentPCM == 0 {
		body.Filters.MaxRentPCM = body.MaxRentPCM
	}

	existingIDs := make(map[string]bool)
	if !body.ReplaceAll {
		var err error
		existingIDs, err = s.store.ExistingListingIDs()
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
	}

	scrapeCtx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()

	res, err := s.scraper.Scrape(scrapeCtx, listings.ScrapeRequest{
		Postcodes:   body.Postcodes,
		SearchURL:   body.SearchURL,
		Filters:     body.Filters,
		MaxListings: body.MaxListings,
	}, existingIDs)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	if body.ReplaceAll {
		_ = s.store.ClearListings()
	} else if body.ReplaceSample && len(res.Listings) > 0 {
		_ = s.store.ClearSampleListings()
	}

	saved, err := s.store.UpsertListings(res.Listings)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	all, _ := s.store.ListListings(0, 0)
	annotateListingPins(all)
	writeJSON(w, http.StatusOK, map[string]any{
		"fetchedCards":    res.FetchedCards,
		"newSaved":        saved,
		"skippedExisting": res.SkippedExisting,
		"errors":          res.Errors,
		"total":           len(all),
		"listings":        all,
	})
}

func (s *Server) handleSeedListings(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireAdmin(w, r); !ok {
		return
	}
	if r.URL.Query().Get("replace") == "true" {
		if err := s.store.ClearListings(); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
	}
	seeded, err := s.store.UpsertListings(listings.SampleLondonListings())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	all, _ := s.store.ListListings(0, 0)
	annotateListingPins(all)
	writeJSON(w, http.StatusOK, map[string]any{
		"seeded":   seeded,
		"total":    len(all),
		"listings": all,
	})
}

func (s *Server) handleClearListings(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireAdmin(w, r); !ok {
		return
	}
	if err := s.store.ClearListings(); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"total":    0,
		"listings": []store.Listing{},
	})
}

func annotateListingPins(items []store.Listing) {
	for i := range items {
		items[i].PinLon, items[i].PinLat = geo.PlacePin(items[i].ID, items[i].Lon, items[i].Lat)
	}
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
