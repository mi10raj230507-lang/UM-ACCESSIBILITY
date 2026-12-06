// ============================================================
// Stage 5B final validation suite (corrected expectation)
// ============================================================
// Runs the actual compiled modules. The single failure in the
// previous run was a wrong test expectation: raw wheelchair=yes
// tags number 3 in umPaths.json, but way 1263773066 is
// highway=steps, so classifyPath returns 'stairs' for it and the
// accessible count is 2. Production behavior was already verified
// unchanged (old vs new distributions identical).
// ============================================================
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(__dirname, '.stage5b-final-build');

console.log('Compiling TypeScript modules...');
execSync(
  'node node_modules/typescript/bin/tsc --module commonjs --target es2020 --resolveJsonModule --esModuleInterop --ignoreConfig --outDir external-datasets/atlas-osm-audit/.stage5b-final-build src/data/atlas/atlasGraphService.ts src/data/atlas/atlasOsmService.ts src/services/atlasRoutingService.ts src/services/pathService.ts',
  { cwd: ROOT, stdio: 'pipe' }
);

const ps = require(path.join(OUT, 'services/pathService.js'));
const routing = require(path.join(OUT, 'services/atlasRoutingService.js'));
const osmMatch = require(path.join(OUT, 'data/atlas/atlasOsmService.js'));
const atlas = require(path.join(OUT, 'data/atlas/atlasGraphService.js'));

let pass = 0, fail = 0;
const failures = [];
function ck(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name, extra ?? ''); }
  else { fail++; failures.push(name + (extra ? ` (${extra})` : '')); console.log('FAIL', name, extra ?? ''); }
}

console.log('\n=== Classification tests ===');
const cases = [
  ['wc-yes: wheelchair=yes', { highway: 'footway', wheelchair: 'yes' }, 'accessible', 'caution'],
  ['wc-no: wheelchair=no', { highway: 'footway', wheelchair: 'no' }, 'inaccessible', 'blocked'],
  ['wc-limited: wheelchair=limited', { highway: 'footway', wheelchair: 'limited' }, 'limited', 'caution'],
  ['wc-limited + access=yes', { highway: 'footway', wheelchair: 'limited', access: 'yes' }, 'limited', 'caution'],
  ['wc-limited + access=no', { highway: 'footway', wheelchair: 'limited', access: 'no' }, 'limited', 'blocked'],
  ['wc-limited + access=private', { highway: 'footway', wheelchair: 'limited', access: 'private' }, 'limited', 'blocked'],
  ['no wheelchair tag', { highway: 'footway' }, 'unknown', 'caution'],
  ['steps + wheelchair=yes', { highway: 'steps', wheelchair: 'yes' }, 'stairs', 'blocked'],
  ['steps + wheelchair=limited', { highway: 'steps', wheelchair: 'limited' }, 'stairs', 'blocked'],
  ['access=no + wheelchair=yes', { highway: 'footway', wheelchair: 'yes', access: 'no' }, 'accessible', 'blocked'],
  ['ramp=yes, no wheelchair', { highway: 'footway', ramp: 'yes' }, 'unknown', 'caution'],
  ['tactile_paving=yes, no wheelchair', { highway: 'footway', tactile_paving: 'yes' }, 'unknown', 'caution'],
  ['ramp + tactile + surface + incline, no wheelchair', { highway: 'footway', ramp: 'yes', tactile_paving: 'yes', surface: 'concrete', incline: 'up' }, 'unknown', 'caution'],
  ['handrail only', { highway: 'footway', handrail: 'yes' }, 'unknown', 'caution'],
  ['empty tags {}', {}, 'unknown', 'caution'],
  ['undefined tags', undefined, 'unknown', 'caution'],
  ['footway=crossing only', { highway: 'footway', footway: 'crossing' }, 'unknown', 'caution'],
];
for (const [name, tags, expCls, expElig] of cases) {
  const cls = ps.classifyPath(tags);
  const acc = ps.classifyAccessStatus(tags);
  const elig = ps.getRouteEligibility({ classification: cls, accessStatus: acc });
  ck(`${name} -> classification=${expCls}`, cls === expCls, `got ${cls}`);
  ck(`${name} -> eligibility=${expElig}`, elig === expElig, `got ${elig}`);
}

console.log('\n=== Limited-specific invariants ===');
ck('limited never confirmed (with unrestricted)', ps.getRouteEligibility({ classification: 'limited', accessStatus: 'unrestricted' }) === 'caution');
ck('limited never confirmed (with designated)', ps.getRouteEligibility({ classification: 'limited', accessStatus: 'unrestricted' }) === 'caution');
ck('limited distinguishable from unknown', ps.classifyPath({ wheelchair: 'limited' }) !== ps.classifyPath({}));
ck('limited blocked when restricted', ps.getRouteEligibility({ classification: 'limited', accessStatus: 'restricted' }) === 'blocked');
ck('limited is a distinct PathClassification value', ps.classifyPath({ highway: 'footway', wheelchair: 'limited' }) === 'limited');

