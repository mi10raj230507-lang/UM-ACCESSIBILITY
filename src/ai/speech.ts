// speech.ts — central app-wide serialized speech queue.
//
// One audio channel exists per app, so exactly one queue may call
// Speech.speak. AI detection announcements, Gemini scene descriptions,
// voice-command repeats and navigation announcements all flow through
// here.
//
// Ordinary items queue behind whatever is playing (never interrupts).
// Urgent items (safety-relevant: arrival, off-route) interrupt — they
// clear pending ordinary items and speak immediately.
//
// Epoch discipline: every speak chain captures the current epoch; a
// stop/interrupt/unmount bumps it so stale onDone/onError callbacks
// from cancelled utterances cannot resume the old queue.

import * as Speech from 'expo-speech';

export interface SpeechItem {
  text: string;
  /** Urgent items interrupt current speech and clear the queue. */
  urgent?: boolean;
}

let pendingSpeech: SpeechItem[] = [];
let speaking = false;
let epoch = 0;

/** Speak a batch of items. Ordinary items queue; an urgent item interrupts. */
export function speakItems(items: SpeechItem[]): void {
  if (items.length === 0) return;

  const urgent = items.some((item) => item.urgent);
  if (urgent) {
    // Interrupt: invalidate any in-flight chain, drop queued items.
    epoch += 1;
    pendingSpeech = [];
    speaking = false;
    Speech.stop();
  }

  const chainEpoch = epoch;
  pendingSpeech.push(...items);
  if (speaking) return; // ordinary items wait for current speech

  const speakNext = () => {
    // a stop/interrupt/unmount happened since this chain started
    if (chainEpoch !== epoch) return;
    const next = pendingSpeech.shift();
    if (!next) return;
    speaking = true;
    Speech.speak(next.text, {
      language: 'en-US',
      rate: 0.9,
      pitch: 1.0,
      volume: 1.0,
      onDone: () => {
        speaking = false;
        speakNext();
      },
      onError: () => {
        speaking = false;
        speakNext();
      },
    });
  };
  speakNext();
}

/** Stop all speech immediately and drop everything queued. */
export function stopSpeech(): void {
  epoch += 1;
  pendingSpeech = [];
  speaking = false;
  Speech.stop();
}

/** True while an utterance is actively playing. */
export function isSpeaking(): boolean {
  return speaking;
}

/** Release the queue entirely (screen unmount). */
export function disposeSpeech(): void {
  stopSpeech();
}
