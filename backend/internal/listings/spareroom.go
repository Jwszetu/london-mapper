package listings

import (
	"context"
	"fmt"
	"html"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"london-mapper/backend/internal/store"
)

const spareRoomBaseURL = "https://www.spareroom.co.uk"

var (
	liBlockRe      = regexp.MustCompile(`(?s)<li\s+class="listing-result"([^>]*)>(.*?)</li>`)
	attrRe         = regexp.MustCompile(`(data-listing-[a-z0-9-]+)="([^"]*)"`)
	shortDescRe    = regexp.MustCompile(`(?s)<p\s+class="listing-card__short_description"[^>]*>(.*?)</p>`)
	cardImgRe      = regexp.MustCompile(`(?s)<img[^>]+src=['"]([^'"]*photos[^'"]*)['"]`)
	htmlTagRe      = regexp.MustCompile(`<[^>]+>`)
	detailLatRe      = regexp.MustCompile(`latitude:\s*"([-0-9.]+)"`)
	detailLonRe      = regexp.MustCompile(`longitude:\s*"([-0-9.]+)"`)
	cardBillsRe      = regexp.MustCompile(`(?i)\b(?:all\s+)?bills\s+inc(?:luded|\.?)\b`)
	detailBillsYesRe = regexp.MustCompile(`(?is)bills\s+included\??\s*</dt>\s*<dd[^>]*>\s*yes\b`)
	detailBillsNoRe  = regexp.MustCompile(`(?is)bills\s+included\??\s*</dt>\s*<dd[^>]*>\s*(?:no|some)\b`)
	detailStationRe = regexp.MustCompile(`(?is)nearest\s+station[^<]*</dt>\s*<dd[^>]*>\s*([^<]+)`)
	detailFurnishRe = regexp.MustCompile(`(?is)furnishings?</dt>\s*<dd[^>]*>\s*([^<]+)`)
	detailEnsuiteRe = regexp.MustCompile(`(?is)en-?suite</dt>\s*<dd[^>]*>\s*yes|en-?suite\s+(?:double|room|bath)`)
	detailLivingRe  = regexp.MustCompile(`(?is)living\s+room</dt>\s*<dd[^>]*>\s*shared`)
	detailParkingRe = regexp.MustCompile(`(?is)parking</dt>\s*<dd[^>]*>\s*yes`)
	detailPetsRe    = regexp.MustCompile(`(?is)pets\s+ok\??\s*</dt>\s*<dd[^>]*>\s*yes`)
	detailSmokeRe   = regexp.MustCompile(`(?is)smoking\s+ok\??\s*</dt>\s*<dd[^>]*>\s*yes`)
	detailShortRe   = regexp.MustCompile(`(?is)short\s+lets\s+considered\??\s*</dt>\s*<dd[^>]*>\s*yes`)
	detailOccRe       = regexp.MustCompile(`(?is)occupation</dt>\s*<dd[^>]*>\s*([^<]+)`)
	detailGenderRe    = regexp.MustCompile(`(?is)gender</dt>\s*<dd[^>]*>\s*([^<]+)`)
	detailFlatmatesRe = regexp.MustCompile(`(?is)(?:#|&#35;|no\.?\s*of)\s*flatmates\s*</dt>\s*<dd[^>]*>\s*([0-9]+)`)
	detailTotRoomsRe  = regexp.MustCompile(`(?is)total\s*(?:#|&#35;)\s*rooms\s*</dt>\s*<dd[^>]*>\s*([0-9]+)`)
	detailPhotoRe     = regexp.MustCompile(`(?:https?:)?//photos2\.spareroom\.co\.uk/images/flatshare/listings/large/[0-9/]+\.jpg`)
	detailFullDescRe  = regexp.MustCompile(`(?is)<p[^>]*class="[^"]*detaildesc[^"]*"[^>]*>(.*?)</p>`)
	detailBrRe        = regexp.MustCompile(`(?i)<br\s*/?>`)
	detailFeatureKVRe = regexp.MustCompile(`(?is)<dt[^>]*class="feature-list__key"[^>]*>(.*?)</dt>\s*<dd[^>]*class="feature-list__value"[^>]*>(.*?)</dd>`)
	searchIDRe        = regexp.MustCompile(`search_id=([0-9]+)`)
	srNumberRe        = regexp.MustCompile(`[0-9]+(?:\.[0-9]+)?`)
)

