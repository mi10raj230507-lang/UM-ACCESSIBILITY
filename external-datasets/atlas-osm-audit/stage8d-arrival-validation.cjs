// ============================================================
// Stage 8D (L2): arrival detection validation
// ============================================================
// 22 deterministic tests on real destination geometry (FSKTM
// entrance node 10946, Mosque entrance 10911, zone centre).
// ============================================================
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(__dirname, '.stage8d-build');
execSync(
  'node node_modules/typescript/bin/tsc --module commonjs --target es2020 --resolveJsonModule --esModuleInterop --ignoreConfig --outDir external-datasets/atlas-osm-audit/.stage8d-build src/services/navigationArrivalService.ts src/services/navigationProgressService.ts src/services/navigationService.ts src/services/navigationInstructionsService.ts src/services/atlasRoutingService.ts src/services/pathService.ts src/data/atlas/atlasGraphService.ts src/data/atlas/atlasOsmService.ts src/data/atlas/atlasDestinationsService.ts src/data/atlas/atlasBuildingsService.ts',
  { cwd: ROOT, stdio: 'pipe' }
);

const arrival = require(path.join(OUT, 'services/navigationArrivalService.js'));
const nodes = require(path.join(OUT, 'data/atlas/atlasGraphService.js')).atlasNodes;

let pass = 0, fail = 0;
const failures = [];
function ck(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name, extra ?? ''); }
  else { fail++; failures.push(name); console.log('FAIL', name, extra ?? ''); }
}

// Real destinations
const FSKTM = { entranceNode: 10946, latitude: 3.1284, longitude: 101.6502 };   // entrance-node destination
const MOSQUE = { entranceNode: 10911, latitude: 3.1185, longitude: 101.6621 };
const ENG_ZONE = { latitude: 3.11785, longitude: 101.65535 };                    // coordinate-only destination

const LAT_M = 111320;
function posAt(lat, lon, accuracy = 5) { return { latitude: lat, longitude: lon, accuracyMetres: accuracy }; }
// offset north/south by metres
function near(dest, metres) { return posAt(dest.latitude + metres / LAT_M, dest.longitude); }

// ============ 1. arrival radius boundaries ============
{
  const s = arrival.startArrivalTracking(FSKTM);
  const centre = arrival.resolveArrivalCentre(FSKTM);
  const rIn = arrival.checkArrival(near(centre, 19.5), FSKTM, s);
  ck('T1 (radius): 19.5m inside 20m radius qualifies', rIn.result.readingQualified === true, `${rIn.result.distanceToDestinationMetres.toFixed(1)}m`);
  const s2 = arrival.startArrivalTracking(FSKTM);
  const rOut = arrival.checkArrival(near(centre, 20.5), FSKTM, s2);
  ck('T1 (radius): 20.5m outside 20m radius does not qualify', rOut.result.readingQualified === false);
  // exact boundary: <= counts as inside
  const s3 = arrival.startArrivalTracking(FSKTM);
  const rEdge = arrival.checkArrival(near(centre, 20.0), FSKTM, s3);
  ck('T1 (radius): exactly 20m (boundary, <=) qualifies', rEdge.result.readingQualified === true);
}

// ============ 2. three-reading confirmation ============
{
  const s = arrival.startArrivalTracking(FSKTM);
  const c = arrival.resolveArrivalCentre(FSKTM);
  const r1 = arrival.checkArrival(near(c, 5), FSKTM, s);
  ck('T2 (confirmation): 1st reading -> count 1, not arrived', r1.result.confirmationCount === 1 && !r1.result.arrived);
  const r2 = arrival.checkArrival(near(c, 5), FSKTM, r1.state);
  ck('T2: 2nd reading -> count 2, not arrived', r2.result.confirmationCount === 2 && !r2.result.arrived);
  const r3 = arrival.checkArrival(near(c, 5), FSKTM, r2.state);
  ck('T2: 3rd reading -> ARRIVED', r3.result.arrived === true && r3.state.arrived === true);
}

// ============ 3. confirmation reset on leaving ============
{
  const s = arrival.startArrivalTracking(FSKTM);
  const c = arrival.resolveArrivalCentre(FSKTM);
  const r1 = arrival.checkArrival(near(c, 5), FSKTM, s);
  const r2 = arrival.checkArrival(near(c, 5), FSKTM, r1.state);
  ck('T3 (reset): 2 readings accumulated', r2.result.confirmationCount === 2);
  // step outside
  const rOut = arrival.checkArrival(near(c, 40), FSKTM, r2.state);
  ck('T3: leaving radius resets count to 0', rOut.result.confirmationCount === 0 && !rOut.result.arrived);
  // start over: needs 3 fresh readings
  const r3 = arrival.checkArrival(near(c, 5), FSKTM, rOut.state);
  const r4 = arrival.checkArrival(near(c, 5), FSKTM, r3.state);
  ck('T3: after reset, 2 readings still not arrived', r4.result.arrived === false);
  const r5 = arrival.checkArrival(near(c, 5), FSKTM, r4.state);
  ck('T3: 3rd fresh reading arrives', r5.result.arrived === true);
}

