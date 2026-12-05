import { speak } from './speech';

// Structure of an object's bounding box
interface BoundingBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

// Structure of one detected object
interface Detection {
  label: string;
  confidence: number;
  bbox: BoundingBox;
  timestamp: number;
}

// Confidence threshold
const CONFIDENCE_THRESHOLD = 0.6;

// Objects relevant to obstacle detection
const OBSTACLE_LABELS = [
  'person',
  'chair',
  'bicycle',
  'car',
  'backpack',
  'handbag',
  'dining table',
  'potted plant',
];

// Filter detections based on confidence and obstacle labels
export function filterDetections(detections: Detection[]): Detection[] {
  return detections.filter((detection) => {
    return (
      detection.confidence >= CONFIDENCE_THRESHOLD &&
      OBSTACLE_LABELS.includes(detection.label)
    );
  });
}

// Store the last announcement time for each object label
const lastAnnounced = new Map<string, number>();

// Minimum interval before announcing the same label again
const ANNOUNCEMENT_COOLDOWN = 5000;

// Check whether an object can be announced again
function canAnnounce(label: string): boolean {
  const currentTime = Date.now();

  const lastTime = lastAnnounced.get(label);

  if (
    lastTime === undefined ||
    currentTime - lastTime >= ANNOUNCEMENT_COOLDOWN
  ) {
    lastAnnounced.set(label, currentTime);
    return true;
  }

  return false;
}

// Process new detection results and announce relevant objects
export function processDetections(detections: Detection[]) {
  const filteredDetections = filterDetections(detections);

  const newLabels: string[] = [];

  for (const detection of filteredDetections) {
    if (canAnnounce(detection.label)) {
      newLabels.push(detection.label);
    }
  }

  if (newLabels.length > 0) {
    const message = newLabels
      .map((label) => `${label} detected`)
      .join('. ');

    speak(message);
  }
}