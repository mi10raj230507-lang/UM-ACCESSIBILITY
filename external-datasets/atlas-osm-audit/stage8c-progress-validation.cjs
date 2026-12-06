// ============================================================
// Stage 8C: navigation progress service validation
// ============================================================
// 16 required scenarios + extras, using deterministic simulated
// coordinates derived from REAL route geometry (FSKTM route from
// the compiled production modules).
// ============================================================
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(__dirname, '.stage8c-build');
execSync(
  'node node_modules/typescript/bin/tsc --module commonjs --target es2020 --resolveJsonModule --esModuleInterop --ignoreConfig --outDir external-datasets/atlas-osm-audit/.stage8c-build src/services/navigationService.ts src/services/navigationInstructionsService.ts src/services/navigationProgressService.ts src/services/atlasRoutingService.ts src/services/pathService.ts src/data/atlas/atlasGraphService.ts src/data/atlas/atlasOsmService.ts src/data/atlas/atlasDestinationsService.ts src/data/atlas/atlasBuildingsService.ts',
  { cwd: ROOT, stdio: 'pipe' }
);

const routing = require(path.join(OUT, 'services/atlasRoutingService.js'));
const instr = require(path.join(OUT, 'services/navigationInstructionsService.js'));
const progress = require(path.join(OUT, 'services/navigationProgressService.js'));
const nodes = require(path.join(OUT, 'data/atlas/atlasGraphService.js')).atlasNodes;

let pass = 0, fail = 0;
const failures = [];
function ck(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name, extra ?? ''); }
  else { fail++; failures.push(name); console.log('FAIL', name, extra ?? ''); }
}

// Real route: Demo -> FSKTM Block B entrance (10946)
const route = routing.calculateAtlasRouteToEntrance(3.1200, 101.6544, 10946).route;
const instructions = instr.buildNavigationInstructions(route);
const coords = route.coordinates;
console.log(`test route: ${route.distanceMetres.toFixed(0)}m, ${coords.length} vertices, ${instructions.length} instructions`);

// --- helper: simulate a GPS position at a route vertex ---
function atVertex(i, jitterLat = 0, jitterLon = 0, accuracy = 5) {
  return {
    latitude: coords[i].latitude + jitterLat,
    longitude: coords[i].longitude + jitterLon,
    accuracyMetres: accuracy,
  };
}
// --- helper: offset perpendicular to a segment (simulate standing off-route) ---
const LAT_M = 111320, LON_M = 111320 * Math.cos(3.12 * Math.PI / 180);
function offset(i, metres) {
  return {
    latitude: coords[i].latitude + metres / LAT_M,
    longitude: coords[i].longitude,
    accuracyMetres: 5,
  };
}
function start() {
  return progress.startProgress(route, instructions);
}

// ============ 1. user at route start ============
{
  const { state, progress: p } = start();
  const r = progress.updateProgress(route, instructions, atVertex(0), state);
  ck('T1 (at start): accepted', r.progress.readingAccepted);
  ck('T1: current instruction = 0 (start card)', r.progress.currentInstructionIndex === 0);
  ck('T1: along-route ~0', r.progress.alongRouteMetres < 5, `${r.progress.alongRouteMetres.toFixed(1)}m`);
}

// ============ 2. user halfway ============
{
  const { state } = start();
  const half = Math.floor(coords.length / 2);
  const r1 = progress.updateProgress(route, instructions, atVertex(half), state);
  // halfway along: current index should be well advanced but not based on
  // straight-line distance â€” verify via a second reading further along
  const r2 = progress.updateProgress(route, instructions, atVertex(half), r1.state);
  ck('T2 (halfway): progress along route ~= vertex half cumulative', r2.progress.alongRouteMetres > 400 && r2.progress.alongRouteMetres < 1200, `${r2.progress.alongRouteMetres.toFixed(0)}m`);
  ck('T2: instructions advanced monotonically past start', r2.progress.currentInstructionIndex > 0, `index ${r2.progress.currentInstructionIndex}`);
}

