#!/usr/bin/env node
/**
 * Stage 8I: Live Navigation Position Marker validation.
 *
 * Tests:
 *  Part 1 — navigationMarkerService unit tests (pure logic):
 *    - Marker position follows fixes exactly.
 *    - Rotation uses the camera controller's authoritative
 *      lastHeading (NOT the raw fix heading).
 *    - Unreliable/absent heading keeps the last applied rotation.
 *    - Anti-jitter: sub-threshold heading changes do not rotate.
 *    - clearNavigationMarker hides the marker.
 *  Part 2 — App.tsx wiring (static):
 *    - Marker rendered only when navigationActive && marker set.
 *    - Marker fed from both GPS watcher and simulation tick.
 *    - Marker update ordered AFTER camera update (heading policy).
 *    - Marker cleared on stopLiveNavigation.
 *    - Marker seeded at navigation start.
 *    - Start pin hidden during navigation; showsUserLocation
 *      suppressed during navigation.
 *    - Latest-ref pattern applied to watcher-called handlers
 *      (fixes the stale-closure bug discovered this stage).
 *    - No new GPS watchers / simulation timers.
 *    - Accessibility label present.
 *  Part 3 — lifecycle simulation (marker states through a full
 *    navigation session, both modes, mode switch, stop).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const APP = fs.readFileSync(path.join(ROOT, 'App.tsx'), 'utf8');

let pass = 0, fail = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) pass++;
  else { fail++; failures.push(name + (detail ? ' :: ' + detail : '')); }
}
function eq(name, a, b) { ok(name, a === b, `got ${JSON.stringify(a)} expected ${JSON.stringify(b)}`); }

/* ------------------------------------------------------------------ */
/* Compile services                                                    */
/* ------------------------------------------------------------------ */
const OUT = path.join(os.tmpdir(), 'um-stage8i-build');
fs.rmSync(OUT, { recursive: true, force: true });
const services = [
  'src/services/navigationMarkerService.ts',
  'src/services/navigationCameraService.ts',
  'src/services/demoSimulationService.ts',
  'src/services/navigationProgressService.ts',
  'src/services/navigationArrivalService.ts',
  'src/services/navigationInstructionsService.ts',
  'src/services/atlasRoutingService.ts',
  'src/services/pathService.ts',
  'src/data/atlas/atlasGraphService.ts',
  'src/data/atlas/atlasOsmService.ts',
].map(s => path.join(ROOT, s));
execSync(
  'node "' + path.join(ROOT, 'node_modules/typescript/bin/tsc') +
  '" --module commonjs --target es2020 --esModuleInterop --skipLibCheck --ignoreConfig --outDir "' + OUT + '" ' +
  services.map(s => '"' + s + '"').join(' '),
  { cwd: ROOT, stdio: 'pipe', shell: true }
);
const markerSvc = require(path.join(OUT, 'services', 'navigationMarkerService.js'));
const cameraSvc = require(path.join(OUT, 'services', 'navigationCameraService.js'));
const simSvc = require(path.join(OUT, 'services', 'demoSimulationService.js'));

const {
  updateNavigationMarker,
  markerRotationDegrees,
  clearNavigationMarker,
  MARKER_HEADING_CHANGE_DEGREES,
} = markerSvc;
const { createCameraControllerState, processCameraFix } = cameraSvc;

console.log('=== Part 1: navigationMarkerService units ===');

// Position follows fixes exactly.
{
  let cam = createCameraControllerState();
  let m = null;
  m = updateNavigationMarker({ latitude: 3.1, longitude: 101.6 }, cam, m);
  eq('P1 position stored verbatim (lat)', m.latitude, 3.1);
  eq('P2 position stored verbatim (lon)', m.longitude, 101.6);
  m = updateNavigationMarker({ latitude: 3.1005, longitude: 101.6008 }, cam, m);
  eq('P3 marker MOVES on every fix', m.latitude, 3.1005);
  eq('P4 marker always returns a state (never drops)', typeof m.latitude, 'number');
}

// Rotation: comes from camera controller lastHeading.
{
  // Feed a reliable heading fix through the CAMERA first — its
  // controller then holds lastHeading = 90.
  let cam = createCameraControllerState();
  const res = processCameraFix(
    { latitude: 3.1, longitude: 101.6, heading: 90, speed: 1.5 },
    cam, 1000
  );
  cam = res.state;
  eq('P5 camera accepted the heading', cam.lastHeading, 90);
  let m = updateNavigationMarker({ latitude: 3.1, longitude: 101.6 }, cam, null);
  eq('P6 marker rotation from camera lastHeading', markerRotationDegrees(m), 90);
}

