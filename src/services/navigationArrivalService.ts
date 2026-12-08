import { atlasNodes } from '../data/atlas/atlasGraphService';

// ==========================================
// GPS ARRIVAL DETECTION SERVICE (Stage 8D / L2)
// ==========================================
//
// Determines whether a pedestrian has GENUINELY reached the
// selected destination, using destination PROXIMITY (never
// along-route distance as a substitute).
//
// Design (per stage8b-technical-design.md §2.2):
//
//   1. Arrival centre: the destination's coordinates — for
//      entrance-node destinations the Atlas entrance node's exact
//      coordinates; for coordinate-based destinations the given
//      latitude/longitude.
//   2. Qualifying reading: haversine(position, centre) <= radius
//      AND GPS accuracy <= 30 m.
//   3. Confirmation: THREE consecutive qualifying readings.
//      Moving outside the radius resets the streak.
//   4. Latching: once confirmed, `arrived` stays true until an
//      explicit reset (new destination / navigation stop) — no
//      repeated arrival events, no "un-arrival" from drift.
//   5. Invalid coordinates are rejected without state change.
//
// Pure logic — no React Native / Expo / UI dependencies.
//
// LIMITATIONS (documented per requirements): in dense campus
// environments (urban canyon between tall buildings), GPS can
// drift 10-30 m; the 20 m radius + 3 consecutive readings makes
// false arrivals unlikely but not impossible when a parallel
// path runs within the radius of the destination. This is a
// conservative detector: it prefers late arrival detection over
// false arrival. It cannot distinguish "standing at the door"
// from "standing 15 m away" — the UI should present arrival as
// proximity-based.

// ==========================================
// TYPES + THRESHOLDS
// ==========================================

export type ArrivalPosition = {
  latitude: number;
  longitude: number;
  /** Horizontal accuracy in metres, when known. */
  accuracyMetres?: number;
};

export type ArrivalDestination = {
  /**
   * Destination centre. For entrance-node destinations this is
   * the Atlas node's coordinates — pass the resolved node
   * location; for coordinate destinations, the destination's
   * lat/lon.
   */
  latitude: number;
  longitude: number;
  /** Atlas entrance node index when the destination has one. */
  entranceNode?: number;
};

export type ArrivalThresholds = {
  /** Distance within which the user counts as at the destination. */
  arrivalRadiusMetres: number;
  /** Readings with accuracy worse than this do not qualify. */
  minAccuracyMetres: number;
  /** Consecutive qualifying readings required to confirm arrival. */
  confirmationsRequired: number;
};

export const DEFAULT_ARRIVAL_THRESHOLDS: ArrivalThresholds = {
  arrivalRadiusMetres: 20,
  minAccuracyMetres: 30,
  confirmationsRequired: 3,
};

export type ArrivalCheckResult = {
  /** True once arrival is CONFIRMED (latched). */
  arrived: boolean;
  /** Current haversine distance to the destination centre, metres
   *  (null when the reading was invalid). */
  distanceToDestinationMetres: number | null;
  /** True when this reading qualified (inside radius, good GPS). */
  readingQualified: boolean;
  /** True when this reading was rejected (invalid or poor GPS). */
  readingRejected: boolean;
  /** Rejection reason, when rejected. */
  rejectionReason: 'invalid-coordinates' | 'low-accuracy' | null;
  /** Consecutive qualifying readings so far (0..confirmations). */
  confirmationCount: number;
};

/** Opaque state carried between readings. */
export type ArrivalState = {
  /** Latched arrival flag. */
  arrived: boolean;
  /** Consecutive qualifying readings. */
  confirmationCount: number;
  /** Destination identity — arrival never carries across
   *  destinations. */
  destinationKey: string;
};

// ==========================================
// HELPERS
// ==========================================

const EARTH_RADIUS_METRES = 6371000;

