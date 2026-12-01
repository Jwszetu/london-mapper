# Architecture & Data Sources

This document collects technical options for building a **free** mapping UI, calculating **reverse public transport travel times** in London, and rendering **time-as-it-grows** graphics.

---

## 1. Free Mapping & Graphical UI Stack

To keep the map 100% free (no Google Maps or Mapbox per-tile billing) while still getting smooth 60fps zooming, custom styling, and rich overlays:

- **Rendering Engine:** **MapLibre GL JS** (open-source WebGL vector map engine; supports custom GeoJSON/vector layers, smooth animations, heatmaps, and polygon/contour rendering).
  - *Simpler alternative:* **Leaflet** (lighter for basic 2D raster tiles, though less smooth for animated vector isochrones and dense station overlays).
- **Base Map Tiles (OpenStreetMap-derived):**
  - **OpenFreeMap:** Free hosted OSM vector tiles (`Liberty`, `Positron`, `Bright`, `Dark` styles) with no API key required—great for fast prototyping and low-friction deployment.
  - **Protomaps (PMTiles):** Pack a Greater London / South East England `.osm.pbf` extract into a single `.pmtiles` file hosted as static assets (or locally), completely removing third-party tile server dependencies.
- **UI & Visualization Layer:**
  - Deck.gl (optional overlay on MapLibre for animated contours, arcs, or grid cells) or native MapLibre GeoJSON/fill-extrusion/heatmap layers for stepped isochrones and animated time rings.

---

## 2. Public Transport Routing: TfL API vs. Reverse Isochrone Engine

There is an important architectural distinction between **point-to-point journey planning** and **reverse one-to-many isochrone mapping**.

### Option A: TfL Unified API (How It Fits Best)
*(See [TfL Unified API Guide](tfl-api-guide.md) for full endpoint details, JSON fields, and gotchas.)*

- **Journey Planner (`/Journey/JourneyResults`):**
  - Official London data covering Tube, Overground, Elizabeth line, DLR, Bus, Tram, River Bus, National Rail, walking, and `cycle` / `cycle-hire`.
  - Supports `timeIs=Arriving` (crucial for reverse commute checks), fare breakdowns, and `path.lineString` geometry.
  - Free to use (`app_key` subscription allows up to **500 requests/min**; anonymous access is **50 requests/min**).
  - **Bottleneck for brute-force isochrones:** It is an **A-to-B** endpoint, not a *"find everywhere reachable within 45 minutes"* endpoint. Querying hundreds of origins per user search would hit rate limits and add 10–30+ seconds of latency.
- **Line Timetables (`/Line/{id}/Timetable/{fromStopPointId}`):**
  - Returns station lists, `topMostParentId` hub links, fare zones, `stationIntervals` (exact minute offsets between stops), and `schedules` (`knownJourneys`) in a single cached call per line/direction—making it ideal for seeding a fast local reverse-routing graph for TfL rail/Tube/DLR/Overground/Elizabeth line without relying on brute-force Journey Planner calls!

### Option B: Dedicated Reverse-Transit Graph / Router (Recommended Core)
Using open schedule data + a **RAPTOR** or **OpenTripPlanner (OTP)** / **R5** style router computes **all reachable stops in a single pass** (often in tens or hundreds of milliseconds):
- **How it works:** Run a reverse time-expanded or RAPTOR scan backward from the target destination at arrival time $T_{\text{arrive}}$ to compute the exact minimum travel time to *every* stop in Greater London simultaneously, then add local walking radii from each reachable stop.
- **Data Sources for London:**
  - **TfL Open Data** (station coordinates, line topologies, static timetable feeds, NaPTAN stop codes).
  - **BODS (Bus Open Data Service)** & **National Rail / ATOC CIF / GTFS conversions** (TransXChange XML & national GTFS feeds for buses and rail).
  - **OpenStreetMap** walking network (for realistic street walking times rather than straight-line circles around stations).

### Option C: Pragmatic Hybrid (Best of Both Worlds)
1. **Fast Local Engine / Pre-computed Station Graph** drives the interactive map and **animated time-growth slider** instantaneously (`<100ms` updates as you drag 10m -> 60m).
2. **TfL Unified API** is used on-demand when:
   - The user clicks a specific station or postcode to verify exact live journey steps, disruptions, and fare info.
   - Seeding/calibrating an initial lightweight prototype graph (e.g., caching typical station-to-station travel times across rail/Tube/DLR/Overground first, before adding full bus timetable routing).

---

## 3. Turning Reachable Points into "What to Search"

To translate raw coordinates/stations into apartment-hunting terms, we can layer free UK/London geographic datasets:

| Output Type | Candidate Open Data Source | Use Case |
| --- | --- | --- |
| **Stations & Stops** | TfL StopPoints API / **NaPTAN** | Exact station names, modes, lines, fare zones (`Zone 1–9`) |
| **Postcodes & Districts** | **Postcodes.io** (free UK postcode API) + ONS / OS OpenData boundaries | Map reachable areas to outward codes (`E8`, `SW11`, `N1`) |
| **Boroughs & Neighbourhoods** | **London Datastore** (GLA Ward / Borough / LSOA GeoJSON boundaries) + OSM `place=suburb/neighbourhood` | Human-readable area names for property portals & research |

---

## 4. Visualizing "Time as It Grows Out"

Several visual techniques can represent expanding commute time clearly without cluttering the map:

1. **Stepped Isochrone Polygons (Contour Rings):**
   - Union/dissolve walkable catchment polygons (or street-network isochrones) around every reachable stop at thresholds like `10, 20, 30, 40, 50, 60 min`.
   - Render concentric bands from inner (fast) to outer (slower) with distinct translucent fills.
2. **Continuous Time Scrubber / Animation:**
   - Because each stop/grid-cell has a computed `min_minutes_to_destination`, scrubbing a time slider (or playing an animation from `0 -> T_max`) can smoothly expand the highlighted frontier in real time on the client without re-querying any backend!
3. **Transit Corridor & Walking Halo Split:**
   - Visually distinguish *"in-vehicle transit reach"* (stations lighting up along lines as the clock ticks) from *"last-mile walk/bus reach"* (halos expanding outward from each lit station).
4. **Grid / Hexbin Heatmap (e.g. H3):**
   - Partition Greater London into fine hex cells (~150m–250m) colored by travel time; avoids jagged overlapping circles and makes multi-modal/multi-destination intersections trivial (`max(time_A, time_B)`).
