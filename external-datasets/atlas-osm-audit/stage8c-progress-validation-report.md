# Stage 8C (L1) Validation Report: GPS Navigation Progress Service

**Date:** 2026-12-05 · `npx tsc --noEmit`: PASS
**Service:** `src/services/navigationProgressService.ts` (new, standalone, pure logic)
**Validation:** `stage8c-progress-validation.cjs` — **42/42 passed** using deterministic coordinates derived from the real Demo→FSKTM route (1,490 m, 102 vertices, 18 instructions).

## Thresholds chosen (all configurable via `ProgressThresholds`)

| Threshold | Default | Rationale |
|---|---|---|
| `lowAccuracyMetres` | 30 m | Below typical urban-canyon worst case; readings worse than this cannot be trusted for advancement (still displayed). |
| `maxProgressJumpMetres` | 100 m | A pedestrian between fixes (3 s) covers ≤ ~15 m; 100 m is ~6× walking speed. Larger jumps indicate GPS teleport, not movement. **Self-recovers**: a rejected jump updates the baseline so progress never freezes. |
| `advanceRadiusMetres` | 15 m | A user counts as "reached" an instruction within 15 m; combined with an along-route proximity check to prevent parallel-segment false qualification. |
| `advanceConfirmations` | 2 | Two consecutive qualifying readings required; a single spurious reading never advances. |

**Limitations documented**: planar-metre projection (accurate at campus scale); nearest-segment projection can ambiguity-flip near intersections/parallel walkways (mitigated: advancement is monotonic + confirmed, so a flip cannot regress or skip); perpendicular distance ≠ progress — the service keeps them strictly separate (`distanceToRouteMetres` vs `alongRouteMetres`).

## Test coverage (all 16 required scenarios + extra)

1. At route start ✅ · 2. Halfway ✅ · 3. Approaching a turn ✅ · 4. Reaching a turn ✅ · 5. Two consecutive qualifying readings (pending → confirm) ✅ · 6. GPS jitter around an instruction (streak resets on drift; re-advances after 2 new readings) ✅ · 7. Accuracy > 30 m (accepted but unreliable; no advancement) ✅ · 8. Invalid/out-of-range coordinates (rejected; state preserved) ✅ · 9. Stationary (index stable after first reading — no flapping) ✅ · 10. Moving backwards (index never regresses) ✅ · 11. Closely spaced turns (monotonic; ≤1 step per confirmation cycle) ✅ · 12. 20 m off-route parallel position (projects; no false advancement) ✅ · 13. Multi-segment walk (progress increases through all segments to route end) ✅ · 14. Final arrival instruction (reaches last index; clamps; never beyond) ✅ · 15. New route reset (fresh state; no contamination; `resetProgress` contract) ✅ · 16. Cleared state (null; restart works) ✅ · **Extra**: impossible jump rejected with self-recovery ✅.

## Bugs found & fixed during validation (in the new service / test script only)

1. **First-reading jump guard** (service): the baseline initialised to 0 rejected a user starting navigation mid-route. Fixed with an `acceptedReadings` counter — the guard applies only after the first accepted reading.
2. **Jump-guard freeze** (service): a rejected jump left the baseline unchanged, so every subsequent reading was also "a jump" — progress froze after one long segment. Fixed: rejected jumps update the baseline; the guard self-recovers.
3. **Test expectation errors** (script): T9/T4/T14 assumed behaviour contradicting real instruction positions (standing 174 m along legitimately advances past a turn at 8.5 m; the final instruction needs its own confirmation readings). Expectations corrected, not the service.

## Regression protection — nothing weakened or changed

- Routing unchanged (Lib→Sci 288.62 m; road 5× / non-road 3× numeric split; stairs blocked).
- Instruction generation unchanged (FSKTM 18 instructions).
- 24 tactile paths / 157 coordinates intact.
- **No existing test was modified**; the change is purely additive (one new service file).
- Full battery re-run: Stage 7B.1 **72/72**, navigation implementation **54/54**, `tsc` PASS.

## Known limitations

- No App.tsx integration (per scope — later stages).
- No arrival detection, off-route detection, voice, or haptics (L2/L4/L5/L6).
- The 2-confirmation rule means ~2 GPS fixes (~6 s) per instruction advance — tunable via `advanceConfirmations`.
- Off-route distance is reported but not acted upon (L6 will consume it).
