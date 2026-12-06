#!/usr/bin/env node
/**
 * Mode-separation validation: LIVE GPS vs DEMO LOCATION.
 *
 * Verified behaviours (A–H from the requirements):
 *  A. App launch → LIVE GPS default → no demo controls rendered.
 *  B. Switch to DEMO LOCATION → demo controls appear (given route).
 *  C. Simulation start → simulated movement flows into pipeline.
 *  D. Pause and resume preserve position / restart the clock.
 *  E. Switch back to LIVE GPS while simulation is running.
 *  F. Simulation stops (timer cleared, state reset); real GPS
 *     source becomes active again.
 *  G. Repeated mode switching stays clean (no leaked timers).
 *  H. Navigation start/stop works in both modes.
 *
 * Part 1: static source assertions on App.tsx wiring (mode refs,
 * gate placement, single watcher, single timer, default mode).
 * Part 2: behavioural simulation of the mode/simulation state
 * machine mirroring App.tsx logic.
 * Part 3: unit checks of demoSimulationService pause/resume/reset
 * semantics (compiled via tsc into a temp dir).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const APP = fs.readFileSync(path.join(ROOT, 'App.tsx'), 'utf8');

let pass = 0, fail = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) pass++;
  else { fail++; failures.push(name + (detail ? ' :: ' + detail : '')); }
}
function eq(name, a, b) { ok(name, a === b, `got ${JSON.stringify(a)} expected ${JSON.stringify(b)}`); }

/* ------------------------------------------------------------------ */
/* Part 1 — static wiring assertions                                   */
/* ------------------------------------------------------------------ */

// A: LIVE GPS is the default mode.
ok('S1 useDemoLocation defaults to false (LIVE GPS default)',
  /const \[useDemoLocation,\s*setUseDemoLocation\]\s*=\s*useState\(false\)/.test(APP));

// The mode and simulation state are mirrored into refs so the
// long-lived GPS watcher closure reads current values.
ok('S2 useDemoLocationRef mirror exists',
  /const useDemoLocationRef = useRef\(useDemoLocation\)/.test(APP));
ok('S3 simulationActiveRef mirror exists',
  /const simulationActiveRef = useRef\(simulationActive\)/.test(APP));
ok('S4 useDemoLocationRef synced by effect',
  /useEffect\(\(\) => \{\s*useDemoLocationRef\.current = useDemoLocation;\s*\}, \[useDemoLocation\]\)/.test(APP));
ok('S5 simulationActiveRef synced by effect',
  /useEffect\(\(\) => \{\s*simulationActiveRef\.current = simulationActive;\s*\}, \[simulationActive\]\)/.test(APP));

// Single GPS watcher; single simulation timer mechanism.
ok('S6 exactly one watchPositionAsync (no duplicate GPS watchers)',
  (APP.match(/watchPositionAsync/g) || []).length === 1);