type SpareRoomScraper struct {
	httpClient *http.Client
}

func NewSpareRoomScraper() *SpareRoomScraper {
	return &SpareRoomScraper{
		httpClient: &http.Client{
			Timeout: 20 * time.Second,
		},
	}
}

type SpareRoomFilters struct {
	MinRentPCM        int    `json:"minRentPcm,omitempty"`
	MaxRentPCM        int    `json:"maxRentPcm,omitempty"`
	BillsIncluded     bool   `json:"billsIncluded,omitempty"`
	NoDeposit         bool   `json:"noDeposit,omitempty"`
	ShowRooms         bool   `json:"showRooms,omitempty"`
	ShowOneBeds       bool   `json:"showOneBeds,omitempty"`
	ShowBuddyUps      bool   `json:"showBuddyUps,omitempty"`
	RoomType          string `json:"roomType,omitempty"` // "", "double", "single"
	MinBeds           int    `json:"minBeds,omitempty"`  // 1..5
	MaxBeds           int    `json:"maxBeds,omitempty"`  // 1..5
	Ensuite           bool   `json:"ensuite,omitempty"`
	Furnished         string `json:"furnished,omitempty"` // "", "Y", "N"
	MinTermMonths     int    `json:"minTermMonths,omitempty"`
	MaxTermMonths     int    `json:"maxTermMonths,omitempty"`
	ShortLets         bool   `json:"shortLets,omitempty"`
	DaysAvailable     string `json:"daysAvailable,omitempty"` // "", "7 days a week", "Mon to Fri only", "Weekends only"
	LivingRoom        bool   `json:"livingRoom,omitempty"`
	Parking           bool   `json:"parking,omitempty"`
	DisabledAccess    bool   `json:"disabledAccess,omitempty"`
	PhotosOnly        bool   `json:"photosOnly,omitempty"`
	FreeToContact     bool   `json:"freeToContact,omitempty"`
	PostedBy          string `json:"postedBy,omitempty"`     // "", "private_landlords", "flatmates", "live_in", "live_out"
	RoomsFor          string `json:"roomsFor,omitempty"`     // "", "females", "males", "couples"
	ExcludeCouples    bool   `json:"excludeCouples,omitempty"`
	ShareType         string `json:"shareType,omitempty"`    // "", "P", "S"
	GenderFilter      string `json:"genderFilter,omitempty"` // "", "females", "males", "mixed"
	Smoking           string `json:"smoking,omitempty"`      // "", "Y", "N"
	PetsAllowed       bool   `json:"petsAllowed,omitempty"`
	Vegetarians       bool   `json:"vegetarians,omitempty"`
	GayShare          bool   `json:"gayShare,omitempty"`
	MinAge            int    `json:"minAge,omitempty"`
	MaxAge            int    `json:"maxAge,omitempty"`
	Keyword           string `json:"keyword,omitempty"`
}

