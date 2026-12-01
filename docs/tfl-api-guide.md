# TfL Unified API Guide (for London Mapper)

The official TfL documentation can feel sprawling because it mixes Tube, buses, roads, Santander Cycles, air quality, and live arrivals into one big Swagger spec. This guide filters it down to **only the concepts and endpoints useful for reverse commute mapping**.

- **Base URL:** `https://api.tfl.gov.uk`
- **Cost:** Free under TfL Open Data terms.
- **Auth (`app_key`):**
  - Anonymous requests work out of the box (up to **50 requests/min**).
  - Registering on the [TfL API Portal](https://api-portal.tfl.gov.uk/) gives you an `app_key` (passed as `?app_key=YOUR_KEY` or an `app_key` header), raising the limit to **500 requests/min**.

---

## 1. Core Concepts in TfL's Data Model

Before calling endpoints, three TfL concepts make the entire API click:

1. **Modes (`modeName`):** Strings identifying transport types. From `/Journey/Meta/Modes`, the key modes for us are:
   - Rail/Rapid Transit: `tube`, `elizabeth-line`, `overground`, `dlr`, `tram`, `national-rail`
   - Surface & Water: `bus`, `river-bus`, `cable-car`
   - Active Travel (useful later for "all methods"): `walking`, `cycle`, `cycle-hire`
2. **StopPoints & NaPTAN IDs (`naptanId`):** Every station, platform, or bus stop has a unique NaPTAN ID (e.g., `940GZZLUVIC` for Victoria Underground Station).
   - **Important gotcha — Hubs & `topMostParentId`:** Large interchanges (like King's Cross St. Pancras, Waterloo, or Stratford) have a parent hub ID (`topMostParentId`, often `HUB...`) with separate child `naptanId`s for Tube, National Rail, Elizabeth line, or bus stops. Joining on `topMostParentId` is how you know two services connect at the same station complex.
3. **Line IDs (`id`):** Lowercase identifiers such as `victoria`, `jubilee`, `elizabeth`, `dlr`, `windrush` / `mildmay` (Overground lines), or bus route numbers like `24`.

---

## 2. The 4 Endpoint Families Useful to Us

### A. Building the Transit Network Graph (Offline / Cached)

Instead of hammering the Journey Planner for hundreds of A-to-B combinations, you can build an entire **London rail/Tube/DLR/Overground/Elizabeth line schedule graph** using static structural & timetable endpoints:

1. **`GET /Line/Mode/{modes}`**
   - Lists all lines for the given modes (e.g., `/Line/Mode/tube,dlr,elizabeth-line,overground`).
2. **`GET /Line/{id}/Route/Sequence/{direction}`** (`outbound`, `inbound`, or `all`)
   - Returns `orderedLineRoutes` and `stopPointSequences`—the exact ordered stations and branches for a line.
3. **`GET /Line/{id}/Timetable/{fromStopPointId}?direction=outbound`** *(Hidden gem!)*
   - **Why this is huge:** In **one** API call from a line's origin stop (with `?direction=outbound` or `inbound` to avoid a `disambiguation` payload), TfL returns:
     - `stations[]`: Every station on the line with `id`, `stationId`, `topMostParentId`, `name`, `lat`, `lon`, `zone` (fare zone!), `modes`, and `lines[]` (intersecting lines at that station).
     - `timetable.routes[].stationIntervals[]`: Exact **cumulative travel time in minutes** (`timeToArrival`) from `fromStopPointId` to every downstream `stopId` on each branch/pattern (`id`).
     - `timetable.routes[].schedules[]`: Departure times (`knownJourneys` with `hour`, `minute`, `intervalId`, and `periods`) broken down by day type (e.g. Mon–Thu, Friday, Saturday, Sunday).
   - **What this enables:** With a handful of cached calls across TfL lines, we can construct a directed, time-aware transit graph locally and run **reverse shortest-path / RAPTOR scans** in milliseconds for any arrival time—powering smooth **time-growth slider animations** with zero runtime rate-limit pressure.

*(Note: For `national-rail` or full `bus` timetables, TfL's `/Line/{id}/Timetable` either doesn't cover all non-TfL National Rail operators or would require thousands of bus route calls—that's where **BODS / national GTFS** feeds complement TfL.)*

---

### B. Discovering Stations, Locations & Fare Zones

4. **`GET /StopPoint/Mode/{modes}`**
   - Returns all stop points for given modes (great for seeding a station directory with coordinates and lines).
5. **`GET /StopPoint?lat={lat}&lon={lon}&radius={metres}&modes={modes}`**
   - Finds all stops within `radius` metres of a coordinate (e.g., finding stations near a user's clicked destination pin).
6. **`GET /StopPoint/{id}`** and **`GET /StopPoint/Search/{query}`**
   - Resolves a station name to its NaPTAN ID / `topMostParentId`, and exposes metadata like **Fare Zone** (inside `additionalProperties` where `key` is `"Zone"` or `"FareZone"`).

---

### C. Point-to-Point Verification, Exact Routes & Cycling/Walking (`/Journey`)

7. **`GET /Journey/JourneyResults/{from}/to/{to}`**
   - **Accepted `{from}` / `{to}` formats:** NaPTAN IDs (`940GZZLUVIC`), `lat,lon` coordinates (`51.5033,-0.1195`), or UK postcodes. *(Avoid ambiguous place names or TfL returns a `FromLocationDisambiguation` / `ToLocationDisambiguation` prompt instead of routes.)*
   - **Key query parameters for reverse commute mapping:**
     - `timeIs=Arriving` + `date=YYYYMMDD` + `time=HHMM`: Calculates routes that **arrive by** the target time at `{to}` (essential for morning inbound accuracy).
     - `mode=tube,elizabeth-line,overground,dlr,national-rail,bus,walking`: Restricts allowed modes. Also supports `cycle` and `cycle-hire`!
     - `maxWalkingMinutes=15`: Caps walking leg durations.
   - **Useful response fields (`journeys[]`):**
     - `duration`: Total journey time in minutes.
     - `startDateTime`, `arrivalDateTime`: Exact departure/arrival timestamps.
     - `fare.totalCost` (and peak/off-peak breakdown in pence, e.g., `300` = £3.00).
     - `legs[]`: Step-by-step legs with `duration`, `mode.id`, `departurePoint`, `arrivalPoint`, `routeOptions` (line name/direction), `disruptions`, and `path.lineString` (coordinates you can draw directly on MapLibre!).
   - **Best role in London Mapper:** Use this **on-demand** when a user clicks a candidate station, neighbourhood, or flat pin to verify exact door-to-door steps, fare, and cycling time—not to brute-force hundreds of grid points on every slider drag.

---

### D. Live Status & Disruptions (Nice-to-Have Overlay)

8. **`GET /Line/Mode/{modes}/Status`**
   - Fetches current service status (`Good Service`, `Minor Delays`, `Severe Delays`, `Part Suspended`) so the UI can warn if a corridor is currently disrupted.

---

## 3. Recommended Strategy for London Mapper

| Task | Best Tool / Endpoint | Why |
| --- | --- | --- |
| **Seed London stations, coords, lines, fare zones** | `/StopPoint/Mode/...` + `/Line/{id}/Timetable/...` | Fast, cacheable once (or refreshed weekly) |
| **Compute reverse reachability & animate growing time** | Local graph built from `stationIntervals` + `schedules` (later GTFS/BODS for bus/National Rail) | Instant (`<100ms`), no API rate-limit bottleneck |
| **Resolve user's destination pin to nearby stations** | `/StopPoint?lat=...&lon=...&radius=...` | Accurate hub/station snapping |
| **Inspect exact route, fare, & cycle time for a clicked spot** | `/Journey/JourneyResults/{from}/to/{to}?timeIs=Arriving...` | Authoritative door-to-door itinerary + `path.lineString` |
