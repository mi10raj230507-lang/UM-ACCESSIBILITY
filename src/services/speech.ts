
import * as Speech from 'expo-speech';

// Function to make UM ACCESS speak
export function speak(message: string) {
  // Stop the previous speech before speaking a new message
  Speech.stop();

  Speech.speak(message, {
    language: 'en-US',
    rate: 0.9,
    pitch: 1.0,
    volume: 1.0,
  });
}

// Function to stop speaking
export function stopSpeaking() {
  Speech.stop();
}

// Welcome message
export function speakWelcome() {
  speak('Welcome to U. M. Access. Your voice assistant is ready.');
}

// Obstacle warning
export function speakObstacleWarning() {
  speak('Warning! There is an obstacle ahead. Please be careful.');
}

// Navigation instruction
export function speakNavigation(message: string) {
  speak(message);
}
