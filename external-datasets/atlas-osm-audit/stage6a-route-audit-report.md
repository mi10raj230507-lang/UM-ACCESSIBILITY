# Stage 6A: Route Quality and Pedestrian Network Audit (READ-ONLY)

**Date:** 2026-12-05
**Script:** `stage6a-route-audit.cjs` (reproducible) · Data: `stage6a-route-audit.json`
**Compliance:** no production files, datasets, routing algorithms, UI, or configuration modified. No road blocking, no cost changes. Proximity to footpaths is never treated as proof of pedestrian safety.

## 1. Route comparison table

| # | Route | Distance | Edges | Road | Footpath | CW | Stairs | Road % | Ped % | OSM-matched | Atlas-only | Detour × |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Main Library → Faculty of Science *(reference)* | 365.9 m | 45 | 10 | 23 | 12 | 0 | **22.2%** | 77.8% | 33 | 12 | 1.16 |
| 2 | Main Library → South Campus (Anggerik) | 697.3 m | 77 | 34 | 16 | 27 | 0 | 44.2% | 55.8% | 41 | 36 | **1.86** |
| 3 | PJ Gate → Main Library | 787.0 m | 45 | 14 | 28 | 3 | 0 | 31.1% | 68.9% | 31 | 14 | 1.30 |
| 4 | Demo → FSKTM Block B | 1,489.6 m | 101 | 7 | 56 | 38 | 0 | **6.9%** | 93.1% | 94 | 7 | 1.42 |
| 5 | Main Library → Ar-Rahman Mosque | 1,392.8 m | 104 | 9 | 86 | 9 | 0 | **8.7%** | 91.3% | 87 | 17 | 1.37 |
| 6 | Main Library → Faculty of Engineering | 557.0 m | 51 | 15 | 28 | 8 | 0 | 29.4% | 70.6% | 33 | 18 | **1.75** |

All six routes reachable; zero stairway edges on every route; all routes `includes-unverified-edges` (0 m confirmed, 100% caution-weighted — no route claims wheelchair accessibility). Eligibility split identical across routes: 0 m confirmed, all caution.

## 2. Suspicious route segments

### S1 — Route 2's 210 m Persiaran Bernas road run — **HIGH (structurally necessary)**
- **Edges**: 7470, 7469, 7584, 7705, 7834, 7965, … (24 consecutive road edges; names Lengkok Bahasa / Persiaran Bernas)
- **Coordinates**: 3.12258,101.65159 → 3.12220,101.65081 (south-west approach to Bangunan Anggerik)
- **Length**: 210.2 m continuous road; 9 of the run's road edges have NO walking edge within 15 m
- **Provenance**: all `atlas-only` (no OSM match — kind guard)
- **Confirmed finding**: pure-walking route between these endpoints is **impossible** (Dijkstra with roads blocked returns null). 86 walking edges exist within 120 m of the run's midpoint, but they don't form a connected through-path to Bangunan Anggerik's side. The router's road use is correct given the graph.
- **Also explains the ×1.86 detour**: the walkway network forces a west-then-south approach via the road.

### S2 — Route 3's 118.8 m Persiaran Akal / Lingkungan Budi run — **MEDIUM**
- **Edges**: 6314, 6424, 6548, 6672, 6805, 6949…; 3.11881,101.65447 → 3.11987,101.65462 (leaving PJ Gate area)
- 2 road edges lack a nearby walking alternative; the run follows the road out of the gate before the walkway network begins. Likely a graph gap at the PJ gate approach (unverified — hypothesis).

### S3 — Route 6's 152.6 m Lingkungan Budi run + ×1.75 detour — **MEDIUM**
- **Edges**: 7391, 7247, 7246, 7390, 7518…; 3.11971,101.65461 → 3.11873,101.65492
- **Confirmed**: an alternative exists — at road multiplier 20× the route becomes 633.8 m (76 m longer) with only 10 road edges vs 20. At the production 5× the router chooses the shorter road-heavy route. The engineering faculty has **no entrance node** (zone centre snapped to node 6199, 17 m from the centre; that node connects road + covered walkway).
- The detour is cost-driven, not data-driven: walking infrastructure exists but is longer.

### S4 — Route 2's 9 road edges with no nearby walking alternative — **covered by S1** (same corridor).

