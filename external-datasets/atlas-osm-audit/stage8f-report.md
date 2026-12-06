# Stage 8F Report: Voice and Haptic Navigation

**Date:** 2026-12-05 · `npx tsc --noEmit`: PASS
**Validation:** `stage8f-validation.cjs` — **41/41 passed**

## Dependencies installed (with user approval)

- `expo-speech@~14.0.0` (first-party Expo SDK 58)
- `expo-haptics@~15.0.0` (first-party Expo SDK 58)

## Production files changed

| File | Backup | Change |
|---|---|---|
| `src/services/voiceHapticsService.ts` | (NEW) | Voice + haptic guidance service |
| `App.tsx` | `.backup-data/App.tsx.stage8f-pre` | Service wiring, settings toggles, lifecycle hooks |
| `package.json` / `package-lock.json` | (dependency change) | Two new first-party dependencies |

No routing, datasets, classifications, tactile data, GPS progress, or arrival logic modified.

## Voice guidance design

- **Announcements**: `start` ("Navigation started to {destination}. {first instruction}."), `instruction` (bucketed: "In a moment: …" ≥ 50 m, "Soon: …" ≤ 50 m, plain text ≤ 15 m), `arrival` ("You have arrived near {name}. This arrival is based on GPS proximity."), `off-route` (reserved).
- **Dedup**: per-session key set (instruction index + bucket) — the same key never repeats; a *different bucket* for the same instruction always speaks (urgency escalation). 10 duplicate GPS updates → 1 speech (tested).
- **No overlap**: expo-speech 14 has no `interrupt` option — `Speech.stop()` is called before every `Speech.speak()`, so a newer announcement replaces a queued one.
- **Lifecycle**: `startVoiceHaptics()` cancels previous speech and clears dedup (destination change → new route can re-announce); `stopVoiceHaptics()` stops speech immediately (STOP/panel-close/destination-change/tactile-route).
- **Mute**: independent `voiceEnabled` state; muting calls `cancelSpeech()` immediately.
- **Graceful failure**: all Speech calls try/catch — TTS failure degrades to silent, never crashes (tested with throwing stubs).

## Haptic feedback design

- `instruction` advancement → `impactAsync(Light)`; `arrival` → `notificationAsync(Success)` — distinct patterns.
- Dedup: same event key vibrates once (10 duplicate updates → 1 vibration, tested).
- Independent `hapticsEnabled` toggle; unsupported devices degrade silently (tested with throwing stubs).
- Haptics is never the sole channel — every haptic co-fires with voice/visual events.

## Navigation settings UI

Two independent, 44-pt-minimum buttons in the live panel (above STOP, which remains prominent): **🔊 Voice ON/OFF** and **📳 Haptics ON/OFF** — text-labelled (not colour-only), with full `accessibilityLabel`s ("Voice guidance on. Tap to mute." / "Haptic feedback on. Tap to disable.").

## Integration wiring (App.tsx)

`startLiveNavigation` → `startVoiceHaptics()` + initial announcement; `stopLiveNavigation` → `stopVoiceHaptics()`; instruction advancement in `processLiveNavigationFix` → `instructionAnnouncement` + `announce` + `pulse`; arrival latch → arrival announcement + success haptic; settings row → toggles. All events ride the existing single GPS watcher and the existing session guard — stale fixes can't announce.

## Validation: 41/41

All 12 required scenarios + 14 wiring assertions: initial announcement, bucketed turn announcements (far/soon/now + escalation + no-overlap stop), duplicate prevention (×10 updates), arrival once, STOP cancels speech, destination change cancels + re-announces, voice mute, haptic instruction (light), haptic arrival (success, distinct), haptic mute, no repeated haptics, graceful speech/haptics failure. Wiring: lifecycle hooks at all points, independent toggles, accessibility labels, text-based settings, STOP prominence, proximity-labelled arrival speech, session-scoped dedup. Regressions: routing 288.62 m, stairs blocked, 18 instructions, 24/157 tactile.

## Full regression battery

`tsc --noEmit` PASS · Stage 8E **45/45** · Stage 8C **42/42** · Stage 8D **51/51** · Stage 8E-1 **32/32**. No existing tests weakened.

## Remaining limitations

- Speech tested via instrumented stubs; real TTS behaviour (voice selection, language, device quirks) needs on-device verification in Expo Go.
- English-only announcements; a Malay string table is a future addition.
- Voice quality/rate at default (1.0); tuning may be wanted after field testing.
- No off-route announcements (the `off-route` event type is reserved for L6).
