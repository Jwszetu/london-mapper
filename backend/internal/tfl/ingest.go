package tfl

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"london-mapper/backend/internal/models"
)

const cacheFilename = "network.json"

func LoadOrIngest(ctx context.Context, client *Client, modes []string, cacheDir string, forceRefresh bool) (*models.NetworkSnapshot, error) {
	cachePath := filepath.Join(cacheDir, cacheFilename)
	if !forceRefresh {
		if snap, err := readCache(cachePath); err == nil && len(snap.Stations) > 0 {
			snap.Source = "tfl-cached"
			return snap, nil
		}
	}

	snap, err := IngestNetwork(ctx, client, modes)
	if err != nil {
		return nil, err
	}
	if err := writeCache(cachePath, snap); err != nil {
		log.Printf("warning: failed to write network cache %s: %v", cachePath, err)
	}
	return snap, nil
}

func IngestNetwork(ctx context.Context, client *Client, modes []string) (*models.NetworkSnapshot, error) {
	lineDTOs, err := client.GetLinesByModes(ctx, modes)
	if err != nil {
		return nil, fmt.Errorf("fetch lines: %w", err)
	}

	stationsByID := make(map[string]*models.Station)
	stopToCanonical := make(map[string]string)
	lineMembership := make(map[string]map[string]struct{})
	segmentMap := make(map[string]models.NetworkSegment)
	lines := make([]models.TransitLine, 0, len(lineDTOs))

	for _, l := range lineDTOs {
		color, textColor := StyleForLine(l.ID, l.ModeName)
		lines = append(lines, models.TransitLine{
			ID:        l.ID,
			Name:      l.Name,
			Mode:      l.ModeName,
			Color:     color,
			TextColor: textColor,
		})

		seqResp, err := client.GetRouteSequence(ctx, l.ID, "outbound")
		if err != nil {
			log.Printf("warning: route sequence for %s failed: %v", l.ID, err)
			continue
		}

		// Register all stations on this line
		for _, seq := range seqResp.StopPointSequences {
			for _, sp := range seq.StopPoint {
				canonID := canonicalStopID(sp)
				stopToCanonical[sp.ID] = canonID
				if sp.StationID != "" {
					stopToCanonical[sp.StationID] = canonID
				}

				if _, exists := stationsByID[canonID]; !exists {
					stationsByID[canonID] = &models.Station{
						ID:   canonID,
						Name: cleanStationName(sp.Name),
						Lat:  sp.Lat,
						Lon:  sp.Lon,
						Zone: normalizeZone(sp.Zone),
					}
				}
				if lineMembership[canonID] == nil {
					lineMembership[canonID] = make(map[string]struct{})
				}
				lineMembership[canonID][l.ID] = struct{}{}
			}
		}

		// Try to fetch timetable intervals from the first stop of the primary sequence
		intervalTimes := make(map[string]float64)
		if len(seqResp.StopPointSequences) > 0 && len(seqResp.StopPointSequences[0].StopPoint) > 0 {
			originID := seqResp.StopPointSequences[0].StopPoint[0].ID
			if tt, err := client.GetTimetable(ctx, l.ID, originID, "outbound"); err == nil && tt.Timetable != nil {
				for _, r := range tt.Timetable.Routes {
					for _, si := range r.StationIntervals {
						prevStop := tt.Timetable.DepartureStopID
						prevTime := 0.0
						for _, iv := range si.Intervals {
							fromCanon := resolveCanonical(stopToCanonical, prevStop)
							toCanon := resolveCanonical(stopToCanonical, iv.StopID)
							delta := iv.TimeToArrival - prevTime
							if delta > 0 && fromCanon != "" && toCanon != "" && fromCanon != toCanon {
								key := segmentKey(l.ID, fromCanon, toCanon)
								if _, ok := intervalTimes[key]; !ok {
									intervalTimes[key] = delta
								}
							}
							prevStop = iv.StopID
							prevTime = iv.TimeToArrival
						}
					}
				}
			}
		}

		// Build segments for each branch sequence, using timetable deltas or Haversine fallback
		for _, seq := range seqResp.StopPointSequences {
			for i := 1; i < len(seq.StopPoint); i++ {
				a := seq.StopPoint[i-1]
				b := seq.StopPoint[i]
				fromCanon := canonicalStopID(a)
				toCanon := canonicalStopID(b)
				if fromCanon == toCanon {
					continue
				}

				key := segmentKey(l.ID, fromCanon, toCanon)
				if _, exists := segmentMap[key]; exists {
					continue
				}

				mins, ok := intervalTimes[key]
				if !ok {
					revKey := segmentKey(l.ID, toCanon, fromCanon)
					mins, ok = intervalTimes[revKey]
				}
				if !ok || mins <= 0 {
					mins = estimateMinutes(a.Lat, a.Lon, b.Lat, b.Lon)
				}

				segmentMap[key] = models.NetworkSegment{
					LineID:        l.ID,
					FromStationID: fromCanon,
					ToStationID:   toCanon,
					Minutes:       math.Round(mins*10) / 10,
				}
			}
		}
	}

	stations := make([]models.Station, 0, len(stationsByID))
	for id, st := range stationsByID {
		for lineID := range lineMembership[id] {
			st.Lines = append(st.Lines, lineID)
		}
		sort.Strings(st.Lines)
		stations = append(stations, *st)
	}
	sort.Slice(stations, func(i, j int) bool {
		return stations[i].Name < stations[j].Name
	})

	segments := make([]models.NetworkSegment, 0, len(segmentMap))
	for _, seg := range segmentMap {
		segments = append(segments, seg)
	}

	return &models.NetworkSnapshot{
		Lines:     lines,
		Stations:  stations,
		Segments:  segments,
		FetchedAt: time.Now().UTC(),
		Source:    "tfl-live",
	}, nil
}

