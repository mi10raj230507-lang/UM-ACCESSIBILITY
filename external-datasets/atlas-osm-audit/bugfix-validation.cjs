// ============================================================
// Bug-fix stage validation: closeInformationPanel, tactile
// cleanup, duplicate disambiguation, default overlays
// ============================================================
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(__dirname, '.bugfix-build');

execSync(
  'node node_modules/typescript/bin/tsc --module commonjs --target es2020 --resolveJsonModule --esModuleInterop --ignoreConfig --outDir external-datasets/atlas-osm-audit/.bugfix-build src/services/navigationService.ts src/services/navigationInstructionsService.ts src/services/atlasRoutingService.ts src/services/pathService.ts src/data/atlas/atlasGraphService.ts src/data/atlas/atlasOsmService.ts src/data/atlas/atlasDestinationsService.ts src/data/atlas/atlasBuildingsService.ts',
  { cwd: ROOT, stdio: 'pipe' }
);

const nav = require(path.join(OUT, 'services/navigationService.js'));
const routing = require(path.join(OUT, 'services/atlasRoutingService.js'));
const instr = require(path.join(OUT, 'services/navigationInstructionsService.js'));

let pass = 0, fail = 0;
const failures = [];
function ck(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name, extra ?? ''); }
  else { fail++; failures.push(name); console.log('FAIL', name, extra ?? ''); }
}

console.log('=== 1. Destination list health ===');
const summary = nav.getNavigationSummary();
console.log('summary:', JSON.stringify(summary));
ck('735+ searchable destinations', summary.totalDestinations >= 730, `${summary.totalDestinations}`);
ck('unique IDs', new Set(nav.navigationDestinations.map(d => d.id)).size === nav.navigationDestinations.length);
// duplicate-name disambiguation
const byName = {};
for (const d of nav.navigationDestinations) (byName[d.name] ??= []).push(d);
const dupGroups = Object.values(byName).filter(g => g.length > 1);
let fullyAmbiguous = 0;
for (const g of dupGroups) if (new Set(g.map(d => d.context)).size < g.length) fullyAmbiguous++;
ck('duplicate-name groups disambiguated (<=1 fully ambiguous)', fullyAmbiguous <= 1, `${dupGroups.length} groups, ${fullyAmbiguous} fully ambiguous`);
ck('Block D rows show college context', (byName['Block D'] ?? []).every(d => d.context.includes('KK')));
ck('PPUM Clinical Wing duplicates removed', !nav.navigationDestinations.some(d => d.name === 'PPUM Clinical Wing'));
ck('PPUM still searchable', nav.searchDestinations('PPUM').results.length >= 10);
ck('hospital findable', nav.searchDestinations('medical centre').results.length >= 1);
ck('Tempat Sampah removed', !nav.navigationDestinations.some(d => d.name === 'Tempat Sampah'));

console.log('\n=== 2. Routing still works end-to-end ===');
const demo = { latitude: 3.1200, longitude: 101.6544 };
const fsktm = nav.searchDestinations('FSKTM Block B').results[0];
const target = nav.resolveRouteTarget(fsktm);
const r = target.kind === 'entrance-node'
  ? routing.calculateAtlasRouteToEntrance(demo.latitude, demo.longitude, target.entranceNode)
  : calculateAtlasRoute(demo.latitude, demo.longitude, target.latitude, target.longitude);
ck('FSKTM route calculates', r.route !== null, r.route ? `${instr.formatDistance(r.route.distanceMetres)}, ~${instr.estimateWalkingMinutes(r.route.distanceMetres)} min` : r.error);
ck('entrance node preserved', r.route?.nodeIds[r.route.nodeIds.length - 1] === 10946);
const instructions = r.route ? instr.buildNavigationInstructions(r.route) : [];
ck('instructions generated', instructions.length > 0, `${instructions.length} instructions`);

console.log('\n=== 3. Source-level checks (App.tsx wiring) ===');
const appSrc = fs.readFileSync(path.join(ROOT, 'App.tsx'), 'utf8');
ck('closeInformationPanel clears instructions', /function closeInformationPanel\(\)[\s\S]{0,400}setInstructions\(\[\]\)/.test(appSrc));
ck('closeInformationPanel clears routeError', /function closeInformationPanel\(\)[\s\S]{0,500}setRouteError\(null\)/.test(appSrc));
ck('routePurpose state exists', appSrc.includes("useState<'destination' | 'tactile' | null>"));
ck('destination route sets purpose', /function getWalkingRoute[\s\S]{0,600}setRoutePurpose\('destination'\)/.test(appSrc));
ck('tactile route sets purpose', /function getRouteToNearestTactile[\s\S]{0,900}setRoutePurpose\('tactile'\)/.test(appSrc));
ck('clearNearestTactile guards by purpose', /function clearNearestTactile[\s\S]{0,300}routePurpose === 'tactile'/.test(appSrc));
ck('tactile overlay default OFF', appSrc.includes('const [showTactileSurvey, setShowTactileSurvey] = useState(false)'));
ck('atlas overlays default OFF', appSrc.includes('const [showAtlasWalking, setShowAtlasWalking] = useState(false)') && appSrc.includes('const [showAtlasBuildings, setShowAtlasBuildings] = useState(false)'));
ck('tactile toggle still present', appSrc.includes('Tactile paving'));

console.log('\n=== 4. Tactile data unchanged ===');
const tactile = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/umTactileSurveyDraft.json'), 'utf8').replace(/^\uFEFF/, ''));
ck('24 tactile paths', tactile.features.length === 24);
ck('157 tactile coordinates', tactile.features.reduce((s, f) => s + f.coordinates.length, 0) === 157);

console.log(`\n========== ${pass} passed, ${fail} failed ==========`);
if (failures.length) console.log('Failures:', failures.join('; '));
fs.rmSync(OUT, { recursive: true, force: true });
process.exit(fail > 0 ? 1 : 0);
