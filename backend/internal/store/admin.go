package store

import (
	"crypto/rand"
	"database/sql"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"time"
)

var (
	ErrInviteInvalid = errors.New("invalid, expired, or exhausted invite code")
)

type InviteCode struct {
	Code      string `json:"code"`
	Label     string `json:"label"`
	CreatedBy string `json:"createdBy"`
	MaxUses   int    `json:"maxUses"` // 0 = unlimited
	UsesCount int    `json:"usesCount"`
	ExpiresAt string `json:"expiresAt,omitempty"`
	Revoked   bool   `json:"revoked"`
	CreatedAt string `json:"createdAt"`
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

func (s *Store) CreateInviteCode(createdBy, label string, maxUses int, ttl time.Duration) (InviteCode, error) {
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
		CreatedBy: createdBy,
		MaxUses:   maxUses,
		UsesCount: 0,
		ExpiresAt: expiresAt,
		Revoked:   false,
		CreatedAt: now.Format(time.RFC3339),
	}
	_, err = s.db.Exec(`
INSERT INTO invite_codes (code, label, created_by, max_uses, uses_count, expires_at, revoked, created_at)
VALUES (?, ?, ?, ?, 0, ?, 0, ?)
`, inv.Code, inv.Label, inv.CreatedBy, inv.MaxUses, inv.ExpiresAt, inv.CreatedAt)
	if err != nil {
		return InviteCode{}, err
	}
	return inv, nil
}

func (s *Store) ListInviteCodes() ([]InviteCode, error) {
	rows, err := s.db.Query(`
SELECT code, label, created_by, max_uses, uses_count, expires_at, revoked, created_at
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
			&inv.Code, &inv.Label, &inv.CreatedBy, &inv.MaxUses, &inv.UsesCount,
			&inv.ExpiresAt, &revoked, &inv.CreatedAt,
		); err != nil {
			return nil, err
		}
		inv.Revoked = revoked != 0
		out = append(out, inv)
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

func (s *Store) ValidateInviteCode(code string) error {
	norm := strings.ToUpper(strings.TrimSpace(code))
	if norm == "" {
		return ErrInviteInvalid
	}
	var maxUses, usesCount, revoked int
	var expiresAt string
	err := s.db.QueryRow(`
SELECT max_uses, uses_count, expires_at, revoked
FROM invite_codes
WHERE code = ?
`, norm).Scan(&maxUses, &usesCount, &expiresAt, &revoked)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrInviteInvalid
	}
	if err != nil {
		return err
	}
	if revoked != 0 {
		return ErrInviteInvalid
	}
	if expiresAt != "" {
		if exp, err := time.Parse(time.RFC3339, expiresAt); err == nil && time.Now().UTC().After(exp) {
			return ErrInviteInvalid
		}
	}
	if maxUses > 0 && usesCount >= maxUses {
		return ErrInviteInvalid
	}
	return nil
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
SELECT id, email, display_name, created_at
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
		if err := rows.Scan(&u.ID, &u.Email, &u.DisplayName, &u.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, nil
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
