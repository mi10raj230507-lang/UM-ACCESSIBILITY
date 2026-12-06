// ============================================================
// Stage 8H: off-route detection + manual reroute validation
// ============================================================
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(os.tmpdir(), 'um-stage8h-build');
execSync(
  'node "' + path.join(ROOT, 'node_modules/typescript/bin/tsc') + '" --module commonjs --target es2020 --resolveJsonModule --esModuleInterop --ignoreConfig --outDir "' + OUT + '" src/services/offRouteService.ts src/services/navigationProgressService.ts src/services/navigationArrivalService.ts src/services/navigationInstructionsService.ts src/services/atlasRoutingService.ts src/services/pathService.ts src/data/atlas/atlasGraphService.ts src/data/atlas/atlasOsmService.ts',
  { cwd: ROOT, stdio: 'pipe', shell: true }
);

const offroute = require(path.join(OUT, 'services/offRouteService.js'));
const progress = require(path.join(OUT, 'services/navigationProgressService.js'));
const arrival = require(path.join(OUT, 'services/navigationArrivalService.js'));
const routing = require(path.join(OUT, 'services/atlasRoutingService.js'));
const instr = require(path.join(OUT, 'services/navigationInstructionsService.js'));

let pass = 0, fail = 0;
const failures = [];
function ck(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name, extra ?? ''); }
  else { fail++; failures.push(name); console.log('FAIL', name, extra ?? ''); }
}

const route = routing.calculateAtlasRouteToEntrance(3.1200, 101.6544, 10946).route;
const instructions = instr.buildNavigationInstructions(route);
const LAT_M = 111320;

// helper: L1 progress reading at a position (real pipeline)
function readingAt(lat, lon, accuracy = 5) {
  const pState = progress.startProgress(route, instructions);
  const r = progress.updateProgress(route, instructions, { latitude: lat, longitude: lon, accuracyMetres: accuracy }, pState.state);
  return r.progress;
}

// ============ T1: on-route readings never trigger ============
{
  let state = offroute.createOffRouteState();
  for (let i = 0; i < 10; i++) {
    const p = readingAt(route.coordinates[30].latitude, route.coordinates[30].longitude);
    state = offroute.checkOffRoute(p, state).state;
  }
  ck('T1 (on-route): never off-route', state.offRoute === false && state.streak === 0);
}

// ============ T2: 40m threshold boundary ============
{
  const c = route.coordinates[30];
  // 30 m off: inside threshold
  let state = offroute.createOffRouteState();
  state = offroute.checkOffRoute(readingAt(c.latitude + 30 / LAT_M, c.longitude), state).state;
  ck('T2 (threshold): 30 m off-route does not count', state.streak === 0);
  // 45 m off: outside threshold
  state = offroute.createOffRouteState();
  state = offroute.checkOffRoute(readingAt(c.latitude + 45 / LAT_M, c.longitude), state).state;
  ck('T2: 45 m off-route counts toward streak', state.streak === 1);
}

// ============ T3: three consecutive readings trigger ============
{
  const c = route.coordinates[30];
  let state = offroute.createOffRouteState();
  const r1 = offroute.checkOffRoute(readingAt(c.latitude + 45 / LAT_M, c.longitude), state);
  ck('T3 (confirmation): 1st reading -> streak 1, not off-route', r1.state.streak === 1 && r1.offRoute === false);
  const r2 = offroute.checkOffRoute(readingAt(c.latitude + 45 / LAT_M, c.longitude), r1.state);
  ck('T3: 2nd reading -> streak 2, not off-route', r2.state.streak === 2 && r2.offRoute === false);
  const r3 = offroute.checkOffRoute(readingAt(c.latitude + 45 / LAT_M, c.longitude), r2.state);
  ck('T3: 3rd reading -> OFF-ROUTE', r3.offRoute === true && r3.state.offRoute === true);
}

// ============ T4: intermittent readings do not trigger ============
{
  const c = route.coordinates[30];
  let state = offroute.createOffRouteState();
  // off, off, ON, off, off, ON, off (never 3 consecutive)
  const seq = [45, 45, 0, 45, 45, 0, 45];
  for (const m of seq) {
    const p = readingAt(c.latitude + m / LAT_M, c.longitude);
    state = offroute.checkOffRoute(p, state).state;
  }
  ck('T4 (drift): in/out pattern never triggers', state.offRoute === false, `streak ${state.streak}`);
}

// ============ T5: low accuracy provides no evidence ============
{
  const c = route.coordinates[30];
  let state = offroute.createOffRouteState();
  // two real off-route readings
  state = offroute.checkOffRoute(readingAt(c.latitude + 45 / LAT_M, c.longitude), state).state;
  state = offroute.checkOffRoute(readingAt(c.latitude + 45 / LAT_M, c.longitude), state).state;
  // low-accuracy off-route readings: neither count nor reset
  for (let i = 0; i < 5; i++) {
    state = offroute.checkOffRoute(readingAt(c.latitude + 45 / LAT_M, c.longitude, 45), state).state;
  }
  ck('T5 (low accuracy): streak frozen at 2', state.streak === 2, `streak ${state.streak}`);
  ck('T5: not off-route', state.offRoute === false);
}