### Non-findings
- Routes 4 and 5 are exemplary: 7–9 road edges (≤ 116 m runs), 87–94 OSM-matched edges, footpaths+walkways 91–93%, moderate detours (×1.37–1.42).
- Route 1 (reference) uses roads only for short crossings (longest run 21.1 m) with zero no-alternative road edges — 77.8% pedestrian.
- No sudden pedestrian↔road transitions are anomalous: transitions are 2–6 per route, all at graph junctions.
- Every road run is `atlas-only` (no OSM tag on any road edge — by the Stage 4A kind guard design).

## 3. Known-good reference comparison

Route 1's distinguishing characteristics: (a) short road runs only (≤ 21 m — crossings/junctions); (b) **zero** road edges lacking a nearby walking alternative; (c) 73% of edges OSM-matched; (d) detour ×1.16 — near-optimal. The problematic routes differ precisely where these properties invert: long continuous road runs (210 m), structurally-missing walkway connectivity (route 2), and cost-driven road preference where a longer walking option exists (route 6). Road percentage alone is not a defect indicator — route 4 at 6.9% road and route 2 at 44.2% both route correctly given the graph; the difference is whether walking alternatives exist.

## 4. Graph limitations — confirmed vs hypothesis

**Confirmed (measured):**
- Route 2's south-campus approach requires the Persiaran Bernas road — no walking path exists in the graph between the library and Bangunan Anggerik without it (blocked-road Dijkstra = null).
- Route 6 has a real walking alternative (633.8 m, mostly walkways) that the 5× multiplier does not prefer.
- Engineering and Science faculties have no entrance nodes — coordinate snapping (node 6199, 17 m off-centre, road+coveredWalkway mix).
- All road runs are atlas-only with no accessibility information (kind guard).
- OSM matching covers walking edges only; road segments never carry OSM evidence (design limitation from Stage 4A).

**Hypotheses (need field/data verification):**
- The Persiaran Bernas corridor likely HAS real pavements on the ground (86 walking edges nearby) but the Atlas walking subgraph doesn't connect them through — either missing sidewalk ways in the source data or pipeline simplification dropped them.
- PJ Gate's walkway approach (route 3's 118.8 m road run) may be a localised graph gap rather than reality.
- The OSM `umPaths.new.json` export may contain sidewalk ways that the Atlas graph failed to ingest (the 494 OSM-only ways from the Stage 3B audit are candidate missing links).

## 5. Routes suitable for further phone testing

1. **Route 1 (Library → Science)** — known-good, already validated on a phone.
2. **Route 4 (Demo → FSKTM Block B)** — 93% pedestrian, entrance-exact, heavily OSM-matched. Best next test.
3. **Route 5 (Library → Mosque)** — 91% pedestrian, entrance-exact, long route exercising the eastern network.
4. **Route 3 (PJ Gate → Library)** — acceptable (69% ped); tests the gate approach — worth walking to verify the S2 road segment has a real pavement.
- **Route 6 (Engineering)** — usable but will feel road-heavy; the faculty has no entrance node, so arrival point is approximate.
- **Route 2 (South Campus)** — functional but structurally road-dependent; route line is correct for the graph, yet the ×1.86 detour and 210 m road run should be field-checked before demoing this destination.

## 6. Recommended fixes (ranked; NOT implemented)

1. **P1 — Fill the south-campus walkway gap**: re-export OSM with `sidewalk`/footway coverage for the Persiaran Bernas corridor (the Stage 3B "494 OSM-only ways" are the likely missing pieces) and extend Atlas-OSM matching to ingest them. Removes route 2's 210 m road run *if* the field reality matches. Requires: new OSM export + field spot-check of the corridor.
2. **P2 — Add entrance nodes for the two faculty zones** (Engineering, Science) or map their main buildings as destinations with entrances; removes coordinate-snap approximation. Requires: choosing the right building per faculty (a data decision, not code).
3. **P3 — Revisit road multiplier for engineering-corridor-class routes** (5× → higher) *only if* field checks confirm the walking alternative (633.8 m) is actually pleasant; otherwise the current 5× is correct.
4. **P4 — Investigate PJ-gate walkway approach** after field verification (S2).

## 7. Data / physical verification needed

- **Field-walk route 2's Persiaran Bernas segment** (3.12258,101.65159 → 3.12220,101.65081): does a continuous pavement exist? Photograph and GPS-trace.
- **Field-walk route 3's Persiaran Akal exit** (from PJ gate 3.11881,101.65447): pavement present?
- **Confirm route 6's alternative corridor** (Lingkungan Budi walking side) is real and usable.
- **Overpass query for sidewalk coverage** along Persiaran Bernas / Persiaran Akal to confirm the missing-ways hypothesis.
- No accessibility or safety claims are made from this audit: all six routes are caution-weighted and unverified for wheelchair use.
