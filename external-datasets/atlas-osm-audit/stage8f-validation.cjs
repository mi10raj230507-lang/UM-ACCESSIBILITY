// ============================================================
// Stage 8F: voice + haptic navigation validation
// ============================================================
// Deterministic tests: the service's expo-speech/expo-haptics
// imports are stubbed by compiling a copy of the service with the
// imports redirected to local stub modules.
// ============================================================
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
// Windows path with spaces breaks tsc -p globbing; use a space-free
// temp directory for the compile work.
const os = require('os');
const WORK = path.join(os.tmpdir(), 'um-stage8f-work');
const OUT = path.join(WORK, 'build');
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'services'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'stubs'), { recursive: true });

// ---- stubs ----
fs.writeFileSync(path.join(OUT, 'stubs/speech.js'), `
const speakCalls = [];
let stopCalls = 0;
module.exports = {
  speak: (text, opts) => { speakCalls.push({ text, opts }); },
  stop: () => { stopCalls++; },
  __state: () => ({ speakCalls, stopCalls }),
  __reset: () => { speakCalls.length = 0; stopCalls = 0; },
};
`);
fs.writeFileSync(path.join(OUT, 'stubs/haptics.js'), `
const impactCalls = [];
const notificationCalls = [];
module.exports = {
  impactAsync: (style) => { impactCalls.push(style); return Promise.resolve(); },
  notificationAsync: (type) => { notificationCalls.push(type); return Promise.resolve(); },
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
  __state: () => ({ impactCalls, notificationCalls }),
  __reset: () => { impactCalls.length = 0; notificationCalls.length = 0; },
};
`);

// ---- service copy with imports redirected ----
let serviceSrc = fs.readFileSync(path.join(ROOT, 'src/services/voiceHapticsService.ts'), 'utf8');
serviceSrc = serviceSrc
  .replace("import * as Speech from 'expo-speech';", "import * as Speech from '../stubs/speech.js';")
  .replace("import * as Haptics from 'expo-haptics';", "import * as Haptics from '../stubs/haptics.js';")
  .replace("import type { NavigationInstruction } from './navigationInstructionsService';", "type NavigationInstruction = { type: string; text: string; coordinate: { latitude: number; longitude: number }; distanceToNextMetres: number; pathName: string | undefined };");
fs.writeFileSync(path.join(OUT, 'services/voiceHapticsService.ts'), serviceSrc);

// compile with a local tsconfig
const TSCONFIG = path.join(OUT, 'tsconfig.json');
fs.writeFileSync(TSCONFIG, JSON.stringify({
  compilerOptions: {
    module: 'commonjs',
    target: 'es2020',
    esModuleInterop: true,
    allowJs: true,
    outDir: path.join(WORK, 'compiled'),
    rootDir: OUT,
  },
  include: ['services/voiceHapticsService.ts', 'stubs/*.js'],
}, null, 2));
execSync('node "' + path.join(ROOT, 'node_modules/typescript/bin/tsc') + '" -p "' + TSCONFIG + '"', { cwd: ROOT, stdio: 'pipe', shell: true });

const vh = require(path.join(WORK, 'compiled/services/voiceHapticsService.js'));
const speech = require(path.join(WORK, 'compiled/stubs/speech.js'));
const haptics = require(path.join(WORK, 'compiled/stubs/haptics.js'));

let pass = 0, fail = 0;
const failures = [];
function ck(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name, extra ?? ''); }
  else { fail++; failures.push(name); console.log('FAIL', name, extra ?? ''); }
}

const instruction = { type: 'turn-left', text: 'Turn left onto Lingkaran Wawasan', coordinate: { latitude: 0, longitude: 0 }, distanceToNextMetres: 100, pathName: 'Lingkaran Wawasan' };

// ============ 1. Initial instruction announcement ============
{
  speech.__reset();
  const state = vh.startVoiceHaptics();
  const ok = vh.announce({ kind: 'start', text: 'Navigation started. Turn left.' }, state, true);
  ck('T1 (initial announcement): speaks once', ok === true && speech.__state().speakCalls.length === 1);
  ck('T1: text passed to speech', (speech.__state().speakCalls[0]?.text ?? '').includes('Navigation started'));
}

// ============ 2. Turn announcement (bucketed) ============
{
  speech.__reset();
  const state = vh.startVoiceHaptics();
  const e = vh.instructionAnnouncement(2, instruction, 120);
  ck('T2 (turn announcement): far distance bucket', e.bucket === 'far');
  vh.announce(e, state, true);
  ck('T2: far bucket text has "In a moment"', (speech.__state().speakCalls[0]?.text ?? '').includes('In a moment'));
  speech.__reset();
  const e2 = vh.instructionAnnouncement(2, instruction, 40);
  vh.announce(e2, state, true);
  ck('T2: escalation to soon bucket speaks', speech.__state().speakCalls.length === 1 && (speech.__state().speakCalls[0]?.text ?? '').includes('Soon'));
  speech.__reset();
  vh.announce(vh.instructionAnnouncement(2, instruction, 10), state, true);
  ck('T2: now bucket speaks plainly', speech.__state().speakCalls[0]?.text === instruction.text);
  ck('T2: speech stop called before new speak (no overlap)', speech.__state().stopCalls >= 1);
}

