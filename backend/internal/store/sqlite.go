package store

import (
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

var ErrQuotaExceeded = errors.New("monthly Google Maps API quota limit reached")

type UsageSummary struct {
	Month     string         `json:"month"`
	Used      int            `json:"used"`
	Limit     int            `json:"limit"`
	Remaining int            `json:"remaining"`
	BySKU     map[string]int `json:"bySku"`
}

type ShortlistItem struct {
	StationID   string `json:"stationId"`
	StationName string `json:"stationName"`
	Note        string `json:"note"`
	CreatedAt   string `json:"createdAt"`
}

type Listing struct {
	ID              string  `json:"id"`
	Source          string  `json:"source"`
	Category        string  `json:"category"`
	StayType        string  `json:"stayType,omitempty"`
	Title           string  `json:"title"`
	Description     string  `json:"description"`
	PricePCM        int     `json:"pricePcm"`
	PrevPricePCM    int     `json:"prevPricePcm,omitempty"`
	PriceAmount     int     `json:"priceAmount"`
	PriceUnit       string  `json:"priceUnit"`
	Currency        string  `json:"currency"`
	BillsIncluded   bool    `json:"billsIncluded"`
	RoomType        string  `json:"roomType"`
	Area            string  `json:"area"`
	Postcode        string  `json:"postcode"`
	Lat             float64 `json:"lat"`
	Lon             float64 `json:"lon"`
	PinLat          float64 `json:"pinLat,omitempty"`
	PinLon          float64 `json:"pinLon,omitempty"`
	URL             string  `json:"url"`
	ImageURL        string  `json:"imageUrl,omitempty"`
	AvailableFrom   string  `json:"availableFrom,omitempty"`
	NearestStation  string  `json:"nearestStation,omitempty"`
	Status          string  `json:"status"`
	FirstSeenAt     string  `json:"firstSeenAt,omitempty"`
	LastSeenAt      string  `json:"lastSeenAt,omitempty"`
	Ensuite         bool    `json:"ensuite,omitempty"`
	Furnished       string  `json:"furnished,omitempty"`
	LivingRoom      bool    `json:"livingRoom,omitempty"`
	Parking         bool    `json:"parking,omitempty"`
	PetsAllowed     bool    `json:"petsAllowed,omitempty"`
	SmokingOK       bool    `json:"smokingOk,omitempty"`
	ShortLets       bool    `json:"shortLets,omitempty"`
	FreeToContact   bool    `json:"freeToContact,omitempty"`
	PostedBy        string  `json:"postedBy,omitempty"`
	ShareType       string  `json:"shareType,omitempty"`
	GenderPref      string  `json:"genderPref,omitempty"`
	RoomsInProperty int     `json:"roomsInProperty,omitempty"`
	NumFlatmates    int     `json:"numFlatmates,omitempty"`
	Rating          float64 `json:"rating,omitempty"`
	ReviewCount     int     `json:"reviewCount,omitempty"`
	StarRating      int     `json:"starRating,omitempty"`
	MinNights       int     `json:"minNights,omitempty"`
	OwnerUserID     string  `json:"ownerUserId,omitempty"`
	AttributesJSON  string  `json:"attributesJson,omitempty"`
	QualityScore    float64 `json:"qualityScore,omitempty"`
	CreatedAt       string  `json:"createdAt"`
}

// ListingQuery specifies multi-source filtering, bounding-box, and privacy criteria.
type ListingQuery struct {
	Category        string // "rental" (default when empty), "short_stay", or "all"
	Sources         []string
	StayTypes       []string
	MinPrice        int
	MaxPrice        int
	IncludeUnpriced bool
	MinRating       float64
	MaxMinNights    int
	MinGuests       int
	IncludeGone     bool
	ViewerUserID    string
	BBox            *[4]float64 // [swLon, swLat, neLon, neLat]
	Limit           int
}

type ListingStats struct {
	Active     int `json:"active"`
	Gone       int `json:"gone"`
	NewLast24h int `json:"newLast24h"`
	PriceDrops int `json:"priceDrops"`
}

type ListingGroup struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Color     string `json:"color"`
	CreatedAt string `json:"createdAt"`
}

type SavedListing struct {
	ListingID string `json:"listingId"`
	GroupID   string `json:"groupId"`
	Note      string `json:"note"`
	CreatedAt string `json:"createdAt"`
}

type Store struct {
	db *sql.DB
}

func Open(dbPath string) (*Store, error) {
	if dbPath != ":memory:" {
		if err := os.MkdirAll(filepath.Dir(dbPath), 0o755); err != nil {
			return nil, fmt.Errorf("create sqlite dir: %w", err)
		}
	}

	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	db.SetMaxOpenConns(1)
	if dbPath != ":memory:" {
		_, _ = db.Exec(`PRAGMA journal_mode=WAL;`)
		_, _ = db.Exec(`PRAGMA busy_timeout=5000;`)
	}

	s := &Store{db: db}
	if err := s.migrate(); err != nil {
		_ = db.Close()
		return nil, err
	}
	return s, nil
}

func (s *Store) Close() error {
	return s.db.Close()
}

