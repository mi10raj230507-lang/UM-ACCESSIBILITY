// detector.ts — AI module: Roboflow Serverless Cloud API (pretrained RF-DETR, COCO classes)
import type { Detection } from './types';
import { ROBOFLOW_API_KEY } from './config';

export type { Detection };

const ROBOFLOW_URL = 'https://serverless.roboflow.com/coco/40';
const API_KEY = ROBOFLOW_API_KEY;

export async function initDetector(): Promise<void> {
  // no local model to load — inference happens on Roboflow's servers
}

export async function detect(photoBase64: string): Promise<Detection[]> {
  const resp = await fetch(ROBOFLOW_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: photoBase64, // raw base64 in the body, not JSON
  });
  if (!resp.ok) {
    throw new Error(`Roboflow API error ${resp.status}`);
  }
  const json = await resp.json();

  const imgW = json.image?.width ?? 1;
  const imgH = json.image?.height ?? 1;

  return (json.predictions ?? []).map((p: any) => ({
    label: p.class,
    confidence: p.confidence,
    // Roboflow returns center x,y + width,height in pixels → convert to normalized left/top/right/bottom
    bbox: {
      left: (p.x - p.width / 2) / imgW,
      top: (p.y - p.height / 2) / imgH,
      right: (p.x + p.width / 2) / imgW,
      bottom: (p.y + p.height / 2) / imgH,
    },
    timestamp: Date.now(),
  }));
}

// Wrapper for the app: takes the photo object from takePictureAsync.
// A missing/empty Base64 payload is an ERROR, not an empty result —
// silently returning [] looked identical to "no objects detected"
// and hid capture failures from the user.
export async function detectPhoto(photo: { base64?: string; uri: string }): Promise<Detection[]> {
  if (!photo.base64) {
    throw new Error(
      'Camera capture returned no image data. Stop detection and try again.'
    );
  }
  return detect(photo.base64);
}