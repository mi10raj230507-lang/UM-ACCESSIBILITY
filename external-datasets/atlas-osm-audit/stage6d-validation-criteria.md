# Stage 6D: Validation / Acceptance Criteria

Measurable tests for every planned correction. All tests must run against the **compiled production modules** (never a hand-rolled copy). Accessibility claims are never derived from connectivity: a "pass" on any connectivity test means the *graph* routes correctly, not that the path is wheelchair-safe.

## 1. Corridor A walking connectivity (after A-1 correction)

- **A-1.1** Walking-only route (all road edges excluded) exists from Main Library walking node 7256 (comp 3) to Bangunan Anggerik entrance 6644 (comp 5246). *Pre-state: impossible (Dijkstra with roads blocked returns null — Stage 6B).*
- **A-1.2** `walkIds(7256) === walkIds(6644)` — the two components are unified.
- **A-1.3** The Library → South Campus production route contains ≤ 60 m of consecutive road run (was 210.2 m) and road share ≤ 25% (was 44.2%).
- **A-1.4** Route detour factor ≤ 1.4 (was 1.86).
- **A-1.5** The new connection edge carries provenance `field-verified` (NOT `osm-derived`, NOT `atlas-only`) and eligibility `caution`.
- **A-1.6** Route still reachable; no stairway edges; route status still `includes-unverified-edges`.

## 2. Corridor B sidewalk connectivity (after B-1 corrections, per verified pair)

- **B-1.1** For each *verified* pair (roadNode ↔ walkNode): a walking path exists from node 5506 to node 7262 (the corridor's full extent) that uses ≤ 30 m of road total (was 118.8 m).
- **B-1.2** PJ Gate (3908) → Main Library (7256) route: longest road run ≤ 20 m (was 118.8 m).
- **B-1.3** Each new connector edge: provenance `field-verified`, eligibility `caution`.
- **B-1.4** *Rejected* pairs (no field evidence) produce NO new edges — the graph is unchanged for them (edge-count assertion).

## 3. Corridor C route selection (after any C-1 multiplier change)

- **C-1.1** If multiplier raised to M (8 ≤ M ≤ 10): Library → Engineering route = the 631.5 m alternative exactly (edge sequence 8835, 8690, 8548, 8408, 8277, 8144, 8024, 7899, 7900, 8023, 7898, 7769…; 39 edges, 10 road / 18 footpath / 11 CW).
- **C-1.2** The four standard regression routes (Library→Science, Library→South, PJ→Library, Demo→FSKTM) remain reachable; distance increases ≤ 16% vs the 5× baseline (5D-B2 measured +4.2% to +15.3% at 8×).
- **C-1.3** Road cost is exactly M×, non-road caution exactly 3×, confirmed exactly 1× (numeric cost-split assertion as in the Stage 5D-C validation).
- **C-1.4** The change is *not* implemented unless Phase A4 (field walk of the alternative) is complete.

## 4. Library and PJ Gate entrance approaches (after D-1/D-2)

- **D-1.1** Main Library: a route from node 7888 reaches the walking network within 1 edge of the new connector (i.e. the first non-connector edge is footpath/coveredWalkway, not road).
- **D-2.1** PJ Gate: route from 3544 begins with the field-verified connector to 3908; the next edge is a footpath (4446/4558 or successors).
- **D-x.2** Entrance nodes **7888 and 3544 remain exact** — no snapping, IDs unchanged; routes still terminate at the entrance node itself.
- **D-x.3** Connectors carry `field-verified` provenance, `caution` eligibility.

## 5. Existing destination routing (regression, every phase)

- **R-1** `npx tsc --noEmit` passes.
- **R-2** The 54-test navigation validation passes (`navimpl-validation.cjs`): 735+ destinations, unique IDs, searches, FSKTM entrance route (1.5 km, ends at node 10946), instructions, time estimate.
- **R-3** The 22-test bug-fix validation passes (`bugfix-validation.cjs`).
- **R-4** FSKTM (10946), Mosque (10911), Anggerik (6644), Library (7888) entrance routes unchanged unless a corridor correction intentionally changed them (then: document delta).
- **R-5** The three legacy regression routes (Library→Science, Library→South, PJ→Library) and Demo→FSKTM: reachable; edge counts/differences reported.

## 6. Stairway exclusion (invariant, every phase)

- **S-1** Stairway edge 10700 remains blocked; node 9553 remains unreachable from the campus network.
- **S-2** Zero stairway edges in any test route.
- **S-3** Graph stairway-edge count unchanged (330) — corrections must not alter stairway edges.

## 7. Wheelchair classification and caution rules (invariant, every phase)

- **W-1** `classifyPath({wheelchair:'limited'}) === 'limited'`; limited + unrestricted → `caution` (never `confirmed`); limited + restricted → `blocked`.
- **W-2** `wheelchair=no` → `inaccessible` → blocked; `highway=steps` → `stairs` → blocked (Stage 5A rule incl. Atlas stairways).
- **W-3** Graph-wide blocked-edge count = 354 + (new connectors must be caution, never blocked/confirmed).
- **W-4** Road multiplier unchanged (5×) unless C-1 is explicitly executed; non-road caution 3×; confirmed 1×.
- **W-5** No route's status becomes `confirmed-only` through any correction (provenance/eligibility honesty).

## 8. Route provenance preservation (invariant, every phase)

- **P-1** Every route edge carries `source` (`osm-matched` / `atlas-only` / *new:* `field-verified-connection`), `provenance` (`osm-derived` / `unknown` / `field-verified`), and `osmWayId` when matched.
- **P-2** OSM-matched edges remain `osm-derived`; Atlas-only edges remain `unknown`; **no edge is ever marked `field-verified` without recorded field evidence**.
- **P-3** The 24 tactile paths and 157 coordinates are byte-identical (hash check) — tactile provenance untouched.

## 9. Distance and ETA accuracy (invariant, every phase)

- **T-1** Route distance = sum of route edge lengths (numeric assertion, as in the 5D-C validation).
- **T-2** ETA = `estimateWalkingMinutes(distance)` at the documented 1.2 m/s; displayed with the "estimate" caveat.
- **T-3** New connector edges have correct lengths (haversine of endpoints, tolerance 0.5 m) so distances stay accurate.
- **T-4** No ETA is produced when routing fails (error path preserved).

## 10. Tactile preservation (invariant, every phase)

- **TAC-1** `umTactileSurveyDraft.json`: 24 paths, 157 coordinates, all `verified: true`, file hash unchanged.
- **TAC-2** No new connection is derived from tactile geometry; tactile data is never overwritten.

---

*These criteria are executable as assertions in the existing validation scripts; each phase-B/C/D change must be accompanied by a test run covering the relevant sections plus the invariants (§6–§10).*
