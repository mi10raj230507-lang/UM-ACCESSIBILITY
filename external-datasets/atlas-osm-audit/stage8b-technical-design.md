# Stage 8B: Live Navigation Technical Design

**Date:** 2026-12-05 · READ-ONLY DESIGN — nothing implemented

## 1. Existing infrastructure (verified by audit)

| Component | Current state | Reuse for live navigation |
|---|---|---|
| GPS watcher | `watchPositionAsync` (Balanced accuracy, 3 s / 5 m) → `location` state (App.tsx:~395) | **Reuse directly.** For navigation, accuracy should upgrade to `High` while navigating (watcher restart with new params, restore on stop). |
| Route geometry | `AtlasRoute.coordinates` (102 vertices), `nodeIds`, `edges[].lengthMetres` | Progress tracking runs against `coordinates` — verified instruction coordinates are exact route vertices. |
| Instructions | `NavigationInstruction { type, text, coordinate, distanceToNextMetres, pathName }` | Advance index by GPS proximity to `coordinate`; distance-to-next from live position, not the stored gap (stored gap remains the fallback when GPS is poor). |
| Route calculation | `calculateAtlasRouteToEntrance` / `calculateAtlasRoute` (offline Dijkstra) | Reroute uses these unchanged — no new engine. |
| Destination handling | `resolveRouteTarget` → entrance node or coordinates | Arrival centre = destination coordinates (for entrance routes, the entrance node's coordinates). |
| State management | `route`, `routeError`, `instructions`, `routePurpose`, `loadingRoute` | Add `navigationActive` + derived progress state; **never mutate existing route state semantics** — the static list and live mode share `route`/`instructions`. |
| Clearing logic | `selectDestination`, `closeInformationPanel`, `clearNearestTactile` all reset route state | Live navigation's STOP must call the same resets (plus stop speech/watcher) — reuse, don't duplicate. |

## 2. Core algorithm designs

### 2.1 Position-to-route projection (L1)

```
computeNavigationProgress(route, instructions, position):
  1. For each route segment i (coordinates[i] → coordinates[i+1]):
       d = pointToSegmentMetres(position, coordinates[i], coordinates[i+1])
  2. Track best (d_min, i_best, t_best) → projected point + along-route distance
     (cumulative: sum of edges[0..i-1].lengthMetres + t_best * edges[i].lengthMetres)
  3. currentInstructionIndex = the highest instruction index whose
     along-route distance ≤ projected distance + ADVANCE_LOOKAHEAD(0)
     but ONLY advance (monotonic). Never regress below the current index.
  4. Hysteresis: an index advance requires ADVANCE_CONFIRMATIONS (2) consecutive
     readings where the new index qualifies; a single spurious reading is ignored.
  5. distanceToNextInstruction = alongRouteDistance(instruction[j+1].coordinate)
                                 - projectedAlongRouteDistance  (clamped ≥ 0)
  6. Output { nearestRoutePosition, distanceToRouteMetres (d_min),
              currentInstructionIndex, distanceToNextInstructionMetres,
              alongRouteMetres, lowAccuracy: position.accuracy > 30 }
```

Point-to-segment maths already exists in `tactileSurveyService.nearestPointOnSegment` — same planar-metre approach, proven at campus scale.

**Anti-flap properties**: monotonic index (no backwards), 2-confirmation advance, low-accuracy flag suppresses advancement entirely (GPS jump of 30+ m cannot skip instructions).

### 2.2 Arrival detection (L2)

- Arrival centre: for entrance routes, `atlasNodes[entranceNode]` coordinates; else destination lat/lon.
- Radius: **20 m default** (configurable constant `ARRIVAL_RADIUS_METRES`).
- Confirmation: **3 consecutive** watcher fixes with haversine(position, centre) ≤ radius. Reset the streak when outside radius. Once `arrived` is set it latches (no un-arrival) until navigation stops.
- Rationale: with 5 m distanceInterval and Balanced→High accuracy, 3 fixes ≈ 9-15 s of stable presence — robust against drive-by drift.

### 2.3 Off-route detection (L6, gated)

- Off-route when `distanceToRouteMetres > 40 m` for **3 consecutive** readings.
- 40 m threshold rationale: route geometry runs along real paths; a correct walker stays within ~10-15 m; GPS drift typically < 20 m under High accuracy; 40 m × 3 readings is conservative.
- On detection: warning state + "Recalculate route" button → `getWalkingRoute()` re-run from current GPS (existing function, existing engine, existing safeguards — 5×/3× costs, stairway blocking, provenance all preserved automatically).
- **No automatic rerouting** in this design (per stage restrictions) — manual trigger only.

### 2.4 Voice navigation (L4)

- **Module**: `expo-speech` (first-party Expo SDK 58; `Speech.speak(text, { language, rate, interrupt: true })`). Verified NOT currently installed — requires `npx expo install expo-speech` with user approval. No third-party dependency.
- **Announcement model**: event-driven from the L1 progress updates:
  - instruction advanced → speak bucketed text:
    - ≥ 50 m to action: "In about {distance}, {instruction}"
    - < 50 m and ≥ 15 m: "Soon: {instruction}"
    - < 15 m: "{instruction} now"
  - navigation started → "Navigation started. {first instruction}. Total {distance}, about {minutes} minutes."
  - arrival → "You have arrived at {destination name}."
  - off-route → "You appear to be off the route." (plus haptic alert)
  - continue cards → spoken once ("Continue straight for {n} metres").
- **Dedup**: `lastAnnouncedKey = instructionIndex + bucket`; same key never re-spoken until the index advances or 10 s elapse. `interrupt: true` lets a closer bucket override an older announcement — important instructions are never *dropped*, only replaced by their more urgent version.
- **Language**: string table EN/MS (Atlas data already carries bilingual names; start EN, add MS table).
- **Fallback**: TTS failure → silent operation, visual + haptic channels unaffected (logged for diagnostics).

### 2.5 Haptics (L5)

- **Module**: `expo-haptics` (first-party; approval required). Patterns: `notificationSuccess` on arrival; `impactMedium` double-tap cadence on turn-approach (< 15 m); `notificationWarning` on off-route.
- **Never the sole channel** — every haptic event co-fires with a voice/visual event by design.

## 3. UI design — LiveNavigationPanel (L3)

```
┌────────────────────────────────────┐
│ NAVIGATING · 340 m to destination  │  status row (a11y: live region)
│ ┌────────────────────────────────┐ │
│ │ ↱  Turn right onto             │ │  CURRENT instruction (32 pt bold)
│ │    Lingkaran Wawasan           │ │
│ │    in 42 m                     │ │  live distance (large)
│ └────────────────────────────────┘ │
│ Then: Turn left (102 m)            │  next-instruction preview
│ [ 🔊 Audio on/off ]  [ ⏹ STOP ]    │  large STOP (min 64 pt target)
└────────────────────────────────────┘
```

- Map remains visible above; panel docks bottom (reuses `bottomPanel` styling patterns).
- All controls: `accessibilityRole="button"` + `accessibilityLabel`; the status row is an `accessibilityLiveRegion="polite"` so screen readers announce progress changes.
- STOP calls the existing route-clear logic + stops speech + downgrades the GPS watcher.
- Static DIRECTIONS list still available when navigation is stopped (route summary persists).

## 4. State additions (minimal, additive)

```
navigationActive: boolean          // live mode on
navigationProgress: {               // recomputed per GPS fix (L1)
  currentInstructionIndex, distanceToNextInstructionMetres,
  distanceToRouteMetres, alongRouteMetres, lowAccuracy
} | null
arrivalConfirmed: boolean          // latched (L2)
offRoute: boolean                   // streak-confirmed (L6)
audioEnabled: boolean               // default true (L4)
```

All existing state (`route`, `instructions`, `routePurpose`, `routeError`) keeps its semantics; live mode only *reads* them.

## 5. Conflicts identified & resolutions

| Conflict | Resolution |
|---|---|
| Static list vs live panel both render from `instructions` | Live panel only when `navigationActive`; static list shown otherwise |
| `selectDestination` clears route mid-navigation | Intended: selecting a new destination ends navigation (STOP semantics) |
| Demo location toggle vs live GPS | Live navigation requires real GPS; demo mode disables live mode with explanation |
| Tactile route reusing `route` state (`routePurpose: 'tactile'`) | Live navigation only activates for `routePurpose === 'destination'` |
| Watcher accuracy change | Restart watcher only on navigation start/stop; restore Balanced otherwise |
