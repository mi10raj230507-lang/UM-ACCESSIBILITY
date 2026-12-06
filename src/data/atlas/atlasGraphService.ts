import umGraphJson from './umGraph.json';

// ==========================================
// UM 3D ATLAS — ROUTING GRAPH
// ==========================================
//
// Source: external-datasets/um-3d-atlas/um_graph.geojson
// (copied verbatim to src/data/atlas/umGraph.json — the original
// external dataset file is never modified or imported directly).
//
// The Atlas graph is a compact JSON structure:
//
//   nodes: 17,509 [longitude, latitude] pairs (WGS84 decimal
//          degrees). A node's ID is its array index. THESE INDICES
//          ARE LOAD-BEARING: `entrance_node` properties in
//          um_building.geojson and um_context.geojson POIs are
//          references into this array.
//
//   edges: 19,450 arrays [from, to, length_m, kind, class, name]
//          where from/to are node indices.
//
// ==========================================
// INFERRED FIELD SEMANTICS — NOT CONFIRMED
// ==========================================
//
// The Atlas files ship no schema documentation. The meanings of
// edge fields `kind` and `class` below were INFERRED during the
// dataset audit by cross-tabulating values against edge names
// ("Campus Road", "Campus Footpath", "Covered Walkway / Shortcut",
// "Stairway"):
//
//   kind (field 3):
//     0 = road / driveway            (12,976 edges)
//     1 = footpath                   ( 4,496 edges)
//     2 = covered walkway / shortcut ( 1,648 edges)
//     3 = stairway                   (   330 edges)
//
//   class (field 4):
//     3 = usable                     (12,966 edges)
//     2 = caution                    ( 6,152 edges)
//     0 = blocked / not traversable (   332 edges)
//
//   Cross-tabulation evidence (edges, kind → class):
//     roads            → mostly class 3
//     footpaths        → mostly class 2
//     covered walkways → class 2 or 3
//     stairways        → class 0 (all 326 named "Stairway" edges)
//
// IMPORTANT: these classifications are INFERRED, not confirmed.
// They must NOT be treated as accessibility information. A
// "usable" edge is not a wheelchair-accessible edge; no Atlas edge
// carries verified wheelchair, tactile-paving, ramp, handrail or
// surface data. All Atlas-derived accessibility status defaults to
// UNKNOWN. See AtlasEdgeAccessibility below.
//
// ==========================================
// TYPES
// ==========================================

/** Inferred edge kind (see semantics above). */
export type AtlasEdgeKind =
  | 'road'
  | 'footpath'
  | 'coveredWalkway'
  | 'stairway';

/**
 * Inferred edge usability class (see semantics above).
 * This is NOT an accessibility classification.
 */
export type AtlasEdgeClass =
  | 'usable'
  | 'caution'
  | 'blocked';

export type AtlasNode = {
  /** Index into the Atlas node array — stable, referenced by entrance_node. */
  id: number;
  longitude: number;
  latitude: number;
};

export type AtlasEdge = {
  /** Index into the Atlas edge array. */
  id: number;
  from: number;
  to: number;
  /** Edge length in metres, as provided by the Atlas dataset. */
  lengthMetres: number;
  /** Inferred kind — unconfirmed. */
  kind: AtlasEdgeKind;
  /** Inferred usability class — unconfirmed, NOT accessibility. */
  edgeClass: AtlasEdgeClass;
  /** Street / path name from the Atlas dataset, where present. */
  name: string | undefined;
};

/** Raw Atlas JSON shapes (kept private to this module). */
type RawAtlasGraph = {
  nodes: [number, number][];
  edges: [number, number, number, number, number, string][];
};

/**
 * Accessibility view of an Atlas edge.
 *
 * The Atlas dataset contains no verified accessibility data, so
 * every edge starts UNKNOWN. When an edge is reliably matched to an
 * OSM way (see atlasOsmService), the classification fields are
 * populated from the OSM tags — and only then.
 */
