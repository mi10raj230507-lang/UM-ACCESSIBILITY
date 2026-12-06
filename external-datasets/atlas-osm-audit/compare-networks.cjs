// ============================================================
// Atlas ↔ OSM network comparison audit (Stage 3 — READ-ONLY)
// ============================================================
// Compares the Atlas walking network (footpath, covered walkway,
// stairway edges from src/data/atlas/umGraph.json) against the
// active OSM pedestrian dataset (src/data/umPaths.json).
//
// Method
// ------
// 1. Point-to-segment Hausdorff-style matching: for each Atlas
//    walking edge, treated as a 2-vertex segment, compute the
//    distance from each of its vertices to the nearest OSM way
//    segment; and vice versa for OSM coverage. A segment-level
//    distance is the max of its vertices' nearest distances
//    (conservative: both endpoints must be near OSM geometry).
// 2. Thresholds: 2 m, 5 m, 10 m, 15 m.
// 3. A spatial grid (~55 m cells) accelerates nearest-segment
//    lookups.
// 4. Duplicate Atlas geometry detection: identical unordered node
//    pairs (parallel edges) and coincident segments (same two
//    node coordinates in either direction).
//
// Definitions used in the classification:
//   strongOverlap  — segment distance <= 2 m at the tightest
//                    threshold
//   possibleOverlap — segment distance <= 15 m but > 2 m
//   noOsmMatch     — segment distance > 15 m (or no candidate
//                    within search radius)
//
// IMPORTANT: "noOsmMatch" is NOT the same as "new walkway". The
// Atlas graph was built by a different pipeline that may
// simplify, densify, or re-snapshot OSM data at a different time;
// unmatched edges could be (a) genuinely new coverage, (b) OSM
// data that changed between snapshots, (c) different geometry
// sampling of the same path, or (d) classification differences
// (e.g. road-adjacent sidewalks). The report flags uncertainty.
//
// Usage: node compare-networks.cjs
// Output: comparison-results.json + console summary.
// ============================================================

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const ATLAS_GRAPH = path.join(ROOT, 'src', 'data', 'atlas', 'umGraph.json');
const OSM_PATHS = path.join(ROOT, 'src', 'data', 'umPaths.json');
const OUT_JSON = path.join(__dirname, 'comparison-results.json');

// --------------- constants ---------------
const METRES_PER_DEG_LAT = 111320;
const METRES_PER_DEG_LON = 111320 * Math.cos((3.12 * Math.PI) / 180);
const CELL_DEGREES = 0.0005; // ~55 m
const SEARCH_RADIUS_CELLS = 2; // ~110 m lookup radius
const THRESHOLDS = [2, 5, 10, 15];
const WALKING_KINDS = new Set([1, 2, 3]); // footpath, coveredWalkway, stairway
const KIND_NAMES = { 0: 'road', 1: 'footpath', 2: 'coveredWalkway', 3: 'stairway' };

// --------------- load data ---------------
console.log('Loading datasets...');
const graph = JSON.parse(fs.readFileSync(ATLAS_GRAPH, 'utf8'));
const osmRaw = JSON.parse(
  fs.readFileSync(OSM_PATHS, 'utf8').replace(/^\uFEFF/, '')
);
const nodes = graph.nodes; // [[lon, lat], ...]
const osmWays = osmRaw.elements.filter(
  (e) => Array.isArray(e.geometry) && e.geometry.length >= 2
);

const atlasWalking = graph.edges
  .map((e, i) => ({ id: i, from: e[0], to: e[1], kind: e[3], name: e[5] }))
  .filter((e) => WALKING_KINDS.has(e.kind));

console.log(
  `Atlas walking edges: ${atlasWalking.length} of ${graph.edges.length} total`
);
console.log(`OSM ways: ${osmWays.length}`);

// --------------- spatial grid over OSM segments ---------------
// Each grid cell stores indices of OSM segments whose midpoint
// falls in the cell; a lookup scans neighbouring cells.
const osmSegments = []; // { wayId, a: [lon,lat], b: [lon,lat] }
for (const way of osmWays) {
  for (let i = 0; i < way.geometry.length - 1; i++) {
    osmSegments.push({
      wayId: way.id,
      a: [way.geometry[i].lon, way.geometry[i].lat],
      b: [way.geometry[i + 1].lon, way.geometry[i + 1].lat],
    });
  }
}
console.log(`OSM segments: ${osmSegments.length}`);

