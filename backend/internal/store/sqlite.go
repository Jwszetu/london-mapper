package store

import (
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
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
`
	_, err := s.db.Exec(schema)
	return err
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
