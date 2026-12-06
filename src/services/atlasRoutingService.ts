import {
  atlasNodes,
  atlasEdges,
  atlasAdjacency,
  AtlasEdge,
  getAtlasNode,
} from '../data/atlas/atlasGraphService';
import {
  getEffectiveEdgeClassification,
  getEffectiveEdgeAccessStatus,
  getEdgeAccessibility,
  AtlasEdgeSource,
  AccessibilityProvenance,
} from '../data/atlas/atlasOsmService';
import {
  getRouteEligibility,
  PathClassification,
} from './pathService';

// ==========================================
// ATLAS OFFLINE ROUTING ADAPTER
// ==========================================
//
// Provides offline graph traversal over the UM 3D Atlas routing
// graph while preserving the project's accessibility
// classification system.
//
// How accessibility is applied:
//
//   1. Every Atlas edge starts UNKNOWN. The Atlas dataset contains
//      no verified accessibility data, and its inferred `class`
//      field (usable/caution/blocked) is NOT treated as
//      accessibility information.
//   2. Edges matched to OSM ways (atlasOsmService) inherit the
//      OSM-derived classification/accessStatus, from which the
//      existing getRouteEligibility() computes route eligibility
//      (confirmed / caution / blocked) — the same semantics as the
//      current OSM network in networkService.ts.
//   3. Cost model mirrors networkService.calculateRoutingCost:
//      confirmed = distance, caution = 3 × distance,
//      blocked = excluded from traversal.
//   4. A route's status never claims wheelchair accessibility or
//      tactile-paving support merely because it exists in the
//      Atlas graph. Routes are reported as
//      'confirmed-only' (all edges confirmed) or
//      'includes-unverified-edges' (some edges unknown/caution).
//
// Node indices are Atlas array indices — the same indices that
// building entrance_node properties reference.
//
// The existing Valhalla service (routingService.ts) is untouched
// and remains the online fallback until offline routing is
// validated in the field.
//
// ==========================================
// TYPES
// ==========================================

export type AtlasRouteCoordinate = {
  latitude: number;
  longitude: number;
};

export type AtlasRouteEdgeInfo = {
  edgeId: number;
  from: number;
  to: number;
  lengthMetres: number;
  /** Inferred Atlas kind (road/footpath/coveredWalkway/stairway) — unconfirmed. */
  kind: string;
  /**
   * Source of this edge's information: 'osm-matched' when a
   * reliable expanded-OSM way match exists, 'atlas-only' when the
   * edge has no OSM match (unverified).
   */
  source: AtlasEdgeSource;
  /**
   * Verification level of the accessibility information:
   * 'osm-derived' for OSM-matched edges, 'unknown' for Atlas-only
   * edges. NEVER 'field-verified' from this routing adapter —
   * field verification lives exclusively in tactileSurveyService.
   */
  provenance: AccessibilityProvenance;
  /** OSM way id that provided the accessibility tags, when matched. */
  osmWayId: number | undefined;
  /** OSM-derived classification, 'unknown' when unmatched. */
  classification: PathClassification;
  /** OSM-derived access status, 'unknown' when unmatched. */
  accessStatus: 'restricted' | 'unrestricted' | 'unknown';
  /** Route eligibility derived from the two fields above. */
  routeEligibility: 'confirmed' | 'caution' | 'blocked';
};

export type AtlasRoute = {
  /** Atlas node indices along the route, start to end. */
  nodeIds: number[];
  coordinates: AtlasRouteCoordinate[];
  edges: AtlasRouteEdgeInfo[];
  distanceMetres: number;
  routingCost: number;
  /**
   * 'confirmed-only': every edge OSM-confirmed accessible and
   * unrestricted. 'includes-unverified-edges': the route exists in
   * the Atlas graph but some edges carry no confirmed
   * accessibility information — it is NOT a verified wheelchair
   * or tactile route.
   */
  status: 'confirmed-only' | 'includes-unverified-edges';
  usesUnverifiedEdges: boolean;
};

export type AtlasNearestNodeResult = {
  nodeIndex: number;
  distanceMetres: number;
};

export type AtlasRouteResult = {
  route: AtlasRoute | null;
  startNode: AtlasNearestNodeResult | null;
  destinationNode: AtlasNearestNodeResult | null;
  error?: string;
};

// ==========================================
// DISTANCE + COST
// ==========================================

const EARTH_RADIUS_METRES = 6371000;

