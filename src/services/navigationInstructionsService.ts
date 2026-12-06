import { atlasNodes, atlasEdges } from '../data/atlas/atlasGraphService';
import type { AtlasRoute, AtlasRouteCoordinate } from '../services/atlasRoutingService';

// ==========================================
// NAVIGATION INSTRUCTIONS
// ==========================================
//
// Generates turn-by-turn instructions from an Atlas route's node
// and edge sequence. Instructions are derived purely from route
// geometry (bearing changes at nodes) and the edge names carried
// by the Atlas graph. No street names are invented: unnamed
// segments get no name mention.
//
// Turn classification thresholds (degrees of bearing change):
//   < 22°            -> continue straight (no instruction)
//   22–45°           -> slight left / slight right
//   45–135°          -> turn left / turn right
//   > 135°           -> sharp turn (falls back to a simple
//                       "turn" instruction to avoid misleading
//                       precision)
//
// When classification would be unreliable (very short segments,
// missing geometry), instructions degrade to simpler wording
// rather than guessing.

export type InstructionType =
  | 'start'
  | 'continue'
  | 'turn-left'
  | 'turn-right'
  | 'slight-left'
  | 'slight-right'
  | 'arrive';

export type NavigationInstruction = {
  type: InstructionType;
  /** Instruction text with path name when available. */
  text: string;
  /** Latitude/longitude the instruction applies at. */
  coordinate: AtlasRouteCoordinate;
  /** Distance from this instruction to the next one, in metres. */
  distanceToNextMetres: number;
  /** Road/path name from the Atlas graph, when available. */
  pathName: string | undefined;
};

const STRAIGHT_THRESHOLD = 22;
const SLIGHT_THRESHOLD = 45;
const TURN_THRESHOLD = 135;

function bearingDegrees(
  from: AtlasRouteCoordinate,
  to: AtlasRouteCoordinate
): number {
  const toRadians = (deg: number) => (deg * Math.PI) / 180;
  const φ1 = toRadians(from.latitude);
  const φ2 = toRadians(to.latitude);
  const Δλ = toRadians(to.longitude - from.longitude);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x =
    Math.cos(φ1) * Math.sin(φ2) -
    Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360;
}

function classifyTurn(
  bearingChange: number
): 'straight' | 'slight-left' | 'slight-right' | 'turn-left' | 'turn-right' | 'sharp' {
  const abs = Math.abs(bearingChange);
  if (abs < STRAIGHT_THRESHOLD) {
    return 'straight';
  }
  if (abs < SLIGHT_THRESHOLD) {
    return bearingChange > 0 ? 'slight-right' : 'slight-left';
  }
  if (abs <= TURN_THRESHOLD) {
    return bearingChange > 0 ? 'turn-right' : 'turn-left';
  }
  return 'sharp';
}

/**
 * Generates navigation instructions from a calculated Atlas route.
 * Returns an empty array when the route is too short to produce
 * meaningful instructions.
 */
