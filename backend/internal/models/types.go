package models

import "time"

type TransitLine struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Mode      string `json:"mode"`
	Color     string `json:"color"`
	TextColor string `json:"textColor,omitempty"`
}

type Station struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Lat         float64  `json:"lat"`
	Lon         float64  `json:"lon"`
	Zone        string   `json:"zone"`
	Lines       []string `json:"lines"`
	OutwardCode string   `json:"outwardCode,omitempty"`
	Area        string   `json:"area,omitempty"`
}

type NetworkSegment struct {
	LineID        string  `json:"lineId"`
	FromStationID string  `json:"fromStationId"`
	ToStationID   string  `json:"toStationId"`
	Minutes       float64 `json:"minutes"`
}

type NetworkSnapshot struct {
	Lines     []TransitLine    `json:"lines"`
	Stations  []Station        `json:"stations"`
	Segments  []NetworkSegment `json:"segments"`
	FetchedAt time.Time        `json:"fetchedAt"`
	Source    string           `json:"source"`
}

type IsochroneRequest struct {
	DestinationStationID      string
	MaxMinutes                float64
	MaxChanges                *int
	WalkToStationMinutes      *float64
	WalkSpeedKmh              float64
	MaxWalkMinutes            float64
	InterchangePenaltyMinutes float64
}

type ReachableStation struct {
	Station        Station  `json:"station"`
	TotalMinutes   float64  `json:"totalMinutes"`
	TransitMinutes float64  `json:"transitMinutes"`
	Changes        int      `json:"changes"`
	PathStationIDs []string `json:"pathStationIds"`
	PathLineIDs    []string `json:"pathLineIds"`
}

type GeoJSONFeatureCollection struct {
	Type     string           `json:"type"`
	Features []GeoJSONFeature `json:"features"`
}

type GeoJSONFeature struct {
	Type       string                  `json:"type"`
	Geometry   GeoJSONGeometry         `json:"geometry"`
	Properties IsochroneBandProperties `json:"properties"`
}

type GeoJSONGeometry struct {
	Type        string          `json:"type"`
	Coordinates [][][][2]float64 `json:"coordinates"`
}

type IsochroneBandProperties struct {
	MinMinutes float64 `json:"minMinutes"`
	MaxMinutes float64 `json:"maxMinutes"`
	BandIndex  int     `json:"bandIndex"`
	Label      string  `json:"label"`
}

type SearchAreaCount struct {
	Code         string  `json:"code,omitempty"`
	Name         string  `json:"name,omitempty"`
	MinMinutes   float64 `json:"minMinutes"`
	StationCount int     `json:"stationCount"`
}

type SearchAreas struct {
	OutwardCodes []SearchAreaCount `json:"outwardCodes"`
	Areas        []SearchAreaCount `json:"areas"`
}

type IsochroneResponse struct {
	Destination       Station                  `json:"destination"`
	MaxMinutes        float64                  `json:"maxMinutes"`
	ReachableStations []ReachableStation       `json:"reachableStations"`
	IsochroneBands    GeoJSONFeatureCollection `json:"isochroneBands"`
	SearchAreas       SearchAreas              `json:"searchAreas"`
}
