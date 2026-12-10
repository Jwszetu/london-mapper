# London Mapper — Design Language (`Swiss Transit · Roundel & Rail`)

This document is the canonical design specification for London Mapper's UI and map overlays. Every token defined here is implemented in [`frontend/src/index.css`](../frontend/src/index.css) via Tailwind v4 `@theme` and must be referenced semantically rather than hardcoding raw color or radius utilities.

---

## 1. Guiding Principles

1. **Map-first restraint:** The London basemap, 12 TfL line colors, and commute isochrone bands already carry dense chromatic information. UI chrome stays crisp, quiet, and optical white so the map remains legible.
2. **One brand accent across all modes:** Rentals and Short Stays share the exact same primary accent (`Underground Blue`). Switching accommodation mode changes data and filters, never the application's color identity.
3. **Roundel & Rail geometry:** Docked chrome and panels use crisp architectural corners (`10px` panels, `8px` controls), while floating map markers use pure circular clusters and stadium-pill pins — visually separating interactive map objects from application chrome.
4. **Linked tokens, zero drift:** Surfaces, borders, typography ink, accent, semantic signals, radii, and shadows come from `@theme` tokens in `frontend/src/index.css`.

---

## 2. Color System (`@theme` Tokens)

### Neutrals (Chrome & Structure)

| Token | Value | Tailwind utility | Usage |
|-------|-------|------------------|-------|
| `--color-canvas` | `#F3F5F8` | `bg-canvas` | Page backdrop, secondary panel fills |
| `--color-surface` | `#FFFFFF` | `bg-surface` | Top bar, sidebars, cards, modals, popovers, pins |
| `--color-surface-subtle` | `#E9EEF4` | `bg-surface-subtle` | Segmented control tracks, input fills, subtle pills |
| `--color-line` | `#D5DCE4` | `border-line` | Standard `1px` structural borders & dividers |
| `--color-line-strong` | `#9AA7B8` | `border-line-strong` | Hover borders, map pin borders, emphasis dividers |
| `--color-ink` | `#0F172A` | `text-ink` | Primary headings, prices, active labels |
| `--color-ink-muted` | `#475569` | `text-ink-muted` | Secondary metadata, inactive tab labels |
| `--color-ink-subtle` | `#64748B` | `text-ink-subtle` | Captions, placeholders, icon defaults |

### Primary Accent (`Underground Blue`)

| Token | Value | Tailwind utility | Usage |
|-------|-------|------------------|-------|
| `--color-accent` | `#003688` | `bg-accent` / `text-accent` | Primary buttons, active mode/filter toggles, sliders, clusters, destination dot |
| `--color-accent-hover` | `#00296B` | `hover:bg-accent-hover` | Hover state for primary accent buttons & clusters |
| `--color-accent-soft` | `#E6EEFA` | `bg-accent-soft` | Active popover triggers, selected card tint, checked filter pills |
| `--color-accent-border` | `#99B5E0` | `border-accent-border` | Borders on `bg-accent-soft` surfaces |
| `--color-accent-ink` | `#FFFFFF` | `text-accent-ink` | Text/icons placed on `bg-accent` |

### Semantic Signals (Strictly Reserved)

| Token | Value | Tailwind utility | Meaning |
|-------|-------|------------------|---------|
| `--color-signal-new` | `#047857` | `bg-signal-new` / `text-signal-new` | New listings (2px inset border on resting pins; `New` badge in hover card & list), price drops, live health |
| `--color-signal-new-soft` | `#D1FAE5` | `bg-signal-new-soft` | Soft tint for positive badges |
| `--color-signal-saved` | `#DC2626` | `bg-signal-saved` / `text-signal-saved` | Default saved/shortlist heart indicator & destructive confirmations |
| `--color-signal-warn` | `#D97706` | `bg-signal-warn` / `text-signal-warn` | Inspected station highlight, caution states, ratings stars |

### Harmonised Isochrone Band Ramp (`frontend/src/utils/isochroneBands.ts`)

