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
}
