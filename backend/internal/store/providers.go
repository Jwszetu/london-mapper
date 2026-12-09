package store

import "time"

// ProviderSyncStatus tracks catalog sync metadata and attribution per source provider.
type ProviderSyncStatus struct {
	Provider     string `json:"provider"`
	Category     string `json:"category"`
	LastSyncedAt string `json:"lastSyncedAt,omitempty"`
	SnapshotDate string `json:"snapshotDate,omitempty"`
	Attribution  string `json:"attribution,omitempty"`
	ItemCount    int    `json:"itemCount"`
	LastError    string `json:"lastError,omitempty"`
	UpdatedAt    string `json:"updatedAt,omitempty"`
}

func (s *Store) UpsertProviderSyncStatus(st ProviderSyncStatus) error {
	now := time.Now().UTC().Format(time.RFC3339)
	if st.UpdatedAt == "" {
		st.UpdatedAt = now
	}
	if st.Category == "" {
		st.Category = "rental"
	}
	_, err := s.db.Exec(`
INSERT INTO provider_sync_status (
	provider, category, last_synced_at, snapshot_date, attribution, item_count, last_error, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(provider) DO UPDATE SET
	category = excluded.category,
	last_synced_at = CASE WHEN excluded.last_synced_at != '' THEN excluded.last_synced_at ELSE provider_sync_status.last_synced_at END,
	snapshot_date = CASE WHEN excluded.snapshot_date != '' THEN excluded.snapshot_date ELSE provider_sync_status.snapshot_date END,
	attribution = CASE WHEN excluded.attribution != '' THEN excluded.attribution ELSE provider_sync_status.attribution END,
	item_count = excluded.item_count,
	last_error = excluded.last_error,
	updated_at = excluded.updated_at
`, st.Provider, st.Category, st.LastSyncedAt, st.SnapshotDate, st.Attribution, st.ItemCount, st.LastError, st.UpdatedAt)
	return err
}

func (s *Store) ListProviderSyncStatuses() ([]ProviderSyncStatus, error) {
	rows, err := s.db.Query(`
SELECT provider, category, last_synced_at, snapshot_date, attribution, item_count, last_error, updated_at
FROM provider_sync_status
ORDER BY category ASC, provider ASC
`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]ProviderSyncStatus, 0)
	for rows.Next() {
		var st ProviderSyncStatus
		if err := rows.Scan(
			&st.Provider, &st.Category, &st.LastSyncedAt, &st.SnapshotDate,
			&st.Attribution, &st.ItemCount, &st.LastError, &st.UpdatedAt,
		); err != nil {
			return nil, err
		}
		out = append(out, st)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

// CountListingsByCategory returns active shared-catalog counts grouped by category.
func (s *Store) CountListingsByCategory() map[string]int {
	counts := map[string]int{
		"rental":     0,
		"short_stay": 0,
	}
	rows, err := s.db.Query(`
SELECT category, COUNT(*)
FROM listings
WHERE owner_user_id = '' AND status != 'gone'
GROUP BY category
`)
	if err != nil {
		return counts
	}
	defer rows.Close()

	for rows.Next() {
		var cat string
		var cnt int
		if err := rows.Scan(&cat, &cnt); err == nil {
			counts[cat] = cnt
		}
	}
	_ = rows.Err()
	return counts
}

// CountListingsBySource returns active shared-catalog counts grouped by source.
func (s *Store) CountListingsBySource() map[string]int {
	counts := make(map[string]int)
	rows, err := s.db.Query(`
SELECT source, COUNT(*)
FROM listings
WHERE owner_user_id = '' AND status != 'gone'
GROUP BY source
`)
	if err != nil {
		return counts
	}
	defer rows.Close()

	for rows.Next() {
		var src string
		var cnt int
		if err := rows.Scan(&src, &cnt); err == nil {
			counts[src] = cnt
		}
	}
	_ = rows.Err()
	return counts
}

// ClearListingsBySource removes all catalog listings belonging to a specific source.
func (s *Store) ClearListingsBySource(source string) error {
	_, err := s.db.Exec(`DELETE FROM listings WHERE source = ? AND owner_user_id = ''`, source)
	return err
}

// DeleteUserClip removes a private user-owned clip and any saved-group link for that user.
func (s *Store) DeleteUserClip(userID, listingID string) (bool, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback() }()

	res, err := tx.Exec(`DELETE FROM listings WHERE id = ? AND owner_user_id = ?`, listingID, userID)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return false, nil
	}
	if _, err := tx.Exec(`DELETE FROM user_saved_listings WHERE user_id = ? AND listing_id = ?`, userID, listingID); err != nil {
		return false, err
	}
	if err := tx.Commit(); err != nil {
		return false, err
	}
	return true, nil
}
