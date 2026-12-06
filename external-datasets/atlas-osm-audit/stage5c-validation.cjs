// ============================================================
// Stage 5C validation: provenance preservation in route results
// ============================================================
// Runs the actual compiled modules and verifies:
//   1. OSM-matched route edges expose osm-derived provenance
//   2. Atlas-only route edges expose atlas-only provenance
//   3. OSM way IDs preserved where available
//   4. Unknown classifications remain unknown
//   5. No edge marked field-verified
//   6. Route edge IDs and distances unchanged
//   7. Three regression routes unchanged
//   8. Stage 5A stairway blocking intact
//   9. Stage 5B limited classification intact
//  10. 24 tactile paths / 157 coordinates unchanged
// ============================================================
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(__dirname, '.stage5c-build');

console.log('Compiling TypeScript modules...');
execSync(
  'node node_modules/typescript/bin/tsc --module commonjs --target es2020 --resolveJsonModule --esModuleInterop --ignoreConfig --outDir external-datasets/atlas-osm-audit/.stage5c-build src/data/atlas/atlasGraphService.ts src/data/atlas/atlasOsmService.ts src/services/atlasRoutingService.ts src/services/pathService.ts',
  { cwd: ROOT, stdio: 'pipe' }
);

const routing = require(path.join(OUT, 'services/atlasRoutingService.js'));
const osmMatch = require(path.join(OUT, 'data/atlas/atlasOsmService.js'));
const atlas = require(path.join(OUT, 'data/atlas/atlasGraphService.js'));
const ps = require(path.join(OUT, 'services/pathService.js'));

let pass = 0, fail = 0;
const failures = [];
function ck(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name, extra ?? ''); }
  else { fail++; failures.push(name); console.log('FAIL', name, extra ?? ''); }
}

// ---------- 7. regression routes ----------
console.log('=== Regression routes ===');
const expectations = {
  libraryToScience: { coords: [3.1203572, 101.6540619, 3.122278, 101.6538409], nodes: 40, dist: 288.62 },
  libraryToSouth:   { coords: [3.1203572, 101.6540619, 3.1250, 101.6520], nodes: 67, dist: 738.55 },
  pjToLibrary:      { coords: [3.11578, 101.651094, 3.1203572, 101.6540619], nodes: 49, dist: 763.80 },
};
const routes = {};
for (const [name, exp] of Object.entries(expectations)) {
  const r = routing.calculateAtlasRoute(...exp.coords);
  routes[name] = r;
  ck(`${name} calculates`, r.route !== null, r.route ? `${r.route.nodeIds.length}n ${r.route.distanceMetres.toFixed(2)}m` : r.error);
  ck(`${name} node count ${exp.nodes}`, r.route?.nodeIds.length === exp.nodes, `got ${r.route?.nodeIds.length}`);
  ck(`${name} distance ${exp.dist}m`, r.route && Math.abs(r.route.distanceMetres - exp.dist) < 0.05, `got ${r.route?.distanceMetres.toFixed(2)}`);
  ck(`${name} edge count = nodes-1`, r.route && r.route.edges.length === r.route.nodeIds.length - 1);
}

