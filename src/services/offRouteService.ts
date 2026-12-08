import type { NavigationProgress } from './navigationProgressService';

// ==========================================
// OFF-ROUTE DETECTION SERVICE (Stage 8H)
// ==========================================
//
// Consumes the L1 progress service's already-computed
// distanceToRouteMetres — no new geometry, no new GPS handling.
//
// Detection rule (per stage8b-technical-design.md §2.3):
//   off-route when distanceToRouteMetres > 40 m for THREE
//   consecutive qualifying readings. Qualifying = reading accepted
//   AND GPS reliable (low-accuracy readings provide no evidence —
//   they neither confirm nor reset the streak, mirroring the L2
//   arrival service's approach to unreliable data).
//
// Per the 8B risk register (R3) and L6 gating: NO automatic
// rerouting. The service reports offRoute; the UI offers a manual
// "Recalculate route" button that re-runs the EXISTING Atlas
// routing from the current position.
//
export const OFF_ROUTE_THRESHOLD_METRES = 40;
export const OFF_ROUTE_CONFIRMATIONS = 3;

export type OffRouteState = {
  /** Consecutive off-route qualifying readings. */
  streak: number;
  /** Latched off-route flag (until reset / reroute / back-on-route). */
  offRoute: boolean;
};

export type OffRouteResult = {
  state: OffRouteState;
  /** True when the user is off-route (latched). */
  offRoute: boolean;
  /** The reading just counted toward the streak (diagnostics). */
  counted: boolean;
};

export function createOffRouteState(): OffRouteState {
  return { streak: 0, offRoute: false };
}

/**
 * Processes one L1 progress reading for off-route detection.
 * Returns the updated state; callers drive UI from `offRoute`.
 */
export function checkOffRoute(
  progress: NavigationProgress,
  state: OffRouteState
): OffRouteResult {
  // Unreliable/rejected readings provide no evidence either way.
  if (!progress.readingAccepted || !progress.gpsReliable) {
    return { state, offRoute: state.offRoute, counted: false };
  }

  const distance = progress.distanceToRouteMetres;

  // No distance information (should not happen on a valid route
  // reading) — treat as no evidence.
  if (distance === null || distance === undefined) {
    return { state, offRoute: state.offRoute, counted: false };
  }

  const outside = distance > OFF_ROUTE_THRESHOLD_METRES;

  if (!outside) {
    // Back on the route: reset the streak and clear the latch.
    if (state.streak > 0 || state.offRoute) {
      return {
        state: { streak: 0, offRoute: false },
        offRoute: false,
        counted: false,
      };
    }
    return { state, offRoute: false, counted: false };
  }

  const streak = state.streak + 1;
  const offRoute = streak >= OFF_ROUTE_CONFIRMATIONS || state.offRoute;

  return {
    state: { streak, offRoute },
    offRoute,
    counted: true,
  };
}

/**
 * Resets off-route tracking (new route / reroute / navigation
 * restart).
 */
export function resetOffRoute(): OffRouteState {
  return createOffRouteState();
}
