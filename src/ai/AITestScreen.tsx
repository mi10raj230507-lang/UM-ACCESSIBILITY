// AITestScreen.tsx — camera detection loop: photo every 5s → Roboflow → results → TTS
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, FlatList, TouchableOpacity } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useLocalSearchParams } from 'expo-router';
import { initDetector, detectPhoto, Detection } from './detector';
import { getAnnouncements } from './announcer';
import { describeScene } from './describer';
import { useVoiceCommands } from './voiceControl';
import { speakItems, stopSpeech, disposeSpeech } from './speech';

const DETECTION_INTERVAL_MS = 5000;

type Phase =
  | 'model-loading'
  | 'camera-ready'
  | 'analyzing'
  | 'detecting'
  | 'stopped'
  | 'error';

export default function App() {
  // VOICE CONTINUATION: /ai-test?autoDescribe=1 arrives from the Home
  // screen after the user said "Describe" there. The Home voice
  // session is aborted on unmount, so this screen auto-starts its own
  // listening session and runs the pending description.
  const { autoDescribe } = useLocalSearchParams<{
    autoDescribe?: string;
  }>();
  const cameraRef = useRef<any>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [status, setStatus] = useState('loading model...');
  const [detections, setDetections] = useState<Detection[]>([]);
  const [toSpeak, setToSpeak] = useState<Detection[]>([]);
  const running = useRef(false);
  const [isRunning, setIsRunning] = useState(false);
  const mounted = useRef(true);
  const describing = useRef(false);
  const [description, setDescription] = useState('');
  const [isDescribing, setIsDescribing] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const lastDescription = useRef('');
  // Guards against duplicate auto-continuation (param re-eval,
  // re-renders) — the pending description runs at most once.
  const autoDescribeStarted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      running.current = false;
      describing.current = false;
      disposeSpeech();
    };
  }, []);

  // 1. init model once
  useEffect(() => {
    initDetector()
      .then(() => {
        if (mounted.current) setStatus('camera ready');
      })
      .catch((e) => {
        if (mounted.current) setStatus('model error: ' + e.message);
      });
  }, []);

  // VOICE CONTINUATION (autoDescribe): when navigated here from the
  // Home screen after a spoken "Describe", wait for (1) this screen
  // to be mounted, (2) camera permission granted, and (3) the route
  // transition to settle — then auto-start speech recognition and
  // run the SAME describeSceneTap() handler the manual button uses.
  // The ref guard guarantees it executes at most once.
  useEffect(() => {
    if (autoDescribe !== '1' || autoDescribeStarted.current) {
      return;
    }
    if (!permission?.granted) {
      // Camera permission not yet granted: retry when it flips.
      return;
    }
    autoDescribeStarted.current = true;

    const continuation = async () => {
      // 3. let the navigation transition finish before capturing.
      await new Promise((r) => setTimeout(r, 600));
      if (!mounted.current) return;
      setStatus('voice continuation: listening for describe…');
      // 4. auto-start speech recognition.
      const started = await voiceRef.current?.startWithPermission();
      if (!started) return;
      if (!mounted.current) return;
      // 5. run the pending description through the manual handler.
      setStatus('voice continuation: describing…');
      describeSceneTap();
    };
    continuation();
  }, [autoDescribe, permission?.granted]);

  // speech goes through the shared app-wide queue (src/ai/speech.ts)
  function speakAnnouncements(items: Detection[]) {
    speakItems(items.map((d) => ({ text: `${d.label} detected` })));
  }

  // 2. the photo-loop — single instance, guarded, cancellable
  async function loop() {
    if (running.current) return; // prevent double-loops
    running.current = true;
    setIsRunning(true);
    setStatus('detection running');
    try {
      while (running.current) {
        if (!cameraRef.current) {
          await new Promise((r) => setTimeout(r, 300));
          continue;
        }
        setStatus('analyzing image');
        const photo = await cameraRef.current.takePictureAsync({
          quality: 0.5,
          skipProcessing: true,
          base64: true,
        });
        const results = await detectPhoto(photo);
        if (!mounted.current || !running.current) break;
        const spoken = getAnnouncements(results);
        setToSpeak(spoken);
        setDetections(results);
        if (spoken.length > 0) {
          speakAnnouncements(spoken);
          setStatus(`objects detected: ${results.length}`);
        } else {
          setStatus(`detection running — ${results.length} objects`);
        }
        // wait for the interval, in small steps so Stop reacts immediately
        const deadline = Date.now() + DETECTION_INTERVAL_MS;
        while (running.current && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 250));
        }
      }
    } catch (e: any) {
      if (mounted.current) setStatus('API error: ' + e.message);
      running.current = false;
      setIsRunning(false);
    } finally {
      if (mounted.current && !running.current) {
        setStatus('detection stopped');
      }
    }
  }

  function stopLoop() {
    running.current = false;
    setIsRunning(false);
    setStatus('detection stopped');
  }

  // Voice commands — recognition and TTS share the audio session, so the
  // onStopSpeech (stopSpeech) runs before any command that speaks.
  const voice = useVoiceCommands({
    onDescribe: () => {
      // DEBUG FEEDBACK (Issue: voice Describe produced no output):
      // proves the dispatch reached this stage, and exposes silent
      // guard returns (already-running / camera ref missing).
      if (describing.current) {
        setStatus('voice: describe skipped — already running');
        return;
      }
      if (!cameraRef.current) {
        setStatus('voice: describe skipped — camera not ready');
        return;
      }
      setStatus('voice: dispatching describe…');
      describeSceneTap();
    },
    onRepeat: () => {
      const text = lastDescription.current;
      if (text) speakAnnouncements([{ label: text, confidence: 1, bbox: { left: 0, top: 0, right: 0, bottom: 0 }, timestamp: Date.now() }]);
    },
    onStopSpeech: () => {
      stopSpeech();
    },
    onStartDetection: () => {
      if (!running.current) loop();
    },
    onStopDetection: () => {
      if (running.current) stopLoop();
    },
    onListeningChange: (listening) => {
      if (mounted.current) setIsListening(listening);
    },
    onTranscript: (transcript, command) => {
      if (!mounted.current) return;
      // DEBUG FEEDBACK: shows the recognised text and whether the
      // matcher classified it as a command.
      if (transcript === null) {
        setStatus('voice: listening restarted');
        return;
      }
      setStatus(
        command !== null
          ? `voice heard: "${transcript}" → command recognised`
          : `voice heard: "${transcript}" (no command)`
      );
    },
    onError: (message) => {
      if (mounted.current) setStatus(message);
    },
  });
  // Mirror for the autoDescribe continuation effect (declared before
  // the hook in source order; refs read the current value).
  const voiceRef = useRef(voice);
  voiceRef.current = voice;

  // On-demand Gemini scene description — runs only when tapped,
  // never inside the 5s Roboflow detection loop.
  async function describeSceneTap() {
    if (describing.current || !cameraRef.current) return;
    describing.current = true;
    setIsDescribing(true);
    setDescription('');
    setStatus('Analysing surroundings...');
    try {
      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.5,
        skipProcessing: true,
        base64: true,
      });
      const text = await describeScene(photo.base64 ?? '');
      if (!mounted.current) return;
      lastDescription.current = text;
      setDescription(text);
      setStatus('scene described');
      speakAnnouncements([
        { label: text, confidence: 1, bbox: { left: 0, top: 0, right: 0, bottom: 0 }, timestamp: Date.now() },
      ]);
    } catch (e: any) {
      if (mounted.current) {
        setDescription('');
        setStatus('description failed: ' + (e?.message ?? 'unknown error'));
      }
    } finally {
      describing.current = false;
      if (mounted.current) setIsDescribing(false);
    }
  }

  if (!permission?.granted) {
    return (
      <View style={styles.center}>
        <TouchableOpacity
          style={[styles.actionButton, styles.describeButton]}
          onPress={requestPermission}
          accessibilityLabel="Allow camera access"
        >
          <Text style={styles.actionButtonText}>📷 Allow camera access</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <CameraView ref={cameraRef} style={styles.camera} facing="back" />

      {/* STATUS STRIP: camera readiness / detection status /
          listening state, colour-coded and large enough to read. */}
      <View style={styles.statusRow}>
        <View
          style={[
            styles.statusPill,
            permission?.granted ? styles.pillOk : styles.pillIdle,
          ]}
        >
          <Text style={styles.pillText}>
            {permission?.granted ? '📷 Camera ready' : '📷 Camera…'}
          </Text>
        </View>
        <View
          style={[
            styles.statusPill,
            isRunning ? styles.pillActive : styles.pillIdle,
          ]}
        >
          <Text style={styles.pillText}>
            {isRunning ? '🛡 Detecting' : '🛡 Detection off'}
          </Text>
        </View>
        <View
          style={[
            styles.statusPill,
            isListening ? styles.pillAlert : styles.pillIdle,
          ]}
        >
          <Text style={styles.pillText}>
            {isListening ? '🎙 Listening' : '🎙 Voice off'}
          </Text>
        </View>
      </View>
      <Text style={styles.status} accessibilityLiveRegion="polite">
        {status}
      </Text>

      <TouchableOpacity
        style={[styles.actionButton, styles.detectionButton, isRunning && styles.buttonActive]}
        onPress={isRunning ? stopLoop : loop}
        accessibilityLabel={isRunning ? 'Stop obstacle detection' : 'Start obstacle detection'}
      >
        <Text style={styles.actionButtonText}>
          {isRunning ? '■ Stop Detection' : '▶ Start Detection'}
        </Text>
      </TouchableOpacity>
      <TouchableOpacity
        style={[
          styles.actionButton,
          styles.describeButton,
          isDescribing && styles.buttonDisabled,
        ]}
        onPress={describeSceneTap}
        disabled={isDescribing}
        accessibilityLabel={
          isDescribing ? 'Describing surroundings' : 'Describe surroundings with AI'
        }
      >
        <Text style={styles.actionButtonText}>
          {isDescribing ? '⏳ Analysing surroundings…' : '👁 Describe Scene'}
        </Text>
      </TouchableOpacity>
      <TouchableOpacity
        style={[
          styles.actionButton,
          styles.voiceButton,
          isListening && styles.buttonAlert,
        ]}
        onPress={() =>
          isListening ? voice.stopListening() : voice.startWithPermission()
        }
        accessibilityLabel={
          isListening ? 'Stop voice assistant listening' : 'Start voice assistant listening'
        }
      >
        <Text style={styles.actionButtonText}>
          {isListening ? '🎙 Listening — tap to stop' : '🎙 Voice Assistant'}
        </Text>
      </TouchableOpacity>
      {description ? (
        <View style={styles.descriptionBox}>
          <Text style={styles.descriptionTitle}>Scene description</Text>
          <Text style={styles.descriptionText}>{description}</Text>
        </View>
      ) : null}
      <FlatList
        data={detections}
        keyExtractor={(d, i) => i.toString()}
        renderItem={({ item }) => {
          const willSpeak = toSpeak.some((t) => t.label === item.label);
          return (
            <Text style={styles.item}>
              {willSpeak ? '🔊' : '✖'} {item.label} —{' '}
              {Math.round(item.confidence * 100)}%
            </Text>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingTop: 30 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  camera: { flex: 1 },
  statusRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingHorizontal: 10,
    paddingTop: 8,
  },
  statusPill: {
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 4,
    backgroundColor: '#EEF2F7',
  },
  pillOk: { backgroundColor: '#DCFCE7' },
  pillActive: { backgroundColor: '#DBEAFE' },
  pillAlert: { backgroundColor: 'rgba(220, 38, 38, 0.15)' },
  pillIdle: { backgroundColor: '#EEF2F7' },
  pillText: { fontSize: 11, fontWeight: '600', color: '#1F2937' },
  status: { padding: 8, fontSize: 14, fontWeight: 'bold' },
  item: { padding: 4, fontSize: 14 },
  actionButton: {
    marginHorizontal: 10,
    marginVertical: 4,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 52, // accessible touch target
  },
  detectionButton: { backgroundColor: '#D97706' },
  describeButton: { backgroundColor: '#0284C7' },
  voiceButton: { backgroundColor: '#7C3AED' },
  buttonActive: { backgroundColor: '#B91C1C' },
  buttonAlert: { backgroundColor: '#DC2626' },
  buttonDisabled: { opacity: 0.6 },
  actionButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  descriptionBox: {
    margin: 8,
    padding: 10,
    backgroundColor: 'rgba(0,0,0,0.05)',
    borderRadius: 10,
  },
  descriptionTitle: { fontSize: 12, fontWeight: 'bold', opacity: 0.6 },
  descriptionText: { fontSize: 15, lineHeight: 21 },
});
