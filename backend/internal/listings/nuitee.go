package listings

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"london-mapper/backend/internal/providers"
	"london-mapper/backend/internal/store"
)

const defaultNuiteeBaseURL = "https://api.liteapi.travel"

type nuiteeCacheEntry struct {
	rate      providers.LiveRate
	expiresAt time.Time
}

// NuiteeProvider integrates Nuitée Connect (formerly LiteAPI) for:
//  1. Static London hotel directory sync (GET /v3.0/data/hotels)
//  2. On-demand batched live hotel rates (POST /v3.0/hotels/rates) with a 30-min TTL cache
//
// Supported modes:
//   - "mock": offline deterministic fixtures & mock live rates (local dev / tests)
//   - "sandbox": real Nuitée Connect calls using a free sandbox API key
//   - "live": real Nuitée Connect calls using a production API key
//   - "disabled" (when no key and not mock): cleanly inactive
type NuiteeProvider struct {
	store      *store.Store
	apiKey     string
	mode       string // "mock" | "sandbox" | "live" | "disabled"
	baseURL    string
	httpClient *http.Client
	mockRates  *providers.MockLiveRateProvider

	cacheMu sync.RWMutex
	cache   map[string]nuiteeCacheEntry
}

func NewNuiteeProvider(st *store.Store, apiKey, mode string) *NuiteeProvider {
	normMode := strings.ToLower(strings.TrimSpace(mode))
	key := strings.TrimSpace(apiKey)
	switch normMode {
	case "mock":
	case "sandbox", "live":
		if key == "" {
			normMode = "disabled"
		}
	default:
		if key != "" {
			if strings.HasPrefix(strings.ToLower(key), "sand_") {
				normMode = "sandbox"
			} else {
				normMode = "live"
			}
		} else {
			normMode = "disabled"
		}
	}

	return &NuiteeProvider{
		store:   st,
		apiKey:  key,
		mode:    normMode,
		baseURL: defaultNuiteeBaseURL,
		httpClient: &http.Client{
			Timeout: 25 * time.Second,
		},
		mockRates: providers.NewMockLiveRateProvider(),
		cache:     make(map[string]nuiteeCacheEntry),
	}
}

// SetBaseURL overrides the upstream API base URL (used in tests).
func (p *NuiteeProvider) SetBaseURL(u string) {
	p.baseURL = strings.TrimRight(strings.TrimSpace(u), "/")
}

// SetHTTPClient overrides the HTTP client (used for in-memory RoundTripper tests).
func (p *NuiteeProvider) SetHTTPClient(c *http.Client) {
	if c != nil {
		p.httpClient = c
	}
}

func (p *NuiteeProvider) Name() string               { return "nuitee" }
func (p *NuiteeProvider) Category() providers.Category { return providers.CategoryShortStay }
func (p *NuiteeProvider) Mode() string               { return p.mode }
func (p *NuiteeProvider) Enabled() bool              { return p.mode != "disabled" }

type NuiteeSyncResult struct {
	Synced      int    `json:"synced"`
	Skipped     int    `json:"skipped"`
	Mode        string `json:"mode"`
	Attribution string `json:"attribution"`
}

func (p *NuiteeProvider) Sync(ctx context.Context, opts providers.SyncOptions) (providers.SyncResult, error) {
	res, err := p.SyncLondonHotels(ctx, opts.Replace, 5000)
	if err != nil {
		return providers.SyncResult{}, err
	}
	return providers.SyncResult{
		Provider:    p.Name(),
		Category:    p.Category(),
		ItemsSeen:   res.Synced + res.Skipped,
		ItemsSaved:  res.Synced,
		Attribution: res.Attribution,
		SyncedAt:    time.Now().UTC(),
	}, nil
}

