package listings

import (
	"net/url"
	"testing"
)

func TestParseSpareRoomSearchAndDetailHTML(t *testing.T) {
	searchHTML := `
<ul>
  <li class="listing-result"
      data-listing-id="18515761"
      data-listing-url="/flatshare/london/mile_end/18515761"
      data-listing-title="Double&#32;room&#32;to&#32;rent&#32;in&#32;BOW"
      data-listing-available-now="1"
      data-listing-neighbourhood="Mile End"
      data-listing-postcode="E3"
      data-listing-property-type="property"
      data-listing-ad-rate-normalised="&pound;900"
      data-listing-ad-rate-normalised-period="pcm">
    <article class="listing-card">
      <img src='//photos2.spareroom.co.uk/images/flatshare/listings/102350738.jpg' />
      <p class="listing-card__short_description">All Bills Included: Gas, electricity, water.</p>
    </article>
  </li>
  <li class="listing-result"
      data-listing-id="18079841"
      data-listing-url="/flatshare/fad_click.pl?fad_id=18079841"
      data-listing-title="En-suite&#32;near&#32;Angel"
      data-listing-neighbourhood="Islington"
      data-listing-postcode="N1"
      data-listing-ad-rate-normalised="&pound;250"
      data-listing-ad-rate-normalised-period="pw">
    <article class="listing-card">
      <p class="listing-card__short_description">Bright room near tube.</p>
    </article>
  </li>
</ul>
`
	cards := ParseSearchPageHTML(searchHTML)
	if len(cards) != 2 {
		t.Fatalf("expected 2 cards, got %d", len(cards))
	}
	if cards[0].ID != "sr-18515761" || cards[0].PricePCM != 900 || !cards[0].BillsIncluded {
		t.Fatalf("unexpected card 0: %+v", cards[0])
	}
	if cards[0].ImageURL != "https://photos2.spareroom.co.uk/images/flatshare/listings/102350738.jpg" {
		t.Fatalf("unexpected image url: %s", cards[0].ImageURL)
	}
	if cards[1].PricePCM != 1083 || cards[1].RoomType != "En-suite double" {
		t.Fatalf("unexpected card 1: %+v", cards[1])
	}
	if cards[1].URL != "https://www.spareroom.co.uk/flatshare/flatshare_detail.pl?flatshare_id=18079841" {
		t.Fatalf("expected canonical detail URL for fad_click, got %s", cards[1].URL)
	}

	detailHTML := `advert: {id: "18515761", location: {latitude: "51.526268", longitude: "-0.014262"}} <dt># flatmates</dt><dd>3</dd><dt>Total &#35; rooms</dt><dd>5</dd>`
	meta, ok := ParseDetailPageMeta(detailHTML)
	if !ok || meta.Lat < 51.52 || meta.Lon > -0.01 || meta.NumFlatmates != 3 || meta.RoomsInProperty != 5 {
		t.Fatalf("unexpected detail meta: %+v ok=%v", meta, ok)
	}
}

func TestSpareRoomFiltersApplyToQuery(t *testing.T) {
	q := url.Values{}
	f := SpareRoomFilters{
		MinRentPCM:    800,
		MaxRentPCM:    1400,
		BillsIncluded: true,
		RoomType:      "double",
		Ensuite:       true,
		Furnished:     "Y",
		LivingRoom:    true,
		ShareType:     "P",
		Smoking:       "N",
		PetsAllowed:   true,
		Keyword:       "balcony",
	}
	f.ApplyToQuery(q)

	checks := map[string]string{
		"min_rent":    "800",
		"max_rent":    "1400",
		"per":         "pcm",
		"bills_inc":   "Yes",
		"room_types":  "double",
		"ensuite":     "Y",
		"furnished":   "Y",
		"living_room": "shared",
		"share_type":  "P",
		"smoking":     "N",
		"pets_req":    "Y",
		"keyword":     "balcony",
	}
	for k, want := range checks {
		if got := q.Get(k); got != want {
			t.Errorf("query param %s = %q, want %q", k, got, want)
		}
	}
}

func TestParseListingDetailsHTML(t *testing.T) {
	sample := `
<img src="https://photos2.spareroom.co.uk/images/flatshare/listings/large/10/23/102350734.jpg" />
<img src="//photos2.spareroom.co.uk/images/flatshare/listings/large/10/23/102350735.jpg" />
<p class="detaildesc">Bright double room.<br><br>All bills included.</p>
<dl>
  <dt class="feature-list__key">Deposit</dt>
  <dd class="feature-list__value">&pound;900.00</dd>
  <dt class="feature-list__key">Wifi</dt>
  <dd class="feature-list__value">Yes</dd>
</dl>
`
	d := ParseListingDetailsHTML(sample)
	if len(d.Photos) != 2 {
		t.Fatalf("expected 2 photos, got %v", d.Photos)
	}
	if d.FullDescription != "Bright double room.\n\nAll bills included." {
		t.Fatalf("unexpected description: %q", d.FullDescription)
	}
	if len(d.Specs) != 2 || d.Specs[0].Key != "Deposit" || d.Specs[0].Value != "£900.00" {
		t.Fatalf("unexpected specs: %+v", d.Specs)
	}
}
