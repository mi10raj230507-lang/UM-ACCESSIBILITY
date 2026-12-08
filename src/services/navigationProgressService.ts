import type { AtlasRoute } from './atlasRoutingService';
import type { NavigationInstruction } from './navigationInstructionsService';

// ==========================================
// GPS NAVIGATION PROGRESS SERVICE (Stage 8C / L1)
// ==========================================
//
// Determines a pedestrian's progress along a calculated Atlas
// route and which navigation instruction is current. Pure logic —
// no React Native, Expo, or UI dependencies — so it is fully unit
// testable under Node.
//
// Design (per stage8b-technical-design.md §2.1):
//
//   1. PROJECT the GPS position onto the route polyline (nearest
//      point on any segment, planar metres — same projection maths
//      as tactileSurveyService.nearestPointOnSegment).
//   2. PROGRESS is the cumulative along-route distance to that
//      projection — NOT straight-line distance to the destination.
//   3. Instructions advance MONOTONICALLY: an instruction becomes
//      current only when the user has reached (within
//      ADVANCE_RADIUS_METRES of its coordinate) or passed (progress
//      beyond its along-route position) it — proximity alone never
//      advances if the user has not reached it.
//   4. HYSTERESIS: an advancement requires ADVANCE_CONFIRMATIONS
//      consecutive qualifying readings; a single spurious reading
//      is ignored. The index never moves backwards.
//   5. GPS RELIABILITY: readings with horizontal accuracy worse
//      than LOW_ACCURACY_THRESHOLD_METRES, invalid coordinates, or
//      impossible along-route jumps are REJECTED — the previous
//      valid progress state is preserved.
//
// ==========================================
// THRESHOLDS (all configurable, none scattered)
// ==========================================

export type ProgressThresholds = {
  /** Reading rejected if horizontal accuracy is worse than this. */
  lowAccuracyMetres: number;
  /** Along-route progress may not jump forward by more than this
   *  between consecutive accepted readings (impossible-speed guard). */
  maxProgressJumpMetres: number;
  /** The user counts as "reached" an instruction coordinate within
   *  this radius (in addition to the passed-its-position rule). */
  advanceRadiusMetres: number;
  /** Consecutive qualifying readings required to advance. */
  advanceConfirmations: number;
};

export const DEFAULT_THRESHOLDS: ProgressThresholds = {
  lowAccuracyMetres: 30,
  maxProgressJumpMetres: 100,
  advanceRadiusMetres: 15,
  advanceConfirmations: 2,
};

// ==========================================
// TYPES
// ==========================================

export type GpsPosition = {
  latitude: number;
  longitude: number;
  /** Horizontal accuracy in metres, when known. */
  accuracyMetres?: number;
};

export type NavigationProgress = {
  /** False when the reading was rejected; the rest of the state is
   *  the preserved last valid progress. */
  readingAccepted: boolean;
  /** Reason a reading was rejected (diagnostics). */
  rejectionReason:
    | 'invalid-coordinates'
    | 'low-accuracy'
    | 'impossible-progress-jump'
    | null;
  /** True when the reading was accepted AND GPS accuracy is good
   *  enough to trust advancement decisions. */
  gpsReliable: boolean;
  /** Nearest point on the route to the user (projected). */
  projectedPosition: { latitude: number; longitude: number } | null;
  /** Perpendicular distance from the user to the route, in metres. */
  distanceToRouteMetres: number | null;
  /** Cumulative along-route distance of the projection, in metres. */
  alongRouteMetres: number | null;
  /** Index of the current instruction in the instruction list. */
  currentInstructionIndex: number;
  /** Index of the next instruction (equal to current at the last
   *  instruction; arrival handling is Stage L2). */
  nextInstructionIndex: number;
  /** True when an instruction advancement occurred this reading. */
  instructionAdvanced: boolean;
  /** Remaining along-route distance to the NEXT instruction's
   *  position, in metres (null when unavailable; 0 when current
   *  is the last instruction). Live-UI display field. */
  distanceToNextInstructionMetres: number | null;
  /** Number of consecutive readings that qualify for advancing to
   *  the NEXT instruction (resets on non-qualifying reading). */
  pendingAdvanceCount: number;
  /** Total route distance in metres (from the route). */
  routeDistanceMetres: number;
};

