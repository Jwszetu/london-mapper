package tfl

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const defaultBaseURL = "https://api.tfl.gov.uk"

type Client struct {
	baseURL    string
	appKey     string
	httpClient *http.Client
}

func NewClient(appKey string) *Client {
	return &Client{
		baseURL: defaultBaseURL,
		appKey:  strings.TrimSpace(appKey),
		httpClient: &http.Client{
			Timeout: 20 * time.Second,
		},
	}
}

func (c *Client) getJSON(ctx context.Context, path string, query url.Values, out any) error {
	u, err := url.Parse(c.baseURL + path)
	if err != nil {
		return err
	}
	q := u.Query()
	for k, vals := range query {
		for _, v := range vals {
			q.Add(k, v)
		}
	}
	if c.appKey != "" {
		q.Set("app_key", c.appKey)
	}
	u.RawQuery = q.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "london-mapper/0.1")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("TfL API %s returned %d: %s", path, resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return json.Unmarshal(body, out)
}

type LineDTO struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	ModeName string `json:"modeName"`
}

type StopPointDTO struct {
	ID              string  `json:"id"`
	StationID       string  `json:"stationId"`
	TopMostParentID string  `json:"topMostParentId"`
	Name            string  `json:"name"`
	Lat             float64 `json:"lat"`
	Lon             float64 `json:"lon"`
	Zone            string  `json:"zone"`
}

type StopPointSequenceDTO struct {
	LineID    string         `json:"lineId"`
	Direction string         `json:"direction"`
	BranchID  int            `json:"branchId"`
	StopPoint []StopPointDTO `json:"stopPoint"`
}

type RouteSequenceResponseDTO struct {
	LineID             string                 `json:"lineId"`
	LineName           string                 `json:"lineName"`
	Mode               string                 `json:"mode"`
	StopPointSequences []StopPointSequenceDTO `json:"stopPointSequences"`
}

type IntervalDTO struct {
	StopID        string  `json:"stopId"`
	TimeToArrival float64 `json:"timeToArrival"`
}

type StationIntervalDTO struct {
	ID        string        `json:"id"`
	Intervals []IntervalDTO `json:"intervals"`
}

type TimetableRouteDTO struct {
	StationIntervals []StationIntervalDTO `json:"stationIntervals"`
}

type TimetableDTO struct {
	DepartureStopID string              `json:"departureStopId"`
	Routes          []TimetableRouteDTO `json:"routes"`
}

type TimetableResponseDTO struct {
	LineID    string         `json:"lineId"`
	Stations  []StopPointDTO `json:"stations"`
	Timetable *TimetableDTO  `json:"timetable"`
}

func (c *Client) GetLinesByModes(ctx context.Context, modes []string) ([]LineDTO, error) {
	escaped := make([]string, len(modes))
	for i, m := range modes {
		escaped[i] = url.PathEscape(m)
	}
	path := "/Line/Mode/" + strings.Join(escaped, ",")
	var out []LineDTO
	if err := c.getJSON(ctx, path, nil, &out); err != nil {
		return nil, err
	}
	return out, nil
}

func (c *Client) GetRouteSequence(ctx context.Context, lineID, direction string) (*RouteSequenceResponseDTO, error) {
	path := fmt.Sprintf("/Line/%s/Route/Sequence/%s", url.PathEscape(lineID), url.PathEscape(direction))
	var out RouteSequenceResponseDTO
	if err := c.getJSON(ctx, path, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) GetTimetable(ctx context.Context, lineID, fromStopID, direction string) (*TimetableResponseDTO, error) {
	path := fmt.Sprintf("/Line/%s/Timetable/%s", url.PathEscape(lineID), url.PathEscape(fromStopID))
	q := url.Values{}
	if direction != "" {
		q.Set("direction", direction)
	}
	var out TimetableResponseDTO
	if err := c.getJSON(ctx, path, q, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) GetJourneyResults(ctx context.Context, from, to, timeIs, hhmm, dayType string) (json.RawMessage, error) {
	path := fmt.Sprintf("/Journey/JourneyResults/%s/to/%s", url.PathEscape(from), url.PathEscape(to))
	q := url.Values{}
	if timeIs != "Departing" {
		timeIs = "Arriving"
	}
	hhmm = strings.ReplaceAll(strings.TrimSpace(hhmm), ":", "")
	if len(hhmm) != 4 {
		hhmm = "0900"
	}
	q.Set("timeIs", timeIs)
	q.Set("time", hhmm)
	q.Set("date", nextTargetDate(dayType).Format("20060102"))

	var raw json.RawMessage
	if err := c.getJSON(ctx, path, q, &raw); err != nil {
		return nil, err
	}
	return raw, nil
}

func nextTargetDate(dayType string) time.Time {
	t := time.Now().UTC().AddDate(0, 0, 1)
	if strings.EqualFold(dayType, "weekend") {
		for t.Weekday() != time.Saturday && t.Weekday() != time.Sunday {
			t = t.AddDate(0, 0, 1)
		}
		return t
	}
	for t.Weekday() == time.Saturday || t.Weekday() == time.Sunday {
		t = t.AddDate(0, 0, 1)
	}
	return t
}
