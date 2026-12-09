package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"london-mapper/backend/internal/listings"
	"london-mapper/backend/internal/store"
)

func (s *Server) isInviteRequired() bool {
	if raw, ok := s.store.GetSetting("invite_only"); ok {
		return strings.EqualFold(raw, "true")
	}
	return s.cfg.InviteCode != ""
}

func (s *Server) handleAdminOverview(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireOperator(w, r); !ok {
		return
	}

	invites, err := s.store.ListInviteCodes()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	rawUsers, err := s.store.ListUsers()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	users := make([]apiUser, 0, len(rawUsers))
	for _, u := range rawUsers {
		users = append(users, s.toAPIUser(u))
	}

	stats := s.store.GetListingStats()
	providerStatuses, _ := s.store.ListProviderSyncStatuses()
	writeJSON(w, http.StatusOK, map[string]any{
		"appEnv":                 s.cfg.AppEnv,
		"scrapersEnabled":        s.cfg.EnableScrapers,
		"inviteOnly":             s.isInviteRequired(),
		"hasStaticInviteCode":    s.cfg.InviteCode != "",
		"smtpConfigured":         s.cfg.SMTPConfigured(),
		"invites":                invites,
		"users":                  users,
		"listingStats":           stats,
		"listingTotal":           s.store.CountListings(),
		"countsByCategory":       s.store.CountListingsByCategory(),
		"providerStatuses":       providerStatuses,
		"nuiteeMode":             s.nuitee.Mode(),
		"nuiteeEnabled":          s.nuitee.Enabled(),
		"cachedStreetIsochrones": s.store.CountCachedIsochrones(),
		"syncStatus":             s.syncManager.Status(),
		"dripStatus":             s.syncManager.DripStatus(),
	})
}

func (s *Server) handleAdminImportInsideAirbnb(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireOperator(w, r); !ok {
		return
	}

	ct := strings.ToLower(strings.TrimSpace(r.Header.Get("Content-Type")))
	if strings.HasPrefix(ct, "multipart/form-data") {
		if err := r.ParseMultipartForm(16 << 20); err != nil {
			writeError(w, http.StatusBadRequest, "failed to parse upload: "+err.Error())
			return
		}
		file, _, err := r.FormFile("file")
		if err != nil {
			writeError(w, http.StatusBadRequest, "missing multipart form field 'file'")
			return
		}
		defer file.Close()

		replace := r.FormValue("replace") != "false"
		snapshotDate := strings.TrimSpace(r.FormValue("snapshotDate"))
		res, err := s.insideAirbnb.ImportFromReader(file, listings.InsideAirbnbImportOptions{
			SnapshotDate: snapshotDate,
			Replace:      replace,
		})
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, res)
		return
	}

	var body struct {
		URL          string `json:"url"`
		SnapshotDate string `json:"snapshotDate"`
		Replace      *bool  `json:"replace"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	if strings.TrimSpace(body.URL) == "" {
		writeError(w, http.StatusBadRequest, "url is required")
		return
	}
	replace := true
	if body.Replace != nil {
		replace = *body.Replace
	}
	res, err := s.insideAirbnb.ImportFromURL(r.Context(), body.URL, listings.InsideAirbnbImportOptions{
		SnapshotDate: strings.TrimSpace(body.SnapshotDate),
		Replace:      replace,
	})
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleAdminSyncNuitee(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireOperator(w, r); !ok {
		return
	}
	if !s.nuitee.Enabled() {
		writeError(w, http.StatusServiceUnavailable, "Nuitée provider is disabled (set NUITEE_API_KEY or NUITEE_MODE=mock)")
		return
	}
	var body struct {
		Replace *bool `json:"replace"`
		Limit   int   `json:"limit"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	replace := true
	if body.Replace != nil {
		replace = *body.Replace
	}
	res, err := s.nuitee.SyncLondonHotels(r.Context(), replace, body.Limit)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleAdminDripToggle(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireOperator(w, r); !ok {
		return
	}
	var body struct {
		Enabled bool `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	if body.Enabled && !s.cfg.EnableScrapers {
		writeError(w, http.StatusForbidden, "scrapers are disabled in this environment (ENABLE_SCRAPERS=false)")
		return
	}
	st := s.syncManager.SetDripEnabled(body.Enabled)
	writeJSON(w, http.StatusOK, map[string]any{"dripStatus": st})
}

func (s *Server) handleListingsFreshness(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireUser(w, r); !ok {
		return
	}

	records, err := s.store.ListPostcodeSyncLog()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	recByPostcode := make(map[string]store.PostcodeSyncRecord, len(records))
	for _, rec := range records {
		recByPostcode[strings.ToUpper(strings.TrimSpace(rec.Postcode))] = rec
	}

	// Build outward-postcode centroids from cached listings first, falling back to TfL stations.
	centroids, _ := s.store.ListingPostcodeCentroids()
	if centroids == nil {
		centroids = make(map[string][2]float64)
	}
	snap := s.engine.Snapshot()
	type acc struct {
		latSum float64
		lonSum float64
		count  int
	}
	stationAcc := make(map[string]*acc)
	for _, st := range snap.Stations {
		code := strings.ToUpper(strings.TrimSpace(st.OutwardCode))
		if code == "" || (st.Lat == 0 && st.Lon == 0) {
			continue
		}
		a := stationAcc[code]
		if a == nil {
			a = &acc{}
			stationAcc[code] = a
		}
		a.latSum += st.Lat
		a.lonSum += st.Lon
		a.count++
	}
	for code, a := range stationAcc {
		if _, exists := centroids[code]; !exists && a.count > 0 {
			centroids[code] = [2]float64{a.latSum / float64(a.count), a.lonSum / float64(a.count)}
		}
	}

	out := make([]store.PostcodeSyncRecord, 0, len(listings.LondonOutwardPostcodes))
	for _, pc := range listings.LondonOutwardPostcodes {
		rec := recByPostcode[pc]
		rec.Postcode = pc
		if coord, hasCoord := centroids[pc]; hasCoord {
			rec.Lat = coord[0]
			rec.Lon = coord[1]
		}
		out = append(out, rec)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"postcodes":  out,
		"dripStatus": s.syncManager.DripStatus(),
	})
}

func (s *Server) handleAdminSettings(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireAdmin(w, r); !ok {
		return
	}
	var body struct {
		InviteOnly *bool `json:"inviteOnly"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	if body.InviteOnly != nil {
		val := "false"
		if *body.InviteOnly {
			val = "true"
		}
		if err := s.store.SetSetting("invite_only", val); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"inviteOnly": s.isInviteRequired(),
	})
}

func (s *Server) handleListInvites(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireOperator(w, r); !ok {
		return
	}
	invites, err := s.store.ListInviteCodes()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"invites": invites})
}

