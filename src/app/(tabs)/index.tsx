import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as Linking from 'expo-linking';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import {
  useVoiceCommands,
  VOICE_COMMANDS,
  type VoiceCommandName,
} from '@/ai/voiceControl';
import { speakItems, stopSpeech } from '@/ai/speech';

// UmSight brand palette — deep forest green primary, white/neutral
// surfaces, distinct harmonious accent colours per function.
const BRAND = {
  green: '#166534', // primary
  greenDark: '#14532D',
  greenLight: '#DCFCE7',
  blue: '#0284C7', // navigate accent
  blueLight: '#E0F2FE',
  sky: '#38BDF8', // describe accent
  skyLight: '#E0F2FE',
  amber: '#D97706', // detect accent
  amberLight: '#FEF3C7',
  purple: '#7C3AED', // voice accent
  purpleLight: '#EDE9FE',
  red: '#DC2626', // SOS
  redDark: '#7F1D1D',
  white: '#FFFFFF',
  text: '#1F2937',
};

/** Command examples for the accessible command-card list —
 * presentation data only; recognition logic lives in voiceControl. */
const VOICE_COMMAND_EXAMPLES: Array<{ icon: string; label: string; hint: string }> = [
  {
    icon: '👁',
    label: 'Describe surroundings',
    hint: 'The camera describes what is around you',
  },
  {
    icon: '🔁',
    label: 'Repeat',
    hint: 'Says the last description again',
  },
  {
    icon: '✋',
    label: 'Stop',
    hint: 'Stops the current speech immediately',
  },
  {
    icon: '▶️',
    label: 'Start detection',
    hint: 'Begins obstacle detection',
  },
  {
    icon: '⏹',
    label: 'Stop detection',
    hint: 'Ends obstacle detection',
  },
];

const SOS_NUMBER = '999';

/** A friendly label for a recognised command, for display + spoken feedback. */
function commandFeedbackLabel(command: VoiceCommandName): string {
  return VOICE_COMMANDS.find((c) => c.name === command)?.label ?? command;
}

