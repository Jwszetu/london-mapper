package listings

import (
	"context"
	"fmt"
	"time"

	"london-mapper/backend/internal/providers"
	"london-mapper/backend/internal/store"
)

// SpareRoomCatalogProvider wraps the existing SpareRoom scraper & SyncManager
// behind the unified providers.CatalogProvider interface, gated by ENABLE_SCRAPERS.
type SpareRoomCatalogProvider struct {
	syncManager *SyncManager
	enabled     bool
}

func NewSpareRoomCatalogProvider(syncManager *SyncManager, enabled bool) *SpareRoomCatalogProvider {
	return &SpareRoomCatalogProvider{
		syncManager: syncManager,
		enabled:     enabled,
	}
}

func (p *SpareRoomCatalogProvider) Name() string { return "spareroom" }

func (p *SpareRoomCatalogProvider) Category() providers.Category { return providers.CategoryRental }

func (p *SpareRoomCatalogProvider) Enabled() bool { return p.enabled }

func (p *SpareRoomCatalogProvider) Sync(_ context.Context, _ providers.SyncOptions) (providers.SyncResult, error) {
	if !p.enabled {
		return providers.SyncResult{}, providers.ErrProviderDisabled
	}
	st, err := p.syncManager.StartLondonSync(SpareRoomFilters{}, 2)
	if err != nil {
		return providers.SyncResult{}, err
	}
	return providers.SyncResult{
		Provider:   p.Name(),
		Category:   p.Category(),
		ItemsSeen:  st.CardsSeen,
		ItemsSaved: st.NewSaved,
		SyncedAt:   time.Now().UTC(),
	}, nil
}

// PlaceholderCatalogProvider registers a known Stage 3/4 provider (such as inside_airbnb
// or nuitee) in the provider registry so /api/providers/status accurately reflects its
// item count and readiness even before its live importer lands.
type PlaceholderCatalogProvider struct {
	name     string
	category providers.Category
	enabled  bool
}

func NewPlaceholderCatalogProvider(name string, category providers.Category, enabled bool) *PlaceholderCatalogProvider {
	return &PlaceholderCatalogProvider{
		name:     name,
		category: category,
		enabled:  enabled,
	}
}

func (p *PlaceholderCatalogProvider) Name() string               { return p.name }
func (p *PlaceholderCatalogProvider) Category() providers.Category { return p.category }
func (p *PlaceholderCatalogProvider) Enabled() bool              { return p.enabled }
func (p *PlaceholderCatalogProvider) Sync(_ context.Context, _ providers.SyncOptions) (providers.SyncResult, error) {
	return providers.SyncResult{}, fmt.Errorf("%s catalog sync is not implemented yet", p.name)
}

