// ============================================================
// Stage 5D-C validation: road caution multiplier 5x
// ============================================================
// Compiles the actual production modules and validates:
//   1. Production routes match Policy B in
//      stage5db2-validated-policy-comparison.json EXACTLY
//      (distance, edge count, road counts, edge ID sequences)
//   2. Stage 5A/5B/5C/5D-B1 regression protection
//   3. Cost multiplier semantics (road 5x, non-road 3x, confirmed 1x)
//   4. Tactile integrity
// ============================================================
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(__dirname, '.stage5dc-build');

console.log('Compiling TypeScript modules...');
execSync(
  'node node_modules/typescript/bin/tsc --module commonjs --target es2020 --resolveJsonModule --esModuleInterop --ignoreConfig --outDir external-datasets/atlas-osm-audit/.stage5dc-build src/data/atlas/atlasGraphService.ts src/data/atlas/atlasOsmService.ts src/services/atlasRoutingService.ts src/services/pathService.ts',
  { cwd: ROOT, stdio: 'pipe' }
);

const routing = require(path.join(OUT, 'services/atlasRoutingService.js'));
const atlas = require(path.join(OUT, 'data/atlas/atlasGraphService.js'));
const osmMatch = require(path.join(OUT, 'data/atlas/atlasOsmService.js'));
const ps = require(path.join(OUT, 'services/pathService.js'));

const baseline = JSON.parse(fs.readFileSync(path.join(__dirname, 'stage5db2-validated-policy-comparison.json'), 'utf8')).policies['B'];

let pass = 0, fail = 0;
const failures = [];
function ck(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name, extra ?? ''); }
  else { fail++; failures.push(name); console.log('FAIL', name, extra ?? ''); }
}

// ---------- 1. production vs Policy B, exact ----------
console.log('=== Production router vs Policy B (exact) ===');
const pairs = [
  ['Library->Science', 5965, 8051],
  ['Library->South', 5965, 9249],
  ['PJ->Library', 3908, 5965],
  ['Demo->FSKTM', 6921, 10946],
];
const prodResults = {};
for (const [name, s, d] of pairs) {
  const r = routing.calculateAtlasRouteBetweenNodes(s, d);
  const b = baseline.find((x) => x.route === name);
  if (!r.route) { ck(`${name} reachable`, false, r.error); continue; }
  const es = r.route.edges;
  const byKind = { road: 0, footpath: 0, coveredWalkway: 0, stairway: 0 };
  for (const e of es) byKind[e.kind]++;
  prodResults[name] = { distance: r.route.distanceMetres, edges: es, byKind, edgeIds: es.map((e) => e.edgeId) };
  console.log(`  ${name}: prod ${r.route.distanceMetres.toFixed(1)}m/${es.length}e road ${byKind.road} | PolicyB ${b.distance}m/${b.edges}e road ${b.byKind.road}`);
  ck(`${name} reachable`, true);
  ck(`${name} distance matches Policy B`, Math.abs(r.route.distanceMetres - b.distance) < 0.15, `${r.route.distanceMetres.toFixed(1)} vs ${b.distance}`);
  ck(`${name} edge count matches`, es.length === b.edges, `${es.length} vs ${b.edges}`);
  ck(`${name} road count matches`, byKind.road === b.byKind.road, `${byKind.road} vs ${b.byKind.road}`);
  ck(`${name} footpath count matches`, byKind.footpath === b.byKind.footpath, `${byKind.footpath} vs ${b.byKind.footpath}`);
  ck(`${name} covered walkway count matches`, byKind.coveredWalkway === b.byKind.coveredWalkway, `${byKind.coveredWalkway} vs ${b.byKind.coveredWalkway}`);
  ck(`${name} stairway count = 0`, byKind.stairway === 0);
  // exact edge ID sequence
  const idsMatch = JSON.stringify(es.map((e) => e.edgeId)) === JSON.stringify(b.edgeIds);
  ck(`${name} exact edge ID sequence matches Policy B`, idsMatch);
}

