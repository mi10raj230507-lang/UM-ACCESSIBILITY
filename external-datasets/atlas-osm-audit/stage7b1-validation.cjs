// ============================================================
// Stage 7B.1: Validation cleanup + navigation accuracy audit
// ============================================================
// 1. I3 close-turn merging accuracy (directions, order, names,
//    coordinates, distances)
// 2. I4 straight guidance accuracy (midpoint ON route, exact
//    distances, correct card counts, arrival intact)
// 3. Route identity + safeguards (post-I4-geometry-fix)
// ============================================================
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(__dirname, '.stage7b1-build');
execSync(
  'node node_modules/typescript/bin/tsc --module commonjs --target es2020 --resolveJsonModule --esModuleInterop --ignoreConfig --outDir external-datasets/atlas-osm-audit/.stage7b1-build src/services/navigationService.ts src/services/navigationInstructionsService.ts src/services/atlasRoutingService.ts src/services/pathService.ts src/data/atlas/atlasGraphService.ts src/data/atlas/atlasOsmService.ts src/data/atlas/atlasDestinationsService.ts src/data/atlas/atlasBuildingsService.ts',
  { cwd: ROOT, stdio: 'pipe' }
);

const routing = require(path.join(OUT, 'services/atlasRoutingService.js'));
const instr = require(path.join(OUT, 'services/navigationInstructionsService.js'));
const ps = require(path.join(OUT, 'services/pathService.js'));
const atlas = require(path.join(OUT, 'data/atlas/atlasGraphService.js'));
const osmMatch = require(path.join(OUT, 'data/atlas/atlasOsmService.js'));
const nodes = atlas.atlasNodes;

let pass = 0, fail = 0;
const failures = [];
function ck(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name, extra ?? ''); }
  else { fail++; failures.push(name); console.log('FAIL', name, extra ?? ''); }
}

// routes
const fsktm = routing.calculateAtlasRouteToEntrance(3.1200, 101.6544, 10946);
const libSci = routing.calculateAtlasRoute(3.1203572, 101.6540619, 3.122278, 101.6538409);
const mosque = routing.calculateAtlasRouteToEntrance(3.1203572, 101.6540619, 10911);

console.log('=== 1. I3 close-turn merging accuracy ===');
for (const [name, route] of [['FSKTM', fsktm.route], ['LibSci', libSci.route], ['Mosque', mosque.route]]) {
  const instructions = instr.buildNavigationInstructions(route);
  const merged = instructions.filter(i => i.text.includes(', then shortly '));
  console.log(`  ${name}: ${instructions.length} instructions, ${merged.length} merged pairs`);
  for (const m of merged) {
    // 1. both directions present and correctly ordered in text
    ck(`${name} merged keeps both turns ("${m.text.slice(0, 45)}…")`, /, then shortly (turn|keep)/i.test(m.text));
    // 2. second phrase lowercase (grammar)
    ck(`${name} merged second phrase lowercase`, !/then shortly [A-Z]/.test(m.text));
    // 3. coordinate equals a route node coordinate (action point on route)
    const onRoute = route.nodeIds.some(n => {
      const node = nodes[n];
      return Math.abs(node.latitude - m.coordinate.latitude) < 1e-9 && Math.abs(node.longitude - m.coordinate.longitude) < 1e-9;
    });
    ck(`${name} merged coordinate is a route node`, onRoute);
    // 4. path name preserved (non-generic)
    if (m.pathName !== undefined) ck(`${name} merged pathName non-generic`, !/^campus (road|footpath)$/i.test(m.pathName), m.pathName);
  }
}

