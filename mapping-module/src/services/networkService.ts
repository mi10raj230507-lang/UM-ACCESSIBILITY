
import {
  campusPaths,
  PathClassification,
  AccessStatus,
  RouteEligibility,
  getRouteEligibility,
} from './pathService';

// ==========================================
// TYPES
// ==========================================

export type NetworkEdge = {
  from: number;
  to: number;
  wayId: number;
  classification: PathClassification;
  accessStatus: AccessStatus;
  routeEligibility: RouteEligibility;
  distanceMetres: number;
  routingCost: number;
};

export type NetworkNode = {
  id: number;
  latitude: number;
  longitude: number;
};

export type WheelchairRoute = {
  nodeIds: number[];
  coordinates: {
    latitude: number;
    longitude: number;
  }[];
  edges: NetworkEdge[];
  distanceMetres: number;
  routingCost: number;
  usesCautionPaths: boolean;
  status: 'confirmed-only' | 'includes-unverified-paths';
};

export type NearestNodeResult = {
  nodeId: number;
  distanceMetres: number;
};

export type PedestrianNetwork = {
  nodes: Map<number, NetworkNode>;
  adjacency: Map<number, NetworkEdge[]>;
  edges: NetworkEdge[];
  wheelchairAdjacency: Map<number, NetworkEdge[]>;
  wheelchairEdges: NetworkEdge[];
};

export type ConnectedComponent = {
  id: number;
  nodeCount: number;
  nodeIds: number[];
  coordinates: {
    latitude: number;
    longitude: number;
  }[];
  center: {
    latitude: number;
    longitude: number;
  };
  bounds: {
    north: number;
    south: number;
    east: number;
    west: number;
  };
};

export type WheelchairRouteResult = {
  route: WheelchairRoute | null;
  startNode: NearestNodeResult | null;
  destinationNode: NearestNodeResult | null;
  error?: string;
};

// ==========================================
// DISTANCE CALCULATION
// ==========================================

function calculateDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const earthRadius = 6371000;

  const toRadians = (degrees: number) =>
    (degrees * Math.PI) / 180;

  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) ** 2;

  return (
    2 *
    earthRadius *
    Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  );
}

// ==========================================
// ROUTING COST
// ==========================================

function calculateRoutingCost(
  distance: number,
  eligibility: RouteEligibility
): number {
  switch (eligibility) {
    case 'confirmed':
      return distance;

    case 'caution':
      return distance * 3;

    case 'blocked':
      return Infinity;
  }
}

// ==========================================
// BUILD PEDESTRIAN NETWORK
// ==========================================

export function buildPedestrianNetwork(): PedestrianNetwork {
  const nodes = new Map<number, NetworkNode>();
  const adjacency = new Map<number, NetworkEdge[]>();
  const wheelchairAdjacency = new Map<number, NetworkEdge[]>();

  const edges: NetworkEdge[] = [];
  const wheelchairEdges: NetworkEdge[] = [];

  for (const path of campusPaths) {
    if (
      path.nodeIds.length < 2 ||
      path.nodeIds.length !== path.coordinates.length
    ) {
      continue;
    }

    const eligibility = getRouteEligibility(path);

    // Register all nodes.
    path.nodeIds.forEach((nodeId, index) => {
      const coordinate = path.coordinates[index];

      nodes.set(nodeId, {
        id: nodeId,
        latitude: coordinate.latitude,
        longitude: coordinate.longitude,
      });

      if (!adjacency.has(nodeId)) {
        adjacency.set(nodeId, []);
      }

      if (!wheelchairAdjacency.has(nodeId)) {
        wheelchairAdjacency.set(nodeId, []);
      }
    });

    // Connect consecutive nodes.
    for (let i = 0; i < path.nodeIds.length - 1; i++) {
      const from = path.nodeIds[i];
      const to = path.nodeIds[i + 1];

      const start = path.coordinates[i];
      const end = path.coordinates[i + 1];

      const distance = calculateDistance(
        start.latitude,
        start.longitude,
        end.latitude,
        end.longitude
      );

      const edge: NetworkEdge = {
        from,
        to,
        wayId: path.id,
        classification: path.classification,
        accessStatus: path.accessStatus,
        routeEligibility: eligibility,
        distanceMetres: distance,
        routingCost: calculateRoutingCost(
          distance,
          eligibility
        ),
      };

      // Full pedestrian network.
      edges.push(edge);
      adjacency.get(from)?.push(edge);

      adjacency.get(to)?.push({
        ...edge,
        from: to,
        to: from,
      });

      // Wheelchair network excludes blocked paths.
      if (eligibility !== 'blocked') {
        wheelchairEdges.push(edge);
        wheelchairAdjacency.get(from)?.push(edge);

        wheelchairAdjacency.get(to)?.push({
          ...edge,
          from: to,
          to: from,
        });
      }
    }
  }

  return {
    nodes,
    adjacency,
    edges,
    wheelchairAdjacency,
    wheelchairEdges,
  };
}

