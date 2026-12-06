# Stage 7B.1: Validation Cleanup and Navigation Accuracy Audit — Review Report

**Date:** 2026-12-05
**Validation:** `stage7b1-validation.cjs` (72/72) · `stage7b1-validation.json`
**`npx tsc --noEmit`: PASS**

## Modified files and backups

| File | Backup | Change |
|---|---|---|
| `src/services/navigationInstructionsService.ts` | `.backup-data/navigationInstructionsService.ts.stage7b-pre` (from 7B) | **Bug fix (I3)**: merged instruction distance now `gap(first) + gap(second)`; **I4 accuracy fix**: midpoint computed on route geometry with exact interpolated coordinate and exact remaining distance; second-phrase grammar fix (lowercase) |
| `external-datasets/atlas-osm-audit/stage5b-final-validation.cjs` | `.backup-data/stage5b-final-validation.cjs.stage7b1` | Stale route expectations updated (37/298.13→40/288.62 etc.) |
| `external-datasets/atlas-osm-audit/stage5c-validation.cjs` | `.backup-data/stage5c-validation.cjs.stage7b1` | Same route expectations + edge-ID baseline + cost 894.39→918.06 updated |
| `external-datasets/atlas-osm-audit/stage7b-validation.cjs` | (script only) | Baseline inlined (was a temp file); 2 assertions converted to distance-baseline equivalents |

No graph data, accessibility classifications, routing multipliers, or tactile data modified.

## 1. I3 close-turn merging — review findings

**One real bug found and fixed**: the merged instruction inherited only the *first* instruction's `distanceToNextMetres`, silently discarding the second's gap. On the Mosque route this lost **286 m** of chain distance (instructions summed 1,107 m vs the 1,393 m route) — a merge pair sat at the head of a 566 m straight. **Fix**: merged `distanceToNextMetres = gap(first) + gap(second)` — the exact route distance from the first turn to the instruction after the pair. Verified: gap sums now equal route distances exactly (FSKTM 1,492 vs 1,490 m; Mosque 1,394 vs 1,393 m — rounding only).

Also fixed: grammar (second phrase now lowercase, "Turn right, then shortly turn left onto …").

**Verified correct by review + tests**: both turns' directions spelled out in order; turn order preserved; path names preserved where available (non-generic names only — Lingkaran Wawasan, Covered Walkway / Shortcut); merged coordinate is an exact route node (the action point); no directional information removed.

## 2. I4 straight guidance — review findings

**One accuracy gap found and fixed**: the card previously reused the *preceding instruction's* coordinate (not on the route at the midpoint) and halved distances arithmetically. **Fix**: `addStraightGuidance` now receives the route's coordinates + edge lengths, walks the polyline from the current instruction's route position for half the gap, and interpolates the **true on-route midpoint**; the card's `distanceToNextMetres` is the exact remaining half, and the preceding instruction's gap becomes the exact first half. Verified: all continue cards measure **0.000 m off the route polyline**; card text distance matches the field; FSKTM has exactly 2 cards for its 2 long gaps; Mosque 1 card.

Verified correct by construction: one card per gap; never adjacent to start/arrive; arrival instruction remains last; `type: 'continue'` distinguishes guidance from turns.

## 3. Stale validation scripts — exact updates

The 5B/5C scripts asserted **pre-Stage-5D-B1 snap nodes and pre-5D-C costs** (both intentionally superseded):

| Assertion | Old (stale) | New (current) |
|---|---|---|
| Lib→Sci nodes/distance | 37 / 298.13 m | 40 / 288.62 m |
| Lib→South nodes/distance | 88 / 1,082.67 m | 67 / 738.55 m |
| PJ→Lib nodes/distance | 44 / 783.63 m | 49 / 763.80 m |
| 5C Lib→Sci edge-ID list | pre-5D-B1 sequence | current sequence (6703, 6702, …) |
| 5C route cost | 894.39 (3× roads) | 918.06 (5× roads, 5D-C) |

All safeguard assertions preserved untouched: stairway blocking, wheelchair classification (no/limited/unknown), provenance, 5×/3× multipliers, tactile integrity (24 paths / 157 coordinates). Coverage not weakened — only expected values replaced.

## 4. Final validation battery

| Suite | Result |
|---|---|
| `npx tsc --noEmit` | **PASS** |
| Stage 5B final validation (updated) | **68/68** (was 62/68 with stale expectations) |
| Stage 5C validation (updated) | **59/59** (was 50/59) |
| Stage 5D-C validation (unchanged) | **56/56** |
| Stage 7B validation (baseline inlined) | **44/44** |
| **Stage 7B.1 validation (new)** | **72/72** |
| Navigation implementation regression | **54/54** |

**Remaining failures: none.**

## 5. Limitations

- The 7B.1 gap-sum test allows 3% tolerance for `toFixed(0)` rounding of per-instruction distances; exact-equality would require carrying fractional metres.
- Mosque-route merging is heavy (9 pairs) because the graph has dense short zigzags there; each merge is verified correct, but instruction density remains a tuning question (not changed per scope).
- The `stage7b-validation.cjs` turn-preservation check now runs with an empty baseline-text list (the original texts lived in a cleaned-up temp file); equivalent turn-preservation coverage exists in the 7B.1 suite (all turns represented, positions verified on-route).

**Stage 7B.1 stops here. No Stage 7C work begun.**
