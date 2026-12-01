# Open Questions & Roadmap

Before writing code, here are the key questions to align on, followed by a suggested phased approach.

## 1. Open Questions to Decide Together

1. **V1 Scope — Rail/Tube/DLR/Overground First, or Buses Too?**
   - *Rail-first* (~400–500 London stations) is dramatically simpler, faster to prototype, and aligns closely with how people search apartments ("near Station X"), while *full bus + rail* requires a full GTFS/TransXChange timetable router (like OTP/RAPTOR) because London has ~19,000 bus stops.
2. **Schedule Accuracy vs. Heuristic Prototype**
   - Do we want true **time-of-day timetable routing** (e.g., "Arrive at Bank by 09:00 on Tuesday") from day one, or start with a **typical peak-time graph** and layer schedule-exact routing next?
3. **Architecture & Tech Stack Preference**
   - Frontend: TypeScript/React (or Svelte/Vite) + MapLibre GL JS?
   - Backend / Pre-processing: Python (great for geospatial `shapely`/`geopandas`, GTFS, `r5py`, and TfL scripts) vs. Node/TypeScript vs. Rust/Go?
   - Local-first desktop/web app vs. hosted public web app?
4. **Walking Reachability Model**
   - Simple walking radius/speed around stations for v1 (fast, easy), or true street-network walking polygons (accounts for Thames bridges, railway barriers, parks)?
5. **"What to Search" Output Format**
   - Which property sites do you primarily use (Rightmove, Zoopla, SpareRoom, OpenRent), and what search inputs help you most (station list, postcode districts, neighbourhood names, drawn map boundary export)?

---

## 2. Suggested Phased Roadmap

### Phase 0: Discovery & Documentation *(Current Phase)*
- Capture requirements, user flows, and ideas.
- Inspect sample responses from TfL Unified API and verify London GTFS/NaPTAN/boundary datasets.
- Decide on v1 routing strategy and tech stack.

### Phase 1: Proof-of-Concept Isochrone Engine & Map
- Spin up a free MapLibre + OpenFreeMap London basemap.
- Load London stations + walking catchments and compute reverse travel times to a chosen destination.
- Render interactive **growing time bands** (time slider + play animation).

### Phase 2: Actionable Apartment-Search Assistant
- Overlay London outward postcodes (`E1`, `SW4`, etc.), boroughs, and neighbourhoods.
- Build the side panel listing reachable stations, postcodes, and areas with filter controls (max time, max walk, max changes, TfL zones).
- Integrate on-demand **TfL Unified API** lookups for route details and live status.

### Phase 3: Multi-Modal & Advanced Features
- Add **Bus network** and **street-network walking** (e.g. OSM + GTFS/RAPTOR or OTP).
- Add **Cycling / Bike+Rail / Walking / Driving** modes ("all methods").
- Add **two-destination overlap** (commute intersection) and search export tools.
