// ============================================================
// Stage 5D-A: Atlas road-edge routing audit (READ-ONLY)
// ============================================================
// Analyses:
//   Phase 2: all 12,976 road edges — attributes, OSM evidence,
//            pedestrian connectivity role
//   Phase 3: four existing routes — road-edge composition
//   Phase 4: connectivity simulation across 4 edge-set scenarios
//
// Uses the actual compiled TypeScript modules for classification
// data; graph analysis is in-memory only. No production files
// touched.
// ============================================================
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(__dirname, '.stage5da-build');

console.log('Compiling TypeScript modules...');
execSync(
  'node node_modules/typescript/bin/tsc --module commonjs --target es2020 --resolveJsonModule --esModuleInterop --ignoreConfig --outDir external-datasets/atlas-osm-audit/.stage5da-build src/data/atlas/atlasGraphService.ts src/data/atlas/atlasOsmService.ts src/services/atlasRoutingService.ts src/services/pathService.ts',
  { cwd: ROOT, stdio: 'pipe' }
);

const atlas = require(path.join(OUT, 'data/atlas/atlasGraphService.js'));
const osmMatch = require(path.join(OUT, 'data/atlas/atlasOsmService.js'));
const routing = require(path.join(OUT, 'services/atlasRoutingService.js'));

const nodes = atlas.atlasNodes;
const edges = atlas.atlasEdges;

// ============ PHASE 2: road-edge statistics ============
console.log('\n============================================================');
console.log('PHASE 2: ROAD-EDGE ANALYSIS (all road edges)');
console.log('============================================================');

const roadEdges = edges.filter((e) => e.kind === 'road');

// Atlas edge class distribution
const classDist = {};
for (const e of roadEdges) classDist[e.edgeClass] = (classDist[e.edgeClass] ?? 0) + 1;

// Name distribution
const nameDist = {};
let unnamed = 0;
for (const e of roadEdges) {
  if (e.name === undefined || e.name === '') unnamed++;
  else nameDist[e.name] = (nameDist[e.name] ?? 0) + 1;
}
const topNames = Object.entries(nameDist).sort((a, b) => b[1] - a[1]).slice(0, 15);

// Length distribution
const lens = roadEdges.map((e) => e.lengthMetres).sort((a, b) => a - b);
const lenStats = {
  min: lens[0],
  p25: lens[Math.floor(lens.length * 0.25)],
  median: lens[Math.floor(lens.length * 0.5)],
  average: Number((lens.reduce((s, v) => s + v, 0) / lens.length).toFixed(1)),
  p75: lens[Math.floor(lens.length * 0.75)],
  p95: lens[Math.floor(lens.length * 0.95)],
  max: lens[lens.length - 1],
};

// OSM matches on road edges — note: atlasOsmService kind-guard
// means pedestrian OSM ways never decorate road edges, so road
// edges have NO OSM accessibility matches by design.
let roadOsmMatched = 0;
for (const e of roadEdges) {
  if (osmMatch.getEdgeAccessibility(e.id) !== undefined) roadOsmMatched++;
}

console.log(`Road edges: ${roadEdges.length}`);
console.log(`Atlas edgeClass distribution:`, JSON.stringify(classDist));
console.log(`Unnamed road edges: ${unnamed} | named: ${roadEdges.length - unnamed}`);
console.log(`Top road names:`, JSON.stringify(topNames.slice(0, 10)));
console.log(`Length stats (m):`, JSON.stringify(lenStats));
console.log(`Road edges with OSM accessibility matches: ${roadOsmMatched} (kind-guard: pedestrian ways never decorate roads)`);

// Adjacency: how many road edges connect to walking edges
const nodeKinds = new Map(); // node -> set of incident edge kinds
for (const e of edges) {
  for (const n of [e.from, e.to]) {
    if (!nodeKinds.has(n)) nodeKinds.set(n, new Set());
    nodeKinds.get(n).add(e.kind);
  }
}
let roadTouchingWalking = 0;
for (const e of roadEdges) {
  const aTouches = [...(nodeKinds.get(e.from) ?? [])].some((k) => k !== 'road');
  const bTouches = [...(nodeKinds.get(e.to) ?? [])].some((k) => k !== 'road');
  if (aTouches || bTouches) roadTouchingWalking++;
}
console.log(`Road edges with a node shared with walking edges: ${roadTouchingWalking} (${(100 * roadTouchingWalking / roadEdges.length).toFixed(1)}%)`);

