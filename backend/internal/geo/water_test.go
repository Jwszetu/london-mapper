package geo

import (
	"math"
	"testing"
)

func TestContainsKnownWaterAndLand(t *testing.T) {
	water := []struct {
		name string
		lon  float64
		lat  float64
	}{
		{"thames", -0.122, 51.501},
		{"london bridge", -0.0875, 51.5072},
		{"canada water", -0.04875, 51.4975},
		{"greenland dock", -0.037, 51.4938},
		{"west india dock", -0.03, 51.5045},
		{"lea tottenham", -0.056, 51.588},
		{"serpentine", -0.1655, 51.505},
	}
	for _, tc := range water {
		if !ContainsWater(tc.lon, tc.lat) {
			t.Errorf("%s should be water", tc.name)
		}
	}

	land := []struct {
		name string
		lon  float64
		lat  float64
	}{
		{"shoreditch", -0.078, 51.5265},
		{"canary wharf", -0.0196, 51.5054},
		{"isle of dogs", -0.018, 51.4915},
		{"tottenham land", -0.068, 51.590},
		{"embankment", -0.122, 51.5074},
	}
	for _, tc := range land {
		if ContainsWater(tc.lon, tc.lat) {
			t.Errorf("%s should be land", tc.name)
		}
	}
}

func TestPlacePinStaysOnDryGround(t *testing.T) {
	// Just inland of the north bank. A southward shift would enter the Thames.
	lon, lat := -0.122, 51.5068
	if ContainsWater(lon, lat) {
		t.Fatal("bank fixture should start on land")
	}
	pinLon, pinLat := PlacePin("listing-bank", lon, lat)
	if ContainsWater(pinLon, pinLat) {
		t.Fatalf("pin landed in water: %v,%v", pinLon, pinLat)
	}
	if pinLat < 51.504 {
		t.Fatalf("pin crossed to the south bank: %v", pinLat)
	}
	for _, frac := range []float64{1.0 / 3, 0.5, 2.0 / 3} {
		if ContainsWater(lon+(pinLon-lon)*frac, lat+(pinLat-lat)*frac) {
			t.Fatal("offset crosses water")
		}
	}

	midLon, midLat := PlacePin("mid-river", -0.122, 51.501)
	if ContainsWater(midLon, midLat) {
		t.Fatalf("river listing stayed in the Thames: %v,%v", midLon, midLat)
	}

	sLon, sLat := PlacePin("shoreditch-1", -0.078, 51.5265)
	againLon, againLat := PlacePin("shoreditch-1", -0.078, 51.5265)
	if sLon != againLon || sLat != againLat {
		t.Fatal("pin placement is not stable")
	}
	if ContainsWater(sLon, sLat) {
		t.Fatal("shoreditch pin is in water")
	}
	east := (sLon - -0.078) * metersPerDegLat * math.Cos(51.5265*math.Pi/180)
	north := (sLat - 51.5265) * metersPerDegLat
	d := math.Hypot(east, north)
	if d < 60 || d > 140 {
		t.Fatalf("shoreditch shift = %.1fm, want 60–140", d)
	}
}