// SyncLondonHotels populates SQLite with London static hotels via GET /v3.0/data/hotels
// (or SampleNuiteeHotels when running in mock mode).
func (p *NuiteeProvider) SyncLondonHotels(ctx context.Context, replace bool, limit int) (NuiteeSyncResult, error) {
	if !p.Enabled() {
		return NuiteeSyncResult{}, providers.ErrProviderDisabled
	}
	if limit <= 0 || limit > 5000 {
		limit = 5000
	}

	if p.mode == "mock" {
		if replace {
			if err := p.store.ClearListingsBySource("nuitee"); err != nil {
				return NuiteeSyncResult{}, err
			}
		}
		hotels := SampleNuiteeHotels()
		n, err := p.store.UpsertListings(hotels)
		if err != nil {
			return NuiteeSyncResult{}, err
		}
		attr := "Nuitée Connect (mock dev fixtures)"
		_ = p.store.UpsertProviderSyncStatus(store.ProviderSyncStatus{
			Provider:     "nuitee",
			Category:     "short_stay",
			LastSyncedAt: time.Now().UTC().Format(time.RFC3339),
			Attribution:  attr,
			ItemCount:    n,
		})
		return NuiteeSyncResult{
			Synced:      n,
			Skipped:     0,
			Mode:        p.mode,
			Attribution: attr,
		}, nil
	}

	q := url.Values{}
	q.Set("countryCode", "GB")
	q.Set("cityName", "London")
	q.Set("limit", fmt.Sprintf("%d", limit))

	reqURL := p.baseURL + "/v3.0/data/hotels?" + q.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, reqURL, nil)
	if err != nil {
		return NuiteeSyncResult{}, err
	}
	req.Header.Set("X-API-Key", p.apiKey)
	req.Header.Set("Accept", "application/json")

	resp, err := p.httpClient.Do(req)
	if err != nil {
		return NuiteeSyncResult{}, fmt.Errorf("nuitee static hotels request: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		bodySnippet, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return NuiteeSyncResult{}, fmt.Errorf("nuitee returned HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(bodySnippet)))
	}

	var payload struct {
		Data []struct {
			ID          string  `json:"id"`
			Name        string  `json:"name"`
			Description string  `json:"hotelDescription"`
			Latitude    float64 `json:"latitude"`
			Longitude   float64 `json:"longitude"`
			Address     string  `json:"address"`
			City        string  `json:"city"`
			Zip         string  `json:"zip"`
			Stars       float64 `json:"stars"`
			Rating      float64 `json:"rating"`
			ReviewCount int     `json:"reviewCount"`
			MainPhoto   string  `json:"main_photo"`
			Chain       string  `json:"chain"`
		} `json:"data"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 64<<20)).Decode(&payload); err != nil {
		return NuiteeSyncResult{}, fmt.Errorf("decode nuitee hotels response: %w", err)
	}

	if replace {
		if err := p.store.ClearListingsBySource("nuitee"); err != nil {
			return NuiteeSyncResult{}, err
		}
	}

	const batchSize = 1000
	batch := make([]store.Listing, 0, batchSize)
	synced := 0
	skipped := 0

	flush := func() error {
		if len(batch) == 0 {
			return nil
		}
		n, err := p.store.UpsertListings(batch)
		if err != nil {
			return err
		}
		synced += n
		batch = batch[:0]
		return nil
	}

	for _, h := range payload.Data {
		id := strings.TrimSpace(h.ID)
		name := strings.TrimSpace(h.Name)
		if id == "" || name == "" || h.Latitude < 51.20 || h.Latitude > 51.75 || h.Longitude < -0.60 || h.Longitude > 0.40 {
			skipped++
			continue
		}

		rating := h.Rating
		if rating > 5.0 {
			// Nuitée guest ratings are often on a 0..10 scale; normalize to 0..5
			rating = rating / 2.0
		}
		if rating < 0 {
			rating = 0
		}
		rating = math.Round(rating*100) / 100

		stars := int(math.Round(h.Stars))
		if stars < 0 {
			stars = 0
		}
		if stars > 5 {
			stars = 5
		}

		attrs := map[string]any{
			"nuitee_hotel_id": id,
		}
		if chain := strings.TrimSpace(h.Chain); chain != "" {
			attrs["chain_name"] = chain
		}
		if addr := strings.TrimSpace(h.Address); addr != "" {
			attrs["address"] = addr
		}
		attrBytes, _ := json.Marshal(attrs)

		desc := cleanInsideAirbnbDescription(h.Description)
		if desc == "" && h.Address != "" {
			desc = strings.TrimSpace(h.Address)
		}

		batch = append(batch, store.Listing{
			ID:             "nuitee-" + id,
			Source:         "nuitee",
			Category:       "short_stay",
			StayType:       "hotel",
			Title:          name,
			Description:    desc,
			PriceAmount:    0,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Hotel",
			Area:           strings.TrimSpace(h.City),
			Postcode:       strings.ToUpper(strings.TrimSpace(h.Zip)),
			Lat:            h.Latitude,
			Lon:            h.Longitude,
			URL:            "https://www.google.com/travel/hotels?q=" + url.QueryEscape(name+" London"),
			ImageURL:       strings.TrimSpace(h.MainPhoto),
			Status:         "active",
			Rating:         rating,
			ReviewCount:    max(0, h.ReviewCount),
			StarRating:     stars,
			AttributesJSON: string(attrBytes),
		})

		if len(batch) >= batchSize {
			if err := flush(); err != nil {
				return NuiteeSyncResult{}, err
			}
		}
	}
	if err := flush(); err != nil {
		return NuiteeSyncResult{}, err
	}

	attr := "Nuitée Connect"
	if p.mode == "sandbox" {
		attr = "Nuitée Connect (sandbox)"
	}
	_ = p.store.UpsertProviderSyncStatus(store.ProviderSyncStatus{
		Provider:     "nuitee",
		Category:     "short_stay",
		LastSyncedAt: time.Now().UTC().Format(time.RFC3339),
		Attribution:  attr,
		ItemCount:    synced,
	})

	return NuiteeSyncResult{
		Synced:      synced,
		Skipped:     skipped,
		Mode:        p.mode,
		Attribution: attr,
	}, nil
}

// FetchRates queries batched live nightly rates (max 200 hotels per request) with a
// 30-minute per-(hotel, dates, adults) cache to keep look-to-book ratios minimal.
func (p *NuiteeProvider) FetchRates(ctx context.Context, req providers.LiveRateRequest) ([]providers.LiveRate, error) {
	if !p.Enabled() {
		return nil, providers.ErrProviderDisabled
	}
	if len(req.HotelIDs) == 0 {
		return []providers.LiveRate{}, nil
	}
	if req.Adults <= 0 {
		req.Adults = 2
	}
	if req.Currency == "" {
		req.Currency = "GBP"
	}

	// Deduplicate and cap at 200 hotel IDs per request
	uniqueIDs := make([]string, 0, min(len(req.HotelIDs), 200))
	seen := make(map[string]bool, len(req.HotelIDs))
	for _, raw := range req.HotelIDs {
		id := strings.TrimPrefix(strings.TrimSpace(raw), "nuitee-")
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		uniqueIDs = append(uniqueIDs, id)
		if len(uniqueIDs) >= 200 {
			break
		}
	}

	now := time.Now()
	out := make([]providers.LiveRate, 0, len(uniqueIDs))
	missing := make([]string, 0, len(uniqueIDs))

	p.cacheMu.RLock()
	for _, id := range uniqueIDs {
		key := nuiteeRateCacheKey(id, req.CheckIn, req.CheckOut, req.Adults, req.Currency)
		if entry, ok := p.cache[key]; ok && now.Before(entry.expiresAt) {
			out = append(out, entry.rate)
		} else {
			missing = append(missing, id)
		}
	}
	p.cacheMu.RUnlock()

	if len(missing) == 0 {
		return out, nil
	}

	var fetched []providers.LiveRate
	var err error
	if p.mode == "mock" {
		fetched, err = p.mockRates.FetchRates(ctx, providers.LiveRateRequest{
			HotelIDs: missing,
			CheckIn:  req.CheckIn,
			CheckOut: req.CheckOut,
			Adults:   req.Adults,
			Currency: req.Currency,
		})
	} else {
		fetched, err = p.fetchUpstreamRates(ctx, missing, req.CheckIn, req.CheckOut, req.Adults, req.Currency)
	}
	if err != nil {
		return nil, err
	}

	exp := time.Now().Add(30 * time.Minute)
	p.cacheMu.Lock()
	// Prevent unbounded cache growth
	if len(p.cache) > 10000 {
		for k, v := range p.cache {
			if now.After(v.expiresAt) {
				delete(p.cache, k)
			}
		}
	}
	for _, r := range fetched {
		key := nuiteeRateCacheKey(r.HotelID, req.CheckIn, req.CheckOut, req.Adults, req.Currency)
		p.cache[key] = nuiteeCacheEntry{rate: r, expiresAt: exp}
		out = append(out, r)
	}
	p.cacheMu.Unlock()

	return out, nil
}

func (p *NuiteeProvider) fetchUpstreamRates(
	ctx context.Context,
	hotelIDs []string,
	checkIn, checkOut string,
	adults int,
	currency string,
) ([]providers.LiveRate, error) {
	bodyObj := map[string]any{
		"hotelIds":         hotelIDs,
		"checkin":          checkIn,
		"checkout":         checkOut,
		"occupancies":      []map[string]int{{"adults": adults}},
		"currency":         currency,
		"guestNationality": "GB",
		"maxRatesPerHotel": 1,
	}
	bodyBytes, err := json.Marshal(bodyObj)
	if err != nil {
		return nil, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.baseURL+"/v3.0/hotels/rates", bytes.NewReader(bodyBytes))
	if err != nil {
		return nil, err
	}
	req.Header.Set("X-API-Key", p.apiKey)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	resp, err := p.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("nuitee live rates request: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		snippet, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return nil, fmt.Errorf("nuitee live rates returned HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(snippet)))
	}

	var payload struct {
		Data []struct {
			HotelID   string `json:"hotelId"`
			RoomTypes []struct {
				OfferRetailRate struct {
					Amount   float64 `json:"amount"`
					Currency string  `json:"currency"`
				} `json:"offerRetailRate"`
				Rates []struct {
					RetailRate struct {
						Total []struct {
							Amount   float64 `json:"amount"`
							Currency string  `json:"currency"`
						} `json:"total"`
					} `json:"retailRate"`
				} `json:"rates"`
			} `json:"roomTypes"`
		} `json:"data"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 16<<20)).Decode(&payload); err != nil {
		return nil, fmt.Errorf("decode nuitee rates response: %w", err)
	}

	nights := nightsBetweenYMD(checkIn, checkOut)
	out := make([]providers.LiveRate, 0, len(payload.Data))
	for _, h := range payload.Data {
		bestTotal := 0.0
		bestCurrency := currency
		for _, rt := range h.RoomTypes {
			if rt.OfferRetailRate.Amount > 0 && (bestTotal == 0 || rt.OfferRetailRate.Amount < bestTotal) {
				bestTotal = rt.OfferRetailRate.Amount
				if rt.OfferRetailRate.Currency != "" {
					bestCurrency = rt.OfferRetailRate.Currency
				}
			}
			for _, rate := range rt.Rates {
				for _, tot := range rate.RetailRate.Total {
					if tot.Amount > 0 && (bestTotal == 0 || tot.Amount < bestTotal) {
						bestTotal = tot.Amount
						if tot.Currency != "" {
							bestCurrency = tot.Currency
						}
					}
				}
			}
		}
		if bestTotal <= 0 {
			continue
		}
		totalInt := int(math.Round(bestTotal))
		perNight := int(math.Round(bestTotal / float64(nights)))
		if perNight < 1 {
			perNight = 1
		}
		out = append(out, providers.LiveRate{
			HotelID:       h.HotelID,
			PricePerNight: perNight,
			TotalPrice:    totalInt,
			Currency:      bestCurrency,
			Available:     true,
			IsSandbox:     p.mode == "sandbox",
			Provider:      "nuitee",
		})
	}
	return out, nil
}