// Walking-only components and their connecting road edges
function componentsOf(edgeFilter) {
  const adj = new Map();
  for (const e of edges) {
    if (!edgeFilter(e)) continue;
    if (!adj.has(e.from)) adj.set(e.from, []);
    if (!adj.has(e.to)) adj.set(e.to, []);
    adj.get(e.from).push(e.to);
    adj.get(e.to).push(e.from);
  }
  const visited = new Set();
  const comps = [];
  for (const start of adj.keys()) {
    if (visited.has(start)) continue;
    const comp = [];
    const q = [start];
    visited.add(start);
    let qi = 0;
    while (qi < q.length) {
      const c = q[qi++];
      comp.push(c);
      for (const nb of adj.get(c) ?? []) {
        if (!visited.has(nb)) { visited.add(nb); q.push(nb); }
      }
    }
    comps.push(comp);
  }
  return comps;
}

const isWalking = (e) => e.kind !== 'road';
const walkComps = componentsOf(isWalking);
walkComps.sort((a, b) => b.length - a.length);
const walkCompId = new Map();
walkComps.forEach((comp, i) => comp.forEach((n) => walkCompId.set(n, i)));

// Road edges that join two DIFFERENT walking components
let bridgeRoads = 0;
const bridgeRoadEdges = [];
for (const e of roadEdges) {
  const ca = walkCompId.get(e.from);
  const cb = walkCompId.get(e.to);
  // both endpoints must be in the walking graph (i.e. touch walking edges)
  const aInWalk = [...(nodeKinds.get(e.from) ?? [])].some((k) => k !== 'road');
  const bInWalk = [...(nodeKinds.get(e.to) ?? [])].some((k) => k !== 'road');
  if (aInWalk && bInWalk && ca !== undefined && cb !== undefined && ca !== cb) {
    bridgeRoads++;
    if (bridgeRoadEdges.length < 500) bridgeRoadEdges.push({ edgeId: e.id, name: e.name, from: e.from, to: e.to, compA: ca, compB: cb, len: e.lengthMetres });
  }
}
console.log(`\nWalking-only components: ${walkComps.length} (largest: ${walkComps[0].length} nodes)`);
console.log(`Road edges bridging two different walking components: ${bridgeRoads}`);

// Road edges internal to one component (parallel to walking routes)
let internalRoads = 0;
for (const e of roadEdges) {
  const ca = walkCompId.get(e.from);
  const cb = walkCompId.get(e.to);
  if (ca !== undefined && cb !== undefined && ca === cb) internalRoads++;
}
console.log(`Road edges with both endpoints in the SAME walking component (parallel alternatives): ${internalRoads}`);

// Road edges with one/both endpoints outside walking graph entirely
let roadOnlyNodes = 0;
for (const e of roadEdges) {
  const aIn = [...(nodeKinds.get(e.from) ?? [])].some((k) => k !== 'road');
  const bIn = [...(nodeKinds.get(e.to) ?? [])].some((k) => k !== 'road');
  if (!aIn && !bIn) roadOnlyNodes++;
}
console.log(`Road edges with NEITHER endpoint touching a walking edge (pure road corridors): ${roadOnlyNodes}`);

// ============ PHASE 3: route-level analysis ============
console.log('\n============================================================');
console.log('PHASE 3: ROUTE-LEVEL ROAD-EDGE BREAKDOWN');
console.log('============================================================');

