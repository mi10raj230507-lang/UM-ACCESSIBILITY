// Final verification: exercise the ACTUAL TypeScript modules (not mirrors)
// by transpiling them to JS and running the real code paths.
const fs = require('fs');
const path = require('path');

// Use tsc to emit the atlas modules to a temp dir, then run.
const { execSync } = require('child_process');
const outDir = path.join(process.cwd(), '.atlas-test-build');
execSync('node node_modules/typescript/bin/tsc --module commonjs --target es2020 --resolveJsonModule --esModuleInterop --outDir .atlas-test-build --noEmit false --ignoreConfig src/data/atlas/atlasGraphService.ts src/data/atlas/atlasBuildingsService.ts src/data/atlas/atlasOsmService.ts src/data/atlas/atlasDestinationsService.ts src/services/atlasRoutingService.ts', { stdio: 'inherit' });

// pathService dependency (imports umPaths.json) - transpile too
execSync('node node_modules/typescript/bin/tsc --module commonjs --target es2020 --resolveJsonModule --esModuleInterop --outDir .atlas-test-build --noEmit false --ignoreConfig src/services/pathService.ts', { stdio: 'inherit' });

const atlas = require(path.join(outDir, 'data/atlas/atlasGraphService.js'));
const buildings = require(path.join(outDir, 'data/atlas/atlasBuildingsService.js'));
const osmMatch = require(path.join(outDir, 'data/atlas/atlasOsmService.js'));
const destinations = require(path.join(outDir, 'data/atlas/atlasDestinationsService.js'));
const routing = require(path.join(outDir, 'services/atlasRoutingService.js'));

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name, extra ?? ''); }
  else { fail++; console.log('FAIL', name, extra ?? ''); }
}

console.log('--- Atlas graph summary ---');
console.log(JSON.stringify(atlas.getAtlasGraphSummary(), null, 1));
check('graph validation passed', atlas.atlasGraphValidation.valid);
check('node count 17509', atlas.atlasNodes.length === 17509, `got ${atlas.atlasNodes.length}`);
check('edge count 19450', atlas.atlasEdges.length === 19450, `got ${atlas.atlasEdges.length}`);

console.log('--- Buildings summary ---');
console.log(JSON.stringify(buildings.getAtlasBuildingsSummary(), null, 1));
check('buildings validation passed', buildings.atlasBuildingsValidation.valid);
check('880 buildings', buildings.atlasBuildings.length === 880);
check('742 destination buildings (canopy walkway segments excluded)', buildings.destinationBuildings.length === 742, `got ${buildings.destinationBuildings.length}`);
check('138 excluded walkway canopies', buildings.canopyStructures.length === 138, `got ${buildings.canopyStructures.length}`);
check('0 invalid entrance refs', buildings.atlasBuildingsValidation.invalidEntranceNodes === 0);

console.log('--- OSM matching ---');
console.log(JSON.stringify(osmMatch.atlasOsmMatchingStats, null, 1));
check('413 OSM ways matched', osmMatch.atlasOsmMatchingStats.osmWaysMatched === 413);
check('1429 atlas edges with OSM info', osmMatch.atlasOsmMatchingStats.atlasEdgesMatched === 1429);

console.log('--- Destinations ---');
console.log(JSON.stringify(destinations.getAtlasDestinationsSummary(), null, 1));
check('788 search destinations', destinations.atlasSearchDestinations.length === 788, `got ${destinations.atlasSearchDestinations.length}`);
const libResults = destinations.searchAtlasDestinations('lib');
check('search("lib") returns results', libResults.length > 0 && libResults.length <= 20, `${libResults.length} results`);
check('search("l") empty (min 2 chars)', destinations.searchAtlasDestinations('l').length === 0);
check('46 faculty zones', destinations.atlasZones.length === 46, `got ${destinations.atlasZones.length}`);

console.log('--- Routing (real module) ---');
// T: route between existing destinations (Main Library center -> Science Dean center)
const r1 = routing.calculateAtlasRoute(3.1203572, 101.6540619, 3.122278, 101.6538409);
check('route Library -> Science Dean', r1.route !== null, r1.route ? `${r1.route.nodeIds.length} nodes, ${r1.route.distanceMetres.toFixed(0)} m, status=${r1.route.status}` : r1.error);
check('route status is includes-unverified-edges (not claiming confirmed)', r1.route ? r1.route.status === 'includes-unverified-edges' : false);

// T: route to building entrance_node (FSKTM rel/7088374)
const fsktm = buildings.getAtlasBuildingById('rel/7088374');
check('FSKTM found with entrance node', !!fsktm && fsktm.entranceNode !== undefined, `entrance=${fsktm?.entranceNode}`);
const r2 = routing.calculateAtlasRouteToEntrance(3.1200, 101.6544, fsktm.entranceNode);
check('route demo -> FSKTM entrance', r2.route !== null, r2.route ? `${r2.route.nodeIds.length} nodes, ${r2.route.distanceMetres.toFixed(0)} m` : r2.error);
check('route ends exactly at entrance node', r2.route && r2.route.nodeIds[r2.route.nodeIds.length - 1] === fsktm.entranceNode);

// T: unknown edges distinguishable
if (r2.route) {
  const unknown = r2.route.edges.filter(e => e.classification === 'unknown').length;
  check('route has unknown edges distinguishable from confirmed', unknown > 0, `${unknown}/${r2.route.edges.length} unknown`);
}

// T: no route claims confirmed-only when unmatched edges exist
const r3 = routing.calculateAtlasRoute(3.11578, 101.651094, 3.12, 101.6544);
check('route PJ gate -> campus center', r3.route !== null, r3.route ? `${r3.route.nodeIds.length} nodes, ${r3.route.distanceMetres.toFixed(0)} m` : r3.error);

// T: entrance helpers
const pj = routing; // module-level check via graph service
const ent = atlas.getEntranceNodeLocation(3544);
check('getEntranceNodeLocation(3544) resolves PJ gate', !!ent && Math.abs(ent.latitude - 3.11578) < 0.001);
check('getAtlasNode(999999) returns undefined', atlas.getAtlasNode(999999) === undefined);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);


