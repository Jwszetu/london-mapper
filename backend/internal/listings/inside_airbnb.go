package listings

import (
	"bufio"
	"compress/gzip"
	"context"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"london-mapper/backend/internal/providers"
	"london-mapper/backend/internal/store"
)

var insideAirbnbDateRe = regexp.MustCompile(`\b(20\d{2}-\d{2}-\d{2})\b`)

// InsideAirbnbProvider streams official Inside Airbnb London listings.csv or
// listings.csv.gz exports into the normalized multi-source listings store.
type InsideAirbnbProvider struct {
	store      *store.Store
	httpClient *http.Client
}

func NewInsideAirbnbProvider(st *store.Store) *InsideAirbnbProvider {
	return &InsideAirbnbProvider{
		store: st,
		httpClient: &http.Client{
			Timeout: 120 * time.Second,
		},
	}
}

func (p *InsideAirbnbProvider) Name() string               { return "inside_airbnb" }
func (p *InsideAirbnbProvider) Category() providers.Category { return providers.CategoryShortStay }
func (p *InsideAirbnbProvider) Enabled() bool              { return true }

type InsideAirbnbImportOptions struct {
	SnapshotDate string
	Replace      bool
}

type InsideAirbnbImportResult struct {
	RowsRead     int    `json:"rowsRead"`
	Imported     int    `json:"imported"`
	Skipped      int    `json:"skipped"`
	SnapshotDate string `json:"snapshotDate"`
	Attribution  string `json:"attribution"`
}

func (p *InsideAirbnbProvider) Sync(ctx context.Context, opts providers.SyncOptions) (providers.SyncResult, error) {
	if strings.TrimSpace(opts.SourceURL) == "" {
		return providers.SyncResult{}, errors.New("source URL is required for Inside Airbnb sync")
	}
	res, err := p.ImportFromURL(ctx, opts.SourceURL, InsideAirbnbImportOptions{
		Replace: opts.Replace,
	})
	if err != nil {
		return providers.SyncResult{}, err
	}
	return providers.SyncResult{
		Provider:     p.Name(),
		Category:     p.Category(),
		ItemsSeen:    res.RowsRead,
		ItemsSaved:   res.Imported,
		SnapshotDate: res.SnapshotDate,
		Attribution:  res.Attribution,
		SyncedAt:     time.Now().UTC(),
	}, nil
}

// ValidateInsideAirbnbURL restricts remote fetches to official Inside Airbnb HTTPS hosts
// to prevent SSRF against internal Docker or LAN services.
func ValidateInsideAirbnbURL(rawURL string) error {
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return errors.New("invalid URL")
	}
	if parsed.Scheme != "https" {
		return errors.New("Inside Airbnb import URL must use https://")
	}
	host := strings.ToLower(parsed.Hostname())
	if host != "data.insideairbnb.com" && host != "insideairbnb.com" && host != "www.insideairbnb.com" {
		return fmt.Errorf("host %q is not an official Inside Airbnb domain (expected data.insideairbnb.com)", host)
	}
	return nil
}

