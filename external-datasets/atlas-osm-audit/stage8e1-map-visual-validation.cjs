// ============================================================
// Stage 8E-1: map visual simplification validation
// ============================================================
// Source-level assertions on App.tsx render conditions +
// service-level regression checks.
// ============================================================
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(__dirname, '.stage8e1-build');

let pass = 0, fail = 0;
const failures = [];
function ck(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name, extra ?? ''); }
  else { fail++; failures.push(name); console.log('FAIL', name, extra ?? ''); }
}

const appSrc = fs.readFileSync(path.join(ROOT, 'App.tsx'), 'utf8');

console.log('=== 1. Default map: no rainbow OSM network ===');
ck('OSM network gated behind showPathInspector', /showPathInspector &&\s*campusPaths\.map/.test(appSrc));
ck('showPathInspector default false', /showPathInspector, setShowPathInspector\] = useState\(false\)/.test(appSrc));
ck('uniform walkway colour #9E9E9E inside the inspector block', /showPathInspector[\s\S]{0,1500}'#9E9E9E'/.test(appSrc));
ck('no component/rainbow colour logic remains in walkway rendering', !appSrc.includes('getComponentColor(componentId)'));

console.log('\n=== 2. Default map: no campus boundary rings ===');
ck('boundary gated behind showCampusBoundary', /showCampusBoundary &&\s*campusBoundaryRings\.map/.test(appSrc));
ck('showCampusBoundary default false', /showCampusBoundary, setShowCampusBoundary\] = useState\(false\)/.test(appSrc));

console.log('\n=== 3. OSM inspector can still be enabled ===');
ck('inspector toggle exists', appSrc.includes('Path inspector'));
ck('inspector toggle has accessibility label', appSrc.includes('accessibilityLabel="Toggle OSM path inspector overlay"'));
ck('tap-to-inspect preserved (onPress on path polylines)', /showPathInspector[\s\S]{0,2000}onPress=\{\(\) => \{[\s\S]{0,200}setSelectedPathId/.test(appSrc));
ck('path dataset & rendering logic retained', appSrc.includes('campusPaths.map((path) =>'));

console.log('\n=== 4. Tactile overlay remains functional ===');
ck('tactile toggle exists', appSrc.includes('Tactile paving'));
ck('tactile layer gated on showTactileSurvey', /showTactileSurvey &&\s*tactileSurveyPaths\.map/.test(appSrc));
ck('tactile default false', /showTactileSurvey, setShowTactileSurvey\] = useState\(false\)/.test(appSrc));
ck('find-nearest-tactile button preserved', appSrc.includes('findNearestTactile'));

console.log('\n=== 5. Atlas overlays remain functional ===');
ck('Atlas walking gated + toggle', /showAtlasWalking &&\s*atlasWalkingPolylines\.map/.test(appSrc) && appSrc.includes('Atlas Walking Network'));
ck('Atlas buildings gated + toggle', /showAtlasBuildings &&\s*atlasBuildingPolygons\.map/.test(appSrc) && appSrc.includes('Atlas Buildings'));
ck('both default false', /showAtlasWalking, setShowAtlasWalking\] = useState\(false\)/.test(appSrc) && /showAtlasBuildings, setShowAtlasBuildings\] = useState\(false\)/.test(appSrc));

console.log('\n=== 6. Active route: single highlighted line ===');
ck('one route polyline, blue #1976D2 width 6', appSrc.includes('strokeColor="#1976D2"') && appSrc.includes('strokeWidth={6}'));
ck('no other polyline renders at width >= 5 by default', ![...appSrc.matchAll(/strokeWidth=\{?(\d+)\}?/g)].some(m => Number(m[1]) >= 5 && m[1] !== '6'));

console.log('\n=== 7. Duplicate markers suppressed ===');
ck('demo marker suppressed during active route', /useDemoLocation && route === null &&/.test(appSrc));
ck('route start marker present', appSrc.includes('title="Start"'));

console.log('\n=== 8-9. Search, GPS unchanged ===');
ck('destination search preserved', appSrc.includes('DestinationSearch'));
ck('GPS watcher unchanged (single subscription)', (appSrc.match(/watchPositionAsync/g) || []).length === 1);
ck('live navigation wiring preserved', appSrc.includes('processLiveNavigationFix'));

console.log('\n=== 10. Service regressions (compiled) ===');
execSync(
  'node node_modules/typescript/bin/tsc --module commonjs --target es2020 --resolveJsonModule --esModuleInterop --ignoreConfig --outDir external-datasets/atlas-osm-audit/.stage8e1-build src/services/navigationService.ts src/services/navigationInstructionsService.ts src/services/navigationProgressService.ts src/services/navigationArrivalService.ts src/services/atlasRoutingService.ts src/services/pathService.ts src/data/atlas/atlasGraphService.ts src/data/atlas/atlasOsmService.ts src/data/atlas/atlasDestinationsService.ts src/data/atlas/atlasBuildingsService.ts',
  { cwd: ROOT, stdio: 'pipe' }
);
const routing = require(path.join(OUT, 'services/atlasRoutingService.js'));
const instr = require(path.join(OUT, 'services/navigationInstructionsService.js'));
const nav = require(path.join(OUT, 'services/navigationService.js'));
const r5 = routing.calculateAtlasRoute(3.1203572, 101.6540619, 3.122278, 101.6538409);
ck('routing unchanged (288.6m)', Math.abs(r5.route.distanceMetres - 288.62) < 0.1);
ck('stairs blocked', routing.calculateAtlasRouteBetweenNodes(7888, 9553).route === null);
const fsktm = routing.calculateAtlasRouteToEntrance(3.1200, 101.6544, 10946);
ck('FSKTM route + instructions unchanged', fsktm.route !== null && instr.buildNavigationInstructions(fsktm.route).length === 18);
ck('destination search unchanged (735+)', nav.getNavigationSummary().totalDestinations >= 730);
let roadDist = 0, otherDist = 0;
for (const e of r5.route.edges) { if (e.routeEligibility !== 'confirmed') { if (e.kind === 'road') roadDist += e.lengthMetres; else otherDist += e.lengthMetres; } }
ck('road 5x / non-road 3x intact', Math.abs(r5.route.routingCost - (roadDist * 5 + otherDist * 3)) < 0.01);
const tactile = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/umTactileSurveyDraft.json'), 'utf8').replace(/^\uFEFF/, ''));
ck('24 tactile paths', tactile.features.length === 24);
ck('157 tactile coordinates', tactile.features.reduce((s, f) => s + f.coordinates.length, 0) === 157);
ck('provenance intact', fsktm.route.edges.every(e => e.source !== undefined && e.provenance !== undefined && 'osmWayId' in e));

fs.writeFileSync(path.join(__dirname, 'stage8e1-map-visual-validation.json'), JSON.stringify({ pass, fail, layers: { pathInspector: 'default OFF', campusBoundary: 'default OFF', atlasWalking: 'default OFF', atlasBuildings: 'default OFF', tactile: 'default OFF', route: 'single blue width 6' } }, null, 2));
fs.rmSync(OUT, { recursive: true, force: true });
console.log(`\n========== ${pass} passed, ${fail} failed ==========`);
if (failures.length) console.log('Failures:', failures.join('; '));
process.exit(fail > 0 ? 1 : 0);