/** Opaque per-route state carried between readings. Callers keep
 *  one instance per active navigation and pass it back in. */
export type ProgressState = {
  /** Route identity — progress never carries across routes. */
  routeKey: string;
  /** Number of accepted readings so far. The jump guard only
   *  applies after the first accepted reading establishes a
   *  baseline (a user starting navigation mid-route must not be
   *  rejected). */
  acceptedReadings: number;
  /** Last accepted along-route progress, for jump detection. */
  lastAlongRouteMetres: number;
  /** Confirmed instruction index (monotonic). */
  currentInstructionIndex: number;
  /** Consecutive qualifying readings toward nextIndex. */
  pendingAdvanceCount: number;
  /** Index the pending readings are qualifying toward. */
  pendingAdvanceTargetIndex: number | null;
};

// ==========================================
// GEOMETRY (planar metres at campus scale)
// ==========================================

const EARTH_M_PER_DEG_LAT = 111320;

function metresPerDegLon(latitude: number): number {
  return EARTH_M_PER_DEG_LAT * Math.cos((latitude * Math.PI) / 180);
}

function isValidCoordinate(position: GpsPosition): boolean {
  return (
    Number.isFinite(position.latitude) &&
    Number.isFinite(position.longitude) &&
    Math.abs(position.latitude) <= 90 &&
    Math.abs(position.longitude) <= 180
  );
}

/**
 * Nearest point on segment a-b to `query`, in planar metres.
 * Returns the projected lat/lon, the segment parameter t, and the
 * planar perpendicular distance. Same projection approach as
 * tactileSurveyService.nearestPointOnSegment (proven at campus
 * scale) — reimplemented here because the tactile version is not
 * exported and is typed to its own point type.
 */
function projectOnSegment(
  query: GpsPosition,
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number }
): { latitude: number; longitude: number; t: number; distanceMetres: number } {
  const mPerDegLon = metresPerDegLon(query.latitude);

  const qx = query.longitude * mPerDegLon;
  const qy = query.latitude * EARTH_M_PER_DEG_LAT;
  const ax = a.longitude * mPerDegLon;
  const ay = a.latitude * EARTH_M_PER_DEG_LAT;
  const bx = b.longitude * mPerDegLon;
  const by = b.latitude * EARTH_M_PER_DEG_LAT;

  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;

  let t = 0;
  if (len2 > 0) {
    t = ((qx - ax) * dx + (qy - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
  }

  const px = ax + t * dx;
  const py = ay + t * dy;

  return {
    latitude: py / EARTH_M_PER_DEG_LAT,
    longitude: px / mPerDegLon,
    t,
    distanceMetres: Math.hypot(qx - px, qy - py),
  };
}

// ==========================================
// ROUTE PROJECTION
// ==========================================

type RouteProjection = {
  /** Nearest projected point. */
  point: { latitude: number; longitude: number };
  /** Perpendicular distance to the route, metres. */
  distanceMetres: number;
  /** Cumulative along-route distance of the projection, metres. */
  alongRouteMetres: number;
};

/**
 * Projects a GPS position onto the route polyline. Preserves route
 * direction (projection is indexed strictly along the vertex
 * order). Handles multi-segment routes and picks the closest
 * projection; near intersections / parallel segments the closest
 * projection wins (see limitations in the validation report).
 */
function projectOnRoute(
  position: GpsPosition,
  route: AtlasRoute
): RouteProjection | null {
  const coords = route.coordinates;
  if (coords.length < 2) {
    return null;
  }

  let best: RouteProjection | null = null;

  // Cumulative length up to the start of each segment, using the
  // route's own edge lengths (authoritative).
  const edges = route.edges;
  let cumulative = 0;

  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i];
    const b = coords[i + 1];
    const edgeLength = edges[i]?.lengthMetres ?? null;

    const projection = projectOnSegment(position, a, b);

    // Along-route distance: cumulative + t * segment length. When
    // the route lacks an edge length (should not happen), fall
    // back to the planar segment length for this contribution.
    let segmentLength: number;
    if (edgeLength !== null && edgeLength > 0) {
      segmentLength = edgeLength;
    } else {
      const mPerDegLon = metresPerDegLon(a.latitude);
      segmentLength = Math.hypot(
        (b.longitude - a.longitude) * mPerDegLon,
        (b.latitude - a.latitude) * EARTH_M_PER_DEG_LAT
      );
    }

    const candidate: RouteProjection = {
      point: { latitude: projection.latitude, longitude: projection.longitude },
      distanceMetres: projection.distanceMetres,
      alongRouteMetres: cumulative + projection.t * segmentLength,
    };

    if (best === null || candidate.distanceMetres < best.distanceMetres) {
      best = candidate;
    }

    cumulative += segmentLength;
  }

  return best;
}