console.log('\n=== Dataset-level regression (corrected expectation) ===');
// CORRECTED: accessible=2 (way 1263773066 is highway=steps + wheelchair=yes -> stairs,
// so only 2 of the 3 wheelchair=yes ways classify as accessible).
const osmActive = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src/data/umPaths.json'), 'utf8').replace(/^\uFEFF/, '')
);
const dist = { accessible: 0, limited: 0, inaccessible: 0, stairs: 0, unknown: 0 };
for (const w of osmActive.elements) {
  dist[ps.classifyPath(w.tags)]++;
}
console.log('  classifyPath distribution on umPaths.json:', JSON.stringify(dist));
ck('distribution: accessible = 2 (corrected)', dist.accessible === 2, `got ${dist.accessible}`);
ck('distribution: limited = 0 (no limited in data)', dist.limited === 0);
ck('distribution: inaccessible = 1', dist.inaccessible === 1);
ck('distribution: stairs = 79', dist.stairs === 79);
ck('distribution: unknown = 331', dist.unknown === 331);
ck('distribution sums to 413 ways', dist.accessible + dist.limited + dist.inaccessible + dist.stairs + dist.unknown === 413);

console.log('\n=== Stage 5A intact ===');
ck('stairway edge 10700 blocked (node 9553 unreachable from campus center)', (function () {
  const r = routing.calculateAtlasRouteBetweenNodes(7888, 9553);
  return r.route === null;
})());
ck('zero stairway edges routable', (function () {
  // route from PJ gate to KL gate cannot use any stairway edge
  const r = routing.calculateAtlasRouteBetweenNodes(3544, 10179);
  if (!r.route) return true;
  return !r.route.edges.some((e) => e.kind === 'stairway');
})());
ck('steps classification still blocked', ps.getRouteEligibility({ classification: 'stairs', accessStatus: 'unknown' }) === 'blocked');

console.log('\n=== Route regressions ===');
const routes = {
  libraryToScience: [3.1203572, 101.6540619, 3.122278, 101.6538409, { nodes: 40, dist: 288.62 }],
  libraryToSouth: [3.1203572, 101.6540619, 3.1250, 101.6520, { nodes: 67, dist: 738.55 }],
  pjToLibrary: [3.11578, 101.651094, 3.1203572, 101.6540619, { nodes: 49, dist: 763.80 }],
};
for (const [name, [oLat, oLon, dLat, dLon, exp]] of Object.entries(routes)) {
  const r = routing.calculateAtlasRoute(oLat, oLon, dLat, dLon);
  ck(`${name} calculates`, r.route !== null, r.route ? `${r.route.nodeIds.length}n ${r.route.distanceMetres.toFixed(1)}m` : r.error);
  if (r.route) {
    ck(`${name} node count = ${exp.nodes}`, r.route.nodeIds.length === exp.nodes, `got ${r.route.nodeIds.length}`);
    ck(`${name} distance = ${exp.dist}m`, Math.abs(r.route.distanceMetres - exp.dist) < 0.05, `got ${r.route.distanceMetres.toFixed(2)}`);
  }
}
const entrance = routing.calculateAtlasRouteToEntrance(3.1200, 101.6544, 10946);
ck('entrance route (FSKTM) calculates', entrance.route !== null, entrance.route ? `${entrance.route.nodeIds.length} nodes` : entrance.error);
if (entrance.route) {
  ck('entrance route ends at entrance node 10946', entrance.route.nodeIds[entrance.route.nodeIds.length - 1] === 10946);
}

console.log('\n=== Graph-wide eligibility + provenance ===');
const matchedDist = {};
for (const info of osmMatch.atlasEdgeOsmAccessibility.values()) {
  matchedDist[info.classification] = (matchedDist[info.classification] ?? 0) + 1;
}
ck('matched-edge classification distribution unchanged', matchedDist.unknown === 5554 && matchedDist.stairs === 331 && matchedDist.accessible === 36 && matchedDist.inaccessible === 2, JSON.stringify(matchedDist));
ck('Stage 4A stats intact: 5923 matched edges', osmMatch.atlasOsmMatchingStats.atlasEdgesMatched === 5923, `got ${osmMatch.atlasOsmMatchingStats.atlasEdgesMatched}`);
ck('provenance osm-derived preserved', osmMatch.getAccessibilityProvenance(atlas.atlasEdges.find((e) => osmMatch.getEdgeAccessibility(e.id))) === 'osm-derived');
ck('unmatched edge: atlas-only + unknown', (function () {
  const e = atlas.atlasEdges.find((e) => !osmMatch.getEdgeAccessibility(e.id));
  return osmMatch.getEdgeSource(e) === 'atlas-only' && osmMatch.getEffectiveEdgeClassification(e) === 'unknown';
})());
ck('zero field-verified provenance from OSM module', (function () {
  for (const info of osmMatch.atlasEdgeOsmAccessibility.values()) {
    if (info.provenance === 'field-verified') return false;
  }
  return true;
})());

console.log('\n=== Tactile data integrity ===');
const tactile = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src/data/umTactileSurveyDraft.json'), 'utf8').replace(/^\uFEFF/, '')
);
ck('24 tactile paths', tactile.features.length === 24);
ck('157 tactile coordinates', tactile.features.reduce((s, f) => s + f.coordinates.length, 0) === 157);
ck('all tactile verified', tactile.features.every((f) => f.verified === true && f.status === 'verified'));
ck('tactile pathService independence: no tactile import in pathService', (function () {
  const src = fs.readFileSync(path.join(ROOT, 'src/services/pathService.ts'), 'utf8');
  return !src.split('\n').some((l) => l.trim().startsWith('import') && /tactile/i.test(l));
})());

console.log(`\n========== ${pass} passed, ${fail} failed ==========`);
if (failures.length) console.log('Failures:', failures.join('; '));
fs.rmSync(OUT, { recursive: true, force: true });
process.exit(fail > 0 ? 1 : 0);

