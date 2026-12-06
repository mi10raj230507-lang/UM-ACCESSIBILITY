// ============================================================
// Stage 6A: Route Quality Audit (READ-ONLY)
// ============================================================
// Uses the actual compiled production routing modules to
// calculate and dissect the six representative routes. No
// production files modified; outputs to console + JSON.
// ============================================================
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(__dirname, '.stage6a-build');

execSync(
  'node node_modules/typescript/bin/tsc --module commonjs --target es2020 --resolveJsonModule --esModuleInterop --ignoreConfig --outDir external-datasets/atlas-osm-audit/.stage6a-build src/services/navigationService.ts src/services/navigationInstructionsService.ts src/services/atlasRoutingService.ts src/services/pathService.ts src/data/atlas/atlasGraphService.ts src/data/atlas/atlasOsmService.ts src/data/atlas/atlasDestinationsService.ts src/data/atlas/atlasBuildingsService.ts',
  { cwd: ROOT, stdio: 'pipe' }
);

const nav = require(path.join(OUT, 'services/navigationService.js'));
const routing = require(path.join(OUT, 'services/atlasRoutingService.js'));
const atlas = require(path.join(OUT, 'data/atlas/atlasGraphService.js'));
const osmMatch = require(path.join(OUT, 'data/atlas/atlasOsmService.js'));
const nodes = atlas.atlasNodes;
const edges = atlas.atlasEdges;

// ---------- destinations from the real search service ----------
function findDest(query, prefer) {
  const r = nav.searchDestinations(query);
  const pick = prefer ? r.results.find(prefer) : r.results[0];
  return pick ?? r.results[0];
}
const MAIN_LIB = findDest('Perpustakaan Utama', d => d.entranceNode !== undefined);
const SCIENCE = findDest('Faculty of Science', d => d.category === 'faculty');
const SOUTH = findDest('Bangunan Anggerik', d => d.entranceNode !== undefined) ?? findDest('Dewan Sri Mutiara');
const PJ_GATE = { latitude: 3.11578, longitude: 101.651094, name: 'PJ Gate', entranceNode: 3544 }; // POI entrance from dataset
const FSKTM_B = findDest('FSKTM Block B');
const MOSQUE = findDest('Ar-Rahman Mosque');
const ENGINEERING = findDest('Faculty of Engineering', d => d.category === 'faculty');

console.log('Destinations:');
for (const [label, d] of [['Main Library', MAIN_LIB], ['Science', SCIENCE], ['South', SOUTH], ['FSKTM B', FSKTM_B], ['Mosque', MOSQUE], ['Engineering', ENGINEERING]]) {
  console.log(`  ${label}: ${d.name} (entrance ${d.entranceNode ?? 'NONE'})`);
}
console.log(`  PJ Gate: entrance ${PJ_GATE.entranceNode}`);

const DEMO = { latitude: 3.1200, longitude: 101.6544 };

// ---------- pedestrian-alternative probe for road edges ----------
// For each road edge on a route: is there a walking (footpath/
// coveredWalkway/stairway-not-blocked) edge within 15 m of the
// road edge's MIDPOINT? Proximity heuristic for AUDIT ONLY —
// never proof of pedestrian safety.
const osmNew = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/umPaths.new.json'), 'utf8').replace(/^\uFEFF/, ''));
const walkEdges = edges.filter(e => e.kind !== 'road');
const walkGrid = new Map();
const LON_M = 111320 * Math.cos(3.12 * Math.PI / 180), LAT_M = 111320;
for (let i = 0; i < walkEdges.length; i++) {
  const e = walkEdges[i];
  const a = nodes[e.from], b = nodes[e.to];
  const mid = [(a.longitude + b.longitude) / 2, (a.latitude + b.latitude) / 2];
  const k = Math.floor(mid[0] / 0.0005) + ',' + Math.floor(mid[1] / 0.0005);
  if (!walkGrid.has(k)) walkGrid.set(k, []);
  walkGrid.get(k).push(i);
}
function nearbyWalkingEdge(lon, lat) {
  const cx = Math.floor(lon / 0.0005), cy = Math.floor(lat / 0.0005);
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    const arr = walkGrid.get((cx + dx) + ',' + (cy + dy));
    if (!arr) continue;
    for (const wi of arr) {
      const e = walkEdges[wi];
      const a = nodes[e.from], b = nodes[e.to];
      // distance from point to segment (planar metres)
      const px = lon * LON_M, py = lat * LAT_M;
      const ax = a.longitude * LON_M, ay = a.latitude * LAT_M;
      const bx = b.longitude * LON_M, by = b.latitude * LAT_M;
      const dxs = bx - ax, dys = by - ay;
      const len2 = dxs * dxs + dys * dys;
      let t = 0;
      if (len2 > 0) { t = ((px - ax) * dxs + (py - ay) * dys) / len2; t = Math.max(0, Math.min(1, t)); }
      const d = Math.hypot(px - (ax + t * dxs), py - (ay + t * dys));
      if (d <= 15) return walkEdges[wi];
    }
  }
  return null;
}