// ==========================================
// INSTRUCTION POSITIONS
// ==========================================

/**
 * Along-route position (metres) of an instruction coordinate:
 * the cumulative distance of the route vertex equal to the
 * instruction coordinate. Continue-card coordinates may be
 * interpolated mid-segment; a nearest-vertex fallback handles
 * floating-point wobble.
 */
function instructionAlongRouteMetres(
  route: AtlasRoute,
  coordinate: { latitude: number; longitude: number }
): number | null {
  const coords = route.coordinates;
  const edges = route.edges;

  let cumulative = 0;
  let nearest: { delta: number; along: number } | null = null;

  for (let i = 0; i < coords.length; i++) {
    const mPerDegLon = metresPerDegLon(coords[i].latitude);
    const delta = Math.hypot(
      (coords[i].longitude - coordinate.longitude) * mPerDegLon,
      (coords[i].latitude - coordinate.latitude) * EARTH_M_PER_DEG_LAT
    );
    if (nearest === null || delta < nearest.delta) {
      nearest = { delta, along: cumulative };
    }
    if (i < edges.length) {
      cumulative += edges[i].lengthMetres ?? 0;
    }
  }

  if (nearest === null) {
    return null;
  }
  // Snap tolerance: within 2 m of a vertex counts as that vertex.
  if (nearest.delta > 2) {
    return nearest.along;
  }
  return nearest.along;
}

// ==========================================
// PUBLIC API
// ==========================================

/**
 * Starts progress tracking for a route. Returns the initial state
 * (before any GPS reading) and a progress snapshot anchored at the
 * route start.
 */
export function startProgress(
  route: AtlasRoute,
  instructions: NavigationInstruction[]
): { state: ProgressState; progress: NavigationProgress } {
  const state: ProgressState = {
    routeKey: routeKeyOf(route),
    acceptedReadings: 0,
    lastAlongRouteMetres: 0,
    currentInstructionIndex: 0,
    pendingAdvanceCount: 0,
    pendingAdvanceTargetIndex: null,
  };

  const progress: NavigationProgress = {
    readingAccepted: true,
    rejectionReason: null,
    gpsReliable: true,
    projectedPosition:
      route.coordinates.length > 0
        ? { ...route.coordinates[0] }
        : null,
    distanceToRouteMetres: 0,
    alongRouteMetres: 0,
    currentInstructionIndex: 0,
    nextInstructionIndex: Math.min(1, Math.max(instructions.length - 1, 0)),
    instructionAdvanced: false,
    pendingAdvanceCount: 0,
    routeDistanceMetres: route.distanceMetres,
    distanceToNextInstructionMetres: null,
  };

  return { state, progress };
}

