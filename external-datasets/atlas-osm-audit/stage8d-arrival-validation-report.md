# Stage 8D (L2) Validation Report: GPS-Based Arrival Detection

**Date:** 2026-12-05 · `npx tsc --noEmit`: PASS
**Service:** `src/services/navigationArrivalService.ts` (new, standalone, pure logic)
**Validation:** `stage8d-arrival-validation.cjs` — **51/51 passed** on real destination geometry (FSKTM entrance node 10946, Mosque entrance 10911, Engineering zone coordinates).

## Files

- **Created**: `src/services/navigationArrivalService.ts` (~10.7 KB), `stage8d-arrival-validation.cjs`, `stage8d-arrival-validation.json`, this report.
- **Modified**: none. No existing assertions weakened — App.tsx, routing, instructions, progress service (L1), destination search, graph data, tactile data, and classifications all untouched.

## Service design

**API**: `startArrivalTracking(destination)` → fresh state; `checkArrival(position, destination, state, thresholds?)` → updated state + result; `resetArrival(destination?)` → fresh state or null (stop); `resolveArrivalCentre(destination)` → entrance-node coordinates or destination coordinates.

**Detection rules** (destination *proximity* only — never along-route distance):
- Qualifying reading: haversine(position, centre) ≤ **20 m** (default, configurable) AND accuracy ≤ **30 m**.
- Confirmation: **3 consecutive** qualifying readings (configurable).
- Leaving the radius **resets** the streak (real evidence of departure).
- Poor accuracy: reading rejected, streak **frozen** — not reset (an unreliable reading must not fabricate either qualification or reset; resetting on bad GPS would invite false resets from urban-canyon dips) and not incremented.
- **Latched arrival**: once confirmed, stays arrived regardless of subsequent readings (no repeated events, no un-arrival); explicit `resetArrival` for a new destination or navigation stop.
- Invalid coordinates rejected with state preserved; invalid entrance node falls back to destination coordinates.

## Test coverage (22 scenarios, 51 assertions)

Radius boundaries (19.5 in / 20.5 out / exactly 20 = in) · 3-reading confirmation progression · reset-on-exit + fresh 3-read requirement · poor accuracy (rejected, frozen, resumed) · invalid/out-of-range coordinates · latching (80 m and 200 m away stay arrived, count capped) · new-destination reset (independent keys, no leak) · entrance-node destinations (exact node coords, invalid node fallback) · coordinate-based destinations · boundary oscillation (never arrives from in/out alternation) · passing through without stopping (single inside reading ≠ arrival) · fluctuating accuracy (arrival only after 3 consecutive good) · approach from a different direction (east) · no-entrance destination · explicit null reset · mixed accuracy+position sequence (arrival at the exact correct step) · custom radius/confirmations/accuracy thresholds · accuracy boundary (30 = allowed, 30.5 = rejected).

**Two test-expectation errors were found and fixed during validation** (my T10 patterns accidentally ended with legitimate 3-consecutive readings, and one index miscount) — the *service* needed no fixes; all behaviour was correct on first implementation.

## GPS accuracy limitations (documented in the service)

In dense campus environments (urban canyon between tall buildings), GPS drift of 10–30 m is common. The 20 m radius + 3-consecutive-readings design makes false arrivals unlikely but not impossible when a parallel path runs within the radius of the destination — e.g. a road 15 m from an entrance could accumulate 3 inside readings. The detector is deliberately conservative: it prefers late detection over false detection, and cannot distinguish "at the door" from "15 m away"; the UI (L3) should present arrival as proximity-based. Thresholds are configurable per deployment if field testing shows the 20 m/3-reading balance needs tuning.

## Regressions — all green

`tsc --noEmit` PASS · Stage 8C (L1) **42/42** · Stage 7B.1 **72/72** · routing unchanged (288.62 m, stairs blocked) · 24 tactile paths / 157 coordinates · L1 progress service importable and functional.

Stopping after L2 — no L3 (live UI) begun.