func (s *Store) migrate() error {
	const schema = `
CREATE TABLE IF NOT EXISTS api_usage (
	month TEXT NOT NULL,
	sku TEXT NOT NULL,
	request_count INTEGER NOT NULL DEFAULT 0,
	updated_at TEXT NOT NULL,
	PRIMARY KEY (month, sku)
);

CREATE TABLE IF NOT EXISTS shortlisted_stations (
	station_id TEXT PRIMARY KEY,
	station_name TEXT NOT NULL,
	note TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS geocode_cache (
	query_key TEXT PRIMARY KEY,
	place_id TEXT NOT NULL DEFAULT '',
	lat REAL NOT NULL,
	lon REAL NOT NULL,
	expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS station_isochrones (
	station_id TEXT NOT NULL,
	costing TEXT NOT NULL,
	minutes INTEGER NOT NULL,
	rings_json TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	PRIMARY KEY (station_id, costing, minutes)
);

CREATE TABLE IF NOT EXISTS listings (
	id TEXT PRIMARY KEY,
	source TEXT NOT NULL DEFAULT 'csv',
	title TEXT NOT NULL,
	description TEXT NOT NULL DEFAULT '',
	price_pcm INTEGER NOT NULL,
	bills_included INTEGER NOT NULL DEFAULT 0,
	room_type TEXT NOT NULL DEFAULT 'Double room',
	area TEXT NOT NULL DEFAULT '',
	postcode TEXT NOT NULL DEFAULT '',
	lat REAL NOT NULL,
	lon REAL NOT NULL,
	url TEXT NOT NULL DEFAULT '',
	image_url TEXT NOT NULL DEFAULT '',
	available_from TEXT NOT NULL DEFAULT '',
	nearest_station TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS listing_groups (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	color TEXT NOT NULL,
	created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS saved_listings (
	listing_id TEXT PRIMARY KEY,
	group_id TEXT NOT NULL,
	note TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
	id TEXT PRIMARY KEY,
	email TEXT NOT NULL UNIQUE,
	display_name TEXT NOT NULL,
	password_hash TEXT NOT NULL,
	last_filter_json TEXT NOT NULL DEFAULT '{}',
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
	token_hash TEXT PRIMARY KEY,
	user_id TEXT NOT NULL,
	expires_at TEXT NOT NULL,
	created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS saved_filters (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL,
	name TEXT NOT NULL,
	mapper_json TEXT NOT NULL DEFAULT '{}',
	spareroom_json TEXT NOT NULL DEFAULT '{}',
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_saved_listings (
	user_id TEXT NOT NULL,
	listing_id TEXT NOT NULL,
	group_id TEXT NOT NULL,
	note TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL,
	PRIMARY KEY (user_id, listing_id)
);

CREATE TABLE IF NOT EXISTS invite_codes (
	code TEXT PRIMARY KEY,
	label TEXT NOT NULL DEFAULT '',
	created_by TEXT NOT NULL,
	max_uses INTEGER NOT NULL DEFAULT 1,
	uses_count INTEGER NOT NULL DEFAULT 0,
	expires_at TEXT NOT NULL DEFAULT '',
	revoked INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
	token_hash TEXT PRIMARY KEY,
	user_id TEXT NOT NULL,
	expires_at TEXT NOT NULL,
	used INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS postcode_sync_log (
	postcode TEXT PRIMARY KEY,
	last_synced_at TEXT NOT NULL,
	cards_seen INTEGER NOT NULL DEFAULT 0,
	new_saved INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS provider_sync_status (
	provider TEXT PRIMARY KEY,
	category TEXT NOT NULL DEFAULT 'rental',
	last_synced_at TEXT NOT NULL DEFAULT '',
	snapshot_date TEXT NOT NULL DEFAULT '',
	attribution TEXT NOT NULL DEFAULT '',
	item_count INTEGER NOT NULL DEFAULT 0,
	last_error TEXT NOT NULL DEFAULT '',
	updated_at TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_password_reset_user ON password_reset_tokens(user_id);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_saved_filters_user ON saved_filters(user_id);
CREATE INDEX IF NOT EXISTS idx_user_saved_listings_group ON user_saved_listings(user_id, group_id);
`
	_, err := s.db.Exec(schema)
	if err != nil {
		return err
	}

	// Idempotent column migrations for existing databases
	alterCols := []string{
		`ALTER TABLE listings ADD COLUMN status TEXT NOT NULL DEFAULT 'active'`,
		`ALTER TABLE listings ADD COLUMN first_seen_at TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE listings ADD COLUMN last_seen_at TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE listings ADD COLUMN prev_price_pcm INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE listings ADD COLUMN ensuite INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE listings ADD COLUMN furnished TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE listings ADD COLUMN living_room INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE listings ADD COLUMN parking INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE listings ADD COLUMN pets_allowed INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE listings ADD COLUMN smoking_ok INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE listings ADD COLUMN short_lets INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE listings ADD COLUMN free_to_contact INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE listings ADD COLUMN posted_by TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE listings ADD COLUMN share_type TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE listings ADD COLUMN gender_pref TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE listings ADD COLUMN rooms_in_property INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE listings ADD COLUMN num_flatmates INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE listing_groups ADD COLUMN user_id TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE saved_filters ADD COLUMN kind TEXT NOT NULL DEFAULT 'coupled'`,
		`ALTER TABLE saved_filters ADD COLUMN mapper_filter_id TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE saved_filters ADD COLUMN spareroom_filter_id TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'`,
		`ALTER TABLE invite_codes ADD COLUMN role TEXT NOT NULL DEFAULT 'user'`,
		`ALTER TABLE listings ADD COLUMN category TEXT NOT NULL DEFAULT 'rental'`,
		`ALTER TABLE listings ADD COLUMN stay_type TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE listings ADD COLUMN price_amount INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE listings ADD COLUMN price_unit TEXT NOT NULL DEFAULT 'pcm'`,
		`ALTER TABLE listings ADD COLUMN currency TEXT NOT NULL DEFAULT 'GBP'`,
		`ALTER TABLE listings ADD COLUMN rating REAL NOT NULL DEFAULT 0`,
		`ALTER TABLE listings ADD COLUMN review_count INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE listings ADD COLUMN star_rating INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE listings ADD COLUMN min_nights INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE listings ADD COLUMN owner_user_id TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE listings ADD COLUMN attributes_json TEXT NOT NULL DEFAULT '{}'`,
		`ALTER TABLE listings ADD COLUMN quality_score REAL NOT NULL DEFAULT 0`,
	}
	for _, stmt := range alterCols {
		_, _ = s.db.Exec(stmt)
	}
	// Backfill price_amount from legacy price_pcm on existing rows
	_, _ = s.db.Exec(`UPDATE listings SET price_amount = price_pcm WHERE price_amount = 0 AND price_pcm > 0`)
	_, _ = s.db.Exec(`CREATE INDEX IF NOT EXISTS idx_listing_groups_user ON listing_groups(user_id)`)
	_, _ = s.db.Exec(`CREATE INDEX IF NOT EXISTS idx_listings_cat_src_status ON listings(category, source, status)`)
	_, _ = s.db.Exec(`CREATE INDEX IF NOT EXISTS idx_listings_owner ON listings(owner_user_id)`)
	_, _ = s.db.Exec(`CREATE INDEX IF NOT EXISTS idx_listings_lat_lon ON listings(lat, lon)`)
	_, _ = s.db.Exec(`CREATE INDEX IF NOT EXISTS idx_listings_cat_src_quality ON listings(category, source, quality_score DESC)`)
	_, _ = s.db.Exec(`CREATE INDEX IF NOT EXISTS idx_listings_cat_bbox_quality ON listings(category, status, lat, lon, quality_score DESC)`)

	// Backfill precomputed quality_score for any existing rows (idempotent; runs once per row)
	if err := s.backfillQualityScores(); err != nil {
		return fmt.Errorf("backfill quality_score: %w", err)
	}

	// Seed default listing groups if none exist yet
	var groupCount int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM listing_groups`).Scan(&groupCount); err == nil && groupCount == 0 {
		now := time.Now().UTC().Format(time.RFC3339)
		defaults := []ListingGroup{
			{ID: "favourites", Name: "Favourites", Color: "#e11d48", CreatedAt: now},
			{ID: "shortlist", Name: "Shortlist", Color: "#d97706", CreatedAt: now},
			{ID: "viewing", Name: "Viewing", Color: "#2563eb", CreatedAt: now},
		}
		for _, g := range defaults {
			_, _ = s.db.Exec(
				`INSERT OR IGNORE INTO listing_groups (id, name, color, created_at) VALUES (?, ?, ?, ?)`,
				g.ID, g.Name, g.Color, g.CreatedAt,
			)
		}
	}
	return nil
}

func currentMonthKey() string {
	return time.Now().UTC().Format("2006-01")
}

// CheckAndReserveQuota atomically verifies that adding `cost` calls for `sku`
// stays within `monthlyLimit` for the current calendar month.
func (s *Store) CheckAndReserveQuota(sku string, cost int, monthlyLimit int) (UsageSummary, error) {
	if cost <= 0 {
		cost = 1
	}
	month := currentMonthKey()
	now := time.Now().UTC().Format(time.RFC3339)

	tx, err := s.db.Begin()
	if err != nil {
		return UsageSummary{}, err
	}
	defer func() { _ = tx.Rollback() }()

	var used int
	if err := tx.QueryRow(`SELECT COALESCE(SUM(request_count), 0) FROM api_usage WHERE month = ?`, month).Scan(&used); err != nil {
		return UsageSummary{}, err
	}
	if used+cost > monthlyLimit {
		summary, _ := s.getUsageSummaryTx(tx, month, monthlyLimit)
		return summary, ErrQuotaExceeded
	}

	_, err = tx.Exec(`
INSERT INTO api_usage (month, sku, request_count, updated_at)
VALUES (?, ?, ?, ?)
ON CONFLICT(month, sku) DO UPDATE SET
	request_count = request_count + excluded.request_count,
	updated_at = excluded.updated_at
`, month, sku, cost, now)
	if err != nil {
		return UsageSummary{}, err
	}

	summary, err := s.getUsageSummaryTx(tx, month, monthlyLimit)
	if err != nil {
		return UsageSummary{}, err
	}
	if err := tx.Commit(); err != nil {
		return UsageSummary{}, err
	}
	return summary, nil
}

func (s *Store) GetUsageSummary(monthlyLimit int) (UsageSummary, error) {
	month := currentMonthKey()
	tx, err := s.db.Begin()
	if err != nil {
		return UsageSummary{}, err
	}
	defer func() { _ = tx.Rollback() }()
	return s.getUsageSummaryTx(tx, month, monthlyLimit)
}

func (s *Store) getUsageSummaryTx(tx *sql.Tx, month string, monthlyLimit int) (UsageSummary, error) {
	rows, err := tx.Query(`SELECT sku, request_count FROM api_usage WHERE month = ?`, month)
	if err != nil {
		return UsageSummary{}, err
	}
	defer rows.Close()

	bySKU := make(map[string]int)
	total := 0
	for rows.Next() {
		var sku string
		var cnt int
		if err := rows.Scan(&sku, &cnt); err != nil {
			return UsageSummary{}, err
		}
		bySKU[sku] = cnt
		total += cnt
	}
	if err := rows.Err(); err != nil {
		return UsageSummary{}, err
	}
	rem := monthlyLimit - total
	if rem < 0 {
		rem = 0
	}
	return UsageSummary{
		Month:     month,
		Used:      total,
		Limit:     monthlyLimit,
		Remaining: rem,
		BySKU:     bySKU,
	}, nil
}

func (s *Store) ListShortlist() ([]ShortlistItem, error) {
	rows, err := s.db.Query(`SELECT station_id, station_name, note, created_at FROM shortlisted_stations ORDER BY created_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]ShortlistItem, 0)
	for rows.Next() {
		var it ShortlistItem
		if err := rows.Scan(&it.StationID, &it.StationName, &it.Note, &it.CreatedAt); err != nil {
			return nil, err
		}
		items = append(items, it)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return items, nil
}

