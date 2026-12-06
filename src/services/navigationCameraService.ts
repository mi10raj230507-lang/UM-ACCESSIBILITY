// ==========================================
// NAVIGATION CAMERA SERVICE (Stage 8G-1)
// ==========================================
//
// Pure logic for the Google-Maps-style forward-facing, tilted
// navigation camera. Given GPS fixes (position + heading) and the
// user's map interaction state, computes when and how to move the
// react-native-maps Camera — decoupled from React so it is fully
// unit-testable under Node.
//
// Camera model (react-native-maps 1.29 Camera type):
//   { center, heading, pitch, zoom }
//
// Design:
//   - TILT: 55 degrees (Google-Maps-like pedestrian perspective).
//   - ZOOM: 18 (street-level pedestrian detail).
//   - CENTER BIAS: the camera centres slightly AHEAD of the user
//     (NAVIGATION_LOOKAHEAD_METRES along the heading) so the route
//     ahead occupies the upper screen and the user sits low.
//   - HEADING: only accepted when reliable (not stationary,
//     finite, within [0, 360)). The last reliable heading is kept
//     when unavailable. Heading changes below a threshold do not
//     re-animate (anti-jitter).
//   - FOLLOW vs MANUAL: when the user pans the map, following
//     suspends until recenter is pressed.
//   - THROTTLE: camera updates no more often than
//     MIN_UPDATE_INTERVAL_MS and only when the user has moved more
//     than MIN_MOVEMENT_METRES (or heading changed materially).
//
// All thresholds are configurable constants — nothing scattered.

export type CameraConfig = {
  /** Map tilt in degrees. */
  pitch: number;
  /** Map zoom level. */
  zoom: number;
};

export const NAVIGATION_CAMERA_CONFIG: CameraConfig = {
  pitch: 55,
  zoom: 18,
};

export const NAVIGATION_LOOKAHEAD_METRES = 35;

// Heading reliability
export const MIN_HEADING_CHANGE_DEGREES = 8;
export const STATIONARY_SPEED_METRES_PER_SECOND = 0.5;

// Update throttling
export const MIN_UPDATE_INTERVAL_MS = 700;
export const MIN_MOVEMENT_METRES = 4;

const LAT_M_PER_DEG = 111320;
const LON_M_PER_DEG = LAT_M_PER_DEG * Math.cos((3.12 * Math.PI) / 180);

// ==========================================
// TYPES
// ==========================================

export type GpsFix = {
  latitude: number;
  longitude: number;
  /** Device-reported heading in degrees (0 = north), if any. */
  heading?: number;
  /** Speed in m/s, if any. */
  speed?: number;
  /** Horizontal accuracy in metres, if any. */
  accuracyMetres?: number;
};

export type CameraTarget = {
  center: { latitude: number; longitude: number };
  heading: number;
  pitch: number;
  zoom: number;
};

export type CameraControllerState = {
  /** True while the camera should automatically follow the user. */
  following: boolean;
  /** Last reliable heading (degrees), preserved when unreliable. */
  lastHeading: number | null;
  /** Last camera update time (ms epoch). */
  lastUpdateTime: number;
  /** Previous GPS fix position (NOT the camera centre — the
   *  centre is lookahead-biased and would always differ). */
  lastFix: { latitude: number; longitude: number } | null;
};

export type CameraUpdateResult = {
  /** The camera target to animate to, or null (no update needed). */
  camera: CameraTarget | null;
  /** Updated controller state (always returned). */
  state: CameraControllerState;
  /** Why this decision was made (diagnostics/tests). */
  reason:
    | 'manual-follow-suspended'
    | 'throttled-time'
    | 'throttled-movement'
    | 'heading-unreliable'
    | 'no-change'
    | 'updated';
};

// ==========================================
// HEADING RELIABILITY
// ==========================================

/**
 * A heading reading is reliable when it is a finite number in
 * [0, 360) AND the user is not stationary (heading sensors spin
 * while standing still). Speed, when available, must exceed the
 * stationary threshold; when speed is unknown we accept the
 * heading (some platforms omit speed).
 */
export function isHeadingReliable(fix: GpsFix): boolean {
  if (fix.heading === undefined) {
    return false;
  }
  const heading = fix.heading;
  if (!Number.isFinite(heading) || heading < 0 || heading >= 360) {
    return false;
  }
  if (
    fix.speed !== undefined &&
    Number.isFinite(fix.speed) &&
    fix.speed < STATIONARY_SPEED_METRES_PER_SECOND
  ) {
    return false;
  }
  return true;
}

// ==========================================
// CONTROLLER
// ==========================================

export function createCameraControllerState(): CameraControllerState {
  return {
    following: true,
    lastHeading: null,
    lastUpdateTime: 0,
    lastFix: null,
  };
}

/** Suspends automatic following (user panned the map). */
export function suspendFollowing(state: CameraControllerState): CameraControllerState {
  return { ...state, following: false };
}

