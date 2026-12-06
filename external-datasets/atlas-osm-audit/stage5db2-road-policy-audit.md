# Stage 5D-B2: Road-Edge Cost Policy Audit and Design (READ-ONLY)

**Date:** 2026-12-05
**Script:** `stage5db2-policy-simulation.cjs` (reproducible) · Data: `stage5db2-policy-comparison.json`
**Compliance:** no production files, routing costs, eligibility, Dijkstra, snapping, UI, or datasets modified. Stages 5A/5B/5C/5D-B1 preserved.

## 1. Current implementation (measured facts)

- **Road identification**: `AtlasEdge.kind === 'road'` (inferred from Atlas code 0). 12,976 of 19,450 edges; all named; "Campus Road" = 69%. **No road-type attribute exists on Atlas road edges.**
- **Eligibility & cost**: roads go through the identical OSM-tag pipeline as footpaths. Since the Stage 4A kind-guard prevents pedestrian OSM ways from decorating roads, every road edge resolves to classification `unknown` / accessStatus `unknown` → `caution` → **3× distance cost**, same as footpaths. There is no road-specific cost or exclusion anywhere in `atlasRoutingService.ts` (verified by reading `getEdgeEligibility` and `calculateRoutingCost`).
- **Can road type be distinguished?** Not from Atlas attributes. The **external** `um_context.geojson` (not imported by the app) contains OSM `highway` types for roads (service 1,563 / footway 1,040 / residential 252 / tertiary 172 / secondary 103 / primary 97 …) plus `drivable`/`accessible`/`covered` flags. Shared-vertex matching associates context-road types with **11,583 of 12,976 Atlas road edges (89.3%)**: service 7,772 · residential 1,459 · tertiary 836 · unclassified 717 · secondary 329 · primary 234 · tertiary_link 108 · secondary_link 102 · footway-like 26 · unmatched 1,393. This is an *audit-only association* — the app does not consume it.
- **Pedestrian evidence per road edge**: **none directly**. The kind-guard means zero roads carry OSM accessibility tags. A proximity proxy (expanded-OSM footway vertex ≤ 15 m from a road node) covers 5,618 roads — but **proximity to a footway is not proof a road edge is pedestrian-usable**, and is explicitly not treated as such.
- The 197 context roads flagged `accessible=false` are 196 steps + 1 footway — all pedestrian features, not roads; none match Atlas road edges. So no negative access evidence exists for any road edge.

## 2. Road-edge categories (data-supported vs unknown)

| Category | Support | Count | Evidence quality |
|---|---|---|---|
| Explicit pedestrian access evidence on road edge | **None** — zero roads carry OSM tags | 0 | N/A (category unsupported by data) |
| Nearby unconfirmed pedestrian infrastructure (proxy) | Expanded-OSM vertex ≤ 15 m | 5,618 (43%) | **Weak, proximity-only** — not usability proof |
| No pedestrian evidence | No OSM vertex within 15 m | 7,358 (57%) | Unknown, not "unsafe" |
| Connects otherwise-disconnected walking networks | Graph topology | 60 (0.5%) | **Structural fact** (but says nothing about safety) |
| Alternative shortcuts (parallel to walking routes) | Graph topology | 88 | Structural fact |
| Road type association (context match) | 89.3% matched; 10.7% unknown | — | Audit-only; app doesn't consume context data |

No category can claim pedestrian *safety*. Names like "Campus Road" and connectivity are explicitly not used as safety evidence.

## 3. Policy simulation (identical endpoints: Stage 5D-B1 snap nodes 5965/8051/9249/3908/6921 + exact entrance 10946)

Simulation uses an isolated Dijkstra replica of the production router — only the road multiplier varies. Production code untouched.

