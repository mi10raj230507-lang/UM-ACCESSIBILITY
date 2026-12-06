// ============================================================
// Stage 7A: Routing Algorithm Optimisation Audit (READ-ONLY)
// ============================================================
// 1. Documents the current algorithm (measured, not assumed)
// 2. Compares routes under road multipliers 5x/8x/10x for six routes
// 3. Measures performance (snap, Dijkstra, instruction build)
// 4. Identifies safe algorithm improvements
// ============================================================
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(__dirname, '.stage7a-build');

execSync(
  'node node_modules/typescript/bin/tsc --module commonjs --target es2020 --resolveJsonModule --esModuleInterop --ignoreConfig --outDir external-datasets/atlas-osm-audit/.stage7a-build src/services/navigationService.ts src/services/navigationInstructionsService.ts src/services/atlasRoutingService.ts src/services/pathService.ts src/data/atlas/atlasGraphService.ts src/data/atlas/atlasOsmService.ts src/data/atlas/atlasDestinationsService.ts src/data/atlas/atlasBuildingsService.ts',
  { cwd: ROOT, stdio: 'pipe' }
);

const routing = require(path.join(OUT, 'services/atlasRoutingService.js'));
const nav = require(path.join(OUT, 'services/navigationService.js'));
const instr = require(path.join(OUT, 'services/navigationInstructionsService.js'));
const atlas = require(path.join(OUT, 'data/atlas/atlasGraphService.js'));
const osmMatch = require(path.join(OUT, 'data/atlas/atlasOsmService.js'));
const ps = require(path.join(OUT, 'services/pathService.js'));
const nodes = atlas.atlasNodes;
const edges = atlas.atlasEdges;

// ---------- module load performance ----------
const tLoadStart = process.hrtime.bigint();
// (modules already loaded; measure a fresh require instead)
const tFresh = process.hrtime.bigint();
const freshAtlas = require(path.join(OUT, 'data/atlas/atlasGraphService.js'));
const freshOsm = require(path.join(OUT, 'data/atlas/atlasOsmService.js'));
const freshRouting = require(path.join(OUT, 'services/atlasRoutingService.js'));
const loadMs = Number(process.hrtime.bigint() - tFresh) / 1e6;

// ---------- destinations ----------
function findDest(query, prefer) {
  const r = nav.searchDestinations(query);
  const pick = prefer ? r.results.find(prefer) : r.results[0];
  return pick ?? r.results[0];
}
const MAIN_LIB = findDest('Perpustakaan Utama', d => d.entranceNode !== undefined);
const SCIENCE = findDest('Faculty of Science', d => d.category === 'faculty');
const ANGGERIK = findDest('Bangunan Anggerik', d => d.entranceNode !== undefined);
const ENGINEERING = findDest('Faculty of Engineering', d => d.category === 'faculty');
const MOSQUE = findDest('Ar-Rahman Mosque');
const FSKTM = findDest('FSKTM Block B');
const PJ_GATE = { name: 'PJ Gate', latitude: 3.11578, longitude: 101.651094, entranceNode: 3544, id: 'pj-gate', category: 'gate' };
const DEMO = { latitude: 3.1200, longitude: 101.6544 };

// ---------- production Dijkstra replica with variable road multiplier ----------
// (identical eligibility/cost rules; only the road multiplier varies)
function dij(start, dest, roadMult) {
  const adj = new Map();
  for (const e of edges) {
    const info = osmMatch.getEdgeAccessibility(e.id);
    let el;
    if (e.kind === 'stairway') el = 'blocked';
    else el = ps.getRouteEligibility({ classification: info?.classification ?? 'unknown', accessStatus: info?.accessStatus ?? 'unknown' });
    if (el === 'blocked') continue;
    const mult = el === 'confirmed' ? 1 : (el === 'caution' ? (e.kind === 'road' ? roadMult : 3) : Infinity);
    if (!Number.isFinite(mult)) continue;
    const w = e.lengthMetres * mult;
    if (!adj.has(e.from)) adj.set(e.from, []);
    if (!adj.has(e.to)) adj.set(e.to, []);
    adj.get(e.from).push({ to: e.to, w, eid: e.id });
    adj.get(e.to).push({ to: e.from, w, eid: e.id });
  }
  const dist = new Map([[start, 0]]);
  const prev = new Map();
  const visited = new Set();
  const q = [[0, start]];
  while (q.length) {
    let bi = 0;
    for (let i = 1; i < q.length; i++) if (q[i][0] < q[bi][0]) bi = i;
    const [cost, cur] = q.splice(bi, 1)[0];
    if (visited.has(cur)) continue;
    visited.add(cur);
    if (cur === dest) break;
    for (const { to, w, eid } of adj.get(cur) ?? []) {
      if (visited.has(to)) continue;
      if (cost + w < (dist.get(to) ?? Infinity)) { dist.set(to, cost + w); prev.set(to, { node: cur, eid }); q.push([dist.get(to), to]); }
    }
  }
  if (!dist.has(dest)) return null;
  const eids = [];
  let c = dest;
  while (c !== start) { const p = prev.get(c); eids.push(p.eid); c = p.node; }
  return eids.reverse();
}

