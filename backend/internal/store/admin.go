package store

import (
	"crypto/rand"
	"database/sql"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"
)

var (
	ErrInviteInvalid     = errors.New("invalid, expired, or exhausted invite code")
	ErrResetTokenInvalid = errors.New("invalid or expired password reset link")
)

type InviteCode struct {
	Code      string `json:"code"`
	Label     string `json:"label"`
	Role      string `json:"role"`
	CreatedBy string `json:"createdBy"`
	MaxUses   int    `json:"maxUses"` // 0 = unlimited
	UsesCount int    `json:"usesCount"`
	ExpiresAt string `json:"expiresAt,omitempty"`
	Revoked   bool   `json:"revoked"`
	CreatedAt string `json:"createdAt"`
}

func NormalizeRole(role string) string {
	switch strings.ToLower(strings.TrimSpace(role)) {
	case "admin":
		return "admin"
	case "operator":
		return "operator"
	default:
		return "user"
	}
}

const inviteAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

func generateReadableInviteCode() (string, error) {
	part := func(n int) (string, error) {
		var b strings.Builder
		b.Grow(n)
		max := big.NewInt(int64(len(inviteAlphabet)))
		for i := 0; i < n; i++ {
			num, err := rand.Int(rand.Reader, max)
			if err != nil {
				return "", err
			}
			b.WriteByte(inviteAlphabet[num.Int64()])
		}
		return b.String(), nil
	}
	p1, err := part(4)
	if err != nil {
		return "", err
	}
	p2, err := part(4)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("LM-%s-%s", p1, p2), nil
}

func (s *Store) CreateInviteCode(createdBy, label, role string, maxUses int, ttl time.Duration) (InviteCode, error) {
	if maxUses < 0 {
		maxUses = 0
	}
	code, err := generateReadableInviteCode()
	if err != nil {
		return InviteCode{}, err
	}
	now := time.Now().UTC()
	expiresAt := ""
	if ttl > 0 {
		expiresAt = now.Add(ttl).Format(time.RFC3339)
	}
	inv := InviteCode{
		Code:      code,
		Label:     strings.TrimSpace(label),
		Role:      NormalizeRole(role),
		CreatedBy: createdBy,
		MaxUses:   maxUses,
		UsesCount: 0,
		ExpiresAt: expiresAt,
		Revoked:   false,
		CreatedAt: now.Format(time.RFC3339),
	}
	_, err = s.db.Exec(`
INSERT INTO invite_codes (code, label, role, created_by, max_uses, uses_count, expires_at, revoked, created_at)
VALUES (?, ?, ?, ?, ?, 0, ?, 0, ?)
`, inv.Code, inv.Label, inv.Role, inv.CreatedBy, inv.MaxUses, inv.ExpiresAt, inv.CreatedAt)
	if err != nil {
		return InviteCode{}, err
	}
	return inv, nil
}

func (s *Store) ListInviteCodes() ([]InviteCode, error) {
	rows, err := s.db.Query(`
SELECT code, label, COALESCE(NULLIF(role, ''), 'user'), created_by, max_uses, uses_count, expires_at, revoked, created_at
FROM invite_codes
ORDER BY created_at DESC
`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]InviteCode, 0)
	for rows.Next() {
		var inv InviteCode
		var revoked int
		if err := rows.Scan(
			&inv.Code, &inv.Label, &inv.Role, &inv.CreatedBy, &inv.MaxUses, &inv.UsesCount,
			&inv.ExpiresAt, &revoked, &inv.CreatedAt,
		); err != nil {
			return nil, err
		}
		inv.Revoked = revoked != 0
		out = append(out, inv)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

func (s *Store) RevokeInviteCode(code string) error {
	norm := strings.ToUpper(strings.TrimSpace(code))
	_, err := s.db.Exec(`UPDATE invite_codes SET revoked = 1 WHERE code = ?`, norm)
	return err
}

func (s *Store) DeleteInviteCode(code string) error {
	norm := strings.ToUpper(strings.TrimSpace(code))
	_, err := s.db.Exec(`DELETE FROM invite_codes WHERE code = ?`, norm)
	return err
}

func (s *Store) ValidateInviteCode(code string) (string, error) {
	norm := strings.ToUpper(strings.TrimSpace(code))
	if norm == "" {
		return "", ErrInviteInvalid
	}
	var maxUses, usesCount, revoked int
	var expiresAt, role string
	err := s.db.QueryRow(`
SELECT max_uses, uses_count, expires_at, revoked, COALESCE(NULLIF(role, ''), 'user')
FROM invite_codes
WHERE code = ?
`, norm).Scan(&maxUses, &usesCount, &expiresAt, &revoked, &role)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrInviteInvalid
	}
	if err != nil {
		return "", err
	}
	if revoked != 0 {
		return "", ErrInviteInvalid
	}
	if expiresAt != "" {
		if exp, err := time.Parse(time.RFC3339, expiresAt); err == nil && time.Now().UTC().After(exp) {
			return "", ErrInviteInvalid
		}
	}
	if maxUses > 0 && usesCount >= maxUses {
		return "", ErrInviteInvalid
	}
	return NormalizeRole(role), nil
}