func (p *InsideAirbnbProvider) ImportFromURL(
	ctx context.Context,
	rawURL string,
	opts InsideAirbnbImportOptions,
) (InsideAirbnbImportResult, error) {
	if err := ValidateInsideAirbnbURL(rawURL); err != nil {
		return InsideAirbnbImportResult{}, err
	}
	if opts.SnapshotDate == "" {
		if m := insideAirbnbDateRe.FindStringSubmatch(rawURL); len(m) == 2 {
			opts.SnapshotDate = m[1]
		}
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimSpace(rawURL), nil)
	if err != nil {
		return InsideAirbnbImportResult{}, err
	}
	req.Header.Set("User-Agent", "LondonMapper/1.0 (+https://insideairbnb.com/london/)")

	resp, err := p.httpClient.Do(req)
	if err != nil {
		return InsideAirbnbImportResult{}, fmt.Errorf("download Inside Airbnb dataset: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return InsideAirbnbImportResult{}, fmt.Errorf("Inside Airbnb returned HTTP %d", resp.StatusCode)
	}

	// Cap remote download at 150 MB compressed/uncompressed for safety
	limited := io.LimitReader(resp.Body, 150<<20)
	return p.ImportFromReader(limited, opts)
}

func (p *InsideAirbnbProvider) ImportFromReader(
	r io.Reader,
	opts InsideAirbnbImportOptions,
) (InsideAirbnbImportResult, error) {
	br := bufio.NewReaderSize(r, 64*1024)
	magic, err := br.Peek(2)
	if err != nil && !errors.Is(err, io.EOF) {
		return InsideAirbnbImportResult{}, fmt.Errorf("read dataset header: %w", err)
	}

	var csvSrc io.Reader = br
	if len(magic) == 2 && magic[0] == 0x1f && magic[1] == 0x8b {
		gz, err := gzip.NewReader(br)
		if err != nil {
			return InsideAirbnbImportResult{}, fmt.Errorf("open gzip stream: %w", err)
		}
		defer gz.Close()
		csvSrc = gz
	}

	cr := csv.NewReader(csvSrc)
	cr.FieldsPerRecord = -1
	cr.LazyQuotes = true

	headers, err := cr.Read()
	if err != nil {
		return InsideAirbnbImportResult{}, fmt.Errorf("read CSV header: %w", err)
	}

	col := make(map[string]int, len(headers))
	for i, h := range headers {
		clean := strings.ToLower(strings.TrimSpace(strings.TrimPrefix(h, "\ufeff")))
		col[clean] = i
	}
	for _, required := range []string{"id", "name", "latitude", "longitude", "price"} {
		if _, ok := col[required]; !ok {
			return InsideAirbnbImportResult{}, fmt.Errorf("CSV missing required Inside Airbnb column %q", required)
		}
	}

	if opts.Replace {
		if err := p.store.ClearListingsBySource("inside_airbnb"); err != nil {
			return InsideAirbnbImportResult{}, fmt.Errorf("clear previous inside_airbnb rows: %w", err)
		}
	}

	get := func(row []string, key string) string {
		idx, ok := col[key]
		if !ok || idx < 0 || idx >= len(row) {
			return ""
		}
		return strings.TrimSpace(row[idx])
	}

	snapshotDate := strings.TrimSpace(opts.SnapshotDate)
	const batchSize = 1000
	batch := make([]store.Listing, 0, batchSize)
	var res InsideAirbnbImportResult

	flush := func() error {
		if len(batch) == 0 {
			return nil
		}
		n, err := p.store.UpsertListings(batch)
		if err != nil {
			return err
		}
		res.Imported += n
		batch = batch[:0]
		return nil
	}

	for {
		row, err := cr.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			res.Skipped++
			continue
		}
		res.RowsRead++

		rawID := get(row, "id")
		title := get(row, "name")
		if rawID == "" || title == "" {
			res.Skipped++
			continue
		}

		lat, err1 := strconv.ParseFloat(get(row, "latitude"), 64)
		lon, err2 := strconv.ParseFloat(get(row, "longitude"), 64)
		if err1 != nil || err2 != nil || lat < 51.20 || lat > 51.75 || lon < -0.60 || lon > 0.40 {
			res.Skipped++
			continue
		}

		// Filter out inactive listings when availability_365 is explicitly 0
		if availRaw := get(row, "availability_365"); availRaw != "" {
			if avail, err := strconv.Atoi(availRaw); err == nil && avail <= 0 {
				res.Skipped++
				continue
			}
		}

		price := parseInsideAirbnbPrice(get(row, "price"))
		if price <= 0 || price > 5000 {
			res.Skipped++
			continue
		}

		if snapshotDate == "" {
			if scraped := get(row, "last_scraped"); scraped != "" {
				if m := insideAirbnbDateRe.FindStringSubmatch(scraped); len(m) == 2 {
					snapshotDate = m[1]
				}
			}
		}

		roomTypeRaw := get(row, "room_type")
		stayType := normalizeAirbnbStayType(roomTypeRaw)
		if roomTypeRaw == "" {
			roomTypeRaw = "Short stay"
		}

		area := get(row, "neighbourhood_cleansed")
		if area == "" {
			area = get(row, "neighbourhood")
		}

		listingURL := get(row, "listing_url")
		if listingURL == "" {
			listingURL = "https://www.airbnb.co.uk/rooms/" + rawID
		}

		desc := cleanInsideAirbnbDescription(get(row, "description"))
		if desc == "" {
			if area != "" {
				desc = fmt.Sprintf("%s in %s.", roomTypeRaw, area)
			} else {
				desc = roomTypeRaw
			}
		}

		minNights := 0
		if mn, err := strconv.Atoi(get(row, "minimum_nights")); err == nil && mn > 0 {
			minNights = mn
		}
		reviewCount := 0
		if rc, err := strconv.Atoi(get(row, "number_of_reviews")); err == nil && rc > 0 {
			reviewCount = rc
		}
		rating := 0.0
		if rt, err := strconv.ParseFloat(get(row, "review_scores_rating"), 64); err == nil && rt > 0 {
			if rt > 5.0 {
				// Legacy 0..100 scale normalization
				rt = rt / 20.0
			}
			rating = math.Round(rt*100) / 100
		}

		attrs := make(map[string]any, 4)
		if sh := strings.ToLower(get(row, "host_is_superhost")); sh == "t" || sh == "true" || sh == "1" {
			attrs["superhost"] = true
		}
		if acc, err := strconv.Atoi(get(row, "accommodates")); err == nil && acc > 0 {
			attrs["accommodates"] = acc
		}
		if snapshotDate != "" {
			attrs["snapshot_date"] = snapshotDate
		}
		attrBytes, _ := json.Marshal(attrs)

		batch = append(batch, store.Listing{
			ID:             "ia-" + rawID,
			Source:         "inside_airbnb",
			Category:       "short_stay",
			StayType:       stayType,
			Title:          title,
			Description:    desc,
			PriceAmount:    price,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       roomTypeRaw,
			Area:           area,
			Lat:            lat,
			Lon:            lon,
			URL:            listingURL,
			ImageURL:       get(row, "picture_url"),
			Status:         "active",
			Rating:         rating,
			ReviewCount:    reviewCount,
			MinNights:      minNights,
			AttributesJSON: string(attrBytes),
		})

		if len(batch) >= batchSize {
			if err := flush(); err != nil {
				return res, err
			}
		}
	}

	if err := flush(); err != nil {
		return res, err
	}

	if snapshotDate == "" {
		snapshotDate = time.Now().UTC().Format("2006-01-02")
	}
	res.SnapshotDate = snapshotDate
	res.Attribution = fmt.Sprintf("Inside Airbnb · %s (CC BY 4.0)", snapshotDate)

	_ = p.store.UpsertProviderSyncStatus(store.ProviderSyncStatus{
		Provider:     "inside_airbnb",
		Category:     "short_stay",
		LastSyncedAt: time.Now().UTC().Format(time.RFC3339),
		SnapshotDate: res.SnapshotDate,
		Attribution:  res.Attribution,
		ItemCount:    res.Imported,
	})

	return res, nil
}