const routeDefs = [
  ['Main Library -> Faculty of Science', [3.1203572, 101.6540619, 3.122278, 101.6538409]],
  ['Main Library -> South Campus', [3.1203572, 101.6540619, 3.1250, 101.6520]],
  ['PJ Gate -> Main Library', [3.11578, 101.651094, 3.1203572, 101.6540619]],
];
const routeResults = [];
for (const [name, coords] of routeDefs) {
  const r = routing.calculateAtlasRoute(...coords);
  if (!r.route) { console.log(`${name}: NO ROUTE (${r.error})`); routeResults.push({ name, route: null }); continue; }
  const es = r.route.edges;
  const byKind = { road: 0, footpath: 0, coveredWalkway: 0, stairway: 0 };
  for (const e of es) byKind[e.kind]++;
  const roadDetails = es.filter((e) => e.kind === 'road').map((e) => ({
    edgeId: e.edgeId,
    // route edge info carries no name; read from the graph edge
    name: atlas.atlasEdges[e.edgeId].name ?? '(unnamed)',
    osmEvidence: e.source === 'osm-matched',
    provenance: e.provenance,
  }));
  routeResults.push({ name, route: r.route, byKind, roadDetails, total: es.length });
  console.log(`${name}:`);
  console.log(`  total distance: ${r.route.distanceMetres.toFixed(1)} m | edges: ${es.length} | cost: ${r.route.routingCost.toFixed(1)}`);
  console.log(`  kinds: ${JSON.stringify(byKind)} | road share: ${(100 * byKind.road / es.length).toFixed(1)}%`);
  const roadNames = {};
  for (const d of roadDetails) roadNames[d.name] = (roadNames[d.name] ?? 0) + 1;
  console.log(`  road names used: ${JSON.stringify(roadNames)}`);
  console.log(`  road edges with OSM evidence: ${roadDetails.filter((d) => d.osmEvidence).length} of ${byKind.road}`);
}
// FSKTM entrance route
const fsktm = routing.calculateAtlasRouteToEntrance(3.1200, 101.6544, 10946);
if (fsktm.route) {
  const es = fsktm.route.edges;
  const byKind = { road: 0, footpath: 0, coveredWalkway: 0, stairway: 0 };
  for (const e of es) byKind[e.kind]++;
  const roadNames = {};
  for (const e of es.filter((x) => x.kind === 'road')) roadNames[atlas.atlasEdges[e.edgeId].name ?? '(unnamed)'] = (roadNames[atlas.atlasEdges[e.edgeId].name ?? '(unnamed)'] ?? 0) + 1;
  routeResults.push({ name: 'FSKTM entrance route', route: fsktm.route, byKind, total: es.length });
  console.log(`FSKTM entrance route (demo -> entrance 10946):`);
  console.log(`  total distance: ${fsktm.route.distanceMetres.toFixed(1)} m | edges: ${es.length}`);
  console.log(`  kinds: ${JSON.stringify(byKind)} | road share: ${(100 * byKind.road / es.length).toFixed(1)}%`);
  console.log(`  road names used: ${JSON.stringify(roadNames)}`);
}

// ============ PHASE 4: connectivity simulation ============
console.log('\n============================================================');
console.log('PHASE 4: CONNECTIVITY SIMULATION');
console.log('============================================================');

// Scenario C needs "road edges with pedestrian-related OSM evidence".
// The kind guard prevents road edges from having OSM matches. Proxy:
// a road edge is pedestrian-evidence when a matched OSM way vertex
// lies within 15 m of the road edge geometry. This is an AUDIT
// proxy, not a production rule.
console.log('Building pedestrian-evidence proxy for road edges (nearest matched-OSM vertex within 15 m)...');
const osmNew = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/umPaths.new.json'), 'utf8').replace(/^\uFEFF/, ''));
// matched way ids
const matchedWayIds = new Set();
for (const info of osmMatch.atlasEdgeOsmAccessibility.values()) matchedWayIds.add(info.osmWayId);
// grid of matched-OSM vertices
const CELL = 0.0005;
const LAT_M = 111320, LON_M = 111320 * Math.cos(3.12 * Math.PI / 180);
const vGrid = new Map();
for (const w of osmNew.elements) {
  if (!matchedWayIds.has(w.id)) continue;
  for (const p of w.geometry) {
    const k = Math.floor(p.lon / CELL) + ',' + Math.floor(p.lat / CELL);
    if (!vGrid.has(k)) vGrid.set(k, []);
    vGrid.get(k).push([p.lon, p.lat]);
  }
}
function nearbyVertices(lon, lat) {
  const cx = Math.floor(lon / CELL), cy = Math.floor(lat / CELL), out = [];
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    const a = vGrid.get((cx + dx) + ',' + (cy + dy));
    if (a) out.push(...a);
  }
  return out;
}
function hasPedestrianEvidence(edge) {
  const a = nodes[edge.from], b = nodes[edge.to];
  for (const p of [a, b]) {
    for (const v of nearbyVertices(p.longitude, p.latitude)) {
      const d = Math.hypot(Math.abs(v[0] - p.longitude) * LON_M, Math.abs(v[1] - p.latitude) * LAT_M);
      if (d <= 15) return true;
    }
  }
  return false;
}
let evidenceRoads = 0;
const evidenceRoadSet = new Set();
for (const e of roadEdges) {
  if (hasPedestrianEvidence(e)) { evidenceRoads++; evidenceRoadSet.add(e.id); }
}
console.log(`Road edges with pedestrian-evidence proxy (matched-OSM vertex within 15 m of a road node): ${evidenceRoads} of ${roadEdges.length}`);

const scenarios = [
  ['A. Current full graph (all edges)', (e) => true],
  ['B. Walking edges only', (e) => e.kind !== 'road'],
  ['C. Walking + pedestrian-evidence roads', (e) => e.kind !== 'road' || evidenceRoadSet.has(e.id)],
  ['D. Walking + all road edges', (e) => true],
];