Isochrone rings use a calibrated, non-additive 8-step ramp tuned to stay distinct beneath TfL lines and Underground Blue clusters:

- `0–10m` Deep Pine Teal (`#00665E`)
- `10–20m` Sage Emerald (`#2B8A6E`)
- `20–30m` Ochre Amber (`#D98A1C`)
- `30–40m` Terracotta (`#CC5233`)
- `40–50m` Crimson Rose (`#B83B5E`)
- `50–60m` Slate Violet (`#5C4B99`)
- `60–70m` Deep Indigo (`#3F5199`)
- `70+m` Cool Slate (`#5D6D7E`)

---

## 3. Shape & Geometry (`Roundel & Rail`)

| Surface Type | Token | Radius | Border / Shadow |
|--------------|-------|--------|-----------------|
| Panels, sidebars, cards, modals, popovers | `--radius-panel` | `10px` (`rounded-panel`) | `1px solid var(--color-line)` + tier shadow |
| Buttons, inputs, segmented controls, filter chips, selects | `--radius-control` | `8px` (`rounded-control`) | `1px solid var(--color-line)` |
| Resting price pins, clusters, status/count pills | `--radius-pin` | `999px` (`rounded-pin`) | `1px` border (`2px` white ring on clusters) |

### Map Marker Behaviour

- **Clusters:** Pure circular `bg-accent` (`#003688`) badges with a crisp `2px` white border (`h-8` / `h-9` / `h-10` by count), **only formed for 10+ listings** (pockets under 10 always split into individual price pins). The full matched set is clustered, so a badge's count never grows as you zoom in. Shows the count in tabular numerals and a rose dot if any listing inside is saved.
- **Resting price pins:** Stadium pills (`rounded-pin`) on optical white (`bg-surface`) with a commute-band color dot, tabular price, optional `↓` price-drop mark, and a `2px` inset `signal-new` border for new listings (no `New` text chip on the resting pin).
- **Pointed pin:** Hover and list preview draw a ring on the resting pill and leave its size unchanged, so neighbouring pins stay clickable. The ring uses the saved-group color, or Underground Blue when the listing is unsaved. The listing open in the modal keeps a slightly heavier ring. Keyboard focus uses a separate accent outline. Press scales the pill down slightly, and that motion is skipped under `prefers-reduced-motion`. Click opens the listing modal.

---

## 4. Elevation Tiers

| Tier | Token | Usage |
|------|-------|-------|
| Docked | `--shadow-surface` | Top commute bar, docked sidebars, inline cards |
| Floating | `--shadow-floating` | Collapsed sidebar toggles, map zoom buttons, map legend, status pills, pins & clusters |
| Overlay | `--shadow-popover` | Header popovers, autocomplete menus, modals |

---

## 5. Typography

- **UI sans:** System sans (`system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`) for crisp native rendering.
- **Numeric data:** Always apply `tabular-nums` (and `font-mono` for compact prices, times, counts, and postcodes) so values never jitter during pan/zoom or slider scrubbing.
- **Hierarchy:** Tight section labels (`11px`, `font-semibold`, `text-ink-muted`), body/controls (`12px`–`13px`, `text-ink`), emphasis values (`13px`–`15px`, `font-bold`).

---

## 6. Guardrails for New Features

- **Do** use `@theme` semantic utilities (`bg-surface`, `border-line`, `text-ink`, `bg-accent`, `rounded-panel`, `rounded-control`).
- **Do not** introduce mode-specific accent colors (e.g. indigo for Short Stays vs teal for Rentals).
- **Do not** invent new border radii (`rounded-2xl`, `rounded-md`) or ad-hoc translucent surfaces (`bg-white/96`) where `rounded-panel`, `rounded-control`, `rounded-pin`, and `bg-surface` apply.
- **Do not** add raw `teal-*` or `indigo-*` classes for generic UI controls; reserve extra hues strictly for map data layers or user-chosen saved-group swatches.
