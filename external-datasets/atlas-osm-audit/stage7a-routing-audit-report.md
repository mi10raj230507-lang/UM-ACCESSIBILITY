# Stage 7A: Routing Algorithm Optimisation Audit (READ-ONLY)

**Date:** 2026-12-05
**Script:** `stage7a-routing-audit.cjs` · Data: `stage7a-routing-audit.json`
**Compliance:** no production files modified; no inferred connections created (Persiaran Bernas/Akal remain untouched pending field verification); all safeguards unverified-unchanged. `npx tsc --noEmit`: PASS.

---

## 1. Current algorithm — documented (measured)

| Component | Implementation | Measurement |
|---|---|---|
| **Dijkstra core** | `calculateAtlasRouteBetweenNodes` (atlasRoutingService.ts:~290): Float64Array distances, Int32Array previousNode/previousEdgeId, Uint8Array visited; **array-scan priority queue** (`bestIndex` linear scan + splice, line ~249) | ~30 ms per 1.5 km route (3-call average). Adequate; heap upgrade optional. |
| **Eligibility** | `getEdgeEligibility`: stairway→blocked (5A); else `getRouteEligibility(classifyPath/classifyAccessStatus OSM tags)` | unchanged; 354 blocked graph-wide |
| **Costs** | `calculateRoutingCost(dist, eligibility, edgeKind)`: confirmed 1×, caution road **5×** (5D-C), caution non-road **3×** | numeric split verified in 5D-C tests |
| **Snapping** | `findNearestAtlasNode` two-tier (5D-B1): tier-1 pedestrian-connected node (footpath/CW incident, traversable); tier-2 any traversable node; both ≤ maxDistance (50 m default) | ~17 ms per call — scans ALL nodes with per-node `getEdgeEligibility` recomputation |
| **Entrance handling** | `calculateAtlasRouteToEntrance` uses the exact entrance node (no snapping); `navigationService.resolveRouteTarget` picks entrance-node vs coordinates | exact; 689 destinations with entrances |
| **Reconstruction & provenance** | edge list → `AtlasRouteEdgeInfo` incl. source/provenance/osmWayId (5C) | verified in regression |
| **Distance/ETA** | sum of edge lengths; `estimateWalkingMinutes` at 1.2 m/s (documented) | unchanged |
| **Instructions** | `buildNavigationInstructions`: bearing-change thresholds 22°/45°/135°, sharp→plain "Turn"; names from graph, generic suppressed | ~0.9 ms; 19 instructions per 101-edge route |

**One discovery on route 1**: with the *exact Library entrance* (7888) as origin, Library→Science is 453.3 m/44 edges; with the production **origin coordinate snap** (node 5965, pedestrian) it is 288.6 m/39 edges — the difference is the road detour forced by the road-only entrance node (Stage 6C finding D-1). This is an existing known issue, not a new defect.

## 2. Route alternatives under 5× / 8× / 10× (production-identical replica)

| Route | 5× | 8× | 10× | Route changes |
|---|---|---|---|---|
| Library → Science (entrances) | 453.3 m, road 8 (60.6 m) | identical | identical | none — road use is minimal already |
| Library → Anggerik | 751.6 m, road 45 (323.6 m, longest run **210.2 m**) | 808.9 m (+7.6%), road 32 | = 8× | 5→8 yes; 8→10 no. **The 210.2 m run persists at every multiplier** (structurally necessary — Stage 6B) |
| PJ Gate → Library | 792.5 m, road 16 (181.4 m, longest 118.8 m) | identical | 1,032.7 m (+30.3%), road 9 (76.3 m, longest 47.3 m) | 8→10 yes. The Akal run only clears at 10×, costing +30% distance |
| Library → Engineering | 475.3 m, road 20 (199.9 m) | 631.5 m (+32.9%), road 10 | = 8× | 5→8 yes (the known C-1 flip) |
| Library → Mosque | 1,311.1 m, road 14 (149.5 m) | 1,347.6 m (+2.8%), road 11, OSM 81/93 | = 8× | 5→8 yes — modest gain, tiny cost |
| Demo → FSKTM | 1,489.6 m, road 7 | identical | identical | none — already 93% pedestrian |

**Continuity: 0 breaks on every route at every multiplier** — no alternative introduces disconnected or questionable segments. All routes remain reachable; zero stairway edges everywhere.