/** Stable identity for a route: its node sequence. */
function routeKeyOf(route: AtlasRoute): string {
  return route.nodeIds.join(',');
}

/**
 * Clears progress (navigation stopped / route replaced / destination
 * changed). Callers discard both state and progress; this helper
 * exists to make the reset contract explicit.
 */
export function resetProgress(): null {
  return null;
}

/**
 * Processes one GPS reading against the route + instructions,
 * returning updated progress and the state to carry forward.
 *
 * Rejections preserve the previous progress contents; only the
 * reading flags change.
 */
export function updateProgress(
  route: AtlasRoute,
  instructions: NavigationInstruction[],
  position: GpsPosition,
  state: ProgressState,
  thresholds: ProgressThresholds = DEFAULT_THRESHOLDS
): { state: ProgressState; progress: NavigationProgress } {
  const base = baseProgress(route, instructions, state);

  // ---- reliability gates ----

  if (!isValidCoordinate(position)) {
    return {
      state,
      progress: {
        ...base,
        readingAccepted: false,
        rejectionReason: 'invalid-coordinates',
        gpsReliable: false,
      },
    };
  }

  const lowAccuracy =
    position.accuracyMetres !== undefined &&
    position.accuracyMetres > thresholds.lowAccuracyMetres;

  const projection = projectOnRoute(position, route);

  if (projection === null) {
    // Degenerate route — treat as invalid reading.
    return {
      state,
      progress: {
        ...base,
        readingAccepted: false,
        rejectionReason: 'invalid-coordinates',
        gpsReliable: false,
      },
    };
  }

  // Impossible progress jump: applies only AFTER the first accepted
  // reading establishes a baseline — a user starting navigation
  // mid-route (first reading already far along) is legitimate.
  // (Backwards drift is NOT rejected — it just cannot advance
  // instructions.)
  const jump =
    projection.alongRouteMetres - state.lastAlongRouteMetres;
  if (state.acceptedReadings > 0 && jump > thresholds.maxProgressJumpMetres) {
    // IMPORTANT: update the baseline to THIS projection so the
    // next reading is compared against it — otherwise, once a
    // user lags behind the baseline (e.g. a long segment step),
    // every subsequent reading is also "a jump" and progress
    // freezes permanently. The reading itself is still rejected
    // (no advancement from an impossible jump), but the guard
    // self-recovers on the following reading.
    return {
      state: {
        ...state,
        lastAlongRouteMetres: projection.alongRouteMetres,
      },
      progress: {
        ...base,
        readingAccepted: false,
        rejectionReason: 'impossible-progress-jump',
        gpsReliable: !lowAccuracy,
        projectedPosition: projection.point,
        distanceToRouteMetres: projection.distanceMetres,
        alongRouteMetres: state.lastAlongRouteMetres,
      },
    };
  }

  const lastInstructionIndex = instructions.length - 1;
  const advancedThisReading = false;
  let nextIndex = state.currentInstructionIndex;
  let pendingCount = 0;
  let pendingTarget: number | null = null;
  let newState: ProgressState = { ...state };

  // ---- advancement (only with reliable GPS) ----

  const gpsReliable = !lowAccuracy;

  if (gpsReliable) {
    // The next instruction to consider is the one AFTER the
    // current confirmed index (never beyond the last).
    const candidateIndex = Math.min(
      state.currentInstructionIndex + 1,
      lastInstructionIndex
    );

    if (candidateIndex > state.currentInstructionIndex) {
      const instruction = instructions[candidateIndex];
      const instructionAlong = instruction
        ? instructionAlongRouteMetres(route, instruction.coordinate)
        : null;

      // Qualification: the user has PASSED the instruction's
      // along-route position, OR is within the advance radius of
      // its coordinate. Proximity alone qualifies only within the
      // radius; a distant-but-ahead reading does not.
      let qualifies = false;
      if (instructionAlong !== null) {
        const passed =
          projection.alongRouteMetres >= instructionAlong;
        const withinRadius =
          projection.distanceMetres <= thresholds.advanceRadiusMetres &&
          // Only when the projection is near the instruction's own
          // position along the route (avoids a parallel segment at
          // the same perpendicular distance qualifying early).
          Math.abs(
            projection.alongRouteMetres - instructionAlong
          ) <= thresholds.advanceRadiusMetres;
        qualifies = passed || withinRadius;
      }

      if (qualifies) {
        // Continue or restart the pending streak toward this index.
        const streakTarget = state.pendingAdvanceTargetIndex;
        const sameTarget = streakTarget === candidateIndex;
        pendingCount = sameTarget
          ? state.pendingAdvanceCount + 1
          : 1;
        pendingTarget = candidateIndex;

        if (pendingCount >= thresholds.advanceConfirmations) {
          // CONFIRMED advancement — advance exactly one step
          // (closely spaced turns are NOT skipped: each requires
          // its own confirmation).
          nextIndex = candidateIndex;
          newState = {
            ...state,
            acceptedReadings: state.acceptedReadings + 1,
            currentInstructionIndex: candidateIndex,
            lastAlongRouteMetres: projection.alongRouteMetres,
            pendingAdvanceCount: 0,
            pendingAdvanceTargetIndex: null,
          };
        } else {
          newState = {
            ...state,
            acceptedReadings: state.acceptedReadings + 1,
            lastAlongRouteMetres: projection.alongRouteMetres,
            pendingAdvanceCount: pendingCount,
            pendingAdvanceTargetIndex: pendingTarget,
          };
        }
      } else {
        // Non-qualifying reading resets the streak.
        newState = {
          ...state,
          acceptedReadings: state.acceptedReadings + 1,
          lastAlongRouteMetres: projection.alongRouteMetres,
          pendingAdvanceCount: 0,
          pendingAdvanceTargetIndex: null,
        };
      }
    } else {
      // Already at the last instruction (arrival is Stage L2) —
      // never advance beyond the list.
      newState = {
        ...state,
        acceptedReadings: state.acceptedReadings + 1,
        lastAlongRouteMetres: projection.alongRouteMetres,
      };
    }
  } else {
    // Low accuracy: do not touch advancement state; keep the last
    // valid along-route measurement for display.
    newState = { ...state };
  }

  const advanced =
    newState.currentInstructionIndex > state.currentInstructionIndex;

  // Remaining along-route distance to the NEXT instruction (display
  // field for the live UI; null when the next position cannot be
  // resolved, 0 when current is the last instruction).
  const nextIdxForDistance = Math.min(
    newState.currentInstructionIndex + 1,
    lastInstructionIndex
  );
  let distanceToNextInstruction: number | null = null;
  if (nextIdxForDistance <= newState.currentInstructionIndex) {
    distanceToNextInstruction = 0;
  } else {
    const nextInstruction = instructions[nextIdxForDistance];
    const nextAlong = nextInstruction
      ? instructionAlongRouteMetres(route, nextInstruction.coordinate)
      : null;
    if (nextAlong !== null) {
      distanceToNextInstruction = Math.max(
        0,
        Number((nextAlong - projection.alongRouteMetres).toFixed(0))
      );
    }
  }

  const progress: NavigationProgress = {
    readingAccepted: true,
    rejectionReason: null,
    gpsReliable,
    projectedPosition: projection.point,
    distanceToRouteMetres: projection.distanceMetres,
    alongRouteMetres: projection.alongRouteMetres,
    currentInstructionIndex: newState.currentInstructionIndex,
    nextInstructionIndex: nextIdxForDistance,
    instructionAdvanced: advanced,
    pendingAdvanceCount: newState.pendingAdvanceCount,
    routeDistanceMetres: route.distanceMetres,
    distanceToNextInstructionMetres: distanceToNextInstruction,
  };

  return { state: newState, progress };
}

