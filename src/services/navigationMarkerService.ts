// ==========================================
// NAVIGATION POSITION MARKER SERVICE (Stage 8I)
// ==========================================
//
// Pure logic for the live navigation position marker (the blue
// "navigation puck" shown during active navigation — Google-Maps/
// Waze-style). Decoupled from React so it is fully unit-testable
// under Node.
//
// Design:
//   - The marker exists ONLY while navigation is active AND a
//     position fix is available (live GPS or demo simulation).
//   - POSITION: the latest accepted fix position, stored verbatim
//     (never derived from the camera centre, which is
//     lookahead-biased).
//   - HEADING: marker rotation comes from the SAME heading policy
//     as the navigation camera — the camera controller's
//     lastHeading (reliable reading, preserved when unreliable,
//     anti-jitter applied). Marker and camera therefore can never
//     disagree or double-rotate: the marker is drawn FLAT on the
//     map (map-space rotation), so the tilted/rotating camera
//     renders it correctly without compounding the angle.
//   - RESET: navigation stop or a mode switch (LIVE ↔ DEMO) clears
//     the marker immediately — no stale position can survive a
//     lifecycle change.
//
// All thresholds are shared with navigationCameraService so there
// is exactly one heading policy in the app.

import {
  GpsFix,
  CameraControllerState,
} from './navigationCameraService';

// Marker rotation anti-jitter: smaller than the camera's 8°
// threshold (the puck is small; small corrections are useful).
export const MARKER_HEADING_CHANGE_DEGREES = 3;

export type NavigationMarkerState = {
  /** Current marker position (latest accepted fix). */
  latitude: number;
  longitude: number;
  /** Marker rotation in degrees (map-space, clockwise from north).
   *  Null until a reliable heading has been observed. */
  heading: number | null;
  /** Presentation heading actually applied to the marker — the
   *  last accepted value (keeps marker upright-facing-forward even
   *  when the current fix's heading is unreliable). */
  lastAppliedHeading: number | null;
};

// ==========================================
// PUBLIC API
// ==========================================

/** Marker hidden: navigation not active (initial state). */
export const MARKER_INACTIVE: null = null;

function headingDelta(a: number, b: number): number {
  let d = Math.abs(a - b) % 360;
  if (d > 180) d = 360 - d;
  return d;
}

/**
 * Updates the marker from a navigation fix. The heading comes from
 * the camera controller's authoritative `lastHeading` (which
 * already applies reliability gating and preservation), NOT from
 * the raw fix heading — one shared policy, no double gating.
 *
 * The marker always MOVES on every accepted fix (movement is
 * truth); only ROTATION is anti-jittered.
 */
export function updateNavigationMarker(
  fix: Pick<GpsFix, 'latitude' | 'longitude'>,
  cameraState: Pick<CameraControllerState, 'lastHeading'>,
  state: NavigationMarkerState | null
): NavigationMarkerState {
  const rawHeading = cameraState.lastHeading;
  let nextHeading = state !== null ? state.heading : null;
  let lastApplied = state !== null ? state.lastAppliedHeading : null;

  if (rawHeading !== null) {
    if (
      lastApplied === null ||
      headingDelta(rawHeading, lastApplied) >= MARKER_HEADING_CHANGE_DEGREES
    ) {
      // Material change (or first heading): accept.
      nextHeading = rawHeading;
      lastApplied = rawHeading;
    } else {
      // Sub-throttle change: keep the current presentation.
      nextHeading = rawHeading; // state tracks the true value
    }
  }
  // Unreliable/absent heading: rawHeading null → both stay as-is
  // (preserved last known values) — graceful no-rotation.

  return {
    latitude: fix.latitude,
    longitude: fix.longitude,
    heading: nextHeading,
    lastAppliedHeading: lastApplied,
  };
}

/** Marker rotation actually applied to the Marker component. */
export function markerRotationDegrees(
  state: NavigationMarkerState
): number | undefined {
  return state.lastAppliedHeading !== null
    ? (state.lastAppliedHeading + 360) % 360
    : undefined;
}

/** Clears the marker (navigation stopped / mode switched). */
export function clearNavigationMarker(): NavigationMarkerState | null {
  return MARKER_INACTIVE;
}
