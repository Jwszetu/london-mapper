package geocode

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

type Result struct {
	Label    string  `json:"label"`
	Lat      float64 `json:"lat"`
	Lon      float64 `json:"lon"`
	Postcode string  `json:"postcode,omitempty"`
	Source   string  `json:"source"`
}

type Client struct {
	httpClient *http.Client
}

func NewClient() *Client {
	return &Client{
		httpClient: &http.Client{Timeout: 6 * time.Second},
	}
}

var ukPostcodePattern = regexp.MustCompile(`(?i)^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$`)

// Search resolves UK postcodes via Postcodes.io and London street addresses via Photon (OSM).
func (c *Client) Search(ctx context.Context, query string, limit int) ([]Result, error) {
	q := strings.TrimSpace(query)
	if len(q) < 2 {
		return []Result{}, nil
	}
	if limit <= 0 || limit > 8 {
		limit = 6
	}

	var results []Result

	// 1. Exact UK postcode lookup via Postcodes.io (free, instant)
	if ukPostcodePattern.MatchString(q) {
		if pc, ok := c.lookupPostcode(ctx, q); ok {
			results = append(results, pc)
			return results, nil
		}
	}

	// 2. London-biased OSM address & place search via Photon
	photonRes, err := c.searchPhoton(ctx, q, limit)
	if err == nil {
		results = append(results, photonRes...)
	}

	// 3. Fallback postcode autocomplete if Photon returned nothing
	if len(results) == 0 && len(q) >= 3 && len(q) <= 8 {
		if pc, ok := c.lookupPostcode(ctx, q); ok {
			results = append(results, pc)
		}
	}

	return results, nil
}

func (c *Client) lookupPostcode(ctx context.Context, raw string) (Result, bool) {
	u := "https://api.postcodes.io/postcodes/" + url.PathEscape(strings.ReplaceAll(strings.ToUpper(raw), " ", ""))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return Result{}, false
	}
	req.Header.Set("User-Agent", "london-mapper/0.1")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return Result{}, false
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return Result{}, false
	}

	var parsed struct {
		Status int `json:"status"`
		Result *struct {
			Postcode      string  `json:"postcode"`
			Latitude      float64 `json:"latitude"`
			Longitude     float64 `json:"longitude"`
			AdminDistrict string  `json:"admin_district"`
		} `json:"result"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil || parsed.Result == nil {
		return Result{}, false
	}

	label := parsed.Result.Postcode
	if parsed.Result.AdminDistrict != "" {
		label = fmt.Sprintf("%s, %s", parsed.Result.Postcode, parsed.Result.AdminDistrict)
	}
	return Result{
		Label:    label,
		Lat:      parsed.Result.Latitude,
		Lon:      parsed.Result.Longitude,
		Postcode: parsed.Result.Postcode,
		Source:   "postcodes.io",
	}, true
}

func (c *Client) searchPhoton(ctx context.Context, query string, limit int) ([]Result, error) {
	params := url.Values{}
	params.Set("q", query)
	params.Set("lat", "51.5074")
	params.Set("lon", "-0.1278")
	params.Set("bbox", "-0.55,51.25,0.35,51.72")
	params.Set("limit", fmt.Sprintf("%d", limit))
	params.Set("lang", "en")

	u := "https://photon.komoot.io/api/?" + params.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "london-mapper/0.1")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(resp.Body)
	if err != nil || resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("photon status %d", resp.StatusCode)
	}

	var parsed struct {
		Features []struct {
			Geometry struct {
				Coordinates [2]float64 `json:"coordinates"`
			} `json:"geometry"`
			Properties struct {
				Name        string `json:"name"`
				HouseNumber string `json:"housenumber"`
				Street      string `json:"street"`
				District    string `json:"district"`
				City        string `json:"city"`
				Postcode    string `json:"postcode"`
			} `json:"properties"`
		} `json:"features"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return nil, err
	}

	out := make([]Result, 0, len(parsed.Features))
	for _, f := range parsed.Features {
		p := f.Properties
		var parts []string
		if p.HouseNumber != "" && p.Street != "" {
			parts = append(parts, p.HouseNumber+" "+p.Street)
		} else if p.Name != "" {
			parts = append(parts, p.Name)
			if p.Street != "" && !strings.EqualFold(p.Name, p.Street) {
				parts = append(parts, p.Street)
			}
		} else if p.Street != "" {
			parts = append(parts, p.Street)
		}
		if p.District != "" {
			parts = append(parts, p.District)
		} else if p.City != "" {
			parts = append(parts, p.City)
		}
		if p.Postcode != "" {
			parts = append(parts, p.Postcode)
		}
		if len(parts) == 0 {
			continue
		}
		out = append(out, Result{
			Label:    strings.Join(parts, ", "),
			Lat:      f.Geometry.Coordinates[1],
			Lon:      f.Geometry.Coordinates[0],
			Postcode: p.Postcode,
			Source:   "photon-osm",
		})
	}
	return out, nil
}
