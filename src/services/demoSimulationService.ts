import type { AtlasRoute } from './atlasRoutingService';

// ==========================================
// DEMO NAVIGATION SIMULATION SERVICE (Stage 8G-2)
// ==========================================
//
// Pure logic that walks a calculated route's geometry at a
// simulated walking speed, producing synthetic GPS fixes for the
// EXISTING navigation pipeline (progress, arrival, camera,
// instructions, voice). Decoupled from React/timers so it is fully
// unit-testable under Node: the caller advances time via
// advanceSimulatedTime(dt) and receives fixes to feed through
// processLiveNavigationFix / processCameraUpdate.
//
// Design:
//   - Position moves along the route polyline, INTERPOLATED between
//     vertices (no jumps between distant nodes).
//   - Heading is computed from the direction of the NEXT route
//     segment — turning naturally as the route turns.
//   - Speed is configurable (default 1.2 m/s, the documented
//     walking-speed assumption).
//   - The simulation stops at the destination (distance covered =
//     route length) and reports finished; the caller triggers the
//     normal arrival pipeline through the fixes themselves.
//   - Fixes are clearly SYNTHETIC: accuracy 5 m, speed = the
//     simulated speed, heading from route direction. The UI labels
//     everything DEMO SIMULATION — never presented as real GPS.
//
export const DEFAULT_SIMULATION_SPEED_METRES_PER_SECOND = 1.2;

export type SimulatedFix = {
  latitude: number;
  longitude: number;
  /** Heading from route direction (degrees). */
  heading: number;
  /** Simulated walking speed. */
  speed: number;
  /** Synthetic accuracy. */
  accuracyMetres: number;
};

export type SimulationState = {
  /** Total distance walked along the route, metres. */
  distanceCoveredMetres: number;
  /** Whether the simulation is running. */
  running: boolean;
  /** True once the walk reached the destination. */
  finished: boolean;
};

// ==========================================
// HELPERS
// ==========================================

const LAT_M_PER_DEG = 111320;
const LON_M_PER_DEG = LAT_M_PER_DEG * Math.cos((3.12 * Math.PI) / 180);

function segmentLengthMetres(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number }
): number {
  return Math.hypot(
    (b.longitude - a.longitude) * LON_M_PER_DEG,
    (b.latitude - a.latitude) * LAT_M_PER_DEG
  );
}

function bearingDegrees(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number }
): number {
  const dy = (b.latitude - a.latitude) * LAT_M_PER_DEG;
  const dx = (b.longitude - a.longitude) * LON_M_PER_DEG;
  // atan2(x, y) with north = 0, clockwise positive.
  let bearing = (Math.atan2(dx, dy) * 180) / Math.PI;
  if (bearing < 0) bearing += 360;
  return bearing;
}

/** Cumulative along-route distance at each route vertex. */
function cumulativeDistances(route: AtlasRoute): number[] {
  const cum = [0];
  const coords = route.coordinates;
  for (let i = 0; i < coords.length - 1; i++) {
    // Prefer the route's authoritative edge lengths.
    const len = route.edges[i]?.lengthMetres;
    const seg =
      len !== undefined && len > 0
        ? len
        : segmentLengthMetres(coords[i], coords[i + 1]);
    cum.push(cum[i] + seg);
  }
  return cum;
}

// ==========================================
// PUBLIC API
// ==========================================

export function createSimulationState(): SimulationState {
  return { distanceCoveredMetres: 0, running: false, finished: false };
}

/**
 * Starts/resets the simulation at the route start.
 */
export function startSimulation(): SimulationState {
  return { distanceCoveredMetres: 0, running: true, finished: false };
}

/** Pauses (running=false, position kept). */
export function pauseSimulation(state: SimulationState): SimulationState {
  return { ...state, running: false };
}

/** Resumes (running=true). */
export function resumeSimulation(state: SimulationState): SimulationState {
  if (state.finished) {
    return state;
  }
  return { ...state, running: true };
}

/**
 * Advances the simulation by dt seconds at the given speed and
 * returns the CURRENT fix (the caller feeds it through the
 * existing pipeline on every tick).
 *
 * Movement is interpolated: the position lies exactly on the route
 * polyline at distanceCovered. Heading comes from the segment the
 * walker is on (or is entering), so it turns naturally.
 */
export function advanceSimulation(
  route: AtlasRoute,
  state: SimulationState,
  dtSeconds: number,
  speedMetresPerSecond: number = DEFAULT_SIMULATION_SPEED_METRES_PER_SECOND
): { state: SimulationState; fix: SimulatedFix | null } {
  if (!state.running || state.finished) {
    return { state, fix: null };
  }

  const cum = cumulativeDistances(route);
  const total = cum[cum.length - 1];

  const nextDistance = Math.min(
    state.distanceCoveredMetres + dtSeconds * speedMetresPerSecond,
    total
  );

  // Position: find the segment containing nextDistance and
  // interpolate along it.
  const coords = route.coordinates;
  let i = 0;
  while (i < cum.length - 2 && cum[i + 1] < nextDistance) {
    i++;
  }

  const segStart = cum[i];
  const segEnd = cum[i + 1];
  const segLen = segEnd - segStart;
  const t = segLen > 0 ? (nextDistance - segStart) / segLen : 0;

  const from = coords[i];
  const to = coords[i + 1];
  const latitude = from.latitude + (to.latitude - from.latitude) * t;
  const longitude = from.longitude + (to.longitude - from.longitude) * t;

  // Heading: direction of the current segment; when the walker is
  // nearly at the segment end, look ahead to the next segment so
  // the camera starts turning INTO the corner naturally.
  const lookAheadThreshold = 5; // metres before segment end
  let headingFrom = from;
  let headingTo = to;
  if (segEnd - nextDistance < lookAheadThreshold && i + 2 < coords.length) {
    headingFrom = coords[i + 1];
    headingTo = coords[i + 2];
  }
  const heading = bearingDegrees(headingFrom, headingTo);

  const finished = nextDistance >= total;

  return {
    state: {
      distanceCoveredMetres: nextDistance,
      running: !finished,
      finished,
    },
    fix: {
      latitude,
      longitude,
      heading,
      speed: speedMetresPerSecond,
      accuracyMetres: 5,
    },
  };
}

/**
 * Remaining distance along the route, metres (for UI display).
 */
export function remainingDistanceMetres(
  route: AtlasRoute,
  state: SimulationState
): number {
  const cum = cumulativeDistances(route);
  const total = cum[cum.length - 1];
  return Math.max(0, total - state.distanceCoveredMetres);
}