func (s *Store) ConsumeInviteCode(code string) error {
	norm := strings.ToUpper(strings.TrimSpace(code))
	if norm == "" {
		return ErrInviteInvalid
	}
	res, err := s.db.Exec(`
UPDATE invite_codes
SET uses_count = uses_count + 1
WHERE code = ? AND revoked = 0 AND (max_uses = 0 OR uses_count < max_uses)
`, norm)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrInviteInvalid
	}
	return nil
}

func (s *Store) ListUsers() ([]User, error) {
	rows, err := s.db.Query(`
SELECT id, email, display_name, COALESCE(NULLIF(role, ''), 'user'), created_at
FROM users
ORDER BY created_at DESC
`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]User, 0)
	for rows.Next() {
		var u User
		if err := rows.Scan(&u.ID, &u.Email, &u.DisplayName, &u.Role, &u.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

func (s *Store) GetUserByID(id string) (User, bool, error) {
	var u User
	err := s.db.QueryRow(`
SELECT id, email, display_name, COALESCE(NULLIF(role, ''), 'user'), created_at
FROM users
WHERE id = ?
`, id).Scan(&u.ID, &u.Email, &u.DisplayName, &u.Role, &u.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return User{}, false, nil
	}
	if err != nil {
		return User{}, false, err
	}
	return u, true, nil
}

func (s *Store) GetUserByEmail(email string) (User, bool, error) {
	var u User
	err := s.db.QueryRow(`
SELECT id, email, display_name, COALESCE(NULLIF(role, ''), 'user'), created_at
FROM users
WHERE email = ?
`, normalizeEmail(email)).Scan(&u.ID, &u.Email, &u.DisplayName, &u.Role, &u.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return User{}, false, nil
	}
	if err != nil {
		return User{}, false, err
	}
	return u, true, nil
}

func (s *Store) UpdateUserRole(userID, role string) error {
	norm := NormalizeRole(role)
	now := time.Now().UTC().Format(time.RFC3339)
	res, err := s.db.Exec(`UPDATE users SET role = ?, updated_at = ? WHERE id = ?`, norm, now, userID)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

// CreatePasswordResetToken generates a one-time 32-byte random token, stores its
// SHA-256 hash in SQLite with the given TTL, and returns the raw token for the link.
func (s *Store) CreatePasswordResetToken(userID string, ttl time.Duration) (string, string, error) {
	if ttl <= 0 {
		ttl = 30 * time.Minute
	}
	raw, err := generateSessionToken()
	if err != nil {
		return "", "", err
	}
	now := time.Now().UTC()
	exp := now.Add(ttl).Format(time.RFC3339)
	_, err = s.db.Exec(`
INSERT INTO password_reset_tokens (token_hash, user_id, expires_at, used, created_at)
VALUES (?, ?, ?, 0, ?)
`, hashSessionToken(raw), userID, exp, now.Format(time.RFC3339))
	if err != nil {
		return "", "", err
	}
	return raw, exp, nil
}

// ResetPasswordWithToken atomically validates a one-time reset token, updates the
// user's bcrypt password hash, marks the token used, and revokes existing sessions.
func (s *Store) ResetPasswordWithToken(rawToken, newPassword string) error {
	rawToken = strings.TrimSpace(rawToken)
	if rawToken == "" {
		return ErrResetTokenInvalid
	}
	if len(newPassword) < 8 {
		return errors.New("password must be at least 8 characters")
	}

	tokenHash := hashSessionToken(rawToken)
	var userID, expiresAt string
	var used int
	err := s.db.QueryRow(`
SELECT user_id, expires_at, used
FROM password_reset_tokens
WHERE token_hash = ?
`, tokenHash).Scan(&userID, &expiresAt, &used)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrResetTokenInvalid
	}
	if err != nil {
		return err
	}
	if used != 0 {
		return ErrResetTokenInvalid
	}
	if exp, err := time.Parse(time.RFC3339, expiresAt); err == nil && time.Now().UTC().After(exp) {
		return ErrResetTokenInvalid
	}

	pwHash, err := bcrypt.GenerateFromPassword([]byte(newPassword), bcrypt.DefaultCost)
	if err != nil {
		return fmt.Errorf("hash password: %w", err)
	}
	now := time.Now().UTC().Format(time.RFC3339)

	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	res, err := tx.Exec(`UPDATE password_reset_tokens SET used = 1 WHERE token_hash = ? AND used = 0`, tokenHash)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrResetTokenInvalid
	}
	if _, err := tx.Exec(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`, string(pwHash), now, userID); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM sessions WHERE user_id = ?`, userID); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) GetSetting(key string) (string, bool) {
	var val string
	err := s.db.QueryRow(`SELECT value FROM app_settings WHERE key = ?`, key).Scan(&val)
	if err != nil {
		return "", false
	}
	return val, true
}

func (s *Store) SetSetting(key, value string) error {
	now := time.Now().UTC().Format(time.RFC3339)
	_, err := s.db.Exec(`
INSERT INTO app_settings (key, value, updated_at)
VALUES (?, ?, ?)
ON CONFLICT(key) DO UPDATE SET
	value = excluded.value,
	updated_at = excluded.updated_at
`, key, value, now)
	return err
}

type PostcodeSyncRecord struct {
	Postcode     string  `json:"postcode"`
	LastSyncedAt string  `json:"lastSyncedAt"`
	CardsSeen    int     `json:"cardsSeen"`
	NewSaved     int     `json:"newSaved"`
	Lat          float64 `json:"lat,omitempty"`
	Lon          float64 `json:"lon,omitempty"`
}

func (s *Store) RecordPostcodeSync(postcode string, cardsSeen, newSaved int) error {
	norm := strings.ToUpper(strings.TrimSpace(postcode))
	if norm == "" {
		return nil
	}
	now := time.Now().UTC().Format(time.RFC3339)
	_, err := s.db.Exec(`
INSERT INTO postcode_sync_log (postcode, last_synced_at, cards_seen, new_saved)
VALUES (?, ?, ?, ?)
ON CONFLICT(postcode) DO UPDATE SET
	last_synced_at = excluded.last_synced_at,
	cards_seen = excluded.cards_seen,
	new_saved = excluded.new_saved
`, norm, now, cardsSeen, newSaved)
	return err
}

func (s *Store) ListPostcodeSyncLog() ([]PostcodeSyncRecord, error) {
	rows, err := s.db.Query(`
SELECT postcode, last_synced_at, cards_seen, new_saved
FROM postcode_sync_log
ORDER BY last_synced_at DESC
`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]PostcodeSyncRecord, 0)
	for rows.Next() {
		var r PostcodeSyncRecord
		if err := rows.Scan(&r.Postcode, &r.LastSyncedAt, &r.CardsSeen, &r.NewSaved); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

// ListingPostcodeCentroids returns the average (lat, lon) per outward postcode from cached listings.
func (s *Store) ListingPostcodeCentroids() (map[string][2]float64, error) {
	rows, err := s.db.Query(`
SELECT UPPER(TRIM(postcode)), AVG(lat), AVG(lon)
FROM listings
WHERE postcode != '' AND lat != 0 AND lon != 0
GROUP BY UPPER(TRIM(postcode))
`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make(map[string][2]float64)
	for rows.Next() {
		var pc string
		var lat, lon float64
		if err := rows.Scan(&pc, &lat, &lon); err != nil {
			return nil, err
		}
		// Normalize to outward code (first token before space)
		if idx := strings.IndexByte(pc, ' '); idx > 0 {
			pc = pc[:idx]
		}
		if pc != "" {
			out[pc] = [2]float64{lat, lon}
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}
