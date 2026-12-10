package store

import (
	"strings"
	"testing"
	"time"
)

func TestComputeStaticQualityScoreShortStay(t *testing.T) {
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)

	established := Listing{
		ID:             "ia-established",
		Source:         "inside_airbnb",
		Category:       "short_stay",
		StayType:       "entire_place",
		Title:          "Bright riverside flat near Greenwich",
		Description:    strings.Repeat("Spacious two-bedroom apartment with balcony and fast Wi-Fi. ", 4),
		PriceAmount:    145,
		ImageURL:       "https://example.com/1.jpg",
		Rating:         4.85,
		ReviewCount:    200,
		AttributesJSON: `{"superhost":true,"accommodates":4}`,
	}
	oneReviewFive := Listing{
		ID:          "ia-one-review",
		Source:      "inside_airbnb",
		Category:    "short_stay",
		StayType:    "entire_place",
		Title:       "New listing",
		Description: "Cozy flat.",
		PriceAmount: 145,
		ImageURL:    "https://example.com/2.jpg",
		Rating:      5.0,
		ReviewCount: 1,
	}
	dormBed := Listing{
		ID:          "ia-dorm",
		Source:      "inside_airbnb",
		Category:    "short_stay",
		StayType:    "hostel",
		Title:       "Bed in 12-bed mixed dorm",
		Description: "Shared room",
		PriceAmount: 18,
		Rating:      4.1,
		ReviewCount: 12,
	}
	fiveStarHotel := Listing{
		ID:          "nuitee-5star",
		Source:      "nuitee",
		Category:    "short_stay",
		StayType:    "hotel",
		Title:       "InterContinental London - The O2",
		Description: strings.Repeat("Luxury riverside hotel next to The O2 Arena with spa and dining. ", 3),
		PriceAmount: 0, // static hotel before live rates
		ImageURL:    "https://example.com/hotel.jpg",
		StarRating:  5,
	}
	threeStarHotel := Listing{
		ID:          "nuitee-3star",
		Source:      "nuitee",
		Category:    "short_stay",
		StayType:    "hotel",
		Title:       "Basic Budget Inn",
		Description: "Simple rooms.",
		PriceAmount: 0,
		StarRating:  3,
	}

	sEst := computeStaticQualityScoreAt(established, now)
	sOne := computeStaticQualityScoreAt(oneReviewFive, now)
	sDorm := computeStaticQualityScoreAt(dormBed, now)
	sHotel5 := computeStaticQualityScoreAt(fiveStarHotel, now)
	sHotel3 := computeStaticQualityScoreAt(threeStarHotel, now)

	if sEst <= sOne {
		t.Fatalf("expected established 4.85★ (200 reviews, superhost) [%.2f] > 1-review 5.0★ [%.2f]", sEst, sOne)
	}
	if sOne <= sDorm {
		t.Fatalf("expected normal listing [%.2f] > cheap dorm bed [%.2f]", sOne, sDorm)
	}
	if sHotel5 <= sHotel3 {
		t.Fatalf("expected 5★ hotel [%.2f] > 3★ hotel [%.2f]", sHotel5, sHotel3)
	}
	if sHotel5 <= sDorm {
		t.Fatalf("expected 5★ static hotel [%.2f] > dorm bed [%.2f]", sHotel5, sDorm)
	}

	// Regression: synthetic summary-CSV fallback descriptions with longer borough names
	// ("Kensington and Chelsea") must NOT beat shorter borough names ("Hackney").
	kensingtonSummary := Listing{
		ID:          "ia-kensington-summary",
		Source:      "inside_airbnb",
		Category:    "short_stay",
		StayType:    "entire_place",
		RoomType:    "Entire home/apt",
		Area:        "Kensington and Chelsea",
		Description: "Entire home/apt in Kensington and Chelsea.",
		PriceAmount: 150,
		ReviewCount: 40,
	}
	hackneySummary := Listing{
		ID:          "ia-hackney-summary",
		Source:      "inside_airbnb",
		Category:    "short_stay",
		StayType:    "entire_place",
		RoomType:    "Entire home/apt",
		Area:        "Hackney",
		Description: "Entire home/apt in Hackney.",
		PriceAmount: 150,
		ReviewCount: 40,
	}
	airbnbHotelRoomSummary := Listing{
		ID:          "ia-hotel-room-summary",
		Source:      "inside_airbnb",
		Category:    "short_stay",
		StayType:    "hotel",
		RoomType:    "Hotel room",
		Area:        "Westminster",
		Description: "Hotel room in Westminster.",
		PriceAmount: 150,
		ReviewCount: 40,
		StarRating:  0, // no star rating -> should NOT get fake hotel star prior
	}

	sKens := computeStaticQualityScoreAt(kensingtonSummary, now)
	sHack := computeStaticQualityScoreAt(hackneySummary, now)
	sAirbnbHotel := computeStaticQualityScoreAt(airbnbHotelRoomSummary, now)

	if sKens != sHack {
		t.Fatalf("expected identical score for Kensington summary [%.2f] and Hackney summary [%.2f]", sKens, sHack)
	}
	if sAirbnbHotel != sHack {
		t.Fatalf("expected unrated Airbnb Hotel room [%.2f] to match unrated Entire place [%.2f]", sAirbnbHotel, sHack)
	}
}

