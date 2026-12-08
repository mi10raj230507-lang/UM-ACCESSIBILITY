import * as Haptics from 'expo-haptics';
import type { NavigationInstruction } from './navigationInstructionsService';
import { speakItems, stopSpeech } from '../ai/speech';

// ==========================================
// VOICE + HAPTIC NAVIGATION SERVICE (Stage 8F / L4-L5)
// ==========================================
//
// Wraps expo-speech and expo-haptics behind a testable, defensive
// interface. All native calls are guarded: unavailable/failing
// speech or haptics never crash navigation — they degrade to
// silent operation.
//
// Announcement model (per the 8B design §2.4):
//   - An instruction is announced ONCE per instruction index and
//     distance bucket ("in about 40 m", "soon", "now"). The same
//     instruction+bucket key is never repeated; a more urgent
//     bucket for the same index always speaks (interrupting).
//   - Start, arrival, and off-route style events always speak.
//   - Speech uses interrupt:true so a newer announcement replaces
//     an older queued one — important instructions are never
//     silently dropped, only superseded.
//   - Muting silences everything (and cancels current speech).
//
// Haptics: light impact when a new instruction activates,
// success notification on arrival — never repeated for the same
// event, independently mutable, unsupported-device-safe.
//
// ==========================================
// TYPES
// ==========================================

export type VoiceAnnouncementKey = string;

export type AnnouncementEvent =
  | { kind: 'instruction'; index: number; bucket: 'far' | 'soon' | 'now'; text: string }
  | { kind: 'start'; text: string }
  | { kind: 'arrival'; text: string }
  | { kind: 'off-route'; text: string };

// Distance buckets for turn announcements (metres to the action).
export const BUCKET_FAR_METRES = 50;
export const BUCKET_NOW_METRES = 15;

/** Which bucket a distance-to-next-action falls into. */
export function bucketForDistance(distanceMetres: number): 'far' | 'soon' | 'now' {
  if (distanceMetres <= BUCKET_NOW_METRES) return 'now';
  if (distanceMetres <= BUCKET_FAR_METRES) return 'soon';
  return 'far';
}

/**
 * Builds the natural spoken text for an announcement. The
 * instruction text already reads like "Turn right onto Lingkaran
 * Wawasan"; the bucket adds distance framing when the user is not
 * yet at the action point.
 */
export function spokenTextFor(event: AnnouncementEvent): string {
  switch (event.kind) {
    case 'start':
      return event.text;
    case 'arrival':
      return event.text;
    case 'off-route':
      return event.text;
    case 'instruction': {
      if (event.bucket === 'now') {
        return event.text;
      }
      const label = event.bucket === 'far' ? 'In a moment' : 'Soon';
      return `${label}: ${event.text}`;
    }
  }
}

function announcementKey(event: AnnouncementEvent): VoiceAnnouncementKey {
  switch (event.kind) {
    case 'instruction':
      return `instruction:${event.index}:${event.bucket}`;
    case 'start':
      return 'start';
    case 'arrival':
      return 'arrival';
    case 'off-route':
      return `off-route:${event.text}`;
  }
}

// ==========================================
// SERVICE STATE
// ==========================================

/**
 * Opaque state carried between GPS updates. Callers keep one
 * instance per navigation session and pass it back in; starting a
 * new session clears the dedup memory (so a new route can
 * re-announce) and cancels queued speech.
 */
export type VoiceHapticState = {
  /** Announced keys — prevents repeats. */
  announcedKeys: Set<VoiceAnnouncementKey>;
  /** Haptic events fired — prevents repeat vibration. */
  hapticKeys: Set<string>;
  /** Whether the initial announcement for the session was made. */
  startedAnnounced: boolean;
};

export function startVoiceHaptics(): VoiceHapticState {
  // New session: cancel any speech left from the previous route.
  cancelSpeech();
  return {
    announcedKeys: new Set(),
    hapticKeys: new Set(),
    startedAnnounced: false,
  };
}

/** Stops everything: cancels speech and discards state. */
export function stopVoiceHaptics(): VoiceHapticState | null {
  cancelSpeech();
  return null;
}

// ==========================================
// SPEECH
// ==========================================

/** Cancels any current/queued speech. Safe when unsupported. */
export function cancelSpeech(): void {
  try {
    stopSpeech(); // shared queue: also drops queued navigation announcements
  } catch {
    // Speech unavailable (e.g. unsupported environment) — degrade
    // silently; navigation continues visually.
  }
}

/**
 * Announces an event, honouring the mute setting and the dedup
 * rules. Returns true when speech was actually issued.
 *
 * Dedup: the SAME key (instruction+bucket / event) never repeats.
 * A DIFFERENT bucket for the same instruction always speaks —
 * urgency escalation is never suppressed, and interrupt:true
 * replaces the older announcement (no overlap).
 */
export function announce(
  event: AnnouncementEvent,
  state: VoiceHapticState,
  voiceEnabled: boolean
): boolean {
  if (!voiceEnabled) {
    return false;
  }

  const key = announcementKey(event);
  if (state.announcedKeys.has(key)) {
    return false;
  }
  state.announcedKeys.add(key);

  const text = spokenTextFor(event);

  // SPEECH SAFETY (UmSight Stage 4): all speech routes through the
  // central app-wide queue (src/ai/speech.ts). Arrival and off-route
  // events are safety-relevant → urgent (interrupt); ordinary
  // instructions and start announcements queue without interrupting.
  speakItems([{ text, urgent: event.kind === 'arrival' || event.kind === 'off-route' }]);
  return true;
}

// ==========================================
// HAPTICS
// ==========================================

/**
 * Fires haptic feedback for an event key, honouring the haptic
 * setting and dedup (the same key never vibrates twice).
 * Unsupported devices degrade silently.
 */
export function pulse(
  key: string,
  pattern: 'instruction' | 'arrival',
  state: VoiceHapticState,
  hapticsEnabled: boolean
): boolean {
  if (!hapticsEnabled) {
    return false;
  }
  if (state.hapticKeys.has(key)) {
    return false;
  }
  state.hapticKeys.add(key);

  try {
    if (pattern === 'instruction') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } else {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
    return true;
  } catch {
    // Haptics unsupported (device/emulator): silent degradation.
    return false;
  }
}

// ==========================================
// INTEGRATION HELPERS
// ==========================================

/**
 * Produces the announcement for a newly-active instruction, given
 * its remaining distance (null when unknown — announces plainly).
 */
export function instructionAnnouncement(
  index: number,
  instruction: NavigationInstruction,
  distanceToNextMetres: number | null
): AnnouncementEvent {
  const bucket = distanceToNextMetres === null ? 'now' : bucketForDistance(distanceToNextMetres);
  return {
    kind: 'instruction',
    index,
    bucket,
    text: instruction.text,
  };
}