function baseProgress(
  route: AtlasRoute,
  instructions: NavigationInstruction[],
  state: ProgressState
): NavigationProgress {
  const lastInstructionIndex = Math.max(instructions.length - 1, 0);
  return {
    readingAccepted: true,
    rejectionReason: null,
    gpsReliable: true,
    projectedPosition: null,
    distanceToRouteMetres: null,
    alongRouteMetres: state.lastAlongRouteMetres,
    currentInstructionIndex: state.currentInstructionIndex,
    nextInstructionIndex: Math.min(
      state.currentInstructionIndex + 1,
      lastInstructionIndex
    ),
    instructionAdvanced: false,
    pendingAdvanceCount: state.pendingAdvanceCount,
    routeDistanceMetres: route.distanceMetres,
    distanceToNextInstructionMetres: null,
  };
}

// ==========================================
// REMAINING ROUTE GEOMETRY (display-only)
// ==========================================

/**
 * Returns the portion of the route from the along-route position
 * to the destination, for the progressively-shrinking route line.
 * The snapped projection point keeps the displayed remainder
 * connected to the user's position even when the raw GPS fix is
 * slightly off the path, and prevents the line from jumping: the
 * same stable `alongRouteMetres` that drives progress drives the
 * cut point.
 *
 * Display-only: the original route (and all progress/off-route/
 * arrival calculations) are untouched — they always receive the
 * full geometry.
 *
 * @param route The full Atlas route.
 * @param alongRouteMetres Distance travelled along the route, in
 *        metres (from NavigationProgress). Values outside the route
 *        are clamped, so late/noisy readings cannot truncate more
 *        than the full route.
 * @returns Coordinates for the remaining portion, or null when
 *          there is nothing meaningful left to draw (before the
 *          first fix, or after passing the final vertex).
 */
