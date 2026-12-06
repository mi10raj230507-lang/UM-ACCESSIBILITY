# Stage 8E (L3) Report: Live Navigation UI Integration

**Date:** 2026-12-05 · `npx tsc --noEmit`: PASS
**Validation:** `stage8e-live-navigation-validation.cjs` — **45/45 passed**

## Files changed

| File | Backup | Change |
|---|---|---|
| `App.tsx` | `.backup-data/App.tsx.stage8e-pre` | Live-navigation integration: state, session lifecycle, GPS wiring, live panel UI, resets |
| `src/services/navigationProgressService.ts` | (additive field only) | Added `distanceToNextInstructionMetres` display field to `NavigationProgress` (computed from existing along-route positions — no advancement-logic change) |

**Untouched**: routing algorithms/costs, Atlas/OSM datasets, classifications, tactile data, destination search, Stage 8C/8D service logic.

## Integration design

**State**: `navigationActive`, `liveProgress` (display mirror), `arrivalNotified` (one-time flag), plus refs holding the opaque L1/L2 service states (`progressStateRef`, `arrivalStateRef`) and a `navigationSessionRef` counter.

**Lifecycle**:
- `startLiveNavigation(route, destination)` — called on successful route calculation; initialises both services (L1 `startProgress`, L2 `startArrivalTracking` with entrance-node/coordinate destination); increments the session id.
- `stopLiveNavigation()` — nulls both service states (explicit L1 `resetProgress` / L2 `resetArrival` contracts), clears display state, invalidates in-flight GPS fixes. Called by: STOP button, panel close, destination selection, tactile-route activation.
- `processLiveNavigationFix(lat, lon, accuracy, session)` — ignores stale-session fixes, guards missing route/instructions, feeds both services, sets arrival notification once.

**GPS wiring — no duplicate subscriptions**: the *existing* `watchPositionAsync` callback now also calls `processLiveNavigationFix` (wrapped in try/catch so no GPS fix can crash the UI; coordinate validity checked before dispatch). `watchPositionAsync` appears exactly once in App.tsx (asserted).

**Live panel** (replaces the static DIRECTIONS list while navigating; static list remains when navigation is stopped): status row with GPS-reliability indicator (text, not colour-only: "⚠ GPS accuracy low — updates paused"), progress percentage, large current instruction, live distance to next action, next-instruction preview, remaining distance + estimated remaining time (from the L1 along-route progress — decreasing monotonically, verified), and a large 52-pt STOP button.

**Arrival interface**: one-time notification card — "◉ NEAR YOUR DESTINATION … Arrival is based on GPS proximity (within 20 m) and may not be the exact building entrance" — explicitly proximity-labelled, never claiming exact-entrance arrival. STOP button included on the arrival card.

**Accessibility**: `accessibilityRole="button"` + `accessibilityLabel="Stop navigation"` on both stop controls; labelled current-instruction text; labelled GPS-status text (announces low-accuracy state). Large text sizes (17 pt current instruction), no colour-only communication (GPS state conveyed in words).

## Validation results (45/45)

All 12 required scenarios: T1 both services initialised on start; T2 GPS fixes advance instructions through a full simulated walk (16 advancements to the final instruction; arrival confirmed; distance-to-next populated); T3 poor accuracy advances nothing in either service; T4 stop resets both to null; T5 new destination resets session (independent keys); T6 stale-session fixes ignored (session guard + route-key isolation); T7 arrival latched to a single notification; T8 proximity-based label verified in UI source; T9 remaining distance monotonically decreasing + ETA contract; T10 five malformed GPS fixes never crash; T11 map/search/route-display preserved; T12 exactly one `watchPositionAsync`, fixes from the same callback, start/reset wiring at all four lifecycle points, accessibility labels present.

Three initial failures were **test-script issues** (missing trailing readings at the destination vertex, a string variant, and a regex window 32 chars too small) — no production fixes needed beyond the additive display field.

## Regressions — all green

`tsc --noEmit` PASS · Stage 8C **42/42** · Stage 8D **51/51** · Stage 7B.1 **72/72** · navigation implementation **54/54** · bug-fix suite **22/22** · routing (288.62 m, stairs blocked), instructions (18), tactile (24/157) all unchanged.

## Limitations

- GPS is `Balanced` accuracy (not upgraded to High while navigating — the design doc's watcher upgrade was deferred to keep the change minimal; low-accuracy readings are already handled by the L1/L2 reliability gates).
- The panel lives inside the existing bottom panel (not a full-screen navigation mode); the map remains co-visible as required.
- Demo-location mode cannot drive live navigation (demo coordinates don't flow through the GPS watcher) — live navigation requires real GPS, by design.
- The remaining-ETA is computed from the L1 along-route progress with the documented 1.2 m/s assumption.
- No voice, haptics, or off-route rerouting (L4–L6, not in this stage).

**Stopping after Stage 8E** — no voice guidance or haptics begun.