// ---------- route calculation + analysis ----------
function analyseRoute(label, originDesc, origin, dest) {
  const target = nav.resolveRouteTarget(dest);
  const result = target.kind === 'entrance-node'
    ? routing.calculateAtlasRouteToEntrance(origin.latitude, origin.longitude, target.entranceNode)
    : routing.calculateAtlasRoute(origin.latitude, origin.longitude, target.latitude, target.longitude);

  if (result.error || !result.route) {
    return { label, reachable: false, error: result.error };
  }
  const route = result.route;
  const es = route.edges;
  const byKind = { road: 0, footpath: 0, coveredWalkway: 0, stairway: 0 };
  let osmMatched = 0, atlasOnly = 0;
  const eligDist = { confirmed: 0, caution: 0, blocked: 0 };
  for (const e of es) {
    byKind[e.kind]++;
    if (e.source === 'osm-matched') osmMatched++; else atlasOnly++;
    eligDist[e.routeEligibility] += e.lengthMetres;
  }

  // consecutive road runs
  const roadRuns = [];
  let run = null;
  for (const e of es) {
    if (e.kind === 'road') {
      if (run) { run.edges.push(e); run.length += e.lengthMetres; }
      else run = { edges: [e], length: e.lengthMetres };
    } else if (run) {
      roadRuns.push(run);
      run = null;
    }
  }
  if (run) roadRuns.push(run);
  roadRuns.sort((a, b) => b.length - a.length);

  // road edges lacking nearby walking alternatives
  const roadNoAlt = [];
  for (const e of es) {
    if (e.kind !== 'road') continue;
    const a = nodes[e.from], b = nodes[e.to];
    const mid = { lon: (a.longitude + b.longitude) / 2, lat: (a.latitude + b.latitude) / 2 };
    const alt = nearbyWalkingEdge(mid.lon, mid.lat);
    if (!alt) roadNoAlt.push(e);
  }

  // transitions pedestrian <-> road
  let transitions = 0;
  for (let i = 1; i < es.length; i++) {
    const wasRoad = es[i - 1].kind === 'road';
    const isRoad = es[i].kind === 'road';
    if (wasRoad !== isRoad) transitions++;
  }

  // top road runs detail (longest 3)
  const topRuns = roadRuns.slice(0, 3).map(r => ({
    length: Number(r.length.toFixed(1)),
    edgeIds: r.edges.map(e => e.edgeId),
    names: [...new Set(r.edges.map(e => (atlas.atlasEdges[e.edgeId].name ?? '(unnamed)')))],
    start: { lat: nodes[r.edges[0].from].latitude, lon: nodes[r.edges[0].from].longitude },
    end: { lat: nodes[r.edges[r.edges.length - 1].to].latitude, lon: nodes[r.edges[r.edges.length - 1].to].longitude },
    anyOsmMatch: r.edges.some(e => e.source === 'osm-matched'),
  }));

  return {
    label,
    reachable: true,
    distance: Number(route.distanceMetres.toFixed(1)),
    edges: es.length,
    byKind,
    roadPct: Number((100 * byKind.road / es.length).toFixed(1)),
    pedPct: Number((100 * (byKind.footpath + byKind.coveredWalkway) / es.length).toFixed(1)),
    osmMatched,
    atlasOnly,
    eligibilityDistance: { confirmed: Number(eligDist.confirmed.toFixed(1)), caution: Number(eligDist.caution.toFixed(1)) },
    provenance: { osmDerived: osmMatched, unknown: atlasOnly },
    roadRunsTotal: roadRuns.length,
    longestRoadRun: roadRuns.length ? Number(roadRuns[0].length.toFixed(1)) : 0,
    topRoadRuns: topRuns,
    roadEdgesWithoutNearbyWalkAlt: roadNoAlt.length,
    roadNoAltSample: roadNoAlt.slice(0, 5).map(e => ({
      edgeId: e.edgeId,
      name: atlas.atlasEdges[e.edgeId].name,
      length: e.lengthMetres,
      coords: { from: [nodes[e.from].latitude, nodes[e.from].longitude], to: [nodes[e.to].latitude, nodes[e.to].longitude] },
    })),
    transitions,
    status: route.status,
    snapDistance: { start: Number(result.startNode?.distanceMetres.toFixed(1) ?? 0) },
  };
}

