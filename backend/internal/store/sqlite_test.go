package store

import (
	"errors"
	"testing"
)

func TestQuotaAndShortlist(t *testing.T) {
	st, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer st.Close()

	summary, err := st.CheckAndReserveQuota("routes_compute_transit", 2, 5)
	if err != nil {
		t.Fatalf("reserve quota: %v", err)
	}
	if summary.Used != 2 || summary.Remaining != 3 {
		t.Fatalf("unexpected usage: %+v", summary)
	}

	if _, err := st.CheckAndReserveQuota("routes_compute_transit", 4, 5); !errors.Is(err, ErrQuotaExceeded) {
		t.Fatalf("expected ErrQuotaExceeded, got %v", err)
	}

	if err := st.AddShortlist("940GZZLUKSX", "King's Cross", "Great transport"); err != nil {
		t.Fatalf("add shortlist: %v", err)
	}
	items, err := st.ListShortlist()
	if err != nil || len(items) != 1 || items[0].StationID != "940GZZLUKSX" {
		t.Fatalf("unexpected shortlist: %+v, err=%v", items, err)
	}
	if err := st.RemoveShortlist("940GZZLUKSX"); err != nil {
		t.Fatalf("remove shortlist: %v", err)
	}
	items, err = st.ListShortlist()
	if err != nil || len(items) != 0 {
		t.Fatalf("expected empty shortlist, got %+v", items)
	}

	if err := st.SaveStationIsochrone("940GZZLUKSX", "pedestrian", 10, `[[[-0.12,51.53],[-0.11,51.53],[-0.11,51.54],[-0.12,51.53]]]`); err != nil {
		t.Fatalf("save station isochrone: %v", err)
	}
	got, ok, err := st.GetStationIsochrone("940GZZLUKSX", "pedestrian", 10)
	if err != nil || !ok || got == "" {
		t.Fatalf("expected cached isochrone, got ok=%v err=%v", ok, err)
	}
	if st.CountCachedIsochrones() != 1 {
		t.Fatalf("expected 1 cached station, got %d", st.CountCachedIsochrones())
	}

	inserted, err := st.UpsertListings([]Listing{
		{ID: "sr-1", Source: "spareroom", Title: "Room A", PricePCM: 950, BillsIncluded: true, Lat: 51.53, Lon: -0.10},
		{ID: "sr-2", Source: "spareroom", Title: "Room B", PricePCM: 1400, BillsIncluded: false, Lat: 51.50, Lon: -0.02},
	})
	if err != nil || inserted != 2 {
		t.Fatalf("upsert listings: inserted=%d err=%v", inserted, err)
	}
	filtered, err := st.ListListings(0, 1000)
	if err != nil || len(filtered) != 1 || filtered[0].ID != "sr-1" {
		t.Fatalf("expected 1 listing <= 1000, got %+v err=%v", filtered, err)
	}

	// Price drop detection via TouchListingsSeen
	touched, err := st.TouchListingsSeen(map[string]int{"sr-1": 890})
	if err != nil || touched != 1 {
		t.Fatalf("touch seen: touched=%d err=%v", touched, err)
	}
	afterDrop, _ := st.ListListings(0, 1000)
	if len(afterDrop) != 1 || afterDrop[0].PricePCM != 890 || afterDrop[0].PrevPricePCM != 950 {
		t.Fatalf("expected price drop 950->890, got %+v", afterDrop)
	}

	// Mark unseen as gone
	gone, err := st.MarkUnseenAsGone("2099-01-01T00:00:00Z")
	if err != nil || gone != 2 {
		t.Fatalf("expected 2 marked gone, got %d err=%v", gone, err)
	}
	activeOnly, _ := st.ListListings(0, 0, false)
	withGone, _ := st.ListListings(0, 0, true)
	if len(activeOnly) != 0 || len(withGone) != 2 {
		t.Fatalf("expected 0 active and 2 withGone, got active=%d withGone=%d", len(activeOnly), len(withGone))
	}

	// Default listing groups + save/unsave
	groups, err := st.ListListingGroups()
	if err != nil || len(groups) < 3 {
		t.Fatalf("expected >=3 default groups, got %+v err=%v", groups, err)
	}
	if err := st.UpsertListingGroup("partner", "Partner Likes", "#7c3aed"); err != nil {
		t.Fatalf("upsert custom group: %v", err)
	}
	if err := st.SaveListingToGroup("sr-1", "partner", "Great light"); err != nil {
		t.Fatalf("save listing: %v", err)
	}
	saved, err := st.ListSavedListings()
	if err != nil || len(saved) != 1 || saved[0].GroupID != "partner" || saved[0].Note != "Great light" {
		t.Fatalf("unexpected saved listings: %+v err=%v", saved, err)
	}
	if err := st.UnsaveListing("sr-1"); err != nil {
		t.Fatalf("unsave listing: %v", err)
	}
	saved, _ = st.ListSavedListings()
	if len(saved) != 0 {
		t.Fatalf("expected 0 saved after unsave, got %+v", saved)
	}
}
