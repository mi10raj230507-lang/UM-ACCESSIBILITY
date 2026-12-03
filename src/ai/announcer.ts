// announcer.ts — decides which detections should be spoken (threshold + cooldown)
import type { Detection } from './types';

const CONFIDENCE_THRESHOLD = 0.6;
const COOLDOWN_MS = 5000;

// label -> timestamp of last announcement
const lastAnnounced: Record<string, number> = {};

export function getAnnouncements(detections: Detection[], now: number = Date.now()): Detection[] {
  const toSpeak: Detection[] = [];
  for (const d of detections) {
    if (d.confidence < CONFIDENCE_THRESHOLD) continue;   // rule 1: too unsure
    const last = lastAnnounced[d.label] || 0;
    if (now - last < COOLDOWN_MS) continue;              // rule 2: said it recently
    lastAnnounced[d.label] = now;                        // mark as announced
    toSpeak.push(d);
  }
  return toSpeak;
}