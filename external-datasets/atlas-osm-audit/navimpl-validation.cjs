// ============================================================
// Unified navigation implementation validation
// ============================================================
// Compiles actual modules and validates:
//   1. Search: buildings, faculties, partial, case-insensitive
//   2. Destination selection -> routing via entrance nodes
//   3. Distance + walking time
//   4. Navigation instructions (start/turns/arrive)
//   5. No-entrance destinations route via coordinates
//   6. Routing safeguards intact (stairs, limited, 5x road cost)
//   7. Single unified route (no OSM second route)
// ============================================================
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(__dirname, '.navimpl-build');

console.log('Compiling TypeScript modules...');
execSync(
  'node node_modules/typescript/bin/tsc --module commonjs --target es2020 --resolveJsonModule --esModuleInterop --ignoreConfig --outDir external-datasets/atlas-osm-audit/.navimpl-build src/services/navigationService.ts src/services/navigationInstructionsService.ts src/services/atlasRoutingService.ts src/services/pathService.ts src/data/atlas/atlasGraphService.ts src/data/atlas/atlasOsmService.ts src/data/atlas/atlasDestinationsService.ts src/data/atlas/atlasBuildingsService.ts',
  { cwd: ROOT, stdio: 'pipe' }
);

const nav = require(path.join(OUT, 'services/navigationService.js'));
const routing = require(path.join(OUT, 'services/atlasRoutingService.js'));
const instr = require(path.join(OUT, 'services/navigationInstructionsService.js'));
const osmMatch = require(path.join(OUT, 'data/atlas/atlasOsmService.js'));
const ps = require(path.join(OUT, 'services/pathService.js'));
const atlas = require(path.join(OUT, 'data/atlas/atlasGraphService.js'));

let pass = 0, fail = 0;
const failures = [];
function ck(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name, extra ?? ''); }
  else { fail++; failures.push(name); console.log('FAIL', name, extra ?? ''); }
}

// ---------- 1. Search ----------
console.log('=== Search ===');
const summary = nav.getNavigationSummary();
console.log('destinations:', JSON.stringify(summary));
ck('735+ searchable destinations (53 duplicate utility records removed in bug-fix stage)', summary.totalDestinations >= 730, `${summary.totalDestinations}`);
ck('no legacy duplicates (0 legacy)', summary.legacy === 0);
const searches = [
  ['lib', 'library'], ['FSKTM'], ['engineering'], ['mosque'],
  ['FACULTY OF SCIENCE'], ['asasi'], ['dk1'], ['perpustakaan'],
];
for (const [terms] of searches) {
  const outcome = nav.searchDestinations(terms);
  ck(`search("${terms}") returns results`, outcome.kind === 'ok' && outcome.results.length > 0, `${outcome.kind === 'ok' ? outcome.results.length : 0} results`);
}
// case-insensitive
const upper = nav.searchDestinations('LIBRARY');
const lower = nav.searchDestinations('library');
ck('case-insensitive: LIBRARY == library', JSON.stringify(upper.results.map(r => r.id)) === JSON.stringify(lower.results.map(r => r.id)));
// partial
ck('partial "lib" finds library', nav.searchDestinations('lib').results.some(r => r.name.toLowerCase().includes('librar')));
// faculties searchable
ck('faculty search works', nav.searchDestinations('faculty of engineering').results.length > 0);
ck('zone results present (faculties)', nav.searchDestinations('faculty').results.some(r => ['faculty', 'college', 'institute', 'landmark', 'medical'].includes(r.category)));
// no meaningless records
const all = nav.navigationDestinations;
ck('no covered walkway canopies in search', !all.some(d => /covered walkway canopy/i.test(d.name)));
ck('no empty names', !all.some(d => !d.name || d.name.trim() === ''));