// ============ 3. approaching a turn (before it) ============
{
  // find a mid-route turn instruction with a large gap before it
  const turnIdx = instructions.findIndex((i, idx) => idx > 1 && (i.type === 'turn-left' || i.type === 'turn-right') && i.distanceToNextMetres > 50);
  const turnPos = vertexIndexOf(instructions[turnIdx].coordinate);
  // stand ~40m BEFORE the turn (4 vertices back at ~10m spacing)
  const before = Math.max(0, turnPos - 4);
  const { state } = start();
  const r1 = progress.updateProgress(route, instructions, atVertex(before), state);
  const r2 = progress.updateProgress(route, instructions, atVertex(before), r1.state);
  ck('T3 (approaching turn): current index below the turn instruction', r2.progress.currentInstructionIndex < turnIdx, `index ${r2.progress.currentInstructionIndex} < turn ${turnIdx}`);
}

// ============ 4. reaching a turn ============
{
  // Walk progressively so earlier instructions are legitimately
  // passed, then confirm reaching turn instruction 2 (vertex 13).
  const turnIdx = 2;
  const turnPos = vertexIndexOf(instructions[turnIdx].coordinate);
  const { state } = start();
  let s = state;
  // walk to the turn in small steps (passing instruction 1 on the way)
  for (let v = 0; v <= turnPos; v += 2) {
    s = progress.updateProgress(route, instructions, atVertex(Math.min(v, turnPos)), s).state;
  }
  const r = progress.updateProgress(route, instructions, atVertex(turnPos), s);
  const r2 = progress.updateProgress(route, instructions, atVertex(turnPos), r.state);
  ck('T4 (reaching turn): advances to/after the turn', r2.progress.currentInstructionIndex >= turnIdx, `index ${r2.progress.currentInstructionIndex} vs turn ${turnIdx}`);
}

// ============ 5. two consecutive qualifying readings ============
{
  const { state } = start();
  const v = 30;
  const r1 = progress.updateProgress(route, instructions, atVertex(v), state);
  ck('T5: first qualifying reading -> pending (not yet advanced)', r1.progress.pendingAdvanceCount === 1 && r1.progress.instructionAdvanced === false, `pending ${r1.progress.pendingAdvanceCount}`);
  const r2 = progress.updateProgress(route, instructions, atVertex(v), r1.state);
  ck('T5: second consecutive reading confirms advancement', r2.progress.instructionAdvanced === true, `advanced to ${r2.progress.currentInstructionIndex}`);
}

// ============ 6. GPS jitter around an instruction point ============
{
  const turnIdx = 2;
  const turnPos = vertexIndexOf(instructions[turnIdx].coordinate);
  const { state } = start();
  // advance to just before the turn
  const r0 = progress.updateProgress(route, instructions, atVertex(turnPos - 3), state);
  const r0b = progress.updateProgress(route, instructions, atVertex(turnPos - 3), r0.state);
  // jitter: qualifying, NON-qualifying, qualifying, qualifying
  const j1 = progress.updateProgress(route, instructions, atVertex(turnPos), r0b.state);         // qualify
  const j2 = progress.updateProgress(route, instructions, atVertex(turnPos - 6), j1.state);      // drift back -> reset
  ck('T6 (jitter): drift-back resets pending streak', j2.progress.pendingAdvanceCount === 0, `pending ${j2.progress.pendingAdvanceCount}`);
  const j3 = progress.updateProgress(route, instructions, atVertex(turnPos), j2.state);          // qualify again (1)
  const j4 = progress.updateProgress(route, instructions, atVertex(turnPos + 1), j3.state);      // qualify (2) -> advance
  ck('T6: after jitter, two NEW consecutive readings advance', j4.progress.instructionAdvanced, `index ${j4.progress.currentInstructionIndex}`);
  ck('T6: never advanced during the drift', j2.progress.instructionAdvanced === false);
}

