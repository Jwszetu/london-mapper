package store

import (
	"encoding/json"
	"math"
	"strings"
	"time"
)

const (
	bayesianPriorC             = 4.5
	bayesianPriorM             = 10.0
	currentQualityScoreVersion = "2"
)

// ComputeStaticQualityScore computes a deterministic 1..100 quality score used
// for indexed top-K candidate selection in SQLite (especially inside bbox queries).
// Commute-band and dynamic median-value components are layered on client-side in
// Best Match ranking; this static score ensures strong, complete, well-reviewed
// candidates are never dropped by a SQL LIMIT.
func ComputeStaticQualityScore(it Listing) float64 {
	return computeStaticQualityScoreAt(it, time.Now().UTC())
}

func computeStaticQualityScoreAt(it Listing, now time.Time) float64 {
	if it.Category == "short_stay" {
		return scoreShortStayStatic(it)
	}
	return scoreRentalStatic(it, now)
}

func scoreShortStayStatic(it Listing) float64 {
	var attrs map[string]any
	if it.AttributesJSON != "" && it.AttributesJSON != "{}" {
		_ = json.Unmarshal([]byte(it.AttributesJSON), &attrs)
	}
	isSuperhost := false
	if attrs != nil {
		if v, ok := attrs["superhost"].(bool); ok && v {
			isSuperhost = true
		}
	}

	// 1. Bayesian Trust (0..55 pts)
	isHotel := it.Source == "nuitee" || it.StayType == "hotel"
	var rBayes float64
	if it.Rating > 0 && it.ReviewCount > 0 {
		r := clampFloat(it.Rating, 1.0, 5.0)
		v := float64(it.ReviewCount)
		rBayes = (v/(v+bayesianPriorM))*r + (bayesianPriorM/(v+bayesianPriorM))*bayesianPriorC
	} else if isHotel && it.StarRating > 0 {
		starEquiv := hotelStarToRating(it.StarRating)
		if it.Rating > 0 {
			starEquiv = clampFloat(it.Rating, 1.0, 5.0)
		}
		// Modest prior weight so 4-5 star hotels rank alongside solid Airbnbs
		// without beating established 4.9★ 200-review Superhosts.
		const hotelPseudoVotes = 12.0
		rBayes = (hotelPseudoVotes/(hotelPseudoVotes+bayesianPriorM))*starEquiv +
			(bayesianPriorM/(hotelPseudoVotes+bayesianPriorM))*bayesianPriorC
	} else if it.Rating > 0 {
		r := clampFloat(it.Rating, 1.0, 5.0)
		rBayes = (2.0/(2.0+bayesianPriorM))*r + (bayesianPriorM/(2.0+bayesianPriorM))*bayesianPriorC
	} else {
		// Unrated listing (no rating and no star rating) sits slightly below prior
		rBayes = 4.15
	}

	trustNorm := clampFloat((rBayes-3.5)/1.5, 0.0, 1.0)
	trustPts := trustNorm * 49.0
	if isSuperhost || (isHotel && it.StarRating >= 5 && rBayes >= 4.65) {
		trustPts += 6.0
	}

	// 2. Review proof / establishment (0..15 pts)
	var proofPts float64
	if it.ReviewCount > 0 {
		proofPts = math.Min(1.0, math.Log1p(float64(it.ReviewCount))/math.Log1p(150.0)) * 15.0
	} else if isHotel && it.StarRating > 0 {
		proofPts = clampFloat(float64(it.StarRating)/5.0, 0.2, 1.0) * 9.0
	}

	// 3. Completeness & price sanity (0..30 pts)
	compPts := 0.0
	if strings.TrimSpace(it.ImageURL) != "" {
		compPts += 10.0
	}
	descLen := substantiveDescriptionLen(it)
	if descLen >= 140 {
		compPts += 8.0
	} else if descLen >= 80 {
		compPts += 4.0
	}

	price := it.PriceAmount
	switch {
	case price == 0 && isHotel:
		// Static hotel awaiting live rate fetch
		compPts += 6.0
	case price >= 45 && price <= 600:
		compPts += 8.0
	case price > 600:
		compPts += 5.0
	case price > 0 && price < 45:
		// Likely dorm bed or mispriced outlier
		compPts += 1.0
	}

	switch it.StayType {
	case "hostel":
		compPts -= 4.0
	case "entire_place", "hotel", "private_room":
		compPts += 4.0
	default:
		compPts += 2.0
	}

	total := clampFloat(trustPts+proofPts+compPts, 1.0, 100.0)
	return math.Round(total*100) / 100
}