func (f SpareRoomFilters) ApplyToQuery(q url.Values) {
	if f.MinRentPCM > 0 {
		q.Set("min_rent", strconv.Itoa(f.MinRentPCM))
		q.Set("per", "pcm")
	}
	if f.MaxRentPCM > 0 {
		q.Set("max_rent", strconv.Itoa(f.MaxRentPCM))
		q.Set("per", "pcm")
	}
	if f.BillsIncluded {
		q.Set("bills_inc", "Yes")
	}
	if f.NoDeposit {
		q.Set("no_deposit", "Y")
	}
	if f.ShowRooms {
		q.Set("showme_rooms", "Y")
	}
	if f.ShowOneBeds {
		q.Set("showme_1beds", "Y")
	}
	if f.ShowBuddyUps {
		q.Set("showme_buddyup_properties", "Y")
	}
	if f.RoomType == "double" || f.RoomType == "single" {
		q.Set("room_types", f.RoomType)
	}
	if f.MinBeds > 0 {
		q.Set("min_beds", strconv.Itoa(f.MinBeds))
	}
	if f.MaxBeds > 0 {
		q.Set("max_beds", strconv.Itoa(f.MaxBeds))
	}
	if f.Ensuite {
		q.Set("ensuite", "Y")
	}
	if f.Furnished == "Y" || f.Furnished == "N" {
		q.Set("furnished", f.Furnished)
	}
	if f.MinTermMonths > 0 {
		q.Set("min_term", strconv.Itoa(f.MinTermMonths))
	}
	if f.MaxTermMonths > 0 {
		q.Set("max_term", strconv.Itoa(f.MaxTermMonths))
	}
	if f.ShortLets {
		q.Set("short_lets_considered", "Y")
	}
	if f.DaysAvailable != "" {
		q.Set("days_of_wk_available", f.DaysAvailable)
	}
	if f.LivingRoom {
		q.Set("living_room", "shared")
	}
	if f.Parking {
		q.Set("parking", "Y")
	}
	if f.DisabledAccess {
		q.Set("disabled_access", "Y")
	}
	if f.PhotosOnly {
		q.Set("photoadsonly", "Y")
	}
	if f.FreeToContact {
		q.Set("free_to_contact", "Y")
	}
	if f.PostedBy != "" {
		q.Set("posted_by", f.PostedBy)
	}
	if f.RoomsFor != "" {
		q.Set("rooms_for", f.RoomsFor)
	}
	if f.ExcludeCouples {
		q.Set("couples", "N")
	}
	if f.ShareType == "P" || f.ShareType == "S" {
		q.Set("share_type", f.ShareType)
	}
	if f.GenderFilter == "females" || f.GenderFilter == "males" || f.GenderFilter == "mixed" {
		q.Set("genderfilter", f.GenderFilter)
	}
	if f.Smoking == "Y" || f.Smoking == "N" {
		q.Set("smoking", f.Smoking)
	}
	if f.PetsAllowed {
		q.Set("pets_req", "Y")
	}
	if f.Vegetarians {
		q.Set("vegetarians", "Y")
	}
	if f.GayShare {
		q.Set("gayshare", "Y")
	}
	if f.MinAge > 0 {
		q.Set("min_age_req", strconv.Itoa(f.MinAge))
	}
	if f.MaxAge > 0 {
		q.Set("max_age_req", strconv.Itoa(f.MaxAge))
	}
	if kw := strings.TrimSpace(f.Keyword); kw != "" {
		q.Set("keyword", kw)
	}
}

type ScrapeRequest struct {
	Postcodes   []string
	SearchURL   string
	Filters     SpareRoomFilters
	MaxListings int
}

type ScrapeResult struct {
	Listings        []store.Listing
	FetchedCards    int
	SkippedExisting int
	Errors          int
}

func (s *SpareRoomScraper) Scrape(
	ctx context.Context,
	req ScrapeRequest,
	existingIDs map[string]bool,
) (ScrapeResult, error) {
	maxListings := req.MaxListings
	if maxListings <= 0 || maxListings > 40 {
		maxListings = 24
	}

	var searchURLs []string
	if strings.TrimSpace(req.SearchURL) != "" {
		u := strings.TrimSpace(req.SearchURL)
		if !strings.HasPrefix(u, "https://www.spareroom.co.uk/") {
			return ScrapeResult{}, fmt.Errorf("searchUrl must start with https://www.spareroom.co.uk/")
		}
		searchURLs = append(searchURLs, u)
	} else {
		// Deduplicate and cap postcodes per scrape so it stays fast and polite
		seen := make(map[string]bool)
		for _, pc := range req.Postcodes {
			code := strings.ToUpper(strings.TrimSpace(pc))
			if code == "" || seen[code] {
				continue
			}
			seen[code] = true
			q := url.Values{}
			q.Set("search", code)
			q.Set("mode", "list")
			q.Set("flatshare_type", "offered")
			q.Set("action", "search")
			req.Filters.ApplyToQuery(q)
			searchURLs = append(searchURLs, spareRoomBaseURL+"/flatshare/search.pl?"+q.Encode())
			if len(searchURLs) >= 5 {
				break
			}
		}
		if len(searchURLs) == 0 {
			q := url.Values{}
			q.Set("search", "London")
			q.Set("mode", "list")
			q.Set("flatshare_type", "offered")
			q.Set("action", "search")
			req.Filters.ApplyToQuery(q)
			searchURLs = append(searchURLs, spareRoomBaseURL+"/flatshare/search.pl?"+q.Encode())
		}
	}

	var res ScrapeResult
	seenInRun := make(map[string]bool)
	candidates := make([]store.Listing, 0, maxListings)

	for _, targetURL := range searchURLs {
		if ctx.Err() != nil {
			break
		}
		body, err := s.fetchHTML(ctx, targetURL)
		if err != nil {
			res.Errors++
			continue
		}
		cards := ParseSearchPageHTML(body)
		res.FetchedCards += len(cards)

		for _, card := range cards {
			if seenInRun[card.ID] {
				continue
			}
			seenInRun[card.ID] = true

			if existingIDs[card.ID] {
				res.SkippedExisting++
				continue
			}
			if req.Filters.MaxRentPCM > 0 && card.PricePCM > req.Filters.MaxRentPCM {
				continue
			}
			if req.Filters.MinRentPCM > 0 && card.PricePCM < req.Filters.MinRentPCM {
				continue
			}
			candidates = append(candidates, card)
			if len(candidates) >= maxListings {
				break
			}
		}
		if len(candidates) >= maxListings {
			break
		}
		time.Sleep(150 * time.Millisecond)
	}

	// Fetch detail page for each new candidate to extract exact street-level lat/lon
	for i, cand := range candidates {
		if ctx.Err() != nil {
			break
		}
		if i > 0 {
			time.Sleep(120 * time.Millisecond)
		}
		detailHTML, err := s.fetchHTML(ctx, cand.URL)
		if err != nil {
			res.Errors++
			continue
		}
		meta, ok := ParseDetailPageMeta(detailHTML)
		if !ok {
			continue
		}
		// Keep within Greater London bounding box
		if meta.Lat < 51.25 || meta.Lat > 51.72 || meta.Lon < -0.55 || meta.Lon > 0.35 {
			continue
		}
		ApplyDetailMeta(&cand, meta)
		res.Listings = append(res.Listings, cand)
	}

	return res, nil
}

