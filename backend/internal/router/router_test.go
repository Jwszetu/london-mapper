package router

import (
	"testing"

	"london-mapper/backend/internal/models"
)

func sampleSnapshot() *models.NetworkSnapshot {
	return &models.NetworkSnapshot{
		Lines: []models.TransitLine{
			{ID: "victoria", Name: "Victoria", Mode: "tube", Color: "#0098D4"},
			{ID: "central", Name: "Central", Mode: "tube", Color: "#E32017"},
		},
		Stations: []models.Station{
			{ID: "a", Name: "Station A", Lat: 51.51, Lon: -0.13, Zone: "1", Lines: []string{"victoria"}},
			{ID: "b", Name: "Station B", Lat: 51.52, Lon: -0.12, Zone: "1", Lines: []string{"victoria", "central"}},
			{ID: "c", Name: "Station C", Lat: 51.53, Lon: -0.10, Zone: "2", Lines: []string{"central"}},
		},
		Segments: []models.NetworkSegment{
			{LineID: "victoria", FromStationID: "a", ToStationID: "b", Minutes: 3},
			{LineID: "central", FromStationID: "b", ToStationID: "c", Minutes: 4},
		},
	}
}

func TestReverseReachabilityAndMaxChanges(t *testing.T) {
	eng := NewEngine(sampleSnapshot())

	// Unlimited changes with default 5m walk:
	// A: 0+5=5m, B: 3+5=8m, C: (3+4+4)+5=16m
	res, err := eng.ComputeReverseReachability(models.IsochroneRequest{
		DestinationStationID: "a",
		MaxMinutes:           20,
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(res.ReachableStations) != 3 {
		t.Fatalf("expected 3 reachable stations, got %d", len(res.ReachableStations))
	}
	if len(res.IsochroneBands.Features) == 0 {
		t.Fatalf("expected non-empty isochrone contour features")
	}

	// Direct only (0 changes): Station C requires changing from central to victoria at B, so excluded
	zero := 0
	directRes, err := eng.ComputeReverseReachability(models.IsochroneRequest{
		DestinationStationID: "a",
		MaxMinutes:           20,
		MaxChanges:           &zero,
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(directRes.ReachableStations) != 2 {
		t.Fatalf("expected 2 direct stations, got %d", len(directRes.ReachableStations))
	}

	// With explicit 5m walk buffer and 10m budget, C (11+5=16m) is excluded
	five := 5.0
	tightRes, err := eng.ComputeReverseReachability(models.IsochroneRequest{
		DestinationStationID: "a",
		MaxMinutes:           10,
		WalkToStationMinutes: &five,
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(tightRes.ReachableStations) != 2 {
		t.Fatalf("expected 2 stations within 10m incl. 5m walk, got %d", len(tightRes.ReachableStations))
	}

	// Custom address point near Station A
	ptRes, err := eng.ComputeReverseReachabilityFromPoint(t.Context(), "100 Bishopsgate", 51.5105, -0.1302, models.IsochroneRequest{
		MaxMinutes: 25,
	})
	if err != nil {
		t.Fatalf("unexpected error from point: %v", err)
	}
	if ptRes.Destination.ID != "custom-address" || len(ptRes.ReachableStations) == 0 {
		t.Fatalf("expected reachable stations from custom address, got %+v", ptRes)
	}
}