// Unreliable heading → marker keeps last rotation (via camera).
{
  let cam = createCameraControllerState();
  cam = processCameraFix({ latitude: 3.1, longitude: 101.6, heading: 45, speed: 1.5 }, cam, 1000).state;
  let m = updateNavigationMarker({ latitude: 3.1, longitude: 101.6 }, cam, null);
  eq('P7 initial rotation 45', markerRotationDegrees(m), 45);
  // Stationary fix: camera rejects the heading, preserves 45.
  cam = processCameraFix({ latitude: 3.1005, longitude: 101.6, heading: 300, speed: 0.2 }, cam, 2000).state;
  eq('P8 camera preserved heading when stationary', cam.lastHeading, 45);
  m = updateNavigationMarker({ latitude: 3.1005, longitude: 101.6 }, cam, m);
  eq('P9 marker rotation unchanged with unreliable heading', markerRotationDegrees(m), 45);
}

// Anti-jitter: small heading change doesn't visually rotate.
{
  let cam = createCameraControllerState();
  cam = processCameraFix({ latitude: 3.1, longitude: 101.6, heading: 40, speed: 1.4 }, cam, 1000).state;
  let m = updateNavigationMarker({ latitude: 3.1, longitude: 101.6 }, cam, null);
  eq('P10 rotation starts at 40', markerRotationDegrees(m), 40);
  cam = processCameraFix({ latitude: 3.1005, longitude: 101.6, heading: 42, speed: 1.4 }, cam, 5000).state;
  m = updateNavigationMarker({ latitude: 3.1005, longitude: 101.6 }, cam, m);
  eq('P11 sub-threshold change keeps presentation heading', markerRotationDegrees(m), 40);
  ok('P12 marker state tracks true heading value', m.heading === 42,
    `state heading ${m.heading}`);
}

// Material heading change rotates.
{
  let cam = createCameraControllerState();
  cam = processCameraFix({ latitude: 3.1, longitude: 101.6, heading: 10, speed: 1.4 }, cam, 1000).state;
  let m = updateNavigationMarker({ latitude: 3.1, longitude: 101.6 }, cam, null);
  cam = processCameraFix({ latitude: 3.1008, longitude: 101.6008, heading: 100, speed: 1.4 }, cam, 5000).state;
  m = updateNavigationMarker({ latitude: 3.1008, longitude: 101.6008 }, cam, m);
  eq('P13 material change rotates marker', markerRotationDegrees(m), 100);
}

// No heading ever → no rotation applied (graceful).
{
  const cam = createCameraControllerState(); // lastHeading null
  const m = updateNavigationMarker({ latitude: 3.1, longitude: 101.6 }, cam, null);
  eq('P14 no heading → rotation undefined', markerRotationDegrees(m), undefined);
}

// 360 wrap normalisation.
{
  let cam = createCameraControllerState();
  cam = processCameraFix({ latitude: 3.1, longitude: 101.6, heading: 359, speed: 1.4 }, cam, 1000).state;
  let m = updateNavigationMarker({ latitude: 3.1, longitude: 101.6 }, cam, null);
  eq('P15 rotation normalised into [0,360)', markerRotationDegrees(m), 359);
}

// Clear.
{
  eq('P16 clearNavigationMarker returns null', clearNavigationMarker(), null);
}

// Threshold constant sanity.
{
  ok('P17 anti-jitter threshold below camera threshold',
    MARKER_HEADING_CHANGE_DEGREES === 3);
}

/* ------------------------------------------------------------------ */
/* Part 2: App.tsx wiring                                              */
/* ------------------------------------------------------------------ */
console.log('=== Part 2: App.tsx wiring ===');

ok('W1 marker service imported',
  /navigationMarkerService/.test(APP));