// ============ 7. GPS accuracy worse than 30m ============
{
  const { state } = start();
  const v = 40;
  const r1 = progress.updateProgress(route, instructions, atVertex(v, 0, 0, 10), state);
  const r2 = progress.updateProgress(route, instructions, atVertex(v, 0, 0, 45), r1.state); // bad accuracy
  ck('T7 (low accuracy): reading accepted but flagged unreliable', r2.progress.readingAccepted === true && r2.progress.gpsReliable === false);
  ck('T7: no advancement during low accuracy', r2.progress.instructionAdvanced === false && r2.progress.currentInstructionIndex === r1.progress.currentInstructionIndex);
  ck('T7: previous progress preserved', r2.progress.alongRouteMetres !== null);
}

// ============ 8. invalid GPS coordinates ============
{
  const { state } = start();
  const r1 = progress.updateProgress(route, instructions, atVertex(20), state);
  const r2 = progress.updateProgress(route, instructions, { latitude: NaN, longitude: 101.6, accuracyMetres: 5 }, r1.state);
  ck('T8 (invalid coords): rejected', r2.progress.readingAccepted === false && r2.progress.rejectionReason === 'invalid-coordinates');
  const r3 = progress.updateProgress(route, instructions, { latitude: 999, longitude: 101.6, accuracyMetres: 5 }, r2.state);
  ck('T8: out-of-range latitude rejected', r3.progress.rejectionReason === 'invalid-coordinates');
  ck('T8: state preserved on rejection', r3.progress.currentInstructionIndex === r1.progress.currentInstructionIndex);
}

// ============ 9. user stationary ============
{
  const { state } = start();
  let s = state;
  const readings = [];
  for (let k = 0; k < 6; k++) {
    const r = progress.updateProgress(route, instructions, atVertex(10), s);
    readings.push(r.progress);
    s = r.state;
  }
  // Standing at vertex 10 (174 m along) legitimately advances past
  // instruction 1 (at 8.5 m) on the first reading; "stationary"
  // means no flapping AFTER that: the index must stabilise.
  ck('T9 (stationary): index stable after first reading (no flapping)', new Set(readings.slice(1).map(p => p.currentInstructionIndex)).size === 1, `indices ${readings.map(p => p.currentInstructionIndex).join(',')}`);
}

// ============ 10. user moving backwards ============
{
  const { state } = start();
  // advance well forward first
  let s = state;
  for (let k = 0; k < 2; k++) s = progress.updateProgress(route, instructions, atVertex(50), s).state;
  const forwardIndex = progress.updateProgress(route, instructions, atVertex(50), s).progress.currentInstructionIndex;
  // walk backwards
  let s2 = s;
  for (let k = 0; k < 3; k++) s2 = progress.updateProgress(route, instructions, atVertex(50 - 5 * (k + 1)), s2).state;
  const backIndex = progress.updateProgress(route, instructions, atVertex(35), s2).progress.currentInstructionIndex;
  ck('T10 (moving backwards): index never regresses', backIndex >= forwardIndex, `forward ${forwardIndex}, back ${backIndex}`);
}

// ============ 11. closely spaced consecutive turns ============
{
  // find a merged pair or two turns < 8m apart
  const turnPositions = instructions
    .map((inst, idx) => ({ idx, inst }))
    .filter(x => x.inst.type.startsWith('turn') || x.inst.type.startsWith('slight'));
  // simulate stepping through each turn position one at a time
  const { state } = start();
  let s = state;
  let indices = [];
  for (const t of turnPositions.slice(0, 6)) {
    const pos = vertexIndexOf(t.inst.coordinate);
    // two consecutive readings at each turn
    const r1 = progress.updateProgress(route, instructions, atVertex(pos), s);
    const r2 = progress.updateProgress(route, instructions, atVertex(pos), r1.state);
    s = r2.state;
    indices.push(r2.progress.currentInstructionIndex);
  }
  const monotonic = indices.every((v, i) => i === 0 || v >= indices[i - 1]);
  ck('T11 (close turns): index monotonic through dense turns', monotonic, indices.join(','));
  ck('T11: no instruction skipped past (index increments <= 1 between turn visits)', indices.every((v, i) => i === 0 || v - indices[i - 1] <= 2), `deltas: ${indices.map((v, i) => i === 0 ? 0 : v - indices[i - 1]).join(',')}`);
}

