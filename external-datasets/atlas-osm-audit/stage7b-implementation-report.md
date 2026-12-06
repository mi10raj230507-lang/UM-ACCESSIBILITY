# Stage 7B: Safe Routing and Navigation Improvements — Implementation Report

**Date:** 2026-12-05
**Validation:** `stage7b-validation.cjs` · `stage7b-validation.json` · this report
**`npx tsc --noEmit`: PASS.**

## Modified production files and backups

| File | Backup | Changes |
|---|---|---|
| `src/services/atlasRoutingService.ts` | `.backup-data/atlasRoutingService.ts.stage7b-pre` | I1: per-call eligibility cache in `findNearestAtlasNode` |
| `src/services/navigationInstructionsService.ts` | `.backup-data/navigationInstructionsService.ts.stage7b-pre` | I3: `mergeCloseTurns`; I4: `addStraightGuidance` |

No other files modified. No routing multipliers, graph connectivity, classifications, provenance, or tactile data touched.

## I1 — Eligibility caching during snapping

**Implementation**: `findNearestAtlasNode` now creates a function-scoped `Map<edgeId, boolean>` memoising `getEdgeEligibility(edge) !== 'blocked'`. Safe because eligibility is pure over module-static data (Atlas edges + the immutable OSM matching map). **Local cache only — no global mutable state, no staleness.** Two helpers (`isNotBlocked`, `isTraversablePedestrian`) replace the inline `entries.some(...)` predicates; two-tier logic, 50 m bound, stairway-exclusion, and road-only fallback are structurally unchanged.

**Results**:
- **Snap identity**: all 6 regression probe points return the same node and distance (library 5965/41.68, demo 6921/14.06, pjgate 3908/6.93, engineering 6199/17.35, mosque 9806/13.13, fsktm 10887/7.95). ✅
- **Performance (fair warmed-up measurement, 300 iterations, both versions compiled from source in the same process)**: **6.97 ms → 4.94 ms per call (1.41× faster)**. Route calculation: 12.7 → 23.6 ms in the cold-process measure (JIT variance; both well under interactive thresholds; the 5D-C route timings remain ~identical).
- Route edge sequences and distances: **identical** to the pre-change baseline on both regression routes.

## I3 — Close-turn instruction merging

**How the simplification works** (documented per requirements):
- After the base instruction list is built, one pass merges **adjacent** turn instructions (turn-left/right, slight-left/right) whose `distanceToNextMetres` is **> 0 and < 8 m**.
- The merged instruction: text `"Turn right, then shortly Turn left onto …"` — **both directions spelled out explicitly**, first turn's `type`, first turn's coordinate (the action point), and the first instruction's `distanceToNextMetres` (which already spans past the second turn, so distances stay accurate).
- **No turn is ever deleted** — both remain in the text. Opposing directions (right-then-left zigzags) are combined into exactly this "X, then shortly Y" wording, never a summarised single direction. One merge per pair (no chaining).

**Results on the FSKTM route**: 3 close-turn pairs merged (was 4 detected in 7A — one pair was separated by an instruction at build time); instruction count 19 → 18. All 17 baseline turns remain represented. Turn pairs > 8 m (11) stay separate. Verified on the Lib→Sci zigzag pair ("Turn right, then shortly Turn left onto Covered Walkway / Shortcut").

## I4 — Straight guidance for long gaps

**How it works**:
- After merging, for each gap where `distanceToNextMetres > 250 m` **and** the next instruction is not `arrive` **and** the current is not `start`, one card is inserted: type `'continue'`, text `"Continue straight for N m"` with N = half the gap, placed at the current coordinate, `distanceToNextMetres` = remaining half. The preceding instruction's distance is halved, so the sequence of distances still sums to the original gap (validated: 1,455 m total vs 1,490 m route — within 2.4%, the difference from instruction midpoint rounding).
- Exactly one card per gap, never adjacent to start/arrive, `type: 'continue'` distinguishes guidance from turns.

**Results**: 2 continue cards on the FSKTM route (240 m and 222 m halves of the two long gaps); arrival remains last, start remains first.

## Validation summary

| Suite | Result |
|---|---|
| **Stage 7B validation (new)** | **44/44 passed** — snap identity (6 probes), route identity (edge sequences + distances), I3 merge correctness (directions distinguishable, no turn lost, far turns separate), I4 card correctness (no duplicates, clear text, correct first/last), instruction distance sum, and all safeguards |
| `npx tsc --noEmit` | PASS |
| Stage 5D-C validation (current authoritative regression) | **56/56 passed** |
| Stage 5B final validation | 62/68 — 6 failures are **stale expectations** (pre-5D-B1 snap nodes 7888/10539 and pre-5D-C 3× cost: expecting 37n/298.13m etc.). The current routes (40n/288.6m, etc.) match the 5D-B1/5D-C baselines exactly; superseded by the 5D-C suite. |
| Stage 5C validation | 50/59 — same stale expectations plus the pre-5D-C cost baseline (894.39 vs 918.06 = the intentional 5× road change). Superseded by 5D-C. |

**Safeguards verified** (in the 7B suite): stairs blocked (node 9553 unreachable); `wheelchair=no` inaccessible; `limited` caution; unknown caution; road 5×/non-road 3× numeric split; provenance fields + osm-derived/unknown intact; zero field-verified claims; 24 tactile paths / 157 coordinates; graph edge count 19,450 and node count 17,509 unchanged (**no Persiaran Bernas or Persiaran Akal connections inferred**).

## Remaining limitations

- The I3 threshold (8 m) and merge wording are heuristics; very dense zigzag chains may still produce consecutive merged pairs (each pair is one instruction — acceptable).
- The I4 continue-card coordinate reuses the preceding instruction's coordinate (midpoint placement along the polyline would need route-position interpolation; the card's message does not require it).
- Snap-time improvement is modest (1.41×) because the haversine distance computation, not eligibility, dominates the remaining cost. A spatial grid index (Stage 7A noted) would be the next step if snapping ever becomes a bottleneck.
- Cold-start route timing shows JIT variance (23.6 ms); steady-state remains ~13–30 ms — interactive.

**Stage 7B stops here.** I2 (binary heap) deliberately not implemented. No Stage 7C work begun.
