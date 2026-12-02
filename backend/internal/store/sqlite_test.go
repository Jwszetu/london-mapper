package store

import (
	"encoding/json"
	"errors"
	"testing"
	"time"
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

func TestUsersSessionsFiltersAndScopedGroups(t *testing.T) {
	st, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer st.Close()

	u1, err := st.CreateUser("Alice@Example.com", "supersecret1", "Alice")
	if err != nil {
		t.Fatalf("create user 1: %v", err)
	}
	if u1.Email != "alice@example.com" {
		t.Fatalf("expected normalized email, got %q", u1.Email)
	}
	if _, err := st.CreateUser("alice@example.com", "anotherpass", "Dup"); !errors.Is(err, ErrEmailTaken) {
		t.Fatalf("expected ErrEmailTaken, got %v", err)
	}

	if _, err := st.AuthenticateUser("alice@example.com", "wrongpass"); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("expected ErrInvalidCredentials, got %v", err)
	}
	authed, err := st.AuthenticateUser("alice@example.com", "supersecret1")
	if err != nil || authed.ID != u1.ID {
		t.Fatalf("auth failed: user=%+v err=%v", authed, err)
	}

	// Session lifecycle
	tok, _, err := st.CreateSession(u1.ID, time.Hour)
	if err != nil || tok == "" {
		t.Fatalf("create session: %v", err)
	}
	resolved, ok, err := st.GetUserBySessionToken(tok)
	if err != nil || !ok || resolved.ID != u1.ID {
		t.Fatalf("resolve session: ok=%v user=%+v err=%v", ok, resolved, err)
	}
	if err := st.DeleteSession(tok); err != nil {
		t.Fatalf("delete session: %v", err)
	}
	if _, ok, _ := st.GetUserBySessionToken(tok); ok {
		t.Fatalf("expected deleted session to be invalid")
	}

	// Active filter auto-remember + named filter presets
	err = st.SaveActiveFilterState(u1.ID, ActiveFilterState{
		MapperJSON:    json.RawMessage(`{"maxMinutes":35}`),
		SpareRoomJSON: json.RawMessage(`{"maxRentPcm":1200}`),
	})
	if err != nil {
		t.Fatalf("save active filter: %v", err)
	}
	active, err := st.GetActiveFilterState(u1.ID)
	if err != nil || string(active.MapperJSON) != `{"maxMinutes":35}` {
		t.Fatalf("unexpected active filter: %+v err=%v", active, err)
	}

	mapperPreset, err := st.UpsertSavedFilter(u1.ID, SavedFilter{
		Name:       "Work Commute",
		Kind:       "mapper",
		MapperJSON: json.RawMessage(`{"maxMinutes":25}`),
	})
	if err != nil || mapperPreset.ID == "" {
		t.Fatalf("upsert mapper preset: %v", err)
	}
	srPreset, err := st.UpsertSavedFilter(u1.ID, SavedFilter{
		Name:          "En-suite Budget",
		Kind:          "spareroom",
		SpareRoomJSON: json.RawMessage(`{"ensuite":true,"maxRentPcm":1100}`),
	})
	if err != nil || srPreset.ID == "" {
		t.Fatalf("upsert spareroom preset: %v", err)
	}
	coupled, err := st.UpsertSavedFilter(u1.ID, SavedFilter{
		Name:              "Ideal Setup",
		Kind:              "coupled",
		MapperFilterID:    mapperPreset.ID,
		SpareRoomFilterID: srPreset.ID,
		MapperJSON:        mapperPreset.MapperJSON,
		SpareRoomJSON:     srPreset.SpareRoomJSON,
	})
	if err != nil || coupled.Kind != "coupled" || coupled.MapperFilterID != mapperPreset.ID || coupled.SpareRoomFilterID != srPreset.ID {
		t.Fatalf("upsert coupled preset: %+v err=%v", coupled, err)
	}
	presets, err := st.ListSavedFilters(u1.ID)
	if err != nil || len(presets) != 3 {
		t.Fatalf("unexpected presets: %+v err=%v", presets, err)
	}

	// Second user isolation for groups and saved listings
	u2, err := st.CreateUser("bob@example.com", "supersecret2", "Bob")
	if err != nil {
		t.Fatalf("create user 2: %v", err)
	}
	g1, _ := st.ListUserListingGroups(u1.ID)
	g2, _ := st.ListUserListingGroups(u2.ID)
	if len(g1) != 3 || len(g2) != 3 || g1[0].ID == g2[0].ID {
		t.Fatalf("expected isolated default groups, got g1=%+v g2=%+v", g1, g2)
	}

	// Saving to another user's group must fail
	if err := st.SaveUserListingToGroup(u2.ID, "sr-1", g1[0].ID, "hijack"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expected ErrNotFound saving to another user's group, got %v", err)
	}

	// Both users can save the same listing independently
	if err := st.SaveUserListingToGroup(u1.ID, "sr-1", g1[0].ID, "Alice note"); err != nil {
		t.Fatalf("u1 save: %v", err)
	}
	if err := st.SaveUserListingToGroup(u2.ID, "sr-1", g2[1].ID, "Bob note"); err != nil {
		t.Fatalf("u2 save: %v", err)
	}
	s1, _ := st.ListUserSavedListings(u1.ID)
	s2, _ := st.ListUserSavedListings(u2.ID)
	if len(s1) != 1 || len(s2) != 1 || s1[0].Note != "Alice note" || s2[0].Note != "Bob note" {
		t.Fatalf("unexpected isolated saves: s1=%+v s2=%+v", s1, s2)
	}
}