// ---------- 2. cost multiplier semantics ----------
console.log('\n=== Cost multiplier semantics ===');
// verify via module behavior: route cost/distance ratios.
// Library->Science route: mixed road(7)/footpath/cw — cost should equal
// 5x road distance + 3x ped distance.
const libSci = routing.calculateAtlasRouteBetweenNodes(5965, 8051);
if (libSci.route) {
  const r = libSci.route;
  let roadDist = 0, pedDist = 0, confDist = 0;
  for (const e of r.edges) {
    if (e.routeEligibility === 'confirmed') confDist += e.lengthMetres;
    else if (e.kind === 'road') roadDist += e.lengthMetres;
    else pedDist += e.lengthMetres;
  }
  const expectedCost = roadDist * 5 + pedDist * 3 + confDist * 1;
  ck('routing cost = 5x road + 3x non-road + 1x confirmed', Math.abs(r.routingCost - expectedCost) < 0.01, `cost ${r.routingCost.toFixed(2)} vs expected ${expectedCost.toFixed(2)} (road ${roadDist.toFixed(1)}m, ped ${pedDist.toFixed(1)}m, confirmed ${confDist.toFixed(1)}m)`);
  ck('road caution multiplier is exactly 5x', Math.abs(r.routingCost - (roadDist * 5 + pedDist * 3)) < 0.01);
}
// all-caution road-only check: find two nodes connected purely by road caution edges
// simpler: PJ->Library route ratio check
const pjLib = routing.calculateAtlasRouteBetweenNodes(3908, 5965);
if (pjLib.route) {
  const r = pjLib.route;
  let roadDist = 0, otherDist = 0;
  for (const e of r.edges) {
    if (e.kind === 'road') roadDist += e.lengthMetres; else otherDist += e.lengthMetres;
  }
  ck('PJ->Library cost consistent with 5x/3x split', Math.abs(r.routingCost - (roadDist * 5 + otherDist * 3)) < 0.01, `road ${roadDist.toFixed(1)}m, other ${otherDist.toFixed(1)}m`);
}