func (s *Store) AddShortlist(stationID, stationName, note string) error {
	now := time.Now().UTC().Format(time.RFC3339)
	_, err := s.db.Exec(`
INSERT INTO shortlisted_stations (station_id, station_name, note, created_at)
VALUES (?, ?, ?, ?)
ON CONFLICT(station_id) DO UPDATE SET
	station_name = excluded.station_name,
	note = excluded.note
`, stationID, stationName, note, now)
	return err
}

func (s *Store) RemoveShortlist(stationID string) error {
	_, err := s.db.Exec(`DELETE FROM shortlisted_stations WHERE station_id = ?`, stationID)
	return err
}

func (s *Store) GetStationIsochrone(stationID, costing string, minutes int) (string, bool, error) {
	var ringsJSON string
	err := s.db.QueryRow(
		`SELECT rings_json FROM station_isochrones WHERE station_id = ? AND costing = ? AND minutes = ?`,
		stationID, costing, minutes,
	).Scan(&ringsJSON)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return ringsJSON, true, nil
}

func (s *Store) SaveStationIsochrone(stationID, costing string, minutes int, ringsJSON string) error {
	now := time.Now().UTC().Format(time.RFC3339)
	_, err := s.db.Exec(`
INSERT INTO station_isochrones (station_id, costing, minutes, rings_json, updated_at)
VALUES (?, ?, ?, ?, ?)
ON CONFLICT(station_id, costing, minutes) DO UPDATE SET
	rings_json = excluded.rings_json,
	updated_at = excluded.updated_at
`, stationID, costing, minutes, ringsJSON, now)
	return err
}

