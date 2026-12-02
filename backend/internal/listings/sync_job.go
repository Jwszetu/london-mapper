package listings

import (
	"context"
	"errors"
	"log"
	"sync"
	"time"

	"london-mapper/backend/internal/store"
)

var ErrSyncAlreadyRunning = errors.New("a SpareRoom sync job is already running")

// LondonOutwardPostcodes covers Inner & Outer London postcode districts (Zones 1-5)
// for comprehensive full-London background syncs.
var LondonOutwardPostcodes = []string{
	// Central
	"EC1", "EC2", "EC3", "EC4", "WC1", "WC2",
	// East
	"E1", "E2", "E3", "E4", "E5", "E6", "E7", "E8", "E9", "E10",
	"E11", "E12", "E13", "E14", "E15", "E16", "E17", "E18", "E20",
	// North
	"N1", "N2", "N3", "N4", "N5", "N6", "N7", "N8", "N9", "N10",
	"N11", "N12", "N13", "N14", "N15", "N16", "N17", "N18", "N19", "N20", "N21", "N22",
	// North West
	"NW1", "NW2", "NW3", "NW4", "NW5", "NW6", "NW7", "NW8", "NW9", "NW10", "NW11",
	// South East
	"SE1", "SE2", "SE3", "SE4", "SE5", "SE6", "SE7", "SE8", "SE9", "SE10",
	"SE11", "SE12", "SE13", "SE14", "SE15", "SE16", "SE17", "SE18", "SE19", "SE20",
	"SE21", "SE22", "SE23", "SE24", "SE25", "SE26", "SE27", "SE28",
	// South West
	"SW1", "SW2", "SW3", "SW4", "SW5", "SW6", "SW7", "SW8", "SW9", "SW10",
	"SW11", "SW12", "SW13", "SW14", "SW15", "SW16", "SW17", "SW18", "SW19", "SW20",
	// West
	"W1", "W2", "W3", "W4", "W5", "W6", "W7", "W8", "W9", "W10", "W11", "W12", "W13", "W14",
}

type SyncJobStatus struct {
	Running         bool               `json:"running"`
	Mode            string             `json:"mode"` // "london" | "radius" | ""
	StartedAt       string             `json:"startedAt,omitempty"`
	FinishedAt      string             `json:"finishedAt,omitempty"`
	AreasTotal      int                `json:"areasTotal"`
	AreasDone       int                `json:"areasDone"`
	CurrentArea     string             `json:"currentArea,omitempty"`
	CardsSeen       int                `json:"cardsSeen"`
	NewSaved        int                `json:"newSaved"`
	TouchedExisting int                `json:"touchedExisting"`
	MarkedGone      int                `json:"markedGone"`
	Errors          int                `json:"errors"`
	LastError       string             `json:"lastError,omitempty"`
	Stats           store.ListingStats `json:"stats"`
}

type SyncManager struct {
	scraper *SpareRoomScraper
	store   *store.Store

	mu     sync.RWMutex
	status SyncJobStatus
	cancel context.CancelFunc
}

func NewSyncManager(scraper *SpareRoomScraper, st *store.Store) *SyncManager {
	return &SyncManager{
		scraper: scraper,
		store:   st,
	}
}

func (m *SyncManager) Status() SyncJobStatus {
	m.mu.RLock()
	st := m.status
	m.mu.RUnlock()
	st.Stats = m.store.GetListingStats()
	return st
}

func (m *SyncManager) Stop() SyncJobStatus {
	m.mu.Lock()
	if m.cancel != nil {
		m.cancel()
		m.cancel = nil
	}
	m.mu.Unlock()
	return m.Status()
}

func (m *SyncManager) StartLondonSync(filters SpareRoomFilters, maxPagesPerArea int) (SyncJobStatus, error) {
	if maxPagesPerArea <= 0 {
		maxPagesPerArea = 4
	}
	if maxPagesPerArea > 15 {
		maxPagesPerArea = 15
	}
	return m.startJob("london", LondonOutwardPostcodes, 1, filters, maxPagesPerArea, true)
}

func (m *SyncManager) StartRadiusSync(anchors []string, filters SpareRoomFilters, milesRadius, maxPagesPerAnchor int) (SyncJobStatus, error) {
	if len(anchors) == 0 {
		anchors = []string{"EC1", "E1", "N1", "SE1", "SW1", "W1"}
	}
	if milesRadius <= 0 {
		milesRadius = 2
	}
	if maxPagesPerAnchor <= 0 {
		maxPagesPerAnchor = 2
	}
	return m.startJob("radius", anchors, milesRadius, filters, maxPagesPerAnchor, false)
}

