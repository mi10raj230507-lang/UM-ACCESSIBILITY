// AITestScreen.tsx — camera detection loop: photo every 5s → Roboflow → results → TTS
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, Button, FlatList } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Speech from 'expo-speech';
import { initDetector, detectPhoto, Detection } from './detector';
import { getAnnouncements } from './announcer';
import { describeScene } from './describer';
import { useVoiceCommands } from './voiceControl';

const DETECTION_INTERVAL_MS = 5000;

type Phase =
  | 'model-loading'
  | 'camera-ready'
  | 'analyzing'
  | 'detecting'
  | 'stopped'
  | 'error';

export default function App() {
  const cameraRef = useRef<any>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [status, setStatus] = useState('loading model...');
  const [detections, setDetections] = useState<Detection[]>([]);
  const [toSpeak, setToSpeak] = useState<Detection[]>([]);
  const running = useRef(false);
  const [isRunning, setIsRunning] = useState(false);
  const mounted = useRef(true);
  const speaking = useRef(false);
  const pendingSpeech = useRef<Detection[]>([]);
  const describing = useRef(false);
  const [description, setDescription] = useState('');
  const [isDescribing, setIsDescribing] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const lastDescription = useRef('');

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      running.current = false;
      describing.current = false;
      Speech.stop();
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

  const speakAnnouncements = useCallback((items: Detection[]) => {
    pendingSpeech.current.push(...items);
    if (speaking.current) return; // let current speech finish first
    const speakNext = () => {
      const next = pendingSpeech.current.shift();
      if (!next) return;
      speaking.current = true;
      Speech.speak(`${next.label} detected`, {
        onDone: () => {
          speaking.current = false;
          speakNext();
        },
        onError: () => {
          speaking.current = false;
          speakNext();
        },
      });
    };
    speakNext();
  }, []);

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
  // hook's onStopSpeech (Speech.stop) runs before any command that speaks.
  const voice = useVoiceCommands({
    onDescribe: () => {
      if (!describing.current) describeSceneTap();
    },
    onRepeat: () => {
      const text = lastDescription.current;
      if (text) speakAnnouncements([{ label: text, confidence: 1, bbox: { left: 0, top: 0, right: 0, bottom: 0 }, timestamp: Date.now() }]);
    },
    onStopSpeech: () => {
      pendingSpeech.current = [];
      speaking.current = false;
      Speech.stop();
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
    onError: (message) => {
      if (mounted.current) setStatus(message);
    },
  });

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
        <Button title="Allow camera access" onPress={requestPermission} />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <CameraView ref={cameraRef} style={styles.camera} facing="back" />
      <Text style={styles.status}>{status}</Text>
      {isRunning ? (
        <Button title="Stop Detection" onPress={stopLoop} />
      ) : (
        <Button title="Start Detection" onPress={loop} />
      )}
      <Button
        title={isDescribing ? 'Analysing surroundings...' : 'Describe Scene'}
        onPress={describeSceneTap}
        disabled={isDescribing}
      />
      <Button
        title={isListening ? 'Voice: listening (tap to stop)' : 'Voice: off (tap to listen)'}
        onPress={() => (isListening ? voice.stopListening() : voice.startWithPermission())}
      />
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
  status: { padding: 8, fontSize: 14, fontWeight: 'bold' },
  item: { padding: 4, fontSize: 14 },
  descriptionBox: {
    margin: 8,
    padding: 8,
    backgroundColor: 'rgba(0,0,0,0.05)',
    borderRadius: 8,
  },
  descriptionTitle: { fontSize: 12, fontWeight: 'bold', opacity: 0.6 },
  descriptionText: { fontSize: 15, lineHeight: 21 },
});
