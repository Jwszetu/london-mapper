package api

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"

	"london-mapper/backend/internal/config"
	"london-mapper/backend/internal/listings"
	"london-mapper/backend/internal/models"
	"london-mapper/backend/internal/providers"
	"london-mapper/backend/internal/router"
	"london-mapper/backend/internal/store"
)

func TestDevModeScrapersDisabledAndMultiSourceEndpoints(t *testing.T) {
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer st.Close()

	seededCounts, err := listings.SeedDevSupply(st)
	if err != nil {
		t.Fatalf("SeedDevSupply: %v", err)
	}
	if seededCounts["sample_rentals"] == 0 || seededCounts["inside_airbnb"] == 0 || seededCounts["nuitee"] == 0 {
		t.Fatalf("expected non-zero counts for all dev sources, got %+v", seededCounts)
	}

	cfg := config.Config{
		AppEnv:         "dev",
		EnableScrapers: false,
		SeedDevData:    true,
		NuiteeMode:     "mock",
		AdminEmails:    []string{"admin@example.com"},
	}
	eng := router.NewEngine(&models.NetworkSnapshot{})
	srv := NewServer(cfg, eng, nil, nil, nil, st)
	// Must be a safe no-op when ENABLE_SCRAPERS=false
	srv.StartDripScheduler()
	handler := srv.Handler()

	// 1. GET /api/providers/status reports dev mode, scrapers disabled, mock live rates, and counts
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/providers/status", nil)
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on /api/providers/status, got %d (%s)", rec.Code, rec.Body.String())
	}
	var statusBody struct {
		AppEnv           string                      `json:"appEnv"`
		ScrapersEnabled  bool                        `json:"scrapersEnabled"`
		LiveRatesEnabled bool                        `json:"liveRatesEnabled"`
		LiveRatesMode    string                      `json:"liveRatesMode"`
		CountsByCategory map[string]int              `json:"countsByCategory"`
		Providers        []providers.ProviderSummary `json:"providers"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &statusBody); err != nil {
		t.Fatalf("unmarshal status: %v", err)
	}
	if statusBody.AppEnv != "dev" || statusBody.ScrapersEnabled {
		t.Fatalf("unexpected env/scrapers flags: %+v", statusBody)
	}
	if !statusBody.LiveRatesEnabled || statusBody.LiveRatesMode != "mock" {
		t.Fatalf("expected mock live rates enabled, got %+v", statusBody)
	}
	if statusBody.CountsByCategory["rental"] == 0 || statusBody.CountsByCategory["short_stay"] == 0 {
		t.Fatalf("expected non-zero countsByCategory, got %+v", statusBody.CountsByCategory)
	}

	// Register bootstrap admin so we can test auth-gated & operator endpoints
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/auth/register", bytes.NewBufferString(`{"email":"admin@example.com","password":"password123"}`))
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("register admin failed: %d (%s)", rec.Code, rec.Body.String())
	}
	adminCookies := rec.Result().Cookies()

	// 2. GET /api/listings (no category param) defaults to rentals ONLY (backwards compatible)
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/api/listings", nil)
	for _, c := range adminCookies {
		req.AddCookie(c)
	}
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on GET /api/listings, got %d", rec.Code)
	}
	var rentalResp struct {
		Category string          `json:"category"`
		Listings []store.Listing `json:"listings"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &rentalResp)
	if rentalResp.Category != "rental" || len(rentalResp.Listings) != seededCounts["sample_rentals"] {
		t.Fatalf("expected %d rental listings, got category=%q count=%d", seededCounts["sample_rentals"], rentalResp.Category, len(rentalResp.Listings))
	}

	// 3. GET /api/listings?category=short_stay returns Inside Airbnb + Nuitée hotels
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/api/listings?category=short_stay&sources=inside_airbnb,nuitee&maxPrice=150", nil)
	for _, c := range adminCookies {
		req.AddCookie(c)
	}
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on short_stay listings, got %d (%s)", rec.Code, rec.Body.String())
	}
	var stayResp struct {
		Category string          `json:"category"`
		Listings []store.Listing `json:"listings"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &stayResp)
	if stayResp.Category != "short_stay" || len(stayResp.Listings) == 0 {
		t.Fatalf("expected non-empty short_stay listings, got %+v", stayResp)
	}
	foundHotel := false
	foundAirbnb := false
	for _, it := range stayResp.Listings {
		if it.Category != "short_stay" {
			t.Fatalf("unexpected non-short_stay listing returned: %+v", it)
		}
		if it.Source == "nuitee" {
			foundHotel = true
		}
		if it.Source == "inside_airbnb" {
			foundAirbnb = true
			if it.PriceAmount > 150 {
				t.Fatalf("expected airbnb price <= 150, got %d", it.PriceAmount)
			}
		}
	}
	if !foundHotel || !foundAirbnb {
		t.Fatalf("expected both unpriced nuitee hotels (includeUnpriced default true) and inside_airbnb stays; foundHotel=%v foundAirbnb=%v", foundHotel, foundAirbnb)
	}

	// 4. All live scraping & auto-drip enable endpoints must return 403 when ENABLE_SCRAPERS=false
	blockedEndpoints := []struct {
		path string
		body string
	}{
		{"/api/listings/scrape/spareroom", `{"postcodes":["E14"]}`},
		{"/api/listings/sync/london", `{}`},
		{"/api/listings/sync/radius", `{"anchors":["Canary Wharf"]}`},
		{"/api/admin/drip", `{"enabled":true}`},
	}
	for _, tc := range blockedEndpoints {
		rec = httptest.NewRecorder()
		req = httptest.NewRequest(http.MethodPost, tc.path, bytes.NewBufferString(tc.body))
		for _, c := range adminCookies {
			req.AddCookie(c)
		}
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("expected 403 for %s when ENABLE_SCRAPERS=false, got %d (%s)", tc.path, rec.Code, rec.Body.String())
		}
	}

	// 5. MockLiveRateProvider returns deterministic prices
	mockLP := providers.NewMockLiveRateProvider()
	rates1, err := mockLP.FetchRates(context.Background(), providers.LiveRateRequest{
		HotelIDs: []string{"lp-o2-ic", "lp-cw-novotel"},
		CheckIn:  "2026-12-18",
		CheckOut: "2026-12-20",
		Adults:   2,
	})
	rates2, _ := mockLP.FetchRates(context.Background(), providers.LiveRateRequest{
		HotelIDs: []string{"lp-o2-ic", "lp-cw-novotel"},
		CheckIn:  "2026-12-18",
		CheckOut: "2026-12-20",
		Adults:   2,
	})
	if err != nil || len(rates1) != 2 || rates1[0].PricePerNight != rates2[0].PricePerNight || rates1[0].TotalPrice != rates1[0].PricePerNight*2 {
		t.Fatalf("unexpected deterministic mock live rates: %+v vs %+v (err=%v)", rates1, rates2, err)
	}
}

func TestUserClipsLifecycleAndPrivacy(t *testing.T) {
	handler := newTestServer(t, config.Config{
		AppEnv:         "dev",
		EnableScrapers: false,
	})

	// Register Alice and Bob
	reg := func(email string) []*http.Cookie {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/api/auth/register", bytes.NewBufferString(`{"email":"`+email+`","password":"password123"}`))
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusCreated {
			t.Fatalf("register %s failed: %d (%s)", email, rec.Code, rec.Body.String())
		}
		return rec.Result().Cookies()
	}
	alice := reg("alice@example.com")
	bob := reg("bob@example.com")

	// Reject javascript: URL
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/user/clips", bytes.NewBufferString(`{"title":"Bad","url":"javascript:alert(1)","lat":51.5,"lon":0.0}`))
	for _, c := range alice {
		req.AddCookie(c)
	}
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid URL scheme, got %d", rec.Code)
	}

	// Alice creates a short_stay clip
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/user/clips", bytes.NewBufferString(`{"category":"short_stay","stayType":"hotel","title":"Booking.com O2 Find","url":"https://www.booking.com/hotel/gb/example.html","priceAmount":128,"area":"Greenwich","lat":51.499,"lon":0.005}`))
	for _, c := range alice {
		req.AddCookie(c)
	}
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 creating clip, got %d (%s)", rec.Code, rec.Body.String())
	}
	var created struct {
		Listing store.Listing `json:"listing"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &created)
	if created.Listing.ID == "" || created.Listing.Source != "clip" || created.Listing.PriceAmount != 128 {
		t.Fatalf("unexpected created clip: %+v", created.Listing)
	}

	// Bob cannot see Alice's clip in GET /api/listings?category=short_stay&sources=clip
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/api/listings?category=short_stay&sources=clip", nil)
	for _, c := range bob {
		req.AddCookie(c)
	}
	handler.ServeHTTP(rec, req)
	var bobList struct {
		Listings []store.Listing `json:"listings"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &bobList)
	if len(bobList.Listings) != 0 {
		t.Fatalf("Bob should not see Alice's clip, got %+v", bobList.Listings)
	}

	// Bob cannot delete Alice's clip
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodDelete, "/api/user/clips/"+created.Listing.ID, nil)
	for _, c := range bob {
		req.AddCookie(c)
	}
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 when Bob tries to delete Alice's clip, got %d", rec.Code)
	}

	// Alice deletes her own clip
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodDelete, "/api/user/clips/"+created.Listing.ID, nil)
	for _, c := range alice {
		req.AddCookie(c)
	}
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 when Alice deletes her clip, got %d (%s)", rec.Code, rec.Body.String())
	}
}

func TestAdminInsideAirbnbMultipartImport(t *testing.T) {
	handler := newTestServer(t, config.Config{
		AppEnv:         "dev",
		EnableScrapers: false,
		AdminEmails:    []string{"admin@example.com"},
	})

	reg := func(email string) []*http.Cookie {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/api/auth/register", bytes.NewBufferString(`{"email":"`+email+`","password":"password123"}`))
		handler.ServeHTTP(rec, req)
		return rec.Result().Cookies()
	}
	admin := reg("admin@example.com")
	regular := reg("regular@example.com")

	buildUploadReq := func(cookies []*http.Cookie) *http.Request {
		var gzBuf bytes.Buffer
		gzw := gzip.NewWriter(&gzBuf)
		_, _ = gzw.Write([]byte("id,name,neighbourhood,latitude,longitude,room_type,price,minimum_nights,number_of_reviews,availability_365\n7771,\"Canary Wharf Studio\",Tower Hamlets,51.5030,-0.0190,Entire home/apt,\"$155.00\",1,42,200\n"))
		_ = gzw.Close()

		var body bytes.Buffer
		mw := multipart.NewWriter(&body)
		_ = mw.WriteField("snapshotDate", "2026-10-15")
		_ = mw.WriteField("replace", "true")
		fw, _ := mw.CreateFormFile("file", "listings.csv.gz")
		_, _ = fw.Write(gzBuf.Bytes())
		_ = mw.Close()

		req := httptest.NewRequest(http.MethodPost, "/api/admin/providers/inside-airbnb/import", &body)
		req.Header.Set("Content-Type", mw.FormDataContentType())
		for _, c := range cookies {
			req.AddCookie(c)
		}
		return req
	}

	// Regular user is forbidden
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, buildUploadReq(regular))
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for regular user, got %d", rec.Code)
	}

	// Admin upload succeeds
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, buildUploadReq(admin))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for admin upload, got %d (%s)", rec.Code, rec.Body.String())
	}
	var importRes listings.InsideAirbnbImportResult
	_ = json.Unmarshal(rec.Body.Bytes(), &importRes)
	if importRes.Imported != 1 || importRes.SnapshotDate != "2026-10-15" {
		t.Fatalf("unexpected import result: %+v", importRes)
	}

	// Imported stay is immediately queryable in Short Stays
	rec = httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/listings?category=short_stay&sources=inside_airbnb", nil)
	for _, c := range regular {
		req.AddCookie(c)
	}
	handler.ServeHTTP(rec, req)
	var listResp struct {
		Listings []store.Listing `json:"listings"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &listResp)
	if len(listResp.Listings) != 1 || listResp.Listings[0].ID != "ia-7771" || listResp.Listings[0].PriceAmount != 155 {
		t.Fatalf("unexpected imported stay listing: %+v", listResp.Listings)
	}
}