func TestComputeStaticQualityScoreRental(t *testing.T) {
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)

	strongFresh := Listing{
		ID:            "sr-strong",
		Source:        "spareroom",
		Category:      "rental",
		Title:         "Bright en-suite double in Angel",
		Description:   strings.Repeat("Large sunny room with shared living room, bills included, close to Northern line. ", 3),
		PricePCM:      1100,
		PrevPricePCM:  1200,
		BillsIncluded: true,
		Ensuite:       true,
		LivingRoom:    true,
		FreeToContact: true,
		NumFlatmates:  2,
		ImageURL:      "https://example.com/room.jpg",
		FirstSeenAt:   now.Add(-12 * time.Hour).Format(time.RFC3339),
	}
	staleSparseHMO := Listing{
		ID:           "sr-weak",
		Source:       "spareroom",
		Category:     "rental",
		Title:        "Room",
		Description:  "Short desc",
		PricePCM:     320, // suspect weekly/Mon-Fri outlier
		NumFlatmates: 9,
		FirstSeenAt:  now.Add(-45 * 24 * time.Hour).Format(time.RFC3339),
	}

	sStrong := computeStaticQualityScoreAt(strongFresh, now)
	sWeak := computeStaticQualityScoreAt(staleSparseHMO, now)
	if sStrong <= sWeak+30 {
		t.Fatalf("expected strong fresh rental [%.2f] significantly higher than stale outlier HMO [%.2f]", sStrong, sWeak)
	}
}

func TestQueryListingsOrdersByQualityScoreWithinBBox(t *testing.T) {
	st, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer st.Close()

	seed := []Listing{
		{
			ID:          "ia-outside-great",
			Source:      "inside_airbnb",
			Category:    "short_stay",
			StayType:    "entire_place",
			Title:       "West London Penthouse",
			Description: strings.Repeat("Superb flat in Kensington. ", 8),
			PriceAmount: 180,
			ImageURL:    "https://example.com/west.jpg",
			Rating:      4.98,
			ReviewCount: 300,
			Lat:         51.500,
			Lon:         -0.200, // outside O2 bbox
		},
		{
			ID:          "ia-o2-dorm",
			Source:      "inside_airbnb",
			Category:    "short_stay",
			StayType:    "hostel",
			Title:       "Bunk bed near O2",
			PriceAmount: 18,
			Rating:      3.9,
			ReviewCount: 4,
			Lat:         51.501,
			Lon:         0.005,
		},
		{
			ID:             "ia-o2-top",
			Source:         "inside_airbnb",
			Category:       "short_stay",
			StayType:       "entire_place",
			Title:          "Top Greenwich Flat",
			Description:    strings.Repeat("Modern flat 8 minutes from North Greenwich station. ", 5),
			PriceAmount:    135,
			ImageURL:       "https://example.com/o2.jpg",
			Rating:         4.92,
			ReviewCount:    180,
			AttributesJSON: `{"superhost":true,"accommodates":4}`,
			Lat:            51.502,
			Lon:            0.006,
		},
	}

	if _, err := st.UpsertListings(seed); err != nil {
		t.Fatalf("UpsertListings: %v", err)
	}

	// Simulate legacy DB rows with quality_score=0 and verify backfill works
	if _, err := st.db.Exec(`UPDATE listings SET quality_score = 0`); err != nil {
		t.Fatalf("zero quality_score: %v", err)
	}
	if err := st.backfillQualityScores(); err != nil {
		t.Fatalf("backfillQualityScores: %v", err)
	}

	o2BBox := [4]float64{-0.02, 51.48, 0.03, 51.52}
	items, err := st.QueryListings(ListingQuery{
		Category: "short_stay",
		BBox:     &o2BBox,
		Limit:    1,
	})
	if err != nil {
		t.Fatalf("QueryListings: %v", err)
	}
	if len(items) != 1 || items[0].ID != "ia-o2-top" {
		t.Fatalf("expected top quality_score O2 listing 'ia-o2-top' within bbox+limit=1, got %+v", items)
	}
	if items[0].QualityScore <= 0 {
		t.Fatalf("expected positive qualityScore returned, got %v", items[0].QualityScore)
	}
}