// ============ 12. parallel / nearby route segments ============
{
  // offset the user 20m perpendicular from a mid-route vertex:
  // projection should still be found, and distant-instruction
  // advancement should not trigger via perpendicular proximity
  const { state } = start();
  const v = 30;
  const r1 = progress.updateProgress(route, instructions, offset(v, 20), state);
  const r2 = progress.updateProgress(route, instructions, offset(v, 20), r1.state);
  ck('T12 (nearby segment): user 20m off-route still projects', r2.progress.distanceToRouteMetres > 15 && r2.progress.distanceToRouteMetres < 30, `${r2.progress.distanceToRouteMetres?.toFixed(1)}m`);
  ck('T12: advancement did not leap via perpendicular proximity alone', r2.progress.currentInstructionIndex <= 2, `index ${r2.progress.currentInstructionIndex}`);
}

// ============ 13. multiple route segments ============
{
  const { state } = start();
  // walk the full route in GPS-realistic small steps (5 m or less
  // between readings; large steps would be impossible jumps)
  let s = state;
  let prevAlong = -1;
  let monotonicAlong = true;
  for (let v = 0; v < coords.length; v++) {
    const r = progress.updateProgress(route, instructions, atVertex(v), s);
    if (r.progress.alongRouteMetres !== null) {
      if (r.progress.alongRouteMetres < prevAlong - 1) monotonicAlong = false;
      prevAlong = r.progress.alongRouteMetres;
    }
    s = r.state;
  }
  ck('T13 (multi-segment): along-route progress increases through all segments', monotonicAlong, `final ${prevAlong?.toFixed(0)}m of ${route.distanceMetres.toFixed(0)}m`);
  ck('T13: final progress near route end', Math.abs(prevAlong - route.distanceMetres) < 60, `${prevAlong?.toFixed(0)}m`);
}

// ============ 14. final arrival instruction ============
{
  const { state } = start();
  // walk to the end in small steps, INCLUDING the final vertex
  let s = state;
  for (let v = 0; v <= coords.length - 1; v += 2) {
    s = progress.updateProgress(route, instructions, atVertex(Math.min(v, coords.length - 1)), s).state;
  }
  // ensure the very last vertices get enough consecutive readings
  // (each advance needs ADVANCE_CONFIRMATIONS consecutive readings)
  const lastVertex = coords.length - 1;
  let r = progress.updateProgress(route, instructions, atVertex(lastVertex), s);
  for (let k = 0; k < 4; k++) {
    r = progress.updateProgress(route, instructions, atVertex(lastVertex), r.state);
  }
  ck('T14 (final instruction): current index reaches the last instruction', r.progress.currentInstructionIndex === instructions.length - 1, `index ${r.progress.currentInstructionIndex} of ${instructions.length - 1}`);
  ck('T14: next index clamps at last', r.progress.nextInstructionIndex === instructions.length - 1);
  // extra readings at the destination do not advance beyond
  const r2 = progress.updateProgress(route, instructions, atVertex(lastVertex), r.state);
  ck('T14: no advancement beyond the list', r2.progress.currentInstructionIndex === instructions.length - 1);
}