func TestNuiteeAdminSyncAndLiveRatesEndpoint(t *testing.T) {
	handler := newTestServer(t, config.Config{
		AppEnv:         "dev",
		EnableScrapers: false,
		NuiteeMode:     "mock",
		AdminEmails:    []string{"admin@example.com"},
	})

	reg := func(email string) []*http.Cookie {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/api/auth/register", bytes.NewBufferString(`{"email":"`+email+`","password":"password123"}`))
		handler.ServeHTTP(rec, req)
		return rec.Result().Cookies()
	}
	admin := reg("admin@example.com")
	user := reg("user@example.com")

	// Regular user cannot trigger admin Nuitée sync -> 403
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/admin/providers/nuitee/sync", bytes.NewBufferString(`{"replace":true}`))
	for _, c := range user {
		req.AddCookie(c)
	}
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for regular user nuitee sync, got %d", rec.Code)
	}

	// Admin triggers mock Nuitée sync -> 200
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/admin/providers/nuitee/sync", bytes.NewBufferString(`{"replace":true}`))
	for _, c := range admin {
		req.AddCookie(c)
	}
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for admin nuitee sync, got %d (%s)", rec.Code, rec.Body.String())
	}

	// Non-admin user is forbidden from calling /api/stays/live-rates -> 403
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(
		http.MethodPost,
		"/api/stays/live-rates",
		bytes.NewBufferString(`{"hotelIds":["nuitee-lp-o2-ic","nuitee-lp-cw-novotel"],"checkIn":"2026-12-18","checkOut":"2026-12-20","adults":2}`),
	)
	for _, c := range user {
		req.AddCookie(c)
	}
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for non-admin on /api/stays/live-rates, got %d (%s)", rec.Code, rec.Body.String())
	}

	// Admin fetches live hotel rates in mock mode -> 200 keyed by listing ID
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(
		http.MethodPost,
		"/api/stays/live-rates",
		bytes.NewBufferString(`{"hotelIds":["nuitee-lp-o2-ic","nuitee-lp-cw-novotel"],"checkIn":"2026-12-18","checkOut":"2026-12-20","adults":2}`),
	)
	for _, c := range admin {
		req.AddCookie(c)
	}
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for admin on /api/stays/live-rates, got %d (%s)", rec.Code, rec.Body.String())
	}
	var ratesResp struct {
		Mode  string                        `json:"mode"`
		Count int                           `json:"count"`
		Rates map[string]providers.LiveRate `json:"rates"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &ratesResp)
	if ratesResp.Mode != "mock" || ratesResp.Count != 2 || ratesResp.Rates["nuitee-lp-o2-ic"].PricePerNight <= 0 {
		t.Fatalf("unexpected live rates response: %+v", ratesResp)
	}

	// Disabled Nuitée server returns 503 on /api/stays/live-rates for admin
	disabledHandler := newTestServer(t, config.Config{AppEnv: "production", EnableScrapers: true, AdminEmails: []string{"u@example.com"}})
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/auth/register", bytes.NewBufferString(`{"email":"u@example.com","password":"password123"}`))
	disabledHandler.ServeHTTP(rec, req)
	uCookies := rec.Result().Cookies()

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/stays/live-rates", bytes.NewBufferString(`{"hotelIds":["nuitee-lp-o2-ic"],"checkIn":"2026-12-18","checkOut":"2026-12-20","adults":2}`))
	for _, c := range uCookies {
		req.AddCookie(c)
	}
	disabledHandler.ServeHTTP(rec, req)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 when Nuitée disabled, got %d", rec.Code)
	}
}