/** Resumes automatic following (recenter pressed) — resets throttle. */
export function resumeFollowing(
  state: CameraControllerState,
  fix: GpsFix | null
): { state: CameraControllerState; camera: CameraTarget | null } {
  // Recenter always produces an immediate camera update when we
  // have a position, ignoring throttle.
  const next: CameraControllerState = {
    ...state,
    following: true,
    lastUpdateTime: 0, // allow immediate update
  };
  if (fix === null) {
    return { state: next, camera: null };
  }
  const heading = isHeadingReliable(fix)
    ? fix.heading!
    : state.lastHeading ?? 0;
  const camera = buildTarget(fix, heading);
  return {
    state: { ...next, lastHeading: heading, lastUpdateTime: Date.now(), lastFix: { latitude: fix.latitude, longitude: fix.longitude } },
    camera,
  };
}

function buildTarget(fix: GpsFix, heading: number): CameraTarget {
  // Bias the centre forward along the heading so the user sits in
  // the lower part of the screen and the route ahead fills the top.
  const bearingRad = (heading * Math.PI) / 180;
  const dLat = (NAVIGATION_LOOKAHEAD_METRES * Math.cos(bearingRad)) / LAT_M_PER_DEG;
  const dLon = (NAVIGATION_LOOKAHEAD_METRES * Math.sin(bearingRad)) / LON_M_PER_DEG;
  return {
    center: {
      latitude: fix.latitude + dLat,
      longitude: fix.longitude + dLon,
    },
    heading,
    pitch: NAVIGATION_CAMERA_CONFIG.pitch,
    zoom: NAVIGATION_CAMERA_CONFIG.zoom,
  };
}

function distanceMetres(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number }
): number {
  return Math.hypot(
    (a.longitude - b.longitude) * LON_M_PER_DEG,
    (a.latitude - b.latitude) * LAT_M_PER_DEG
  );
}

function headingDelta(a: number, b: number): number {
  let d = Math.abs(a - b) % 360;
  if (d > 180) d = 360 - d;
  return d;
}

/**
 * Processes a GPS fix: decides whether the camera should move.
 *
 * Throttling: no update before MIN_UPDATE_INTERVAL_MS unless the
 * user has moved >= MIN_MOVEMENT_METRES (walking speed outruns the
 * time throttle naturally; stationarity is caught by movement).
 * A material heading change (> MIN_HEADING_CHANGE_DEGREES) also
 * permits an update even when the position barely moved, but only
 * after the time throttle.
 */
export function processCameraFix(
  fix: GpsFix,
  state: CameraControllerState,
  now: number
): CameraUpdateResult {
  if (!state.following) {
    return { camera: null, state, reason: 'manual-follow-suspended' };
  }

  // Heading: use the reliable reading, else preserve the last one.
  let heading: number;
  if (isHeadingReliable(fix)) {
    heading = fix.heading!;
  } else if (state.lastHeading !== null) {
    heading = state.lastHeading;
  } else {
    heading = 0; // north until anything better arrives
  }

  const moved =
    state.lastFix !== null
      ? distanceMetres(fix, state.lastFix)
      : Infinity; // first fix always moves
  const sinceUpdate = now - state.lastUpdateTime;

  // Throttle: skip when too soon AND the user hasn't moved much.
  if (
    sinceUpdate < MIN_UPDATE_INTERVAL_MS &&
    moved < MIN_MOVEMENT_METRES
  ) {
    return { camera: null, state, reason: 'throttled-movement' };
  }

  // No visible change: same position (within movement) and same
  // heading — nothing to animate.
  if (
    moved < 1 &&
    state.lastHeading !== null &&
    headingDelta(heading, state.lastHeading) < MIN_HEADING_CHANGE_DEGREES
  ) {
    return { camera: null, state, reason: 'no-change' };
  }

  const camera = buildTarget(fix, heading);

  // Only accept heading rotations from reliable readings for state
  // (unreliable keeps lastHeading — already handled above).
  const next: CameraControllerState = {
    ...state,
    lastHeading: heading,
    lastUpdateTime: now,
    lastFix: { latitude: fix.latitude, longitude: fix.longitude },
  };

  return { camera, state: next, reason: 'updated' };
}

// ==========================================
// STOP / OVERVIEW RESTORE
// ==========================================

/**
 * The overview camera used when navigation stops: a normal,
 * untilted view over the route area.
 */
export function overviewCamera(
  center: { latitude: number; longitude: number },
  routeCoordinates: { latitude: number; longitude: number }[]
): CameraTarget {
  // When a route exists, frame it; otherwise a moderate zoom on
  // the current centre.
  if (routeCoordinates.length > 0) {
    // Use fitToCoordinates in the UI layer; here we return a
    // reasonable fallback camera.
    const lats = routeCoordinates.map((c) => c.latitude);
    const lons = routeCoordinates.map((c) => c.longitude);
    return {
      center: {
        latitude: (Math.min(...lats) + Math.max(...lats)) / 2,
        longitude: (Math.min(...lons) + Math.max(...lons)) / 2,
      },
      heading: 0,
      pitch: 0,
      zoom: 16,
    };
  }
  return { center, heading: 0, pitch: 0, zoom: 16 };
}
