package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"london-mapper/backend/internal/config"
	"london-mapper/backend/internal/models"
	"london-mapper/backend/internal/router"
	"london-mapper/backend/internal/store"
)

func newTestServer(t *testing.T, cfg config.Config) http.Handler {
	t.Helper()
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open memory sqlite: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })
	eng := router.NewEngine(&models.NetworkSnapshot{})
	srv := NewServer(cfg, eng, nil, nil, nil, st)
	return srv.Handler()
}

func TestInviteGateAndAdminEndpoints(t *testing.T) {
	handler := newTestServer(t, config.Config{
		AdminEmails: []string{"boss@example.com"},
		InviteCode:  "BETA-2026",
	})

	// 1. GET /api/auth/me reports inviteRequired: true when signed out
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/auth/me", nil)
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
	var meBody struct {
		User           *apiUser `json:"user"`
		InviteRequired bool     `json:"inviteRequired"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &meBody)
	if !meBody.InviteRequired || meBody.User != nil {
		t.Fatalf("unexpected /api/auth/me: %+v", meBody)
	}

	// 2. Register without invite code -> 403
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/auth/register", bytes.NewBufferString(`{"email":"user@example.com","password":"password123"}`))
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 without invite code, got %d", rec.Code)
	}

	// 3. Register regular user with valid invite code -> 201
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/auth/register", bytes.NewBufferString(`{"email":"user@example.com","password":"password123","inviteCode":"BETA-2026"}`))
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 with valid invite code, got %d (%s)", rec.Code, rec.Body.String())
	}
	userCookies := rec.Result().Cookies()

	// 4. Signed-out request to admin endpoint -> 401
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodDelete, "/api/listings", nil)
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 signed-out DELETE /api/listings, got %d", rec.Code)
	}

	// 5. Regular user request to admin endpoints -> 403
	for _, tc := range []struct {
		method string
		path   string
	}{
		{http.MethodDelete, "/api/listings"},
		{http.MethodPost, "/api/listings/sync/london"},
		{http.MethodPost, "/api/listings/sync/radius"},
		{http.MethodPost, "/api/listings/sync/stop"},
		{http.MethodPost, "/api/listings/seed"},
		{http.MethodPost, "/api/network/refresh"},
	} {
		rec = httptest.NewRecorder()
		req = httptest.NewRequest(tc.method, tc.path, nil)
		for _, c := range userCookies {
			req.AddCookie(c)
		}
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("expected 403 for non-admin %s %s, got %d", tc.method, tc.path, rec.Code)
		}
	}

	// 6. Register admin user -> isAdmin: true and DELETE /api/listings succeeds
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/auth/register", bytes.NewBufferString(`{"email":"boss@example.com","password":"password123","inviteCode":"BETA-2026"}`))
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 for admin register, got %d", rec.Code)
	}
	var regBody struct {
		User apiUser `json:"user"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &regBody)
	if !regBody.User.IsAdmin {
		t.Fatalf("expected admin user to have isAdmin=true")
	}
	adminCookies := rec.Result().Cookies()

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodDelete, "/api/listings", nil)
	for _, c := range adminCookies {
		req.AddCookie(c)
	}
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for admin DELETE /api/listings, got %d (%s)", rec.Code, rec.Body.String())
	}

	// 7. Non-admin cannot access /api/admin/overview -> 403
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/api/admin/overview", nil)
	for _, c := range userCookies {
		req.AddCookie(c)
	}
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for non-admin /api/admin/overview, got %d", rec.Code)
	}

	// 8. Admin creates a 1-use DB invite code with 24h TTL
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/admin/invites", bytes.NewBufferString(`{"label":"Friend","maxUses":1,"ttlHours":24}`))
	for _, c := range adminCookies {
		req.AddCookie(c)
	}
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 creating invite, got %d (%s)", rec.Code, rec.Body.String())
	}
	var invRes struct {
		Invite store.InviteCode `json:"invite"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &invRes)
	if invRes.Invite.Code == "" || invRes.Invite.ExpiresAt == "" {
		t.Fatalf("expected generated code + expiresAt, got %+v", invRes.Invite)
	}

	// 9. First user registers with the DB invite code -> 201
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/auth/register", bytes.NewBufferString(`{"email":"friend1@example.com","password":"password123","inviteCode":"`+invRes.Invite.Code+`"}`))
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 registering with DB invite, got %d (%s)", rec.Code, rec.Body.String())
	}

	// 10. Second user tries to reuse exhausted 1-use DB invite -> 403
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/auth/register", bytes.NewBufferString(`{"email":"friend2@example.com","password":"password123","inviteCode":"`+invRes.Invite.Code+`"}`))
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 on exhausted DB invite, got %d", rec.Code)
	}
}