| Policy | Route | Reachable | Distance | Road edges | Road % | Footpath+CW % | Stairs |
|---|---|---|---|---|---|---|---|
| **A. Roads 3× (current)** | Library→Science | ✅ | 269.9 m | 24 | 75.0% | 25.0% | 0 |
| | Library→South | ✅ | 709.0 m | 40 | 63.5% | 36.5% | 0 |
| | PJ→Library | ✅ | 719.9 m | 30 | 65.2% | 34.8% | 0 |
| | Demo→FSKTM | ✅ | 1,376.1 m | 90 | 88.2% | 11.8% | 0 |
| **B. Roads 5×** | Library→Science | ✅ | 288.6 m (+6.9%) | 7 | 17.9% | 82.1% | 0 |
| | Library→South | ✅ | 738.6 m (+4.2%) | 10 | 15.2% | 84.8% | 0 |
| | PJ→Library | ✅ | 763.8 m (+6.1%) | 5 | 10.4% | 89.6% | 0 |
| | Demo→FSKTM | ✅ | 1,489.6 m (+8.2%) | 7 | 6.9% | 93.1% | 0 |
| **C. Roads 8×** | Library→Science | ✅ | 311.2 m (+15.3%) | **0** | 0.0% | 100% | 0 |
| | Library→South | ✅ | 761.2 m (+7.4%) | 3 | 4.5% | 95.5% | 0 |
| | PJ→Library | ✅ | 763.8 m (+6.1%) | 5 | 10.4% | 89.6% | 0 |
| | Demo→FSKTM | ✅ | 1,489.6 m (+8.2%) | 7 | 6.9% | 93.1% | 0 |
| **D. Block no-evidence roads** | Library→Science | ✅ | 269.9 m (±0%) | 24 | 75.0% | 25.0% | 0 |
| | Library→South | ✅ | 709.0 m (±0%) | 40 | 63.5% | 36.5% | 0 |
| | PJ→Library | ✅ | 753.5 m (+4.7%) | 18 | 36.7% | 63.3% | 0 |
| | Demo→FSKTM | ✅ | 1,389.1 m (+0.9%) | 98 | 89.1% | 10.9% | 0 |

**Key observations:**
- **Roads on the routes are almost all "evidence" roads** — policy D barely changes anything (Library routes identical; only the PJ route shifts 4.7%). The routes already run along roads that have OSM footways nearby.
- **B and C dramatically de-road the routes** (75–88% road → 7–18% at 5×, → 0–10% at 8×) at modest distance cost: +4.2% to +8.2% (5×) and +6.1% to +15.3% (8×).
- **Zero individually-critical road edges** on any policy-A route: every road edge has a walking alternative; removing any single one keeps routes reachable.
- Policies B–D keep all four routes reachable with the Stage 5D-B1 snap nodes. The 60 structural bridge roads are preserved by all non-blocking policies.

## 4. Risk evaluation

- **Do higher penalties create unreasonable detours?** No. Maximum observed detour is +15.3% (Library→Science at 8×, the shortest route where a walkway detour costs proportionally more). Typical: +4–8%. These are acceptable walk detours for a pedestrian-preference policy.
- **Does blocking unsupported roads disconnect destinations?** No for the four tested routes (all reachable under D), because tested corridors are evidence-road-rich. But policy D is analytically dangerous in general: 7,358 no-evidence roads include 57% of all roads, and remote areas (medical, sports complex, transit corridors) have OSM-sparse coverage — blocking there risks disconnecting entrances whose only access is a no-evidence road. The Stage 5D-A finding that PJ-gate/Library endpoints were road-only is now mitigated by 5D-B1 snapping, but entrance nodes deep in road-only areas remain a risk. **Recommend against policy D.**
- **Road-only fallback nodes**: after 5D-B1, snapping prefers pedestrian nodes within 50 m, and the fallback (road-only snap) only fires where no pedestrian node exists — acceptable. The remaining issue is route *interiors*, which B/C address via cost, not snapping.
- **Is current data sufficient for a defensible road-cost policy?** A *cost* policy (B or C): yes — it needs no per-edge pedestrian proof, only the reasonable prior "prefer walking infrastructure when available", and its worst case is a bounded detour. A *blocking* policy (D): no — requires per-edge pedestrian-usable evidence the data does not contain. Per-road-type differentiation (e.g. penalize primary roads more than service roads) would require importing context-road data into the app — an approved new dataset, not currently available to the router.
- **What would improve confidence?** (1) Field verification of a sample of "Campus Road" segments actually used by pedestrians; (2) importing OSM road-type data (service vs primary) from a dedicated Overpass export or the context dataset to differentiate penalties; (3) OSM `sidewalk=*` tags on campus roads, which directly encode pedestrian infrastructure; (4) user feedback on route quality once a policy ships.