func (s *Store) CountCachedIsochrones() int {
	var cnt int
	_ = s.db.QueryRow(`SELECT COUNT(DISTINCT station_id) FROM station_isochrones`).Scan(&cnt)
	return cnt
}

func boolToInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

const listingSelectCols = `
id, source, category, stay_type, title, description, price_pcm, prev_price_pcm,
price_amount, price_unit, currency, bills_included, room_type,
area, postcode, lat, lon, url, image_url, available_from, nearest_station,
status, first_seen_at, last_seen_at,
ensuite, furnished, living_room, parking, pets_allowed, smoking_ok,
short_lets, free_to_contact, posted_by, share_type, gender_pref,
rooms_in_property, num_flatmates,
rating, review_count, star_rating, min_nights, owner_user_id, attributes_json,
quality_score, created_at`

type rowScanner interface {
	Scan(dest ...any) error
}

func scanListing(sc rowScanner) (Listing, error) {
	var it Listing
	var bills, ensuite, living, parking, pets, smoking, shortLets, freeContact int
	if err := sc.Scan(
		&it.ID, &it.Source, &it.Category, &it.StayType, &it.Title, &it.Description,
		&it.PricePCM, &it.PrevPricePCM,
		&it.PriceAmount, &it.PriceUnit, &it.Currency, &bills, &it.RoomType,
		&it.Area, &it.Postcode, &it.Lat, &it.Lon, &it.URL, &it.ImageURL, &it.AvailableFrom,
		&it.NearestStation, &it.Status, &it.FirstSeenAt, &it.LastSeenAt,
		&ensuite, &it.Furnished, &living, &parking, &pets, &smoking,
		&shortLets, &freeContact, &it.PostedBy, &it.ShareType, &it.GenderPref,
		&it.RoomsInProperty, &it.NumFlatmates,
		&it.Rating, &it.ReviewCount, &it.StarRating, &it.MinNights, &it.OwnerUserID, &it.AttributesJSON,
		&it.QualityScore, &it.CreatedAt,
	); err != nil {
		return Listing{}, err
	}
	it.BillsIncluded = bills != 0
	it.Ensuite = ensuite != 0
	it.LivingRoom = living != 0
	it.Parking = parking != 0
	it.PetsAllowed = pets != 0
	it.SmokingOK = smoking != 0
	it.ShortLets = shortLets != 0
	it.FreeToContact = freeContact != 0
	if it.Status == "" {
		it.Status = "active"
	}
	if it.Category == "" {
		it.Category = "rental"
	}
	if it.PriceUnit == "" {
		if it.Category == "short_stay" {
			it.PriceUnit = "per_night"
		} else {
			it.PriceUnit = "pcm"
		}
	}
	if it.Currency == "" {
		it.Currency = "GBP"
	}
	if it.PriceAmount == 0 && it.PricePCM > 0 {
		it.PriceAmount = it.PricePCM
	}
	if it.Category == "rental" && it.PricePCM == 0 && it.PriceAmount > 0 {
		it.PricePCM = it.PriceAmount
	}
	return it, nil
}

