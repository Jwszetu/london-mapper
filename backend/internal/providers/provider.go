package providers

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"sort"
	"sync"
	"time"
)

// Category differentiates long-term rentals from short-term stays.
type Category string

const (
	CategoryRental    Category = "rental"
	CategoryShortStay Category = "short_stay"
)

var (
	ErrProviderDisabled = errors.New("provider is disabled in this environment")
	ErrProviderNotFound = errors.New("provider not registered")
)

// SyncOptions carries provider-specific parameters for a catalog sync trigger.
type SyncOptions struct {
	SourceURL string
	FilePath  string
	Replace   bool
}

// SyncResult summarizes the outcome of a catalog sync.
type SyncResult struct {
	Provider     string
	Category     Category
	ItemsSeen    int
	ItemsSaved   int
	SnapshotDate string
	Attribution  string
	SyncedAt     time.Time
}

// CatalogProvider represents a source that populates the normalized listings store
// (e.g., SpareRoom auto-drip, Inside Airbnb CSV snapshot, Nuitée static hotel directory).
type CatalogProvider interface {
	Name() string
	Category() Category
	Enabled() bool
	Sync(ctx context.Context, opts SyncOptions) (SyncResult, error)
}

// LiveRateRequest queries date-specific nightly rates for a batch of hotel IDs.
type LiveRateRequest struct {
	HotelIDs []string `json:"hotelIds"`
	CheckIn  string   `json:"checkIn"`  // YYYY-MM-DD
	CheckOut string   `json:"checkOut"` // YYYY-MM-DD
	Adults   int      `json:"adults"`
	Currency string   `json:"currency,omitempty"`
}

// LiveRate is a normalized date-scoped rate returned by a LiveRateProvider.
type LiveRate struct {
	HotelID       string `json:"hotelId"`
	PricePerNight int    `json:"pricePerNight"`
	TotalPrice    int    `json:"totalPrice"`
	Currency      string `json:"currency"`
	Available     bool   `json:"available"`
	IsSandbox     bool   `json:"isSandbox,omitempty"`
	Provider      string `json:"provider"`
}

// LiveRateProvider is an optional capability for real-time date-scoped pricing
// (e.g., Nuitée Connect /v3.0/hotels/rates or a mock provider in dev/test).
type LiveRateProvider interface {
	Name() string
	Mode() string // "mock" | "sandbox" | "live" | "disabled"
	Enabled() bool
	FetchRates(ctx context.Context, req LiveRateRequest) ([]LiveRate, error)
}

// ProviderSummary is exposed by GET /api/providers/status.
type ProviderSummary struct {
	Name         string   `json:"name"`
	Category     Category `json:"category"`
	Enabled      bool     `json:"enabled"`
	ItemCount    int      `json:"itemCount"`
	LastSyncedAt string   `json:"lastSyncedAt,omitempty"`
	SnapshotDate string   `json:"snapshotDate,omitempty"`
	Attribution  string   `json:"attribution,omitempty"`
	LastError    string   `json:"lastError,omitempty"`
}

// Registry holds all registered catalog providers and the optional live rate provider.
type Registry struct {
	mu      sync.RWMutex
	catalog map[string]CatalogProvider
	live    LiveRateProvider
}

func NewRegistry() *Registry {
	return &Registry{
		catalog: make(map[string]CatalogProvider),
	}
}

func (r *Registry) RegisterCatalog(p CatalogProvider) {
	if p == nil {
		return
	}
	r.mu.Lock()
	r.catalog[p.Name()] = p
	r.mu.Unlock()
}

func (r *Registry) GetCatalog(name string) (CatalogProvider, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	p, ok := r.catalog[name]
	return p, ok
}

func (r *Registry) ListCatalog() []CatalogProvider {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]CatalogProvider, 0, len(r.catalog))
	for _, p := range r.catalog {
		out = append(out, p)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Category() != out[j].Category() {
			return out[i].Category() < out[j].Category()
		}
		return out[i].Name() < out[j].Name()
	})
	return out
}

func (r *Registry) SetLiveRateProvider(p LiveRateProvider) {
	r.mu.Lock()
	r.live = p
	r.mu.Unlock()
}

func (r *Registry) LiveRateProvider() LiveRateProvider {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return r.live
}

// MockLiveRateProvider returns deterministic nightly rates for dev & automated testing
// without hitting external hotel APIs or requiring an API key.
type MockLiveRateProvider struct{}

func NewMockLiveRateProvider() *MockLiveRateProvider {
	return &MockLiveRateProvider{}
}

func (m *MockLiveRateProvider) Name() string  { return "nuitee" }
func (m *MockLiveRateProvider) Mode() string  { return "mock" }
func (m *MockLiveRateProvider) Enabled() bool { return true }

func (m *MockLiveRateProvider) FetchRates(_ context.Context, req LiveRateRequest) ([]LiveRate, error) {
	nights := nightsBetween(req.CheckIn, req.CheckOut)
	currency := req.Currency
	if currency == "" {
		currency = "GBP"
	}
	out := make([]LiveRate, 0, len(req.HotelIDs))
	for _, id := range req.HotelIDs {
		if id == "" {
			continue
		}
		h := sha256.Sum256([]byte(id + "|" + req.CheckIn + "|" + req.CheckOut))
		bucket := int(binary.BigEndian.Uint16(h[:2]) % 170) // 0..169
		perNight := 85 + bucket                             // £85..£254
		out = append(out, LiveRate{
			HotelID:       id,
			PricePerNight: perNight,
			TotalPrice:    perNight * nights,
			Currency:      currency,
			Available:     true,
			IsSandbox:     true,
			Provider:      "nuitee",
		})
	}
	return out, nil
}

func nightsBetween(checkIn, checkOut string) int {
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
