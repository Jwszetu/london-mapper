# Concept, User Flows & Ideas

## 1. The Problem

When looking for a flat in London, property sites ask **where** you want to search (a postcode, borough, or station + radius). Most renters actually think in terms of **time**, not distance:

- *"I want to be within 35 minutes door-to-door of King's Cross / Moorgate / Canary Wharf."*
- *"Which neighbourhoods open up if I stretch from 30 minutes to 45 minutes?"*
- *"I'd rather live further out on a fast rail/Elizabeth line link than closer in with two slow bus/Tube changes."*

Because London's transport network is non-uniform (fast express lines, slow interchanges, river crossings, Thameslink/Overground corridors), a circular distance radius around a destination is misleading. You need a **time-based reverse radius** (an **isochrone map**).

## 2. Why "Reverse" Calculation Matters

Public transport is **directional** and **schedule-dependent**:

- Travelling **into** central London at 08:30 AM is not always symmetric with travelling **out** at 08:30 AM (different frequencies, one-way bus loops, peak express patterns, interchange wait penalties).
- "Reverse calculation" means solving: **Given destination $D$, arrival window $T_{\text{arrive}}$, and max duration $\Delta t$, find all starting locations $O$ such that $\text{travel\_time}(O \to D) \le \Delta t$.**
- Including **last-mile walking** (home $\to$ station) and **first/last-mile from destination station $\to$ door** makes the estimate realistic for actual apartment hunting, not just station-to-station platform times.

## 3. Core User Flow (MVP Vision)

1. **Set Destination**
   - Search by London postcode, street address, station name, or drop a pin on the map.
2. **Set Constraints**
   - Max commute time (slider, e.g. 10 to 90 minutes).
   - Mode focus for v1: **Public Transport** (with walking to/from stops).
   - Optional filters: max walking time to station (e.g. 10–15 min), max number of interchanges (0 = direct only, 1, 2+), peak weekday vs. off-peak/weekend, or "avoid buses / rail-only".
3. **Explore the Growing Time Map**
   - **Time Scrubber / Play Animation:** Drag a slider from `5 min` up to `60+ min` (or press Play) and watch the reachable area **grow outward** along Tube/rail corridors and around stations.
   - **Isochrone Bands:** Color-coded bands (e.g. 0–15m, 15–30m, 30–45m, 45–60m) with smooth transparency so street names and parks stay readable underneath.
   - **Station Nodes:** Stations colored/sized by exact door-to-door time; hovering or clicking a station shows the exact route breakdown (walk + line(s) + changes + TfL fare zone).
4. **Extract "What to Search" (Apartment Hunting Panel)**
   - A side panel listing everything inside the selected time boundary, grouped cleanly for copying into property search tools:
     - **Stations** sorted by commute time (with line badges & Zone 1–6 tag).
     - **Outward Postcodes** (e.g. `E8`, `N1`, `SE5`) with % of postcode area covered.
     - **Neighbourhoods / Boroughs** (e.g. *Stoke Newington, Dalston, Peckham*).
     - One-click copy or export (CSV / Markdown / quick links).

## 4. Idea Backlog (Future & Nice-to-Haves)

### Multi-Modal & "All Methods" Expansion
- **Cycling / Santander Cycles / E-bike:** Dock-to-dock or personal bike isochrones (OSRM / Valhalla / CycleStreets) and **Bike + Train** hybrid commutes.
- **Walking-only** & **Driving / Taxi** comparisons (e.g. toggle between modes or overlay them).
- **Combined "Fastest of Any Mode"** view: e.g., within 20 min walking/cycling close in, plus 20–45 min by rail further out.

### Multi-Destination ("Commute Overlap")
- Put in **two locations** (e.g., two partners' offices, or office + gym/university/friends) with independent or shared time budgets and highlight the **intersection**—the sweet-spot neighbourhoods for both people.

### Apartment-Hunter Quality-of-Life Overlays
- **TfL Fare Zone overlay** (Zone 1–9 boundaries) & estimated monthly Travelcard cost per area.
- **Night Tube / Night Bus** reachability toggle (important for late evenings/weekends).
- **Green space / Parks / Thames / Canal** visual emphasis on the map.
- **Average rent heatmap** or external search deep-links (e.g., pre-filled Rightmove / Zoopla / OpenRent / SpareRoom search URLs for a selected station or postcode).
- **CSV / Listing Overlay:** Import a CSV of shortlisted flats (e.g., from a spreadsheet or companion scraper) and plot them directly onto the isochrone map with door-to-door transit & cycle times.
- **Save & compare** shortlisted destinations/neighbourhoods.