// test route endpoints: use the same snap nodes the production
// router uses (findNearestAtlasNode) for full-graph scenarios; for
// walking-only scenarios the same coordinate pair is re-snapped
// to the nearest node present in that scenario's graph, so a FAIL
// genuinely means the destination area is disconnected, not merely
// that the original snap node was a road node.
function nearestNodeInGraph(lat, lon, adj) {
  let best = -1, bd = Infinity;
  for (const n of adj.keys()) {
    const d = Math.hypot((nodes[n].longitude - lon) * LON_M, (nodes[n].latitude - lat) * LAT_M);
    if (d < bd) { bd = d; best = n; }
  }
  return best === -1 ? null : { node: best, dist: bd };
}
const testCoords = [
  ['Library->Science', 3.1203572, 101.6540619, 3.122278, 101.6538409],
  ['Library->South', 3.1203572, 101.6540619, 3.1250, 101.6520],
  ['PJ->Library', 3.11578, 101.651094, 3.1203572, 101.6540619],
  ['Demo->FSKTM-entrance', 3.1200, 101.6544, null, null, 10946],
];

for (const [name, filter] of scenarios) {
  // components
  const adj = new Map();
  for (const e of edges) {
    if (!filter(e)) continue;
    if (e.kind === 'stairway') continue; // Stage 5A: stairways blocked in routing
    if (!adj.has(e.from)) adj.set(e.from, []);
    if (!adj.has(e.to)) adj.set(e.to, []);
    adj.get(e.from).push(e.to);
    adj.get(e.to).push(e.from);
  }
  const visited = new Set();
  let comps = 0, largest = 0;
  for (const start of adj.keys()) {
    if (visited.has(start)) continue;
    let size = 0;
    const q = [start];
    visited.add(start);
    let qi = 0;
    while (qi < q.length) { const c = q[qi++]; size++; for (const nb of adj.get(c) ?? []) if (!visited.has(nb)) { visited.add(nb); q.push(nb); } }
    comps++;
    largest = Math.max(largest, size);
  }
  // reachability via BFS with per-scenario re-snapping
  const results = [];
  for (const [rname, oLat, oLon, dLat, dLon, entranceNode] of testCoords) {
    let s, d;
    if (entranceNode !== undefined && entranceNode !== null) {
      const snap = nearestNodeInGraph(oLat, oLon, adj);
      s = snap ? snap.node : null;
      d = adj.has(entranceNode) ? entranceNode : null;
      if (snap && snap.dist > 100) s = null; // snap too far to be meaningful
    } else {
      const so = nearestNodeInGraph(oLat, oLon, adj);
      const de = nearestNodeInGraph(dLat, dLon, adj);
      s = so && so.dist <= 100 ? so.node : null;
      d = de && de.dist <= 100 ? de.node : null;
    }
    if (s === null || d === null) { results.push(`${rname}: FAIL (no graph node within 100 m)`); continue; }
    const seen = new Set([s]);
    const q = [s];
    let qi = 0, found = false;
    while (qi < q.length && !found) {
      const c = q[qi++];
      for (const nb of adj.get(c) ?? []) {
        if (nb === d) { found = true; break; }
        if (!seen.has(nb)) { seen.add(nb); q.push(nb); }
      }
    }
    results.push(`${rname}: ${found ? 'REACHABLE' : 'FAIL (disconnected)'}`);
  }
  console.log(`\n${name}`);
  console.log(`  components: ${comps} | largest: ${largest} nodes`);
  for (const r of results) console.log(`  ${r}`);
}

// ============ write report data ============
fs.writeFileSync(
  path.join(__dirname, 'stage5da-road-audit-data.json'),
  JSON.stringify({
    phase2: {
      roadEdgeCount: roadEdges.length,
      atlasClassDistribution: classDist,
      unnamed: unnamed,
      topNames: topNames,
      lengthStats: lenStats,
      osmMatchedRoadEdges: roadOsmMatched,
      roadEdgesTouchingWalkingNodes: roadTouchingWalking,
      bridgeRoadEdges: bridgeRoads,
      bridgeSamples: bridgeRoadEdges.slice(0, 50),
      internalParallelRoads: internalRoads,
      pureRoadCorridorEdges: roadOnlyNodes,
      pedestrianEvidenceProxyCount: evidenceRoads,
    },
    phase3: routeResults.map((r) => ({
      name: r.name,
      totalDistance: r.route?.distanceMetres,
      totalEdges: r.total,
      kinds: r.byKind,
      roadShare: r.route ? Number((100 * r.byKind.road / r.total).toFixed(1)) : null,
      roadDetails: r.roadDetails ?? [],
    })),
  }, null, 2)
);
console.log('\nWrote stage5da-road-audit-data.json');

fs.rmSync(OUT, { recursive: true, force: true });
console.log('Cleaned up build artifacts.');