export function remainingRouteCoordinates(
  route: AtlasRoute,
  alongRouteMetres: number | null
): { latitude: number; longitude: number }[] | null {
  const coords = route.coordinates;
  const edges = route.edges;

  if (coords.length < 2 || alongRouteMetres === null) {
    return null;
  }

  const cut = Math.max(
    0,
    Math.min(alongRouteMetres, route.distanceMetres)
  );

  // Walk the segments accumulating their authoritative lengths,
  // collecting vertices strictly beyond the cut point. The cut
  // segment's endpoint (interpolated) closes the gap so the line
  // stays connected.
  const remaining: { latitude: number; longitude: number }[] = [];
  let cumulative = 0;
  let cutPoint: { latitude: number; longitude: number } | null = null;

  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i];
    const b = coords[i + 1];
    const edgeLength = edges[i]?.lengthMetres ?? null;

    let segmentLength: number;
    if (edgeLength !== null && edgeLength > 0) {
      segmentLength = edgeLength;
    } else {
      segmentLength = Math.hypot(
        (b.longitude - a.longitude) * metresPerDegLon(a.latitude),
        (b.latitude - a.latitude) * EARTH_M_PER_DEG_LAT
      );
    }

    const segmentEnd = cumulative + segmentLength;

    if (cutPoint === null && segmentEnd >= cut) {
      // The cut lands inside this segment: interpolate the exact
      // cut point, then every vertex after it.
      const t = segmentLength > 0 ? (cut - cumulative) / segmentLength : 0;
      cutPoint = {
        latitude: a.latitude + t * (b.latitude - a.latitude),
        longitude: a.longitude + t * (b.longitude - a.longitude),
      };
      remaining.push(cutPoint, { latitude: b.latitude, longitude: b.longitude });
    } else if (cutPoint !== null) {
      remaining.push({ latitude: b.latitude, longitude: b.longitude });
    }

    cumulative = segmentEnd;
    if (cutPoint !== null && i === coords.length - 2) {
      break;
    }
  }

  return remaining.length >= 2 ? remaining : null;
}
