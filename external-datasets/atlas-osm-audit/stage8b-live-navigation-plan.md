# Stage 8B: Live Navigation Implementation Plan

**Date:** 2026-12-05 · PLANNING ONLY — no production code modified
**Companion documents:** `stage8b-technical-design.md` (architecture detail), `stage8b-risk-register.json` (risks & mitigations)

## Current state (audited)

- GPS watcher exists (`watchPositionAsync`, Balanced accuracy, 3 s / 5 m intervals) feeding `location` state — reusable as-is for live navigation.
- Route data carries everything needed for progress tracking: 102 `coordinates` (route vertices), `nodeIds`, `edges` with lengths, and instruction coordinates verified to be exact route vertices.
- Instructions are complete (type/text/coordinate/distanceToNextMetres/pathName) but rendered as a static list; no current-instruction tracking, no arrival detection, no off-route detection, no rerouting, no voice, no haptics.
- `expo-speech` and `expo-haptics` are **not installed**; both are first-party Expo SDK 58 modules (`npx expo install expo-speech expo-haptics`) — requires user approval per project rules.
- Existing state management: `route`, `routeError`, `instructions`, `routePurpose` — all single-route; a live-navigation mode must be additive to avoid conflicts.

## Implementation stages (small, testable, in order)

### Stage L1 — Navigation progress service (pure logic, no UI)
1. **Files**: NEW `src/services/navigationProgressService.ts`.
2. **Functions**: `computeNavigationProgress(route, instructions, currentPosition)` → `{ nearestRoutePosition, distanceToRouteMetres, currentInstructionIndex, distanceToNextInstructionMetres }`; internal spatial helpers (point-to-segment — reuse pattern from tactileSurveyService, already proven in-repo).
3. **Behaviour**: maps GPS position to nearest route vertex/segment; instruction advancement only when the user passes within `ADVANCE_RADIUS` (15 m default) of the next instruction coordinate OR travels beyond it along the route; hysteresis — never move backwards more than one instruction, and require 2 consecutive readings to advance (anti-flap).
4. **Unit tests**: fixed synthetic routes; GPS jitter simulation; skip-ahead when user leaps forward; refusal to regress.
5. **Device tests**: walk a known route; confirm instruction index tracks.
6. **Failure conditions**: GPS accuracy worse than 30 m (service reports `lowAccuracy`, UI can display caution); no route (returns null state).
7. **Dependencies**: none (pure functions over existing route data).

### Stage L2 — Arrival detection
1. **Files**: extend `navigationProgressService.ts`; App.tsx wiring (minimal).
2. **Functions**: `checkArrival(currentPosition, destination, consecutiveReadings)` — arrival radius 20 m (configurable), requires **3 consecutive** updates inside radius (per requirements).
3. **Behaviour**: sets `arrived: true` once; UI shows arrival banner and stops tracking (no flapping).
4. **Unit tests**: approach/pass/stop sequences; drift in-and-out of radius without 3 consecutive reads; exact entrance-node destinations.
5. **Device tests**: walk to FSKTM entrance 10946.
6. **Failure conditions**: fewer than 3 fixes while stationary (no arrival — correct conservative behaviour).
7. **Dependencies**: L1 (position-to-route mapping).

### Stage L3 — Live navigation UI mode
1. **Files**: `App.tsx` (add navigation mode panel state), NEW `src/components/LiveNavigationPanel.tsx`.
2. **Functions/components**: current instruction (large text), distance-to-next-action (live countdown from L1), next-instruction preview, status (navigating/arrived/low GPS), large STOP control (clears route/instructions/tracking), screen-reader labels (`accessibilityLabel`/`accessibilityRole` on all controls), audio controls (enabled state for L4).
3. **Behaviour**: panel replaces the static DIRECTIONS list while navigating; map stays visible but secondary; static list available when navigation is stopped.
4. **Unit tests**: component render states (navigating, arrived, no GPS, stopped) via React test patterns consistent with repo (logic extracted to pure functions where possible).
5. **Device tests**: full walkthrough; screen-reader (TalkBack/VoiceOver) on the panel.
6. **Failure conditions**: route cleared mid-navigation (panel hides cleanly — reuse existing clear logic).
7. **Dependencies**: L1, L2.

### Stage L4 — Voice navigation (spoken instructions)
1. **Files**: NEW `src/services/voiceNavigationService.ts`; App.tsx wiring. **Dependency install (requires approval): `npx expo install expo-speech`** (first-party Expo SDK 58 module).
2. **Functions**: `announce(instruction, distanceBucket)` with speech buckets ("Turn left in about 50 m" at ≥50 m, "Turn left now" at ≤15 m); start/arrive/off-route/continue phrases; dedup guard (never repeat the same instruction+bucket within 10 s or until index advances); `stopSpeaking` on STOP/arrival/new route.
3. **Behaviour**: auto-speak on instruction advancement (when audio enabled — default ON, controllable); important instructions (turns, arrival, off-route) never suppressed by dedup rules that would drop them entirely — dedup only prevents *repetition*.
4. **Unit tests**: bucket boundaries; dedup logic; queue behaviour (announcement overrides previous).
5. **Device tests**: earphone walk-through; Android + iOS.
6. **Failure conditions**: TTS unavailable on device (falls back to silent + visual, logged); language mismatch (Malay/English string table).
7. **Dependencies**: L3 (UI audio toggle), user approval for the dependency.

### Stage L5 — Haptic feedback
1. **Files**: extend `voiceNavigationService.ts` (or `hapticsService`); **install (approval): `npx expo install expo-haptics`**.
2. **Functions**: turn-approach pattern (e.g. double tick), arrival (success pattern), off-route (alert pattern). **Never the sole channel** — always paired with audio/visual (per requirements).
3. **Tests**: pattern triggering on same events as voice.
4. **Dependencies**: L4 event bus.

### Stage L6 — Off-route detection & manual reroute (after review)
1. **Files**: `navigationProgressService.ts` (off-route logic), App.tsx (warning UI + "Recalculate route" button).
2. **Functions**: `checkOffRoute(distanceToRouteMetres, consecutiveReadings)` — off-route when > 40 m from route for 3 consecutive readings (drift-resistant); reroute button calls the EXISTING `calculateAtlasRoute*` from the current GPS position to the same destination (no new routing engine).
3. **NO automatic rerouting** (per restrictions) — manual trigger only, until reviewed.
4. **Tests**: drift simulation (in/out of threshold); real deviate-and-recalculate walk.
5. **Dependencies**: L1-L3; explicit user review of the off-route design before enabling any auto-reroute.

## Priority order

L1 → L2 (GPS progress + arrival — the core blind-navigation value) → L3 (accessible UI) → L4 (voice) → L5 (haptics) → L6 (off-route/reroute last, gated on review). Each stage is independently testable and leaves the app in a working state if stopped.

## Explicitly out of scope for this plan

No routing-cost, graph, classification, or tactile changes; no claims of physical safety or wheelchair accessibility; no automatic rerouting without review; no new routing engines.
