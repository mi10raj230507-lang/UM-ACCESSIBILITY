# Stage 6C: Actual Walkway vs Atlas Graph Validation (READ-ONLY)

**Date:** 2026-12-05
**Script:** `stage6c-walkway-validation.cjs` · Data: `stage6c-walkway-validation.json`
**Compliance:** no production code, routing, graph, or JSON datasets modified; no node merging; no inferred connections created; the 24 field-verified tactile paths and their provenance untouched; no safety or wheelchair-accessibility claims from geometry alone.

---

## 1. Corridor A: Persiaran Bernas (comp 3 ↔ comp 5246)

### Confirmed dataset facts

- Bridge road edge **8211**: nodes **7199 ↔ 7316**, 9.91 m, "Persiaran Bernas", at 3.12282,101.65127 → 3.12289,101.65121.
- Node **7199** (comp 3, library side): incident edges 8085 (road), 8211 (road), **8212 (footpath "Campus Footpath")** — a walking edge terminates *at the road junction*.
- Node **7316** (comp 5246, Anggerik side): incident edges 8211 (road), 8341 (road), **8342 (footpath)** — likewise.
- comp 3 = 4,442 nodes (the campus giant component); comp 5246 = 46 nodes (Anggerik-side island). 287 node pairs between them lie under 60 m.
- **An OSM pedestrian crossing exists at the exact gap**: way **1125095048** (`footway=crossing`, `crossing=unmarked`, 3 vertices) lies within 60 m of the bridge — the only crossing-tagged way in the corridor.

### Geometric observations

Closest comp3↔comp5246 pairs (all at the same junction):
| Pair | Gap | Notes |
|---|---|---|
| 7199 ↔ 6985 | 9.5 m | 6985 has covered walkways 7843/7975 |
| **7199 ↔ 7316** | 10.0 m | **the bridge endpoints themselves — footpaths 8212 and 8342 stop ~10 m apart across the road** |
| 7317 ↔ 7316 | 10.8 m | 7317 has footpath 8212 + stairway 8223 |
| 6750 ↔ 6402 | 11.5 m | covered walkway ↔ footpath |
| 6642 ↔ 6402 | 11.6 m | mixed road/cw ↔ mixed |

### Plausible hypothesis

The footpath edges 8212 and 8342 are the two ends of a real pedestrian crossing of Persiaran Bernas (corresponding to OSM way 1125095048, `crossing=unmarked`). The Atlas pipeline ingested both footpaths but inserted the *road* edge 8211 between their endpoints instead of a walking crossing edge, splitting the walkway network into comp 3 and comp 5246. **This is a missing graph connection at a real, OSM-mapped crossing** — not mere spatial proximity.

### Requires physical verification

Stand at 3.12282,101.65127 and confirm the unmarked crossing exists and is usable (see checklist §5, item 1).

---

## 2. Corridor B: Persiaran Akal candidate pairs

### Confirmed dataset facts — the 7 candidates (ranked by priority)

| # | Road node | Walking node | Gap | Road context | Walking context | Interpretation |
|---|---|---|---|---|---|---|
| 1 | **5506** | 5506 | **0 m** | 6205/6314 (Persiaran Akal) | 6217 footpath | **Same node already shared** — road and footway meet here; the run *starts* at a shared junction |
| 2 | 5606 | 5506 | 2.4 m | 6314/6424/6425 | footpath 6217 @5506 | Adjacent sidewalk — likely a dropped connection |
| 3 | **5937** | 5516 | **3.4 m** | 6672/6804/6805 | footpaths 6215/6326 | Sidewalk alongside; short gap |
| 4 | 5710 | 5506 | 9.7 m | 6424/6548 | footpath 6217 | Parallel sidewalk |
| 5 | 5826 | 5516 | 10.0 m | 6548/6672 | footpaths 6215/6326 | Parallel sidewalk |
| 6 | 6187 | 7262 | 11.0 m | 6949/7096 (Lingkungan Budi) | footpaths 8150/8284 | Junction entry to Lingkungan Budi |
| 7 | 6059 | 5837 | 15.5 m | 6805/6947/6948/6949 | footpaths 6559/6690 | Widest gap — crossing-like |

### OSM context (confirmed)

The walking edges at the candidate nodes match OSM ways **1105144774, 1174634892, 1236896832** — all `footway=sidewalk`. These are **sidewalks running alongside Persiaran Akal**, not crossings. The road run and the sidewalk grid are parallel structures whose nodes were never unified.

### Interpretation (geometric observation + hypothesis)

Candidates 2–5 are **parallel-sidewalk adjacencies**: connecting them would let routes move from road to sidewalk mid-block. Whether that is a *valid pedestrian transition* (kerb ramp present) or an *unsafe shortcut* (stepping into traffic) **cannot be determined from the dataset — physical inspection required**. Candidates 1 (already shared) and 6/7 (junction areas) are more likely genuine junction connections. **No connection should be added before field verification.**

---

## 3. Corridor C: Engineering walking alternative

### Confirmed dataset facts

| Road multiplier | Distance | Edges | Road | Footpath | Covered walkway |
|---|---|---|---|---|---|
| 5× (production) | 475.3 m | 37 | 20 | 6 | 11 |
| **8×** | **631.5 m** | **39** | **10** | **18** | **11** |
| 12× | 631.5 m | 39 | 10 | 18 | 11 |
| 20× | 631.5 m | 39 | 10 | 18 | 11 |