func nuiteeRateCacheKey(hotelID, checkIn, checkOut string, adults int, currency string) string {
	return fmt.Sprintf("%s|%s|%s|%d|%s", hotelID, checkIn, checkOut, adults, currency)
}

func nightsBetweenYMD(checkIn, checkOut string) int {
	t1, err1 := time.Parse("2006-01-02", checkIn)
	t2, err2 := time.Parse("2006-01-02", checkOut)
	if err1 != nil || err2 != nil {
		return 1
	}
	days := int(t2.Sub(t1).Hours() / 24)
	if days < 1 {
		return 1
	}
	return days
}

// ValidateLiveRateDates ensures checkIn/checkOut are valid YYYY-MM-DD strings with checkOut > checkIn.
func ValidateLiveRateDates(checkIn, checkOut string) error {
	t1, err1 := time.Parse("2006-01-02", strings.TrimSpace(checkIn))
	t2, err2 := time.Parse("2006-01-02", strings.TrimSpace(checkOut))
	if err1 != nil || err2 != nil {
		return errors.New("checkIn and checkOut must be valid YYYY-MM-DD dates")
	}
	if !t2.After(t1) {
		return errors.New("checkOut must be after checkIn")
	}
	if t2.Sub(t1) > 30*24*time.Hour {
		return errors.New("stay length cannot exceed 30 nights")
	}
	return nil
}