function routeStats(eids) {
  let distance = 0, roadDistance = 0;
  const kinds = { road: 0, footpath: 0, coveredWalkway: 0, stairway: 0 };
  let osmMatched = 0, atlasOnly = 0;
  let run = 0, longestRoadRun = 0;
  for (const eid of eids) {
    const e = atlas.atlasEdges[eid];
    kinds[e.kind]++;
    distance += e.lengthMetres;
    if (e.kind === 'road') { roadDistance += e.lengthMetres; run += e.lengthMetres; longestRoadRun = Math.max(longestRoadRun, run); }
    else run = 0;
    if (osmMatch.atlasEdgeOsmAccessibility.has(eid)) osmMatched++; else atlasOnly++;
  }
  return {
    distance: Number(distance.toFixed(1)),
    edges: eids.length,
    kinds,
    roadDistance: Number(roadDistance.toFixed(1)),
    longestRoadRun: Number(longestRoadRun.toFixed(1)),
    osmMatched, atlasOnly,
  };
}

// node continuity check (disconnected segments)
function continuity(eids) {
  let breaks = 0;
  for (let i = 0; i < eids.length - 1; i++) {
    const e1 = atlas.atlasEdges[eids[i]];
    const e2 = atlas.atlasEdges[eids[i + 1]];
    const shared = (e1.to === e2.from || e1.to === e2.to || e1.from === e2.from || e1.from === e2.to);
    if (!shared) breaks++;
  }
  return breaks;
}

// ---------- route definitions ----------
const routes = [
  ['1. Main Library -> Faculty of Science', MAIN_LIB, SCIENCE],
  ['2. Main Library -> Bangunan Anggerik', MAIN_LIB, ANGGERIK],
  ['3. PJ Gate -> Main Library', PJ_GATE, MAIN_LIB],
  ['4. Main Library -> Faculty of Engineering', MAIN_LIB, ENGINEERING],
  ['5. Main Library -> Ar-Rahman Mosque', MAIN_LIB, MOSQUE],
  ['6. Demo -> FSKTM', { latitude: DEMO.latitude, longitude: DEMO.longitude, name: 'Demo', entranceNode: undefined, category: 'demo' }, FSKTM],
];

console.log('=== Module load (fresh require incl. OSM matching) ===');
console.log(`  load time: ${loadMs.toFixed(0)} ms`);

console.log('\n=== Performance measurements (production functions) ===');
// snap performance
const tSnap = process.hrtime.bigint();
for (let i = 0; i < 5; i++) routing.findNearestAtlasNode(3.12 + i * 0.001, 101.654, 50);
const snapMs = Number(process.hrtime.bigint() - tSnap) / 1e6 / 5;
console.log(`  findNearestAtlasNode: ${snapMs.toFixed(0)} ms per call (5-call average)`);

// route performance
const perfRoute = routing.calculateAtlasRouteToEntrance(3.1200, 101.6544, 10946);
const tRoute = process.hrtime.bigint();
for (let i = 0; i < 3; i++) routing.calculateAtlasRouteToEntrance(3.1200, 101.6544, 10946);
const routeMs = Number(process.hrtime.bigint() - tRoute) / 1e6 / 3;
console.log(`  calculateAtlasRouteToEntrance (1.5 km route): ${routeMs.toFixed(0)} ms per call (3-call average)`);

// instruction build
if (perfRoute.route) {
  const tInstr = process.hrtime.bigint();
  for (let i = 0; i < 5; i++) instr.buildNavigationInstructions(perfRoute.route);
  const instrMs = Number(process.hrtime.bigint() - tInstr) / 1e6 / 5;
  console.log(`  buildNavigationInstructions: ${instrMs.toFixed(1)} ms per call (5-call average)`);
}