func (s *SpareRoomScraper) fetchHTMLWithURL(ctx context.Context, rawURL string) (body string, finalURL string, err error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return "", "", err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
	req.Header.Set("Accept", "text/html,application/xhtml+xml")
	req.Header.Set("Accept-Language", "en-GB,en;q=0.9")

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return "", "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", "", fmt.Errorf("spareroom HTTP %d for %s", resp.StatusCode, rawURL)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return "", "", err
	}
	return string(data), resp.Request.URL.String(), nil
}

func (s *SpareRoomScraper) fetchHTML(ctx context.Context, rawURL string) (string, error) {
	body, _, err := s.fetchHTMLWithURL(ctx, rawURL)
	return body, err
}

// FetchSearchPages runs a SpareRoom search.pl query and paginates up to maxPages
// using the redirected search_id, returning all parsed cards across those pages.
func (s *SpareRoomScraper) FetchSearchPages(
	ctx context.Context,
	query string,
	milesFromMax int,
	filters SpareRoomFilters,
	maxPages int,
) ([]store.Listing, error) {
	if maxPages <= 0 {
		maxPages = 2
	}
	q := url.Values{}
	q.Set("search", query)
	q.Set("mode", "list")
	q.Set("flatshare_type", "offered")
	q.Set("action", "search")
	if milesFromMax > 0 {
		q.Set("miles_from_max", strconv.Itoa(milesFromMax))
	}
	filters.ApplyToQuery(q)

	firstURL := spareRoomBaseURL + "/flatshare/search.pl?" + q.Encode()
	body, finalURL, err := s.fetchHTMLWithURL(ctx, firstURL)
	if err != nil {
		return nil, err
	}
	cards := ParseSearchPageHTML(body)
	if len(cards) < 8 || maxPages == 1 {
		return cards, nil
	}

	// Extract search_id for subsequent paginated offsets
	sidMatch := searchIDRe.FindStringSubmatch(finalURL)
	if len(sidMatch) < 2 {
		return cards, nil
	}
	searchID := sidMatch[1]

	for page := 1; page < maxPages; page++ {
		if ctx.Err() != nil {
			break
		}
		time.Sleep(150 * time.Millisecond)
		offset := page * 10
		pageURL := fmt.Sprintf("%s/flatshare/?search_id=%s&mode=list&offset=%d", spareRoomBaseURL, searchID, offset)
		pageBody, err := s.fetchHTML(ctx, pageURL)
		if err != nil {
			break
		}
		more := ParseSearchPageHTML(pageBody)
		if len(more) == 0 {
			break
		}
		cards = append(cards, more...)
		if len(more) < 8 {
			break
		}
	}
	return cards, nil
}

