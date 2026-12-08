// voiceControl.ts — always-listening voice command recognition via expo-speech-recognition
import { useEffect, useRef } from 'react';
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from 'expo-speech-recognition';

export interface VoiceCommandHandlers {
  /** "describe surroundings" — trigger Gemini scene description */
  onDescribe: () => void;
  /** "repeat" — repeat the latest spoken description */
  onRepeat: () => void;
  /** "stop" — stop current speech */
  onStopSpeech: () => void;
  /** "start detection" — start object detection */
  onStartDetection: () => void;
  /** "stop detection" — stop object detection */
  onStopDetection: () => void;
  /** Called whenever listening starts/stops so the UI can reflect it */
  onListeningChange?: (listening: boolean) => void;
  /** Called on recognition errors (non-fatal ones restart automatically) */
  onError?: (message: string) => void;
  /** Called with the RAW transcript of every utterance, and null for
   *  non-command speech — lets the UI show what was heard. */
  onTranscript?: (transcript: string | null, command: VoiceCommandName | null) => void;
}

/** The five supported commands, for UI display and feedback. */
export const VOICE_COMMANDS: Array<{ name: VoiceCommandName; label: string }> = [
  { name: 'onDescribe', label: 'Describe surroundings' },
  { name: 'onRepeat', label: 'Repeat' },
  { name: 'onStopSpeech', label: 'Stop' },
  { name: 'onStartDetection', label: 'Start detection' },
  { name: 'onStopDetection', label: 'Stop detection' },
];

export type VoiceCommandName =
  | 'onDescribe'
  | 'onRepeat'
  | 'onStopSpeech'
  | 'onStartDetection'
  | 'onStopDetection';

const COMMANDS: Array<{ phrases: string[]; action: VoiceCommandName }> = [
  {
    // All five spoken forms of the describe command (Issue 2):
    // "Describe surroundings", "Describe scene", "Describe my
    // surroundings", "What is around me", "What's around me".
    // The matcher normalises "what's" → "what is" first, so the
    // contracted form matches the same phrase.
    phrases: [
      'describe surroundings',
      'describe scene',
      'describe my surroundings',
      'what is around me',
      'whats around me',
      'what around me',
      'what is this',
      'describe',
      'surroundings',
      'scene',
    ],
    action: 'onDescribe',
  },
  { phrases: ['repeat', 'again'], action: 'onRepeat' },
  { phrases: ['stop speech', 'stop talking', 'quiet', 'stop'], action: 'onStopSpeech' },
  { phrases: ['start detection', 'start detecting'], action: 'onStartDetection' },
  { phrases: ['stop detection', 'stop detecting'], action: 'onStopDetection' },
];

/**
 * Order matters: "stop detection" must be checked before the bare "stop".
 * Matching is substring-based on the lowercased transcript, so partial
 * utterances from streaming recognition still match.
 */
function matchCommand(transcript: string): VoiceCommandName | null {
  // strip punctuation so "Stop." / "Stop," from recognizers still match,
  // and expand contractions so "What's around me" → "what is around me"
  const cleaned = transcript
    .toLowerCase()
    .replace(/[.,!?;:]+/g, ' ')
    .replace(/what's/g, 'what is')
    .replace(/n't/g, ' not')
    .replace(/'/g, ' ')
    .trim();
  const text = ` ${cleaned} `;
  // longest phrase first so "stop detection" wins over "stop"
  const sorted = [...COMMANDS].sort(
    (a, b) => Math.max(...b.phrases.map((p) => p.length)) - Math.max(...a.phrases.map((p) => p.length))
  );
  for (const cmd of sorted) {
    if (cmd.phrases.some((p) => text.includes(` ${p} `))) {
      return cmd.action;
    }
  }
  return null;
}

/**
 * Starts continuous voice command listening. Speech recognition and TTS
 * share the audio session, so the caller must Speech.stop() BEFORE firing
 * a command that will speak (handled by the hook's onStopSpeech flows).
 */
export function useVoiceCommands(handlers: VoiceCommandHandlers) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const startedRef = useRef(false);

  useSpeechRecognitionEvent('result', (event) => {
    const transcript = event.results?.[0]?.transcript ?? '';
    if (!transcript) return;
    const command = matchCommand(transcript);
    // Surface every utterance to the UI (commands and non-commands
    // alike) so the user sees what was recognised.
    handlersRef.current.onTranscript?.(transcript, command);
    if (!command) return;
    // stop any current speech immediately so the response is audible
    handlersRef.current.onStopSpeech();
    switch (command) {
      case 'onDescribe':
        handlersRef.current.onDescribe();
        break;
      case 'onRepeat':
        handlersRef.current.onRepeat();
        break;
      case 'onStartDetection':
        handlersRef.current.onStartDetection();
        break;
      case 'onStopDetection':
        handlersRef.current.onStopDetection();
        break;
    }
  });

  useSpeechRecognitionEvent('error', (event) => {
    // "no-speech" and "aborted" are normal in continuous listening;
    // anything else is reported and listening restarts below on 'end'.
    if (event.error !== 'no-speech' && event.error !== 'aborted') {
      handlersRef.current.onError?.(`voice error: ${event.error}`);
    }
  });

  useSpeechRecognitionEvent('end', () => {
    // continuous mode: restart unless we intentionally stopped
    if (startedRef.current) {
      startListening();
    }
  });

  function startListening() {
    if (startedRef.current) return;
    startedRef.current = true;
    handlersRef.current.onListeningChange?.(true);
    ExpoSpeechRecognitionModule.start({
      lang: 'en-US',
      continuous: true,
      interimResults: false,
      maxAlternatives: 1,
      requiresOnDeviceRecognition: false,
    });
  }

  async function startWithPermission() {
    const perms = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!perms.granted) {
      handlersRef.current.onError?.('microphone/speech permission denied');
      return false;
    }
    startListening();
    return true;
  }

  function stopListening() {
    startedRef.current = false;
    handlersRef.current.onListeningChange?.(false);
    ExpoSpeechRecognitionModule.abort();
  }

  // cleanup on unmount
  useEffect(() => {
    return () => {
      startedRef.current = false;
      ExpoSpeechRecognitionModule.abort();
    };
  }, []);

  return { startWithPermission, stopListening };
}