// SampleAirbnbStays provides realistic Inside Airbnb London short-stay fixtures
// across major event & transit hubs (The O2, Greenwich, Canary Wharf, Stratford,
// Shoreditch, Bank, Soho, Camden, South Kensington, Wembley) for local dev & testing.
func SampleAirbnbStays() []store.Listing {
	const snapDate = "2026-11-01"
	return []store.Listing{
		{
			ID:             "ia-dev-1001",
			Source:         "inside_airbnb",
			Category:       "short_stay",
			StayType:       "entire_place",
			Title:          "Riverside 1-bed loft overlooking North Greenwich & The O2",
			Description:    "Bright modern riverside flat 6 mins walk from North Greenwich Jubilee line & The O2 Arena. Self check-in, superfast Wi-Fi.",
			PriceAmount:    145,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Entire home/apt",
			Area:           "Greenwich Peninsula",
			Postcode:       "SE10 0PE",
			Lat:            51.4998,
			Lon:            0.0046,
			URL:            "https://www.airbnb.co.uk/rooms/1001",
			NearestStation: "North Greenwich",
			Rating:         4.89,
			ReviewCount:    142,
			MinNights:      1,
			AttributesJSON: `{"superhost":true,"accommodates":2,"snapshot_date":"` + snapDate + `"}`,
		},
		{
			ID:             "ia-dev-1002",
			Source:         "inside_airbnb",
			Category:       "short_stay",
			StayType:       "private_room",
			Title:          "Cosy Georgian en-suite room by Greenwich Park",
			Description:    "Quiet private double with en-suite bathroom in historic Greenwich. 5 mins to Cutty Sark DLR and direct bus to The O2.",
			PriceAmount:    88,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Private room",
			Area:           "Greenwich",
			Postcode:       "SE10 9HT",
			Lat:            51.4822,
			Lon:            -0.0079,
			URL:            "https://www.airbnb.co.uk/rooms/1002",
			NearestStation: "Cutty Sark",
			Rating:         4.92,
			ReviewCount:    215,
			MinNights:      1,
			AttributesJSON: `{"superhost":true,"accommodates":2,"snapshot_date":"` + snapDate + `"}`,
		},
		{
			ID:             "ia-dev-1003",
			Source:         "inside_airbnb",
			Category:       "short_stay",
			StayType:       "entire_place",
			Title:          "High-rise dockside studio in Canary Wharf",
			Description:    "22nd-floor skyline views, 1 stop on Jubilee line to The O2 and direct Elizabeth line to Central London & Heathrow.",
			PriceAmount:    165,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Entire home/apt",
			Area:           "Canary Wharf",
			Postcode:       "E14 9SH",
			Lat:            51.5015,
			Lon:            -0.0196,
			URL:            "https://www.airbnb.co.uk/rooms/1003",
			NearestStation: "Canary Wharf",
			Rating:         4.76,
			ReviewCount:    89,
			MinNights:      1,
			AttributesJSON: `{"superhost":false,"accommodates":2,"snapshot_date":"` + snapDate + `"}`,
		},
		{
			ID:             "ia-dev-1004",
			Source:         "inside_airbnb",
			Category:       "short_stay",
			StayType:       "entire_place",
			Title:          "Calm garden flat near Canada Water Jubilee line",
			Description:    "Ground-floor flat with private patio 4 mins from Canada Water (2 stops to North Greenwich / O2, 2 stops to London Bridge).",
			PriceAmount:    122,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Entire home/apt",
			Area:           "Canada Water",
			Postcode:       "SE16 7AR",
			Lat:            51.4979,
			Lon:            -0.0491,
			URL:            "https://www.airbnb.co.uk/rooms/1004",
			NearestStation: "Canada Water",
			Rating:         4.84,
			ReviewCount:    67,
			MinNights:      2,
			AttributesJSON: `{"superhost":true,"accommodates":3,"snapshot_date":"` + snapDate + `"}`,
		},
		{
			ID:             "ia-dev-1005",
			Source:         "inside_airbnb",
			Category:       "short_stay",
			StayType:       "private_room",
			Title:          "Warehouse room off Bermondsey Street",
			Description:    "Stylish loft room steps from Maltby Street Market and Bermondsey Jubilee line. Easy direct hop to The O2 or Westminster.",
			PriceAmount:    96,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Private room",
			Area:           "Bermondsey",
			Postcode:       "SE1 3UW",
			Lat:            51.4986,
			Lon:            -0.0688,
			URL:            "https://www.airbnb.co.uk/rooms/1005",
			NearestStation: "Bermondsey",
			Rating:         4.81,
			ReviewCount:    104,
			MinNights:      1,
			AttributesJSON: `{"superhost":false,"accommodates":2,"snapshot_date":"` + snapDate + `"}`,
		},
		{
			ID:             "ia-dev-1006",
			Source:         "inside_airbnb",
			Category:       "short_stay",
			StayType:       "entire_place",
			Title:          "Olympic Park balcony apartment in Stratford",
			Description:    "Spacious 1-bed next to Westfield & Stratford hub (Jubilee, Central, Elizabeth, DLR). Great value for O2 or London Stadium gigs.",
			PriceAmount:    112,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Entire home/apt",
			Area:           "Stratford",
			Postcode:       "E20 1EJ",
			Lat:            51.5434,
			Lon:            -0.0085,
			URL:            "https://www.airbnb.co.uk/rooms/1006",
			NearestStation: "Stratford",
			Rating:         4.72,
			ReviewCount:    128,
			MinNights:      1,
			AttributesJSON: `{"superhost":true,"accommodates":4,"snapshot_date":"` + snapDate + `"}`,
		},
		{
			ID:             "ia-dev-1007",
			Source:         "inside_airbnb",
			Category:       "short_stay",
			StayType:       "entire_place",
			Title:          "Exposed-brick studio off Redchurch Street, Shoreditch",
			Description:    "Boutique East London loft surrounded by coffee shops and galleries, 5 mins to Shoreditch High St and 8 mins to Liverpool Street.",
			PriceAmount:    175,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Entire home/apt",
			Area:           "Shoreditch",
			Postcode:       "E2 7DJ",
			Lat:            51.5245,
			Lon:            -0.0756,
			URL:            "https://www.airbnb.co.uk/rooms/1007",
			NearestStation: "Shoreditch High Street",
			Rating:         4.91,
			ReviewCount:    196,
			MinNights:      2,
			AttributesJSON: `{"superhost":true,"accommodates":2,"snapshot_date":"` + snapDate + `"}`,
		},
		{
			ID:             "ia-dev-1008",
			Source:         "inside_airbnb",
			Category:       "short_stay",
			StayType:       "entire_place",
			Title:          "Design-led Soho attic flat near Tottenham Court Road",
			Description:    "Top-floor West End retreat 3 mins from Elizabeth, Central, and Northern lines. Ideal for theatre and central dining.",
			PriceAmount:    235,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Entire home/apt",
			Area:           "Soho",
			Postcode:       "W1D 3QU",
			Lat:            51.5142,
			Lon:            -0.1327,
			URL:            "https://www.airbnb.co.uk/rooms/1008",
			NearestStation: "Tottenham Court Road",
			Rating:         4.88,
			ReviewCount:    154,
			MinNights:      2,
			AttributesJSON: `{"superhost":true,"accommodates":2,"snapshot_date":"` + snapDate + `"}`,
		},
		{
			ID:             "ia-dev-1009",
			Source:         "inside_airbnb",
			Category:       "short_stay",
			StayType:       "private_room",
			Title:          "Canal-side double room in Camden Town",
			Description:    "Bright room overlooking Regent's Canal, 4 mins from Camden Town Northern line and quick hop to King's Cross St Pancras.",
			PriceAmount:    79,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Private room",
			Area:           "Camden",
			Postcode:       "NW1 8NH",
			Lat:            51.5409,
			Lon:            -0.1449,
			URL:            "https://www.airbnb.co.uk/rooms/1009",
			NearestStation: "Camden Town",
			Rating:         4.68,
			ReviewCount:    73,
			MinNights:      1,
			AttributesJSON: `{"superhost":false,"accommodates":2,"snapshot_date":"` + snapDate + `"}`,
		},
		{
			ID:             "ia-dev-1010",
			Source:         "inside_airbnb",
			Category:       "short_stay",
			StayType:       "entire_place",
			Title:          "Mezzanine apartment near Royal Docks & ExCeL",
			Description:    "Quiet dock-view flat 3 mins from Custom House Elizabeth line & DLR. 10 mins to Canary Wharf, easy cable car/Jubilee to The O2.",
			PriceAmount:    118,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Entire home/apt",
			Area:           "Royal Docks",
			Postcode:       "E16 1XL",
			Lat:            51.5094,
			Lon:            0.0241,
			URL:            "https://www.airbnb.co.uk/rooms/1010",
			NearestStation: "Custom House",
			Rating:         4.79,
			ReviewCount:    58,
			MinNights:      1,
			AttributesJSON: `{"superhost":true,"accommodates":3,"snapshot_date":"` + snapDate + `"}`,
		},
		{
			ID:             "ia-dev-1011",
			Source:         "inside_airbnb",
			Category:       "short_stay",
			StayType:       "entire_place",
			Title:          "Victorian townhouse flat by South Kensington museums",
			Description:    "Elegant 1-bed 5 mins to South Kensington Piccadilly/District/Circle lines. Easy direct ride to Heathrow or Royal Albert Hall.",
			PriceAmount:    210,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Entire home/apt",
			Area:           "South Kensington",
			Postcode:       "SW7 2AZ",
			Lat:            51.4945,
			Lon:            -0.1742,
			URL:            "https://www.airbnb.co.uk/rooms/1011",
			NearestStation: "South Kensington",
			Rating:         4.94,
			ReviewCount:    181,
			MinNights:      2,
			AttributesJSON: `{"superhost":true,"accommodates":2,"snapshot_date":"` + snapDate + `"}`,
		},
		{
			ID:             "ia-dev-1012",
			Source:         "inside_airbnb",
			Category:       "short_stay",
			StayType:       "private_room",
			Title:          "Budget traveller room steps from Paddington Station",
			Description:    "Clean, compact private room 3 mins from Heathrow Express & Elizabeth line. Great base for overnight London visits.",
			PriceAmount:    74,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Private room",
			Area:           "Paddington",
			Postcode:       "W2 1HQ",
			Lat:            51.5158,
			Lon:            -0.1755,
			URL:            "https://www.airbnb.co.uk/rooms/1012",
			NearestStation: "Paddington",
			Rating:         4.52,
			ReviewCount:    240,
			MinNights:      1,
			AttributesJSON: `{"superhost":false,"accommodates":1,"snapshot_date":"` + snapDate + `"}`,
		},
		{
			ID:             "ia-dev-1013",
			Source:         "inside_airbnb",
			Category:       "short_stay",
			StayType:       "entire_place",
			Title:          "Modern 2-bed flat overlooking Wembley Park",
			Description:    "Walkable to Wembley Stadium & OVO Arena, 2 stops on Metropolitan line to Baker Street and direct Jubilee line into Central.",
			PriceAmount:    135,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Entire home/apt",
			Area:           "Wembley Park",
			Postcode:       "HA9 0FD",
			Lat:            51.5618,
			Lon:            -0.2797,
			URL:            "https://www.airbnb.co.uk/rooms/1013",
			NearestStation: "Wembley Park",
			Rating:         4.83,
			ReviewCount:    92,
			MinNights:      1,
			AttributesJSON: `{"superhost":true,"accommodates":4,"snapshot_date":"` + snapDate + `"}`,
		},
		{
			ID:             "ia-dev-1014",
			Source:         "inside_airbnb",
			Category:       "short_stay",
			StayType:       "hostel",
			Title:          "Boutique pod bed in Borough / London Bridge",
			Description:    "Modern privacy-pod dorm with lockers and rooftop terrace 4 mins from London Bridge Jubilee & Northern lines.",
			PriceAmount:    49,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Shared room",
			Area:           "London Bridge",
			Postcode:       "SE1 1TL",
			Lat:            51.5038,
			Lon:            -0.0894,
			URL:            "https://www.airbnb.co.uk/rooms/1014",
			NearestStation: "London Bridge",
			Rating:         4.61,
			ReviewCount:    310,
			MinNights:      1,
			AttributesJSON: `{"superhost":false,"accommodates":1,"snapshot_date":"` + snapDate + `"}`,
		},
	}
}