// ParseSearchPageHTML extracts listing metadata from SpareRoom search results HTML.
func ParseSearchPageHTML(pageHTML string) []store.Listing {
	matches := liBlockRe.FindAllStringSubmatch(pageHTML, -1)
	out := make([]store.Listing, 0, len(matches))

	for _, m := range matches {
		attrChunk := m[1]
		innerHTML := m[2]

		attrs := make(map[string]string)
		for _, am := range attrRe.FindAllStringSubmatch(attrChunk, -1) {
			attrs[am[1]] = strings.TrimSpace(html.UnescapeString(am[2]))
		}

		rawID := attrs["data-listing-id"]
		if rawID == "" {
			continue
		}

		pricePCM := parseSpareRoomRate(
			attrs["data-listing-ad-rate-normalised"],
			attrs["data-listing-ad-rate-normalised-period"],
			attrs["data-listing-ad-headline-rate"],
			attrs["data-listing-ad-headline-rate-period"],
		)
		if pricePCM <= 0 {
			continue
		}

		title := collapseSpaces(attrs["data-listing-title"])
		area := collapseSpaces(attrs["data-listing-neighbourhood"])
		postcode := strings.ToUpper(strings.TrimSpace(attrs["data-listing-postcode"]))

		rawURL := attrs["data-listing-url"]
		listingURL := fmt.Sprintf("%s/flatshare/flatshare_detail.pl?flatshare_id=%s", spareRoomBaseURL, rawID)
		if strings.HasPrefix(rawURL, "/flatshare/") && !strings.Contains(rawURL, "fad_click.pl") {
			listingURL = spareRoomBaseURL + rawURL
		}

		desc := ""
		if dm := shortDescRe.FindStringSubmatch(innerHTML); len(dm) > 1 {
			desc = collapseSpaces(html.UnescapeString(htmlTagRe.ReplaceAllString(dm[1], " ")))
		}

		imgURL := ""
		if im := cardImgRe.FindStringSubmatch(innerHTML); len(im) > 1 {
			u := strings.TrimSpace(im[1])
			if strings.HasPrefix(u, "//") {
				u = "https:" + u
			} else if strings.HasPrefix(u, "/") {
				u = spareRoomBaseURL + u
			}
			imgURL = u
		}

		roomType := formatRoomType(attrs["data-listing-property-type"], title)
		available := ""
		if attrs["data-listing-available-now"] == "1" {
			available = "Now"
		}

		bills := cardBillsRe.MatchString(title + " " + desc)
		freeContact := strings.Contains(strings.ToLower(innerHTML), "free to contact")
		postedBy := strings.ToLower(strings.TrimSpace(attrs["data-listing-advertiser-role"]))
		ensuite := detailEnsuiteRe.MatchString(title + " " + desc)
		roomsInProp, _ := strconv.Atoi(strings.TrimSpace(attrs["data-listing-rooms-in-property"]))

		out = append(out, store.Listing{
			ID:              "sr-" + rawID,
			Source:          "spareroom",
			Title:           title,
			Description:     desc,
			PricePCM:        pricePCM,
			BillsIncluded:   bills,
			RoomType:        roomType,
			Area:            area,
			Postcode:        postcode,
			URL:             listingURL,
			ImageURL:        imgURL,
			AvailableFrom:   available,
			Status:          "active",
			Ensuite:         ensuite,
			FreeToContact:   freeContact,
			PostedBy:        postedBy,
			RoomsInProperty: roomsInProp,
		})
	}
	return out
}

type DetailMeta struct {
	Lat              float64
	Lon              float64
	BillsIncluded    bool
	BillsKnown       bool
	NearestStation   string
	Ensuite        bool
	Furnished      string
	LivingRoom     bool
	Parking        bool
	PetsAllowed    bool
	SmokingOK      bool
	ShortLets      bool
	ShareType       string
	GenderPref      string
	RoomsInProperty int
	NumFlatmates    int
}

