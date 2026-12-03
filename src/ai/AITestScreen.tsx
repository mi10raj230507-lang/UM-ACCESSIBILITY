// App.tsx — camera photo-loop test: photo every ~1s → detect → show results
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, Button, FlatList } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { initDetector, detectPhoto, Detection } from './detector';
import { getAnnouncements } from './announcer';

export default function App() {
  const cameraRef = useRef<any>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [status, setStatus] = useState('loading model...');
  const [detections, setDetections] = useState<Detection[]>([]);
  const [toSpeak, setToSpeak] = useState<Detection[]>([]);
  const running = useRef(false);

  // 1. init model once
  useEffect(() => {
    initDetector()
      .then(() => setStatus('model ready'))
      .catch((e) => setStatus('model error: ' + e.message));
  }, []);

  // 2. the photo-loop
  async function loop() {
    if (running.current) return; // prevent double-loops
    running.current = true;
    try {
      while (running.current) {
        if (!cameraRef.current) {
          await new Promise((r) => setTimeout(r, 300));
          continue;
        }
        const photo = await cameraRef.current.takePictureAsync({
          quality: 0.5,
          skipProcessing: true,
          base64: true,
        });
        const results = await detectPhoto(photo);
        const spoken = getAnnouncements(results); // filter: what would be spoken
        setToSpeak(spoken);
        setDetections(results);
        // Member 1's TTS will speak `spoken` — for now we show 🔊 vs ✖
        setStatus(`${results.length} objects @ ${new Date().toLocaleTimeString()}`);
        await new Promise((r) => setTimeout(r, 1000)); // ~1/sec
      }
    } catch (e: any) {
      setStatus('loop error: ' + e.message);
      running.current = false;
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
      <Button title="Start detection" onPress={loop} />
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
});