// ============ 4. poor accuracy ============
{
  const s = arrival.startArrivalTracking(FSKTM);
  const c = arrival.resolveArrivalCentre(FSKTM);
  // two good readings
  const r1 = arrival.checkArrival(near(c, 5), FSKTM, s);
  const r2 = arrival.checkArrival(near(c, 5), FSKTM, r1.state);
  // poor accuracy reading (45m) — rejected, streak frozen
  const rBad = arrival.checkArrival(posAt(c.latitude, c.longitude, 45), FSKTM, r2.state);
  ck('T4 (poor accuracy): reading rejected with reason', rBad.result.readingRejected === true && rBad.result.rejectionReason === 'low-accuracy');
  ck('T4: streak frozen (not reset, not incremented)', rBad.result.confirmationCount === 2, `count ${rBad.result.confirmationCount}`);
  ck('T4: not arrived from bad reading', rBad.result.arrived === false);
  // good reading resumes and confirms
  const r3 = arrival.checkArrival(near(c, 5), FSKTM, rBad.state);
  ck('T4: good reading after bad -> count 3 -> arrived', r3.result.arrived === true, `count ${r3.result.confirmationCount}`);
}

// ============ 5. invalid coordinates ============
{
  const s = arrival.startArrivalTracking(FSKTM);
  const c = arrival.resolveArrivalCentre(FSKTM);
  const r1 = arrival.checkArrival(near(c, 5), FSKTM, s);
  const rBad = arrival.checkArrival({ latitude: NaN, longitude: 101.6, accuracyMetres: 5 }, FSKTM, r1.state);
  ck('T5 (invalid coords): rejected', rBad.result.readingRejected === true && rBad.result.rejectionReason === 'invalid-coordinates');
  ck('T5: state preserved', rBad.result.confirmationCount === 1);
  const rBad2 = arrival.checkArrival({ latitude: 200, longitude: 101.6, accuracyMetres: 5 }, FSKTM, r1.state);
  ck('T5: out-of-range rejected', rBad2.result.rejectionReason === 'invalid-coordinates');
}

// ============ 6. arrival latching ============
{
  const s = arrival.startArrivalTracking(FSKTM);
  const c = arrival.resolveArrivalCentre(FSKTM);
  let st = s;
  for (let i = 0; i < 3; i++) st = arrival.checkArrival(near(c, 5), FSKTM, st).state;
  ck('T6 (latch): arrived after 3 readings', st.arrived === true);
  // user walks away — arrival stays latched
  const rAway = arrival.checkArrival(near(c, 80), FSKTM, st);
  ck('T6: walking away does NOT un-arrive', rAway.result.arrived === true && rAway.state.arrived === true, `${rAway.result.distanceToDestinationMetres.toFixed(0)}m away`);
  const rFar = arrival.checkArrival(near(c, 200), FSKTM, rAway.state);
  ck('T6: 200m away still latched', rFar.result.arrived === true);
  ck('T6: no repeated arrival counting (count stays at max)', rFar.result.confirmationCount === 3);
}

// ============ 7. new destination reset ============
{
  const s = arrival.startArrivalTracking(FSKTM);
  const c = arrival.resolveArrivalCentre(FSKTM);
  let st = s;
  for (let i = 0; i < 3; i++) st = arrival.checkArrival(near(c, 5), FSKTM, st).state;
  // select a new destination (Mosque)
  const fresh = arrival.resetArrival(MOSQUE);
  ck('T7 (new destination): fresh state, not arrived', fresh.arrived === false && fresh.confirmationCount === 0);
  ck('T7: destination key differs', fresh.destinationKey !== st.destinationKey);
  const mc = arrival.resolveArrivalCentre(MOSQUE);
  const r1 = arrival.checkArrival(near(mc, 10), MOSQUE, fresh);
  ck('T7: new destination tracks independently', r1.result.readingQualified === true);
  // old FSKTM arrival does not leak into mosque state
  ck('T7: no arrival leak', r1.result.arrived === false);
}