// SampleNuiteeHotels provides realistic static London hotel fixtures (predominantly
// unpriced until live rates are requested, matching real GET /v3.0/data/hotels behavior)
// so Stage 1 & Stage 2 can thoroughly test hotel pins, star ratings, and mock live rates.
func SampleNuiteeHotels() []store.Listing {
	return []store.Listing{
		{
			ID:             "nuitee-lp-o2-ic",
			Source:         "nuitee",
			Category:       "short_stay",
			StayType:       "hotel",
			Title:          "InterContinental London - The O2",
			Description:    "5-star riverside hotel directly connected to The O2 Arena with spa, indoor pool, and sky bar overlooking Canary Wharf.",
			PriceAmount:    0,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Hotel",
			Area:           "Greenwich Peninsula",
			Postcode:       "SE10 0TW",
			Lat:            51.5031,
			Lon:            0.0082,
			URL:            "https://www.google.com/travel/hotels?q=InterContinental+London+The+O2",
			NearestStation: "North Greenwich",
			Rating:         4.7,
			ReviewCount:    4120,
			StarRating:     5,
			AttributesJSON: `{"nuitee_hotel_id":"lp-o2-ic","chain_name":"IHG","address":"1 Waterview Dr, London SE10 0TW"}`,
		},
		{
			ID:             "nuitee-lp-greenwich-ibis",
			Source:         "nuitee",
			Category:       "short_stay",
			StayType:       "hotel",
			Title:          "ibis London Greenwich",
			Description:    "Contemporary 3-star hotel right in central Greenwich, steps from Cutty Sark DLR and an easy hop to The O2.",
			PriceAmount:    0,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Hotel",
			Area:           "Greenwich",
			Postcode:       "SE10 9HT",
			Lat:            51.4813,
			Lon:            -0.0112,
			URL:            "https://www.google.com/travel/hotels?q=ibis+London+Greenwich",
			NearestStation: "Cutty Sark",
			Rating:         4.2,
			ReviewCount:    2390,
			StarRating:     3,
			AttributesJSON: `{"nuitee_hotel_id":"lp-greenwich-ibis","chain_name":"Accor","address":"30 Stockwell St, London SE10 9JN"}`,
		},
		{
			ID:             "nuitee-lp-cw-novotel",
			Source:         "nuitee",
			Category:       "short_stay",
			StayType:       "hotel",
			Title:          "Novotel London Canary Wharf",
			Description:    "39-storey 4-star tower with rooftop terrace, pool, and 1-stop Jubilee line connection to North Greenwich / The O2.",
			PriceAmount:    0,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Hotel",
			Area:           "Canary Wharf",
			Postcode:       "E14 9TP",
			Lat:            51.5021,
			Lon:            -0.0235,
			URL:            "https://www.google.com/travel/hotels?q=Novotel+London+Canary+Wharf",
			NearestStation: "Canary Wharf",
			Rating:         4.5,
			ReviewCount:    3180,
			StarRating:     4,
			AttributesJSON: `{"nuitee_hotel_id":"lp-cw-novotel","chain_name":"Accor","address":"40 Marsh Wall, London E14 9TP"}`,
		},
		{
			ID:             "nuitee-lp-stratford-moxy",
			Source:         "nuitee",
			Category:       "short_stay",
			StayType:       "hotel",
			Title:          "Moxy London Stratford",
			Description:    "Playful 4-star Marriott boutique hotel 5 mins from Stratford station (Jubilee, Elizabeth, Central, DLR).",
			PriceAmount:    0,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Hotel",
			Area:           "Stratford",
			Postcode:       "E15 1NG",
			Lat:            51.5406,
			Lon:            0.0017,
			URL:            "https://www.google.com/travel/hotels?q=Moxy+London+Stratford",
			NearestStation: "Stratford",
			Rating:         4.3,
			ReviewCount:    1850,
			StarRating:     4,
			AttributesJSON: `{"nuitee_hotel_id":"lp-stratford-moxy","chain_name":"Marriott","address":"86 Great Eastern Rd, London E15 1GR"}`,
		},
		{
			ID:             "nuitee-lp-tower-citizenm",
			Source:         "nuitee",
			Category:       "short_stay",
			StayType:       "hotel",
			Title:          "citizenM Tower of London",
			Description:    "Smart tech-forward 4-star hotel directly above Tower Hill station with panoramic Tower Bridge bar.",
			PriceAmount:    0,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Hotel",
			Area:           "Tower Hill",
			Postcode:       "EC3N 4DJ",
			Lat:            51.5101,
			Lon:            -0.0769,
			URL:            "https://www.google.com/travel/hotels?q=citizenM+Tower+of+London",
			NearestStation: "Tower Hill",
			Rating:         4.7,
			ReviewCount:    5420,
			StarRating:     4,
			AttributesJSON: `{"nuitee_hotel_id":"lp-tower-citizenm","chain_name":"citizenM","address":"40 Trinity Square, London EC3N 4DJ"}`,
		},
		{
			ID:             "nuitee-lp-southwark-hoxton",
			Source:         "nuitee",
			Category:       "short_stay",
			StayType:       "hotel",
			Title:          "The Hoxton, Southwark",
			Description:    "Trendy 4-star hotel steps from Southwark Jubilee line & Blackfriars with lively rooftop seafood restaurant.",
			PriceAmount:    0,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Hotel",
			Area:           "Southwark",
			Postcode:       "SE1 8NY",
			Lat:            51.5056,
			Lon:            -0.1045,
			URL:            "https://www.google.com/travel/hotels?q=The+Hoxton+Southwark",
			NearestStation: "Southwark",
			Rating:         4.6,
			ReviewCount:    2760,
			StarRating:     4,
			AttributesJSON: `{"nuitee_hotel_id":"lp-southwark-hoxton","chain_name":"Ennismore","address":"40 Blackfriars Rd, London SE1 8NY"}`,
		},
		{
			ID:             "nuitee-lp-shoreditch-pointa",
			Source:         "nuitee",
			Category:       "short_stay",
			StayType:       "hotel",
			Title:          "Point A Hotel London Shoreditch",
			Description:    "Compact, affordable 3-star rooms between Old Street and Liverpool Street — great value central East base.",
			PriceAmount:    0,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Hotel",
			Area:           "Shoreditch",
			Postcode:       "EC2A 3AY",
			Lat:            51.5236,
			Lon:            -0.0819,
			URL:            "https://www.google.com/travel/hotels?q=Point+A+Hotel+London+Shoreditch",
			NearestStation: "Liverpool Street",
			Rating:         4.2,
			ReviewCount:    2910,
			StarRating:     3,
			AttributesJSON: `{"nuitee_hotel_id":"lp-shoreditch-pointa","chain_name":"Point A","address":"8-10 Paul St, London EC2A 4JH"}`,
		},
		{
			ID:             "nuitee-lp-soho-hub",
			Source:         "nuitee",
			Category:       "short_stay",
			StayType:       "hotel",
			Title:          "hub by Premier Inn London Soho",
			Description:    "Sleek compact rooms right in Soho, 4 mins from Tottenham Court Road and Piccadilly Circus.",
			PriceAmount:    0,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Hotel",
			Area:           "Soho",
			Postcode:       "W1F 9LA",
			Lat:            51.5131,
			Lon:            -0.1359,
			URL:            "https://www.google.com/travel/hotels?q=hub+by+Premier+Inn+London+Soho",
			NearestStation: "Tottenham Court Road",
			Rating:         4.5,
			ReviewCount:    3440,
			StarRating:     3,
			AttributesJSON: `{"nuitee_hotel_id":"lp-soho-hub","chain_name":"Premier Inn","address":"53-54 Berwick St, London W1F 8SP"}`,
		},
		{
			ID:             "nuitee-lp-kx-standard",
			Source:         "nuitee",
			Category:       "short_stay",
			StayType:       "hotel",
			Title:          "The Standard, London",
			Description:    "Iconic brutalist 5-star design hotel directly across from St Pancras International & King's Cross.",
			PriceAmount:    0,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Hotel",
			Area:           "King's Cross",
			Postcode:       "WC1H 8EG",
			Lat:            51.5296,
			Lon:            -0.1258,
			URL:            "https://www.google.com/travel/hotels?q=The+Standard+London",
			NearestStation: "King's Cross St. Pancras",
			Rating:         4.6,
			ReviewCount:    2210,
			StarRating:     5,
			AttributesJSON: `{"nuitee_hotel_id":"lp-kx-standard","chain_name":"Standard","address":"10 Argyle St, London WC1H 8EG"}`,
		},
		{
			ID:             "nuitee-lp-excel-aloft",
			Source:         "nuitee",
			Category:       "short_stay",
			StayType:       "hotel",
			Title:          "Aloft London Excel",
			Description:    "Modern 4-star hotel attached to ExCeL London and Prince Regent DLR, with indoor pool and quick link to Custom House Elizabeth line.",
			PriceAmount:    0,
			PriceUnit:      "per_night",
			Currency:       "GBP",
			RoomType:       "Hotel",
			Area:           "Royal Docks",
			Postcode:       "E16 1FR",
			Lat:            51.5082,
			Lon:            0.0338,
			URL:            "https://www.google.com/travel/hotels?q=Aloft+London+Excel",
			NearestStation: "Prince Regent",
			Rating:         4.4,
			ReviewCount:    2680,
			StarRating:     4,
			AttributesJSON: `{"nuitee_hotel_id":"lp-excel-aloft","chain_name":"Marriott","address":"1 Eastern Gateway, London E16 1FR"}`,
		},
	}
}