// ---------- 1-5. provenance on route edges ----------
console.log('\n=== Provenance on route edges ===');
for (const [name, r] of Object.entries(routes)) {
  if (!r.route) continue;
  const edges = r.route.edges;
  const osmMatched = edges.filter((e) => e.source === 'osm-matched');
  const atlasOnly = edges.filter((e) => e.source === 'atlas-only');
  console.log(`  ${name}: ${osmMatched.length} osm-matched, ${atlasOnly.length} atlas-only of ${edges.length} edges`);

  // 1. OSM-matched edges expose osm-derived provenance
  const badMatch = osmMatched.filter((e) => e.provenance !== 'osm-derived');
  ck(`${name}: all osm-matched edges have provenance 'osm-derived'`, badMatch.length === 0, `${badMatch.length} bad`);
  // 2. Atlas-only edges expose atlas-only + unknown provenance
  const badOnly = atlasOnly.filter((e) => e.source !== 'atlas-only' || e.provenance !== 'unknown');
  ck(`${name}: all atlas-only edges have provenance 'unknown'`, badOnly.length === 0, `${badOnly.length} bad`);
  // 3. OSM way IDs preserved where available
  const missingWayId = osmMatched.filter((e) => typeof e.osmWayId !== 'number');
  ck(`${name}: all osm-matched edges carry osmWayId`, missingWayId.length === 0, `${missingWayId.length} missing`);
  const invalidWayId = osmMatched.filter((e) => !osmMatch.atlasEdgeOsmAccessibility.get(e.edgeId) || osmMatch.atlasEdgeOsmAccessibility.get(e.edgeId).osmWayId !== e.osmWayId);
  ck(`${name}: osmWayId values match atlasOsmService records`, invalidWayId.length === 0, `${invalidWayId.length} mismatched`);
  // atlas-only edges must have undefined osmWayId
  const wrongWayId = atlasOnly.filter((e) => e.osmWayId !== undefined);
  ck(`${name}: atlas-only edges have osmWayId undefined`, wrongWayId.length === 0, `${wrongWayId.length} wrong`);
  // 4. unknown classifications remain unknown
  const unknownLeaks = edges.filter((e) => e.source === 'atlas-only' && e.classification !== 'unknown');
  ck(`${name}: atlas-only edges have classification 'unknown'`, unknownLeaks.length === 0, `${unknownLeaks.length} leaked`);
  // 5. no field-verified
  const fieldVerified = edges.filter((e) => e.provenance === 'field-verified');
  ck(`${name}: zero field-verified edges`, fieldVerified.length === 0, `${fieldVerified.length} bad`);
  // cross-check source vs atlasOsmService truth
  const sourceOk = edges.every((e) =>
    osmMatch.getEdgeAccessibility(e.edgeId) !== undefined ? e.source === 'osm-matched' : e.source === 'atlas-only'
  );
  ck(`${name}: source agrees with atlasOsmService records`, sourceOk);
  // existing fields preserved
  const fieldsOk = edges.every((e) =>
    Number.isInteger(e.edgeId) && Number.isFinite(e.lengthMetres) &&
    e.classification !== undefined && e.accessStatus !== undefined && e.routeEligibility !== undefined
  );
  ck(`${name}: existing edge fields all present`, fieldsOk);
}

// ---------- 6. edge IDs + distances unchanged ----------
console.log('\n=== Route identity (edge IDs, distances) ===');
const t1 = routes.libraryToScience.route;
const knownLibraryToScience = [6703,6702,6835,6708,6707,6841,6849,6714,6580,6453,6455,6581,6716,6582,6456,6457,6578,6577,6711,6846,6996,7143,7289,7427,7552,7676,7805,7793,7792,7926,8053,8179,8307,8440,8581,8582,8727,8877,9020];
ck('Library->Science edge ID list identical to pre-Stage-5A baseline', JSON.stringify(t1.edges.map((e) => e.edgeId)) === JSON.stringify(knownLibraryToScience));
ck('Library->Science distance 288.62m (post 5D-B1/5D-C baseline)', Math.abs(t1.distanceMetres - 288.62) < 0.05);
ck('route status still includes-unverified-edges', t1.status === 'includes-unverified-edges');
ck('route cost 918.06 (post 5D-C 5x road multiplier baseline)', Math.abs(t1.routingCost - 918.06) < 0.1, `got ${t1.routingCost.toFixed(2)}`);

// ---------- example outputs ----------
console.log('\n=== Example route-edge outputs ===');
const osmExample = t1.edges.find((e) => e.source === 'osm-matched');
const atlasExample = t1.edges.find((e) => e.source === 'atlas-only');
if (osmExample) console.log('OSM-derived edge:  ', JSON.stringify(osmExample));
if (atlasExample) console.log('Atlas-only edge:   ', JSON.stringify(atlasExample));

