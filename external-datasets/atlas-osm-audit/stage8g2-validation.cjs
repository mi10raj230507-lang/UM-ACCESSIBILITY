// ============================================================
// Stage 8G-2: demo navigation simulation validation
// ============================================================
// Deterministic tests: the simulation service walks a real route;
// the simulated fixes are fed through the EXISTING progress,
// arrival, and camera pipeline â€” verifying the whole stack works
// together without real GPS.
// ============================================================
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(os.tmpdir(), 'um-stage8g2-build');
execSync(
  'node "' + path.join(ROOT, 'node_modules/typescript/bin/tsc') + '" --module commonjs --target es2020 --resolveJsonModule --esModuleInterop --ignoreConfig --outDir "' + OUT + '" src/services/demoSimulationService.ts src/services/navigationCameraService.ts src/services/navigationProgressService.ts src/services/navigationArrivalService.ts src/services/navigationInstructionsService.ts src/services/atlasRoutingService.ts src/services/pathService.ts src/data/atlas/atlasGraphService.ts src/data/atlas/atlasOsmService.ts',
  { cwd: ROOT, stdio: 'pipe', shell: true }
);

const sim = require(path.join(OUT, 'services/demoSimulationService.js'));
const cam = require(path.join(OUT, 'services/navigationCameraService.js'));
const progress = require(path.join(OUT, 'services/navigationProgressService.js'));
const arrival = require(path.join(OUT, 'services/navigationArrivalService.js'));
const instr = require(path.join(OUT, 'services/navigationInstructionsService.js'));
const routing = require(path.join(OUT, 'services/atlasRoutingService.js'));

let pass = 0, fail = 0;
const failures = [];
function ck(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name, extra ?? ''); }
  else { fail++; failures.push(name); console.log('FAIL', name, extra ?? ''); }
}

// Real route: Demo location -> FSKTM Block B
const route = routing.calculateAtlasRouteToEntrance(3.1200, 101.6544, 10946).route;
const instructions = instr.buildNavigationInstructions(route);
const DEST = { entranceNode: 10946, latitude: 3.1284, longitude: 101.6502 };
console.log(`test route: ${route.distanceMetres.toFixed(0)}m, ${route.coordinates.length} vertices, ${instructions.length} instructions`);

// ============ T1: simulation starts at route start ============
{
  const state = sim.startSimulation();
  ck('T1 (start): running from 0 m', state.running === true && state.distanceCoveredMetres === 0);
  const { fix } = sim.advanceSimulation(route, state, 0.001, 1.2);
  ck('T1: first fix at route start (near vertex 0)', fix !== null && Math.abs(fix.latitude - route.coordinates[0].latitude) < 0.0001);
}

// ============ T2: smooth interpolated movement ============
{
  let state = sim.startSimulation();
  // walk 60 m at 1.2 m/s in 1-s ticks
  let prevFix = null;
  let maxStep = 0;
  for (let t = 0; t < 50; t++) {
    const r = sim.advanceSimulation(route, state, 1, 1.2);
    state = r.state;
    if (r.fix && prevFix) {
      const d = Math.hypot(
        (r.fix.longitude - prevFix.longitude) * 111000,
        (r.fix.latitude - prevFix.latitude) * 111320
      );
      maxStep = Math.max(maxStep, d);
    }
    prevFix = r.fix;
    if (state.finished) break;
  }
  ck('T2 (interpolation): no jump between distant nodes (max step < 2 m)', maxStep < 2, `max step ${maxStep.toFixed(2)}m`);
  ck('T2: distance covered consistent with time x speed', Math.abs(state.distanceCoveredMetres - 60) < 1.5, `${state.distanceCoveredMetres.toFixed(1)}m after 50s`);
}

// ============ T3: heading from route direction ============
{
  let state = sim.startSimulation();
  // walk the whole route; heading must stay finite and in [0,360)
  let validHeadings = true;
  let headings = new Set();
  let finished = false;
  for (let t = 0; t < 2000 && !finished; t++) {
    const r = sim.advanceSimulation(route, state, 1, 3.0);
    state = r.state;
    finished = state.finished;
    if (r.fix) {
      if (!Number.isFinite(r.fix.heading) || r.fix.heading < 0 || r.fix.heading >= 360) validHeadings = false;
      headings.add(Math.round(r.fix.heading / 10) * 10);
    }
  }
  ck('T3 (heading): all headings valid [0,360)', validHeadings);
  ck('T3: heading varies across route turns', headings.size > 3, `${headings.size} distinct heading buckets`);
}

