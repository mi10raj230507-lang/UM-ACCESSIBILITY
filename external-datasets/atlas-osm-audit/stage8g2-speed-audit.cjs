// ============================================================
// Stage 8G-2 speed accuracy audit: deterministic tests comparing
// simulated distance over a fixed duration at 0.8/1.2/2.0/3.5 m/s,
// plus timer-delay behaviour (real elapsed time vs hardcoded dt).
// ============================================================
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(os.tmpdir(), 'um-stage8g2s-build');
execSync(
  'node "' + path.join(ROOT, 'node_modules/typescript/bin/tsc') + '" --module commonjs --target es2020 --resolveJsonModule --esModuleInterop --ignoreConfig --outDir "' + OUT + '" src/services/demoSimulationService.ts src/services/atlasRoutingService.ts src/services/pathService.ts src/data/atlas/atlasGraphService.ts src/data/atlas/atlasOsmService.ts',
  { cwd: ROOT, stdio: 'pipe', shell: true }
);

const sim = require(path.join(OUT, 'services/demoSimulationService.js'));
const routing = require(path.join(OUT, 'services/atlasRoutingService.js'));

// Long route for speed measurement: Demo -> FSKTM (1490m)
const route = routing.calculateAtlasRouteToEntrance(3.1200, 101.6544, 10946).route;
const ROUTE_LENGTH = route.distanceMetres;

let pass = 0, fail = 0;
const failures = [];
function ck(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name, extra ?? ''); }
  else { fail++; failures.push(name); console.log('FAIL', name, extra ?? ''); }
}

console.log(`test route: ${ROUTE_LENGTH.toFixed(0)} m`);

// ============ Effective speed at each setting (fixed dt = 1s) ============
console.log('\n=== Effective speed per setting (nominal 1-second ticks) ===');
const SPEEDS = [0.8, 1.2, 2.0, 3.5];
const measured = {};
for (const speed of SPEEDS) {
  // walk for exactly 200 simulated seconds
  let state = sim.startSimulation();
  const ticks = 200;
  for (let t = 0; t < ticks && !state.finished; t++) {
    state = sim.advanceSimulation(route, state, 1, speed).state;
  }
  const effective = state.distanceCoveredMetres / ticks;
  measured[speed] = effective;
  const accurate = Math.abs(effective - speed) < 0.02; // 2% tolerance
  console.log(`  ${speed} m/s setting -> effective ${effective.toFixed(3)} m/s over ${ticks}s (${state.distanceCoveredMetres.toFixed(1)} m)`);
  ck(`speed ${speed} m/s accurate (Â±2%)`, accurate, `effective ${effective.toFixed(3)} m/s`);
}

// ============ Higher speeds genuinely faster ============
console.log('\n=== Higher speeds produce faster movement ===');
ck('2.0 m/s covers more distance than 1.2 m/s', measured[2.0] > measured[1.2] * 1.5, `${measured[2.0].toFixed(2)} vs ${measured[1.2].toFixed(2)}`);
ck('3.5 m/s covers more distance than 2.0 m/s', measured[3.5] > measured[2.0] * 1.5, `${measured[3.5].toFixed(2)} vs ${measured[2.0].toFixed(2)}`);
ck('ratio 2.0/1.2 â‰ˆ 1.67', Math.abs(measured[2.0] / measured[1.2] - 2.0 / 1.2) < 0.05);
ck('ratio 3.5/2.0 = 1.75', Math.abs(measured[3.5] / measured[2.0] - 3.5 / 2.0) < 0.05);

// ============ 1.21m step is NOT a cap ============
console.log('\n=== Step size is not capped ===');
{
  // at 3.5 m/s, per-tick movement must be 3.5m (not capped at ~1.2m)
  let state = sim.startSimulation();
  const r1 = sim.advanceSimulation(route, state, 1, 3.5);
  const r2 = sim.advanceSimulation(route, r1.state, 1, 3.5);
  const step = r2.state.distanceCoveredMetres - r1.state.distanceCoveredMetres;
  ck('3.5 m/s moves 3.5 m per tick (no 1.21m cap)', Math.abs(step - 3.5) < 0.05, `step ${step.toFixed(2)} m`);
  // dt parameter scales movement
  const rBig = sim.advanceSimulation(route, sim.startSimulation(), 5, 1.2);
  ck('dt=5s at 1.2 m/s moves 6 m in one call', Math.abs(rBig.state.distanceCoveredMetres - 6.0) < 0.05, `${rBig.state.distanceCoveredMetres.toFixed(2)} m`);
}