func (s *Server) handleCreateInvite(w http.ResponseWriter, r *http.Request) {
	actor, ok := s.requireOperator(w, r)
	if !ok {
		return
	}
	var body struct {
		Label    string  `json:"label"`
		Role     string  `json:"role"`
		MaxUses  int     `json:"maxUses"`  // 0 = unlimited
		TTLHours float64 `json:"ttlHours"` // 0 = never expires
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	if body.MaxUses < 0 {
		body.MaxUses = 0
	}
	var ttl time.Duration
	if body.TTLHours > 0 {
		ttl = time.Duration(body.TTLHours * float64(time.Hour))
	}
	role := store.NormalizeRole(body.Role)
	// Only admins may mint elevated-role invite codes; operators can only mint 'user' invites.
	if s.effectiveRole(actor) != "admin" {
		role = "user"
	}

	inv, err := s.store.CreateInviteCode(actor.Email, body.Label, role, body.MaxUses, ttl)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	all, _ := s.store.ListInviteCodes()
	writeJSON(w, http.StatusCreated, map[string]any{
		"invite":  inv,
		"invites": all,
	})
}

func (s *Server) handleRevokeInvite(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireOperator(w, r); !ok {
		return
	}
	code := strings.TrimSpace(r.PathValue("code"))
	if code == "" {
		writeError(w, http.StatusBadRequest, "missing invite code")
		return
	}
	if err := s.store.RevokeInviteCode(code); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	all, _ := s.store.ListInviteCodes()
	writeJSON(w, http.StatusOK, map[string]any{"invites": all})
}

func (s *Server) handleDeleteInvite(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireOperator(w, r); !ok {
		return
	}
	code := strings.TrimSpace(r.PathValue("code"))
	if code == "" {
		writeError(w, http.StatusBadRequest, "missing invite code")
		return
	}
	if err := s.store.DeleteInviteCode(code); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	all, _ := s.store.ListInviteCodes()
	writeJSON(w, http.StatusOK, map[string]any{"invites": all})
}

func (s *Server) handleUpdateUserRole(w http.ResponseWriter, r *http.Request) {
	actor, ok := s.requireAdmin(w, r)
	if !ok {
		return
	}
	targetID := strings.TrimSpace(r.PathValue("id"))
	if targetID == "" {
		writeError(w, http.StatusBadRequest, "missing user id")
		return
	}
	var body struct {
		Role string `json:"role"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	role := strings.ToLower(strings.TrimSpace(body.Role))
	if role != "admin" && role != "operator" && role != "user" {
		writeError(w, http.StatusBadRequest, "role must be admin, operator, or user")
		return
	}

	target, found, err := s.store.GetUserByID(targetID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if !found {
		writeError(w, http.StatusNotFound, "user not found")
		return
	}
	if target.ID == actor.ID && role != "admin" {
		writeError(w, http.StatusBadRequest, "cannot demote your own admin account")
		return
	}
	if s.cfg.IsAdmin(target.Email) && role != "admin" {
		writeError(w, http.StatusBadRequest, "cannot demote a bootstrap ADMIN_EMAIL user")
		return
	}

	if err := s.store.UpdateUserRole(target.ID, role); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	rawUsers, _ := s.store.ListUsers()
	users := make([]apiUser, 0, len(rawUsers))
	for _, u := range rawUsers {
		users = append(users, s.toAPIUser(u))
	}
	writeJSON(w, http.StatusOK, map[string]any{"users": users})
}

func (s *Server) handleAdminGenerateResetLink(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireAdmin(w, r); !ok {
		return
	}
	targetID := strings.TrimSpace(r.PathValue("id"))
	if targetID == "" {
		writeError(w, http.StatusBadRequest, "missing user id")
		return
	}
	target, found, err := s.store.GetUserByID(targetID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if !found {
		writeError(w, http.StatusNotFound, "user not found")
		return
	}
	token, expiresAt, err := s.store.CreatePasswordResetToken(target.ID, resetTokenTTL)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"token":     token,
		"expiresAt": expiresAt,
		"email":     target.Email,
	})
}