// SeedDevSupply idempotently populates a local dev SQLite DB with realistic London
// fixture listings across all v1 sources (SpareRoom sample rentals, Inside Airbnb
// short stays, and Nuitée static hotels) and records provider_sync_status metadata.
func SeedDevSupply(st *store.Store) (map[string]int, error) {
	now := time.Now().UTC().Format(time.RFC3339)
	counts := make(map[string]int, 3)

	rentals := SampleLondonListings()
	nRentals, err := st.UpsertListings(rentals)
	if err != nil {
		return counts, err
	}
	counts["sample_rentals"] = nRentals
	_ = st.UpsertProviderSyncStatus(store.ProviderSyncStatus{
		Provider:     "spareroom",
		Category:     "rental",
		LastSyncedAt: now,
		ItemCount:    nRentals,
	})

	airbnb := SampleAirbnbStays()
	nAirbnb, err := st.UpsertListings(airbnb)
	if err != nil {
		return counts, err
	}
	counts["inside_airbnb"] = nAirbnb
	_ = st.UpsertProviderSyncStatus(store.ProviderSyncStatus{
		Provider:     "inside_airbnb",
		Category:     "short_stay",
		LastSyncedAt: now,
		SnapshotDate: "2026-11-01",
		Attribution:  "Inside Airbnb (dev fixture · CC BY 4.0)",
		ItemCount:    nAirbnb,
	})

	hotels := SampleNuiteeHotels()
	nHotels, err := st.UpsertListings(hotels)
	if err != nil {
		return counts, err
	}
	counts["nuitee"] = nHotels
	_ = st.UpsertProviderSyncStatus(store.ProviderSyncStatus{
		Provider:     "nuitee",
		Category:     "short_stay",
		LastSyncedAt: now,
		Attribution:  "Nuitée Connect (dev fixture)",
		ItemCount:    nHotels,
	})

	return counts, nil
}
