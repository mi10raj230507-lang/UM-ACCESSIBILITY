# Stage 6B: Missing Walkway Data Investigation (READ-ONLY)

**Date:** 2026-12-05
**Script:** `stage6b-walkway-investigation.cjs` (reproducible) + supplementary structural probes · Data: `stage6b-walkway-investigation.json`
**Compliance:** no production files or datasets modified; no new walkway data imported; proximity never treated as proof of connectivity or pedestrian safety.

## Corridor comparison table

| Corridor | OSM ways in area | Unmatched OSM ways | Atlas walking edges in area | Walking components in area | Road-run cause |
|---|---|---|---|---|---|
| A. Persiaran Bernas (Library→South) | 81 | **0** | 160 | **5** (comp 3: 96 nodes; comp 5246: 46; comps 5380/5374/5087: fragments) | **Graph topology: no walking bridge between comp 3 and comp 5246; only road edge 8211 connects them** |
| B. Persiaran Akal (PJ Gate exit) | 105 | 1 (way 1582698005, 22.1 m footway, unconnected to corridor) | 355 | 3 components | **Node-level disconnection: walking nodes exist 2–15 m from every road-edge endpoint but never share nodes** |
| C. Lingkungan Budi (Library→Engineering) | 90 | 1 (same way 1582698005) | 346 | — | **Cost choice, not missing data: alternative exists** |

## Confirmed findings (measured from datasets)