function haversineMetres(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRadians = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_METRES * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isValidPosition(position: ArrivalPosition): boolean {
  return (
    Number.isFinite(position.latitude) &&
    Number.isFinite(position.longitude) &&
    Math.abs(position.latitude) <= 90 &&
    Math.abs(position.longitude) <= 180
  );
}

function destinationKeyOf(destination: ArrivalDestination): string {
  // Entrance nodes are stable identifiers; coordinates key by
  // rounded position (destinations change between selections).
  if (destination.entranceNode !== undefined) {
    return `node:${destination.entranceNode}`;
  }
  return `coord:${destination.latitude.toFixed(6)},${destination.longitude.toFixed(6)}`;
}

/**
 * Resolves the arrival centre for a destination: when an entrance
 * node is present and valid, its exact Atlas node coordinates;
 * otherwise the destination's own coordinates.
 */
export function resolveArrivalCentre(
  destination: ArrivalDestination
): { latitude: number; longitude: number } | null {
  if (
    destination.entranceNode !== undefined &&
    Number.isInteger(destination.entranceNode) &&
    destination.entranceNode >= 0 &&
    destination.entranceNode < atlasNodes.length
  ) {
    const node = atlasNodes[destination.entranceNode];
    return { latitude: node.latitude, longitude: node.longitude };
  }
  if (
    Number.isFinite(destination.latitude) &&
    Number.isFinite(destination.longitude)
  ) {
    return {
      latitude: destination.latitude,
      longitude: destination.longitude,
    };
  }
  return null;
}

// ==========================================
// PUBLIC API
// ==========================================

/**
 * Starts arrival tracking for a destination. The state is fresh
 * (no arrival, zero confirmations).
 */
export function startArrivalTracking(
  destination: ArrivalDestination
): ArrivalState {
  return {
    arrived: false,
    confirmationCount: 0,
    destinationKey: destinationKeyOf(destination),
  };
}

/**
 * Explicit reset — new destination selected after a previous
 * arrival, or navigation stopped. Returns fresh state (or null
 * when navigation ends entirely).
 */
export function resetArrival(
  destination?: ArrivalDestination
): ArrivalState | null {
  if (destination === undefined) {
    return null;
  }
  return startArrivalTracking(destination);
}

/**
 * Processes one GPS reading against the destination.
 *
 * - Latched arrival: once `arrived`, every reading reports arrived
 *   without further counting (prevents repeated events).
 * - Invalid coordinates / poor accuracy: rejected, streak frozen
 *   (NOT reset — an unreliable reading provides no evidence the
 *   user left the radius; resetting on bad GPS would invite
 *   false resets from urban-canyon accuracy dips).
 * - Outside the radius: streak RESETS (real evidence of leaving).
 */
export function checkArrival(
  position: ArrivalPosition,
  destination: ArrivalDestination,
  state: ArrivalState,
  thresholds: ArrivalThresholds = DEFAULT_ARRIVAL_THRESHOLDS
): { state: ArrivalState; result: ArrivalCheckResult } {
  const centre = resolveArrivalCentre(destination);

  // Invalid destination (should not happen with real data).
  if (centre === null) {
    return {
      state,
      result: {
        arrived: state.arrived,
        distanceToDestinationMetres: null,
        readingQualified: false,
        readingRejected: true,
        rejectionReason: 'invalid-coordinates',
        confirmationCount: state.confirmationCount,
      },
    };
  }

  // Invalid GPS coordinates: reject without state change.
  if (!isValidPosition(position)) {
    return {
      state,
      result: {
        arrived: state.arrived,
        distanceToDestinationMetres: null,
        readingQualified: false,
        readingRejected: true,
        rejectionReason: 'invalid-coordinates',
        confirmationCount: state.confirmationCount,
      },
    };
  }

  const distance = haversineMetres(
    position.latitude,
    position.longitude,
    centre.latitude,
    centre.longitude
  );

  // Latched: arrival already confirmed — report it, nothing else.
  if (state.arrived) {
    return {
      state,
      result: {
        arrived: true,
        distanceToDestinationMetres: distance,
        readingQualified: false,
        readingRejected: false,
        rejectionReason: null,
        confirmationCount: thresholds.confirmationsRequired,
      },
    };
  }

  const lowAccuracy =
    position.accuracyMetres !== undefined &&
    position.accuracyMetres > thresholds.minAccuracyMetres;

  if (lowAccuracy) {
    // Poor accuracy: reading rejected; streak frozen (see note
    // above — a rejected reading must not fabricate either
    // qualification or reset).
    return {
      state,
      result: {
        arrived: false,
        distanceToDestinationMetres: distance,
        readingQualified: false,
        readingRejected: true,
        rejectionReason: 'low-accuracy',
        confirmationCount: state.confirmationCount,
      },
    };
  }

  const insideRadius = distance <= thresholds.arrivalRadiusMetres;

  if (!insideRadius) {
    // Real evidence of leaving: reset the streak.
    const nextState: ArrivalState = {
      ...state,
      confirmationCount: 0,
    };
    return {
      state: nextState,
      result: {
        arrived: false,
        distanceToDestinationMetres: distance,
        readingQualified: false,
        readingRejected: false,
        rejectionReason: null,
        confirmationCount: 0,
      },
    };
  }

  // Qualifying reading: increment the streak.
  const nextCount = Math.min(
    state.confirmationCount + 1,
    thresholds.confirmationsRequired
  );
  const arrived = nextCount >= thresholds.confirmationsRequired;

  const nextState: ArrivalState = {
    ...state,
    arrived,
    confirmationCount: nextCount,
  };

  return {
    state: nextState,
    result: {
      arrived,
      distanceToDestinationMetres: distance,
      readingQualified: true,
      readingRejected: false,
      rejectionReason: null,
      confirmationCount: nextCount,
    },
  };
}
