# Stage 8G-1 Report: Google Maps-Style Live Navigation Camera

**Date:** 2026-12-05 · `npx tsc --noEmit`: PASS
**Validation:** `stage8g1-validation.cjs` — **56/56 passed**

## Files changed

| File | Backup | Change |
|---|---|---|
| `src/services/navigationCameraService.ts` | (NEW) | Camera controller (pure logic, fully unit-testable) |
| `App.tsx` | `.backup-data/App.tsx.stage8g1-pre` | Camera lifecycle wiring, recenter button, GPS-writer feed, onPanDrag |

No routing, datasets, classifications, tactile data, progress/arrival/voice/haptic behaviour, map colours, or existing tests modified.

## Camera settings used

| Setting | Value | Rationale |
|---|---|---|
| **Pitch (tilt)** | **55°** | Google-Maps-like pedestrian perspective (spec: 50–60°) |
| **Zoom** | **18** | Street-level pedestrian detail |
| **Centre bias** | 35 m ahead along heading | User sits low; route ahead fills the upper screen |
| **Heading source** | GPS heading, only when reliable | Rejects NaN/negative/≥360/stationary (<0.5 m/s); preserves last reliable heading otherwise |
| **Animation** | `animateCamera` duration 600 ms | Gentle; no snap rotations |
| **Throttle** | ≥700 ms between updates AND ≥4 m movement | No jitter from stationary or micro-movement fixes |
| **Overview on STOP** | `fitToCoordinates` (route) or region zoom 16, pitch 0 | Normal map restored |

## How it works

- **START**: `startLiveNavigation` → `enterNavigationCamera(currentFix)` — resets controller, immediately frames the tilted camera (no throttle on first frame).
- **Following**: the *existing single GPS watcher* feeds `processCameraUpdate` (same fix as progress/arrival — camera only reads, never affects them; verified by the interference test running both on identical fixes).
- **Heading stability**: stationary users (speed < 0.5 m/s) never rotate (heading sensors spin while standing); invalid values rejected; last reliable heading preserved; sub-8° changes don't re-animate.
- **Manual pan**: `onPanDrag` during navigation suspends following; the **recenter button** (48-pt blue circle, only visible in camera mode, accessibility-labelled) restores the tilted camera and resumes following immediately (throttle-bypassing).
- **STOP / destination change / tactile route / panel close**: all route through the existing `stopLiveNavigation` → `exitNavigationCamera` → route framing or region restore.
- **GPS errors**: camera feed sits inside the watcher's existing try/catch — no crash; the controller degrades to keeping the last state.

## Validation: 56/56

All required scenarios: T1 START switches to tilted mode (pitch 55/zoom 18/heading/lookahead-centre); T2 follows GPS movement; T3 heading changes rotate; T4 stationary never rotates (5 spinning readings while speed 0); T5 unreliable headings (NaN/-20/400) preserved last heading + 6 unit checks; T6 manual suspension + recenter + resume; T7 STOP restores untilted overview; T8 throttle/no-change suppression; **interference test**: progress (16 advancements) and camera (102 updates) run correctly on identical fixes, final instruction index reached. Wiring: W1–W17 (lifecycle at all hook points, single GPS watcher, recenter button with a11y label, onPanDrag, animateCamera 600 ms, exit frames route, destination/tactile/panel-close resets, styling preserved `#9E9E9E`/`#1976D2`, no 3D-building claims). Regressions: routing 288.62 m, stairs blocked, 18 instructions, L1 low-accuracy blocks advancement, L2 single reading no arrival, 24/157 tactile.

**One service bug found & fixed during validation**: the throttle compared the fix against the *camera centre* (lookahead-biased) rather than the previous *fix*, so same-position fixes always appeared "moved 35 m". Fixed to track `lastFix`.

## Full regression battery

`tsc --noEmit` PASS · 8C **42/42** · 8D **51/51** · 8E **45/45** · 8E-1 **32/32** · 8F **41/41**. No tests weakened.

## Platform-specific limitations

- `Camera { pitch, heading, zoom }` is a **Google-Maps-provider** feature; pitch is ignored on Apple Maps (would need `altitude` conversion). The project uses the default provider — on Android/Google provider the tilt renders; on iOS with Apple Maps the map follows/rotates but stays flat.
- `onPanDrag` fires on drag gestures (Apple/Google differ on inertia events); recenter is always available as the recovery.
- **Device testing required**: the camera's visual behaviour (tilt rendering, animation smoothness, heading sensor quality on real hardware, provider differences) cannot be verified under Node — all logic is validated, but on-device verification in Expo Go is needed before demoing.
- No building extrusion is enabled or claimed — react-native-maps does not expose 3D buildings on this setup.