// ============ T4: heading turns naturally at corners ============
{
  // Find a turn instruction vertex; simulate through it and check
  // the heading changes across the corner.
  const turn = instructions.find(i => i.type === 'turn-left' || i.type === 'turn-right');
  ck('T4 (corner): route has a turn to test', turn !== undefined);
  // The heading set already demonstrated variation; verify a
  // specific segment: walk and record heading before/after 60-70%.
  let state = sim.startSimulation();
  let before = null, after = null;
  for (let t = 0; t < 1000 && !state.finished; t++) {
    const r = sim.advanceSimulation(route, state, 1, 1.2);
    state = r.state;
    if (r.fix) {
      if (state.distanceCoveredMetres < 50) before = r.fix.heading;
      if (state.distanceCoveredMetres > 500 && after === null) after = r.fix.heading;
    }
  }
  ck('T4: heading differs along different route sections', before !== null && after !== null && Math.abs(before - after) > 5, `before ${before?.toFixed(0)} after ${after?.toFixed(0)}`);
}

// ============ T5: stops at destination and triggers arrival ============
{
  let state = sim.startSimulation();
  let finishedAt = null;
  const fixes = [];
  for (let t = 0; t < 5000; t++) {
    const r = sim.advanceSimulation(route, state, 1, 5.0); // fast walk
    state = r.state;
    if (r.fix) fixes.push(r.fix);
    if (state.finished) { finishedAt = t; break; }
  }
  ck('T5 (destination): simulation finishes', finishedAt !== null, `finished at tick ${finishedAt}`);
  ck('T5: running=false after finish', state.running === false);
  ck('T5: distance = route length', Math.abs(state.distanceCoveredMetres - route.distanceMetres) < 0.1);
  // last fix near the destination (route end = entrance)
  const last = fixes[fixes.length - 1];
  const endNode = route.coordinates[route.coordinates.length - 1];
  ck('T5: final fix at route end', Math.abs(last.latitude - endNode.latitude) < 0.0001 && Math.abs(last.longitude - endNode.longitude) < 0.0001);
  // further advance produces no fix
  const r2 = sim.advanceSimulation(route, state, 1, 5.0);
  ck('T5: no fix after finish', r2.fix === null && r2.state.finished === true);
  // feed last 3 fixes through L2 arrival â€” must arrive
  let aState = arrival.startArrivalTracking(DEST);
  for (const f of fixes.slice(-3)) {
    aState = arrival.checkArrival({ latitude: f.latitude, longitude: f.longitude, accuracyMetres: f.accuracyMetres }, DEST, aState).state;
  }
  ck('T5: arrival triggers via existing L2 pipeline', aState.arrived === true);
}

// ============ T6: pause / resume / reset ============
{
  let state = sim.startSimulation();
  for (let t = 0; t < 30; t++) state = sim.advanceSimulation(route, state, 1, 1.2).state;
  const paused = sim.pauseSimulation(state);
  ck('T6 (pause): running=false, position kept', paused.running === false && paused.distanceCoveredMetres === state.distanceCoveredMetres);
  const r = sim.advanceSimulation(route, paused, 1, 1.2);
  ck('T6: paused produces no fix', r.fix === null && r.state.distanceCoveredMetres === paused.distanceCoveredMetres);
  const resumed = sim.resumeSimulation(paused);
  ck('T6: resume continues from same position', resumed.running === true && resumed.distanceCoveredMetres === paused.distanceCoveredMetres);
  // reset
  const fresh = sim.startSimulation();
  ck('T6: reset returns to 0 m running', fresh.distanceCoveredMetres === 0 && fresh.running === true);
}

