# Stage 8G-2 Report: Demo Navigation Simulation for Camera Testing

**Date:** 2026-12-06 · `npx tsc --noEmit`: PASS
**Validation:** `stage8g2-validation.cjs` — **43/43 passed**

## Files changed

| File | Backup | Change |
|---|---|---|
| `src/services/demoSimulationService.ts` | (NEW) | Simulation engine (pure logic, unit-testable) |
| `App.tsx` | `.backup-data/App.tsx.stage8g2-pre` | Sim controls UI, timer loop, GPS gate, lifecycle hooks |

No routing, datasets, classifications, tactile, progress/arrival/camera/voice logic modified — the simulation *feeds* the existing pipeline.

## Audit findings (before implementation)

Demo Location was a *static* coordinate: `activeCoordinates` returned UM_DEMO_LOCATION, but the GPS watcher fed only real fixes — live navigation could not run in demo mode (documented 8E limitation). The watcher, `processLiveNavigationFix`, and `processCameraUpdate` were all single-fix pipeline entry points, ideal for synthetic fix injection.

## Simulation design

**[demoSimulationService.ts](/C:/Users/Darren%20Loh/um-access-mobile/src/services/demoSimulationService.ts)** — pure state machine over the route geometry:
- **Movement**: interpolated along the route polyline (position lies exactly on the route at `distanceCovered`); uses the route's authoritative edge lengths for cumulative distance. **No jumps** — verified max step 1.21 m at 1.2 m/s ticks.
- **Heading**: from the direction of the current segment, with a 5 m look-ahead into the next segment so the camera turns *into* corners naturally (verified: 24 distinct heading buckets across the route; heading differs by 269° between route sections).
- **Speed**: default **1.2 m/s** (the documented walking-speed assumption); UI cycles 0.8/1.2/2.0/3.5 m/s.
- **Destination**: finishes exactly at route length, `running=false`, no further fixes — arrival triggers through the existing L2 pipeline from the final fixes (verified).

## Integration

- **Timer**: 1-second `setInterval` in `runSimulationTick` (no GPS watcher involvement — still exactly one `watchPositionAsync`). Each tick: `advanceSimulation` → synthetic fix → the **existing** `processLiveNavigationFix` + `processCameraUpdate` (try/catch-wrapped). No duplicated navigation logic — instructions, arrival, camera, voice, remaining distance, ETA all run from the real pipeline.
- **Real-GPS gate**: while `simulationActive`, the real watcher's callback returns early — real fixes can never overwrite simulated coordinates.
- **Lifecycle**: START begins at route start; Pause keeps position; Resume continues; Reset re-creates state; the timer is cleared on finish/stop/reset; `stopLiveNavigation` (STOP/destination change/panel close) and the demo-mode toggle both call `stopDemoSimulation`.
- **UI**: a DEMO SIMULATION card (visible only in demo mode with an active route) — amber, clearly labelled "**⚠ DEMO SIMULATION — synthetic GPS, not real location**", with Start/Pause/Resume/Reset buttons and the speed cycler, all with accessibility labels.

## Validation: 43/43

T1 starts at route start; T2 interpolation (max step 1.21 m, distance = time × speed); T3 headings valid and varied; T4 corner heading change; T5 destination finish + arrival through L2; T6 pause/resume/reset; **T7 full-pipeline integration** — simulated fixes drove 17 instruction advancements, arrival confirmation, 745 camera updates, and camera heading rotation, reaching the final instruction; T8 remaining-distance helper. Wiring W1–W14 (service import, GPS gate, pipeline feed, single watcher, timer cleanup, lifecycle stops at all hook points, DEMO labelling, controls, speed a11y, demo-mode-only visibility, tick error safety). Regressions: routing 288.62 m, stairs blocked, 18 instructions, 24/157 tactile.

Three test-script encoding issues were fixed during validation (regex windows too narrow; mojibake literals in the W10 assertion) — no production fixes needed after the initial implementation.

## Full regression battery

`tsc --noEmit` PASS · 8G-1 **56/56** · 8C **42/42** · 8D **51/51** · 8E **45/45** · 8E-1 **32/32** · 8F **41/41**. No tests weakened.

## How to test the camera without walking

1. Toggle **DEMO LOCATION** (top-left).
2. Search and select a destination (e.g. FSKTM Block B) → **Walking Route** (navigation starts; camera tilts).
3. The **⚠ DEMO SIMULATION** card appears → **▶ Start**.
4. Watch the tilted camera follow the simulated walk, instructions advance, voice/haptics fire, remaining distance/ETA tick down, and arrival triggers at the destination.
5. Use **Pause/Resume**, **↺ Reset**, and the **m/s** button to test camera behaviour at different speeds; pan the map to test suspension + the recenter button.

**Device testing still required** for the camera's *visual* rendering (per 8G-1) — the simulation now makes that possible without being on campus.
