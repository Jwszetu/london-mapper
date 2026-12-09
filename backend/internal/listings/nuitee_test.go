package listings

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"sync/atomic"
	"testing"

	"london-mapper/backend/internal/providers"
	"london-mapper/backend/internal/store"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func jsonResponse(status int, payload any) *http.Response {
	b, _ := json.Marshal(payload)
	return &http.Response{
		StatusCode: status,
		Header:     http.Header{"Content-Type": []string{"application/json"}},
		Body:       io.NopCloser(bytes.NewReader(b)),
	}
}

func TestNuiteeStaticSyncAndLiveRatesCaching(t *testing.T) {
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer st.Close()

	var ratesCalls atomic.Int32
	client := &http.Client{
		Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
			if r.Header.Get("X-API-Key") != "sand_test_key" {
				return jsonResponse(http.StatusUnauthorized, map[string]string{"error": "unauthorized"}), nil
			}
			switch r.URL.Path {
			case "/v3.0/data/hotels":
				return jsonResponse(http.StatusOK, map[string]any{
					"data": []map[string]any{
						{
							"id":               "lp999",
							"name":             "Canary Riverside Hotel",
							"hotelDescription": "<p>Great riverside stay</p>",
							"latitude":         51.5035,
							"longitude":        -0.0215,
							"address":          "46 Westferry Circus",
							"city":             "London",
							"zip":              "E14 8RS",
							"stars":            5,
							"rating":           8.8, // 0..10 -> should normalize to 4.4
							"reviewCount":      912,
							"main_photo":       "https://img.example/lp999.jpg",
							"chain":            "Independent",
						},
						{
							"id":        "lp-paris",
							"name":      "Outside London Hotel",
							"latitude":  48.8566,
							"longitude": 2.3522,
						},
					},
				}), nil
			case "/v3.0/hotels/rates":
				ratesCalls.Add(1)
				return jsonResponse(http.StatusOK, map[string]any{
					"data": []map[string]any{
						{
							"hotelId": "lp999",
							"roomTypes": []map[string]any{
								{
									"offerRetailRate": map[string]any{
										"amount":   320.0,
										"currency": "GBP",
									},
								},
							},
						},
					},
				}), nil
			default:
				return jsonResponse(http.StatusNotFound, map[string]string{"error": "not found"}), nil
			}
		}),
	}

	p := NewNuiteeProvider(st, "sand_test_key", "sandbox")
	p.SetBaseURL("https://nuitee.test")
	p.SetHTTPClient(client)

	if !p.Enabled() || p.Mode() != "sandbox" {
		t.Fatalf("expected enabled sandbox provider, got enabled=%v mode=%q", p.Enabled(), p.Mode())
	}

	syncRes, err := p.SyncLondonHotels(context.Background(), true, 5000)
	if err != nil {
		t.Fatalf("SyncLondonHotels: %v", err)
	}
	if syncRes.Synced != 1 || syncRes.Skipped != 1 {
		t.Fatalf("unexpected sync counts: %+v", syncRes)
	}

	hotels, err := st.QueryListings(store.ListingQuery{
		Category:        "short_stay",
		Sources:         []string{"nuitee"},
		IncludeUnpriced: true,
	})
	if err != nil || len(hotels) != 1 {
		t.Fatalf("expected 1 synced hotel, got len=%d err=%v", len(hotels), err)
	}
	if hotels[0].ID != "nuitee-lp999" || hotels[0].Rating != 4.4 || hotels[0].StarRating != 5 {
		t.Fatalf("unexpected synced hotel row: %+v", hotels[0])
	}

	// First live rate call hits upstream stub
	req := providers.LiveRateRequest{
		HotelIDs: []string{"nuitee-lp999"},
		CheckIn:  "2026-12-18",
		CheckOut: "2026-12-20", // 2 nights -> 320 / 2 = £160/nt
		Adults:   2,
		Currency: "GBP",
	}
	rates1, err := p.FetchRates(context.Background(), req)
	if err != nil || len(rates1) != 1 {
		t.Fatalf("FetchRates #1: rates=%+v err=%v", rates1, err)
	}
	if rates1[0].PricePerNight != 160 || rates1[0].TotalPrice != 320 || !rates1[0].IsSandbox {
		t.Fatalf("unexpected live rate: %+v", rates1[0])
	}
	if ratesCalls.Load() != 1 {
		t.Fatalf("expected 1 upstream call, got %d", ratesCalls.Load())
	}

	// Second identical call must hit the 30-min cache (0 additional upstream calls)
	rates2, err := p.FetchRates(context.Background(), req)
	if err != nil || len(rates2) != 1 || rates2[0].PricePerNight != 160 {
		t.Fatalf("FetchRates #2 cached: rates=%+v err=%v", rates2, err)
	}
	if ratesCalls.Load() != 1 {
		t.Fatalf("expected cache hit (still 1 upstream call), got %d", ratesCalls.Load())
	}
}

func TestNuiteeDisabledAndDateValidation(t *testing.T) {
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer st.Close()

	disabled := NewNuiteeProvider(st, "", "")
	if disabled.Enabled() || disabled.Mode() != "disabled" {
		t.Fatalf("expected disabled nuitee provider, got enabled=%v mode=%q", disabled.Enabled(), disabled.Mode())
	}
	if _, err := disabled.SyncLondonHotels(context.Background(), true, 100); err != providers.ErrProviderDisabled {
		t.Fatalf("expected ErrProviderDisabled, got %v", err)
	}

	if err := ValidateLiveRateDates("2026-12-18", "2026-12-20"); err != nil {
		t.Fatalf("expected valid dates, got %v", err)
	}
	if err := ValidateLiveRateDates("2026-12-20", "2026-12-18"); err == nil {
		t.Fatalf("expected error when checkOut <= checkIn")
	}
}