export default function HomeScreen() {
  const router = useRouter();
  const [isListening, setIsListening] = useState(false);
  const [lastTranscript, setLastTranscript] = useState<string | null>(null);
  const [lastCommand, setLastCommand] = useState<VoiceCommandName | null>(null);
  const mounted = useRef(true);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      mounted.current = false;
    };
  }, []);

  const voice = useVoiceCommands({
    onDescribe: () => {
      // DEBUG FEEDBACK (Issue: voice Describe produced no output on
      // some screens): Home's describe command NAVIGATES to the AI
      // screen — the description itself runs there. The autoDescribe
      // parameter tells the AI screen to auto-start listening and
      // run the pending description (VOICE CONTINUATION), so the
      // user does not need to repeat the command.
      setStatus('voice: describe → opening AI Assistant');
      router.push({
        pathname: '/ai-test',
        params: { autoDescribe: '1' },
      });
      speakItems([
        { text: 'Opening the vision assistant. Preparing to describe your surroundings.' },
      ]);
    },
    onRepeat: () => {
      speakItems([
        { text: 'Please open the vision assistant first, then say describe surroundings.' },
      ]);
    },
    onStopSpeech: () => {
      stopSpeech();
    },
    onStartDetection: () => {
      router.push('/ai-test');
      speakItems([{ text: 'Opening the vision assistant.' }]);
    },
    onStopDetection: () => {
      speakItems([{ text: 'Detection is not running on this screen.' }]);
    },
    onListeningChange: (listening) => {
      if (mounted.current) setIsListening(listening);
    },
    onTranscript: (transcript, command) => {
      if (!mounted.current) return;
      setLastTranscript(transcript);
      setLastCommand(command);
      // DEBUG FEEDBACK: matcher classification for every utterance.
      setStatus(
        command !== null
          ? 'voice: command recognised'
          : 'voice: no command — checking destinations…'
      );
      if (command !== null) {
        speakItems([{ text: commandFeedbackLabel(command) }]);
      }
    },
    onError: (message) => {
      if (mounted.current) setLastTranscript(message);
    },
  });

  const toggleVoice = useCallback(() => {
    if (isListening) {
      voice.stopListening();
    } else {
      voice.startWithPermission();
    }
  }, [isListening, voice]);

  /** Opens the phone dialler with 999 — never places the call silently. */
  const openSosDialler = useCallback(() => {
    Linking.openURL(`tel:${SOS_NUMBER}`).catch(() => {
      speakItems([
        { text: 'Emergency number 9 9 9. No phone dialler is available on this device.' },
      ]);
    });
  }, []);

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator
        >
          {/* HEADER */}
          <View style={styles.header}>
            <View style={styles.logoBadge}>
              {/* Accessibility-inspired symbol: person + path (white) */}
              <ThemedText style={styles.logoGlyph}>🚶</ThemedText>
            </View>
            <ThemedText type="title" style={styles.brandTitle}>
              UmSight
            </ThemedText>
            <ThemedText type="subtitle" style={styles.welcomeHeading}>
              Explore your campus with confidence.
            </ThemedText>
            <ThemedText type="small" style={styles.welcomeSubtitle}>
              Your accessible companion at Universiti Malaya.
            </ThemedText>
          </View>

          {/* A. NAVIGATE CAMPUS — green/blue */}
          <Pressable
            style={({ pressed }) => [styles.functionCard, pressed && styles.cardPressed]}
            onPress={() => router.push('/navigate')}
            accessibilityRole="button"
            accessibilityLabel="Navigate campus. Opens map and walking directions."
          >
            <View style={[styles.iconBadge, { backgroundColor: BRAND.greenLight }]}>
              <ThemedText style={styles.iconGlyph}>📍</ThemedText>
            </View>
            <View style={styles.cardBody}>
              <ThemedText type="smallBold" style={[styles.cardTitle, { color: BRAND.greenDark }]}>
                Navigate Campus
              </ThemedText>
              <ThemedText type="small" style={styles.cardHint}>
                Campus map, walking routes and voice guidance
              </ThemedText>
            </View>
          </Pressable>

          {/* B. DESCRIBE SURROUNDINGS — light blue */}
          <Pressable
            style={({ pressed }) => [styles.functionCard, pressed && styles.cardPressed]}
            onPress={() => router.push('/ai-test')}
            accessibilityRole="button"
            accessibilityLabel="Describe surroundings. Opens the AI camera assistant."
          >
            <View style={[styles.iconBadge, { backgroundColor: BRAND.skyLight }]}>
              <ThemedText style={styles.iconGlyph}>👁</ThemedText>
            </View>
            <View style={styles.cardBody}>
              <ThemedText type="smallBold" style={[styles.cardTitle, { color: BRAND.blue }]}>
                Describe Surroundings
              </ThemedText>
              <ThemedText type="small" style={styles.cardHint}>
                Point the camera and hear an AI description of what is around you
              </ThemedText>
            </View>
          </Pressable>

          {/* C. DETECT OBSTACLES — warm amber */}
          <Pressable
            style={({ pressed }) => [styles.functionCard, pressed && styles.cardPressed]}
            onPress={() => router.push('/ai-test')}
            accessibilityRole="button"
            accessibilityLabel="Detect obstacles. Opens obstacle detection with spoken warnings."
          >
            <View style={[styles.iconBadge, { backgroundColor: BRAND.amberLight }]}>
              <ThemedText style={styles.iconGlyph}>🛡</ThemedText>
            </View>
            <View style={styles.cardBody}>
              <ThemedText type="smallBold" style={[styles.cardTitle, { color: BRAND.amber }]}>
                Detect Obstacles
              </ThemedText>
              <ThemedText type="small" style={styles.cardHint}>
                Continuous obstacle detection with spoken announcements
              </ThemedText>
            </View>
          </Pressable>

          {/* D. VOICE ASSISTANT — purple; the microphone is the
              PRIMARY control: very large, high-contrast, labelled
              "TAP TO SPEAK", with a clear listening state. */}
          <View style={styles.voiceCard}>
            <View style={styles.voiceHeaderRow}>
              <View style={[styles.iconBadge, { backgroundColor: BRAND.purpleLight }]}>
                <ThemedText style={styles.iconGlyph}>🎙</ThemedText>
              </View>
              <ThemedText
                type="smallBold"
                style={[styles.cardTitle, { color: BRAND.purple }]}
              >
                Voice Assistant
              </ThemedText>
            </View>
            <Pressable
              onPress={toggleVoice}
              accessibilityRole="button"
              accessibilityLabel={
                isListening
                  ? 'Stop voice assistant listening'
                  : 'Start voice assistant. Tap, wait for the tone, then say a command.'
              }
              accessibilityHint={
                isListening
                  ? 'Speech recognition is active. Tap again to stop.'
                  : 'Opens the microphone so you can speak a command like describe surroundings or stop.'
              }
              style={({ pressed }) => [
                styles.micButton,
                isListening ? styles.micButtonActive : styles.micButtonIdle,
                pressed && styles.micButtonPressed,
              ]}
            >
              <ThemedText style={styles.micIcon}>{isListening ? '■' : '🎙'}</ThemedText>
            </Pressable>
            {/* Label BELOW the circle (text was clipped inside it on
                Android). Same size, high contrast, always readable. */}
            <ThemedText
              style={[
                styles.micLabelBelow,
                { color: isListening ? BRAND.red : BRAND.purple },
              ]}
            >
              {isListening ? 'LISTENING…' : 'TAP TO SPEAK'}
            </ThemedText>
            <ThemedText type="small" style={styles.listeningStatus}>
              {isListening
                ? 'Listening… say a command'
                : 'Tap the microphone and speak a command'}
            </ThemedText>
            {lastTranscript !== null && (
              <ThemedText
                type="small"
                style={styles.transcript}
                accessibilityLiveRegion="polite"
              >
                {lastCommand !== null
                  ? `Heard: "${lastTranscript}" — command: ${commandFeedbackLabel(lastCommand)}`
                  : `Heard: "${lastTranscript}" — no command`}
                {status ? ` · ${status}` : ''}
              </ThemedText>
            )}
            {/* COMMAND EXAMPLES — secondary to the mic: individual
                cards with icon, name and what it does. */}
            <View style={styles.commandList}>
              {VOICE_COMMAND_EXAMPLES.map((cmd) => (
                <View key={cmd.label} style={styles.commandCard}>
                  <Text style={styles.commandIcon}>{cmd.icon}</Text>
                  <View style={styles.commandCardBody}>
                    <ThemedText type="smallBold" style={styles.commandName}>
                      "{cmd.label}"
                    </ThemedText>
                    <ThemedText type="small" style={styles.commandHint}>
                      {cmd.hint}
                    </ThemedText>
                  </View>
                </View>
              ))}
            </View>
          </View>

          {/* E. SOS EMERGENCY — red, prominent, always after the voice card */}
          <Pressable
            style={({ pressed }) => [styles.sosButton, pressed && styles.cardPressed]}
            onPress={openSosDialler}
            accessibilityRole="button"
            accessibilityLabel="Emergency call. Opens the phone dialler with emergency number 9 9 9."
          >
            <View style={[styles.iconBadge, { backgroundColor: 'rgba(255,255,255,0.2)' }]}>
              <ThemedText style={styles.iconGlyph}>📞</ThemedText>
            </View>
            <View style={styles.cardBody}>
              <ThemedText type="smallBold" style={styles.sosTitle}>
                SOS EMERGENCY
              </ThemedText>
              <ThemedText type="small" style={styles.sosNumber}>
                Call 999 — opens the phone dialler
              </ThemedText>
            </View>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    flexDirection: 'row',
  },
  safeArea: {
    flex: 1,
    maxWidth: MaxContentWidth,
  },
  scrollContent: {
    paddingHorizontal: Spacing.three,
    paddingTop: Platform.OS === 'android' ? Spacing.four : Spacing.two,
    paddingBottom: BottomTabInset + Spacing.five,
    gap: Spacing.three,
  },
  header: {
    alignItems: 'center',
    gap: Spacing.one,
    paddingVertical: Spacing.two,
  },
  logoBadge: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: BRAND.green,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.one,
    elevation: 3,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 3 },
  },
  logoGlyph: {
    fontSize: 30,
  },
  brandTitle: {
    textAlign: 'center',
    color: BRAND.greenDark,
    letterSpacing: 0.3,
  },
  welcomeHeading: {
    textAlign: 'center',
    fontWeight: '600',
  },
  welcomeSubtitle: {
    textAlign: 'center',
    opacity: 0.75,
  },
  functionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    borderRadius: Spacing.three,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    backgroundColor: BRAND.white,
    paddingVertical: Spacing.three,
    paddingHorizontal: Spacing.three,
    minHeight: 84,
    elevation: 2,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  cardPressed: {
    opacity: 0.75,
    transform: [{ scale: 0.99 }],
  },
  iconBadge: {
    width: 50,
    height: 50,
    borderRadius: Spacing.two,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconGlyph: {
    fontSize: 24,
  },
  cardBody: {
    flex: 1,
    gap: 2,
  },
  cardTitle: {
    letterSpacing: 0.2,
  },
  cardHint: {
    opacity: 0.8,
  },
  voiceCard: {
    borderRadius: Spacing.three,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    backgroundColor: BRAND.white,
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.three,
    elevation: 2,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  voiceHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    alignSelf: 'flex-start',
    paddingHorizontal: Spacing.one,
  },
  micButton: {
    // Primary control: very large, high-contrast, unmistakable.
    width: 110,
    height: 110,
    borderRadius: 55,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: Spacing.two,
    gap: 4,
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    borderWidth: 3,
    borderColor: BRAND.white,
  },
  micButtonIdle: {
    backgroundColor: BRAND.purple, // purple accent, idle
  },
  micButtonActive: {
    backgroundColor: BRAND.red, // red while listening
  },
  micButtonPressed: {
    opacity: 0.8,
  },
  micIcon: {
    fontSize: 44,
    color: BRAND.white,
  },
  micLabelBelow: {
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 1.5,
  },
  listeningStatus: {
    textAlign: 'center',
  },
  transcript: {
    textAlign: 'center',
    fontStyle: 'italic',
  },
  commandList: {
    alignSelf: 'stretch',
    gap: Spacing.one,
    marginTop: Spacing.two,
  },
  commandCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: Spacing.two,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    backgroundColor: '#F9FAFB',
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.two,
    minHeight: 56,
  },
  commandIcon: {
    fontSize: 20,
  },
  commandCardBody: {
    flex: 1,
    gap: 1,
  },
  commandName: {
    color: BRAND.purple,
  },
  commandHint: {
    opacity: 0.75,
  },
  sosButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    borderRadius: Spacing.three,
    backgroundColor: BRAND.red,
    borderWidth: 2,
    borderColor: BRAND.redDark,
    paddingVertical: Spacing.three,
    paddingHorizontal: Spacing.three,
    minHeight: 84,
    elevation: 5,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  sosTitle: {
    color: BRAND.white,
    letterSpacing: 0.8,
  },
  sosNumber: {
    color: BRAND.white,
    opacity: 0.95,
  },
});