func canonicalStopID(sp StopPointDTO) string {
	if sp.TopMostParentID != "" {
		return sp.TopMostParentID
	}
	if sp.StationID != "" {
		return sp.StationID
	}
	return sp.ID
}

func resolveCanonical(m map[string]string, id string) string {
	if c, ok := m[id]; ok {
		return c
	}
	return id
}

func cleanStationName(name string) string {
	for _, suffix := range []string{
		" Underground Station",
		" DLR Station",
		" Rail Station",
		" Overground Station",
		" Station",
	} {
		if strings.HasSuffix(name, suffix) {
			return strings.TrimSuffix(name, suffix)
		}
	}
	return name
}

func normalizeZone(z string) string {
	z = strings.TrimSpace(z)
	if z == "" {
		return "?"
	}
	return z
}

func segmentKey(lineID, a, b string) string {
	if a > b {
		a, b = b, a
	}
	return lineID + "|" + a + "|" + b
}

func estimateMinutes(lat1, lon1, lat2, lon2 float64) float64 {
	km := haversineKm(lat1, lon1, lat2, lon2)
	// ~32 km/h average London rail speed + 0.8 min dwell, minimum 2 min
	mins := (km/32.0)*60.0 + 0.8
	if mins < 2.0 {
		return 2.0
	}
	return math.Round(mins)
}

func haversineKm(lat1, lon1, lat2, lon2 float64) float64 {
	const earthRadiusKm = 6371.0
	dLat := (lat2 - lat1) * math.Pi / 180.0
	dLon := (lon2 - lon1) * math.Pi / 180.0
	a := math.Sin(dLat/2)*math.Sin(dLat/2) +
		math.Cos(lat1*math.Pi/180.0)*math.Cos(lat2*math.Pi/180.0)*math.Sin(dLon/2)*math.Sin(dLon/2)
	return 2 * earthRadiusKm * math.Atan2(math.Sqrt(a), math.Sqrt(1-a))
}

func readCache(path string) (*models.NetworkSnapshot, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var snap models.NetworkSnapshot
	if err := json.Unmarshal(b, &snap); err != nil {
		return nil, err
	}
	return &snap, nil
}

func writeCache(path string, snap *models.NetworkSnapshot) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	b, err := json.MarshalIndent(snap, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, b, 0o644)
}