**Key multiplier insights**:
- Raising the multiplier does **not** fix routes 2's 210 m run or route 6's 116 m run — those are graph-topology problems (Stage 6B/6C), not policy problems.
- Route 3 (PJ Gate) needs **10×** to shed its road run — a global multiplier that high would over-penalise roads everywhere.
- Routes 4 and 5 improve at 8× with modest cost (+2.8% mosque / +32.9% engineering).

## 3. Safe algorithm improvements (no field verification needed)

Ranked by value/risk:

### I1 — Cache node eligibility in the snap function (performance)
`findNearestAtlasNode` calls `getEdgeEligibility(entry.edge)` per incident edge per node for **every** snap — ~17 ms per call, called twice per route. Eligibility is static at module scope. A precomputed eligibility array (edge id → eligibility) or a cached node-classification map would cut this to ~2–3 ms. **Zero behaviour change; pure performance.**

### I2 — Binary-heap priority queue (performance)
The linear-scan queue is O(n) extract; routes take ~30 ms now, but the queue grows with graph distance. A binary heap is a drop-in change inside `calculateAtlasRouteBetweenNodes`. Low risk; measurable with the same route-timing tests. Only worth doing if route times matter for UX (30 ms is currently fine).

### I3 — Instruction merging for close consecutive turns (UX)
Measured: **4 turn pairs within ≤ 10 m of each other** on the FSKTM route (e.g. "Turn right onto Covered Walkway / Shortcut" then 3 m later "Turn left onto Covered Walkway / Shortcut" — the walkway zigzag). Merging turns < ~8 m apart into a single instruction ("Turn right, then immediately left") removes confusing chatter. Pure post-processing on the instruction list — no routing change.

### I4 — Straight-ahead "continue" instructions on long segments (UX)
Currently straight segments are silent (folded into distance-to-next). Long silent stretches (400+ m) could get a "Continue straight" card to reassure users. Same post-processing layer as I3.

### I5 — Origin snapping for entrance-bearing origins (route quality, small)
When routing *from* a building whose entrance is road-only (Library 7888, PJ Gate 3544), the origin could snap to the pedestrian network (as `findNearestAtlasNode` already does for free coordinates) instead of anchoring to the road-only entrance. This is **destination-side only in production today**; origins currently always use coordinate snapping via `getWalkingRoute` — so this is already the behaviour for the *user's* location. No change needed unless building-to-building routing is added later.

### What is NOT an algorithm improvement (data issues, excluded)
- Corridor A/B disconnections (Persiaran Bernas 210 m run; Persiaran Akal 118.8 m run) — **missing physical graph connections**, require Stage 6D Phase-A field verification. No multiplier or algorithm change fixes them (proven: the runs persist at 10×).
- Engineering/Science faculty entrance representation — destination data selection (6D E-1).
- Route 2's ×1.86 detour — consequence of the missing crossing.

## 4. Safeguards verified intact

- Stairways blocked (node 9553 unreachable; 330 stairway edges; 0 in all routes).
- `wheelchair=no` → inaccessible; `wheelchair=limited` → caution, never confirmed (Stage 5B tests).
- Unknown → caution; roads → caution at exactly 5× (numeric cost-split).
- No accessibility inferred from geometry; provenance fields present on all route edges.
- 24 tactile paths / 157 coordinates untouched.
- No connections created for Persiaran Bernas or Persiaran Akal.

## 5. Recommended Stage 7B tasks (in order)

1. **I1 — eligibility caching in `findNearestAtlasNode`** (~5 lines; snap 17 ms → ~3 ms; zero behaviour change; verify with identical snap results on the 4 probe points + 54-test regression).
2. **I3 — close-turn instruction merging** (post-processing in `navigationInstructionsService`; merge turns < 8 m; verify instruction counts drop and no turn is lost; visual check on FSKTM route).
3. **I4 — long-stretch "Continue" instructions** (same file; add continue card when silent gap > 250 m).
4. **I2 — binary heap** (optional; only if profiling after I1 still shows route times > 50 ms).
5. Explicitly **do not** change the 5× multiplier in 7B — route 2/3's problems are data-side, and the 8×/10× evidence belongs to the Stage 6D Phase-C decision after field walks.

Each task is independently testable with the existing validation scripts plus specific assertions (snap identity, instruction counts, route edge-sequence equality).
