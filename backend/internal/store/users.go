package store

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
)

var (
	ErrEmailTaken         = errors.New("an account with that email already exists")
	ErrInvalidCredentials = errors.New("invalid email or password")
	ErrNotFound           = errors.New("not found")
)

type User struct {
	ID          string `json:"id"`
	Email       string `json:"email"`
	DisplayName string `json:"displayName"`
	Role        string `json:"role"`
	CreatedAt   string `json:"createdAt"`
}

type SavedFilter struct {
	ID                string          `json:"id"`
	UserID            string          `json:"userId"`
	Name              string          `json:"name"`
	Kind              string          `json:"kind"` // "mapper" | "spareroom" | "coupled"
	MapperFilterID    string          `json:"mapperFilterId,omitempty"`
	SpareRoomFilterID string          `json:"spareroomFilterId,omitempty"`
	MapperJSON        json.RawMessage `json:"mapper"`
	SpareRoomJSON     json.RawMessage `json:"spareroom"`
	CreatedAt         string          `json:"createdAt"`
	UpdatedAt         string          `json:"updatedAt"`
}

type ActiveFilterState struct {
	MapperJSON    json.RawMessage `json:"mapper"`
	SpareRoomJSON json.RawMessage `json:"spareroom"`
}

func normalizeEmail(email string) string {
	return strings.ToLower(strings.TrimSpace(email))
}

func hashSessionToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func generateSessionToken() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