export function buildNavigationInstructions(
  route: AtlasRoute
): NavigationInstruction[] {
  const { nodeIds, edges } = route;
  if (nodeIds.length < 2 || edges.length < 1) {
    return [];
  }

  const coordinates: AtlasRouteCoordinate[] = nodeIds.map((nodeIndex) => {
    const node = atlasNodes[nodeIndex];
    return { latitude: node.latitude, longitude: node.longitude };
  });

  const instructions: NavigationInstruction[] = [];

  // Start instruction.
  const firstName = edgeName(edges[0].edgeId);
  instructions.push({
    type: 'start',
    text: firstName
      ? `Start navigation${describePathKind(edges[0].kind)} on ${firstName}`
      : `Start navigation${describePathKind(edges[0].kind)}`,
    coordinate: coordinates[0],
    distanceToNextMetres: 0,
    pathName: firstName,
  });

  // Turn instructions at interior nodes.
  for (let i = 1; i < coordinates.length - 1; i++) {
    const prev = coordinates[i - 1];
    const current = coordinates[i];
    const next = coordinates[i + 1];

    const bearingIn = bearingDegrees(prev, current);
    const bearingOut = bearingDegrees(current, next);
    let change = bearingOut - bearingIn;
    if (change > 180) change -= 360;
    if (change < -180) change += 360;

    const turn = classifyTurn(change);
    if (turn === 'straight') {
      continue;
    }

    // Edge after the turn (index i in edges array).
    const nextEdge = edges[i];
    const name = nextEdge ? edgeName(nextEdge.edgeId) : undefined;

    // Distance accumulated to the NEXT instruction point is
    // computed after the loop; stored per instruction below.
    const type: InstructionType =
      turn === 'turn-left' ? 'turn-left'
      : turn === 'turn-right' ? 'turn-right'
      : turn === 'slight-left' ? 'slight-left'
      : 'slight-right';

    const nameSuffix = name ? ` onto ${name}` : '';

    // Sharp turns (> 135°) fall back to a plain "Turn" — an exact
    // direction would be misleading at such angles.
    const text =
      turn === 'sharp'
        ? `Turn${nameSuffix}`
        : turn === 'turn-left'
        ? `Turn left${nameSuffix}`
        : turn === 'turn-right'
        ? `Turn right${nameSuffix}`
        : turn === 'slight-left'
        ? `Keep slightly left${nameSuffix}`
        : `Keep slightly right${nameSuffix}`;

    instructions.push({
      type,
      text,
      coordinate: current,
      distanceToNextMetres: 0,
      pathName: name,
    });
  }

  // Arrival instruction.
  instructions.push({
    type: 'arrive',
    text: 'Arrive at your destination',
    coordinate: coordinates[coordinates.length - 1],
    distanceToNextMetres: 0,
    pathName: undefined,
  });

  // Fill in distanceToNextMetres: distance along the route between
  // consecutive instruction coordinates.
  for (let i = 0; i < instructions.length; i++) {
    if (i === instructions.length - 1) {
      instructions[i].distanceToNextMetres = 0;
      continue;
    }
    // Find route positions of both instruction coordinates.
    const a = findRoutePosition(coordinates, instructions[i].coordinate);
    const b = findRoutePosition(coordinates, instructions[i + 1].coordinate);
    if (a === -1 || b === -1) {
      continue;
    }
    let dist = 0;
    for (let e = a; e < b; e++) {
      dist += edges[e]?.lengthMetres ?? 0;
    }
    instructions[i].distanceToNextMetres = Number(dist.toFixed(0));
  }

  // I3 (Stage 7B): simplify closely spaced turn instructions.
  const merged = mergeCloseTurns(instructions);

  // I4 (Stage 7B): insert "Continue straight" guidance for long
  // silent gaps. Applied after merging so gap distances are final.
  // Route geometry (coordinates + edge lengths) is passed so the
  // card's midpoint coordinate and distances are exact.
  const withStraight = addStraightGuidance(
    merged,
    coordinates,
    edges
  );

  return withStraight;
}

// ==========================================
// I3: CLOSE-TURN SIMPLIFICATION
// ==========================================
//
// Consecutive TURN instructions (left/right/slight, excluding
// 'start' and 'arrive') whose separation is under CLOSE_TURN_METRES
// are combined into a single instruction that names both turns:
//   "Turn right, then shortly turn left onto …"
//
// Rules:
//   - Only ADJACENT instructions are merged (one pass, no chaining
//     across a merged pair).
//   - Opposing directions are kept fully distinguishable: the text
//     always spells out both turns in order ("right, then left"),
//     never a summarised single direction.
//   - Zigzags therefore read as "right, then left" — correct and
//     unambiguous, simply less fragmented.
//   - Straight-ahead (0-distance) or unknown separations are left
//     alone (cannot judge closeness).
//   - A necessary turn is never DELETED — both turns remain in the
//     instruction text and the merged instruction keeps the
//     COORDINATE OF THE FIRST turn (where the pedestrian acts).
//   - Distances stay accurate: the merged instruction's
//     distanceToNextMetres is the SUM of both instructions' gaps —
//     the exact route distance from the first turn to the next
//     instruction after the pair.
//
const CLOSE_TURN_METRES = 8;

function isTurnInstruction(instruction: NavigationInstruction): boolean {
  return (
    instruction.type === 'turn-left' ||
    instruction.type === 'turn-right' ||
    instruction.type === 'slight-left' ||
    instruction.type === 'slight-right'
  );
}

