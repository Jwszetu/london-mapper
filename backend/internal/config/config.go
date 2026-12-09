package config

import (
	"bufio"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type Config struct {
	AppEnv                  string
	EnableScrapers          bool
	SeedDevData             bool
	Port                    string
	TflAppKey               string
	TflModes                []string
	CacheDir                string
	GoogleMapsAPIKey        string
	GoogleMonthlyQuotaLimit int
	SQLitePath              string
	ValhallaURL             string
	AdminEmails             []string
	InviteCode              string
	AllowedOrigins          []string
	SMTPHost                string
	SMTPPort                string
	SMTPUser                string
	SMTPPass                string
	SMTPFrom                string
	AppBaseURL              string
	NuiteeAPIKey            string
	NuiteeMode              string
	BookingAffiliateID      string
}

func (c Config) SMTPConfigured() bool {
	return c.SMTPHost != "" && c.SMTPUser != "" && c.SMTPPass != ""
}

func (c Config) IsAdmin(email string) bool {
	norm := strings.ToLower(strings.TrimSpace(email))
	if norm == "" {
		return false
	}
	for _, a := range c.AdminEmails {
		if a == norm {
			return true
		}
	}
	return false
}

func Load() Config {
	loadDotEnv(".env")
	loadDotEnv(filepath.Join("..", ".env"))

	port := getEnv("PORT", "8080")
	appKey := strings.TrimSpace(os.Getenv("TFL_APP_KEY"))

	modesRaw := getEnv("TFL_MODES", "tube,dlr,elizabeth-line,overground")
	var modes []string
	for _, m := range strings.Split(modesRaw, ",") {
		m = strings.TrimSpace(m)
		if m != "" {
			modes = append(modes, m)
		}
	}

	cacheDir := getEnv("CACHE_DIR", filepath.Join("data", "cache"))
	if _, err := os.Stat(filepath.Join("..", ".env")); err == nil && strings.HasPrefix(cacheDir, "./backend/") {
		cacheDir = strings.TrimPrefix(cacheDir, "./backend/")
	}

	sqlitePath := getEnv("SQLITE_PATH", filepath.Join("data", "london_mapper.db"))
	if _, err := os.Stat(filepath.Join("..", ".env")); err == nil && strings.HasPrefix(sqlitePath, "./backend/") {
		sqlitePath = strings.TrimPrefix(sqlitePath, "./backend/")
	}

	quotaLimit := 9000
	if raw := strings.TrimSpace(os.Getenv("GOOGLE_MONTHLY_QUOTA_LIMIT")); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 {
			quotaLimit = parsed
		}
	}

	var adminEmails []string
	for _, rawEmail := range strings.Split(os.Getenv("ADMIN_EMAIL"), ",") {
		if e := strings.ToLower(strings.TrimSpace(rawEmail)); e != "" {
			adminEmails = append(adminEmails, e)
		}
	}

	var allowedOrigins []string
	for _, rawOrigin := range strings.Split(os.Getenv("ALLOWED_ORIGINS"), ",") {
		if o := strings.TrimRight(strings.TrimSpace(rawOrigin), "/"); o != "" {
			allowedOrigins = append(allowedOrigins, o)
		}
	}

	return Config{
		AppEnv:                  getEnv("APP_ENV", "production"),
		EnableScrapers:          parseBoolEnv("ENABLE_SCRAPERS", true),
		SeedDevData:             parseBoolEnv("SEED_DEV_DATA", false),
		Port:                    port,
		TflAppKey:               appKey,
		TflModes:                modes,
		CacheDir:                cacheDir,
		GoogleMapsAPIKey:        strings.TrimSpace(os.Getenv("GOOGLE_MAPS_API_KEY")),
		GoogleMonthlyQuotaLimit: quotaLimit,
		SQLitePath:              sqlitePath,
		ValhallaURL:             strings.TrimRight(getEnv("VALHALLA_URL", "http://localhost:8002"), "/"),
		AdminEmails:             adminEmails,
		InviteCode:              strings.TrimSpace(os.Getenv("INVITE_CODE")),
		AllowedOrigins:          allowedOrigins,
		SMTPHost:                strings.TrimSpace(os.Getenv("SMTP_HOST")),
		SMTPPort:                getEnv("SMTP_PORT", "587"),
		SMTPUser:                strings.TrimSpace(os.Getenv("SMTP_USER")),
		SMTPPass:                strings.TrimSpace(os.Getenv("SMTP_PASS")),
		SMTPFrom:                strings.TrimSpace(os.Getenv("SMTP_FROM")),
		AppBaseURL:              strings.TrimRight(strings.TrimSpace(os.Getenv("APP_BASE_URL")), "/"),
		NuiteeAPIKey:            strings.TrimSpace(os.Getenv("NUITEE_API_KEY")),
		NuiteeMode:              strings.ToLower(strings.TrimSpace(os.Getenv("NUITEE_MODE"))),
		BookingAffiliateID:      strings.TrimSpace(os.Getenv("BOOKING_AFFILIATE_ID")),
	}
}

func getEnv(key, fallback string) string {
	if val := strings.TrimSpace(os.Getenv(key)); val != "" {
		return val
	}
	return fallback
}

func parseBoolEnv(key string, fallback bool) bool {
	raw := strings.ToLower(strings.TrimSpace(os.Getenv(key)))
	switch raw {
	case "1", "true", "yes", "on":
		return true
	case "0", "false", "no", "off":
		return false
	default:
		return fallback
	}
}

func loadDotEnv(path string) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		idx := strings.IndexByte(line, '=')
		if idx <= 0 {
			continue
		}
		key := strings.TrimSpace(line[:idx])
		val := strings.TrimSpace(line[idx+1:])
		val = strings.Trim(val, `"'`)
		if key != "" && os.Getenv(key) == "" {
			_ = os.Setenv(key, val)
		}
	}
}