func parseInsideAirbnbPrice(raw string) int {
	if raw == "" {
		return 0
	}
	cleaned := strings.TrimSpace(raw)
	cleaned = strings.TrimLeft(cleaned, "$£€")
	cleaned = strings.ReplaceAll(cleaned, ",", "")
	cleaned = strings.TrimSpace(cleaned)
	if cleaned == "" {
		return 0
	}
	v, err := strconv.ParseFloat(cleaned, 64)
	if err != nil || v <= 0 {
		return 0
	}
	return int(math.Round(v))
}

func normalizeAirbnbStayType(roomType string) string {
	rt := strings.ToLower(strings.TrimSpace(roomType))
	switch {
	case strings.Contains(rt, "entire"):
		return "entire_place"
	case strings.Contains(rt, "private"):
		return "private_room"
	case strings.Contains(rt, "shared"):
		return "hostel"
	case strings.Contains(rt, "hotel"):
		return "hotel"
	default:
		return "entire_place"
	}
}

func cleanInsideAirbnbDescription(raw string) string {
	if raw == "" {
		return ""
	}
	s := strings.ReplaceAll(raw, "<br />", "\n")
	s = strings.ReplaceAll(s, "<br/>", "\n")
	s = strings.ReplaceAll(s, "<br>", "\n")
	s = htmlTagRe.ReplaceAllString(s, " ")
	s = strings.TrimSpace(s)
	if len(s) > 1200 {
		s = strings.TrimSpace(s[:1200]) + "…"
	}
	return s
}
