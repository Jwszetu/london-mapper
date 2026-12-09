package listings

import (
	"bytes"
	"compress/gzip"
	"strings"
	"testing"

	"london-mapper/backend/internal/store"
)

func TestInsideAirbnbImportGzipAndSummaryCSV(t *testing.T) {
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer st.Close()

	provider := NewInsideAirbnbProvider(st)

	// Full Inside Airbnb listings.csv.gz fixture with active, inactive, out-of-London, and bad-price rows
	fullCSV := strings.Join([]string{
		"id,listing_url,last_scraped,name,description,picture_url,host_is_superhost,neighbourhood_cleansed,latitude,longitude,room_type,accommodates,price,minimum_nights,availability_365,number_of_reviews,review_scores_rating",
		`9001,https://www.airbnb.com/rooms/9001,2026-09-14,"O2 Peninsula Loft","Bright flat<br />near North Greenwich",https://img.example/9001.jpg,t,Greenwich,51.5005,0.0049,Entire home/apt,2,"$145.00",1,120,88,4.91`,
		`9002,https://www.airbnb.com/rooms/9002,2026-09-14,"Inactive Zero Avail","Should skip",,f,Camden,51.5400,-0.1420,Private room,2,"$85.00",1,0,10,4.5`,
		`9003,https://www.airbnb.com/rooms/9003,2026-09-14,"Outside London","Paris coords",,f,Paris,48.8566,2.3522,Entire home/apt,2,"$120.00",1,50,5,4.8`,
		`9004,https://www.airbnb.com/rooms/9004,2026-09-14,"Unpriced Row","No price",,f,Hackney,51.5450,-0.0550,Private room,1,"",1,30,2,4.2`,
		`9005,https://www.airbnb.com/rooms/9005,2026-09-14,"Shared Pod Borough","Clean pod",https://img.example/9005.jpg,f,Southwark,51.5040,-0.0890,Shared room,1,"£52.00",2,200,40,94`,
	}, "\n")

	var gzBuf bytes.Buffer
	gzw := gzip.NewWriter(&gzBuf)
	if _, err := gzw.Write([]byte(fullCSV)); err != nil {
		t.Fatalf("write gzip: %v", err)
	}
	_ = gzw.Close()

	res, err := provider.ImportFromReader(&gzBuf, InsideAirbnbImportOptions{Replace: true})
	if err != nil {
		t.Fatalf("ImportFromReader gzip: %v", err)
	}
	if res.RowsRead != 5 || res.Imported != 2 || res.Skipped != 3 {
		t.Fatalf("unexpected import counts: %+v", res)
	}
	if res.SnapshotDate != "2026-09-14" || !strings.Contains(res.Attribution, "CC BY 4.0") {
		t.Fatalf("unexpected snapshot/attribution: %+v", res)
	}

	items, err := st.QueryListings(store.ListingQuery{
		Category: "short_stay",
		Sources:  []string{"inside_airbnb"},
	})
	if err != nil || len(items) != 2 {
		t.Fatalf("expected 2 imported stays, got len=%d err=%v", len(items), err)
	}

	byID := map[string]store.Listing{}
	for _, it := range items {
		byID[it.ID] = it
	}
	loft := byID["ia-9001"]
	if loft.PriceAmount != 145 || loft.StayType != "entire_place" || loft.Rating != 4.91 || !strings.Contains(loft.AttributesJSON, `"superhost":true`) {
		t.Fatalf("unexpected ia-9001: %+v", loft)
	}
	pod := byID["ia-9005"]
	if pod.PriceAmount != 52 || pod.StayType != "hostel" || pod.Rating != 4.7 { // 94 / 20 = 4.7
		t.Fatalf("unexpected ia-9005: %+v", pod)
	}

	// Summary CSV (plain text, fewer columns) with Replace: true should replace old rows
	summaryCSV := strings.Join([]string{
		"id,name,neighbourhood,latitude,longitude,room_type,price,minimum_nights,number_of_reviews,availability_365",
		`9100,"Greenwich Park Private Room",Greenwich,51.4820,-0.0080,Private room,92,1,55,180`,
	}, "\n")
	res2, err := provider.ImportFromReader(strings.NewReader(summaryCSV), InsideAirbnbImportOptions{
		SnapshotDate: "2026-10-01",
		Replace:      true,
	})
	if err != nil {
		t.Fatalf("ImportFromReader summary: %v", err)
	}
	if res2.Imported != 1 || res2.SnapshotDate != "2026-10-01" {
		t.Fatalf("unexpected summary import result: %+v", res2)
	}
	after, _ := st.QueryListings(store.ListingQuery{Category: "short_stay", Sources: []string{"inside_airbnb"}})
	if len(after) != 1 || after[0].ID != "ia-9100" || after[0].URL != "https://www.airbnb.co.uk/rooms/9100" {
		t.Fatalf("expected replacement with ia-9100, got %+v", after)
	}
}

func TestValidateInsideAirbnbURL(t *testing.T) {
	valid := []string{
		"https://data.insideairbnb.com/united-kingdom/england/london/2025-09-14/data/listings.csv.gz",
		"https://insideairbnb.com/london/listings.csv",
	}
	for _, u := range valid {
		if err := ValidateInsideAirbnbURL(u); err != nil {
			t.Fatalf("expected valid URL %q, got %v", u, err)
		}
	}

	invalid := []string{
		"http://data.insideairbnb.com/listings.csv.gz",
		"https://127.0.0.1:8002/isochrone",
		"https://evil.example.com/listings.csv.gz",
		"file:///etc/passwd",
	}
	for _, u := range invalid {
		if err := ValidateInsideAirbnbURL(u); err == nil {
			t.Fatalf("expected error for invalid/SSRF URL %q", u)
		}
	}
}