- **The route flips to the walking alternative at exactly 8×** — the gap between 5× and 8×, not 20×. The 5× multiplier is confirmed as the sole reason the road-heavy route is chosen.
- The alternative's full edge sequence is in `stage6c-walkway-validation.json` (first 12 edge IDs: 8835, 8690, 8548, 8408, 8277, 8144, 8024, 7899, 7900, 8023, 7898, 7769…).
- **Integrity checks passed**: 0 node discontinuities along the 39-edge sequence; 26 of 39 edges OSM-matched; longest road run only 48.0 m. **No suspicious or disconnected segments.**
- Trade-off: 156.2 m longer (+33%) for 10 fewer road edges and 23 more pedestrian edges.

### Recommendation

**Retain the alternative for later route-policy evaluation.** It is a complete, verified, OSM-rich walking route. No multiplier change now (per restrictions); if field-walking confirms it is pleasant, an 8–10× road multiplier is the evidence-backed tuning point (not 20× as previously assumed).

---

## 4. Road-only entrance nodes

### Main Library entrance (node 7888) — confirmed facts
- Coordinates: **3.120486, 101.654144**. Exactly one incident edge: **8835 (road, "Campus Road", 14.42 m)**.
- Nearest walking node: **7256 at 36.2 m** (3.120652,101.654424), incident edges 8144 (covered walkway), 8275/8276/8277 (roads); its walking edge matches OSM way 1125127787 (`highway=path`).
- **Geometric observation**: the 36.2 m gap between the entrance node and the covered-walkway node is large; the entrance connector (a real pavement from the library door to the walkway grid) is likely simplified away. Per instructions: entrance node stays exact; no snapping.

### PJ Gate (node 3544) — confirmed facts
- Coordinates: **3.115805, 101.651090**. Incident edges: 4044, 4153 (both road, "Persiaran Akal").
- Nearest walking node: **3908 at 4.5 m** (3.115833,101.651062) with footpaths 4446/4558, matching OSM way 1110317827 (`footway=sidewalk`).
- **Geometric observation**: only 4.5 m separates the gate node from the sidewalk grid — a very likely real-world connector (gate path). Requires field check.

---

## 5. Field-verification checklist (prioritised)

### ⭐ Priority 1 — Persiaran Bernas crossing (Corridor A)
- **Location**: junction of Persiaran Bernas at the library-south approach
- **GPS**: 3.12282, 101.65127 (stand between nodes 7199 and 7316)
- **Node IDs**: 7199 (comp 3) ↔ 7316 (comp 5246); footpaths 8212 / 8342; road bridge 8211
- **Look for**: an unmarked pedestrian crossing (OSM way 1125095048 suggests one exists) — flat crossing, kerb ramps, or informal crossing point
- **Record**: GPS trace walking from footpath 8212's end to footpath 8342's end; photos of the crossing surface and sight lines
- **Add connection if**: a walkable crossing (marked or unmarked with kerb ramps) connects the two footpath ends
- **Keep disconnected if**: the road has a barrier/fence/no safe crossing — comp 3 and 5246 must stay separate

### ⭐ Priority 2 — Persiaran Akal sidewalk connections (Corridor B), in order
1. **3.119078,101.654499** (node 5937 ↔ 5516, 3.4 m): check for a kerb ramp linking sidewalk 6215/6326 to the road junction
2. **3.118835,101.654473** (node 5606 ↔ 5506, 2.4 m): check the sidewalk 6217 connection at the junction mouth
3. **3.11936,101.654549** (node 6187 ↔ 7262, 11 m): junction entry to Lingkungan Budi — look for a paved continuation
4. **3.119297,101.654541** (node 6059 ↔ 5837, 15.5 m): possible crossing point — check carefully
5. Nodes 5710/5826 (9.7/10.0 m): mid-block sidewalk transitions — check kerb ramps
- **Record per site**: GPS trace across the connection, photos of the pavement/kerb, whether it is a designated crossing or informal
- **Add connection if**: a paved, step-free (or ramped) pedestrian transition exists
- **Keep disconnected if**: connecting would route pedestrians across traffic without a crossing

### ⭐ Priority 3 — Entrance approaches
1. **Main Library entrance**: from the library entrance (3.120486,101.654144) walk toward the covered walkway at node 7256 (3.120652,101.654424) — is there a continuous pavement? (36.2 m gap in the graph)
2. **PJ Gate**: from the gate (3.115805,101.651090) to sidewalk node 3908 (4.5 m) — check the gate path surface
- **Record**: GPS traces, photos of surface, presence of ramps/steps
- **Add connector if**: a real walkable path exists (would let entrance routing join the walking network immediately)

### ⭐ Priority 4 — Lingkungan Budi walking alternative (Corridor C)
- **Walk the full 631.5 m alternative** (edge sequence in the JSON; roughly: Library → covered walkways west of Lingkungan Budi → footpaths → Engineering)
- Look for: surface quality, shade, steps, crossings
- **Record**: GPS trace of the whole route, photos at transitions
- **Retain for policy evaluation regardless**; if pleasant, the evidence supports revisiting the multiplier (8× flip point) in a future stage

---

## Fact vs observation vs hypothesis summary

- **Confirmed dataset facts**: all node/edge IDs, coordinates, gaps, component memberships, OSM way tags, the 8× flip point, alternative-route integrity, entrance-node incidents.
- **Geometric observations**: parallel-sidewalk adjacency in corridor B; 36.2 m/4.5 m entrance gaps; footpath endpoints facing each other across road 8211.
- **Plausible hypotheses**: the Persiaran Bernas gap corresponds to real OSM crossing 1125095048; corridor B gaps are pipeline node-deduplication artifacts; entrance gaps represent simplified real connectors.
- **Requiring physical verification**: every proposed connection above. No connection is added, no route is claimed safe, and nothing is wheelchair-verified from this analysis.
