# Reference Projects & Takeaways

Notes on existing open-source projects shared during ideation, what they do well, where their approach differs from **London Mapper**, and which ideas we can borrow.

---

## 1. [`davidmoremad/find-room-in-london`](https://github.com/davidmoremad/find-room-in-london)

- **What it does:** A Python CLI script (archived, 2019) that scrapes SpareRoom and MyRooms listings into local CSV files (`spareroom.csv`, `myrooms.csv`) so you can filter rooms in a spreadsheet instead of using the portals' built-in search UIs.
- **Takeaways for London Mapper:**
  - Validates the core pain point: property portals make it hard to filter by the criteria renters actually care about.
  - Shows how useful clean tabular export (CSV) is as a companion to discovery.

## 2. [`afspies/spareroom-scraper`](https://github.com/afspies/spareroom-scraper)

- **What it does:** Extends the scraping pattern above and adds commute-time enrichment via the **Citymapper External API** (`/api/1/traveltimes`), computing `transit_time_minutes` and `bike_time_minutes` from each listing's coordinates to a target workplace, then exporting/appending to a deduplicated CSV for daily re-runs.
- **Key patterns worth borrowing:**
  - **Multi-mode comparison per candidate (`transit` + `bike`):** Returning both public transport and cycling times side-by-side aligns directly with our goal of eventually expanding beyond public transport to all travel methods.
  - **Incremental caching by ID:** Storing already-seen IDs/coordinates so daily runs don't re-fetch or waste API calls.
  - **Rent normalization & rich metadata:** Converting weekly (`pw`) vs. monthly (`pcm`) prices (`pw * 52 / 12`) and tracking `Area`, `Postcode`, and `Nearest station`.
- **Key differences from London Mapper:**
  - **Forward vs. Reverse Workflow:** `spareroom-scraper` starts with a broad portal search (e.g. *"London Zone 1 to 2"*), scrapes individual listings, and checks commute times afterward—meaning you can miss fast outer-zone corridors (Zone 3–4 on Elizabeth line / Thameslink / Overground) or waste calls on slow pockets inside Zone 2. **London Mapper** solves the problem *in reverse first*: map where you can reach within $T$ minutes, then generate the exact stations/postcodes/search queries to target.
  - **API & Rate-Limit Model:** `spareroom-scraper` relied on Citymapper's External Travel Time API, which has since been **discontinued**. Relying instead on an open/free stack (MapLibre + OpenStreetMap + TfL Unified API / BODS open transit data) avoids discontinued commercial APIs and per-listing quotas while supporting live interactive time-growth exploration.

---

## 3. How They Could Connect Later (Optional Phase 3+ Idea)

Even though **London Mapper** focuses first on **reverse reachability mapping** (not scraping), the two workflows complement each other nicely as a future extension:

1. **Generate Targeted Search Queries:** Use London Mapper's reachable output (stations, outward postcodes, max rent/zone) to build narrower, higher-signal search URLs for property portals instead of scraping blindly across Zones 1–2.
2. **Plot Listings on the Isochrone Map:** Allow importing a CSV of shortlisted or scraped listings (with lat/long or postcode) onto the London Mapper UI so you can inspect available flats directly on top of the growing commute-time bands.

> **Caveat on Scraping:** Direct HTML scraping of property sites (SpareRoom, Rightmove, Zoopla) is brittle as page markup changes and may run into anti-bot protections or Terms of Service restrictions, so keeping the core mapper decoupled from scraping keeps the foundation reliable and clean.
