package store

import "testing"

func TestMultiSourceListingQueriesAndIsolation(t *testing.T) {
	st, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer st.Close()

	// Seed mixed rental, short-stay (priced & unpriced hotel), and private user clip listings
	seed := []Listing{
		{
			ID:       "sr-1",
			Source:   "spareroom",
			Title:    "Double room in Islington",
			PricePCM: 1200, // legacy field only -> should auto-populate price_amount & category='rental'
			Lat:      51.535,
			Lon:      -0.104,
		},
		{
			ID:          "ia-1",
			Source:      "inside_airbnb",
			Category:    "short_stay",
			StayType:    "entire_place",
			Title:       "O2 Riverside Loft",
			PriceAmount: 145,
			PriceUnit:   "per_night",
			Lat:         51.4998,
			Lon:         0.0046,
			Rating:      4.89,
			MinNights:   1,
		},
		{
			ID:          "ia-2",
			Source:      "inside_airbnb",
			Category:    "short_stay",
			StayType:    "entire_place",
			Title:       "Soho Luxury Flat",
			PriceAmount: 240,
			PriceUnit:   "per_night",
			Lat:         51.5142,
			Lon:         -0.1327,
			Rating:      4.4,
			MinNights:   3,
		},
		{
			ID:          "nuitee-1",
			Source:      "nuitee",
			Category:    "short_stay",
			StayType:    "hotel",
			Title:       "InterContinental London - The O2",
			PriceAmount: 0, // unpriced static hotel
			PriceUnit:   "per_night",
			Lat:         51.5031,
			Lon:         0.0082,
			Rating:      4.7,
			StarRating:  5,
		},
		{
			ID:          "clip-alice-1",
			Source:      "clip",
			Category:    "short_stay",
			StayType:    "hotel",
			Title:       "Alice Private Booking Find",
			PriceAmount: 130,
			PriceUnit:   "per_night",
			Lat:         51.501,
			Lon:         0.002,
			OwnerUserID: "user-alice",
		},
	}

	if _, err := st.UpsertListings(seed); err != nil {
		t.Fatalf("upsert seed: %v", err)
	}

	// 1. Legacy ListListings returns ONLY rental listings (zero regression)
	rentals, err := st.ListListings(0, 0)
	if err != nil {
		t.Fatalf("ListListings: %v", err)
	}
	if len(rentals) != 1 || rentals[0].ID != "sr-1" {
		t.Fatalf("expected only sr-1 in legacy ListListings, got %+v", rentals)
	}
	if rentals[0].Category != "rental" || rentals[0].PriceAmount != 1200 || rentals[0].PriceUnit != "pcm" {
		t.Fatalf("unexpected backfilled rental fields: %+v", rentals[0])
	}

	// 2. GetListingStats() stays scoped to rentals so 30k short stays never pollute rental stats
	rentalStats := st.GetListingStats()
	if rentalStats.Active != 1 {
		t.Fatalf("expected rentalStats.Active=1, got %d", rentalStats.Active)
	}
	stayStats := st.GetListingStatsByCategory("short_stay")
	if stayStats.Active != 3 { // ia-1, ia-2, nuitee-1 (excludes private clip)
		t.Fatalf("expected stayStats.Active=3, got %d", stayStats.Active)
	}

	// 3. Short stay query with maxPrice=160 and IncludeUnpriced=true keeps unpriced hotel + ia-1
	stays, err := st.QueryListings(ListingQuery{
		Category:        "short_stay",
		MaxPrice:        160,
		IncludeUnpriced: true,
	})
	if err != nil {
		t.Fatalf("QueryListings short_stay: %v", err)
	}
	if len(stays) != 2 {
		t.Fatalf("expected 2 stays (ia-1 + nuitee-1), got %d: %+v", len(stays), stays)
	}

	// 4. IncludeUnpriced=false hides the unpriced hotel
	pricedOnly, err := st.QueryListings(ListingQuery{
		Category:        "short_stay",
		MaxPrice:        160,
		IncludeUnpriced: false,
	})
	if err != nil {
		t.Fatalf("QueryListings pricedOnly: %v", err)
	}
	if len(pricedOnly) != 1 || pricedOnly[0].ID != "ia-1" {
		t.Fatalf("expected only ia-1, got %+v", pricedOnly)
	}

	// 5. BBox + MinRating + MaxMinNights filtering
	bbox := [4]float64{-0.02, 51.48, 0.02, 51.52} // Greenwich / O2 area
	o2Stays, err := st.QueryListings(ListingQuery{
		Category:        "short_stay",
		MinRating:       4.6,
		MaxMinNights:    2,
		IncludeUnpriced: true,
		BBox:            &bbox,
	})
	if err != nil {
		t.Fatalf("QueryListings bbox: %v", err)
	}
	if len(o2Stays) != 2 {
		t.Fatalf("expected 2 O2 stays (ia-1 + nuitee-1), got %d", len(o2Stays))
	}

	// 6. Owner privacy isolation: Alice sees her clip, Bob does not
	aliceStays, err := st.QueryListings(ListingQuery{
		Category:        "short_stay",
		Sources:         []string{"clip"},
		ViewerUserID:    "user-alice",
		IncludeUnpriced: true,
	})
	if err != nil || len(aliceStays) != 1 || aliceStays[0].ID != "clip-alice-1" {
		t.Fatalf("expected Alice to see her clip, got len=%d err=%v", len(aliceStays), err)
	}
	bobStays, err := st.QueryListings(ListingQuery{
		Category:        "short_stay",
		Sources:         []string{"clip"},
		ViewerUserID:    "user-bob",
		IncludeUnpriced: true,
	})
	if err != nil || len(bobStays) != 0 {
		t.Fatalf("expected Bob to see 0 Alice clips, got len=%d err=%v", len(bobStays), err)
	}
	if _, ok, _ := st.GetListingByIDForUser("clip-alice-1", "user-bob"); ok {
		t.Fatalf("Bob must not be able to fetch Alice's private clip by ID")
	}
	if _, ok, _ := st.GetListingByIDForUser("clip-alice-1", "user-alice"); !ok {
		t.Fatalf("Alice should be able to fetch her own private clip by ID")
	}

	// 7. Provider sync status upsert & list
	if err := st.UpsertProviderSyncStatus(ProviderSyncStatus{
		Provider:     "inside_airbnb",
		Category:     "short_stay",
		LastSyncedAt: "2026-12-09T14:00:00Z",
		SnapshotDate: "2026-11-01",
		Attribution:  "Inside Airbnb (CC BY 4.0)",
		ItemCount:    2,
	}); err != nil {
		t.Fatalf("UpsertProviderSyncStatus: %v", err)
	}
	statuses, err := st.ListProviderSyncStatuses()
	if err != nil || len(statuses) != 1 || statuses[0].SnapshotDate != "2026-11-01" {
		t.Fatalf("unexpected provider statuses: %+v err=%v", statuses, err)
	}
}