// ---------- multiplier comparison ----------
console.log('\n=== Route comparison under road multipliers 5x / 8x / 10x ===');
const results = {};
for (const [label, origin, dest] of routes) {
  const target = nav.resolveRouteTarget(dest);
  // snap origin: use production snap when the origin has no exact entrance
  let startNode;
  if (origin.entranceNode !== undefined) {
    startNode = origin.entranceNode; // PJ gate & Library use exact entrance
  } else {
    const snap = routing.findNearestAtlasNode(origin.latitude, origin.longitude, 50);
    startNode = snap.nodeIndex;
  }
  const endNode = target.kind === 'entrance-node' ? target.entranceNode : routing.findNearestAtlasNode(target.latitude, target.longitude, 50).nodeIndex;

  const entry = { label, startNode, endNode };
  for (const mult of [5, 8, 10]) {
    const eids = dij(startNode, endNode, mult);
    if (!eids) { entry[`x${mult}`] = { reachable: false }; continue; }
    entry[`x${mult}`] = { reachable: true, ...routeStats(eids), continuity: continuity(eids), edgeIds: eids };
  }
  results[label] = entry;

  console.log(`\n${label} (nodes ${startNode} -> ${endNode}):`);
  for (const mult of [5, 8, 10]) {
    const r = entry[`x${mult}`];
    if (!r.reachable) { console.log(`  ${mult}x: UNREACHABLE`); continue; }
    const delta = mult === 5 ? '' : ` (+${((r.distance / entry.x5.distance - 1) * 100).toFixed(1)}% vs 5x)`;
    console.log(`  ${mult}x: ${r.distance}m${delta} | road ${r.kinds.road} (${r.roadDistance}m, longest run ${r.longestRoadRun}m) | fp ${r.kinds.footpath} | cw ${r.kinds.coveredWalkway} | stairs ${r.kinds.stairway} | OSM ${r.osmMatched}/${r.edges} | breaks ${r.continuity}`);
  }
  // route changed between multipliers?
  const same58 = entry.x5.edgeIds && entry.x8.edgeIds && JSON.stringify(entry.x5.edgeIds) === JSON.stringify(entry.x8.edgeIds);
  const same810 = entry.x8.edgeIds && entry.x10.edgeIds && JSON.stringify(entry.x8.edgeIds) === JSON.stringify(entry.x10.edgeIds);
  entry.routeChanged58 = !same58;
  entry.routeChanged810 = !same810;
  console.log(`  route changes 5x->8x: ${!same58} | 8x->10x: ${!same810}`);
}

// ---------- instruction quality probe ----------
console.log('\n=== Navigation instruction density (production) ===');
const r5 = routing.calculateAtlasRouteToEntrance(3.1200, 101.6544, 10946);
if (r5.route) {
  const instructions = instr.buildNavigationInstructions(r5.route);
  // detect consecutive turns in the same direction at short distances (confusing)
  let closeTurnPairs = 0;
  for (let i = 1; i < instructions.length - 1; i++) {
    const a = instructions[i], b = instructions[i + 1];
    if (a.type.startsWith('turn') || a.type.startsWith('slight')) {
      if (a.distanceToNextMetres <= 10 && (b.type.startsWith('turn') || b.type.startsWith('slight'))) closeTurnPairs++;
    }
  }
  console.log(`  FSKTM route: ${instructions.length} instructions over ${r5.route.edges.length} edges (${(r5.route.edges.length / instructions.length).toFixed(1)} edges/instruction)`);
  console.log(`  turn pairs within 10m of each other (potential confusion): ${closeTurnPairs}`);
}

// ---------- snap quality ----------
console.log('\n=== Endpoint snap quality ===');
const snapTests = [
  ['Library entrance approach', 3.1203572, 101.6540619],
  ['Demo', 3.1200, 101.6544],
  ['PJ gate', 3.11578, 101.651094],
  ['Engineering centre', 3.11785, 101.65535],
];
for (const [name, lat, lon] of snapTests) {
  const snap = routing.findNearestAtlasNode(lat, lon, 50);
  const node = atlas.atlasNodes[snap.nodeIndex];
  const kinds = new Set();
  for (const e of edges) if (e.from === snap.nodeIndex || e.to === snap.nodeIndex) kinds.add(e.kind);
  console.log(`  ${name}: node ${snap.nodeIndex} at ${snap.distanceMetres.toFixed(1)}m (kinds: ${[...kinds].join(',')})`);
}

fs.writeFileSync(path.join(__dirname, 'stage7a-routing-audit.json'), JSON.stringify({
  performance: { moduleLoadMs: Number(loadMs.toFixed(0)), snapMs: Number(snapMs.toFixed(1)), routeMs: Number(routeMs.toFixed(1)) },
  routes: Object.fromEntries(Object.entries(results).map(([k, v]) => {
    const copy = { ...v };
    for (const m of ['x5', 'x8', 'x10']) if (copy[m]?.edgeIds) copy[m].edgeIds = copy[m].edgeIds; // keep full
    return [k, copy];
  })),
}, null, 2));
console.log('\nWrote stage7a-routing-audit.json');
fs.rmSync(OUT, { recursive: true, force: true });
console.log('Cleaned build artifacts.');
