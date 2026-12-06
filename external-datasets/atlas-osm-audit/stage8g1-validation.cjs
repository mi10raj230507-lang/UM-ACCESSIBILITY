// ============================================================
// Stage 8G-1: navigation camera validation
// ============================================================
// Deterministic tests of the camera controller logic (compiled
// actual service) + App.tsx wiring assertions.
// ============================================================
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.resolve(__dirname, '..', '..');
// Compile in a space-free temp dir (tsc glob issue with spaces).
const OUT = path.join(os.tmpdir(), 'um-stage8g1-build');
execSync(
  'node "' + path.join(ROOT, 'node_modules/typescript/bin/tsc') + '" --module commonjs --target es2020 --resolveJsonModule --esModuleInterop --ignoreConfig --outDir "' + OUT + '" src/services/navigationCameraService.ts src/services/navigationProgressService.ts src/services/navigationArrivalService.ts src/services/navigationInstructionsService.ts src/services/atlasRoutingService.ts src/services/pathService.ts src/data/atlas/atlasGraphService.ts src/data/atlas/atlasOsmService.ts',
  { cwd: ROOT, stdio: 'pipe', shell: true }
);

const cam = require(path.join(OUT, 'services/navigationCameraService.js'));
const routing = require(path.join(OUT, 'services/atlasRoutingService.js'));
const instr = require(path.join(OUT, 'services/navigationInstructionsService.js'));
const progress = require(path.join(OUT, 'services/navigationProgressService.js'));
const arrival = require(path.join(OUT, 'services/navigationArrivalService.js'));

let pass = 0, fail = 0;
const failures = [];
function ck(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name, extra ?? ''); }
  else { fail++; failures.push(name); console.log('FAIL', name, extra ?? ''); }
}

const T0 = 1000000; // fake epoch base
function fix(lat, lon, heading, speed, accuracy = 5) {
  return { latitude: lat, longitude: lon, heading, speed, accuracyMetres: accuracy };
}

// ============ T1: START switches to tilted navigation mode ============
{
  const state = cam.createCameraControllerState();
  const { camera, state: s2 } = cam.resumeFollowing(state, fix(3.12, 101.654, 45, 1.2));
  ck('T1 (start): camera target produced', camera !== null);
  ck('T1: pitch 55 (tilted)', camera.pitch === 55);
  ck('T1: zoom 18 (pedestrian)', camera.zoom === 18);
  ck('T1: heading faces travel direction', camera.heading === 45);
  // centre biased ahead (north-east for heading 45)
  ck('T1: centre ahead of user (route visible ahead)', camera.center.latitude > 3.12 && camera.center.longitude > 101.654, `centre ${camera.center.latitude.toFixed(5)},${camera.center.longitude.toFixed(5)}`);
  ck('T1: following enabled', s2.following === true);
}

// ============ T2: camera follows GPS movement ============
{
  let state = cam.createCameraControllerState();
  const r0 = cam.processCameraFix(fix(3.12, 101.654, 90, 1.2), state, T0);
  state = r0.state;
  ck('T2 (follow): first fix produces camera', r0.camera !== null);
  // walk east 20 m (~0.00018 deg lon)
  const r1 = cam.processCameraFix(fix(3.12, 101.6542, 90, 1.2), state, T0 + 1000);
  ck('T2: movement produces new camera (follows user)', r1.camera !== null);
  ck('T2: new centre moved east', r1.camera.center.longitude > r0.camera.center.longitude);
}

// ============ T3: heading changes rotate smoothly ============
{
  let state = cam.createCameraControllerState();
  state = cam.processCameraFix(fix(3.12, 101.654, 90, 1.2), state, T0).state;
  const r = cam.processCameraFix(fix(3.12, 101.6542, 135, 1.2), state, T0 + 1000);
  ck('T3 (rotation): heading change produces update', r.camera !== null);
  ck('T3: camera heading follows new heading', r.camera.heading === 135);
}

// ============ T4: stationary readings don't rotate randomly ============
{
  let state = cam.createCameraControllerState();
  state = cam.processCameraFix(fix(3.12, 101.654, 90, 1.5), state, T0).state;
  // stationary (speed 0) with wildly spinning heading
  for (let i = 0; i < 5; i++) {
    state = cam.processCameraFix(fix(3.12, 101.654, (i * 71) % 360, 0.0), state, T0 + 1000 * (i + 1)).state;
  }
  ck('T4 (stationary): unreliable headings never rotate camera', state.lastHeading === 90, `lastHeading ${state.lastHeading}`);
}

