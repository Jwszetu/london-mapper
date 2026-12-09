package listings

import (
	"testing"
	"time"
)

func TestQuietHoursLondon(t *testing.T) {
	loc, err := time.LoadLocation("Europe/London")
	if err != nil {
		t.Fatalf("load Europe/London: %v", err)
	}

	cases := []struct {
		hour, min int
		wantQuiet bool
	}{
		{0, 55, false},
		{1, 0, true},
		{3, 30, true},
		{6, 29, true},
		{6, 30, false},
		{14, 0, false},
	}
	for _, tc := range cases {
		ts := time.Date(2026, 12, 9, tc.hour, tc.min, 0, 0, loc)
		got, wake := isQuietHoursLondon(ts)
		if got != tc.wantQuiet {
			t.Fatalf("time %02d:%02d: got quiet=%v, want %v", tc.hour, tc.min, got, tc.wantQuiet)
		}
		if got && (wake.Hour() != 6 || wake.Minute() != 30) {
			t.Fatalf("expected 06:30 wake time, got %v", wake)
		}
	}
}

func TestParseDetailBillsIncludedNoVsYes(t *testing.T) {
	noHTML := `latitude: "51.52", longitude: "-0.08" <dt class="feature-list__key">Bills included?</dt><dd class="feature-list__value">No</dd>`
	metaNo, ok := ParseDetailPageMeta(noHTML)
	if !ok || !metaNo.BillsKnown || metaNo.BillsIncluded {
		t.Fatalf("expected BillsIncluded=false for No, got %+v", metaNo)
	}

	yesHTML := `latitude: "51.52", longitude: "-0.08" <dt class="feature-list__key">Bills included?</dt><dd class="feature-list__value">Yes</dd>`
	metaYes, ok := ParseDetailPageMeta(yesHTML)
	if !ok || !metaYes.BillsKnown || !metaYes.BillsIncluded {
		t.Fatalf("expected BillsIncluded=true for Yes, got %+v", metaYes)
	}
}