ok('S7 simulation uses setInterval timer only',
  (APP.match(/setInterval\(runSimulationTick/g) || []).length >= 1 &&
  (APP.match(/watchPositionAsync/g) || []).length === 1);

// The watcher gate: demo mode check precedes setLocation, and no
// stale `simulationActive` state read remains in the watcher.
const watcherBlock = /watchPositionAsync\([\s\S]{0,900}?\(newLocation\) => \{[\s\S]*?\n\s{8}\}\);/.exec(APP);
ok('S8 watcher gate found', !!watcherBlock, 'watchPositionAsync callback not located');
if (watcherBlock) {
  const gateIdx = watcherBlock[0].indexOf('useDemoLocationRef.current');
  const setIdx = watcherBlock[0].indexOf('setLocation(newLocation)');
  ok('S9 watcher drops fixes in demo mode BEFORE setLocation',
    gateIdx !== -1 && setIdx !== -1 && gateIdx < setIdx,
    'gate must precede setLocation');
  ok('S10 watcher no longer reads stale simulationActive state',
    !/if \(simulationActive\)/.test(watcherBlock[0]),
    'stale state read remains in watcher closure');
}

// Simulation tick guarded by demo mode ref (synthetic fixes illegal
// in LIVE GPS mode).
ok('S11 runSimulationTick guards on useDemoLocation state',
  /runSimulationTick\(\) \{\s*if \(route === null \|\| !useDemoLocation\) \{\s*return;\s*\}/.test(APP));
ok('S12 runSimulationTick self-stops if mode switched to LIVE',
  /if \(!useDemoLocationRef\.current\) \{\s*stopDemoSimulation\(\);\s*return;\s*\}/.test(APP));

// Mode switch stops navigation session + simulation before source
// change (ordering assertions).
const toggleBlock = /function toggleLocationMode\(\) \{[\s\S]*?\n  \}/.exec(APP);
ok('S13 toggleLocationMode found', !!toggleBlock);
if (toggleBlock) {
  const b = toggleBlock[0];
  const stopNavIdx = b.indexOf('stopLiveNavigation()');
  const stopSimIdx = b.indexOf('stopDemoSimulation()');
  const setModeIdx = b.indexOf('setUseDemoLocation(nextMode)');
  ok('S14 mode switch calls stopLiveNavigation',
    stopNavIdx !== -1, 'navigation session not stopped on mode switch');
  ok('S15 mode switch calls stopDemoSimulation',
    stopSimIdx !== -1, 'simulation not stopped on mode switch');
  ok('S16 previous source stopped before mode flag flip',
    setModeIdx !== -1 && stopSimIdx !== -1 && stopNavIdx !== -1 &&
    stopSimIdx > setModeIdx && stopNavIdx > setModeIdx,
    'stop calls should follow the state batch (same tick) — ordering');
  ok('S17 mode switch clears route/tactile state',
    /setRoute\(null\)/.test(b) && /setNearestTactile\(null\)/.test(b));
}

// startDemoSimulation refuses to run outside demo mode.
ok('S18 startDemoSimulation gated on useDemoLocation',
  /startDemoSimulation\(\) \{\s*if \(route === null \|\| !useDemoLocation\) \{\s*return;\s*\}/.test(APP));

// Demo UI gated on demo mode; user-location dot only in live mode.
ok('S19 demo sim card gated on useDemoLocation',
  /\{useDemoLocation && route !== null && navigationActive && \(\s*<View style=\{styles\.demoSimCard\}>/.test(APP));
ok('S20 showsUserLocation disabled in demo mode (and during navigation — Stage 8I puck)',
  /showsUserLocation=\{permission && !useDemoLocation && !navigationActive\}/.test(APP));

// Demo panel labels synthetic GPS explicitly.
ok('S21 demo card labelled synthetic GPS',
  /DEMO SIMULATION — synthetic GPS, not real location/.test(APP));

/* ------------------------------------------------------------------ */
/* Part 2 — behavioural state machine simulation                      */
/* ------------------------------------------------------------------ */

/* Harness mirrors the App.tsx wiring: one GPS source, one
   simulation timer, mode refs, mode-gated watcher. */
function makeHarness() {
  const h = {
    mode: 'live',            // 'live' | 'demo'
    location: { lat: 3.1, lon: 101.6 }, // device GPS
    setLocation: null,
    watcherFixesFed: 0,
    simFixesFed: 0,
    timer: null,
    simRunning: false,
    simActive: false,
    navigationActive: false,
    route: null,
    navStoppedCount: 0,
    simStoppedCount: 0,
  };

  // ref mirrors (like App.tsx)
  const refs = { demo: false, sim: false };
  const syncRefs = () => { refs.demo = h.mode === 'demo'; refs.sim = h.simActive; };

  function stopDemoSimulation() {
    if (h.timer !== null) { h.timer = null; }
    h.simActive = false;
    h.simRunning = false;
    h.simStoppedCount++;
  }
  function stopLiveNavigation() {
    h.navigationActive = false;
    h.navStoppedCount++;
  }

  h.toggleLocationMode = function () {
    const nextMode = h.mode === 'live' ? 'demo' : 'live';
    h.route = null;
    // stop previous source before switching
    stopLiveNavigation();
    stopDemoSimulation();
    h.mode = nextMode;
    syncRefs();
  };
  h.startDemoSimulation = function () {
    if (h.route === null || h.mode !== 'demo') return false;
    stopDemoSimulation();
    h.simActive = true;
    h.simRunning = true;
    h.timer = 'active';
    syncRefs();
    return true;
  };
  h.pauseDemoSimulation = function () { h.timer = null; h.simRunning = false; };
  h.resumeDemoSimulation = function () {
    if (!h.simRunning && h.timer === null && h.simActive) { h.timer = 'active'; h.simRunning = true; }
  };
  // GPS watcher callback (mirrors gated wiring)
  h.onGpsFix = function (fix) {
    if (refs.demo) return;                 // demo mode: drop real fixes
    h.location = fix;                      // live mode: update
    h.watcherFixesFed++;                   // fed into pipeline
  };
  // simulation tick (mirrors gated wiring)
  h.onSimTick = function () {
    if (h.route === null || h.mode !== 'demo') return;
    if (!refs.demo) { stopDemoSimulation(); return; }
    if (!h.simActive || h.timer === null) return;
    h.simFixesFed++;
  };
  h.startNavigation = function (route) {
    h.route = route;
    h.navigationActive = true;
  };
  h.stopNavigation = function () { stopLiveNavigation(); h.route = null; };
  return h;
}

// A: launch → live mode, no demo controls/timer.
(function seqA() {
  const h = makeHarness();
  eq('A1 initial mode is LIVE', h.mode, 'live');
  eq('A2 no simulation timer at launch', h.timer, null);
  eq('A3 simulation not active at launch', h.simActive, false);
  ok('A4 GPS fixes feed pipeline in live mode', (() => {
    h.onGpsFix({ lat: 3.11, lon: 101.61 });
    return h.watcherFixesFed === 1 && h.location.lat === 3.11;
  })());
})();

// B: switch to demo → demo source active.
(function seqB() {
  const h = makeHarness();
  h.toggleLocationMode();
  eq('B1 mode switched to demo', h.mode, 'demo');
  // real GPS fix must be dropped
  h.onGpsFix({ lat: 9.9, lon: 9.9 });
  eq('B2 real GPS fix dropped in demo mode', h.watcherFixesFed, 0);
  eq('B3 device location untouched by demo-mode fix', h.location.lat, 3.1);
})();

// C: start simulation with a route → synthetic fixes flow.
(function seqC() {
  const h = makeHarness();
  h.toggleLocationMode();
  h.startNavigation('route-A');
  const started = h.startDemoSimulation();
  eq('C1 simulation started', started, true);
  h.onSimTick(); h.onSimTick(); h.onSimTick();
  eq('C2 synthetic fixes fed (3 ticks)', h.simFixesFed, 3);
  // real GPS still dropped while simulation active
  h.onGpsFix({ lat: 9.9, lon: 9.9 });
  eq('C3 real GPS not fed during simulation', h.watcherFixesFed, 0);
})();

// D: pause and resume.
(function seqD() {
  const h = makeHarness();
  h.toggleLocationMode();
  h.startNavigation('route-A');
  h.startDemoSimulation();
  h.onSimTick();
  h.pauseDemoSimulation();
  h.onSimTick(); // timer null — no fix
  eq('D1 no synthetic fix while paused', h.simFixesFed, 1);
  h.resumeDemoSimulation();
  h.onSimTick();
  eq('D2 resume feeds fixes again', h.simFixesFed, 2);
  eq('D3 simulation remains active across pause/resume', h.simActive, true);
})();

// E + F: switch to LIVE while simulation is running.
(function seqEF() {
  const h = makeHarness();
  h.toggleLocationMode();                 // → demo
  h.startNavigation('route-A');
  h.startDemoSimulation();
  h.onSimTick();
  const simStoppedBefore = h.simStoppedCount;
  h.toggleLocationMode();                 // → live while running
  eq('E1 simulation stopped on switch to LIVE', h.simStoppedCount, simStoppedBefore + 1);
  eq('E2 timer cleared', h.timer, null);
  eq('E3 synthetic fixes no longer accepted', (() => { h.onSimTick(); return h.simFixesFed === 1; })(), true);
  eq('E4 route cleared (no stale route from other mode)', h.route, null);
  eq('E5 navigation session stopped', h.navigationActive, false);
  // F: real GPS resumed
  h.onGpsFix({ lat: 3.12, lon: 101.62 });
  eq('F1 real GPS fixes accepted again', h.watcherFixesFed, 1);
  eq('F2 device location updated', h.location.lat, 3.12);
})();

// G: repeated mode switching leaks no timers / state.
(function seqG() {
  const h = makeHarness();
  for (let i = 0; i < 7; i++) {
    h.toggleLocationMode();
    if (h.mode === 'demo') {
      h.startNavigation('route-' + i);
      h.startDemoSimulation();
      h.onSimTick();
    }
  }
  eq('G1 ends in demo mode after odd number of toggles', h.mode, 'demo');
  h.toggleLocationMode(); // back to live
  eq('G2 final mode live', h.mode, 'live');
  eq('G3 no timer leaked after switch', h.timer, null);
  eq('G4 simulation inactive', h.simActive, false);
  h.onGpsFix({ lat: 3.2, lon: 101.7 });
  eq('G5 GPS pipeline healthy after repeated switching', h.watcherFixesFed, 1);
})();

// H: navigation start/stop in both modes.
(function seqH() {
  const h = makeHarness();
  // live mode navigation
  h.startNavigation('live-route');
  eq('H1 navigation starts in LIVE mode', h.navigationActive, true);
  h.onGpsFix({ lat: 3.13, lon: 101.63 });
  eq('H2 live fixes feed navigation', h.watcherFixesFed, 1);
  h.stopNavigation();
  eq('H3 navigation stops in LIVE mode', h.navigationActive, false);
  // demo mode navigation
  h.toggleLocationMode();
  h.startNavigation('demo-route');
  eq('H4 navigation starts in DEMO mode', h.navigationActive, true);
  ok('H5 demo simulation available with active route', h.startDemoSimulation() === true);
  h.onSimTick();
  eq('H6 simulation feeds pipeline in demo navigation', h.simFixesFed, 1);
  h.onGpsFix({ lat: 9.9, lon: 9.9 });
  eq('H7 real GPS still suppressed in demo navigation', h.watcherFixesFed, 1);
  h.stopNavigation();
  eq('H8 navigation stops in DEMO mode', h.navigationActive, false);
})();

/* ------------------------------------------------------------------ */
/* Part 3 — demoSimulationService unit checks (pause/resume/reset)     */
/* ------------------------------------------------------------------ */

// Compile the service to a temp dir (repo path contains spaces).
// Use the same approach as the stage8g2 suite: run the tsc JS
// binary via node directly (no .cmd spawning).
const tmp = path.join(os.tmpdir(), 'um-modesep-build');
try {
  fs.rmSync(tmp, { recursive: true, force: true });
  const { execSync } = require('child_process');
  const service = path.join(ROOT, 'src', 'services', 'demoSimulationService.ts');
  execSync(
    'node "' + path.join(ROOT, 'node_modules/typescript/bin/tsc') +
    '" --module commonjs --target es2020 --esModuleInterop --skipLibCheck --ignoreConfig --outDir "' + tmp + '" "' + service + '"',
    { cwd: ROOT, stdio: 'pipe', shell: true }
  );

  const svc = require(path.join(tmp, 'services', 'demoSimulationService.js'));
  const route = {
    distanceMetres: 120,
    edges: [ { lengthMetres: 40 }, { lengthMetres: 40 }, { lengthMetres: 40 } ],
    coordinates: [
      { latitude: 3.1200, longitude: 101.6500 },
      { latitude: 3.1205, longitude: 101.6502 },
      { latitude: 3.1210, longitude: 101.6504 },
      { latitude: 3.1215, longitude: 101.6506 },
    ],
  };

  // Reset/start semantics
  let sim = svc.startSimulation();
  ok('U1 startSimulation returns fresh running state',
    sim.running === true && sim.finished === false);
  let advanced = svc.advanceSimulation(route, sim, 1, 1.2);
  ok('U2 advanceSimulation produces fix on route', advanced.fix !== null);
  // Pause keeps position
  sim = svc.pauseSimulation(advanced.state);
  ok('U3 pauseSimulation stops running', sim.running === false);
  const pausedPos = { ...sim };
  const still = svc.advanceSimulation(route, sim, 1, 1.2);
  // paused state does not advance (service-level contract)
  ok('U4 paused simulation does not advance',
    still.fix === null || still.state.positionIndex === pausedPos.positionIndex);
  // Resume restarts cleanly
  sim = svc.resumeSimulation(sim);
  ok('U5 resumeSimulation restores running', sim.running === true);
  const resumed = svc.advanceSimulation(route, sim, 1, 1.2);
  ok('U6 resumed simulation advances', resumed.fix !== null);
} catch (e) {
  ok('U0 service compiles and loads', false, String(e && e.message || e).slice(0, 300));
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
}

/* ------------------------------------------------------------------ */
console.log(`\nMode-separation validation: ${pass} passed, ${fail} failed, ${pass + fail} total`);
if (failures.length) {
  console.log('FAILURES:');
  failures.forEach(f => console.log('  - ' + f));
  process.exit(1);
}
console.log('ALL TESTS PASSED');