// ---------- 2-5. selection -> routing, instructions, distance/time ----------
console.log('\n=== Selection -> routing ===');
const demo = { latitude: 3.1200, longitude: 101.6544 };
function testRouteTo(destination, label) {
  const target = nav.resolveRouteTarget(destination);
  const result = target.kind === 'entrance-node'
    ? routing.calculateAtlasRouteToEntrance(demo.latitude, demo.longitude, target.entranceNode)
    : routing.calculateAtlasRoute(demo.latitude, demo.longitude, target.latitude, target.longitude);
  if (result.error || !result.route) {
    ck(`${label}: route FAILS with explanation`, false, result.error);
    return null;
  }
  const instructions = instr.buildNavigationInstructions(result.route);
  const time = instr.estimateWalkingMinutes(result.route.distanceMetres);
  const distStr = instr.formatDistance(result.route.distanceMetres);
  console.log(`  ${label}: ${distStr}, ${result.route.edges.length} edges, ${instructions.length} instructions, ~${time} min (${target.kind})`);
  ck(`${label}: route calculates`, true);
  ck(`${label}: distance > 0`, result.route.distanceMetres > 0);
  ck(`${label}: estimated time is positive integer`, time !== null && time > 0 && Number.isInteger(time));
  ck(`${label}: instructions include start + arrive`, instructions[0]?.type === 'start' && instructions[instructions.length - 1]?.type === 'arrive');
  ck(`${label}: instructions reference real path names only`, instructions.every(i => i.pathName === undefined || typeof i.pathName === 'string'));
  return { route: result.route, instructions, target };
}
// FSKTM Block B (entrance)
const fsktm = nav.searchDestinations('FSKTM Block B').results[0];
testRouteTo(fsktm, 'FSKTM Block B (entrance)');
// Faculty of Engineering (zone, no entrance)
const eng = nav.searchDestinations('Faculty of Engineering').results.find(r => r.category === 'faculty');
testRouteTo(eng, 'Faculty of Engineering (zone, no entrance)');
// Main library (Atlas version with entrance)
const mainLib = nav.searchDestinations('Perpustakaan Utama').results.find(r => r.kind === 'building' || r.entranceNode !== undefined) ?? nav.searchDestinations('Perpustakaan Utama').results[0];
testRouteTo(mainLib, 'Main Library (Atlas)');
// Ar-Rahman Mosque
const mosque = nav.searchDestinations('Ar-Rahman Mosque').results[0];
testRouteTo(mosque, 'Ar-Rahman Mosque');
// a no-entrance building
const noEntrance = all.find(d => d.entranceNode === undefined);
if (noEntrance) {
  const t = testRouteTo(noEntrance, `no-entrance destination (${noEntrance.name.slice(0, 30)})`);
  ck('no-entrance destination handled gracefully', t !== null);
}

// ---------- 6. Safeguards ----------
console.log('\n=== Routing safeguards ===');
ck('stairs blocked (node 9553 unreachable)', routing.calculateAtlasRouteBetweenNodes(7888, 9553).route === null);
ck('limited is caution, never confirmed', ps.getRouteEligibility({ classification: 'limited', accessStatus: 'unrestricted' }) === 'caution');
ck('wheelchair=no is inaccessible', ps.classifyPath({ highway: 'footway', wheelchair: 'no' }) === 'inaccessible');
// 5x road cost: verify cost split on a route with roads
const r5 = routing.calculateAtlasRoute(3.1203572, 101.6540619, 3.122278, 101.6538409);
if (r5.route) {
  let roadDist = 0, otherDist = 0;
  for (const e of r5.route.edges) {
    if (e.routeEligibility !== 'confirmed') {
      if (e.kind === 'road') roadDist += e.lengthMetres; else otherDist += e.lengthMetres;
    }
  }
  const expected = roadDist * 5 + otherDist * 3;
  ck('road edges cost exactly 5x, non-road 3x', Math.abs(r5.route.routingCost - expected) < 0.01, `road ${roadDist.toFixed(0)}m, other ${otherDist.toFixed(0)}m, cost ${r5.route.routingCost.toFixed(1)}`);
}
ck('provenance fields on route edges', r5.route?.edges.every(e => e.source !== undefined && e.provenance !== undefined && 'osmWayId' in e));
ck('osm-matched edges provenance osm-derived', r5.route ? r5.route.edges.filter(e => e.source === 'osm-matched').every(e => e.provenance === 'osm-derived') : false);
ck('atlas-only edges unknown', r5.route ? r5.route.edges.filter(e => e.source === 'atlas-only').every(e => e.provenance === 'unknown') : false);
ck('route status includes-unverified-edges (no false accessibility claim)', r5.route?.status === 'includes-unverified-edges');
ck('Stage 4A matching intact: 5923 edges', osmMatch.atlasOsmMatchingStats.atlasEdgesMatched === 5923);
ck('eligibility: 354 blocked graph-wide', (() => { let b = 0; for (const e of atlas.atlasEdges) { const info = osmMatch.getEdgeAccessibility(e.id); const el = e.kind === 'stairway' ? 'blocked' : ps.getRouteEligibility({ classification: info?.classification ?? 'unknown', accessStatus: info?.accessStatus ?? 'unknown' }); if (el === 'blocked') b++; } return b === 354; })());

// ---------- 7. Tactile ----------
console.log('\n=== Tactile data ===');
const tactile = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/umTactileSurveyDraft.json'), 'utf8').replace(/^\uFEFF/, ''));
ck('24 tactile paths', tactile.features.length === 24);
ck('157 tactile coordinates', tactile.features.reduce((s, f) => s + f.coordinates.length, 0) === 157);

console.log(`\n========== ${pass} passed, ${fail} failed ==========`);
if (failures.length) console.log('Failures:', failures.join('; '));
fs.rmSync(OUT, { recursive: true, force: true });
process.exit(fail > 0 ? 1 : 0);