// ============ Variable dt consistency (elapsed-time model) ============
console.log('\n=== Variable dt (elapsed-time) consistency ===');
{
  // Model A: fixed 1s ticks (current App.tsx behaviour)
  let stateA = sim.startSimulation();
  for (let t = 0; t < 100; t++) stateA = sim.advanceSimulation(route, stateA, 1, 1.2).state;
  // Model B: realistic delayed timers (e.g. 1.4s average gap), but
  // hardcoded dt=1 like the current integration
  let stateB = sim.startSimulation();
  for (let t = 0; t < 100; t++) stateB = sim.advanceSimulation(route, stateB, 1, 1.2).state; // same dt
  // Model C: delayed timers WITH elapsed-time dt (correct behaviour)
  let stateC = sim.startSimulation();
  let simClock = 0;
  const gaps = [1.0, 1.4, 1.2, 1.6, 1.1, 1.5, 1.3, 1.0, 1.7, 1.2]; // avg ~1.3s
  for (let t = 0; t < 100; t++) {
    const dt = gaps[t % gaps.length];
    stateC = sim.advanceSimulation(route, stateC, dt, 1.2).state;
    simClock += dt;
  }
  const expectedC = 1.2 * simClock;
  ck('elapsed-time dt: distance = speed x REAL elapsed time', Math.abs(stateC.distanceCoveredMetres - expectedC) < 0.5, `${stateC.distanceCoveredMetres.toFixed(1)} m over ${simClock.toFixed(0)} real s (expected ${expectedC.toFixed(1)})`);
  // The bug demonstration: with delayed ticks and hardcoded dt=1,
  // the sim covers LESS than speed x real time.
  const realTimeB = 130; // 100 ticks averaging 1.3s
  const expectedB = 1.2 * realTimeB;
  const shortfall = expectedB - stateB.distanceCoveredMetres;
  console.log(`  [BUG DEMO] delayed ticks (avg 1.3s) with hardcoded dt=1: covered ${stateB.distanceCoveredMetres.toFixed(1)} m in ${realTimeB}s real time â€” ${(100 * shortfall / expectedB).toFixed(1)}% slower than real walking speed`);
  ck('BUG: hardcoded dt under-delivers with delayed ticks', shortfall > 10, `shortfall ${shortfall.toFixed(1)} m`);
}

// ============ Interpolation smoothness at all speeds ============
console.log('\n=== Interpolation smoothness ===');
for (const speed of SPEEDS) {
  let state = sim.startSimulation();
  let prev = null;
  let maxStep = 0;
  let offRoute = 0;
  const coords = route.coordinates;
  for (let t = 0; t < 400 && !state.finished; t++) {
    const r = sim.advanceSimulation(route, state, 1, speed);
    state = r.state;
    if (r.fix && prev) {
      const d = Math.hypot(
        (r.fix.longitude - prev.longitude) * 111000,
        (r.fix.latitude - prev.latitude) * 111320
      );
      maxStep = Math.max(maxStep, d);
      // position must lie on the polyline: distance to some segment ~0
      let minSeg = Infinity;
      for (let i = 0; i < coords.length - 1; i++) {
        // point-segment distance
        const a = coords[i], b = coords[i + 1];
        const ax = a.longitude * 111000, ay = a.latitude * 111320;
        const bx = b.longitude * 111000, by = b.latitude * 111320;
        const px = r.fix.longitude * 111000, py = r.fix.latitude * 111320;
        const dx = bx - ax, dy = by - ay;
        const len2 = dx * dx + dy * dy;
        let tt = 0;
        if (len2 > 0) { tt = ((px - ax) * dx + (py - ay) * dy) / len2; tt = Math.max(0, Math.min(1, tt)); }
        minSeg = Math.min(minSeg, Math.hypot(px - (ax + tt * dx), py - (ay + tt * dy)));
      }
      if (minSeg > 0.5) offRoute++;
    }
    prev = r.fix;
  }
  ck(`smoothness at ${speed} m/s: max step â‰ˆ speed (no cap/jump)`, Math.abs(maxStep - speed) < 0.2, `max step ${maxStep.toFixed(2)} m`);
  ck(`smoothness at ${speed} m/s: fixes stay on polyline`, offRoute === 0, `${offRoute} off-route fixes`);
}

// ============ App.tsx integration: elapsed time vs hardcoded dt ============
console.log('\n=== App.tsx timer integration ===');
{
  const fs = require('fs');
  const app = fs.readFileSync(path.join(ROOT, 'App.tsx'), 'utf8');
  // runSimulationTick must measure actual elapsed time (not hardcode 1).
  const tickMatch = app.match(/advanceSimulation\(\s*route,\s*simulationStateRef\.current,\s*([^,]+),/);
  const dtArg = tickMatch ? tickMatch[1].trim() : 'not found';
  console.log(`  dt argument: ${dtArg}`);
  ck('integration passes measured elapsed time as dt', /elapsedSeconds/.test(dtArg), dtArg);
  ck('elapsed time measured from Date.now', /now - lastSimTickRef\.current/.test(app));
  ck('elapsed dt capped (no huge jumps on wake)', /Math\.min\(\(now - lastSimTickRef\.current\) \/ 1000, 5\)/.test(app));
  ck('tick clock reset on start', /startDemoSimulation[\s\S]{0,250}lastSimTickRef\.current = 0/.test(app));
  ck('tick clock reset on stop', /function stopDemoSimulation[\s\S]{0,350}lastSimTickRef\.current = 0/.test(app));
}

fs.rmSync(OUT, { recursive: true, force: true });
console.log(`\n========== ${pass} passed, ${fail} failed ==========`);
if (failures.length) console.log('Failures:', failures.join('; '));
fs.writeFileSync(path.join(__dirname, 'stage8g2-speed-audit.json'), JSON.stringify({ pass, fail, measuredEffectiveSpeeds: measured }, null, 2));
process.exit(fail > 0 ? 1 : 0);
