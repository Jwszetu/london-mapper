package api

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"london-mapper/backend/internal/store"
)

const (
	sessionCookieName = "lm_session"
	sessionTTL        = 30 * 24 * time.Hour
)

type apiUser struct {
	ID          string `json:"id"`
	Email       string `json:"email"`
	DisplayName string `json:"displayName"`
	CreatedAt   string `json:"createdAt"`
	IsAdmin     bool   `json:"isAdmin"`
}

func (s *Server) toAPIUser(u store.User) apiUser {
	return apiUser{
		ID:          u.ID,
		Email:       u.Email,
		DisplayName: u.DisplayName,
		CreatedAt:   u.CreatedAt,
		IsAdmin:     s.cfg.IsAdmin(u.Email),
	}
}

func (s *Server) currentUser(r *http.Request) (store.User, bool) {
	cookie, err := r.Cookie(sessionCookieName)
	if err != nil || strings.TrimSpace(cookie.Value) == "" {
		return store.User{}, false
	}
	u, ok, err := s.store.GetUserBySessionToken(cookie.Value)
	if err != nil || !ok {
		return store.User{}, false
	}
	return u, true
}

func (s *Server) requireUser(w http.ResponseWriter, r *http.Request) (store.User, bool) {
	u, ok := s.currentUser(r)
	if !ok {
		writeError(w, http.StatusUnauthorized, "sign in required")
		return store.User{}, false
	}
	return u, true
}

func (s *Server) requireAdmin(w http.ResponseWriter, r *http.Request) (store.User, bool) {
	u, ok := s.requireUser(w, r)
	if !ok {
		return store.User{}, false
	}
	if !s.cfg.IsAdmin(u.Email) {
		writeError(w, http.StatusForbidden, "admin access required")
		return store.User{}, false
	}
	return u, true
}

func setSessionCookie(w http.ResponseWriter, r *http.Request, token string, expires time.Time) {
	isHTTPS := r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    token,
		Path:     "/",
		Expires:  expires,
		MaxAge:   int(time.Until(expires).Seconds()),
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   isHTTPS,
	})
}

func clearSessionCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
	})
}

func (s *Server) handleAuthRegister(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Email       string `json:"email"`
		Password    string `json:"password"`
		DisplayName string `json:"displayName"`
		InviteCode  string `json:"inviteCode"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}

	usedDBInvite := false
	providedCode := strings.TrimSpace(body.InviteCode)
	if s.isInviteRequired() {
		matchesStatic := s.cfg.InviteCode != "" &&
			subtle.ConstantTimeCompare([]byte(providedCode), []byte(s.cfg.InviteCode)) == 1
		if !matchesStatic {
			if err := s.store.ValidateInviteCode(providedCode); err != nil {
				writeError(w, http.StatusForbidden, "invalid, expired, or exhausted invite code")
				return
			}
			usedDBInvite = true
		}
	}

	user, err := s.store.CreateUser(body.Email, body.Password, body.DisplayName)
	if errors.Is(err, store.ErrEmailTaken) {
		writeError(w, http.StatusConflict, err.Error())
		return
	}
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	if usedDBInvite {
		_ = s.store.ConsumeInviteCode(providedCode)
	}

	token, expires, err := s.store.CreateSession(user.ID, sessionTTL)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create session")
		return
	}
	setSessionCookie(w, r, token, expires)
	writeJSON(w, http.StatusCreated, map[string]any{"user": s.toAPIUser(user)})
}

func (s *Server) handleAuthLogin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}

	user, err := s.store.AuthenticateUser(body.Email, body.Password)
	if errors.Is(err, store.ErrInvalidCredentials) {
		writeError(w, http.StatusUnauthorized, err.Error())
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	token, expires, err := s.store.CreateSession(user.ID, sessionTTL)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create session")
		return
	}
	setSessionCookie(w, r, token, expires)
	writeJSON(w, http.StatusOK, map[string]any{"user": s.toAPIUser(user)})
}

func (s *Server) handleAuthLogout(w http.ResponseWriter, r *http.Request) {
	if cookie, err := r.Cookie(sessionCookieName); err == nil && cookie.Value != "" {
		_ = s.store.DeleteSession(cookie.Value)
	}
	clearSessionCookie(w)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleAuthMe(w http.ResponseWriter, r *http.Request) {
	u, ok := s.currentUser(r)
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{
			"user":           nil,
			"inviteRequired": s.isInviteRequired(),
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"user":           s.toAPIUser(u),
		"inviteRequired": s.isInviteRequired(),
	})
}

func (s *Server) handleGetActiveFilter(w http.ResponseWriter, r *http.Request) {
	u, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	state, err := s.store.GetActiveFilterState(u.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, state)
}

func (s *Server) handleSaveActiveFilter(w http.ResponseWriter, r *http.Request) {
	u, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	var body store.ActiveFilterState
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	if err := s.store.SaveActiveFilterState(u.ID, body); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleListSavedFilters(w http.ResponseWriter, r *http.Request) {
	u, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	filters, err := s.store.ListSavedFilters(u.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"filters": filters})
}

func (s *Server) handleUpsertSavedFilter(w http.ResponseWriter, r *http.Request) {
	u, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	var body struct {
		ID                string          `json:"id"`
		Name              string          `json:"name"`
		Kind              string          `json:"kind"`
		MapperFilterID    string          `json:"mapperFilterId"`
		SpareRoomFilterID string          `json:"spareroomFilterId"`
		Mapper            json.RawMessage `json:"mapper"`
		SpareRoom         json.RawMessage `json:"spareroom"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	saved, err := s.store.UpsertSavedFilter(u.ID, store.SavedFilter{
		ID:                body.ID,
		Name:              body.Name,
		Kind:              body.Kind,
		MapperFilterID:    body.MapperFilterID,
		SpareRoomFilterID: body.SpareRoomFilterID,
		MapperJSON:        body.Mapper,
		SpareRoomJSON:     body.SpareRoom,
	})
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	all, _ := s.store.ListSavedFilters(u.ID)
	writeJSON(w, http.StatusOK, map[string]any{
		"filter":  saved,
		"filters": all,
	})
}

func (s *Server) handleDeleteSavedFilter(w http.ResponseWriter, r *http.Request) {
	u, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeError(w, http.StatusBadRequest, "missing filter id")
		return
	}
	if err := s.store.DeleteSavedFilter(u.ID, id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	all, _ := s.store.ListSavedFilters(u.ID)
	writeJSON(w, http.StatusOK, map[string]any{"filters": all})
}