// ============ 3. Duplicate announcement prevention ============
{
  speech.__reset();
  const state = vh.startVoiceHaptics();
  vh.announce(vh.instructionAnnouncement(2, instruction, 40), state, true);
  const r2 = vh.announce(vh.instructionAnnouncement(2, instruction, 40), state, true);
  ck('T3 (duplicate prevention): same key does not repeat', r2 === false && speech.__state().speakCalls.length === 1);
  for (let i = 0; i < 10; i++) vh.announce(vh.instructionAnnouncement(2, instruction, 40), state, true);
  ck('T3: 10 duplicate updates -> still one speech', speech.__state().speakCalls.length === 1);
}

// ============ 4. Arrival announcement once ============
{
  speech.__reset();
  const state = vh.startVoiceHaptics();
  const r1 = vh.announce({ kind: 'arrival', text: 'You have arrived.' }, state, true);
  const r2 = vh.announce({ kind: 'arrival', text: 'You have arrived.' }, state, true);
  ck('T4 (arrival once): first speaks, second suppressed', r1 === true && r2 === false && speech.__state().speakCalls.length === 1);
}

// ============ 5. Speech cancellation on STOP ============
{
  speech.__reset();
  const state = vh.startVoiceHaptics();
  vh.announce({ kind: 'start', text: 'Navigation started.' }, state, true);
  vh.stopVoiceHaptics();
  ck('T5 (STOP cancels speech): Speech.stop called', speech.__state().stopCalls >= 1);
}

// ============ 6. Speech cancellation on destination change ============
{
  speech.__reset();
  const s1 = vh.startVoiceHaptics();
  vh.announce({ kind: 'start', text: 'Old route start.' }, s1, true);
  const s2 = vh.startVoiceHaptics();
  ck('T6 (destination change cancels): stop called on new session', speech.__state().stopCalls >= 1);
  const r = vh.announce({ kind: 'start', text: 'New route start.' }, s2, true);
  ck('T6: new session re-announces', r === true && speech.__state().speakCalls.length === 2);
}

// ============ 7. Voice mute functionality ============
{
  speech.__reset();
  const state = vh.startVoiceHaptics();
  const r = vh.announce({ kind: 'start', text: 'Muted.' }, state, false);
  ck('T7 (voice mute): muted announce returns false', r === false);
  ck('T7: no speech issued while muted', speech.__state().speakCalls.length === 0);
}

// ============ 8. Haptic instruction feedback ============
{
  haptics.__reset();
  const state = vh.startVoiceHaptics();
  vh.pulse('instruction:2', 'instruction', state, true);
  const st = haptics.__state();
  ck('T8 (haptic instruction): light impact fired', st.impactCalls.length === 1 && st.impactCalls[0] === 'light');
}

// ============ 9. Haptic arrival feedback ============
{
  haptics.__reset();
  const state = vh.startVoiceHaptics();
  vh.pulse('arrival', 'arrival', state, true);
  const st = haptics.__state();
  ck('T9 (haptic arrival): success notification fired', st.notificationCalls.length === 1 && st.notificationCalls[0] === 'success');
  ck('T9: distinct from instruction pattern', st.impactCalls.length === 0);
}

// ============ 10. Haptic mute functionality ============
{
  haptics.__reset();
  const state = vh.startVoiceHaptics();
  const r = vh.pulse('instruction:2', 'instruction', state, false);
  ck('T10 (haptic mute): no vibration when disabled', r === false && haptics.__state().impactCalls.length === 0);
}

// ============ 11. No repeated haptics for duplicate updates ============
{
  haptics.__reset();
  const state = vh.startVoiceHaptics();
  for (let i = 0; i < 10; i++) vh.pulse('instruction:2', 'instruction', state, true);
  ck('T11 (no repeat haptics): 10 duplicate updates -> 1 vibration', haptics.__state().impactCalls.length === 1);
}