// ============ T5: unreliable heading doesn't destabilise ============
{
  let state = cam.createCameraControllerState();
  state = cam.processCameraFix(fix(3.12, 101.654, 90, 1.2), state, T0).state;
  // invalid heading values (NaN, negative, >= 360)
  state = cam.processCameraFix(fix(3.12, 101.6542, NaN, 1.2), state, T0 + 1000).state;
  state = cam.processCameraFix(fix(3.12, 101.6544, -20, 1.2), state, T0 + 2000).state;
  state = cam.processCameraFix(fix(3.12, 101.6546, 400, 1.2), state, T0 + 3000).state;
  ck('T5 (unreliable heading): last reliable heading preserved', state.lastHeading === 90, `lastHeading ${state.lastHeading}`);
  // isHeadingReliable unit checks
  ck('T5: NaN heading rejected', cam.isHeadingReliable({ latitude: 0, longitude: 0, heading: NaN }) === false);
  ck('T5: negative heading rejected', cam.isHeadingReliable({ latitude: 0, longitude: 0, heading: -5 }) === false);
  ck('T5: heading >= 360 rejected', cam.isHeadingReliable({ latitude: 0, longitude: 0, heading: 400 }) === false);
  ck('T5: stationary speed rejected', cam.isHeadingReliable({ latitude: 0, longitude: 0, heading: 90, speed: 0.2 }) === false);
  ck('T5: valid heading accepted', cam.isHeadingReliable({ latitude: 0, longitude: 0, heading: 90, speed: 1.2 }) === true);
  ck('T5: heading without speed accepted', cam.isHeadingReliable({ latitude: 0, longitude: 0, heading: 90 }) === true);
}

// ============ T6: manual movement + recenter ============
{
  let state = cam.createCameraControllerState();
  state = cam.processCameraFix(fix(3.12, 101.654, 90, 1.2), state, T0).state;
  // user drags map: following suspends
  state = cam.suspendFollowing(state);
  const r = cam.processCameraFix(fix(3.12, 101.6542, 90, 1.2), state, T0 + 5000);
  ck('T6 (manual): suspended following produces no camera', r.camera === null && r.reason === 'manual-follow-suspended');
  // recenter: resumes with immediate update
  const rec = cam.resumeFollowing(state, fix(3.12, 101.6544, 90, 1.2));
  ck('T6: recenter produces camera immediately', rec.camera !== null && rec.state.following === true);
  ck('T6: recenter centre at user position (lookahead)', rec.camera.center.latitude > 0);
  // after recenter, following continues
  const r2 = cam.processCameraFix(fix(3.12, 101.6546, 90, 1.2), rec.state, T0 + 6000);
  ck('T6: following resumed after recenter', r2.camera !== null);
}

// ============ T7: STOP restores normal overview ============
{
  const route = routing.calculateAtlasRouteToEntrance(3.12, 101.6544, 10946).route;
  const overview = cam.overviewCamera({ latitude: 3.12, longitude: 101.6544 }, route.coordinates);
  ck('T7 (stop): overview is untilted', overview.pitch === 0);
  ck('T7: overview zoom moderate', overview.zoom === 16);
  ck('T7: overview heading north', overview.heading === 0);
  // no route case
  const o2 = cam.overviewCamera({ latitude: 3.12, longitude: 101.6544 }, []);
  ck('T7: empty route falls back to centre', o2.center.latitude === 3.12);
}

// ============ T8: throttling / minimal movement ============
{
  let state = cam.createCameraControllerState();
  state = cam.processCameraFix(fix(3.12, 101.654, 90, 1.2), state, T0).state;
  // same position, tiny time gap: throttled
  const r1 = cam.processCameraFix(fix(3.12, 101.654, 90, 1.2), state, T0 + 200);
  ck('T8 (throttle): near-identical fix throttled', r1.camera === null);
  // same position, long gap but no movement and no heading change: no-change
  const r2 = cam.processCameraFix(fix(3.12, 101.654, 90, 1.2), state, T0 + 5000);
  ck('T8: stationary + no heading change -> no update', r2.camera === null && (r2.reason === 'no-change' || r2.reason === 'throttled-movement'));
}

// ============ Camera doesn't interfere with progress/arrival (regression) ============
{
  const route = routing.calculateAtlasRouteToEntrance(3.12, 101.6544, 10946).route;
  const instructions = instr.buildNavigationInstructions(route);
  // run progress AND camera on the same fixes â€” both must work
  let ps = progress.startProgress(route, instructions).state;
  let cs = cam.createCameraControllerState();
  const coords = route.coordinates;
  let advanced = 0;
  let cameraUpdates = 0;
  for (let v = 0; v <= coords.length; v++) {
    const idx = Math.min(v, coords.length - 1);
    const pr = progress.updateProgress(route, instructions, { latitude: coords[idx].latitude, longitude: coords[idx].longitude, accuracyMetres: 5 }, ps);
    ps = pr.state;
    if (pr.progress.instructionAdvanced) advanced++;
    const cr = cam.processCameraFix(
      { latitude: coords[idx].latitude, longitude: coords[idx].longitude, heading: 90, speed: 1.2, accuracyMetres: 5 },
      cs, T0 + v * 3000
    );
    cs = cr.state;
    if (cr.camera !== null) cameraUpdates++;
  }
  ck('T-INTERFERENCE: progress advances normally with camera active', advanced >= 10, `${advanced} advancements`);
  ck('T-INTERFERENCE: camera updates alongside progress', cameraUpdates >= 10, `${cameraUpdates} camera updates`);
  ck('T-INTERFERENCE: final progress index reached', ps.currentInstructionIndex === instructions.length - 1);
}