func (s *Store) ListListings(minPrice, maxPrice int, includeGone ...bool) ([]Listing, error) {
	showGone := len(includeGone) > 0 && includeGone[0]
	return s.QueryListings(ListingQuery{
		Category:    "rental",
		MinPrice:    minPrice,
		MaxPrice:    maxPrice,
		IncludeGone: showGone,
	})
}

func (s *Store) QueryListings(q ListingQuery) ([]Listing, error) {
	category := strings.TrimSpace(q.Category)
	if category == "" {
		category = "rental"
	}

	query := "SELECT " + listingSelectCols + " FROM listings WHERE 1=1"
	args := make([]any, 0, 12)

	if category != "all" {
		query += ` AND category = ?`
		args = append(args, category)
	}
	if !q.IncludeGone {
		query += ` AND status != 'gone'`
	}
	if q.ViewerUserID != "" {
		query += ` AND (owner_user_id = '' OR owner_user_id = ?)`
		args = append(args, q.ViewerUserID)
	} else {
		query += ` AND owner_user_id = ''`
	}
	if len(q.Sources) > 0 {
		placeholders := make([]string, len(q.Sources))
		for i, src := range q.Sources {
			placeholders[i] = "?"
			args = append(args, src)
		}
		query += ` AND source IN (` + strings.Join(placeholders, ",") + `)`
	}
	if len(q.StayTypes) > 0 {
		placeholders := make([]string, len(q.StayTypes))
		for i, st := range q.StayTypes {
			placeholders[i] = "?"
			args = append(args, st)
		}
		query += ` AND stay_type IN (` + strings.Join(placeholders, ",") + `)`
	}
	if q.MinPrice > 0 {
		if q.IncludeUnpriced {
			query += ` AND (price_amount = 0 OR price_amount >= ?)`
		} else {
			query += ` AND price_amount >= ?`
		}
		args = append(args, q.MinPrice)
	}
	if q.MaxPrice > 0 {
		if q.IncludeUnpriced {
			query += ` AND (price_amount = 0 OR price_amount <= ?)`
		} else {
			query += ` AND price_amount > 0 AND price_amount <= ?`
		}
		args = append(args, q.MaxPrice)
	}
	if q.MinRating > 0 {
		query += ` AND rating >= ?`
		args = append(args, q.MinRating)
	}
	if q.MaxMinNights > 0 {
		query += ` AND (min_nights = 0 OR min_nights <= ?)`
		args = append(args, q.MaxMinNights)
	}
	if q.MinGuests > 1 {
		query += ` AND (source != 'inside_airbnb' OR COALESCE(CAST(json_extract(attributes_json, '$.accommodates') AS INTEGER), 0) = 0 OR CAST(json_extract(attributes_json, '$.accommodates') AS INTEGER) >= ?)`
		args = append(args, q.MinGuests)
	}
	if q.BBox != nil {
		// [swLon, swLat, neLon, neLat]
		query += ` AND lon >= ? AND lon <= ? AND lat >= ? AND lat <= ?`
		args = append(args, q.BBox[0], q.BBox[2], q.BBox[1], q.BBox[3])
	}

	if category == "short_stay" {
		query += ` ORDER BY quality_score DESC, review_count DESC, rating DESC, id ASC`
	} else {
		query += ` ORDER BY quality_score DESC, price_amount ASC, id ASC`
	}

	if q.Limit > 0 {
		query += ` LIMIT ?`
		args = append(args, q.Limit)
	}

	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]Listing, 0)
	for rows.Next() {
		it, err := scanListing(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, it)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return items, nil
}