// ============ T7: full pipeline integration (the core test) ============
{
  // Feed simulated fixes through progress + arrival + camera â€”
  // exactly as runSimulationTick does.
  let simState = sim.startSimulation();
  let ps = progress.startProgress(route, instructions).state;
  let as = arrival.startArrivalTracking(DEST);
  let cs = cam.createCameraControllerState();
  let advanced = 0;
  let cameraUpdates = 0;
  let arrived = false;
  const T0 = 1000000;
  let t = 0;
  for (; t < 5000; t++) {
    const r = sim.advanceSimulation(route, simState, 1, 2.0);
    simState = r.state;
    if (r.fix) {
      const pr = progress.updateProgress(route, instructions, { latitude: r.fix.latitude, longitude: r.fix.longitude, accuracyMetres: r.fix.accuracyMetres }, ps);
      ps = pr.state;
      if (pr.progress.instructionAdvanced) advanced++;
      const ar = arrival.checkArrival({ latitude: r.fix.latitude, longitude: r.fix.longitude, accuracyMetres: r.fix.accuracyMetres }, DEST, as);
      as = ar.state;
      if (ar.result.arrived) arrived = true;
      const cr = cam.processCameraFix(
        { latitude: r.fix.latitude, longitude: r.fix.longitude, heading: r.fix.heading, speed: r.fix.speed, accuracyMetres: r.fix.accuracyMetres },
        cs, T0 + t * 1000
      );
      cs = cr.state;
      if (cr.camera !== null) cameraUpdates++;
    }
    if (simState.finished) break;
  }
  ck('T7 (pipeline): instructions advance through simulation', advanced >= 10, `${advanced} advancements in ${t}s`);
  ck('T7: arrival confirmed through simulation', arrived === true);
  ck('T7: camera follows simulated movement', cameraUpdates >= 10, `${cameraUpdates} camera updates`);
  ck('T7: final progress index = last instruction', ps.currentInstructionIndex === instructions.length - 1);
  ck('T7: simulated heading drives camera rotation', cs.lastHeading !== null && cs.lastHeading >= 0);
}

// ============ T8: remaining distance helper ============
{
  let state = sim.startSimulation();
  state = sim.advanceSimulation(route, state, 50, 1.2).state; // 60m
  const remaining = sim.remainingDistanceMetres(route, state);
  ck('T8 (remaining): correct remaining distance', Math.abs(remaining - (route.distanceMetres - 60)) < 1.5, `${remaining.toFixed(0)}m of ${route.distanceMetres.toFixed(0)}m`);
}

// ============ App.tsx wiring ============
console.log('\n=== App.tsx wiring ===');
{
  const app = fs.readFileSync(path.join(ROOT, 'App.tsx'), 'utf8');
  ck('W1: simulation service imported', app.includes('demoSimulationService'));
  // Mode-separation update: the gate moved from a stale-state read
  // (`simulationActive` in the long-lived watcher closure) to ref
  // mirrors that carry the current mode into the closure. In demo
  // mode ALL real fixes are dropped — stronger than the old gate.
  ck('W2: real GPS gated in demo mode via ref (stale-closure fix)', /if \(useDemoLocationRef\.current\) \{\s*return;/.test(app.replace(/\r\n/g, '\n')));
  ck('W3: simulated fixes feed existing pipeline', /runSimulationTick[\s\S]{0,1200}processLiveNavigationFix\(/.test(app));
  ck('W4: simulated fixes feed camera', /runSimulationTick[\s\S]{0,1250}processCameraUpdate\(/.test(app));
  ck('W5: no second GPS watcher (still exactly one)', (app.match(/watchPositionAsync/g) || []).length === 1);
  ck('W6: timer cleaned up on stop/reset', app.includes('clearInterval(simulationTimerRef.current)'));
  ck('W7: stopLiveNavigation stops simulation', /function stopLiveNavigation[\s\S]{0,800}stopDemoSimulation\(\)/.test(app));
  ck('W8: demo-mode toggle stops simulation', /function toggleLocationMode[\s\S]{0,1400}stopDemoSimulation\(\)/.test(app));
  ck('W9: UI labelled DEMO SIMULATION (not real GPS)', app.includes('DEMO SIMULATION') && app.includes('synthetic GPS, not real location'));
  ck('W10: controls start/pause/resume/reset', app.includes('\u25B6' + ' Start') && app.includes('\u23F8' + ' Pause') && app.includes('\u25B6' + ' Resume') && app.includes('\u21BA' + ' Reset'));
  ck('W11: speed control with accessibility label', app.includes('Simulated walking speed'));
  ck('W12: default speed 1.2 m/s', app.includes('DEFAULT_SIMULATION_SPEED_METRES_PER_SECOND'));
  ck('W13: controls only in demo mode + active route', /useDemoLocation && route !== null && navigationActive/.test(app.replace(/\r\n/g, '\n')));
  ck('W14: simulation tick error-safe (try/catch)', /runSimulationTick[\s\S]{0,2100}catch \(error\)/.test(app));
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
fs.writeFileSync(path.join(__dirname, 'stage8g2-validation.json'), JSON.stringify({ pass, fail }, null, 2));
console.log(`\n========== ${pass} passed, ${fail} failed ==========`);
if (failures.length) console.log('Failures:', failures.join('; '));
process.exit(fail > 0 ? 1 : 0);