func ParseDetailPageMeta(detailHTML string) (DetailMeta, bool) {
	latMatch := detailLatRe.FindStringSubmatch(detailHTML)
	lonMatch := detailLonRe.FindStringSubmatch(detailHTML)
	if len(latMatch) < 2 || len(lonMatch) < 2 {
		return DetailMeta{}, false
	}
	latVal, err1 := strconv.ParseFloat(latMatch[1], 64)
	lonVal, err2 := strconv.ParseFloat(lonMatch[1], 64)
	if err1 != nil || err2 != nil {
		return DetailMeta{}, false
	}

	billsYes := detailBillsYesRe.MatchString(detailHTML)
	billsNo := detailBillsNoRe.MatchString(detailHTML)

	meta := DetailMeta{
		Lat:           latVal,
		Lon:           lonVal,
		BillsIncluded: billsYes,
		BillsKnown:    billsYes || billsNo,
		Ensuite:       detailEnsuiteRe.MatchString(detailHTML),
		LivingRoom:    detailLivingRe.MatchString(detailHTML),
		Parking:       detailParkingRe.MatchString(detailHTML),
		PetsAllowed:   detailPetsRe.MatchString(detailHTML),
		SmokingOK:     detailSmokeRe.MatchString(detailHTML),
		ShortLets:     detailShortRe.MatchString(detailHTML),
	}
	if sm := detailStationRe.FindStringSubmatch(detailHTML); len(sm) > 1 {
		meta.NearestStation = collapseSpaces(html.UnescapeString(sm[1]))
	}
	if fm := detailFurnishRe.FindStringSubmatch(detailHTML); len(fm) > 1 {
		v := strings.ToLower(collapseSpaces(fm[1]))
		if strings.Contains(v, "unfurnished") {
			meta.Furnished = "N"
		} else if strings.Contains(v, "furnished") {
			meta.Furnished = "Y"
		}
	}
	if om := detailOccRe.FindStringSubmatch(detailHTML); len(om) > 1 {
		v := strings.ToLower(collapseSpaces(om[1]))
		if strings.Contains(v, "professional") {
			meta.ShareType = "P"
		} else if strings.Contains(v, "student") {
			meta.ShareType = "S"
		}
	}
	if gm := detailGenderRe.FindStringSubmatch(detailHTML); len(gm) > 1 {
		v := strings.ToLower(collapseSpaces(gm[1]))
		switch {
		case strings.Contains(v, "mixed"):
			meta.GenderPref = "mixed"
		case strings.Contains(v, "female"):
			meta.GenderPref = "females"
		case strings.Contains(v, "male"):
			meta.GenderPref = "males"
		}
	}
	if fm := detailFlatmatesRe.FindStringSubmatch(detailHTML); len(fm) > 1 {
		meta.NumFlatmates, _ = strconv.Atoi(fm[1])
	}
	if tr := detailTotRoomsRe.FindStringSubmatch(detailHTML); len(tr) > 1 {
		meta.RoomsInProperty, _ = strconv.Atoi(tr[1])
	}
	return meta, true
}

func ApplyDetailMeta(l *store.Listing, meta DetailMeta) {
	l.Lat = meta.Lat
	l.Lon = meta.Lon
	if meta.BillsKnown {
		l.BillsIncluded = meta.BillsIncluded
	} else if meta.BillsIncluded {
		l.BillsIncluded = true
	}
	if meta.NearestStation != "" {
		l.NearestStation = meta.NearestStation
	}
	if meta.Ensuite {
		l.Ensuite = true
	}
	if meta.Furnished != "" {
		l.Furnished = meta.Furnished
	}
	if meta.LivingRoom {
		l.LivingRoom = true
	}
	if meta.Parking {
		l.Parking = true
	}
	if meta.PetsAllowed {
		l.PetsAllowed = true
	}
	if meta.SmokingOK {
		l.SmokingOK = true
	}
	if meta.ShortLets {
		l.ShortLets = true
	}
	if meta.ShareType != "" {
		l.ShareType = meta.ShareType
	}
	if meta.GenderPref != "" {
		l.GenderPref = meta.GenderPref
	}
	if meta.RoomsInProperty > 0 {
		l.RoomsInProperty = meta.RoomsInProperty
	}
	if meta.NumFlatmates > 0 {
		l.NumFlatmates = meta.NumFlatmates
	}
}

// ParseDetailPageHTML preserves the simple tuple signature for tests.
func ParseDetailPageHTML(detailHTML string) (lat float64, lon float64, bills bool, nearestStation string, ok bool) {
	meta, ok := ParseDetailPageMeta(detailHTML)
	if !ok {
		return 0, 0, false, "", false
	}
	return meta.Lat, meta.Lon, meta.BillsIncluded, meta.NearestStation, true
}