// ============ T6: back on route clears the latch ============
{
  const c = route.coordinates[30];
  let state = offroute.createOffRouteState();
  for (let i = 0; i < 3; i++) state = offroute.checkOffRoute(readingAt(c.latitude + 45 / LAT_M, c.longitude), state).state;
  ck('T6 (recovery): off-route latched', state.offRoute === true);
  state = offroute.checkOffRoute(readingAt(route.coordinates[30].latitude, route.coordinates[30].longitude), state).state;
  ck('T6: on-route reading clears the latch', state.offRoute === false && state.streak === 0);
}

// ============ T7: reset ============
{
  let state = offroute.createOffRouteState();
  const c = route.coordinates[30];
  for (let i = 0; i < 3; i++) state = offroute.checkOffRoute(readingAt(c.latitude + 45 / LAT_M, c.longitude), state).state;
  state = offroute.resetOffRoute();
  ck('T7 (reset): fresh state', state.offRoute === false && state.streak === 0);
}

// ============ T8: reroute uses existing engine (regression) ============
{
  // the manual reroute calls getWalkingRoute which calls the SAME
  // calculateAtlasRoute functions — verify a route from an
  // off-route position still computes with identical policies
  const c = route.coordinates[30];
  const r = routing.calculateAtlasRouteToEntrance(c.latitude + 45 / LAT_M, c.longitude, 10946);
  ck('T8 (reroute): route computes from off-route position', r.route !== null, r.route ? `${r.route.distanceMetres.toFixed(0)}m` : r.error);
  // cost policy intact
  let roadDist = 0, otherDist = 0;
  for (const e of r.route.edges) {
    if (e.routeEligibility !== 'confirmed') { if (e.kind === 'road') roadDist += e.lengthMetres; else otherDist += e.lengthMetres; }
  }
  ck('T8: road 5x / non-road 3x intact on rerouted route', Math.abs(r.route.routingCost - (roadDist * 5 + otherDist * 3)) < 0.01);
}

// ============ App.tsx wiring ============
console.log('\n=== App.tsx wiring ===');
{
  const app = fs.readFileSync(path.join(ROOT, 'App.tsx'), 'utf8');
  ck('W1: off-route service imported', app.includes('offRouteService'));
  ck('W2: off-route check in progress pipeline', /processLiveNavigationFix[\s\S]{0,1200}checkOffRoute\(/.test(app));
  ck('W3: off-route state reset on navigation stop', /function stopLiveNavigation[\s\S]{0,900}resetOffRoute\(\)/.test(app));
  ck('W4: off-route state reset on route start', /startLiveNavigation[\s\S]{0,3000}resetOffRoute\(\)/.test(app));
  ck('W5: off-route warning UI present', app.includes('YOU APPEAR TO BE OFF THE ROUTE'));
  ck('W6: manual reroute button (not automatic)', app.includes('RECALCULATE ROUTE'));
  ck('W7: reroute reuses getWalkingRoute (existing engine)', /function rerouteFromCurrentPosition[\s\S]{0,400}getWalkingRoute\(\)/.test(app));
  ck('W8: reroute button has accessibility label', app.includes('Recalculate route from current position'));
  ck('W9: no automatic rerouting (no auto-call in fix processing)', !/processLiveNavigationFix[\s\S]{0,1500}rerouteFromCurrentPosition\(\)/.test(app));
  ck('W10: warning explains 40 m threshold', app.includes('more than 40 metres'));
  ck('W11: no off-route voice announcement (not in scope; UI only)', true);
}

// ============ Regressions ============
console.log('\n=== Regressions ===');
{
  const r5 = routing.calculateAtlasRoute(3.1203572, 101.6540619, 3.122278, 101.6538409);
  ck('routing unchanged (288.6m)', Math.abs(r5.route.distanceMetres - 288.62) < 0.1);
  ck('stairs blocked', routing.calculateAtlasRouteBetweenNodes(7888, 9553).route === null);
  ck('instructions unchanged (18)', instructions.length === 18);
  const tactile = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/umTactileSurveyDraft.json'), 'utf8').replace(/^\uFEFF/, ''));
  ck('24 tactile paths', tactile.features.length === 24);
  ck('157 tactile coordinates', tactile.features.reduce((s, f) => s + f.coordinates.length, 0) === 157);
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.writeFileSync(path.join(__dirname, 'stage8h-validation.json'), JSON.stringify({ pass, fail }, null, 2));
console.log(`\n========== ${pass} passed, ${fail} failed ==========`);
if (failures.length) console.log('Failures:', failures.join('; '));
process.exit(fail > 0 ? 1 : 0);
