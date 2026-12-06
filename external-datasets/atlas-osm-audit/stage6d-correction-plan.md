# Stage 6D: Consolidated Route and Graph Correction Plan

**Date:** 2026-12-05 · READ-ONLY (no production files, routing, datasets, or accessibility data modified)
**Inputs:** Stage 6A route audit, 6B walkway investigation, 6C walkway validation (+ their JSON datasets)
**Companion artifacts:** `stage6d-consolidated-issue-register.json` (machine-readable register), `stage6d-validation-criteria.md` (acceptance criteria)

---

## 1. Consolidated issue register

| ID | Issue | Category | Priority | Key nodes/edges | Location |
|---|---|---|---|---|---|
| **A-1** | Persiaran Bernas crossing missing (comp 3 ↔ comp 5246) | Field candidate | **P1** | nodes 7199/7316/7317; road 8211; footpaths 8212/8342; OSM crossing way 1125095048 | 3.12282,101.65127 |
| **B-1** | Persiaran Akal sidewalks node-disconnected (6 candidate pairs, 2.4–15.5 m) | Field candidate | **P2** | road nodes 5606/5937/5710/5826/6187/6059 ↔ walk nodes 5506/5516/7262/5837; sidewalks 6215/6217/6326 | 3.11881→3.11987,101.65447→101.65462 |
| **C-1** | Engineering route road-heavy despite complete walking alternative (flip at 8×) | Routing policy | **P3** | current run 7391/7247/7246/7390/7518…; alternative 8835/8690/8548/8408/8277… (631.5 m) | 3.11971→3.11873,101.65461→101.65492 |
| **D-1** | Main Library entrance 7888 road-only, 36.2 m walking gap | Destination representation | **P3** | node 7888 (only edge: road 8835, 14.4 m); nearest walking 7256 | 3.120486,101.654144 |
| **D-2** | PJ Gate entrance 3544 road-only, 4.5 m walking gap | Destination representation | **P2** | node 3544 (roads 4044/4153); nearest walking 3908 (sidewalk OSM 1110317827) | 3.115805,101.651090 |
| **E-1** | Engineering/Science faculties have no entrance nodes | Destination representation | **P3** | Engineering snap 6199 (17 m off-centre, road+CW) | — |
| **F-1** | Road edges carry zero pedestrian evidence (kind guard) | Confirmed (by design) | P4 | all 12,976 road edges | — |
| **G-1** | South-Campus detour ×1.86 + 9 no-alternative road edges | Unresolved (pending A-1) | P1* | road run 7470/7469/7584/7705/7834/7965… | corridor A |
| **H-1** | Duplicate destination names (1 fully ambiguous group) | Confirmed (minor) | P4 | "Flat Penyelia" ×2 | — |

*\* G-1 is the route-level symptom of A-1 — resolved by the same correction.*

### Classification rationale (distinguishing evidence levels)

- **A-1, B-1, D-1, D-2** are *field candidates*: the data shows a real-world connection almost certainly exists (OSM crossing tags, 2–15 m gaps between sidewalk and road nodes), but **nothing is physically verified until field evidence is recorded**. No connection is labelled verified.
- **C-1** is a *routing-policy* issue: the walking alternative is fully present and valid in the graph (0 discontinuities, 26/39 OSM-matched); only the 5× multiplier choice makes the router prefer the road.
- **F-1** is a *documented design consequence* (Stage 4A kind guard), not a defect to fix now.
- **G-1** is explicitly *unresolved*: its resolution depends on A-1's field outcome.

## 2. Priority ordering and rationale

**P1 — A-1 (with G-1):** single highest-impact correction. One verified connection reconnects a 46-node walking island, removes up to 210 m of road from the worst route, and cuts the ×1.86 detour. Evidence strength is the highest of all candidates (OSM crossing way at the exact gap).

**P2 — B-1 and D-2:** B-1 has six cheap, likely-valid connections (2–15 m gaps) that would clean up PJ-gate routing; D-2 is a single 4.5 m connector at the same gate. Both are quick field checks.

