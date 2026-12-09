package main

import (
	"context"
	"flag"
	"log"
	"net/http"
	"time"

	"london-mapper/backend/internal/api"
	"london-mapper/backend/internal/config"
	"london-mapper/backend/internal/google"
	"london-mapper/backend/internal/listings"
	"london-mapper/backend/internal/router"
	"london-mapper/backend/internal/store"
	"london-mapper/backend/internal/tfl"
	"london-mapper/backend/internal/valhalla"
)

func main() {
	refresh := flag.Bool("refresh", false, "Force re-ingest of TfL network data on startup")
	flag.Parse()

	cfg := config.Load()

	st, err := store.Open(cfg.SQLitePath)
	if err != nil {
		log.Fatalf("failed to open sqlite store (%s): %v", cfg.SQLitePath, err)
	}
	defer st.Close()

	usage, _ := st.GetUsageSummary(cfg.GoogleMonthlyQuotaLimit)
	log.Printf(
		"sqlite store ready (%s) — Google API usage %s: %d/%d (key configured: %v)",
		cfg.SQLitePath,
		usage.Month,
		usage.Used,
		usage.Limit,
		cfg.GoogleMapsAPIKey != "",
	)

	if cfg.SeedDevData {
		if seededCounts, err := listings.SeedDevSupply(st); err != nil {
			log.Printf("warning: failed seeding dev supply data: %v", err)
		} else {
			log.Printf("dev supply seeded (rentals=%d, inside_airbnb=%d, nuitee=%d)",
				seededCounts["sample_rentals"], seededCounts["inside_airbnb"], seededCounts["nuitee"])
		}
	} else if st.CountListings() == 0 {
		if seeded, err := st.UpsertListings(listings.SampleLondonListings()); err == nil {
			log.Printf("seeded %d sample London rental listings", seeded)
		}
	} else {
		log.Printf("loaded %d listings from sqlite (by category: %v)", st.CountListings(), st.CountListingsByCategory())
	}

	client := tfl.NewClient(cfg.TflAppKey)
	googleRoutes := google.NewRoutesClient(cfg.GoogleMapsAPIKey, cfg.GoogleMonthlyQuotaLimit, st)
	valhallaClient := valhalla.NewClient(cfg.ValhallaURL, st)
	log.Printf("valhalla endpoint: %s (healthy: %v, cached street stations: %d)", cfg.ValhallaURL, valhallaClient.Healthy(context.Background()), st.CountCachedIsochrones())

	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	snap, err := tfl.LoadOrIngest(ctx, client, cfg.TflModes, cfg.CacheDir, *refresh)
	cancel()
	if err != nil {
		log.Fatalf("failed to load TfL network: %v", err)
	}

	log.Printf(
		"loaded TfL network (%s): %d lines, %d stations, %d segments",
		snap.Source,
		len(snap.Lines),
		len(snap.Stations),
		len(snap.Segments),
	)

	engine := router.NewEngine(snap)
	engine.SetPolygonProvider(valhallaClient)
	srv := api.NewServer(cfg, engine, client, googleRoutes, valhallaClient, st)
	srv.StartDripScheduler()

	addr := ":" + cfg.Port
	httpSrv := &http.Server{
		Addr:              addr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       60 * time.Second,
		WriteTimeout:      180 * time.Second,
		IdleTimeout:       120 * time.Second,
	}
	log.Printf("listening on http://localhost%s", addr)
	if err := httpSrv.ListenAndServe(); err != nil {
		log.Fatal(err)
	}
}