function haversineMetres(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) ** 2;

  return 2 * EARTH_RADIUS_METRES * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function calculateRoutingCost(
  distanceMetres: number,
  eligibility: 'confirmed' | 'caution' | 'blocked',
  edgeKind?: string
): number {
  switch (eligibility) {
    case 'confirmed':
      return distanceMetres;
    case 'caution':
      // Stage 5D-C (Policy B, validated in 5D-B2): road edges
      // carry a higher caution multiplier (5x) so the router
      // prefers footpaths and covered walkways when reasonable
      // alternatives exist. This is a ROUTING PREFERENCE, not a
      // claim that road edges are unsafe or pedestrian-inaccessible.
      // Non-road caution edges retain the original 3x multiplier.
      if (edgeKind === 'road') {
        return distanceMetres * 5;
      }
      return distanceMetres * 3;
    case 'blocked':
      return Infinity;
  }
}

function getEdgeEligibility(
  edge: AtlasEdge
): 'confirmed' | 'caution' | 'blocked' {
  // Defense-in-depth (Stage 5A, audit finding F2): Atlas stairway
  // edges are always blocked for routing, even when they carry no
  // OSM accessibility match. The Atlas `kind === 'stairway'`
  // designation was corroborated by 329/330 OSM `highway=steps`
  // matches (99.7% agreement, Stage 4B audit). This does NOT
  // interpret other Atlas kind/edgeClass values as accessibility
  // information — only the stairway block is applied.
  if (edge.kind === 'stairway') {
    return 'blocked';
  }

  const classification = getEffectiveEdgeClassification(edge);
  const accessStatus = getEffectiveEdgeAccessStatus(edge);

  return getRouteEligibility({
    classification,
    accessStatus,
  });
}

// ==========================================
// NEAREST NODE SNAPPING
// ==========================================

/**
 * Finds the nearest traversable Atlas node to a coordinate within
 * maxDistanceMetres, preferring pedestrian-connected nodes.
 *
 * Two-tier snapping (Stage 5D-B1):
 *
 *   1. Tier 1 — nearest node with at least one incident footpath
 *      or covered-walkway edge (traversable, per eligibility).
 *      Stairway-only nodes are NOT preferred: a stair connection
 *      is not pedestrian-preferred for routing purposes.
 *   2. Tier 2 (fallback) — nearest node of any kind with a
 *      traversable incident edge, including road-only nodes.
 *
 * Both tiers respect maxDistanceMetres; snapping never anchors to
 * a node farther than the caller's bound merely to avoid roads.
 *
 * Preferring a pedestrian-connected node does NOT mean the node
 * (or its edges) are wheelchair-accessible — edge accessibility
 * still flows exclusively from the OSM eligibility model.
 */
export function findNearestAtlasNode(
  latitude: number,
  longitude: number,
  maxDistanceMetres: number = 50
): AtlasNearestNodeResult | null {
  // I1 (Stage 7B): cache edge eligibility for the duration of this
  // snap operation. getEdgeEligibility is pure over static module
  // data (Atlas edges + the OSM matching map, both immutable after
  // module load), so memoising per-call is safe and avoids
  // recomputing the same edge's eligibility for every node scan.
  // This is a LOCAL cache with function scope — no global mutable
  // state, no staleness risk — and produces identical results.
  const eligibilityCache = new Map<number, boolean>();

  const isNotBlocked = (edge: AtlasEdge): boolean => {
    let cached = eligibilityCache.get(edge.id);
    if (cached === undefined) {
      cached = getEdgeEligibility(edge) !== 'blocked';
      eligibilityCache.set(edge.id, cached);
    }
    return cached;
  };

  const isTraversablePedestrian = (edge: AtlasEdge): boolean => {
    if (edge.kind !== 'footpath' && edge.kind !== 'coveredWalkway') {
      return false;
    }
    return isNotBlocked(edge);
  };

  let nearestPedestrian: AtlasNearestNodeResult | null = null;
  let nearestAny: AtlasNearestNodeResult | null = null;

  for (const [nodeIndex, entries] of atlasAdjacency.entries()) {
    if (entries.length === 0) {
      continue;
    }

    // Skip nodes whose every incident edge is blocked.
    const hasTraversable = entries.some((entry) =>
      isNotBlocked(entry.edge)
    );
    if (!hasTraversable) {
      continue;
    }

    const node = atlasNodes[nodeIndex];
    const distance = haversineMetres(
      latitude,
      longitude,
      node.latitude,
      node.longitude
    );

    if (distance > maxDistanceMetres) {
      continue;
    }

    if (nearestAny === null || distance < nearestAny.distanceMetres) {
      nearestAny = { nodeIndex, distanceMetres: distance };
    }

    // Tier 1 candidate: incident footpath or covered walkway.
    // (Stairway-only nodes deliberately do not qualify.)
    const hasPedestrianEdge = entries.some((entry) =>
      isTraversablePedestrian(entry.edge)
    );

    if (
      hasPedestrianEdge &&
      (nearestPedestrian === null ||
        distance < nearestPedestrian.distanceMetres)
    ) {
      nearestPedestrian = { nodeIndex, distanceMetres: distance };
    }
  }

  return nearestPedestrian ?? nearestAny;
}

