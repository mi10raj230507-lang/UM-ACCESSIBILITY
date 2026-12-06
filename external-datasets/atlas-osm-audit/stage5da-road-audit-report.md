# Stage 5D-A: Atlas Road-Edge Routing Audit (Read-Only)

**Date:** 2026-12-05
**Script:** `stage5da-road-audit.cjs` (reproducible) + `stage5da-road-audit-data.json` (full data)
**Compliance:** No production files, datasets, routing costs, or eligibility modified. Temp build artifacts removed after execution.

## 1. Road-edge classification and attribute statistics (all 12,976 road edges)

### Phase 1 findings — how roads are identified and handled

- **Identification**: `AtlasEdge.kind === 'road'` — **inferred** from the Atlas edge code 0 (see atlasGraphService). All 12,976 road edges are **named** (0 unnamed); the name is the only distinguishing attribute. There is **no road-type distinction** (no `highway=primary` vs `service` vs `motorway` equivalent) — "Campus Road" (8,918 edges, 69%) is a catch-all label.
- **OSM information on roads**: **zero** road edges carry OSM accessibility matches — by design. The Stage 4A path-kind guard prevents pedestrian OSM ways from decorating road edges. So the router has *no* pedestrian evidence for any road edge today.
- **Router handling**: `getEdgeEligibility()` treats roads identically to footpaths: OSM classification (always `unknown` for roads) → `caution` → traversable at 3× distance cost. No road-specific exclusion or cost logic exists. The only kind-specific rule is the Stage 5A stairway block.
- **Atlas edgeClass on roads**: usable 12,817 / caution 159 / blocked 0 — not used by the router (inferred, not accessibility).

### Statistics

| Metric | Value |
|---|---|
| Road edges | 12,976 (66.7% of 19,450) |
| Named / unnamed | 12,976 / 0 |
| Top names | Campus Road 8,918 (69%) · Lingkaran Wawasan 190 · Lingkungan Budi 157 · Jalan Profesor Diraja Ungku Aziz 128 · Jalan Kerinchi 111 · Jalan Kerinchi Kanan 106 · Federal Highway Motorcycle Lane 92 · Jalan Pantai Baharu 91 |
| Length (m) | min 0.24 · p25 5.11 · **median 10.86** · avg 19.0 · p75 23.6 · p95 64.5 · max 394.65 |
| With OSM accessibility matches | **0** (kind-guard) |
| With pedestrian-evidence proxy (matched-OSM vertex ≤ 15 m from a road node) | 5,530–5,618 depending on exact proxy definition (~43%) |
| Touching a walking edge at a node | 1,994 (15.4%) |
| Bridging two different walking-only components | **60** |
| Both endpoints in the same walking component (parallel to walking routes) | 88 |
| Neither endpoint touching any walking edge (pure road corridors) | 10,982 (84.6%) |

**Bridge road names** (the 60 component-connecting roads): Campus Road 54, Jalan 17/13 3, Jalan 17/9 1, Jalan 16/11 1, Persiaran Bernas 1.

**Classification (descriptive, not safety claims — no pedestrian suitability is inferred from names or Atlas class):**
- *Necessary connectors*: the 60 bridge roads — without them, walking-only components stay fragmented (190 components). Only 60 of 12,976 roads (0.5%) are structurally necessary.
- *Pedestrian-evidence roads*: ~5,530 roads have an OSM pedestrian way vertex within 15 m — they run alongside (or share intersections with) mapped OSM footways. This is proximity evidence, **not** walkability evidence.
- *No pedestrian evidence*: ~7,450 roads, including the 10,982-node pure-road corridors — predominantly the simplified road network topology between campus areas.
- *Potentially unsuitable*: cannot be determined from this dataset. Names like "Federal Highway Motorcycle Lane" (92 edges) suggest unsuitability, but that is a name-based inference only — per the audit rules, no road is claimed safe or unsafe from name or class alone.

## 2. Route-level breakdowns (production router output)

| Route | Distance | Edges | Road | Footpath | Covered walkway | Stairway | Road share | OSM evidence on road edges |
|---|---|---|---|---|---|---|---|---|
| Main Library → Faculty of Science | 298.1 m | 36 | 31 | 1 | 4 | 0 | **86.1%** | 0 of 31 |
| Main Library → South Campus | 1,082.7 m | 87 | 61 | 26 | 0 | 0 | **70.1%** | 0 of 61 |
| PJ Gate → Main Library | 783.6 m | 43 | 34 | 6 | 3 | 0 | **79.1%** | 0 of 34 |
| Demo → FSKTM entrance (10946) | 1,376.1 m | 102 | 90 | 5 | 7 | 0 | **88.2%** | 0 of 90 |

**Road names used on routes**: Library→Science: Campus Road 26, Lengkuk Cendakia 3, Lingkaran Wawasan 2. Library→South: Campus Road 23, Lingkaran Wawasan 21, Susur Panglima 14, Lengkuk Cendakia 3. PJ→Library: Persiaran Akal 25, Campus Road 5, Lingkungan Budi 4. FSKTM: Lingkaran Wawasan 66, Campus Road 21, Lengkuk Cendakia 3.