// ============ 8. entrance-node destination ============
{
  const s = arrival.startArrivalTracking(FSKTM);
  const centre = arrival.resolveArrivalCentre(FSKTM);
  // centre should be the exact node coordinates
  const node = nodes[10946];
  ck('T8 (entrance node): centre = node 10946 coords', Math.abs(centre.latitude - node.latitude) < 1e-9 && Math.abs(centre.longitude - node.longitude) < 1e-9);
  // GPS at the exact node arrives (3 readings)
  let st = s;
  for (let i = 0; i < 3; i++) st = arrival.checkArrival(posAt(node.latitude, node.longitude), FSKTM, st).state;
  ck('T8: GPS at exact entrance node arrives', st.arrived === true);
  // invalid entrance node falls back to coordinates
  const bad = { entranceNode: 999999, latitude: 3.12, longitude: 101.65 };
  const bc = arrival.resolveArrivalCentre(bad);
  ck('T8: invalid entrance node falls back to coordinates', bc !== null && Math.abs(bc.latitude - 3.12) < 1e-9);
}

// ============ 9. coordinate-based destination ============
{
  const s = arrival.startArrivalTracking(ENG_ZONE);
  const r1 = arrival.checkArrival(near(ENG_ZONE, 15), ENG_ZONE, s);
  ck('T9 (coordinate destination): 15m from centre qualifies', r1.result.readingQualified === true);
  let st = s;
  for (let i = 0; i < 3; i++) st = arrival.checkArrival(near(ENG_ZONE, 15), ENG_ZONE, st).state;
  ck('T9: coordinate destination confirms arrival', st.arrived === true);
}

// ============ 10. drift around the boundary ============
{
  const s = arrival.startArrivalTracking(FSKTM);
  const c = arrival.resolveArrivalCentre(FSKTM);
  let st = s;
  // oscillation in/out/in/out — never 3 consecutive inside readings
  const pattern = [15, 25, 18, 30, 12, 25, 10];
  const counts = [];
  for (const m of pattern) {
    st = arrival.checkArrival(near(c, m), FSKTM, st).state;
    counts.push(st.confirmationCount);
  }
  ck('T10 (boundary drift): no arrival from oscillation', st.arrived === false, `counts ${counts.join(',')}`);
  ck('T10: streak resets on each exit', counts[1] === 0 && counts[3] === 0 && counts[5] === 0 && counts[6] === 1, `counts ${counts.join(',')}`);
}

// ============ 11. passing near without stopping ============
{
  const s = arrival.startArrivalTracking(FSKTM);
  const c = arrival.resolveArrivalCentre(FSKTM);
  // user walks THROUGH the radius: 1 reading inside, then out
  const r1 = arrival.checkArrival(near(c, 10), FSKTM, s);
  const r2 = arrival.checkArrival(near(c, 30), FSKTM, r1.state);
  const r3 = arrival.checkArrival(near(c, 60), FSKTM, r2.state);
  ck('T11 (passing through): no arrival from a single inside reading', r3.state.arrived === false, `count ${r3.state.confirmationCount}`);
}

// ============ 12. standing near with fluctuating accuracy ============
{
  const s = arrival.startArrivalTracking(FSKTM);
  const c = arrival.resolveArrivalCentre(FSKTM);
  // accuracy oscillates: good, bad, bad, good, good
  let st = s;
  const seq = [5, 45, 50, 5, 5, 5];
  let arrived = false;
  for (const acc of seq) {
    const r = arrival.checkArrival(posAt(c.latitude, c.longitude, acc), FSKTM, st);
    st = r.state;
    if (r.result.arrived) arrived = true;
  }
  // 4 qualifying readings total (good ones) — arrival should
  // confirm once 3 CONSECUTIVE good ones occur: readings 4,5,6.
  ck('T12 (fluctuating accuracy): arrival only after 3 consecutive good readings', arrived === true);
}

// ============ 13. approach from a different direction ============
{
  const s = arrival.startArrivalTracking(MOSQUE);
  const c = arrival.resolveArrivalCentre(MOSQUE);
  const LON_M = 111320 * Math.cos(3.12 * Math.PI / 180);
  // approach from the EAST (longitude offset instead of latitude)
  const east = posAt(c.latitude, c.longitude + 12 / LON_M);
  let st = s;
  for (let i = 0; i < 3; i++) st = arrival.checkArrival(east, MOSQUE, st).state;
  ck('T13 (different direction): east approach arrives identically', st.arrived === true);
}

// ============ 14. destination with no mapped entrance ============
{
  const zone = { latitude: 3.11785, longitude: 101.65535 };
  const s = arrival.startArrivalTracking(zone);
  const c = arrival.resolveArrivalCentre(zone);
  ck('T14 (no entrance): centre resolves to coordinates', c !== null && Math.abs(c.latitude - zone.latitude) < 1e-9);
  let st = s;
  for (let i = 0; i < 3; i++) st = arrival.checkArrival(near(zone, 18), zone, st).state;
  ck('T14: coordinate destination confirms', st.arrived === true);
}

// ============ 15. explicit reset to null ============
{
  const s = arrival.startArrivalTracking(FSKTM);
  const nullReset = arrival.resetArrival();
  ck('T15 (reset to null): navigation stop clears state', nullReset === null);
  // restart after clearing
  const restart = arrival.resetArrival(MOSQUE);
  ck('T15: restart for new destination works', restart.arrived === false);
}