// ==========================================
// OFFLINE ROUTING (DIJKSTRA)
// ==========================================

/**
 * Computes an offline walking route over the Atlas graph between
 * two Atlas node indices.
 */
export function calculateAtlasRouteBetweenNodes(
  startNodeIndex: number,
  destinationNodeIndex: number
): AtlasRouteResult {
  const startNode = getAtlasNode(startNodeIndex);
  const destinationNode = getAtlasNode(destinationNodeIndex);

  if (!startNode || !destinationNode) {
    return {
      route: null,
      startNode: null,
      destinationNode: null,
      error: 'Invalid Atlas node reference.',
    };
  }

  const nodeCount = atlasNodes.length;

  // Dijkstra state.
  const distances = new Float64Array(nodeCount).fill(Infinity);
  const previousNode = new Int32Array(nodeCount).fill(-1);
  const previousEdgeId = new Int32Array(nodeCount).fill(-1);
  const visited = new Uint8Array(nodeCount);

  distances[startNodeIndex] = 0;

  // Simple priority queue: array of [cost, nodeIndex], using
  // insertion + linear scan. At campus scale (17.5k nodes) this is
  // adequate; a binary heap can be introduced if profiling demands.
  const queue: [number, number][] = [[0, startNodeIndex]];

  while (queue.length > 0) {
    // Extract minimum.
    let bestIndex = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i][0] < queue[bestIndex][0]) {
        bestIndex = i;
      }
    }
    const [currentCost, currentNode] = queue.splice(bestIndex, 1)[0];

    if (visited[currentNode]) {
      continue;
    }
    visited[currentNode] = 1;

    if (currentNode === destinationNodeIndex) {
      break;
    }

    const entries = atlasAdjacency.get(currentNode) ?? [];

    for (const { edge, neighbour } of entries) {
      if (visited[neighbour]) {
        continue;
      }

      const eligibility = getEdgeEligibility(edge);
      if (eligibility === 'blocked') {
        continue;
      }

      const edgeLength =
        edge.lengthMetres > 0
          ? edge.lengthMetres
          : haversineMetres(
              atlasNodes[edge.from].latitude,
              atlasNodes[edge.from].longitude,
              atlasNodes[edge.to].latitude,
              atlasNodes[edge.to].longitude
            );

      const newCost =
        currentCost +
        calculateRoutingCost(edgeLength, eligibility, edge.kind);

      if (newCost < distances[neighbour]) {
        distances[neighbour] = newCost;
        previousNode[neighbour] = currentNode;
        previousEdgeId[neighbour] = edge.id;
        queue.push([newCost, neighbour]);
      }
    }
  }

  if (!Number.isFinite(distances[destinationNodeIndex])) {
    return {
      route: null,
      startNode: { nodeIndex: startNodeIndex, distanceMetres: 0 },
      destinationNode: { nodeIndex: destinationNodeIndex, distanceMetres: 0 },
      error: 'No traversable route found between these nodes.',
    };
  }

  // Reconstruct route.
  const routeNodeIds: number[] = [destinationNodeIndex];
  const routeEdgeIds: number[] = [];

  let current = destinationNodeIndex;
  while (current !== startNodeIndex) {
    const edgeId = previousEdgeId[current];
    const prev = previousNode[current];
    if (edgeId === -1 || prev === -1) {
      return {
        route: null,
        startNode: { nodeIndex: startNodeIndex, distanceMetres: 0 },
        destinationNode: { nodeIndex: destinationNodeIndex, distanceMetres: 0 },
        error: 'Unable to reconstruct route.',
      };
    }
    routeEdgeIds.push(edgeId);
    routeNodeIds.push(prev);
    current = prev;
  }

  routeNodeIds.reverse();
  routeEdgeIds.reverse();

  // Build edge info + totals.
  const routeEdges: AtlasRouteEdgeInfo[] = [];
  let totalDistance = 0;
  let usesUnverifiedEdges = false;

  for (const edgeId of routeEdgeIds) {
    const edge = atlasEdges[edgeId];
    const classification = getEffectiveEdgeClassification(edge);
    const accessStatus = getEffectiveEdgeAccessStatus(edge);
    const eligibility = getEdgeEligibility(edge);

    // Provenance (Stage 5C): reuse the existing atlasOsmService
    // accessors so each route edge carries its information source.
    // osmWayId is preserved when the edge is OSM-matched; undefined
    // for Atlas-only edges. provenance is 'osm-derived' or
    // 'unknown' — never 'field-verified' (field verification lives
    // exclusively in tactileSurveyService).
    const osmInfo = getEdgeAccessibility(edge.id);

    routeEdges.push({
      edgeId,
      from: edge.from,
      to: edge.to,
      lengthMetres: edge.lengthMetres,
      kind: edge.kind,
      source: osmInfo ? 'osm-matched' : 'atlas-only',
      provenance: osmInfo ? 'osm-derived' : 'unknown',
      osmWayId: osmInfo?.osmWayId,
      classification,
      accessStatus,
      routeEligibility: eligibility,
    });

    totalDistance += edge.lengthMetres;

    if (eligibility !== 'confirmed') {
      usesUnverifiedEdges = true;
    }
  }

  const coordinates: AtlasRouteCoordinate[] = routeNodeIds.map(
    (nodeIndex) => {
      const node = atlasNodes[nodeIndex];
      return { latitude: node.latitude, longitude: node.longitude };
    }
  );

  const route: AtlasRoute = {
    nodeIds: routeNodeIds,
    coordinates,
    edges: routeEdges,
    distanceMetres: totalDistance,
    routingCost: distances[destinationNodeIndex],
    status: usesUnverifiedEdges
      ? 'includes-unverified-edges'
      : 'confirmed-only',
    usesUnverifiedEdges,
  };

  return {
    route,
    startNode: { nodeIndex: startNodeIndex, distanceMetres: 0 },
    destinationNode: { nodeIndex: destinationNodeIndex, distanceMetres: 0 },
  };
}