func (s *Store) UpsertListings(listings []Listing) (int, error) {
	if len(listings) == 0 {
		return 0, nil
	}
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback() }()

	stmt, err := tx.Prepare(`
INSERT INTO listings (
	id, source, category, stay_type, title, description, price_pcm, prev_price_pcm,
	price_amount, price_unit, currency, bills_included, room_type,
	area, postcode, lat, lon, url, image_url, available_from, nearest_station,
	status, first_seen_at, last_seen_at,
	ensuite, furnished, living_room, parking, pets_allowed, smoking_ok,
	short_lets, free_to_contact, posted_by, share_type, gender_pref,
	rooms_in_property, num_flatmates,
	rating, review_count, star_rating, min_nights, owner_user_id, attributes_json,
	quality_score, created_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
	source = excluded.source,
	category = excluded.category,
	stay_type = CASE WHEN excluded.stay_type != '' THEN excluded.stay_type ELSE listings.stay_type END,
	title = excluded.title,
	description = CASE WHEN excluded.description != '' THEN excluded.description ELSE listings.description END,
	prev_price_pcm = CASE
		WHEN excluded.price_pcm != listings.price_pcm AND listings.price_pcm > 0 THEN listings.price_pcm
		ELSE listings.prev_price_pcm
	END,
	price_pcm = excluded.price_pcm,
	price_amount = excluded.price_amount,
	price_unit = excluded.price_unit,
	currency = excluded.currency,
	bills_included = excluded.bills_included,
	room_type = excluded.room_type,
	area = excluded.area,
	postcode = excluded.postcode,
	lat = excluded.lat,
	lon = excluded.lon,
	url = excluded.url,
	image_url = CASE WHEN excluded.image_url != '' THEN excluded.image_url ELSE listings.image_url END,
	available_from = excluded.available_from,
	nearest_station = CASE WHEN excluded.nearest_station != '' THEN excluded.nearest_station ELSE listings.nearest_station END,
	status = 'active',
	first_seen_at = CASE WHEN listings.first_seen_at != '' THEN listings.first_seen_at ELSE excluded.first_seen_at END,
	last_seen_at = excluded.last_seen_at,
	ensuite = excluded.ensuite,
	furnished = CASE WHEN excluded.furnished != '' THEN excluded.furnished ELSE listings.furnished END,
	living_room = excluded.living_room,
	parking = excluded.parking,
	pets_allowed = excluded.pets_allowed,
	smoking_ok = excluded.smoking_ok,
	short_lets = excluded.short_lets,
	free_to_contact = excluded.free_to_contact,
	posted_by = CASE WHEN excluded.posted_by != '' THEN excluded.posted_by ELSE listings.posted_by END,
	share_type = CASE WHEN excluded.share_type != '' THEN excluded.share_type ELSE listings.share_type END,
	gender_pref = CASE WHEN excluded.gender_pref != '' THEN excluded.gender_pref ELSE listings.gender_pref END,
	rooms_in_property = CASE WHEN excluded.rooms_in_property > 0 THEN excluded.rooms_in_property ELSE listings.rooms_in_property END,
	num_flatmates = CASE WHEN excluded.num_flatmates > 0 THEN excluded.num_flatmates ELSE listings.num_flatmates END,
	rating = CASE WHEN excluded.rating > 0 THEN excluded.rating ELSE listings.rating END,
	review_count = CASE WHEN excluded.review_count > 0 THEN excluded.review_count ELSE listings.review_count END,
	star_rating = CASE WHEN excluded.star_rating > 0 THEN excluded.star_rating ELSE listings.star_rating END,
	min_nights = CASE WHEN excluded.min_nights > 0 THEN excluded.min_nights ELSE listings.min_nights END,
	owner_user_id = CASE WHEN excluded.owner_user_id != '' THEN excluded.owner_user_id ELSE listings.owner_user_id END,
	attributes_json = CASE WHEN excluded.attributes_json != '' AND excluded.attributes_json != '{}' THEN excluded.attributes_json ELSE listings.attributes_json END,
	quality_score = excluded.quality_score
`)
	if err != nil {
		return 0, err
	}
	defer stmt.Close()

	nowTime := time.Now().UTC()
	now := nowTime.Format(time.RFC3339)
	count := 0
	for _, it := range listings {
		created := it.CreatedAt
		if created == "" {
			created = now
		}
		firstSeen := it.FirstSeenAt
		if firstSeen == "" {
			firstSeen = now
		}
		lastSeen := it.LastSeenAt
		if lastSeen == "" {
			lastSeen = now
		}
		status := it.Status
		if status == "" {
			status = "active"
		}
		category := it.Category
		if category == "" {
			category = "rental"
		}
		priceUnit := it.PriceUnit
		if priceUnit == "" {
			if category == "short_stay" {
				priceUnit = "per_night"
			} else {
				priceUnit = "pcm"
			}
		}
		currency := it.Currency
		if currency == "" {
			currency = "GBP"
		}
		priceAmount := it.PriceAmount
		pricePCM := it.PricePCM
		if priceAmount == 0 && pricePCM > 0 {
			priceAmount = pricePCM
		}
		if category == "rental" && pricePCM == 0 && priceAmount > 0 {
			pricePCM = priceAmount
		}
		attrs := it.AttributesJSON
		if attrs == "" {
			attrs = "{}"
		}
		normalized := it
		normalized.Category = category
		normalized.PriceAmount = priceAmount
		normalized.PricePCM = pricePCM
		normalized.PriceUnit = priceUnit
		normalized.FirstSeenAt = firstSeen
		normalized.AttributesJSON = attrs
		qScore := computeStaticQualityScoreAt(normalized, nowTime)

		if _, err := stmt.Exec(
			it.ID, it.Source, category, it.StayType, it.Title, it.Description,
			pricePCM, it.PrevPricePCM, priceAmount, priceUnit, currency,
			boolToInt(it.BillsIncluded), it.RoomType,
			it.Area, it.Postcode, it.Lat, it.Lon, it.URL, it.ImageURL, it.AvailableFrom,
			it.NearestStation, status, firstSeen, lastSeen,
			boolToInt(it.Ensuite), it.Furnished, boolToInt(it.LivingRoom), boolToInt(it.Parking),
			boolToInt(it.PetsAllowed), boolToInt(it.SmokingOK), boolToInt(it.ShortLets),
			boolToInt(it.FreeToContact), it.PostedBy, it.ShareType, it.GenderPref,
			it.RoomsInProperty, it.NumFlatmates,
			it.Rating, it.ReviewCount, it.StarRating, it.MinNights, it.OwnerUserID, attrs,
			qScore, created,
		); err != nil {
			return count, err
		}
		count++
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return count, nil
}