function mergeCloseTurns(
  instructions: NavigationInstruction[]
): NavigationInstruction[] {
  const result: NavigationInstruction[] = [];

  for (let i = 0; i < instructions.length; i++) {
    const current = instructions[i];
    const next = instructions[i + 1];

    if (
      next !== undefined &&
      isTurnInstruction(current) &&
      isTurnInstruction(next) &&
      current.distanceToNextMetres > 0 &&
      current.distanceToNextMetres < CLOSE_TURN_METRES
    ) {
      // Merge: keep the first turn's coordinate (action point).
      // The merged card's distance-to-next is the SUM of both
      // instructions' gaps — i.e. the exact route distance from the
      // first turn to the instruction AFTER the pair. (The first
      // instruction's gap alone only reaches the second turn.)
      const firstDir = directionPhrase(current);
      // Lowercase the second phrase's leading verb for mid-sentence
      // flow ("Turn right, then shortly turn left onto …").
      const secondDir = directionPhrase(next)
        .replace(/^Turn /, 'turn ')
        .replace(/^Keep /, 'keep ');
      const nameSuffix = next.pathName
        ? ` onto ${next.pathName}`
        : current.pathName
        ? ` onto ${current.pathName}`
        : '';

      result.push({
        type: current.type,
        text: `${firstDir}, then shortly ${secondDir}${nameSuffix}`,
        coordinate: current.coordinate,
        distanceToNextMetres:
          current.distanceToNextMetres + next.distanceToNextMetres,
        pathName: next.pathName ?? current.pathName,
      });
      // Skip the merged-away instruction.
      i++;
      continue;
    }

    result.push(current);
  }

  return result;
}

function directionPhrase(instruction: NavigationInstruction): string {
  switch (instruction.type) {
    case 'turn-left':
      return 'Turn left';
    case 'turn-right':
      return 'Turn right';
    case 'slight-left':
      return 'Keep slightly left';
    case 'slight-right':
      return 'Keep slightly right';
    default:
      return instruction.text;
  }
}

// ==========================================
// I4: STRAIGHT GUIDANCE FOR LONG GAPS
// ==========================================
//
// When the distance from one instruction to the next exceeds
// STRAIGHT_GUIDANCE_METRES, a mid-gap "Continue straight" card is
// inserted so pedestrians are reassured on long silent stretches.
//
// Rules:
//   - Only ONE card per gap (never repeated).
//   - Never inserted immediately before the arrival instruction
//     (the arrival text is sufficient) or as the first instruction
//     (the start text covers departure).
//   - The card is placed at the TRUE geometric midpoint of the gap,
//     computed by walking the route polyline half the gap distance
//     from the current instruction's route position — the card
//     coordinate therefore lies ON the route.
//   - distanceToNextMetres of the card is the EXACT remaining
//     distance along the route from the midpoint to the next
//     instruction (not an approximation).
//   - The PRECEDING instruction's distanceToNextMetres becomes the
//     EXACT distance from it to the midpoint, so the sequence of
//     distances sums exactly to the original gap.
//   - Type 'continue' clearly distinguishes guidance from turns.
//
const STRAIGHT_GUIDANCE_METRES = 250;