type SpecPair struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

type ListingDetails struct {
	Photos          []string   `json:"photos"`
	FullDescription string     `json:"fullDescription"`
	Specs           []SpecPair `json:"specs"`
}

// FetchListingDetails fetches and parses the full photo gallery, untruncated description,
// and structured feature specs from an individual SpareRoom advert page.
func (s *SpareRoomScraper) FetchListingDetails(ctx context.Context, listingURL string) (ListingDetails, error) {
	if !strings.HasPrefix(listingURL, spareRoomBaseURL) {
		return ListingDetails{}, fmt.Errorf("unsupported listing url")
	}
	body, err := s.fetchHTML(ctx, listingURL)
	if err != nil {
		return ListingDetails{}, err
	}
	return ParseListingDetailsHTML(body), nil
}

func ParseListingDetailsHTML(detailHTML string) ListingDetails {
	// 1. Photos (deduplicated, preserving order)
	rawPhotos := detailPhotoRe.FindAllString(detailHTML, -1)
	seenPhotos := make(map[string]bool)
	photos := make([]string, 0, len(rawPhotos))
	for _, u := range rawPhotos {
		if strings.HasPrefix(u, "//") {
			u = "https:" + u
		}
		if !seenPhotos[u] {
			seenPhotos[u] = true
			photos = append(photos, u)
		}
	}

	// 2. Full description
	fullDesc := ""
	if dm := detailFullDescRe.FindStringSubmatch(detailHTML); len(dm) > 1 {
		withNewlines := detailBrRe.ReplaceAllString(dm[1], "\n")
		stripped := htmlTagRe.ReplaceAllString(withNewlines, "")
		unescaped := html.UnescapeString(stripped)
		lines := strings.Split(unescaped, "\n")
		cleanLines := make([]string, 0, len(lines))
		for _, ln := range lines {
			cleanLines = append(cleanLines, strings.TrimSpace(ln))
		}
		fullDesc = strings.TrimSpace(strings.Join(cleanLines, "\n"))
	}

	// 3. Key-value feature specs
	kvMatches := detailFeatureKVRe.FindAllStringSubmatch(detailHTML, -1)
	specs := make([]SpecPair, 0, len(kvMatches))
	for _, m := range kvMatches {
		k := collapseSpaces(html.UnescapeString(htmlTagRe.ReplaceAllString(m[1], " ")))
		v := collapseSpaces(html.UnescapeString(htmlTagRe.ReplaceAllString(m[2], " ")))
		if k == "" || v == "" {
			continue
		}
		specs = append(specs, SpecPair{Key: k, Value: v})
	}

	return ListingDetails{
		Photos:          photos,
		FullDescription: fullDesc,
		Specs:           specs,
	}
}

func parseSpareRoomRate(normRate, normPeriod, headRate, headPeriod string) int {
	rateStr := normRate
	period := strings.ToLower(normPeriod)
	if rateStr == "" {
		rateStr = headRate
		period = strings.ToLower(headPeriod)
	}
	cleaned := strings.ReplaceAll(rateStr, ",", "")
	m := srNumberRe.FindString(cleaned)
	if m == "" {
		return 0
	}
	val, err := strconv.ParseFloat(m, 64)
	if err != nil || val <= 0 {
		return 0
	}
	if strings.Contains(period, "pw") || strings.Contains(period, "week") {
		return int(math.Round(val * 52.0 / 12.0))
	}
	return int(math.Round(val))
}

func formatRoomType(propType, title string) string {
	lower := strings.ToLower(title)
	switch {
	case strings.Contains(lower, "studio"):
		return "Studio"
	case strings.Contains(lower, "en-suite") || strings.Contains(lower, "ensuite"):
		return "En-suite double"
	case strings.Contains(lower, "single"):
		return "Single room"
	case strings.Contains(lower, "double"):
		return "Double room"
	}
	switch strings.ToLower(propType) {
	case "house":
		return "Room in house"
	case "flat":
		return "Room in flat"
	default:
		return "Double room"
	}
}

func collapseSpaces(s string) string {
	return strings.Join(strings.Fields(s), " ")
}