export type AtlasEdgeAccessibility = {
  /** Atlas edge id this accessibility information belongs to. */
  edgeId: number;
  /** True only when a reliable OSM way match exists. */
  matchedToOsm: boolean;
  /** Path classification derived from matched OSM tags. */
  classification: 'accessible' | 'inaccessible' | 'stairs' | 'unknown';
  /** Access status derived from matched OSM tags. */
  accessStatus: 'restricted' | 'unrestricted' | 'unknown';
};

const RAW_KIND_BY_CODE: Record<number, AtlasEdgeKind> = {
  0: 'road',
  1: 'footpath',
  2: 'coveredWalkway',
  3: 'stairway',
};

const RAW_CLASS_BY_CODE: Record<number, AtlasEdgeClass> = {
  3: 'usable',
  2: 'caution',
  0: 'blocked',
};

// ==========================================
// VALIDATION
// ==========================================

const LON_MIN = 101.0;
const LON_MAX = 102.0;
const LAT_MIN = 3.0;
const LAT_MAX = 4.0;
const MAX_EDGE_LENGTH = 500;

export type AtlasGraphValidation = {
  nodeCount: number;
  edgeCount: number;
  valid: boolean;
  errors: string[];
};

function validateRawGraph(
  raw: RawAtlasGraph
): AtlasGraphValidation {
  const errors: string[] = [];

  if (!Array.isArray(raw.nodes) || raw.nodes.length === 0) {
    errors.push('nodes array is missing or empty');
  }
  if (!Array.isArray(raw.edges) || raw.edges.length === 0) {
    errors.push('edges array is missing or empty');
  }

  if (errors.length > 0) {
    return {
      nodeCount: raw.nodes?.length ?? 0,
      edgeCount: raw.edges?.length ?? 0,
      valid: false,
      errors,
    };
  }

  raw.nodes.forEach((node, index) => {
    const lon = node?.[0];
    const lat = node?.[1];
    if (
      typeof lon !== 'number' || !Number.isFinite(lon) ||
      typeof lat !== 'number' || !Number.isFinite(lat) ||
      lon < LON_MIN || lon > LON_MAX ||
      lat < LAT_MIN || lat > LAT_MAX
    ) {
      errors.push(`node ${index} has invalid coordinates: ${JSON.stringify(node)}`);
    }
  });

  raw.edges.forEach((edge, index) => {
    const [from, to, lengthMetres, kind, edgeClass] = edge;

    if (
      typeof from !== 'number' || !Number.isInteger(from) ||
      from < 0 || from >= raw.nodes.length
    ) {
      errors.push(`edge ${index} references invalid node index: ${from}`);
    }
    if (
      typeof to !== 'number' || !Number.isInteger(to) ||
      to < 0 || to >= raw.nodes.length
    ) {
      errors.push(`edge ${index} references invalid node index: ${to}`);
    }
    if (
      typeof lengthMetres !== 'number' ||
      !Number.isFinite(lengthMetres) ||
      lengthMetres <= 0 || lengthMetres > MAX_EDGE_LENGTH
    ) {
      errors.push(`edge ${index} has invalid length: ${lengthMetres}`);
    }
    if (!(kind in RAW_KIND_BY_CODE)) {
      errors.push(`edge ${index} has unknown kind code: ${kind}`);
    }
    if (!(edgeClass in RAW_CLASS_BY_CODE)) {
      errors.push(`edge ${index} has unknown class code: ${edgeClass}`);
    }
  });

  return {
    nodeCount: raw.nodes.length,
    edgeCount: raw.edges.length,
    valid: errors.length === 0,
    errors,
  };
}

const rawGraph = umGraphJson as RawAtlasGraph;

export const atlasGraphValidation: AtlasGraphValidation =
  validateRawGraph(rawGraph);

// ==========================================
// PARSE
// ==========================================

function parseAtlasGraph(
  raw: RawAtlasGraph
): { nodes: AtlasNode[]; edges: AtlasEdge[] } {
  const nodes: AtlasNode[] = raw.nodes.map(
    ([longitude, latitude], id) => ({ id, longitude, latitude })
  );

  const edges: AtlasEdge[] = raw.edges.map(
    ([from, to, lengthMetres, kind, edgeClass, name], id) => ({
      id,
      from,
      to,
      lengthMetres,
      kind: RAW_KIND_BY_CODE[kind] ?? 'road',
      edgeClass: RAW_CLASS_BY_CODE[edgeClass] ?? 'caution',
      name: name === '' ? undefined : name,
    })
  );

  return { nodes, edges };
}