func (m *SyncManager) startJob(
	mode string,
	areas []string,
	milesRadius int,
	filters SpareRoomFilters,
	maxPagesPerArea int,
	markUnseenGone bool,
) (SyncJobStatus, error) {
	m.mu.Lock()
	if m.status.Running {
		m.mu.Unlock()
		return m.Status(), ErrSyncAlreadyRunning
	}

	ctx, cancel := context.WithCancel(context.Background())
	now := time.Now().UTC().Format(time.RFC3339)
	m.cancel = cancel
	m.status = SyncJobStatus{
		Running:    true,
		Mode:       mode,
		StartedAt:  now,
		AreasTotal: len(areas),
	}
	m.mu.Unlock()

	go m.run(ctx, mode, areas, milesRadius, filters, maxPagesPerArea, markUnseenGone, now)
	return m.Status(), nil
}

func (m *SyncManager) run(
	ctx context.Context,
	mode string,
	areas []string,
	milesRadius int,
	filters SpareRoomFilters,
	maxPagesPerArea int,
	markUnseenGone bool,
	startedAt string,
) {
	defer func() {
		m.mu.Lock()
		m.status.Running = false
		m.status.CurrentArea = ""
		m.status.FinishedAt = time.Now().UTC().Format(time.RFC3339)
		if m.cancel != nil {
			m.cancel()
			m.cancel = nil
		}
		m.mu.Unlock()
	}()

	existingIDs, err := m.store.ExistingListingIDs()
	if err != nil {
		m.recordError(err)
		return
	}

	clearedSamples := false
	completedAllAreas := true

	for idx, area := range areas {
		if ctx.Err() != nil {
			completedAllAreas = false
			break
		}

		m.mu.Lock()
		m.status.CurrentArea = area
		m.mu.Unlock()

		cards, err := m.scraper.FetchSearchPages(ctx, area, milesRadius, filters, maxPagesPerArea)
		if err != nil {
			m.recordError(err)
			m.mu.Lock()
			m.status.AreasDone = idx + 1
			m.mu.Unlock()
			time.Sleep(300 * time.Millisecond)
			continue
		}

		seenExisting := make(map[string]int)
		newCandidates := make([]store.Listing, 0)
		seenInArea := make(map[string]bool)

		for _, c := range cards {
			if seenInArea[c.ID] {
				continue
			}
			seenInArea[c.ID] = true

			if existingIDs[c.ID] {
				seenExisting[c.ID] = c.PricePCM
			} else {
				existingIDs[c.ID] = true
				newCandidates = append(newCandidates, c)
			}
		}

		touched := 0
		if len(seenExisting) > 0 {
			touched, _ = m.store.TouchListingsSeen(seenExisting)
		}

		// Fetch detail pages for new candidates with a polite 3-worker pool
		savedBatch := m.fetchDetailsPool(ctx, newCandidates, 3)
		savedCount := 0
		if len(savedBatch) > 0 {
			if !clearedSamples {
				_ = m.store.ClearSampleListings()
				clearedSamples = true
			}
			if n, uErr := m.store.UpsertListings(savedBatch); uErr == nil {
				savedCount = n
			} else {
				m.recordError(uErr)
			}
		}

		m.mu.Lock()
		m.status.AreasDone = idx + 1
		m.status.CardsSeen += len(cards)
		m.status.TouchedExisting += touched
		m.status.NewSaved += savedCount
		m.mu.Unlock()

		time.Sleep(200 * time.Millisecond)
	}

	// Only mark unseen listings as gone when a full London sweep finishes cleanly
	if markUnseenGone && completedAllAreas && ctx.Err() == nil {
		if gone, err := m.store.MarkUnseenAsGone(startedAt); err == nil {
			m.mu.Lock()
			m.status.MarkedGone = gone
			m.mu.Unlock()
			log.Printf("london sync complete: %d new saved, %d touched, %d marked gone",
				m.status.NewSaved, m.status.TouchedExisting, gone)
		}
	}
}

func (m *SyncManager) fetchDetailsPool(ctx context.Context, candidates []store.Listing, workers int) []store.Listing {
	if len(candidates) == 0 {
		return nil
	}
	if workers <= 0 {
		workers = 3
	}

	jobs := make(chan store.Listing, len(candidates))
	for _, c := range candidates {
		jobs <- c
	}
	close(jobs)

	var outMu sync.Mutex
	out := make([]store.Listing, 0, len(candidates))
	var wg sync.WaitGroup

	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for cand := range jobs {
				if ctx.Err() != nil {
					return
				}
				time.Sleep(120 * time.Millisecond)
				detailHTML, err := m.scraper.fetchHTML(ctx, cand.URL)
				if err != nil {
					m.recordError(err)
					continue
				}
				meta, ok := ParseDetailPageMeta(detailHTML)
				if !ok {
					continue
				}
				if meta.Lat < 51.25 || meta.Lat > 51.72 || meta.Lon < -0.55 || meta.Lon > 0.35 {
					continue
				}
				ApplyDetailMeta(&cand, meta)
				outMu.Lock()
				out = append(out, cand)
				outMu.Unlock()
			}
		}()
	}

	wg.Wait()
	return out
}

func (m *SyncManager) recordError(err error) {
	if err == nil {
		return
	}
	m.mu.Lock()
	m.status.Errors++
	m.status.LastError = err.Error()
	m.mu.Unlock()
}