const grid = new Map();
function cellKey(lon, lat) {
  return `${Math.floor(lon / CELL_DEGREES)},${Math.floor(lat / CELL_DEGREES)}`;
}
for (let si = 0; si < osmSegments.length; si++) {
  const { a, b } = osmSegments[si];
  const midLon = (a[0] + b[0]) / 2;
  const midLat = (a[1] + b[1]) / 2;
  const key = cellKey(midLon, midLat);
  if (!grid.has(key)) grid.set(key, []);
  grid.get(key).push(si);
}
function nearbySegments(lon, lat) {
  const cx = Math.floor(lon / CELL_DEGREES);
  const cy = Math.floor(lat / CELL_DEGREES);
  const out = [];
  for (let dx = -SEARCH_RADIUS_CELLS; dx <= SEARCH_RADIUS_CELLS; dx++) {
    for (let dy = -SEARCH_RADIUS_CELLS; dy <= SEARCH_RADIUS_CELLS; dy++) {
      const arr = grid.get(`${cx + dx},${cy + dy}`);
      if (arr) out.push(...arr);
    }
  }
  return out;
}

// --------------- geometry helpers ---------------
// Planar metres at campus scale.
function pointToSegmentMetres(p, a, b) {
  const px = p[0] * METRES_PER_DEG_LON;
  const py = p[1] * METRES_PER_DEG_LAT;
  const ax = a[0] * METRES_PER_DEG_LON;
  const ay = a[1] * METRES_PER_DEG_LAT;
  const bx = b[0] * METRES_PER_DEG_LON;
  const by = b[1] * METRES_PER_DEG_LAT;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = 0;
  if (len2 > 0) {
    t = ((px - ax) * dx + (py - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
  }
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// Nearest distance (m) from a point to any OSM segment.
function nearestOsmDistanceMetres(lon, lat) {
  let best = Infinity;
  let bestWayId = null;
  for (const si of nearbySegments(lon, lat)) {
    const seg = osmSegments[si];
    const d = pointToSegmentMetres([lon, lat], seg.a, seg.b);
    if (d < best) {
      best = d;
      bestWayId = seg.wayId;
    }
  }
  return { distance: best, wayId: bestWayId };
}

// --------------- Atlas walking edge → OSM matching ---------------
// Segment-level distance = max of the two endpoint distances
// (conservative both-ends-near criterion).
console.log('Matching Atlas walking edges to OSM...');
const edgeResults = new Map(); // edgeId -> result
for (const edge of atlasWalking) {
  const a = nodes[edge.from];
  const b = nodes[edge.to];
  const da = nearestOsmDistanceMetres(a[0], a[1]);
  const db = nearestOsmDistanceMetres(b[0], b[1]);
  const segDist = Math.max(da.distance, db.distance);
  edgeResults.set(edge.id, {
    edgeId: edge.id,
    from: edge.from,
    to: edge.to,
    kind: KIND_NAMES[edge.kind],
    name: edge.name,
    distanceMetres: segDist,
    matchedOsmWayId: da.distance <= db.distance ? da.wayId : db.wayId,
  });
}

// --------------- OSM way → Atlas coverage ---------------
// Grid over Atlas walking segment midpoints for the reverse check.
console.log('Matching OSM ways to Atlas walking edges...');
const atlasSegGrid = new Map();
const atlasWalkSegments = atlasWalking.map((e) => ({
  edgeId: e.id,
  a: nodes[e.from],
  b: nodes[e.to],
}));
for (let i = 0; i < atlasWalkSegments.length; i++) {
  const { a, b } = atlasWalkSegments[i];
  const key = cellKey((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  if (!atlasSegGrid.has(key)) atlasSegGrid.set(key, []);
  atlasSegGrid.get(key).push(i);
}
function nearbyAtlasSegments(lon, lat) {
  const cx = Math.floor(lon / CELL_DEGREES);
  const cy = Math.floor(lat / CELL_DEGREES);
  const out = [];
  for (let dx = -SEARCH_RADIUS_CELLS; dx <= SEARCH_RADIUS_CELLS; dx++) {
    for (let dy = -SEARCH_RADIUS_CELLS; dy <= SEARCH_RADIUS_CELLS; dy++) {
      const arr = atlasSegGrid.get(`${cx + dx},${cy + dy}`);
      if (arr) out.push(...arr);
    }
  }
  return out;
}
function nearestAtlasDistanceMetres(lon, lat) {
  let best = Infinity;
  let bestEdgeId = null;
  for (const si of nearbyAtlasSegments(lon, lat)) {
    const seg = atlasWalkSegments[si];
    const d = pointToSegmentMetres([lon, lat], seg.a, seg.b);
    if (d < best) {
      best = d;
      bestEdgeId = seg.edgeId;
    }
  }
  return { distance: best, edgeId: bestEdgeId };
}

const osmWayResults = new Map(); // wayId -> result
for (const way of osmWays) {
  // A way's coverage = fraction of vertices near an Atlas walking
  // segment, plus the worst vertex distance.
  let near = 0;
  let worst = 0;
  for (const pt of way.geometry) {
    const { distance } = nearestAtlasDistanceMetres(pt.lon, pt.lat);
    if (distance <= 15) near++;
    if (distance > worst) worst = distance;
  }
  const ratio = near / way.geometry.length;
  osmWayResults.set(way.id, {
    osmWayId: way.id,
    vertexCount: way.geometry.length,
    nearVertexRatio: Number(ratio.toFixed(3)),
    worstVertexDistanceMetres: Number(worst.toFixed(1)),
    highway: way.tags?.highway,
    covered: way.tags?.covered,
    classification: ratio >= 0.8 ? 'covered' : ratio >= 0.3 ? 'partially-covered' : 'not-covered',
  });
}

// --------------- duplicate geometry detection ---------------
console.log('Detecting duplicate Atlas geometries...');
const pairCount = new Map();
for (const edge of atlasWalking) {
  const key = edge.from < edge.to ? `${edge.from}:${edge.to}` : `${edge.to}:${edge.from}`;
  pairCount.set(key, (pairCount.get(key) ?? 0) + 1);
}
const parallelEdges = [...pairCount.entries()]
  .filter(([, count]) => count > 1)
  .map(([key, count]) => ({ nodePair: key, count }));

// Coincident segments: same two coordinates (either direction),
// different node indices.
const coordKey = (p) => `${p[0].toFixed(7)},${p[1].toFixed(7)}`;
const coordPairMap = new Map();
for (const seg of atlasWalkSegments) {
  const ka = coordKey(seg.a);
  const kb = coordKey(seg.b);
  const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
  if (!coordPairMap.has(key)) coordPairMap.set(key, []);
  coordPairMap.get(key).push(seg.edgeId);
}
const coincidentSegments = [...coordPairMap.entries()]
  .filter(([, ids]) => ids.length > 1)
  .map(([key, ids]) => ({ segment: key, edgeIds: ids }));

// --------------- connectivity analysis ---------------
console.log('Analysing connectivity...');
// Atlas walking-subgraph connected components (walking edges only).
const walkAdj = new Map();
for (const edge of atlasWalking) {
  if (!walkAdj.has(edge.from)) walkAdj.set(edge.from, []);
  if (!walkAdj.has(edge.to)) walkAdj.set(edge.to, []);
  walkAdj.get(edge.from).push(edge.to);
  walkAdj.get(edge.to).push(edge.from);
}
const visitedNodes = new Set();
const walkComponents = [];
for (const startNode of walkAdj.keys()) {
  if (visitedNodes.has(startNode)) continue;
  const component = [];
  const queue = [startNode];
  visitedNodes.add(startNode);
  let qi = 0;
  while (qi < queue.length) {
    const current = queue[qi++];
    component.push(current);
    for (const nb of walkAdj.get(current) ?? []) {
      if (!visitedNodes.has(nb)) {
        visitedNodes.add(nb);
        queue.push(nb);
      }
    }
  }
  walkComponents.push(component);
}
walkComponents.sort((a, b) => b.length - a.length);

// OSM network components for comparison.
const osmAdj = new Map();
const osmNodeKey = (pt) => `${pt.lon.toFixed(7)},${pt.lat.toFixed(7)}`;
for (const way of osmWays) {
  for (let i = 0; i < way.geometry.length - 1; i++) {
    const ka = osmNodeKey(way.geometry[i]);
    const kb = osmNodeKey(way.geometry[i + 1]);
    if (!osmAdj.has(ka)) osmAdj.set(ka, []);
    if (!osmAdj.has(kb)) osmAdj.set(kb, []);
    osmAdj.get(ka).push(kb);
    osmAdj.get(kb).push(ka);
  }
}
const osmVisited = new Set();
const osmComponents = [];
for (const startKey of osmAdj.keys()) {
  if (osmVisited.has(startKey)) continue;
  const component = [];
  const queue = [startKey];
  osmVisited.add(startKey);
  let qi = 0;
  while (qi < queue.length) {
    const current = queue[qi++];
    component.push(current);
    for (const nb of osmAdj.get(current) ?? []) {
      if (!osmVisited.has(nb)) {
        osmVisited.add(nb);
        queue.push(nb);
      }
    }
  }
  osmComponents.push(component);
}
osmComponents.sort((a, b) => b.length - a.length);

// --------------- threshold coverage ---------------
const thresholdCoverage = {};
for (const t of THRESHOLDS) {
  let count = 0;
  for (const r of edgeResults.values()) {
    if (r.distanceMetres <= t) count++;
  }
  thresholdCoverage[`${t}m`] = {
    matchedEdges: count,
    percentage: Number(((count / atlasWalking.length) * 100).toFixed(1)),
  };
}

// Classification per the audit requirements.
let strong = 0, possible = 0, none = 0;
const unmatchedSamples = [];
const possibleSamples = [];
for (const r of edgeResults.values()) {
  if (r.distanceMetres <= 2) {
    strong++;
    r.classification = 'strong-overlap';
  } else if (r.distanceMetres <= 15) {
    possible++;
    r.classification = 'possible-overlap';
    if (possibleSamples.length < 30) possibleSamples.push(r);
  } else {
    none++;
    r.classification = 'no-osm-match';
    if (unmatchedSamples.length < 200) unmatchedSamples.push(r);
  }
}

// OSM way coverage classification counts.
const osmCoverage = { covered: 0, 'partially-covered': 0, 'not-covered': 0 };
const uncoveredWays = [];
for (const r of osmWayResults.values()) {
  osmCoverage[r.classification]++;
  if (r.classification !== 'covered' && uncoveredWays.length < 200) {
    uncoveredWays.push(r);
  }
}

// --------------- uncertainty: unmatched edges near roads ---------------
// Unmatched Atlas edges whose matched geometry is far from ANY OSM
// path may be genuinely new OR missing from the OSM export bbox.
// Check how many unmatched edges fall inside the OSM export bbox.
// umPaths.overpassql bbox: S 3.1070 / W 101.6350 / N 3.1390 / E 101.6750
const OSM_BBOX = { south: 3.1070, west: 101.6350, north: 3.1390, east: 101.6750 };
let unmatchedInsideBbox = 0;
let unmatchedOutsideBbox = 0;
for (const r of edgeResults.values()) {
  if (r.classification !== 'no-osm-match') continue;
  const a = nodes[r.from];
  const inside =
    a[1] >= OSM_BBOX.south && a[1] <= OSM_BBOX.north &&
    a[0] >= OSM_BBOX.west && a[0] <= OSM_BBOX.east;
  if (inside) unmatchedInsideBbox++;
  else unmatchedOutsideBbox++;
}

// --------------- write results ---------------
const results = {
  metadata: {
    generatedAt: new Date().toISOString(),
    atlasGraphFile: 'src/data/atlas/umGraph.json',
    osmPathsFile: 'src/data/umPaths.json',
    atlasWalkingEdges: atlasWalking.length,
    atlasTotalEdges: graph.edges.length,
    osmWays: osmWays.length,
    osmSegments: osmSegments.length,
    method:
      'Atlas edge segment distance = max(endpoint → nearest OSM segment distance); thresholds 2/5/10/15 m; grid-accelerated point-to-segment planar metres at campus scale',
    caveats: [
      'Atlas kind/class semantics are inferred, not confirmed by the dataset author.',
      'no-osm-match does NOT mean a new walkway: it may be OSM data drift, geometry sampling differences, or classification differences.',
      'Distance thresholds are planar approximations accurate at campus scale (~0.1%).',
    ],
  },
  atlasWalkingEdgeCoverage: thresholdCoverage,
  atlasEdgeClassification: {
    strongOverlap: { count: strong, percentage: Number(((strong / atlasWalking.length) * 100).toFixed(1)) },
    possibleOverlap: { count: possible, percentage: Number(((possible / atlasWalking.length) * 100).toFixed(1)) },
    noOsmMatch: { count: none, percentage: Number(((none / atlasWalking.length) * 100).toFixed(1)) },
    noOsmMatchInsideOsmExportBbox: unmatchedInsideBbox,
    noOsmMatchOutsideOsmExportBbox: unmatchedOutsideBbox,
  },
  osmWayCoverage: {
    counts: osmCoverage,
    percentages: {
      covered: Number(((osmCoverage.covered / osmWays.length) * 100).toFixed(1)),
      partiallyCovered: Number(((osmCoverage['partially-covered'] / osmWays.length) * 100).toFixed(1)),
      notCovered: Number(((osmCoverage['not-covered'] / osmWays.length) * 100).toFixed(1)),
    },
  },
  duplicates: {
    parallelEdgeNodePairs: parallelEdges,
    coincidentCoordinateSegments: coincidentSegments,
  },
  connectivity: {
    atlasWalkingComponents: walkComponents.length,
    atlasWalkingLargestComponentNodes: walkComponents[0]?.length ?? 0,
    atlasWalkingComponentSizes: walkComponents.slice(0, 10).map((c) => c.length),
    osmNetworkComponents: osmComponents.length,
    osmLargestComponentNodes: osmComponents[0]?.length ?? 0,
    osmComponentSizes: osmComponents.slice(0, 10).map((c) => c.length),
  },
  samples: {
    unmatchedAtlasEdges: unmatchedSamples,
    possibleOverlapEdges: possibleSamples,
    uncoveredOsmWays: uncoveredWays,
  },
};

fs.writeFileSync(OUT_JSON, JSON.stringify(results, null, 2));
console.log(`\nWrote ${OUT_JSON}`);

// Full edge-level and way-level records (IDs preserved).
fs.writeFileSync(
  path.join(__dirname, 'comparison-results.json.tmp'),
  ''
);
fs.unlinkSync(path.join(__dirname, 'comparison-results.json.tmp'));

// Also persist complete per-edge / per-way detail (IDs preserved).
const detail = {
  atlasWalkingEdges: [...edgeResults.values()],
  osmWays: [...osmWayResults.values()],
};
fs.writeFileSync(
  path.join(__dirname, 'comparison-detail.json'),
  JSON.stringify(detail)
);
console.log('Wrote comparison-detail.json (full per-edge / per-way records)');

// --------------- console summary ---------------
console.log('\n=== SUMMARY ===');
console.log(`Atlas walking edges: ${atlasWalking.length}`);
console.log('Coverage by threshold:');
for (const [t, v] of Object.entries(thresholdCoverage)) {
  console.log(`  <= ${t}: ${v.matchedEdges} edges (${v.percentage}%)`);
}
console.log(`Strong overlap (<= 2 m): ${strong} (${((strong / atlasWalking.length) * 100).toFixed(1)}%)`);
console.log(`Possible overlap (2–15 m): ${possible} (${((possible / atlasWalking.length) * 100).toFixed(1)}%)`);
console.log(`No OSM match (> 15 m): ${none} (${((none / atlasWalking.length) * 100).toFixed(1)}%)`);
console.log(`  of which inside OSM export bbox: ${unmatchedInsideBbox}, outside: ${unmatchedOutsideBbox}`);
console.log(`OSM ways: ${osmWays.length}`);
console.log(`  covered (>= 80% vertices): ${osmCoverage.covered} (${((osmCoverage.covered / osmWays.length) * 100).toFixed(1)}%)`);
console.log(`  partially covered (30–80%): ${osmCoverage['partially-covered']} (${((osmCoverage['partially-covered'] / osmWays.length) * 100).toFixed(1)}%)`);
console.log(`  not covered (< 30%): ${osmCoverage['not-covered']} (${((osmCoverage['not-covered'] / osmWays.length) * 100).toFixed(1)}%)`);
console.log(`Parallel Atlas edge node pairs: ${parallelEdges.length}`);
console.log(`Coincident coordinate segments: ${coincidentSegments.length}`);
console.log(`Atlas walking components: ${walkComponents.length} (largest ${walkComponents[0]?.length} nodes)`);
console.log(`OSM components: ${osmComponents.length} (largest ${osmComponents[0]?.length} nodes)`);
