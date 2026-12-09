package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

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
	writeJSON(w, http.StatusOK, map[string]any{
		"inviteOnly":             s.isInviteRequired(),
		"hasStaticInviteCode":    s.cfg.InviteCode != "",
		"smtpConfigured":         s.cfg.SMTPConfigured(),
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
