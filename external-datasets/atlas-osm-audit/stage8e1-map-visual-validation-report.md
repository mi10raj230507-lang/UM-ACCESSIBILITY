# Stage 8E-1 Report: Map Visual Simplification

**Date:** 2026-12-05 · `npx tsc --noEmit`: PASS
**Validation:** `stage8e1-map-visual-validation.cjs` — **31/31 passed**

## Files changed

**One file**: `App.tsx` (backup: `.backup-data/App.tsx.stage8e1-pre`). No services, datasets, routing, classifications, or tactile data touched.

## Changes implemented

### 1. Default map appearance
- **OSM rainbow network hidden by default**: the 413-polyline `campusPaths.map` render is now gated behind a new `showPathInspector` state (default `false`). The default view is the clean base map + GPS.
- **Campus boundary hidden by default**: the 5 dashed rings are gated behind `showCampusBoundary` (default `false`).
- Atlas walking/buildings and tactile paving were already OFF by default — unchanged.

### 2. OSM path inspector (preserved, opt-in)
- New **"Path inspector" toggle** (clearly labelled, with `accessibilityRole`/`accessibilityLabel`), red-styled to signal its debugging nature.
- When enabled: full rainbow component colours + **tap-to-inspect preserved** (the `onPress` path-selection logic is inside the gated block, unchanged).
- Dataset and rendering logic fully retained — only the render condition changed.

### 3. Campus boundary toggle
- New **"Campus boundary" toggle** (grey-styled), opt-in context layer.

### 4. Active navigation
- **One blue route polyline, width 6** (unchanged; verified no other polyline renders at width ≥ 5 by default).
- Current-location and destination markers retained.
- **Duplicate markers suppressed**: the demo-location marker now renders only when `route === null` — during a route, the route-start marker is the single origin pin (comment documents the rationale).
- **No simultaneous Atlas + OSM walkway geometry**: both are independent opt-in toggles (OFF by default), and the audit's recommendation to avoid co-enabling is satisfied by their defaults; no geometry was deleted.

### 5. Legend updated
- "Grey base: campus path network (path inspector)"; boundary marked optional; the rainbow hint now describes the inspector as optional.

## Validation: 31/31

All 10 required areas: (1) no rainbow network by default; (2) no boundary rings by default; (3) inspector toggle + tap-to-inspect + dataset/logic retained; (4) tactile overlay + toggle + find-nearest intact; (5) Atlas overlays + toggles intact; (6) exactly one highlighted route line, no other wide polylines; (7) demo marker suppressed during routes, start marker present; (8) destination search unchanged; (9) GPS watcher unchanged (single subscription, live-nav wiring intact); (10) compiled service regressions: routing 288.62 m, stairs blocked, FSKTM route + 18 instructions, 735+ destinations, 5×/3× cost split, provenance fields, 24 tactile paths / 157 coordinates.

## Full regression battery

`tsc --noEmit` PASS · Stage 8C **42/42** · Stage 8D **51/51** · Stage 8E **45/45** · Stage 7B.1 **72/72**.

## Result

The default app-open view is now: neutral base map, GPS location, search panel — no rainbow mesh, no boundary rings. During navigation: one bold blue route, start + destination markers, dimmed-underlay only if the user opts into the inspector. All accessibility features (tactile survey, Atlas overlays) remain available behind their toggles with defaults OFF.

Stopping after this stage — no further live-navigation integration.