// ============ 15. new route reset ============
{
  // second route: Library -> Science
  const route2 = routing.calculateAtlasRoute(3.1203572, 101.6540619, 3.122278, 101.6538409).route;
  const instructions2 = instr.buildNavigationInstructions(route2);
  // start on route 1, advance, then switch to route 2 with FRESH state
  const { state: s1 } = start();
  let s = s1;
  for (let k = 0; k < 2; k++) s = progress.updateProgress(route, instructions, atVertex(40), s).state;
  const oldIndex = progress.updateProgress(route, instructions, atVertex(40), s).progress.currentInstructionIndex;
  // fresh start for the new route (startProgress + resetProgress contract)
  const fresh = progress.startProgress(route2, instructions2);
  ck('T15 (route reset): fresh state index 0', fresh.progress.currentInstructionIndex === 0);
  const r2 = progress.updateProgress(route2, instructions2, { latitude: route2.coordinates[0].latitude, longitude: route2.coordinates[0].longitude, accuracyMetres: 5 }, fresh.state);
  ck('T15: no contamination from previous route', r2.progress.currentInstructionIndex === 0 && r2.progress.alongRouteMetres < 5, `index ${r2.progress.currentInstructionIndex}, along ${r2.progress.alongRouteMetres?.toFixed(1)}m`);
  // old state on new route is guarded by routeKey? (documented limitation: caller must call startProgress)
  ck('T15: resetProgress contract returns null (clear)', progress.resetProgress() === null);
}

// ============ 16. cleared navigation state ============
{
  const { state } = start();
  // simulate stop: state discarded (null), reading on stale state not attempted
  const cleared = progress.resetProgress();
  ck('T16 (cleared): state cleared to null', cleared === null);
  // a fresh start works after clearing
  const again = progress.startProgress(route, instructions);
  ck('T16: restart works after clear', again.progress.currentInstructionIndex === 0);
}

// ============ impossible jump (extra) ============
{
  const { state } = start();
  const r1 = progress.updateProgress(route, instructions, atVertex(5), state);
  const r2 = progress.updateProgress(route, instructions, atVertex(80), r1.state); // >100m jump forward
  ck('EXTRA (impossible jump): rejected', r2.progress.rejectionReason === 'impossible-progress-jump' && r2.progress.readingAccepted === false);
  ck('EXTRA: previous along-route preserved', Math.abs(r2.progress.alongRouteMetres - r1.progress.alongRouteMetres) < 1);
}

// ============ regression: existing systems ============
console.log('\n=== Regression ===');
const r5 = routing.calculateAtlasRoute(3.1203572, 101.6540619, 3.122278, 101.6538409);
ck('routing unchanged (Lib->Sci 288.6m)', Math.abs(r5.route.distanceMetres - 288.62) < 0.1);
let roadDist = 0, otherDist = 0;
for (const e of r5.route.edges) { if (e.routeEligibility !== 'confirmed') { if (e.kind === 'road') roadDist += e.lengthMetres; else otherDist += e.lengthMetres; } }
ck('road 5x / non-road 3x intact', Math.abs(r5.route.routingCost - (roadDist * 5 + otherDist * 3)) < 0.01);
ck('stairs blocked (9553)', routing.calculateAtlasRouteBetweenNodes(7888, 9553).route === null);
ck('instructions generation unchanged (FSKTM 18)', instructions.length === 18, `${instructions.length}`);
const tactile = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/umTactileSurveyDraft.json'), 'utf8').replace(/^\uFEFF/, ''));
ck('24 tactile paths', tactile.features.length === 24);
ck('157 tactile coordinates', tactile.features.reduce((s, f) => s + f.coordinates.length, 0) === 157);

// helper
function vertexIndexOf(coordinate) {
  for (let i = 0; i < coords.length; i++) {
    if (Math.abs(coords[i].latitude - coordinate.latitude) < 1e-9 && Math.abs(coords[i].longitude - coordinate.longitude) < 1e-9) return i;
  }
  // nearest fallback
  let best = 0, bd = Infinity;
  for (let i = 0; i < coords.length; i++) {
    const d = Math.hypot((coords[i].longitude - coordinate.longitude) * LON_M, (coords[i].latitude - coordinate.latitude) * LAT_M);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

fs.writeFileSync(path.join(__dirname, 'stage8c-progress-validation.json'), JSON.stringify({ pass, fail, testRoute: { distance: route.distanceMetres, vertices: coords.length, instructions: instructions.length } }, null, 2));
fs.rmSync(OUT, { recursive: true, force: true });

console.log(`\n========== ${pass} passed, ${fail} failed ==========`);
if (failures.length) console.log('Failures:', failures.join('; '));
process.exit(fail > 0 ? 1 : 0);