// ============ 16. mixed accuracy + position sequence ============
{
  const s = arrival.startArrivalTracking(FSKTM);
  const c = arrival.resolveArrivalCentre(FSKTM);
  // inside+good, inside+bad, inside+good, outside+good, inside+good x3
  let st = s;
  const steps = [
    { m: 10, acc: 5 }, { m: 10, acc: 40 }, { m: 10, acc: 5 },
    { m: 35, acc: 5 },
    { m: 10, acc: 5 }, { m: 10, acc: 5 }, { m: 10, acc: 5 },
  ];
  let arrivedAt = -1;
  for (let i = 0; i < steps.length; i++) {
    const r = arrival.checkArrival(posAt(c.latitude + steps[i].m / LAT_M, c.longitude, steps[i].acc), FSKTM, st);
    st = r.state;
    if (r.result.arrived && arrivedAt === -1) arrivedAt = i;
  }
  ck('T16 (mixed sequence): arrival at step 7 (3 consecutive good inside after reset)', arrivedAt === 6, `arrived at step ${arrivedAt + 1}`);
}

// ============ 17-22: threshold configuration ============
{
  // custom radius
  const t = { arrivalRadiusMetres: 50, minAccuracyMetres: 30, confirmationsRequired: 2 };
  const s = arrival.startArrivalTracking(FSKTM);
  const c = arrival.resolveArrivalCentre(FSKTM);
  const r45 = arrival.checkArrival(near(c, 45), FSKTM, s, t);
  ck('T17 (custom radius 50m): 45m qualifies', r45.result.readingQualified === true);
  // 2 confirmations
  const r2 = arrival.checkArrival(near(c, 45), FSKTM, r45.state, t);
  ck('T18 (custom confirmations 2): arrives after 2', r2.result.arrived === true);
  // default thresholds untouched
  const sD = arrival.startArrivalTracking(FSKTM);
  const rD = arrival.checkArrival(near(c, 45), FSKTM, sD);
  ck('T19 (default thresholds): 45m outside default 20m radius', rD.result.readingQualified === false);
  // accuracy threshold configurable
  const t2 = { arrivalRadiusMetres: 20, minAccuracyMetres: 50, confirmationsRequired: 3 };
  const s2 = arrival.startArrivalTracking(FSKTM);
  const rAcc = arrival.checkArrival(posAt(c.latitude, c.longitude, 45), FSKTM, s2, t2);
  ck('T20 (custom accuracy 50m): 45m accuracy qualifies with relaxed threshold', rAcc.result.readingQualified === true);
  // exact accuracy boundary (30 = allowed)
  const s3 = arrival.startArrivalTracking(FSKTM);
  const r30 = arrival.checkArrival(posAt(c.latitude, c.longitude, 30), FSKTM, s3);
  ck('T21 (accuracy boundary): exactly 30m accuracy qualifies', r30.result.readingQualified === true);
  const r31 = arrival.checkArrival(posAt(c.latitude, c.longitude, 30.5), FSKTM, s3);
  ck('T22 (accuracy boundary): 30.5m accuracy rejected', r31.result.readingRejected === true && r31.result.rejectionReason === 'low-accuracy');
}

// ============ regressions ============
console.log('\n=== Regressions ===');
const progress = require(path.join(OUT, 'services/navigationProgressService.js'));
const routing = require(path.join(OUT, 'services/atlasRoutingService.js'));
const r5 = routing.calculateAtlasRoute(3.1203572, 101.6540619, 3.122278, 101.6538409);
ck('routing unchanged (288.6m)', Math.abs(r5.route.distanceMetres - 288.62) < 0.1);
ck('stairs blocked', routing.calculateAtlasRouteBetweenNodes(7888, 9553).route === null);
ck('L1 progress service still importable & functional', typeof progress.updateProgress === 'function');
const tactile = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/umTactileSurveyDraft.json'), 'utf8').replace(/^\uFEFF/, ''));
ck('24 tactile paths', tactile.features.length === 24);
ck('157 tactile coordinates', tactile.features.reduce((s, f) => s + f.coordinates.length, 0) === 157);

fs.writeFileSync(path.join(__dirname, 'stage8d-arrival-validation.json'), JSON.stringify({ pass, fail, destinations: { fsktm: 'node 10946', mosque: 'node 10911', engineeringZone: 'coordinate' } }, null, 2));
fs.rmSync(OUT, { recursive: true, force: true });
console.log(`\n========== ${pass} passed, ${fail} failed ==========`);
if (failures.length) console.log('Failures:', failures.join('; '));
process.exit(fail > 0 ? 1 : 0);