const parsedGraph = parseAtlasGraph(rawGraph);

/**
 * Atlas graph nodes. Array index === node id === the `entrance_node`
 * value referenced by Atlas buildings and POIs.
 */
export const atlasNodes: AtlasNode[] = parsedGraph.nodes;

/**
 * Atlas graph edges, with all original attributes preserved
 * (from, to, length_m, kind, class, name).
 */
export const atlasEdges: AtlasEdge[] = parsedGraph.edges;

// ==========================================
// LOOKUP HELPERS
// ==========================================

/**
 * Returns the Atlas node for a node index, or undefined when out of
 * range. Used to resolve `entrance_node` references.
 */
export function getAtlasNode(
  nodeIndex: number
): AtlasNode | undefined {
  if (
    typeof nodeIndex !== 'number' ||
    !Number.isInteger(nodeIndex) ||
    nodeIndex < 0 ||
    nodeIndex >= atlasNodes.length
  ) {
    return undefined;
  }
  return atlasNodes[nodeIndex];
}

/**
 * Returns the latitude/longitude of a node referenced by an
 * `entrance_node` index, or undefined when the reference is invalid.
 */
export function getEntranceNodeLocation(
  nodeIndex: number
): { latitude: number; longitude: number } | undefined {
  const node = getAtlasNode(nodeIndex);
  if (!node) {
    return undefined;
  }
  return {
    latitude: node.latitude,
    longitude: node.longitude,
  };
}

/**
 * Returns all edges incident to a node, in both directions.
 * O(edgeCount) — prefer building an adjacency index once via
 * buildAtlasAdjacency when performing repeated lookups.
 */
export function getAtlasEdgesForNode(
  nodeIndex: number
): AtlasEdge[] {
  return atlasEdges.filter(
    (edge) => edge.from === nodeIndex || edge.to === nodeIndex
  );
}

// ==========================================
// ADJACENCY
// ==========================================

export type AtlasAdjacencyEntry = {
  edge: AtlasEdge;
  /** Node on the other end of the edge. */
  neighbour: number;
};

/**
 * Builds a directed adjacency index over the Atlas graph.
 * Each undirected Atlas edge appears in both nodes' entries.
 * Built once per app run (module-level singleton below).
 */
export function buildAtlasAdjacency(): Map<number, AtlasAdjacencyEntry[]> {
  const adjacency = new Map<number, AtlasAdjacencyEntry[]>();

  for (const node of atlasNodes) {
    adjacency.set(node.id, []);
  }

  for (const edge of atlasEdges) {
    adjacency.get(edge.from)?.push({ edge, neighbour: edge.to });
    adjacency.get(edge.to)?.push({ edge, neighbour: edge.from });
  }

  return adjacency;
}

/** Adjacency index for the full Atlas graph (all edge kinds). */
export const atlasAdjacency: ReadonlyMap<
  number,
  AtlasAdjacencyEntry[]
> = buildAtlasAdjacency();

// ==========================================
// SUMMARY
// ==========================================

export function getAtlasGraphSummary() {
  const kinds = { road: 0, footpath: 0, coveredWalkway: 0, stairway: 0 };
  const classes = { usable: 0, caution: 0, blocked: 0 };
  let named = 0;

  for (const edge of atlasEdges) {
    kinds[edge.kind]++;
    classes[edge.edgeClass]++;
    if (edge.name !== undefined) {
      named++;
    }
  }

  return {
    totalNodes: atlasNodes.length,
    totalEdges: atlasEdges.length,
    edgesByKind: kinds,
    edgesByClass: classes,
    namedEdges: named,
    validation: atlasGraphValidation.valid
      ? 'passed'
      : `${atlasGraphValidation.errors.length} errors`,
  };
}