### Corridor A — Persiaran Bernas: walking components are structurally disconnected
- The Library side of campus belongs to walking **component 3**; Bangunan Anggerik (entrance 6644) belongs to **component 5246**. These are separate walking subgraphs.
- In the whole corridor bbox, **exactly one road edge (8211, 9.9 m, "Persiaran Bernas", at 3.12282,101.65127) bridges two walking components** (3 ↔ 5246). Every other connection in the area goes road↔road or stays within a component.
- A high-road-cost routing (50×) from the library's nearest walking node (7256, comp 3) to Anggerik still uses **27 road edges** — the road network is the only bridge.
- **NOT a missing-OSM-data problem**: 0 unmatched OSM ways in the corridor; all 81 OSM ways there are already matched into the Atlas graph. The walkway geometry exists on both sides — the Atlas graph simply has no walking edge joining the two components.
- Three small walking fragments sit inside the corridor: comp 5374 (6 nodes at ~3.12167,101.65255), comp 5087 (3 nodes at ~3.12129,101.65036), comp 5380 (36 nodes at ~3.12514,101.65123). Each touches road nodes (e.g. comp 5374's edges 7675/7803 connect to road-only nodes 6718/6949 at 1.0–1.5 m gaps) but not each other.

### Corridor B — Persiaran Akal: adjacency without connection
- Every road edge in the 118.8 m run (edges 6314, 6424, 6548, 6672, 6805, 6949) has a walking node **2–15 m away** from each endpoint (nodes 5506, 5516, 5837, 7262), and 10 OSM footways pass through the immediate strip — **all 10 already matched into the Atlas graph**.
- Routing from the pedestrian-side node 3908 (PJ gate's nearest walking node, comp 3) still produces the same 118.8 m road run — so this is **not** an endpoint-snapping issue.
- Diagnosis: the walkways and the road run **parallel but never share a node**; the graph lacks the short connector edges (2–15 m) that would join them.

### Corridor C — Engineering: a cost trade-off, not a data gap
- Only 1 unmatched OSM way in the whole area, and it is irrelevant to the corridor.
- The alternative route at 20× road cost: **631.5 m, 39 edges (10 road, 18 footpath, 11 covered walkway), 26 of 39 edges OSM-matched**, path names "Campus Road / Covered Walkway / Shortcut / Campus Footpath". Edge IDs (first 12): 8835, 8690, 8548, 8408, 8277, 8144, 8024, 7899, 7900, 8023, 7898, 7769…
- The current 5× route (475.3 m, 20 road edges) differs mainly by edges 7391, 7247, 7246, 7390, 7518, 7528, 7399, 7255, 7103, 6954 (the Lingkungan Budi road run).
- **The walking alternative exists and is fully represented in the graph** — the router prefers the shorter road route at 5×. This is a policy question, not missing data.

### General findings
- Across all three corridors only **ONE truly unmatched OSM way** exists (way 1582698005, a 22.1 m footway at 3.11877–3.11897, 101.65549–101.65550; endpoints snap to nodes 6331 @10.5 m and 6195 @0 m; no foot/wheelchair/surface tags). The Stage 6A "missing OSM ways" hypothesis is **disconfirmed**: the OSM pedestrian data in these corridors is already inside the Atlas graph.
- Both the Main Library entrance (7888) and PJ Gate (3544) are **road-only nodes** (7888 has exactly one incident edge: road 8835, 14.4 m). Entrance-exact routing therefore always starts/ends on the road network — consistent with the dataset's building-entrance linkage, not a defect introduced by routing.

## Hypotheses (require field/data verification)

- Corridor A's component 3 ↔ 5246 gap likely corresponds to a real-world carriageway crossing (Persiaran Bernas) where the Atlas pipeline created separate walking networks per road side, without crossing edges. **Hypothesis**: real pavements exist on both sides and there is a signalised or at-grade crossing the graph omits.
- Corridor B's 2–15 m node gaps are typical of the Atlas graph's node-deduplication: parallel road and footway polylines were kept geometrically distinct without snapping shared intersections. **Hypothesis**: short connector paths exist on the ground (kerb ramps / crossings) at those node pairs.
- The lone unmatched way 1582698005 is likely a real path with no tags; field-check before importing.

## Most promising missing-walkway connections (candidate list)

| Priority | Connection | Nodes to join | Gap | Expected benefit |
|---|---|---|---|---|
| 1 | Corridor B: walking node 5506/5516 cluster ↔ road node 5606/5710/5826 (Persiaran Akal run) | 6 pairs at 2–10 m | 2–10 m each | Removes the 118.8 m road run on PJ-gate routes |
| 2 | Corridor A: road edge 8211's endpoints (comp 3 side ↔ comp 5246 side) | node pair across 3.12282,101.65127 | ~9.9 m | Enables a walking (crossing) route Library↔South Campus |
| 3 | Corridor A fragments: comp 5374 ↔ road nodes 6718/6949 (1.0–1.5 m gaps) | 4 short connectors | 1–1.5 m | May knit the south walkway grid together |
| 4 | Unmatched way 1582698005 (nodes 6331↔6195) | snap A @10.5 m, B @0 m | 10.5 m | Minor local addition; field-verify first |

## Safest next data-integration approach (recommendation)

1. **Do not bulk-import or auto-generate connectors.** The gaps are small (1–15 m) and represent real-world crossings whose existence is unverified. Auto-snapping nodes within a tolerance could merge parallel road/footway geometry incorrectly (the Stage 4A kind-guard exists precisely to avoid mis-association).
2. **Field-verify the top candidates first** (the 6 Persiaran Akal pairs and the Persiaran Bernas crossing at 3.12282,101.65127): photograph, GPS-trace, confirm whether pedestrian crossings exist. This matches the project's field-verified provenance model (as with tactile data).
3. **If verified, add connectors as a small, explicit, provenance-labelled dataset** — e.g. a `fieldVerifiedConnections` list (fromNode, toNode, verifiedBy, verifiedDate) — rather than editing the Atlas graph or re-running the OSM matcher. This keeps the 24-tactile-path provenance discipline: new connections are `field-verified`, distinct from `osm-derived` and `atlas-only`.
4. **Corridor C needs no data change** — if the walking route is preferred, it is a road-multiplier tuning decision (already audited in 5D-B2: 20× yields the walking route at +33% distance); make that call only after field-walking the 631.5 m alternative.
5. **Way 1582698005**: verify on the ground, then import through the normal Stage 4A matching pipeline (it will gain OSM provenance and any tags) rather than hand-adding.

## Change confirmation

No production files, datasets, routing, or UI modified. Temp build directories removed. All analysis ran on the compiled actual modules and raw JSON data, read-only.