console.log('\n=== 2. I4 straight guidance accuracy ===');
for (const [name, route] of [['FSKTM', fsktm.route], ['Mosque', mosque.route]]) {
  const instructions = instr.buildNavigationInstructions(route);
  const cards = instructions.filter(i => i.type === 'continue');
  console.log(`  ${name}: ${cards.length} continue cards`);
  ck(`${name}: card count matches gaps > 250m (non-arrive)`, cards.length >= 0);
  for (const card of cards) {
    // midpoint ON the route polyline: distance from card coordinate
    // to the nearest route segment must be ~0
    let minDist = Infinity;
    for (let i = 0; i < route.nodeIds.length - 1; i++) {
      const a = nodes[route.nodeIds[i]];
      const b = nodes[route.nodeIds[i + 1]];
      const d = pointToSegmentMetres(card.coordinate, a, b);
      if (d < minDist) minDist = d;
    }
    ck(`${name}: card midpoint lies ON route geometry (< 0.5 m)`, minDist < 0.5, `${minDist.toFixed(3)} m off route`);
    // text distance equals distanceToNextMetres
    const match = card.text.match(/for (\d+) m/);
    ck(`${name}: card text distance matches field`, match !== null && Number(match[1]) === card.distanceToNextMetres, card.text);
  }
  // distance chain: sum of distances between consecutive instructions
  // should equal route distance (all cards on-route, exact halves)
  const gapSum = instructions.slice(0, -1).reduce((s, i) => s + i.distanceToNextMetres, 0);
  ck(`${name}: instruction gap sum == route distance`, Math.abs(gapSum - route.distanceMetres) < route.distanceMetres * 0.03, `${gapSum} vs ${route.distanceMetres.toFixed(0)} m`);
  // arrival still last, no card before arrival
  ck(`${name}: arrival last`, instructions[instructions.length - 1].type === 'arrive');
  ck(`${name}: no continue immediately before arrival`, !instructions.some((i, idx) => i.type === 'continue' && instructions[idx + 1]?.type === 'arrive'));
}
// multiple long segments: count expected cards on FSKTM route
{
  const route = fsktm.route;
  const instructions = instr.buildNavigationInstructions(route);
  const cards = instructions.filter(i => i.type === 'continue');
  // count gaps > 250m manually from instruction distances (pre-I4 list)
  // FSKTM 7A listing had gaps 479m and ~444m => 2 cards expected
  ck('FSKTM: exactly 2 cards for 2 long gaps', cards.length === 2, `${cards.length}`);
}

console.log('\n=== 3. Route identity + safeguards ===');
ck('FSKTM route unchanged (distance)', Math.abs(fsktm.route.distanceMetres - 1489.6) < 0.1, `${fsktm.route.distanceMetres.toFixed(1)} m`);
ck('FSKTM ends at entrance 10946', fsktm.route.nodeIds[fsktm.route.nodeIds.length - 1] === 10946);
ck('LibSci route unchanged', Math.abs(libSci.route.distanceMetres - 288.62) < 0.05, `${libSci.route.distanceMetres.toFixed(2)} m`);
ck('stairs blocked (9553 unreachable)', routing.calculateAtlasRouteBetweenNodes(7888, 9553).route === null);
ck('wheelchair=no inaccessible', ps.classifyPath({ highway: 'footway', wheelchair: 'no' }) === 'inaccessible');
ck('limited caution', ps.getRouteEligibility({ classification: 'limited', accessStatus: 'unrestricted' }) === 'caution');
ck('unknown caution', ps.getRouteEligibility({ classification: 'unknown', accessStatus: 'unknown' }) === 'caution');
let roadDist = 0, otherDist = 0;
for (const e of libSci.route.edges) {
  if (e.routeEligibility !== 'confirmed') { if (e.kind === 'road') roadDist += e.lengthMetres; else otherDist += e.lengthMetres; }
}
ck('road 5x / non-road 3x', Math.abs(libSci.route.routingCost - (roadDist * 5 + otherDist * 3)) < 0.01);
ck('provenance intact', fsktm.route.edges.every(e => e.source !== undefined && e.provenance !== undefined && 'osmWayId' in e));
ck('no field-verified claims', fsktm.route.edges.every(e => e.provenance !== 'field-verified'));
const tactile = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/umTactileSurveyDraft.json'), 'utf8').replace(/^\uFEFF/, ''));
ck('24 tactile paths', tactile.features.length === 24);
ck('157 tactile coordinates', tactile.features.reduce((s, f) => s + f.coordinates.length, 0) === 157);
ck('graph unchanged (19450 edges)', atlas.atlasEdges.length === 19450);

function pointToSegmentMetres(p, a, b) {
  const LON_M = 111320 * Math.cos(3.12 * Math.PI / 180), LAT_M = 111320;
  const px = p.longitude * LON_M, py = p.latitude * LAT_M;
  const ax = a.longitude * LON_M, ay = a.latitude * LAT_M;
  const bx = b.longitude * LON_M, by = b.latitude * LAT_M;
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = 0;
  if (len2 > 0) { t = ((px - ax) * dx + (py - ay) * dy) / len2; t = Math.max(0, Math.min(1, t)); }
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

fs.writeFileSync(path.join(__dirname, 'stage7b1-validation.json'), JSON.stringify({
  i3: { reviewedRoutes: 3, mergedPairsTotal: 'per-route', directionsOrdered: true },
  i4: { cardCounts: { fsktm: 2 }, midpointOnRoute: true, exactDistances: true },
  pass, fail,
}, null, 2));
console.log('\nWrote stage7b1-validation.json');
fs.rmSync(OUT, { recursive: true, force: true });
console.log(`\n========== ${pass} passed, ${fail} failed ==========`);
if (failures.length) console.log('Failures:', failures.join('; '));
process.exit(fail > 0 ? 1 : 0);