func (s *Store) backfillQualityScores() error {
	var storedVersion string
	_ = s.db.QueryRow(`SELECT value FROM app_settings WHERE key = 'quality_score_version'`).Scan(&storedVersion)
	recomputeAll := storedVersion != currentQualityScoreVersion

	whereClause := `WHERE quality_score <= 0`
	if recomputeAll {
		whereClause = ``
	}

	var pending int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM listings ` + whereClause).Scan(&pending); err != nil {
		return err
	}
	if pending == 0 {
		if recomputeAll {
			now := time.Now().UTC().Format(time.RFC3339)
			_, _ = s.db.Exec(
				`INSERT INTO app_settings (key, value, updated_at) VALUES ('quality_score_version', ?, ?)
				 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
				currentQualityScoreVersion, now,
			)
		}
		return nil
	}

	rows, err := s.db.Query(`SELECT ` + listingSelectCols + ` FROM listings ` + whereClause)
	if err != nil {
		return err
	}
	items := make([]Listing, 0, pending)
	for rows.Next() {
		it, err := scanListing(rows)
		if err != nil {
			rows.Close()
			return err
		}
		items = append(items, it)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}

	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	stmt, err := tx.Prepare(`UPDATE listings SET quality_score = ? WHERE id = ?`)
	if err != nil {
		return err
	}
	defer stmt.Close()

	nowTime := time.Now().UTC()
	for _, it := range items {
		qScore := computeStaticQualityScoreAt(it, nowTime)
		if _, err := stmt.Exec(qScore, it.ID); err != nil {
			return err
		}
	}
	if recomputeAll {
		now := nowTime.Format(time.RFC3339)
		if _, err := tx.Exec(
			`INSERT INTO app_settings (key, value, updated_at) VALUES ('quality_score_version', ?, ?)
			 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
			currentQualityScoreVersion, now,
		); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// TouchListingsSeen marks already-cached listing IDs as still active and updates
// their price (capturing prev_price_pcm if it changed) without re-fetching detail pages.
func (s *Store) TouchListingsSeen(seenPrices map[string]int) (int, error) {
	if len(seenPrices) == 0 {
		return 0, nil
	}
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback() }()

	stmt, err := tx.Prepare(`
UPDATE listings
SET last_seen_at = ?,
    status = 'active',
    prev_price_pcm = CASE
        WHEN ? > 0 AND ? != price_pcm AND price_pcm > 0 THEN price_pcm
        ELSE prev_price_pcm
    END,
    price_pcm = CASE WHEN ? > 0 THEN ? ELSE price_pcm END,
    price_amount = CASE WHEN ? > 0 THEN ? ELSE price_amount END
WHERE id = ?
`)
	if err != nil {
		return 0, err
	}
	defer stmt.Close()

	now := time.Now().UTC().Format(time.RFC3339)
	updated := 0
	for id, price := range seenPrices {
		res, err := stmt.Exec(now, price, price, price, price, price, price, id)
		if err != nil {
			return updated, err
		}
		if n, _ := res.RowsAffected(); n > 0 {
			updated++
		}
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return updated, nil
}

// MarkUnseenAsGone marks active SpareRoom listings not seen since cutoffISO as 'gone'.
func (s *Store) MarkUnseenAsGone(cutoffISO string) (int, error) {
	res, err := s.db.Exec(`
UPDATE listings
SET status = 'gone'
WHERE source = 'spareroom'
  AND status = 'active'
  AND (last_seen_at = '' OR last_seen_at < ?)
`, cutoffISO)
	if err != nil {
		return 0, err
	}
	n, _ := res.RowsAffected()
	return int(n), nil
}

func (s *Store) GetListingStats() ListingStats {
	return s.GetListingStatsByCategory("rental")
}

func (s *Store) GetListingStatsByCategory(category string) ListingStats {
	var st ListingStats
	cutoff24h := time.Now().UTC().Add(-24 * time.Hour).Format(time.RFC3339)
	if category == "" || category == "all" {
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM listings WHERE owner_user_id = '' AND status != 'gone'`).Scan(&st.Active)
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM listings WHERE owner_user_id = '' AND status = 'gone'`).Scan(&st.Gone)
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM listings WHERE owner_user_id = '' AND status != 'gone' AND first_seen_at >= ?`, cutoff24h).Scan(&st.NewLast24h)
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM listings WHERE owner_user_id = '' AND status != 'gone' AND prev_price_pcm > 0 AND price_pcm < prev_price_pcm`).Scan(&st.PriceDrops)
		return st
	}
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM listings WHERE category = ? AND owner_user_id = '' AND status != 'gone'`, category).Scan(&st.Active)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM listings WHERE category = ? AND owner_user_id = '' AND status = 'gone'`, category).Scan(&st.Gone)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM listings WHERE category = ? AND owner_user_id = '' AND status != 'gone' AND first_seen_at >= ?`, category, cutoff24h).Scan(&st.NewLast24h)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM listings WHERE category = ? AND owner_user_id = '' AND status != 'gone' AND prev_price_pcm > 0 AND price_pcm < prev_price_pcm`, category).Scan(&st.PriceDrops)
	return st
}

func (s *Store) GetListingByID(id string) (Listing, bool, error) {
	return s.GetListingByIDForUser(id, "")
}

func (s *Store) GetListingByIDForUser(id, viewerUserID string) (Listing, bool, error) {
	row := s.db.QueryRow("SELECT "+listingSelectCols+" FROM listings WHERE id = ?", id)
	it, err := scanListing(row)
	if errors.Is(err, sql.ErrNoRows) {
		return Listing{}, false, nil
	}
	if err != nil {
		return Listing{}, false, err
	}
	if it.OwnerUserID != "" && it.OwnerUserID != viewerUserID {
		return Listing{}, false, nil
	}
	return it, true, nil
}

func (s *Store) ClearListings() error {
	_, err := s.db.Exec(`DELETE FROM listings`)
	return err
}

func (s *Store) ClearSampleListings() error {
	_, err := s.db.Exec(`DELETE FROM listings WHERE source = 'sample' OR id LIKE 'sr-sample-%'`)
	return err
}

func (s *Store) ExistingListingIDs() (map[string]bool, error) {
	// Only treat listings that already have household-size metadata (or aren't spareroom)
	// as fully cached so a rescan automatically backfills rooms_in_property / num_flatmates
	// on older rows.
	rows, err := s.db.Query(`SELECT id FROM listings WHERE source != 'spareroom' OR rooms_in_property > 0 OR num_flatmates > 0`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	ids := make(map[string]bool)
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids[id] = true
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return ids, nil
}

func (s *Store) CountListings() int {
	var cnt int
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM listings`).Scan(&cnt)
	return cnt
}