func scoreRentalStatic(it Listing, now time.Time) float64 {
	// 1. Quality proxies & completeness (0..60 pts)
	qualPts := 0.0
	if strings.TrimSpace(it.ImageURL) != "" {
		qualPts += 16.0
	}
	if it.FreeToContact {
		qualPts += 10.0
	}
	if it.Ensuite {
		qualPts += 9.0
	}
	if it.LivingRoom {
		qualPts += 7.0
	}
	if it.BillsIncluded {
		qualPts += 7.0
	}
	descLen := len(strings.TrimSpace(it.Description))
	if descLen >= 160 {
		qualPts += 7.0
	} else if descLen >= 60 {
		qualPts += 3.5
	}
	switch {
	case it.NumFlatmates >= 1 && it.NumFlatmates <= 4:
		qualPts += 4.0
	case it.NumFlatmates >= 5 && it.NumFlatmates <= 6:
		qualPts += 2.0
	case it.NumFlatmates == 0:
		qualPts += 2.0
	// >= 7 flatmates (dense HMO) gets 0
	}

	// 2. Price sanity & price-drop momentum (0..25 pts)
	pricePts := 0.0
	price := it.PricePCM
	if price == 0 {
		price = it.PriceAmount
	}
	effectiveRent := price
	if !it.BillsIncluded && price > 0 {
		effectiveRent += 150
	}
	switch {
	case effectiveRent >= 550 && effectiveRent <= 2600:
		pricePts += 20.0
	case effectiveRent > 2600:
		pricePts += 14.0
	case effectiveRent > 0 && effectiveRent < 550:
		// Likely Mon-Fri let or misparsed weekly rent
		pricePts += 3.0
	}
	if it.PrevPricePCM > 0 && price > 0 && it.PrevPricePCM > price {
		pricePts += 5.0
	}

	// 3. Freshness (0..15 pts)
	freshPts := 4.0
	if it.FirstSeenAt != "" {
		if ts, err := time.Parse(time.RFC3339, it.FirstSeenAt); err == nil {
			ageHours := now.Sub(ts).Hours()
			switch {
			case ageHours <= 72:
				freshPts = 15.0
			case ageHours <= 24*7:
				freshPts = 11.0
			case ageHours <= 24*14:
				freshPts = 7.0
			case ageHours <= 24*30:
				freshPts = 4.0
			default:
				freshPts = 1.0
			}
		}
	}

	total := clampFloat(qualPts+pricePts+freshPts, 1.0, 100.0)
	return math.Round(total*100) / 100
}

func hotelStarToRating(stars int) float64 {
	switch stars {
	case 5:
		return 4.85
	case 4:
		return 4.55
	case 3:
		return 4.20
	case 2:
		return 3.85
	case 1:
		return 3.50
	default:
		return 4.20
	}
}

// substantiveDescriptionLen ignores auto-generated fallback descriptions like
// "Entire home/apt in Kensington and Chelsea." so longer borough names never
// earn accidental completeness points over shorter ones like "Hackney".
func substantiveDescriptionLen(it Listing) int {
	desc := strings.TrimSpace(it.Description)
	if desc == "" {
		return 0
	}
	rt := strings.TrimSpace(it.RoomType)
	area := strings.TrimSpace(it.Area)
	if rt != "" && desc == rt {
		return 0
	}
	if rt != "" && area != "" && desc == rt+" in "+area+"." {
		return 0
	}
	return len(desc)
}

func clampFloat(v, minVal, maxVal float64) float64 {
	if v < minVal {
		return minVal
	}
	if v > maxVal {
		return maxVal
	}
	return v
}