**Would removing road edges disconnect the routes?** Yes, all four: 70–88% of every route's edges are roads, and the routes' endpoints themselves snap to road-only nodes (Library snap node 7888 and PJ gate 3544 have *only* road edges incident). Removing roads entirely makes every route fail; even the destination snaps fail.

## 3. Connectivity simulation

| Scenario | Components | Largest | Library→Science | Library→South | PJ→Library | →FSKTM entrance |
|---|---|---|---|---|---|---|
| A. Current full graph | 38 | 16,989 | ✅ | ✅ | ✅ | ✅ |
| B. Walking edges only | 284 | 3,326 | ✅* | ❌ | ✅* | ❌ |
| C. Walking + pedestrian-evidence roads (~5,530) | 196 | 8,808 | ✅* | ✅* | ✅* | ✅* |
| D. Walking + all roads | 38 | 16,989 | ✅ | ✅ | ✅ | ✅ |

*\* Scenario B/C marks reflect re-snapping endpoints to the nearest node present in that scenario's graph (within 100 m). With the production router's original snap nodes — which are road-only nodes (Library, PJ gate) — every scenario-C route also **fails** because the snap nodes vanish from the C graph. This is a critical implementation detail, not a marginal one.*

**Honest distance comparison for scenario C (identical production snap nodes)**: routes cannot be computed — snap nodes absent. With re-snapping, C routes are *shorter* (−1% to −32%) only because re-snapping moves endpoints; this is a snap artifact, not a graph-quality gain.

## 4. Key findings

1. **Roads dominate current pedestrian routing**: 70–88% of route edges are roads with zero pedestrian evidence — the router walks campus carriageways by default because road edges are dense, short (median 10.9 m), and cost the same caution multiplier as footpaths.
2. **Only 60 of 12,976 roads (0.5%) are structurally necessary** for walking-network connectivity. The other 12,916 are either parallel alternatives (88 share both endpoints with walking components) or pure road corridors (10,982) never touching walking geometry.
3. **Scenario C (evidence roads) restores connectivity** for the four test routes *if* endpoints re-snap, but fails with production snap nodes — meaning any road-restriction implementation must also handle endpoint snapping, or the routes break.
4. **The Library and PJ-gate destination snaps are road-only nodes** — the destinations themselves are only reachable via road edges in the Atlas graph. There is no walking-only path to them.
5. **No road-type distinction exists in the Atlas data** — "Campus Road" covers 69% of edges, mixing internal service roads with arterials. Distinguishing suitable from unsuitable roads is impossible from Atlas attributes alone; OSM road data (in `um_context.roads`, with `drivable`/`accessible`/`covered` flags, or a new Overpass export) would be needed.
6. **Route cost is distance-only** (× caution) — the router has no way to prefer footpaths over roads when both exist; Dijkstra picks whichever is geometrically shorter.

## 5. Limitations

- The pedestrian-evidence proxy (matched-OSM vertex within 15 m of a road node) is an *audit proxy only* — proximity to a footway does not make a road walkable, and a road lacking nearby OSM footways is not necessarily unwalkable.
- The 38 full-graph components (vs 1 in raw graph analysis) include stairway-blocked nodes per Stage 5A — expected.
- Route-distance comparisons across scenarios are confounded by snap-position differences; only the identical-endpoint test (which fails for C) is authoritative.
- Road safety/unsuitability is **not** assessed — names and Atlas classes are explicitly not treated as safety evidence.

## 6. Recommended next implementation approach (Stage 5D-B)

**Do not exclude road edges.** Exclusion breaks all four production routes (endpoints are road-only nodes) and shatters the graph (284 components). Instead:

1. **Raise the caution multiplier for road edges** (e.g. 3× → 8–10× distance) in `calculateRoutingCost` or `getEdgeEligibility`-adjacent cost logic — this strongly prefers parallel footpaths while keeping roads as connectivity of last resort, and preserves the 60 necessary bridges. Roads remain traversable; nothing is claimed accessible.
2. **Fix endpoint snapping first or simultaneously**: `findNearestAtlasNode` should prefer nodes with incident walking edges when within the snap tolerance, so destinations stop anchoring exclusively to road nodes.
3. Optionally (later, needs new data): tag road edges with OSM road-type/access data from a dedicated Overpass export to distinguish drivable arterials from internal service roads — requires an approved new dataset, not part of 5D-B.
4. Re-validate with before/after route comparisons (the three regression routes + FSKTM) exactly as done in Stages 5A–5C.

## 7. Change confirmation

- **No production files modified** (audit script writes only to `external-datasets/atlas-osm-audit/`); no routing costs or eligibility changed; Stages 5A/5B/5C preserved (all production module behavior re-verified during the audit: stairway blocking, limited classification, provenance fields).
- No datasets modified; no dependencies added. Build directory `.stage5da-build` removed.
- Retained: `stage5da-road-audit.cjs` (reproducible), `stage5da-road-audit-data.json` (full statistics).
- `npx tsc --noEmit`: **PASS** (verified below).