/**
 * Computes an offline walking route between two coordinates by
 * snapping each to the nearest traversable Atlas node (within
 * maxSnapDistanceMetres).
 */
export function calculateAtlasRoute(
  originLatitude: number,
  originLongitude: number,
  destinationLatitude: number,
  destinationLongitude: number,
  maxSnapDistanceMetres: number = 50
): AtlasRouteResult {
  const startNode = findNearestAtlasNode(
    originLatitude,
    originLongitude,
    maxSnapDistanceMetres
  );

  if (!startNode) {
    return {
      route: null,
      startNode: null,
      destinationNode: null,
      error: 'No usable Atlas graph node near the starting location.',
    };
  }

  const destinationNode = findNearestAtlasNode(
    destinationLatitude,
    destinationLongitude,
    maxSnapDistanceMetres
  );

  if (!destinationNode) {
    return {
      route: null,
      startNode,
      destinationNode: null,
      error: 'No usable Atlas graph node near the destination.',
    };
  }

  const result = calculateAtlasRouteBetweenNodes(
    startNode.nodeIndex,
    destinationNode.nodeIndex
  );

  return {
    ...result,
    startNode,
    destinationNode,
  };
}

/**
 * Computes an offline walking route from a coordinate to a
 * building's entrance node (Atlas node index). The entrance
 * reference is preserved exactly — no snapping is applied to the
 * destination.
 */
export function calculateAtlasRouteToEntrance(
  originLatitude: number,
  originLongitude: number,
  entranceNodeIndex: number,
  maxSnapDistanceMetres: number = 50
): AtlasRouteResult {
  const startNode = findNearestAtlasNode(
    originLatitude,
    originLongitude,
    maxSnapDistanceMetres
  );

  if (!startNode) {
    return {
      route: null,
      startNode: null,
      destinationNode: null,
      error: 'No usable Atlas graph node near the starting location.',
    };
  }

  if (getAtlasNode(entranceNodeIndex) === undefined) {
    return {
      route: null,
      startNode,
      destinationNode: null,
      error: 'Invalid entrance node reference.',
    };
  }

  const result = calculateAtlasRouteBetweenNodes(
    startNode.nodeIndex,
    entranceNodeIndex
  );

  return {
    ...result,
    destinationNode: {
      nodeIndex: entranceNodeIndex,
      distanceMetres: 0,
    },
  };
}
