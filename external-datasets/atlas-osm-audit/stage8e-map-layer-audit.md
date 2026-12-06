# Stage 8E Map Layer Audit (READ-ONLY)

**Date:** 2026-12-05 · No production files modified.
**Data:** `stage8e-map-layer-audit.json` (machine-readable layer inventory)

## Complete layer inventory

| # | Layer | Component | Dataset | Colour / width | Default | Necessary for navigation? |
|---|---|---|---|---|---|---|
| 1 | **OSM campus path network** | 413 Polylines | `umPaths.json` via pathService | **HSL rainbow (up to 40 colours), width 5**; grey `#D9DDE3` width 2 when route active | **ON** | No |
| 2 | Campus boundary | 5 Polylines | `umCampusBoundary.json` | grey `#7A8AA0` dashed, width 1.5 | ON | No |
| 3 | Atlas walking network | ~1,848 Polylines | `umGraph.json` (Stage 1) | violet `#7C3AED`, width 2.5 | OFF | No |
| 4 | Atlas building footprints | 742 Polygons | `umBuildings.json` (Stage 2) | amber fill/stroke | OFF | No |
| 5 | Tactile survey | 24 Polylines | `umTactileSurveyDraft.json` | cyan `#22D3EE`, width 4/6 | OFF | No |
| 6 | Nearest tactile marker | 1 Marker | tactile state | cyan pin | on lookup | No |
| 7 | Demo location marker | 1 Marker | demo state | blue pin | demo mode | No (test feature) |
| 8 | Destination marker | 1 Marker | selectedDestination | red pin | on selection | **Yes** |
| 9 | **Active route** | 1 Polyline | Atlas routing | blue `#1769FF`, width 6, zIndex 5 | on route | **Yes** |
| 10 | Route start marker | 1 Marker | route + activeCoordinates | blue pin | on route | **Yes** |

## Why the map is still colourful and cluttered

### 1. The default (app-open) view is a 40-colour rainbow — the dimming only exists while a route is active
The OSM path network (`campusPaths.map` at App.tsx:~968) renders **413 polylines at width 5 in up to 40 HSL component colours** whenever no route is active (`isDimmed = routeIsActive || …` — App.tsx:~780). The rainbow was built for the path-inspection/debugging feature (tap a path → highlight its connected component). This is **the dominant source of colourfulness**: a user opening the app sees the full rainbow, not the neutral target state. The neutral grey only appears *after* a route is calculated.

### 2. Duplicate geometry: OSM network ≡ Atlas walking network
Stage 6B measured that the 413 OSM ways are **exactly the same geometry** as the Atlas walking edges (0 unmatched ways in the audited corridors; all matched to Atlas nodes). The Stage-1 Atlas walking-network toggle therefore re-renders the **same physical walkways** in violet over the OSM layer's rendering — two parallel line sets for one feature when toggled on. (Both are OFF-by-default toggles today, so this only appears when a user enables both.)

### 3. The grey mesh persists under the route at full density
With a route active, the OSM network correctly dims — but all 413 polylines still render (grey, width 2), under and alongside the route line. The route is prominent (width 6, zIndex 5), but the underlying 413-line mesh remains a dense background layer rather than a simplified context.

### 4. Unnecessary overlays always present
- The campus boundary (5 dashed rings) renders **unconditionally** — context, not navigation.
- In demo mode, the **demo-location marker and the route-start marker are both blue pins at identical coordinates** — duplicate markers.

### 5. Colour families when toggles are enabled
Amber buildings + violet walkways + cyan tactile add three more colour families — all correctly optional, but co-enabled they produce the "multiple overlapping layers" impression.

## Proposed target vs current state

| Target | Current | Gap |
|---|---|---|
| Neutral base map | Rainbow 413-line network by default | Dimming exists but only post-route |
| Minimal building/road detail | No buildings by default (OK); roads not rendered (OK) | Boundary rings unnecessary |
| One highlighted route | ✅ single blue width-6 line | Met |
| Current location marker | ✅ (blue) | Duplicated by demo marker |
| Destination marker | ✅ (red) | Met |
| A11y/tactile optional + hidden | ✅ all three OFF by default | Met |

## Recommendation (specific)

1. **Hide the OSM path network by default** — make the rainbow network an opt-in toggle (e.g. "Path inspector"), and render a *neutral* low-opacity grey network (or nothing) until a route is drawn. This single change converts the default view to the neutral target. The path-inspection feature is preserved behind its toggle.
2. **Simplify the network under an active route** — when a route is active, render only route-adjacent path context (e.g. paths within ~50 m of the route) instead of all 413, further decluttering while keeping walkway context.
3. **Hide the campus boundary** by default (keep as part of an optional overlay or the path-inspector toggle) — 5 dashed rings are context, not navigation.
4. **Merge the demo marker with the route-start marker** — suppress the demo-location pin when a route is active (the start marker already communicates the origin).
5. **Retain as-is**: the single route line, start/destination markers, and all three optional accessibility layers (correctly OFF by default — the tactile survey data and toggles are untouched).
6. **Resolve the duplicate-geometry pair**: since the OSM network and Atlas walking network are the same walkways, keep only ONE as the visible path layer (the Atlas network is the routing graph's own geometry and the natural choice; the OSM layer's value is its tag-rich tap-inspection, which can remain the opt-in inspector). This avoids ever rendering both.

None of these require routing, dataset, or accessibility changes — they are render-condition and toggle-default adjustments in App.tsx only.