// CreateUser registers a new email+password user with bcrypt hashing and seeds
// their default shortlist groups.
func (s *Store) CreateUser(email, password, displayName string) (User, error) {
	normEmail := normalizeEmail(email)
	if normEmail == "" || !strings.Contains(normEmail, "@") {
		return User{}, errors.New("valid email is required")
	}
	if len(password) < 8 {
		return User{}, errors.New("password must be at least 8 characters")
	}
	name := strings.TrimSpace(displayName)
	if name == "" {
		if idx := strings.Index(normEmail, "@"); idx > 0 {
			name = normEmail[:idx]
		} else {
			name = "User"
		}
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return User{}, fmt.Errorf("hash password: %w", err)
	}

	now := time.Now().UTC().Format(time.RFC3339)
	user := User{
		ID:          uuid.NewString(),
		Email:       normEmail,
		DisplayName: name,
		Role:        "user",
		CreatedAt:   now,
	}

	tx, err := s.db.Begin()
	if err != nil {
		return User{}, err
	}
	defer func() { _ = tx.Rollback() }()

	var exists int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM users WHERE email = ?`, normEmail).Scan(&exists); err != nil {
		return User{}, err
	}
	if exists > 0 {
		return User{}, ErrEmailTaken
	}

	_, err = tx.Exec(`
INSERT INTO users (id, email, display_name, password_hash, last_filter_json, created_at, updated_at)
VALUES (?, ?, ?, ?, '{}', ?, ?)
`, user.ID, user.Email, user.DisplayName, string(hash), now, now)
	if err != nil {
		return User{}, err
	}

	defaults := []struct {
		slug  string
		name  string
		color string
	}{
		{"favourites", "Favourites", "#e11d48"},
		{"shortlist", "Shortlist", "#d97706"},
		{"viewing", "Viewing", "#2563eb"},
	}
	for _, g := range defaults {
		groupID := fmt.Sprintf("%s:%s", user.ID, g.slug)
		_, err = tx.Exec(`
INSERT INTO listing_groups (id, user_id, name, color, created_at)
VALUES (?, ?, ?, ?, ?)
`, groupID, user.ID, g.name, g.color, now)
		if err != nil {
			return User{}, err
		}
	}

	if err := tx.Commit(); err != nil {
		return User{}, err
	}
	return user, nil
}

// AuthenticateUser verifies email+password and returns the User on success.
func (s *Store) AuthenticateUser(email, password string) (User, error) {
	normEmail := normalizeEmail(email)
	var u User
	var hash string
	err := s.db.QueryRow(`
SELECT id, email, display_name, COALESCE(NULLIF(role, ''), 'user'), password_hash, created_at
FROM users
WHERE email = ?
`, normEmail).Scan(&u.ID, &u.Email, &u.DisplayName, &u.Role, &hash, &u.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return User{}, ErrInvalidCredentials
	}
	if err != nil {
		return User{}, err
	}
	if err := bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)); err != nil {
		return User{}, ErrInvalidCredentials
	}
	return u, nil
}

// CreateSession generates a cryptographically random token, stores its SHA-256
// hash in SQLite, and returns the raw token for the HttpOnly session cookie.
func (s *Store) CreateSession(userID string, ttl time.Duration) (string, time.Time, error) {
	token, err := generateSessionToken()
	if err != nil {
		return "", time.Time{}, err
	}
	now := time.Now().UTC()
	expires := now.Add(ttl)
	_, err = s.db.Exec(`
INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
VALUES (?, ?, ?, ?)
`, hashSessionToken(token), userID, expires.Format(time.RFC3339), now.Format(time.RFC3339))
	if err != nil {
		return "", time.Time{}, err
	}
	return token, expires, nil
}

// GetUserBySessionToken resolves a raw session cookie token to its User if valid
// and unexpired.
func (s *Store) GetUserBySessionToken(token string) (User, bool, error) {
	if strings.TrimSpace(token) == "" {
		return User{}, false, nil
	}
	var u User
	var expiresRaw string
	err := s.db.QueryRow(`
SELECT u.id, u.email, u.display_name, COALESCE(NULLIF(u.role, ''), 'user'), u.created_at, s.expires_at
FROM sessions s
JOIN users u ON u.id = s.user_id
WHERE s.token_hash = ?
`, hashSessionToken(token)).Scan(&u.ID, &u.Email, &u.DisplayName, &u.Role, &u.CreatedAt, &expiresRaw)
	if errors.Is(err, sql.ErrNoRows) {
		return User{}, false, nil
	}
	if err != nil {
		return User{}, false, err
	}
	if exp, err := time.Parse(time.RFC3339, expiresRaw); err == nil && time.Now().UTC().After(exp) {
		_, _ = s.db.Exec(`DELETE FROM sessions WHERE token_hash = ?`, hashSessionToken(token))
		return User{}, false, nil
	}
	return u, true, nil
}

func (s *Store) DeleteSession(token string) error {
	if strings.TrimSpace(token) == "" {
		return nil
	}
	_, err := s.db.Exec(`DELETE FROM sessions WHERE token_hash = ?`, hashSessionToken(token))
	return err
}

// GetActiveFilterState returns the user's auto-remembered active filter state.
func (s *Store) GetActiveFilterState(userID string) (ActiveFilterState, error) {
	var raw string
	err := s.db.QueryRow(`SELECT last_filter_json FROM users WHERE id = ?`, userID).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return ActiveFilterState{}, ErrNotFound
	}
	if err != nil {
		return ActiveFilterState{}, err
	}
	var state ActiveFilterState
	if strings.TrimSpace(raw) != "" && raw != "{}" {
		_ = json.Unmarshal([]byte(raw), &state)
	}
	if len(state.MapperJSON) == 0 {
		state.MapperJSON = json.RawMessage(`{}`)
	}
	if len(state.SpareRoomJSON) == 0 {
		state.SpareRoomJSON = json.RawMessage(`{}`)
	}
	return state, nil
}

// SaveActiveFilterState persists the user's auto-remembered active filter state.
func (s *Store) SaveActiveFilterState(userID string, state ActiveFilterState) error {
	if len(state.MapperJSON) == 0 {
		state.MapperJSON = json.RawMessage(`{}`)
	}
	if len(state.SpareRoomJSON) == 0 {
		state.SpareRoomJSON = json.RawMessage(`{}`)
	}
	raw, err := json.Marshal(state)
	if err != nil {
		return err
	}
	now := time.Now().UTC().Format(time.RFC3339)
	_, err = s.db.Exec(`UPDATE users SET last_filter_json = ?, updated_at = ? WHERE id = ?`, string(raw), now, userID)
	return err
}

// ListSavedFilters returns all named filter presets for a user.
func (s *Store) ListSavedFilters(userID string) ([]SavedFilter, error) {
	rows, err := s.db.Query(`
SELECT id, user_id, name, kind, mapper_filter_id, spareroom_filter_id, mapper_json, spareroom_json, created_at, updated_at
FROM saved_filters
WHERE user_id = ?
ORDER BY updated_at DESC, name ASC
`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]SavedFilter, 0)
	for rows.Next() {
		var f SavedFilter
		var mapperStr, srStr string
		if err := rows.Scan(
			&f.ID, &f.UserID, &f.Name, &f.Kind, &f.MapperFilterID, &f.SpareRoomFilterID,
			&mapperStr, &srStr, &f.CreatedAt, &f.UpdatedAt,
		); err != nil {
			return nil, err
		}
		if f.Kind == "" {
			f.Kind = "coupled"
		}
		if mapperStr == "" {
			mapperStr = "{}"
		}
		if srStr == "" {
			srStr = "{}"
		}
		f.MapperJSON = json.RawMessage(mapperStr)
		f.SpareRoomJSON = json.RawMessage(srStr)
		out = append(out, f)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

// UpsertSavedFilter creates or updates a named filter preset scoped to userID.
func (s *Store) UpsertSavedFilter(userID string, input SavedFilter) (SavedFilter, error) {
	cleanName := strings.TrimSpace(input.Name)
	if cleanName == "" {
		return SavedFilter{}, errors.New("filter name is required")
	}
	kind := strings.ToLower(strings.TrimSpace(input.Kind))
	switch kind {
	case "mapper", "spareroom", "coupled":
	case "":
		kind = "coupled"
	default:
		return SavedFilter{}, errors.New("kind must be mapper, spareroom, or coupled")
	}

	mapper := input.MapperJSON
	if len(mapper) == 0 {
		mapper = json.RawMessage(`{}`)
	}
	spareroom := input.SpareRoomJSON
	if len(spareroom) == 0 {
		spareroom = json.RawMessage(`{}`)
	}
	now := time.Now().UTC().Format(time.RFC3339)
	id := strings.TrimSpace(input.ID)
	if id == "" {
		id = uuid.NewString()
	}

	_, err := s.db.Exec(`
INSERT INTO saved_filters (id, user_id, name, kind, mapper_filter_id, spareroom_filter_id, mapper_json, spareroom_json, created_at, updated_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
	name = excluded.name,
	kind = excluded.kind,
	mapper_filter_id = excluded.mapper_filter_id,
	spareroom_filter_id = excluded.spareroom_filter_id,
	mapper_json = excluded.mapper_json,
	spareroom_json = excluded.spareroom_json,
	updated_at = excluded.updated_at
WHERE saved_filters.user_id = excluded.user_id
`, id, userID, cleanName, kind, strings.TrimSpace(input.MapperFilterID), strings.TrimSpace(input.SpareRoomFilterID), string(mapper), string(spareroom), now, now)
	if err != nil {
		return SavedFilter{}, err
	}
	return SavedFilter{
		ID:                id,
		UserID:            userID,
		Name:              cleanName,
		Kind:              kind,
		MapperFilterID:    strings.TrimSpace(input.MapperFilterID),
		SpareRoomFilterID: strings.TrimSpace(input.SpareRoomFilterID),
		MapperJSON:        mapper,
		SpareRoomJSON:     spareroom,
		CreatedAt:         now,
		UpdatedAt:         now,
	}, nil
}

func (s *Store) DeleteSavedFilter(userID, id string) error {
	_, err := s.db.Exec(`DELETE FROM saved_filters WHERE id = ? AND user_id = ?`, id, userID)
	return err
}

// Per-user listing groups & saved listings

func (s *Store) ListUserListingGroups(userID string) ([]ListingGroup, error) {
	rows, err := s.db.Query(`
SELECT id, name, color, created_at
FROM listing_groups
WHERE user_id = ?
ORDER BY created_at ASC, name ASC
`, userID)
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

func (s *Store) UpsertUserListingGroup(userID, id, name, color string) (ListingGroup, error) {
	cleanName := strings.TrimSpace(name)
	if cleanName == "" {
		return ListingGroup{}, errors.New("group name is required")
	}
	if strings.TrimSpace(color) == "" {
		color = "#0f766e"
	}
	if strings.TrimSpace(id) == "" {
		id = uuid.NewString()
	}
	now := time.Now().UTC().Format(time.RFC3339)
	_, err := s.db.Exec(`
INSERT INTO listing_groups (id, user_id, name, color, created_at)
VALUES (?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
	name = excluded.name,
	color = excluded.color
WHERE listing_groups.user_id = excluded.user_id
`, id, userID, cleanName, color, now)
	if err != nil {
		return ListingGroup{}, err
	}
	return ListingGroup{ID: id, Name: cleanName, Color: color, CreatedAt: now}, nil
}

func (s *Store) DeleteUserListingGroup(userID, groupID string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec(`DELETE FROM user_saved_listings WHERE user_id = ? AND group_id = ?`, userID, groupID); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM listing_groups WHERE id = ? AND user_id = ?`, groupID, userID); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) ListUserSavedListings(userID string) ([]SavedListing, error) {
	rows, err := s.db.Query(`
SELECT listing_id, group_id, note, created_at
FROM user_saved_listings
WHERE user_id = ?
ORDER BY created_at DESC
`, userID)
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

func (s *Store) SaveUserListingToGroup(userID, listingID, groupID, note string) error {
	// Ensure the group belongs to this user
	var owner string
	err := s.db.QueryRow(`SELECT user_id FROM listing_groups WHERE id = ?`, groupID).Scan(&owner)
	if errors.Is(err, sql.ErrNoRows) || owner != userID {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	now := time.Now().UTC().Format(time.RFC3339)
	_, err = s.db.Exec(`
INSERT INTO user_saved_listings (user_id, listing_id, group_id, note, created_at)
VALUES (?, ?, ?, ?, ?)
ON CONFLICT(user_id, listing_id) DO UPDATE SET
	group_id = excluded.group_id,
	note = excluded.note
`, userID, listingID, groupID, note, now)
	return err
}

func (s *Store) UnsaveUserListing(userID, listingID string) error {
	_, err := s.db.Exec(`DELETE FROM user_saved_listings WHERE user_id = ? AND listing_id = ?`, userID, listingID)
	return err
}