// Build network once.
export const pedestrianNetwork = buildPedestrianNetwork();

// ==========================================
// FIND NEAREST WHEELCHAIR NODE
// ==========================================

export function findNearestWheelchairNode(
  latitude: number,
  longitude: number,
  maxDistanceMetres: number = 50
): NearestNodeResult | null {
  let nearestNode: NearestNodeResult | null = null;

  for (const node of pedestrianNetwork.nodes.values()) {
    const connections =
      pedestrianNetwork.wheelchairAdjacency.get(node.id) ?? [];

    if (connections.length === 0) {
      continue;
    }

    const distance = calculateDistance(
      latitude,
      longitude,
      node.latitude,
      node.longitude
    );

    if (
      distance <= maxDistanceMetres &&
      (
        nearestNode === null ||
        distance < nearestNode.distanceMetres
      )
    ) {
      nearestNode = {
        nodeId: node.id,
        distanceMetres: distance,
      };
    }
  }

  return nearestNode;
}

// ==========================================
// CONNECTED COMPONENT ANALYSIS
// ==========================================

export function getAllConnectedComponents(): ConnectedComponent[] {
  const visited = new Set<number>();
  const components: ConnectedComponent[] = [];

  for (const nodeId of pedestrianNetwork.nodes.keys()) {
    if (visited.has(nodeId)) {
      continue;
    }

    const nodeIds: number[] = [];
    const queue: number[] = [nodeId];

    visited.add(nodeId);

    let queueIndex = 0;

    while (queueIndex < queue.length) {
      const current = queue[queueIndex++];
      nodeIds.push(current);

      const connections =
        pedestrianNetwork.adjacency.get(current) ?? [];

      for (const edge of connections) {
        if (!visited.has(edge.to)) {
          visited.add(edge.to);
          queue.push(edge.to);
        }
      }
    }

    const componentNodes = nodeIds
      .map((id) => pedestrianNetwork.nodes.get(id))
      .filter(
        (node): node is NetworkNode => node !== undefined
      );

    const latitudes = componentNodes.map(
      (node) => node.latitude
    );

    const longitudes = componentNodes.map(
      (node) => node.longitude
    );

    const centerLatitude =
      latitudes.reduce((sum, value) => sum + value, 0) /
      latitudes.length;

    const centerLongitude =
      longitudes.reduce((sum, value) => sum + value, 0) /
      longitudes.length;

    components.push({
      id: 0,
      nodeCount: nodeIds.length,
      nodeIds,

      coordinates: componentNodes.map((node) => ({
        latitude: node.latitude,
        longitude: node.longitude,
      })),

      center: {
        latitude: Number(centerLatitude.toFixed(6)),
        longitude: Number(centerLongitude.toFixed(6)),
      },

      bounds: {
        north: Math.max(...latitudes),
        south: Math.min(...latitudes),
        east: Math.max(...longitudes),
        west: Math.min(...longitudes),
      },
    });
  }

  components.sort(
    (a, b) => b.nodeCount - a.nodeCount
  );

  components.forEach((component, index) => {
    component.id = index + 1;
  });

  return components;
}

// Build component data once.
export const campusComponents =
  getAllConnectedComponents();

// ==========================================
// NODE-TO-COMPONENT MAPPING
// ==========================================

export const nodeToComponent = new Map<number, number>();

for (const component of campusComponents) {
  for (const nodeId of component.nodeIds) {
    nodeToComponent.set(nodeId, component.id);
  }
}

export function getPathComponentId(
  nodeIds: number[]
): number | undefined {
  if (nodeIds.length === 0) {
    return undefined;
  }

  return nodeToComponent.get(nodeIds[0]);
}