// ---------- 8. Stage 5A ----------
console.log('\n=== Stage 5A: stairway blocking ===');
ck('node 9553 (via stairway 10700) unreachable', routing.calculateAtlasRouteBetweenNodes(7888, 9553).route === null);
ck('no stairway edges in PJ->KL gate route', (function () {
  const r = routing.calculateAtlasRouteBetweenNodes(3544, 10179);
  return r.route === null || !r.route.edges.some((e) => e.kind === 'stairway');
})());
ck('stairway kind still in graph (330 edges)', atlas.atlasEdges.filter((e) => e.kind === 'stairway').length === 330);

// ---------- 9. Stage 5B ----------
console.log('\n=== Stage 5B: limited classification ===');
ck('classifyPath limited -> limited', ps.classifyPath({ highway: 'footway', wheelchair: 'limited' }) === 'limited');
ck('limited eligibility caution (never confirmed)', ps.getRouteEligibility({ classification: 'limited', accessStatus: 'unrestricted' }) === 'caution');
ck('limited blocked when restricted', ps.getRouteEligibility({ classification: 'limited', accessStatus: 'restricted' }) === 'blocked');
ck('wc-yes -> accessible regression', ps.classifyPath({ highway: 'footway', wheelchair: 'yes' }) === 'accessible');
ck('steps -> stairs regression', ps.classifyPath({ highway: 'steps' }) === 'stairs');

// ---------- 10. tactile ----------
console.log('\n=== Tactile data integrity ===');
const tactile = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/umTactileSurveyDraft.json'), 'utf8').replace(/^\uFEFF/, ''));
ck('24 tactile paths', tactile.features.length === 24);
ck('157 tactile coordinates', tactile.features.reduce((s, f) => s + f.coordinates.length, 0) === 157);
ck('all tactile verified', tactile.features.every((f) => f.verified === true && f.status === 'verified'));

// ---------- no routing behavior change ----------
console.log('\n=== Routing behavior unchanged ===');
// eligibility distribution over whole graph must be identical to Stage 5B: 354 blocked / 5 confirmed / 19091 caution
let blocked = 0, confirmed = 0, caution = 0;
for (const edge of atlas.atlasEdges) {
  const info = osmMatch.getEdgeAccessibility(edge.id);
  let e;
  if (edge.kind === 'stairway') {
    e = 'blocked'; // Stage 5A rule
  } else {
    e = ps.getRouteEligibility({ classification: info?.classification ?? 'unknown', accessStatus: info?.accessStatus ?? 'unknown' });
  }
  if (e === 'blocked') blocked++;
  else if (e === 'confirmed') confirmed++;
  else caution++;
}
ck('graph eligibility counts: 354 blocked / 5 confirmed / 19091 caution', blocked === 354 && confirmed === 5 && caution === 19091, `got ${blocked}/${confirmed}/${caution}`);
ck('Stage 4A matching intact: 5923 edges', osmMatch.atlasOsmMatchingStats.atlasEdgesMatched === 5923);

// entrance route
const entrance = routing.calculateAtlasRouteToEntrance(3.1200, 101.6544, 10946);
ck('entrance route (FSKTM) calculates', entrance.route !== null, entrance.route ? `${entrance.route.nodeIds.length} nodes` : entrance.error);
ck('entrance route ends at node 10946', entrance.route?.nodeIds[entrance.route.nodeIds.length - 1] === 10946);
if (entrance.route) {
  const withProv = entrance.route.edges.every((e) => e.source && e.provenance !== undefined);
  ck('entrance route edges all carry provenance', withProv);
}

console.log(`\n========== ${pass} passed, ${fail} failed ==========`);
if (failures.length) console.log('Failures:', failures.join('; '));
fs.rmSync(OUT, { recursive: true, force: true });
process.exit(fail > 0 ? 1 : 0);

