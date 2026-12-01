# London Mapper — Reverse Commute & Isochrone Explorer

A reverse-mapping application for **London apartment hunting** (and later, general commute exploration).

Instead of asking *"How long does it take to get from flat A to work B?"*, you enter a **target destination** (office, campus, landmark) and a **maximum travel time** (e.g. 35 minutes), and the app works backward to show **everywhere you can live** within that commute budget—highlighting the **stations, postcodes, and neighbourhoods** you should actually type into property portals.

> **Status:** Early ideation & documentation phase. No application code yet.

## Core Concept

1. **Destination + Time Budget Input** — Pick a destination in London (postcode, address, station, or map pin) and a target commute time (e.g. 15–60+ minutes, optionally "Arrive by 09:00 on a weekday").
2. **Reverse Travel-Time Calculation** — Calculate *inbound* travel times (`Origin -> Destination`) across transport modes, starting with **London public transport** (Tube, Overground, Elizabeth line, DLR, National Rail, Bus + walking) and designed to expand later to cycling, walking, and driving.
3. **Growing Time Visualization** — A free, interactive map UI that visually shows reachability expanding outward as time increases (stepped isochrone rings, animated time scrubber, station travel-time markers).
4. **Actionable Search Targets** — Convert the map polygon into a clean list of **stations, outward postcodes (e.g., `E1`, `SE15`, `N16`), boroughs, and neighbourhood names** so you know exactly what to search on Rightmove, Zoopla, SpareRoom, or OpenRent.

## Documentation Index

- [Concept, User Flows & Ideas](docs/concept-and-ideas.md) — Problem framing, user experience, core and future feature ideas.
- [Stack, Map Layers & Design Decisions](docs/stack-and-design-decisions.md) — React + Go architecture, MapLibre + deck.gl interleaved layers, and Tailwind/shadcn UI direction.
- [API & Data Contracts](docs/api-contract.md) — Shared TypeScript/Go interfaces for stations, Tube lines, and reverse isochrone queries.
- [TfL Unified API Guide](docs/tfl-api-guide.md) — Practical breakdown of TfL API concepts, key endpoints, gotchas, and how to use them for reverse mapping.
- [Architecture & Data Sources](docs/architecture-and-data.md) — Free map stack, TfL Unified API vs. reverse-routing engines, London boundary/postcode datasets, and isochrone rendering options.
- [Reference Projects & Takeaways](docs/reference-projects.md) — Lessons and integration ideas from related London room-finding tools (`spareroom-scraper`, `find-room-in-london`).
- [Open Questions & Roadmap](docs/open-questions-and-roadmap.md) — Key decisions to make before starting implementation, plus phased milestones.