ok('W2 marker rendered only during active navigation',
  /\{navigationActive && navigationMarker !== null && \(\s*<Marker/.test(APP.replace(/\r\n/g, '\n')));
ok('W3 marker uses flat + rotation (map-space, no double rotation)',
  /<Marker[\s\S]{0,600}flat[\s\S]{0,200}rotation=\{markerRotationDegrees\(navigationMarker\)\}/.test(APP.replace(/\r\n/g, '\n')));
ok('W4 marker zIndex above route polyline (route zIndex 5)',
  /<Marker[\s\S]{0,700}zIndex=\{10\}/.test(APP.replace(/\r\n/g, '\n')));
ok('W5 marker centred via anchor 0.5/0.5',
  /anchor=\{\{ x: 0\.5, y: 0\.5 \}\}/.test(APP));
ok('W6 tracksViewChanges false (perf: no unnecessary re-render)',
  /<Marker[\s\S]{0,800}tracksViewChanges=\{false\}/.test(APP.replace(/\r\n/g, '\n')));
ok('W7 accessibility label "Your current walking location"',
  APP.includes('Your current walking location'));
ok('W8 marker update ordered AFTER camera update in GPS watcher',
  (() => {
    const w = /processCameraUpdateRef\.current\(\{[\s\S]*?\}\);[\s\S]*?updateNavigationMarkerFromFixRef\.current\(/.exec(APP);
    return !!w;
  })());
ok('W9 marker fed from simulation tick too',
  /updateNavigationMarkerFromFix\(\{\s*latitude: fix\.latitude/.test(APP.replace(/\r\n/g, '\n')));
ok('W10 marker cleared in stopLiveNavigation',
  /function stopLiveNavigation[\s\S]{0,1600}navigationMarkerRef\.current = clearNavigationMarker\(\)/.test(APP));
ok('W11 marker seeded at navigation start',
  /startLiveNavigation[\s\S]{0,2000}updateNavigationMarker\(\s*activeCoordinates/.test(APP));
ok('W12 start pin hidden during navigation',
  /route && activeCoordinates && !navigationActive && \(\s*<Marker/.test(APP.replace(/\r\n/g, '\n')));
ok('W13 platform blue dot suppressed during navigation',
  /showsUserLocation=\{permission && !useDemoLocation && !navigationActive\}/.test(APP));
ok('W14 puck style: blue circle, white border',
  /navigationMarkerPuck[\s\S]*?backgroundColor: '#1976D2'[\s\S]*?borderColor: '#FFFFFF'/.test(APP));
// Arrow orientation (bug fix): a CSS/border triangle points IN
// the direction its named border narrows towards. An arrow drawn
// from the BOTTOM border (white borderBottomColor) points UP
// (north at 0°); a TOP border arrow points DOWN — the original
// bug. Assert the up-pointing convention directly.
{
  const arrow = /navigationMarkerArrow: \{[\s\S]*?\},/.exec(APP);
  ok('W14a arrow style block found', !!arrow);
  if (arrow) {
    ok('W14b arrow drawn from bottom border (points UP at 0°)',
      /borderBottomColor: '#FFFFFF'/.test(arrow[0]) &&
      /borderBottomWidth: 10/.test(arrow[0]));
    ok('W14c arrow top border transparent (not the down-pointing form)',
      /borderTopColor: 'transparent'/.test(arrow[0]) &&
      !/borderTopColor: '#FFFFFF'/.test(arrow[0]));
    ok('W14d arrow symmetric side borders (centred chevron)',
      /borderRightWidth: 7/.test(arrow[0]) &&
      /borderLeftWidth: 7/.test(arrow[0]));
  }
}
ok('W15 exactly one GPS watcher still',
  (APP.match(/watchPositionAsync/g) || []).length === 1);
ok('W16 exactly one simulation timer mechanism',
  (APP.match(/setInterval\(runSimulationTick/g) || []).length === 2); // start + resume share one function
ok('W17 latest-ref pattern for watcher-called handlers',
  /processLiveNavigationFixRef\.current\(/.test(APP) &&
  /processCameraUpdateRef\.current\(/.test(APP) &&
  /updateNavigationMarkerFromFixRef\.current\(/.test(APP));
ok('W18 refs resynced on every render',
  /useEffect\(\(\) => \{\s*processLiveNavigationFixRef\.current = processLiveNavigationFix;/.test(APP.replace(/\r\n/g, '\n')));
ok('W19 marker update gated on navigationActive',
  /updateNavigationMarkerFromFix\([\s\S]*?\) \{\s*if \(!navigationActive\) \{\s*return;/.test(APP.replace(/\r\n/g, '\n')));

/* ------------------------------------------------------------------ */
/* Part 3: lifecycle simulation                                        */
/* ------------------------------------------------------------------ */
console.log('=== Part 3: lifecycle simulation ===');

// Mirror of App.tsx marker lifecycle across a navigation session.
function makeMarkerLifecycle() {
  const h = {
    navigationActive: false,
    marker: null,
    markerRef: null,
    camera: createCameraControllerState(),
    mode: 'live',
    markerUpdates: 0,
  };
  h.startNavigation = function (coords) {
    this.navigationActive = true;
    this.camera = createCameraControllerState();
    if (coords) {
      this.markerRef = updateNavigationMarker(coords, this.camera, null);
      this.marker = this.markerRef;
    }
  };
  h.fix = function (fix) {
    // camera first (App.tsx ordering)
    this.camera = processCameraFix(fix, this.camera, Date.now()).state;
    if (!this.navigationActive) return; // marker gate
    this.markerRef = updateNavigationMarker(fix, this.camera, this.markerRef);
    this.marker = this.markerRef;
    this.markerUpdates++;
  };
  h.stop = function () {
    this.navigationActive = false;
    this.markerRef = clearNavigationMarker();
    this.marker = null;
  };
  h.switchMode = function () { this.mode = this.mode === 'live' ? 'demo' : 'live'; };
  return h;
}

// Full session in LIVE mode: marker follows GPS, rotates reliably.
{
  const h = makeMarkerLifecycle();
  h.startNavigation({ latitude: 3.1, longitude: 101.6 });
  ok('L1 marker seeded at navigation start', h.marker !== null);
  eq('L2 seeded position', h.marker.latitude, 3.1);
  eq('L3 seeded rotation undefined (no heading yet)', markerRotationDegrees(h.marker), undefined);
  h.fix({ latitude: 3.1005, longitude: 101.6005, heading: 70, speed: 1.4 });
  eq('L4 marker moved with GPS fix', h.marker.latitude, 3.1005);
  eq('L5 marker rotated from reliable heading', markerRotationDegrees(h.marker), 70);
  h.fix({ latitude: 3.1005, longitude: 101.6005, heading: 72, speed: 0.2 }); // stationary
  eq('L6 unreliable heading keeps rotation', markerRotationDegrees(h.marker), 70);
  h.stop();
  eq('L7 marker cleared on stop', h.marker, null);
  h.fix({ latitude: 3.2, longitude: 101.7, heading: 10, speed: 1.4 });
  eq('L8 fixes after stop do not resurrect marker', h.marker, null);
  eq('L9 marker gate blocked the update', h.markerUpdates, 2);
}

// DEMO mode session: marker follows simulated fixes.
{
  const route = {
    distanceMetres: 90,
    edges: [{ lengthMetres: 30 }, { lengthMetres: 30 }, { lengthMetres: 30 }],
    coordinates: [
      { latitude: 3.1200, longitude: 101.6500 },
      { latitude: 3.1205, longitude: 101.6502 },
      { latitude: 3.1210, longitude: 101.6504 },
      { latitude: 3.1215, longitude: 101.6506 },
    ],
  };
  const h = makeMarkerLifecycle();
  h.switchMode(); // demo
  h.startNavigation({ latitude: 3.1200, longitude: 101.6500 });
  eq('M1 demo marker seeded', h.marker.latitude, 3.1200);
  let sim = simSvc.startSimulation();
  for (let i = 0; i < 5; i++) {
    const { state, fix } = simSvc.advanceSimulation(route, sim, 1, 1.2);
    sim = state;
    if (fix) h.fix(fix);
  }
  ok('M2 demo marker followed simulated movement', h.marker.latitude > 3.1200,
    `lat ${h.marker.latitude}`);
  ok('M3 demo marker rotation set from simulated heading',
    markerRotationDegrees(h.marker) !== undefined);
  // Mode switch while navigating → marker must not keep demo coords.
  h.switchMode(); // back to live — App.tsx stops navigation on switch
  h.stop();
  eq('M4 mode switch clears marker (no stale demo position)', h.marker, null);
}

/* ------------------------------------------------------------------ */
console.log(`\nStage 8I validation: ${pass} passed, ${fail} failed, ${pass + fail} total`);
if (failures.length) {
  console.log('FAILURES:');
  failures.forEach(f => console.log('  - ' + f));
  process.exit(1);
}
console.log('ALL TESTS PASSED');