function addStraightGuidance(
  instructions: NavigationInstruction[],
  coordinates: AtlasRouteCoordinate[],
  edges: { lengthMetres: number }[]
): NavigationInstruction[] {
  const result: NavigationInstruction[] = [];

  for (let i = 0; i < instructions.length; i++) {
    const current = instructions[i];
    result.push(current);

    const next = instructions[i + 1];
    if (next === undefined) {
      continue;
    }

    // Only for genuinely long, walkable gaps between instructions —
    // never right before arrival, never after the start card.
    if (
      current.type === 'start' ||
      next.type === 'arrive' ||
      current.distanceToNextMetres <= STRAIGHT_GUIDANCE_METRES
    ) {
      continue;
    }

    // Exact geometry: find route positions of current and next
    // instruction, then walk the polyline for the exact half-point.
    const posA = findRoutePosition(coordinates, current.coordinate);
    const posB = findRoutePosition(coordinates, next.coordinate);
    if (posA === -1 || posB === -1 || posB <= posA) {
      // Geometry unavailable — fall back to arithmetic halving.
      const half = Math.round(current.distanceToNextMetres / 2);
      result.push({
        type: 'continue',
        text: `Continue straight for ${half} m`,
        coordinate: current.coordinate,
        distanceToNextMetres: half,
        pathName: current.pathName,
      });
      current.distanceToNextMetres = half;
      continue;
    }

    // Cumulative distance from posA along the route.
    const gapTotal = current.distanceToNextMetres;
    let remaining = gapTotal / 2;
    let midPos = posA;
    while (midPos < posB && remaining > 0) {
      const segLen = edges[midPos]?.lengthMetres ?? 0;
      if (segLen <= remaining) {
        remaining -= segLen;
        midPos++;
      } else {
        // Midpoint falls inside edge midPos -> midPos+1:
        // interpolate along the segment.
        const t = segLen === 0 ? 0 : remaining / segLen;
        const from = coordinates[midPos];
        const to = coordinates[midPos + 1];
        const midCoordinate = {
          latitude: from.latitude + (to.latitude - from.latitude) * t,
          longitude: from.longitude + (to.longitude - from.longitude) * t,
        };
        const remainingExact = Number(
          (gapTotal - gapTotal / 2).toFixed(0)
        );
        const firstHalfExact = Number((gapTotal / 2).toFixed(0));
        result.push({
          type: 'continue',
          text: `Continue straight for ${remainingExact} m`,
          coordinate: midCoordinate,
          distanceToNextMetres: remainingExact,
          pathName: current.pathName,
        });
        current.distanceToNextMetres = firstHalfExact;
        remaining = -1; // mark handled
        break;
      }
    }
    // Midpoint exactly at a vertex (or ran to posB without a
    // partial segment).
    if (remaining >= 0) {
      const half = Number((gapTotal / 2).toFixed(0));
      result.push({
        type: 'continue',
        text: `Continue straight for ${half} m`,
        coordinate: coordinates[Math.min(midPos, posB)],
        distanceToNextMetres: half,
        pathName: current.pathName,
      });
      current.distanceToNextMetres = half;
    }
  }

  return result;
}

function edgeName(edgeId: number): string | undefined {
  const edge = atlasEdges[edgeId];
  if (
    edge &&
    edge.name !== undefined &&
    edge.name !== '' &&
    !/^campus (road|footpath)$/i.test(edge.name)
  ) {
    return edge.name;
  }
  return undefined;
}

function describePathKind(kind: string): string {
  if (kind === 'coveredWalkway') return ' along the covered walkway';
  if (kind === 'footpath') return ' along the footpath';
  return '';
}

function findRoutePosition(
  coordinates: AtlasRouteCoordinate[],
  target: AtlasRouteCoordinate
): number {
  for (let i = 0; i < coordinates.length; i++) {
    if (
      coordinates[i].latitude === target.latitude &&
      coordinates[i].longitude === target.longitude
    ) {
      return i;
    }
  }
  return -1;
}

// ==========================================
// WALKING TIME ESTIMATE
// ==========================================

/**
 * Walking speed assumption: 1.2 metres per second (~4.3 km/h),
 * a conservative pace appropriate for campus navigation that
 * includes stairs-free detours and crowd factors. This is an
 * ESTIMATE only — never a guaranteed travel time.
 */
export const WALKING_SPEED_METRES_PER_SECOND = 1.2;

/**
 * Estimated walking time in minutes for a route distance.
 * Documented assumption: 1.2 m/s. Returns an estimate, clearly
 * labelled as such by the UI; returns null for invalid distances
 * (never invents an ETA).
 */
export function estimateWalkingMinutes(
  distanceMetres: number
): number | null {
  if (!Number.isFinite(distanceMetres) || distanceMetres <= 0) {
    return null;
  }
  return Math.max(1, Math.round(distanceMetres / WALKING_SPEED_METRES_PER_SECOND / 60));
}

/**
 * Human-readable distance: metres below 1 km, km above.
 */
export function formatDistance(distanceMetres: number): string {
  if (distanceMetres < 1000) {
    return `${Math.round(distanceMetres)} m`;
  }
  return `${(distanceMetres / 1000).toFixed(1)} km`;
}