const routes = [
  analyseRoute('1. Main Library -> Faculty of Science', 'Main Library', MAIN_LIB, SCIENCE),
  analyseRoute('2. Main Library -> South Campus', 'Main Library', MAIN_LIB, SOUTH),
  analyseRoute('3. PJ Gate -> Main Library', 'PJ Gate', PJ_GATE, MAIN_LIB),
  analyseRoute('4. Demo -> FSKTM Block B', 'Demo', DEMO, FSKTM_B),
  analyseRoute('5. Main Library -> Ar-Rahman Mosque', 'Main Library', MAIN_LIB, MOSQUE),
  analyseRoute('6. Main Library -> Faculty of Engineering', 'Main Library', MAIN_LIB, ENGINEERING),
];

console.log('\n=== ROUTE ANALYSIS ===');
for (const r of routes) {
  console.log(`\n${r.label}`);
  if (!r.reachable) { console.log(`  UNREACHABLE: ${r.error}`); continue; }
  console.log(`  distance: ${r.distance}m | edges: ${r.edges} | status: ${r.status}`);
  console.log(`  kinds: ${JSON.stringify(r.byKind)} | road ${r.roadPct}% | ped ${r.pedPct}%`);
  console.log(`  OSM-matched: ${r.osmMatched} | atlas-only: ${r.atlasOnly} | eligibility dist (conf/caution): ${r.eligibilityDistance.confirmed}m / ${r.eligibilityDistance.caution}m`);
  console.log(`  road runs: ${r.roadRunsTotal} | longest: ${r.longestRoadRun}m | road edges w/o nearby walk alt: ${r.roadEdgesWithoutNearbyWalkAlt} | ped<->road transitions: ${r.transitions}`);
  for (const run of r.topRoadRuns) {
    console.log(`    run ${run.length}m [${run.edgeIds.slice(0, 6).join(',')}${run.edgeIds.length > 6 ? '...' : ''}] names: ${run.names.join('/').slice(0, 50)} | osmMatch: ${run.anyOsmMatch} | ${run.start.lat.toFixed(5)},${run.start.lon.toFixed(5)} -> ${run.end.lat.toFixed(5)},${run.end.lon.toFixed(5)}`);
  }
}

// ---------- straight-line vs route distance (detour factor) ----------
console.log('\n=== Detour factors (route distance / straight-line) ===');
function haversine(a, b) {
  const R = 6371000;
  const t = (d) => d * Math.PI / 180;
  const dLat = t(b.latitude - a.latitude), dLon = t(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(t(a.latitude)) * Math.cos(t(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
const origins = { '1. Main Library -> Faculty of Science': MAIN_LIB, '2. Main Library -> South Campus': MAIN_LIB, '3. PJ Gate -> Main Library': PJ_GATE, '4. Demo -> FSKTM Block B': DEMO, '5. Main Library -> Ar-Rahman Mosque': MAIN_LIB, '6. Main Library -> Faculty of Engineering': MAIN_LIB };
const dests = { '1. Main Library -> Faculty of Science': SCIENCE, '2. Main Library -> South Campus': SOUTH, '3. PJ Gate -> Main Library': MAIN_LIB, '4. Demo -> FSKTM Block B': FSKTM_B, '5. Main Library -> Ar-Rahman Mosque': MOSQUE, '6. Main Library -> Faculty of Engineering': ENGINEERING };
const detours = {};
for (const r of routes) {
  if (!r.reachable) continue;
  const o = origins[r.label], d = dests[r.label];
  const sl = haversine(o, d);
  const factor = r.distance / sl;
  detours[r.label] = { straightLine: Number(sl.toFixed(1)), route: r.distance, factor: Number(factor.toFixed(2)) };
  console.log(`  ${r.label}: straight ${sl.toFixed(0)}m -> route ${r.distance}m (x${factor.toFixed(2)})`);
}

fs.writeFileSync(path.join(__dirname, 'stage6a-route-audit.json'), JSON.stringify({ routes, detours, destinations: { mainLibrary: MAIN_LIB.name, science: SCIENCE.name, south: SOUTH.name, fsktm: FSKTM_B.name, mosque: MOSQUE.name, engineering: ENGINEERING.name } }, null, 2));
console.log('\nWrote stage6a-route-audit.json');
fs.rmSync(OUT, { recursive: true, force: true });
console.log('Cleaned build artifacts.');
