# Stack, Map Layers & Design Decisions

> **Status: Locked In** — Frontend-first with React + Vite + TypeScript + Tailwind + MapLibre + deck.gl, backed by a clean dummy data/routing provider matching [api-contract.md](api-contract.md) so a Go backend can plug in seamlessly later.

---

## 1. Frontend & Backend: Pure React vs. React + Go

### Recommended: **React (Vite + TypeScript) + Go Backend**

While a minimal Tube-only prototype *could* run entirely in the browser using a pre-baked static JSON graph (~1–2 MB), pairing **React + TypeScript** with a **Go** backend is a much stronger fit for where this project is going:

- **API Key Protection & Smart Caching:** Keeps TfL `app_key` credentials server-side and caches both static TfL timetables/stations and on-demand `/Journey/JourneyResults` lookups, protecting against rate limits (50–500 req/min).
- **Fast In-Memory Reverse Routing:** Go's low memory overhead and contiguous slice performance make it ideal for an in-memory reverse Dijkstra / **RAPTOR** transit engine (e.g., `OneBusAway/go-gtfs` or a custom graph over TfL `stationIntervals` + GTFS/BODS later). Queries run in single-digit milliseconds.
- **Spatial Indexing & Boundary Joins:** Computing which outward postcodes (`E8`, `SW4`), London boroughs, and neighbourhoods fall inside a reachable polygon is cleaner and faster server-side than shipping large UK boundary GeoJSONs to every browser tab.
- **Simple Deployment:** A single Go binary can serve the API (and optionally embed/serve the built Vite static frontend) locally or on a cheap VPS/container.

### When Pure React Would Make Sense
If you strictly wanted zero backend processes for a personal v1 script, you could run a one-time generator to dump a static TfL rail graph JSON into `public/` and run reverse Dijkstra inside a Web Worker. However, adding buses (BODS/GTFS), street-network walking/cycling, or live TfL API proxying later will require a backend anyway—starting with **React + Go** avoids a rewrite.

---

## 2. The 3 Map Layers & Rendering Engine (No Custom Canvas Engine Needed)

Building a custom pan/zoom/Web Mercator canvas engine from scratch is unnecessary—and would mean re-implementing tile loading, HiDPI scaling, touch/wheel inertia, and label collision.

Instead, use **`react-map-gl/maplibre`** + **`maplibre-gl`** + **`deck.gl` (`@deck.gl/mapbox` `MapboxOverlay` in `interleaved: true` mode)**:

- **MapLibre GL JS** handles all **pan, zoom, pitch/tilt, touch gestures, and street vector tiles** (via free **OpenFreeMap** or **Protomaps** `.pmtiles`).
- **`deck.gl` (`MapboxOverlay` with `interleaved: true`)** shares MapLibre's WebGL context directly so overlays stay pixel-locked at 60fps during pan/zoom and can be slotted *between* basemap layers (`beforeId`—e.g., rendering time bands *under* street names and station labels so typography stays legible).

### How the 3 Layers Map Cleanly

| Layer | Responsibility | Tech / Layer Types |
| --- | --- | --- |
| **1. Base Map** | Streets, parks, Thames, place labels; pan/zoom/gestures | **MapLibre GL JS** + **OpenFreeMap** (muted Positron/light style so data colors pop) |
| **2. Growing Time Surface** | Stepped isochrone bands & smooth time-slider growth (`5m -> 60m`) | **deck.gl** `GeoJsonLayer` / `PolygonLayer` / `H3HexagonLayer` (or `Turf.js` / `d3-contour`), GPU-filtered by `travelTime <= sliderMinutes` for 60fps animation |
| **3. Routes, Stations & Data** | Transit corridors, station nodes colored by commute time, animated route pulses, hover cards | **deck.gl** `PathLayer`, `TripsLayer`, `ScatterplotLayer`, `TextLayer` + `react-map-gl` HTML overlays for crisp interactive popups |

---

## 3. Design Language & UI System

### Recommended: **Tailwind CSS + `shadcn/ui` (Radix UI Primitives)**

Map applications are **90% full-bleed viewport** with **floating HUD panels** (top search bar, collapsible "What to Search" drawer, bottom time scrubber).

- **Why Tailwind + `shadcn/ui` wins for map HUDs:**
  - Utility classes (`absolute`, `backdrop-blur`, `pointer-events-none`/`auto`, responsive drawers) make floating map overlays effortless compared to CSS-module suites like Mantine or MUI.
  - `shadcn/ui` copies accessible **Radix UI** components (Command `Cmd+K` station/postcode search, Sliders for the time scrubber, Popovers, Tabs, Badges) straight into your codebase so you own and tailor the styling without fighting `node_modules`.
- **Visual Direction ("London Cartographic HUD"):**
  - **Muted Basemap:** Light, low-contrast neutral streets/water so colored time bands and transit lines carry the visual hierarchy.
  - **Perceptual Isochrone Palette:** A clear, readable color gradient for time bands (e.g., emerald/teal for `0–20m`, amber for `20–40m`, coral/violet for `40–60m`) at subtle opacity (`0.20–0.35`).
  - **Authentic Transit Accents:** Reserve official TfL line colors solely for line pills/routes (Victoria light blue, Elizabeth purple, Jubilee grey, etc.) so users recognize lines instantly.
  - **Tabular Typography:** Use `tabular-nums` for travel times (`24 min`), fares (`£3.10`), and postcode coverage stats so numbers don't jitter when scrubbing the time slider.

---

## 4. Two-Stage Progressive Resolution (TfL Broad Search -> Google Targeted Drill-Down)

To stay well under Google Maps Platform's **10,000 free requests/month** cap while still getting accurate door-to-door estimates where it matters:

1. **Stage 1 — Broad Reverse Search (0 Google API calls):**
   - Uses our local Go **TfL reverse-routing engine** (`5–75 min` time slider, max changes, `+5m` walk buffer) to narrow all of London down to a handful of candidate stations/neighbourhoods for free.
2. **Stage 2 — Targeted High-Resolution Drill-Down (User-Triggered):**
   - The user selects/shortlists specific candidate stations (or enters an exact office address) to **increase resolution**—triggering Google **Places API (New)** / **Routes API** *only* for those shortlisted spots instead of fanning out across every node in the isochrone.
3. **SQLite Usage Ledger & Budget Guard (`backend/`):**
   - A local SQLite database tracks every outbound Google API request by `YYYY-MM` and SKU, enforcing a configurable monthly hard cap (e.g. `9,000 / 10,000`) and storing user shortlists + `place_id` / 30-day TTL coordinates in line with Google Maps Platform Service Specific Terms.