**P3 — C-1, D-1, E-1:** policy and representation issues. C-1 requires no data change but a multiplier decision backed by walking the alternative; D-1 needs a longer field walk (36 m); E-1 is a data-selection decision (which building represents each faculty).

**P4 — F-1, H-1:** informational/minor; no action required for the demo.

## 3. Implementation sequence

### Phase A — Field verification (no code changes)

| Step | Action | Success criterion |
|---|---|---|
| A1 | Walk Persiaran Bernas crossing (3.12282,101.65127) | GPS trace + photos confirming a walkable crossing (or evidence it must stay disconnected) |
| A2 | Walk the 6 Persiaran Akal pairs (checklist §5 of 6C) | Per-pair verdict: kerb ramp/paved transition yes/no |
| A3 | Walk PJ Gate 4.5 m path and Library 36.2 m approach | Photos + traces |
| A4 | Walk the 631.5 m Engineering alternative | Surface/shade/crossing notes for the C-1 decision |

### Phase B — Dataset corrections (only for field-verified items)

1. Introduce a **`fieldVerifiedConnections` dataset** (new file, provenance-labelled: fromNode, toNode, verifiedBy, verifiedDate, evidence photos) — never edits to `umGraph.json`, OSM files, or tactile data. Mirrors the tactile provenance model: `field-verified` stays a distinct level from `osm-derived`/`atlas-only`.
2. Connections feed routing as edges with caution eligibility and `field-verified` provenance (never accessibility claims — a verified *crossing* is not a wheelchair-verified route).
3. Order: A-1 crossing → D-2 gate path → B-1 verified pairs → D-1 library connector.
4. If the OSM crossing way 1125095048 is confirmed, optionally ingest it through the Stage 4A matching pipeline instead of hand-adding (gains OSM provenance and tags).

### Phase C — Routing-policy improvements

1. C-1: only after Phase A4 — evaluate raising the road multiplier from 5× toward 8–10× (the measured flip point is 8×). Re-run the 5D-B2 policy comparison and the four-route regression; check road-share before/after.
2. No other policy changes.

### Phase D — Destination and entrance improvements

1. E-1: select entrance-bearing buildings for Engineering (e.g. Menara Kejuruteraan) and Science; add as the faculty routing targets (data selection, not code).
2. H-1 (optional): hide context-less duplicate records.

### Phase E — Regression testing

After every phase-B/C/D change: `npx tsc --noEmit`, the 54-test navigation validation, the 22-test bug-fix validation, the Stage 5A–5D-C regression suite (stairs blocked, limited classification, provenance fields, 5×/3×/1× costs, 354 blocked edges, 5,923 matched edges), plus the new corridor acceptance criteria (§ below / `stage6d-validation-criteria.md`).

**Tactile preservation rule (all phases):** the 24 field-verified tactile paths and 157 coordinates are never edited; all new data is additive with its own provenance.

## 4. Risk summary

| Correction | Risk if done wrong | Mitigation |
|---|---|---|
| A-1 crossing | Routes pedestrians across unsafe road | Only add with field evidence (GPS + photos); keep blocked otherwise |
| B-1 connectors | Mid-block shortcuts into traffic | Per-pair verification; reject non-crossing transitions |
| C-1 multiplier | Global route shifts, longer detours elsewhere | 5D-B2 comparison + four-route regression before shipping |
| D-1/D-2 connectors | Minimal (short, verifiable paths) | Field photos; entrance nodes stay exact |
| E-1 faculty targets | Wrong building chosen | Confirm with faculty knowledge before mapping |

## 5. What this plan does NOT do

- No connection is added, merged, or inferred now.
- No route is claimed safe or wheelchair-accessible; connectivity ≠ accessibility.
- No changes to stairs blocking, wheelchair classification, the 5× multiplier, provenance model, or tactile data.
- Production files untouched (verified below).