// ---------- 3. regression protection ----------
console.log('\n=== Stage regressions ===');
// 5A
ck('5A: node 9553 (via stairway 10700) unreachable', routing.calculateAtlasRouteBetweenNodes(7888, 9553).route === null);
ck('5A: no stairway edges in any test route', Object.values(prodResults).every((p) => p.byKind.stairway === 0));
ck('5A: graph stairway edges = 330', atlas.atlasEdges.filter((e) => e.kind === 'stairway').length === 330);
// 5B
ck('5B: limited classification intact', ps.classifyPath({ highway: 'footway', wheelchair: 'limited' }) === 'limited');
ck('5B: limited never confirmed', ps.getRouteEligibility({ classification: 'limited', accessStatus: 'unrestricted' }) === 'caution');
ck('5B: limited blocked when restricted', ps.getRouteEligibility({ classification: 'limited', accessStatus: 'restricted' }) === 'blocked');
// 5C
const lsRoute = libSci.route;
if (lsRoute) {
  ck('5C: provenance fields present on route edges', lsRoute.edges.every((e) => e.source !== undefined && e.provenance !== undefined && 'osmWayId' in e));
  const osmM = lsRoute.edges.filter((e) => e.source === 'osm-matched');
  ck('5C: osm-matched edges are osm-derived with way IDs', osmM.every((e) => e.provenance === 'osm-derived' && typeof e.osmWayId === 'number'), `${osmM.length} osm-matched of ${lsRoute.edges.length}`);
  const atlasOnly = lsRoute.edges.filter((e) => e.source === 'atlas-only');
  ck('5C: atlas-only edges are unknown provenance', atlasOnly.every((e) => e.provenance === 'unknown' && e.osmWayId === undefined));
  ck('5C: no field-verified provenance', lsRoute.edges.every((e) => e.provenance !== 'field-verified'));
}
// 5D-B1
const snapLib = routing.findNearestAtlasNode(3.1203572, 101.6540619);
const snapPj = routing.findNearestAtlasNode(3.11578, 101.651094);
ck('5D-B1: Library snap still pedestrian node 5965', snapLib.nodeIndex === 5965, `got ${snapLib.nodeIndex}`);
ck('5D-B1: PJ snap still pedestrian node 3908', snapPj.nodeIndex === 3908, `got ${snapPj.nodeIndex}`);
ck('5D-B1: snap distances within bound', snapLib.distanceMetres <= 50 && snapPj.distanceMetres <= 50);
// FSKTM entrance exact
const fsktm = routing.calculateAtlasRouteToEntrance(3.1200, 101.6544, 10946);
ck('FSKTM entrance node 10946 preserved', fsktm.route?.nodeIds[fsktm.route.nodeIds.length - 1] === 10946);
ck('FSKTM route reachable', fsktm.route !== null, fsktm.route ? `${fsktm.route.distanceMetres.toFixed(1)}m` : fsktm.error);
// road-only fallback: node with no pedestrian edge within 50m
const kinds = new Map();
for (const e of atlas.atlasEdges) {
  for (const n of [e.from, e.to]) {
    if (!kinds.has(n)) kinds.set(n, new Set());
    kinds.get(n).add(e.kind);
  }
}
// find road-only node far from pedestrian nodes
let roadOnlyFar = null;
const LAT_M = 111320, LON_M = 111320 * Math.cos(3.12 * Math.PI / 180);
for (const [n, ks] of kinds) {
  if (!(ks.size === 1 && ks.has('road'))) continue;
  const p = atlas.atlasNodes[n];
  let pedNear = false;
  for (const [n2, ks2] of kinds) {
    if (![...ks2].some((k) => k === 'footpath' || k === 'coveredWalkway')) continue;
    const q = atlas.atlasNodes[n2];
    if (Math.hypot((q.longitude - p.longitude) * LON_M, (q.latitude - p.latitude) * LAT_M) <= 50) { pedNear = true; break; }
  }
  if (!pedNear) { roadOnlyFar = p; break; }
}
if (roadOnlyFar) {
  const snap = routing.findNearestAtlasNode(roadOnlyFar.latitude, roadOnlyFar.longitude, 50);
  ck('road-only fallback intact', snap !== null, `snap ${snap.nodeIndex} at ${snap.distanceMetres.toFixed(1)}m`);
}
// eligibility unchanged
let blocked = 0;
for (const e of atlas.atlasEdges) {
  const info = osmMatch.getEdgeAccessibility(e.id);
  let el;
  if (e.kind === 'stairway') el = 'blocked';
  else el = ps.getRouteEligibility({ classification: info?.classification ?? 'unknown', accessStatus: info?.accessStatus ?? 'unknown' });
  if (el === 'blocked') blocked++;
}
ck('eligibility unchanged: 354 blocked graph-wide', blocked === 354, `got ${blocked}`);
ck('Stage 4A matching intact: 5923 edges', osmMatch.atlasOsmMatchingStats.atlasEdgesMatched === 5923);

// ---------- 4. tactile ----------
console.log('\n=== Tactile data ===');
const tactile = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/umTactileSurveyDraft.json'), 'utf8').replace(/^\uFEFF/, ''));
ck('24 tactile paths', tactile.features.length === 24);
ck('157 tactile coordinates', tactile.features.reduce((s, f) => s + f.coordinates.length, 0) === 157);
ck('all tactile verified', tactile.features.every((f) => f.verified === true && f.status === 'verified'));

// ---------- write comparison data ----------
fs.writeFileSync(
  path.join(__dirname, 'stage5dc-route-comparison.json'),
  JSON.stringify(
    Object.entries(prodResults).map(([name, p]) => ({
      route: name,
      distance: Number(p.distance.toFixed(1)),
      edges: p.edges.length,
      byKind: p.byKind,
      roadShare: Number((100 * p.byKind.road / p.edges.length).toFixed(1)),
      pedShare: Number((100 * (p.byKind.footpath + p.byKind.coveredWalkway) / p.edges.length).toFixed(1)),
      edgeIds: p.edgeIds,
    })),
    null, 2
  )
);
console.log('\nWrote stage5dc-route-comparison.json');

console.log(`\n========== ${pass} passed, ${fail} failed ==========`);
if (failures.length) console.log('Failures:', failures.join('; '));
fs.rmSync(OUT, { recursive: true, force: true });
process.exit(fail > 0 ? 1 : 0);
