package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"
)

func (s *Server) isInviteRequired() bool {
	if raw, ok := s.store.GetSetting("invite_only"); ok {
		return strings.EqualFold(raw, "true")
	}
	return s.cfg.InviteCode != ""
}

func (s *Server) handleAdminOverview(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireAdmin(w, r); !ok {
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
	writeJSON(w, http.StatusOK, map[string]any{
		"inviteOnly":             s.isInviteRequired(),
		"hasStaticInviteCode":    s.cfg.InviteCode != "",
		"invites":                invites,
		"users":                  users,
		"listingStats":           stats,
		"listingTotal":           s.store.CountListings(),
		"cachedStreetIsochrones": s.store.CountCachedIsochrones(),
		"syncStatus":             s.syncManager.Status(),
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
	if _, ok := s.requireAdmin(w, r); !ok {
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
	admin, ok := s.requireAdmin(w, r)
	if !ok {
		return
	}
	var body struct {
		Label    string  `json:"label"`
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

	inv, err := s.store.CreateInviteCode(admin.Email, body.Label, body.MaxUses, ttl)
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
	if _, ok := s.requireAdmin(w, r); !ok {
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
	if _, ok := s.requireAdmin(w, r); !ok {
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
