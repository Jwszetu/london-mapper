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

	// 11. Listings and details require sign-in
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/api/listings", nil)
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 signed-out GET /api/listings, got %d", rec.Code)
	}

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/api/listings/sr-1/details", nil)
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 signed-out GET /api/listings/{id}/details, got %d", rec.Code)
	}

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/api/listings", nil)
	for _, c := range userCookies {
		req.AddCookie(c)
	}
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 signed-in GET /api/listings, got %d", rec.Code)
	}

	// 12. Sync status is admin-only
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/api/listings/sync/status", nil)
	for _, c := range userCookies {
		req.AddCookie(c)
	}
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 non-admin GET /api/listings/sync/status, got %d", rec.Code)
	}

	// 13. Strict CORS: untrusted Origin is NOT reflected
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/api/health", nil)
	req.Header.Set("Origin", "https://evil.example")
	handler.ServeHTTP(rec, req)
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "" {
		t.Fatalf("expected empty Access-Control-Allow-Origin for untrusted origin, got %q", got)
	}

	// 14. Rate limiter blocks rapid brute-force login attempts with 429
	rateHandler := newTestServer(t, config.Config{})
	got429 := false
	for i := 0; i < 15; i++ {
		rec = httptest.NewRecorder()
		req = httptest.NewRequest(http.MethodPost, "/api/auth/login", bytes.NewBufferString(`{"email":"x@y.com","password":"wrong"}`))
		req.RemoteAddr = "203.0.113.9:12345"
		rateHandler.ServeHTTP(rec, req)
		if rec.Code == http.StatusTooManyRequests {
			got429 = true
			break
		}
	}
	if !got429 {
		t.Fatalf("expected 429 Too Many Requests after repeated login attempts")
	}
}

func TestRBACAndPasswordReset(t *testing.T) {
	handler := newTestServer(t, config.Config{
		AdminEmails: []string{"boss@example.com"},
	})

	// Register admin + regular user
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/auth/register", bytes.NewBufferString(`{"email":"boss@example.com","password":"password123"}`))
	handler.ServeHTTP(rec, req)
	adminCookies := rec.Result().Cookies()

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/auth/register", bytes.NewBufferString(`{"email":"ops@example.com","password":"oldpassword1"}`))
	handler.ServeHTTP(rec, req)
	var opsReg struct {
		User apiUser `json:"user"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &opsReg)
	opsCookies := rec.Result().Cookies()

	// Admin promotes ops@example.com to operator
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/admin/users/"+opsReg.User.ID+"/role", bytes.NewBufferString(`{"role":"operator"}`))
	for _, c := range adminCookies {
		req.AddCookie(c)
	}
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 promoting to operator, got %d (%s)", rec.Code, rec.Body.String())
	}

	// Operator can view /api/admin/overview and /api/listings/sync/status, but NOT DELETE /api/listings
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/api/admin/overview", nil)
	for _, c := range opsCookies {
		req.AddCookie(c)
	}
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for operator /api/admin/overview, got %d", rec.Code)
	}

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodDelete, "/api/listings", nil)
	for _, c := range opsCookies {
		req.AddCookie(c)
	}
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for operator DELETE /api/listings, got %d", rec.Code)
	}

	// Admin generates a one-time reset token for ops@example.com
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/admin/users/"+opsReg.User.ID+"/reset-link", nil)
	for _, c := range adminCookies {
		req.AddCookie(c)
	}
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 generating reset link, got %d (%s)", rec.Code, rec.Body.String())
	}
	var resetGen struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &resetGen)
	if resetGen.Token == "" {
		t.Fatalf("expected non-empty reset token")
	}

	// Reset password with one-time token
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/auth/reset-password", bytes.NewBufferString(`{"token":"`+resetGen.Token+`","newPassword":"brandnewpassword"}`))
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 resetting password, got %d (%s)", rec.Code, rec.Body.String())
	}

	// Reusing the one-time token must fail
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/auth/reset-password", bytes.NewBufferString(`{"token":"`+resetGen.Token+`","newPassword":"anotherpassword"}`))
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 reusing reset token, got %d", rec.Code)
	}

	// New password works for login
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/auth/login", bytes.NewBufferString(`{"email":"ops@example.com","password":"brandnewpassword"}`))
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 logging in with new password, got %d", rec.Code)
	}
}