## 5. Recommendation

**Adopt policy B (road caution multiplier 3× → 5×) as Stage 5D-C**, with policy C (8×) as a tuning alternative if B proves too weak in practice:

- **CORRECTED (see §5a)**: B reduces road share by 48–81 percentage points on the tested routes (75.0→17.9, 63.5→15.2, 65.2→10.4, 88.2→6.9) for ≤ 8.2% distance increase, keeps every route reachable, preserves all 60 structural bridges, requires no new data, and makes no safety claims — it encodes "strongly prefer mapped walking infrastructure" rather than "roads are unsafe".
- C nearly eliminates roads (0–10% share) but the Library→Science +15.3% detour is borderline; it also depends on walking-side connectivity that may not exist in OSM-sparse areas (e.g. Demo→FSKTM still needs 7 road edges even at 8× — those are the structurally necessary ones).
- D is rejected: evidence proxy is too weak to justify blocking, and remote-area disconnection risk is unquantified. Note D's Demo→FSKTM road share *increases* slightly (88.2→89.1) because blocking forces a longer detour whose alternative corridor is still road-based.
- Implementation should be a one-line multiplier change in the cost calculation (road-kind-specific caution multiplier), validated with the standard four-route regression suite plus road-share before/after comparison (the validated comparison script provides the baseline).

## 5a. Follow-up validation (this stage)

The original §3 simulation was an isolated Dijkstra replica. This follow-up validated it against the actual production router:

1. **Policy A vs production, exact routes**: the production `calculateAtlasRouteBetweenNodes` (compiled actual modules, Stage 5D-B1 snap nodes 5965/8051/9249/3908/6921 + entrance 10946) was run on all four routes and compared with the simulation **edge sequence by edge sequence** — all four routes' edge ID lists are **byte-identical** (distances 269.9/709.0/719.9/1,376.1 m, edge counts 32/63/46/102, road counts 24/40/30/90, zero stairs — all match). Production snap nodes confirmed identical to the simulation's.
2. **Policies B, C, D rerun** through the production-validated replica with full edge lists captured (see `stage5db2-validated-policy-comparison.json`). Results match the original simulation exactly.
3. **Corrected road-share reductions** (percentage points, A → B): Library→Science **57.1** (75.0→17.9), Library→South **48.3** (63.5→15.2), PJ→Library **54.8** (65.2→10.4), Demo→FSKTM **81.3** (88.2→6.9). A → C: 75.0 / 59.0 / 54.8 / 81.3. A → D: 0.0 / 0.0 / 28.5 / **−0.9 (increase)**. The original report's "70–79 points" phrasing understated the range; corrected here.
4. **Evidence definition audit** (Policy D): the pedestrian-evidence proxy is *nearby OSM footway geometry only* — a road edge is "evidence" when any vertex of any way in `umPaths.new.json` lies within 15 m of either endpoint node. **No direct evidence exists on any road edge** (zero roads carry OSM accessibility tags, per the Stage 4A kind-guard). Context-road geometry association (89.3% of roads matchable to `um_context.geojson` highway types) is a separate, audit-only association and is NOT used by Policy D. Unmatched roads (7,358) are "no evidence", which means *unknown*, not unsafe. The 15 m proximity is explicitly **not** proof of pedestrian usability — it is a connectivity co-location heuristic.

## 6. Change confirmation

- No production files modified (only `external-datasets/atlas-osm-audit/` written: this report, the simulation script, the original and validated comparison JSONs, and the production-route capture). Build artifacts removed after each run.
- `npx tsc --noEmit`: PASS (verified in final check).
- Stages 5A (stairway block), 5B (limited), 5C (provenance), 5D-B1 (snapping) all preserved — the validation compiled the current production modules and used them unchanged; the replica was proven equivalent by exact edge-sequence comparison.

## Facts vs inference vs simulation (summary)

- **Measured facts**: edge counts, kind distributions, context-road matching rates, route metrics under each policy, critical-edge analysis, snap nodes.
- **Inferred classifications**: Atlas kind semantics (inferred, corroborated); road "evidence" proxy (proximity inference, explicitly not usability proof).
- **Experimental simulations**: policies B, C, D and their route outcomes — none applied to production.
