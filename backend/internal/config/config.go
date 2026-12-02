package config

import (
	"bufio"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type Config struct {
	Port                    string
	TflAppKey               string
	TflModes                []string
	CacheDir                string
	GoogleMapsAPIKey        string
	GoogleMonthlyQuotaLimit int
	SQLitePath              string
	ValhallaURL             string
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

	return Config{
		Port:                    port,
		TflAppKey:               appKey,
		TflModes:                modes,
		CacheDir:                cacheDir,
		GoogleMapsAPIKey:        strings.TrimSpace(os.Getenv("GOOGLE_MAPS_API_KEY")),
		GoogleMonthlyQuotaLimit: quotaLimit,
		SQLitePath:              sqlitePath,
		ValhallaURL:             strings.TrimRight(getEnv("VALHALLA_URL", "http://localhost:8002"), "/"),
	}
}

func getEnv(key, fallback string) string {
	if val := strings.TrimSpace(os.Getenv(key)); val != "" {
		return val
	}
	return fallback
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