// ============ App.tsx wiring ============
console.log('\n=== App.tsx wiring ===');
{
  const app = fs.readFileSync(path.join(ROOT, 'App.tsx'), 'utf8');
  ck('W1: camera service imported', app.includes('navigationCameraService'));
  ck('W2: navigation camera mode state', app.includes('navigationCameraMode'));
  ck('W3: enterNavigationCamera on route start', /startLiveNavigation[\s\S]{0,2000}enterNavigationCamera\(/.test(app));
  ck('W4: exitNavigationCamera on stop', /function stopLiveNavigation[\s\S]{0,600}exitNavigationCamera\(\)/.test(app));
  ck('W5: camera updates from SAME GPS watcher', /processCameraUpdateRef\.current\(\{[\s\S]{0,250}newLocation\.coords\.latitude/.test(app));
  ck('W6: single watchPositionAsync (no duplicate)', (app.match(/watchPositionAsync/g) || []).length === 1);
  ck('W7: recenter button with accessibility label', app.includes('Recenter navigation camera on my location'));
  ck('W8: recenter only in camera mode', /navigationCameraMode && \([\s\S]{0,200}recenterButton/.test(app.replace(/\r\n/g, '\n')));
  ck('W9: manual drag suspends following (onPanDrag)', app.includes('onPanDrag={onMapPanDuringNavigation}'));
  ck('W10: animateCamera used with gentle duration', app.includes('animateCamera(camera, { duration: 600 })'));
  ck('W11: exitNavigationCamera frames route on stop', /exitNavigationCamera[\s\S]{0,600}fitToCoordinates/.test(app));
  ck('W12: destination change resets camera (via stopLiveNavigation)', /selectDestination[\s\S]{0,700}stopLiveNavigation\(\)/.test(app));
  ck('W13: tactile route resets camera (via stopLiveNavigation)', /getRouteToNearestTactile[\s\S]{0,900}stopLiveNavigation\(\)/.test(app));
  ck('W14: panel close resets camera', /closeInformationPanel[\s\S]{0,500}stopLiveNavigation\(\)/.test(app));
  ck('W15: map styling preserved (grey/BLUE route)', app.includes("'#9E9E9E'") && app.includes('strokeColor="#1976D2"'));
  ck('W16: camera fix try/catch (GPS errors never crash)', /try \{[\s\S]{0,400}processLiveNavigationFix/.test(app));
  ck('W17: no building extrusion claims', !app.includes('building extrusion') && !app.includes('3D buildings'));
}

// ============ Regressions: L1/L2/voice services untouched ============
console.log('\n=== Regressions ===');
{
  const r5 = routing.calculateAtlasRoute(3.1203572, 101.6540619, 3.122278, 101.6538409);
  ck('routing unchanged (288.6m)', Math.abs(r5.route.distanceMetres - 288.62) < 0.1);
  ck('stairs blocked', routing.calculateAtlasRouteBetweenNodes(7888, 9553).route === null);
  const fsktm = routing.calculateAtlasRouteToEntrance(3.12, 101.6544, 10946);
  ck('instructions unchanged (18)', instr.buildNavigationInstructions(fsktm.route).length === 18);
  // L1 thresholds unchanged: poor accuracy never advances
  let ps = progress.startProgress(fsktm.route, instr.buildNavigationInstructions(fsktm.route)).state;
  for (let v = 0; v < 30; v++) ps = progress.updateProgress(fsktm.route, instr.buildNavigationInstructions(fsktm.route), { latitude: fsktm.route.coordinates[v].latitude, longitude: fsktm.route.coordinates[v].longitude, accuracyMetres: 45 }, ps).state;
  ck('L1 poor accuracy still blocks advancement', ps.currentInstructionIndex === 0);
  // L2 unchanged: 3 consecutive readings
  const aState = arrival.startArrivalTracking({ entranceNode: 10946, latitude: 3.1284, longitude: 101.6502 });
  let a = arrival.checkArrival({ latitude: 3.1284, longitude: 101.6502, accuracyMetres: 5 }, { entranceNode: 10946, latitude: 3.1284, longitude: 101.6502 }, aState);
  ck('L2 single reading does not arrive', a.result.arrived === false);
  const tactile = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/umTactileSurveyDraft.json'), 'utf8').replace(/^\uFEFF/, ''));
  ck('24 tactile paths', tactile.features.length === 24);
  ck('157 tactile coordinates', tactile.features.reduce((s, f) => s + f.coordinates.length, 0) === 157);
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.writeFileSync(path.join(__dirname, 'stage8g1-validation.json'), JSON.stringify({ pass, fail }, null, 2));
console.log(`\n========== ${pass} passed, ${fail} failed ==========`);
if (failures.length) console.log('Failures:', failures.join('; '));
process.exit(fail > 0 ? 1 : 0);
