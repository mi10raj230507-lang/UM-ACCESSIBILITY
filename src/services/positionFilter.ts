// positionFilter.ts — GPS fix quality gate + display smoothing (Stage: GPS reliability)
//
// Given the raw fix stream from expo-location, produce two views:
//
//  1. RAW accepted fix — feeds route progress and arrival tracking
//     (those services have their own accuracy gating; they must see
//     the honest measured position).
//  2. DISPLAY fix — accuracy-gated and exponentially smoothed; feeds
//     the navigation camera and position marker so the puck does not
//     jump on every noisy reading.
//
// Design notes:
//  - Gate: fixes with horizontal accuracy worse than 30 m are
//    rejected for display. This is a FILTER, not a guarantee —
//    accepted fixes may still be worse than 30 m in practice.
//  - Heading: prefer a valid device-reported heading; otherwise
//    derive course-over-ground from consecutive accepted fixes
//    while moving above 1 m/s. Course-over-ground is inherently
//    noisier at low speeds, hence the speed gate.
//  - Smoothing: exponential moving average (alpha 0.45) — responsive
//    enough for walking speed (~1.4 m/s) without teleport jumps.
//    Applied only to the displayed position; never to progress.

export type RawFix = {
  latitude: number;
  longitude: number;
  /** Device heading in degrees clockwise from north, if reported. */
  heading?: number;
  /** Speed in m/s, if reported. */
  speed?: number;
  /** Horizontal accuracy in metres, if reported. */
  accuracy?: number;
};

export type DisplayFix = {
  latitude: number;
  longitude: number;
  /** Best available heading (device or course-over-ground), if any. */
  heading: number | null;
};

/** Fixes worse than this are rejected for display (filter, not guarantee). */
export const DISPLAY_ACCURACY_GATE_METRES = 30;
/** Below this speed (m/s) course-over-ground is too noisy to use. */
export const COG_MIN_SPEED_METRES_PER_SECOND = 1;
/** Minimum displacement between accepted fixes to derive COG — covers
 *  devices that report speed as null while walking. 5 m of real
 *  displacement gives a stable bearing; standing still produces no
 *  displacement, so the arrow cannot jitter. */
export const COG_MIN_DISPLACEMENT_METRES = 5;
/** Exponential smoothing factor for the displayed position. */
export const DISPLAY_SMOOTHING_ALPHA = 0.45;

export interface PositionFilterState {
  /** Last accepted raw fix (for course-over-ground). */
  lastAccepted: { latitude: number; longitude: number; speed?: number } | null;
  /** Last smoothed display position. */
  smoothed: { latitude: number; longitude: number } | null;
  /** Last accepted heading in degrees (0–360), preserved when unreliable. */
  lastHeading: number | null;
}

export function createPositionFilterState(): PositionFilterState {
  return { lastAccepted: null, smoothed: null, lastHeading: null };
}

function normalizeBearing(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}

/** Bearing from point A to point B, degrees clockwise from north. */
function bearingBetween(
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number }
): number {
  const toRad = Math.PI / 180;
  const lat1 = from.latitude * toRad;
  const lat2 = to.latitude * toRad;
  const dLon = (to.longitude - from.longitude) * toRad;

  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return normalizeBearing(Math.atan2(y, x) / toRad);
}

/**
 * Feed one raw fix. Returns the display fix to render, or null when
 * the fix is rejected (invalid coordinates or accuracy beyond the
 * gate). Route progress should receive the raw fix regardless of
 * this result — it performs its own gating.
 */
export function filterPosition(
  state: PositionFilterState,
  fix: RawFix
): DisplayFix | null {
  const { latitude, longitude } = fix;

  // Invalid coordinates: reject outright.
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return null;
  }

  // Accuracy gate (30 m): a fix with known poor accuracy is not
  // shown — the last accepted display position remains visible.
  if (
    fix.accuracy !== undefined &&
    Number.isFinite(fix.accuracy) &&
    fix.accuracy > DISPLAY_ACCURACY_GATE_METRES
  ) {
    return null;
  }

  // --- Heading pipeline (fix 2) ---
  let heading: number | null = null;
  if (fix.heading !== undefined && Number.isFinite(fix.heading)) {
    heading = normalizeBearing(fix.heading);
  } else {
    // Course-over-ground, from reported speed or (fallback) actual
    // displacement between accepted fixes — many Android devices
    // report speed as null while walking, but displacement is
    // always available and 5 m of real movement is a stable bearing.
    const speedUsable =
      fix.speed !== undefined &&
      Number.isFinite(fix.speed) &&
      fix.speed >= COG_MIN_SPEED_METRES_PER_SECOND;

    let displacementMetres: number | null = null;
    if (state.lastAccepted !== null) {
      const mPerDegLat = 111320;
      const mPerDegLon =
        111320 * Math.cos((state.lastAccepted.latitude * Math.PI) / 180);
      displacementMetres = Math.hypot(
        (longitude - state.lastAccepted.longitude) * mPerDegLon,
        (latitude - state.lastAccepted.latitude) * mPerDegLat
      );
    }

    if (
      state.lastAccepted !== null &&
      displacementMetres !== null &&
      (speedUsable || displacementMetres >= COG_MIN_DISPLACEMENT_METRES)
    ) {
      heading = bearingBetween(state.lastAccepted, { latitude, longitude });
    }
  }
  // Keep the last reliable heading when this fix has none.
  if (heading === null) {
    heading = state.lastHeading;
  } else {
    state.lastHeading = heading;
  }

  // --- Display smoothing (fix 4) ---
  const raw = { latitude, longitude };
  state.lastAccepted = { ...raw, speed: fix.speed };

  if (state.smoothed === null) {
    state.smoothed = raw;
  } else {
    const a = DISPLAY_SMOOTHING_ALPHA;
    state.smoothed = {
      latitude: state.smoothed.latitude + a * (raw.latitude - state.smoothed.latitude),
      longitude: state.smoothed.longitude + a * (raw.longitude - state.smoothed.longitude),
    };
  }

  return {
    latitude: state.smoothed.latitude,
    longitude: state.smoothed.longitude,
    heading,
  };
}
