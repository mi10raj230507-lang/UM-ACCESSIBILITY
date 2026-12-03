export interface Detection {
  label: string;
  confidence: number;
  bbox: { left: number; top: number; right: number; bottom: number };
  timestamp: number;
}