// ==========================================
// COMPONENT COLOURS
// ==========================================

export function getComponentColor(
  componentId: number
): string {
  const hue =
    ((componentId - 1) * 137.508) % 360;

  const saturation = 70;
  const lightness = 45;

  const chroma =
    (1 -
      Math.abs((2 * lightness) / 100 - 1)) *
    (saturation / 100);

  const x =
    chroma *
    (1 - Math.abs(((hue / 60) % 2) - 1));

  const m = lightness / 100 - chroma / 2;

  let r = 0;
  let g = 0;
  let b = 0;

  if (hue < 60) {
    r = chroma;
    g = x;
  } else if (hue < 120) {
    r = x;
    g = chroma;
  } else if (hue < 180) {
    g = chroma;
    b = x;
  } else if (hue < 240) {
    g = x;
    b = chroma;
  } else if (hue < 300) {
    r = x;
    b = chroma;
  } else {
    r = chroma;
    b = x;
  }

  const toHex = (value: number) =>
    Math.round((value + m) * 255)
      .toString(16)
      .padStart(2, '0');

  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

// ==========================================
// NETWORK SUMMARY
// ==========================================

export function getNetworkSummary() {
  const validPaths = campusPaths.filter(
    (path) =>
      path.nodeIds.length >= 2 &&
      path.nodeIds.length === path.coordinates.length
  );

  const invalidPaths =
    campusPaths.length - validPaths.length;

  const connectedNodes = Array.from(
    pedestrianNetwork.adjacency.values()
  ).filter(
    (connections) => connections.length > 0
  ).length;

  return {
    totalPaths: campusPaths.length,
    validPaths: validPaths.length,
    invalidPaths,
    totalNodes: pedestrianNetwork.nodes.size,
    totalEdges: pedestrianNetwork.edges.length,
    connectedNodes,

    accessibleEdges: pedestrianNetwork.edges.filter(
      (edge) => edge.classification === 'accessible'
    ).length,

    inaccessibleEdges: pedestrianNetwork.edges.filter(
      (edge) => edge.classification === 'inaccessible'
    ).length,

    stairsEdges: pedestrianNetwork.edges.filter(
      (edge) => edge.classification === 'stairs'
    ).length,

    unknownEdges: pedestrianNetwork.edges.filter(
      (edge) => edge.classification === 'unknown'
    ).length,
  };
}

// ==========================================
// WHEELCHAIR NETWORK SUMMARY
// ==========================================

export function getWheelchairNetworkSummary() {
  return {
    totalEdges: pedestrianNetwork.edges.length,

    usableEdges: pedestrianNetwork.wheelchairEdges.length,

    confirmedEdges:
      pedestrianNetwork.wheelchairEdges.filter(
        (edge) => edge.routeEligibility === 'confirmed'
      ).length,

    cautionEdges:
      pedestrianNetwork.wheelchairEdges.filter(
        (edge) => edge.routeEligibility === 'caution'
      ).length,

    blockedEdges:
      pedestrianNetwork.edges.filter(
        (edge) => edge.routeEligibility === 'blocked'
      ).length,

    excludedEdges:
      pedestrianNetwork.edges.length -
      pedestrianNetwork.wheelchairEdges.length,
  };
}

// ==========================================
// CONNECTED COMPONENT SUMMARY
// ==========================================

export function getConnectedComponents() {
  const components = campusComponents;

  return {
    totalComponents: components.length,

    largestComponentSize:
      components[0]?.nodeCount ?? 0,

    smallestComponentSize:
      components[components.length - 1]?.nodeCount ?? 0,

    topComponents: components.slice(0, 10).map(
      (component) => ({
        rank: component.id,
        nodeCount: component.nodeCount,
        center: component.center,
        bounds: component.bounds,
      })
    ),
  };
}

// ==========================================
// WHEELCHAIR ROUTING ENGINE
// ==========================================

export function calculateWheelchairRoute(
  startLatitude: number,
  startLongitude: number,
  destinationLatitude: number,
  destinationLongitude: number,
  maxSnapDistanceMetres: number = 50
): WheelchairRouteResult {
  // Find the nearest usable starting node.
  const startNode = findNearestWheelchairNode(
    startLatitude,
    startLongitude,
    maxSnapDistanceMetres
  );

  const nearestDestinationNode =
    findNearestWheelchairNode(
      destinationLatitude,
      destinationLongitude,
      maxSnapDistanceMetres
    );

  if (!startNode) {
    return {
      route: null,
      startNode: null,
      destinationNode: nearestDestinationNode,
      error: 'No usable path near starting location.',
    };
  }

  if (!nearestDestinationNode) {
    return {
      route: null,
      startNode,
      destinationNode: null,
      error: 'No usable path near destination.',
    };
  }

  const startId = startNode.nodeId;

  // Initialise Dijkstra.
  const distances = new Map<number, number>();
  const previousEdges = new Map<number, NetworkEdge>();
  const visited = new Set<number>();

  for (const nodeId of pedestrianNetwork.nodes.keys()) {
    distances.set(nodeId, Infinity);
  }

  distances.set(startId, 0);

  // Explore every reachable wheelchair-network node.
  while (true) {
    let currentNode: number | null = null;
    let lowestCost = Infinity;

    for (const [nodeId, cost] of distances.entries()) {
      if (!visited.has(nodeId) && cost < lowestCost) {
        lowestCost = cost;
        currentNode = nodeId;
      }
    }

    if (currentNode === null) {
      break;
    }

    visited.add(currentNode);

    const connections =
      pedestrianNetwork.wheelchairAdjacency.get(currentNode) ?? [];

    for (const edge of connections) {
      if (visited.has(edge.to)) {
        continue;
      }

      const newCost = lowestCost + edge.routingCost;

      if (newCost < (distances.get(edge.to) ?? Infinity)) {
        distances.set(edge.to, newCost);
        previousEdges.set(edge.to, edge);
      }
    }
  }

  // Find the closest reachable node near the destination.
  let targetNode: NearestNodeResult | null = null;
  let closestDistance = Infinity;

  for (const [nodeId, cost] of distances.entries()) {
    if (!Number.isFinite(cost)) {
      continue;
    }

    const node = pedestrianNetwork.nodes.get(nodeId);

    if (!node) {
      continue;
    }

    const connections =
      pedestrianNetwork.wheelchairAdjacency.get(nodeId) ?? [];

    if (connections.length === 0) {
      continue;
    }

    const distance = calculateDistance(
      destinationLatitude,
      destinationLongitude,
      node.latitude,
      node.longitude
    );

    if (
      distance <= maxSnapDistanceMetres &&
      distance < closestDistance
    ) {
      closestDistance = distance;

      targetNode = {
        nodeId,
        distanceMetres: distance,
      };
    }
  }

  if (!targetNode) {
    return {
      route: null,
      startNode,
      destinationNode: nearestDestinationNode,
      error: 'No reachable network node found near destination.',
    };
  }

  const destinationId = targetNode.nodeId;

  // Reconstruct the route.
  const routeEdges: NetworkEdge[] = [];
  const routeNodeIds: number[] = [destinationId];

  let currentId = destinationId;

  while (currentId !== startId) {
    const edge = previousEdges.get(currentId);

    if (!edge) {
      return {
        route: null,
        startNode,
        destinationNode: targetNode,
        error: 'Unable to reconstruct route.',
      };
    }

    routeEdges.push(edge);

    currentId = edge.from;
    routeNodeIds.push(currentId);
  }

  routeEdges.reverse();
  routeNodeIds.reverse();

  // Calculate route details.
  const totalDistance = routeEdges.reduce(
    (total, edge) => total + edge.distanceMetres,
    0
  );

  const finalCost = distances.get(destinationId)!;

  const usesCautionPaths = routeEdges.some(
    (edge) => edge.routeEligibility === 'caution'
  );

  // Retrieve route coordinates.
  const coordinates = routeNodeIds
    .map((nodeId) => pedestrianNetwork.nodes.get(nodeId))
    .filter(
      (node): node is NetworkNode => node !== undefined
    )
    .map((node) => ({
      latitude: node.latitude,
      longitude: node.longitude,
    }));

  const route: WheelchairRoute = {
    nodeIds: routeNodeIds,
    coordinates,
    edges: routeEdges,
    distanceMetres: totalDistance,
    routingCost: finalCost,
    usesCautionPaths,
    status: usesCautionPaths
      ? 'includes-unverified-paths'
      : 'confirmed-only',
  };

  return {
    route,
    startNode,
    destinationNode: targetNode,
  };
}