// ============ 12. Graceful handling of failed services ============
{
  const speechModule = require(path.join(WORK, 'compiled/stubs/speech.js'));
  const originalSpeak = speechModule.speak;
  const originalStop = speechModule.stop;
  speechModule.speak = () => { throw new Error('TTS unavailable'); };
  speechModule.stop = () => { throw new Error('TTS unavailable'); };
  let crashed = false;
  let r = false;
  try {
    const state = vh.startVoiceHaptics();
    r = vh.announce({ kind: 'start', text: 'Fail test.' }, state, true);
  } catch (e) { crashed = true; }
  ck('T12 (graceful failure): speech failure returns false, no crash', crashed === false && r === false);
  const hapticsModule = require(path.join(WORK, 'compiled/stubs/haptics.js'));
  const origImpact = hapticsModule.impactAsync;
  hapticsModule.impactAsync = () => { throw new Error('Haptics unsupported'); };
  let rh = false; let crashed2 = false;
  try {
    const state = vh.startVoiceHaptics();
    rh = vh.pulse('instruction:9', 'instruction', state, true);
  } catch (e) { crashed2 = true; }
  ck('T12: haptics failure returns false, no crash', crashed2 === false && rh === false);
  speechModule.speak = originalSpeak;
  speechModule.stop = originalStop;
  hapticsModule.impactAsync = origImpact;
}

// ============ App.tsx wiring ============
console.log('\n=== App.tsx wiring ===');
{
  const app = fs.readFileSync(path.join(ROOT, 'App.tsx'), 'utf8');
  ck('W1: startVoiceHaptics called on navigation start', /startLiveNavigation[\s\S]{0,1100}startVoiceHaptics\(\)/.test(app));
  ck('W2: stopVoiceHaptics called on stop', /function stopLiveNavigation[\s\S]{0,450}stopVoiceHaptics\(\)/.test(app));
  ck('W3: instruction announcements on advancement', app.includes('instructionAnnouncement('));
  ck('W4: haptic on instruction advancement', app.includes('pulse(`instruction:'));
  ck('W5: arrival announcement + haptic', app.includes("pulse('arrival'"));
  ck('W6: initial start announcement', app.includes('Navigation started to'));
  ck('W7: voice + haptics independent toggles', app.includes('setVoiceEnabled') && app.includes('setHapticsEnabled'));
  ck('W8: mute cancels speech immediately', app.includes('cancelSpeech();'));
  ck('W9: toggle accessibility labels', app.includes('Voice guidance on. Tap to mute.') && app.includes('Haptic feedback on. Tap to disable.'));
  ck('W10: settings not colour-only (ON/OFF text)', app.includes('Voice ON') && app.includes('Voice OFF'));
  ck('W11: STOP control remains after settings row', /liveNavSettingsRow[\s\S]{0,3000}STOP NAVIGATION/.test(app));
  ck('W12: arrival spoken text is proximity-labelled', app.includes('based on GPS proximity'));
  ck('W13: dedup state per session (reset on stop)', app.includes('voiceHapticsRef.current = stopVoiceHaptics()'));
  ck('W14: arrival guarded once (arrivalNotified latch)', /if \(result\.arrived && !arrivalNotified\)/.test(app));
}

// ============ regressions (routing/tactile via production modules) ============
console.log('\n=== Regressions ===');
{
  const OUT2 = path.join(WORK, 'prod-build');
  execSync('node "' + path.join(ROOT, 'node_modules/typescript/bin/tsc') + '" --module commonjs --target es2020 --resolveJsonModule --esModuleInterop --ignoreConfig --outDir "' + OUT2 + '" src/services/atlasRoutingService.ts src/services/navigationInstructionsService.ts src/services/pathService.ts', { cwd: ROOT, stdio: 'pipe', shell: true });
  const routing = require(path.join(OUT2, 'services/atlasRoutingService.js'));
  const instr = require(path.join(OUT2, 'services/navigationInstructionsService.js'));
  const r5 = routing.calculateAtlasRoute(3.1203572, 101.6540619, 3.122278, 101.6538409);
  ck('routing unchanged (288.6m)', Math.abs(r5.route.distanceMetres - 288.62) < 0.1);
  ck('stairs blocked', routing.calculateAtlasRouteBetweenNodes(7888, 9553).route === null);
  const fsktm = routing.calculateAtlasRouteToEntrance(3.1200, 101.6544, 10946);
  ck('instructions unchanged (18)', instr.buildNavigationInstructions(fsktm.route).length === 18);
  const tactile = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/umTactileSurveyDraft.json'), 'utf8').replace(/^\uFEFF/, ''));
  ck('24 tactile paths', tactile.features.length === 24);
  ck('157 tactile coordinates', tactile.features.reduce((s, f) => s + f.coordinates.length, 0) === 157);
}

fs.writeFileSync(path.join(__dirname, 'stage8f-validation.json'), JSON.stringify({ pass, fail }, null, 2));
fs.rmSync(WORK, { recursive: true, force: true });
console.log(`\n========== ${pass} passed, ${fail} failed ==========`);
if (failures.length) console.log('Failures:', failures.join('; '));
process.exit(fail > 0 ? 1 : 0);
