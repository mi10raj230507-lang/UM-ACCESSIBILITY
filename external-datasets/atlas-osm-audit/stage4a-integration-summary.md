# Stage 4A Integration Summary: Expanded OSM Accessibility → Atlas Graph

**Date:** 2026-12-05
**Change:** `src/data/atlas/atlasOsmService.ts` upgraded to match against the expanded OSM dataset (`umPaths.new.json`, 2,058 ways) instead of the central-campus export (`umPaths.json`, 413 ways). Backup: `.backup-data/atlasOsmService.ts.stage4a`.

## Exact counts

| Metric | Before (Stage 4, umPaths.json) | After (Stage 4A, umPaths.new.json) |
|---|---|---|
| OSM ways processed | 413 | **2,058** |
| Ways reliably matched (≥80% vertices) | 413 | **1,516** |
| Atlas edges with OSM info | 1,429 (7.3%) | **5,923 (30.5%)** |
| Atlas edges unmatched (atlas-only) | 18,021 | 13,527 |
| Ambiguous pairs skipped (parallel guard) | — | 4 |
| Non-walking pairs skipped (kind guard) | — | 27 |

**Tag transfer counts** (ways matched carrying each tag — explicit values only): footway 526, crossing 209, surface 192, incline 81, handrail 61, tactile_paving 51, wheelchair 13, ramp 21, access 19, foot 9, name 21.

## Algorithm upgrades in this stage

1. **Source switch** — expanded OSM dataset; original OSM way IDs preserved on every enriched edge.
2. **Path-kind guard** — pedestrian OSM ways only decorate Atlas *walking* edges (footpath/coveredWalkway/stairway). Prevents the ~0.5% of cross-matches where a footway vertex snaps onto a nearby Atlas road node. 27 such pairs were rejected.
3. **Ambiguity guard** — vertex pairs mapping to multiple parallel Atlas edges (4 occurrences) are skipped rather than guessed, preventing tag transfer between nearby distinct paths.
4. **Provenance API** — new accessors: `getEdgeSource()` → `'osm-matched' | 'atlas-only'`; `getAccessibilityProvenance()` → `'osm-derived' | 'unknown'` (never `'field-verified'` from this module); `OsmAccessibilityInfo.provenance` field added.
5. All Atlas node indices and edge IDs preserved unchanged (validated).

## Validation (35/35 tests pass — `stage4a-validation.cjs`)

- Matching counts: 5,923 edges matched, 1,516/2,058 ways.
- Consistent with Stage 3B: geometric audit predicted 5,975 walking edges ≤ 2 m; exact node-pair matching yields 5,923 — a strict subset, as expected.
- Tag fidelity verified on 2,000 sampled edges: `wheelchair`/`tactile_paving` values and `classifyPath` semantics match source ways exactly.
- No false parallel-path matching: 0 matched edges are road edges; 3,000 sampled matched edges are all within 15 m of their matched way geometry (max observed 6.5 m).
- No duplicate edge entries; map size = matched count.
- Node indices unchanged (17,509 nodes; PJ gate node 3544 and KL gate node 10179 verify at their expected coordinates).
- **All 24 field-verified tactile paths identical** (24 paths, 157 coordinates, all `verified: true`); atlasOsmService imports no tactile data.
- Unknowns remain unknown: unmatched edges return `undefined` accessibility, `'atlas-only'` source, `'unknown'` provenance and classification.
- Zero edges claim `field-verified` provenance; the 42 edges carrying OSM `wheelchair=yes` all have `provenance: 'osm-derived'` — crowd-sourced, never field verification.
- Routing tests still pass: Library→Science Dean (37 nodes, 298 m) and campus→PJ gate (33 nodes, 651 m). Route edges now include 5/36 OSM-matched edges (previously 0).
- 100 sampled OSM `highway=steps` ways classify as `stairs`.

`npx tsc --noEmit`: **PASS**.

## Behavior note: matched ≠ classified

An `osm-matched` edge may still have `classification: 'unknown'` when the OSM way carries no accessibility tags (most OSM ways only have `highway`/`footway`). Of 5,923 matched edges, most are `unknown`-classified because OSM simply has no wheelchair data for them — this is correct: unknown stays unknown, and never becomes "accessible" by default.

## Limitations and suspicious matches

1. **First-match-wins on shared edges**: when multiple OSM ways cover the same Atlas edge, the first way in dataset order wins. With the kind + ambiguity guards, affected edges are rare, but tag selection among overlapping ways is order-dependent.
2. **27 kind-guard rejections** are pairs where an OSM footway snapped to an Atlas road edge — correctly rejected, but it means a few legitimately-parallel roadside footways may have lost their tag transfer (conservative choice, per requirements).
3. **4 ambiguous pairs** (parallel Atlas edges between the same node pair) were skipped entirely — their edges remain `atlas-only`.
4. **Road edges cannot receive pedestrian tags by design.** Routes through campus roads (e.g., Library→Science Dean is 31/36 road edges) will show mostly-unknown classifications even though walkways along those roads exist in OSM. A future enhancement could add footway-tags-on-roads support with stricter geometry matching.
5. The 494 OSM-only ways are deliberately **not** merged into the Atlas graph (per Stage 3B recommendation, deferred).
6. `classifyPath`/`classifyAccessStatus` semantics are imported from the existing `pathService` — classification rules are unchanged from the pre-existing system.

## Files

- **Modified:** `src/data/atlas/atlasOsmService.ts` (backup at `.backup-data/atlasOsmService.ts.stage4a`)
- **Created:** `external-datasets/atlas-osm-audit/stage4a-validation.cjs`, this summary
- **Unchanged (verified by hash):** App.tsx, all OSM JSON data, tactile data, routingService, pathService, networkService, tactileSurveyService, DestinationSearch, atlasGraphService, atlasRoutingService, atlasBuildingsService

Stage 4A stops here — no UI or routing integration performed.