func (s *Store) ListListingGroups() ([]ListingGroup, error) {
	rows, err := s.db.Query(`SELECT id, name, color, created_at FROM listing_groups ORDER BY created_at ASC, name ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]ListingGroup, 0)
	for rows.Next() {
		var g ListingGroup
		if err := rows.Scan(&g.ID, &g.Name, &g.Color, &g.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, g)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

func (s *Store) UpsertListingGroup(id, name, color string) error {
	now := time.Now().UTC().Format(time.RFC3339)
	_, err := s.db.Exec(`
INSERT INTO listing_groups (id, name, color, created_at)
VALUES (?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
	name = excluded.name,
	color = excluded.color
`, id, name, color, now)
	return err
}

func (s *Store) DeleteListingGroup(id string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.Exec(`DELETE FROM saved_listings WHERE group_id = ?`, id); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM listing_groups WHERE id = ?`, id); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) ListSavedListings() ([]SavedListing, error) {
	rows, err := s.db.Query(`SELECT listing_id, group_id, note, created_at FROM saved_listings ORDER BY created_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]SavedListing, 0)
	for rows.Next() {
		var it SavedListing
		if err := rows.Scan(&it.ListingID, &it.GroupID, &it.Note, &it.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

func (s *Store) SaveListingToGroup(listingID, groupID, note string) error {
	now := time.Now().UTC().Format(time.RFC3339)
	_, err := s.db.Exec(`
INSERT INTO saved_listings (listing_id, group_id, note, created_at)
VALUES (?, ?, ?, ?)
ON CONFLICT(listing_id) DO UPDATE SET
	group_id = excluded.group_id,
	note = excluded.note
`, listingID, groupID, note, now)
	return err
}

func (s *Store) UnsaveListing(listingID string) error {
	_, err := s.db.Exec(`DELETE FROM saved_listings WHERE listing_id = ?`, listingID)
	return err
}
