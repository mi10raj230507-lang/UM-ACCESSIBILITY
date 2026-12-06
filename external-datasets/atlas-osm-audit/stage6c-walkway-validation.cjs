// ============================================================
// Stage 6C: Actual Walkway vs Atlas Graph Validation (READ-ONLY)
// ============================================================
// Deep investigation of the Stage 6B candidates:
//   1. Corridor A: comp 3 <-> comp 5246 disconnection (Persiaran Bernas)
//   2. Corridor B: the six Persiaran Akal node pairs
//   3. Corridor C: the walking alternative route composition
//   4. Road-only entrance nodes 7888 (Library) and 3544 (PJ Gate)
// Outputs console + stage6c-walkway-validation.json
// ============================================================
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(__dirname, '.stage6c-build');

execSync(
  'node node_modules/typescript/bin/tsc --module commonjs --target es2020 --resolveJsonModule --esModuleInterop --ignoreConfig --outDir external-datasets/atlas-osm-audit/.stage6c-build src/services/atlasRoutingService.ts src/services/pathService.ts src/data/atlas/atlasGraphService.ts src/data/atlas/atlasOsmService.ts',
  { cwd: ROOT, stdio: 'pipe' }
);

const atlas = require(path.join(OUT, 'data/atlas/atlasGraphService.js'));
const ps = require(path.join(OUT, 'services/pathService.js'));
const osmMatch = require(path.join(OUT, 'data/atlas/atlasOsmService.js'));
const nodes = atlas.atlasNodes;
const edges = atlas.atlasEdges;
const LAT_M = 111320, LON_M = 111320 * Math.cos(3.12 * Math.PI / 180);

const incident = new Map(); // node -> edges[]
for (const e of edges) {
  for (const n of [e.from, e.to]) {
    if (!incident.has(n)) incident.set(n, []);
    incident.get(n).push(e);
  }
}

// walking components
const walkAdj = new Map();
for (const e of edges) {
  if (e.kind === 'road') continue;
  if (!walkAdj.has(e.from)) walkAdj.set(e.from, []);
  if (!walkAdj.has(e.to)) walkAdj.set(e.to, []);
  walkAdj.get(e.from).push(e.to);
  walkAdj.get(e.to).push(e.from);
}
const walkIds = new Map();
(function label(start) {
  if (walkIds.has(start)) return;
  const id = walkIds.size;
  const q = [start]; walkIds.set(start, id); let qi = 0;
  while (qi < q.length) { const c = q[qi++]; for (const nb of walkAdj.get(c) ?? []) if (!walkIds.has(nb)) { walkIds.set(nb, id); q.push(nb); } }
});
for (const n of walkAdj.keys()) {
  if (!walkIds.has(n)) {
    const id = walkIds.size;
    const q = [n]; walkIds.set(n, id); let qi = 0;
    while (qi < q.length) { const c = q[qi++]; for (const nb of walkAdj.get(c) ?? []) if (!walkIds.has(nb)) { walkIds.set(nb, id); q.push(nb); } }
  }
}

function dist(a, b) {
  return Math.hypot((a.longitude - b.longitude) * LON_M, (a.latitude - b.latitude) * LAT_M);
}
function nodeInfo(n) {
  const node = nodes[n];
  return {
    node: n,
    latitude: Number(node.latitude.toFixed(6)),
    longitude: Number(node.longitude.toFixed(6)),
    walkingComponent: walkIds.get(n) ?? null,
    incidentEdges: (incident.get(n) ?? []).map(e => `${e.id}:${e.kind}:"${e.name}"`),
  };
}

// ============================================================
// 1. CORRIDOR A: comp 3 <-> comp 5246
// ============================================================
console.log('='.repeat(64));
console.log('1. CORRIDOR A: Persiaran Bernas — comp 3 <-> comp 5246');
console.log('='.repeat(64));

// bridge edge 8211
const bridge = edges[8211];
console.log('bridge road edge 8211:', `${bridge.from} <-> ${bridge.to}, ${bridge.lengthMetres}m, "${bridge.name}"`);
console.log('  endpoint A:', nodeInfo(bridge.from));
console.log('  endpoint B:', nodeInfo(bridge.to));

// all node pairs (comp3, comp5246) with distance — find closest walking nodes between the components
const comp3Nodes = [...walkIds.entries()].filter(([, c]) => c === 3).map(([n]) => n);
const comp5246Nodes = [...walkIds.entries()].filter(([, c]) => c === 5246).map(([n]) => n);
console.log(`\ncomp 3 size: ${comp3Nodes.length} | comp 5246 size: ${comp5246Nodes.length}`);

const pairs = [];
for (const a of comp3Nodes) {
  for (const b of comp5246Nodes) {
    const d = dist(nodes[a], nodes[b]);
    if (d < 60) pairs.push({ a, b, d: Number(d.toFixed(1)) });
  }
}
pairs.sort((x, y) => x.d - y.d);
console.log(`\ncomp3<->comp5246 node pairs under 60m: ${pairs.length}`);
console.log('closest 8:');
for (const p of pairs.slice(0, 8)) {
  console.log(`  nodes ${p.a} <-> ${p.b}: ${p.d}m  ${nodes[p.a].latitude.toFixed(5)},${nodes[p.a].longitude.toFixed(5)} <-> ${nodes[p.b].latitude.toFixed(5)},${nodes[p.b].longitude.toFixed(5)}`);
  console.log(`    A edges: ${(incident.get(p.a) ?? []).map(e => `${e.id}:${e.kind}`).join(', ')}`);
  console.log(`    B edges: ${(incident.get(p.b) ?? []).map(e => `${e.id}:${e.kind}`).join(', ')}`);
}

// does the area have a pedestrian crossing in OSM data? (crossing tags near the bridge)
const osmNew = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/umPaths.new.json'), 'utf8').replace(/^\uFEFF/, ''));
const crossingWays = [];
for (const w of osmNew.elements) {
  if (!Array.isArray(w.geometry)) continue;
  const t = w.tags ?? {};
  if (t.crossing === undefined && t.footway !== 'crossing') continue;
  // near the bridge?
  const near = w.geometry.some(p => Math.hypot((p.lon - nodes[bridge.from].longitude) * LON_M, (p.lat - nodes[bridge.from].latitude) * LAT_M) < 60);
  if (near) crossingWays.push({ wayId: w.id, tags: { crossing: t.crossing, footway: t.footway, tactile: t.tactile_paving, wheelchair: t.wheelchair }, vertexCount: w.geometry.length });
}
console.log(`\nOSM crossing-tagged ways within 60m of the bridge: ${crossingWays.length}`);
for (const c of crossingWays) console.log('  ', JSON.stringify(c));

// ============================================================
// 2. CORRIDOR B: six Persiaran Akal candidate pairs
// ============================================================
console.log('\n' + '='.repeat(64));
console.log('2. CORRIDOR B: Persiaran Akal candidate node pairs');
console.log('='.repeat(64));

// road run nodes: 5506(?) — from 6B, road nodes along the run: 5506/5606/5710/5826/5937/6059/6187; walking nodes 5506, 5516, 5837, 7262
// enumerate systematically: for each road node in the run, nearest walking node
const runRoadNodes = [5506, 5606, 5710, 5826, 5937, 6059, 6187];
const walkNodesAll = [...walkIds.keys()];
const candidates = [];
for (const rn of runRoadNodes) {
  let best = null, bd = Infinity;
  for (const wn of walkNodesAll) {
    const d = dist(nodes[rn], nodes[wn]);
    if (d < bd) { bd = d; best = wn; }
  }
  if (best !== null && bd <= 20) {
    candidates.push({
      roadNode: rn,
      roadCoord: { lat: Number(nodes[rn].latitude.toFixed(6)), lon: Number(nodes[rn].longitude.toFixed(6)) },
      walkNode: best,
      walkCoord: { lat: Number(nodes[best].latitude.toFixed(6)), lon: Number(nodes[best].longitude.toFixed(6)) },
      gap: Number(bd.toFixed(1)),
      roadEdges: (incident.get(rn) ?? []).map(e => `${e.id}:${e.kind}:"${e.name}"`),
      walkEdges: (incident.get(best) ?? []).map(e => `${e.id}:${e.kind}:"${e.name}"`),
      walkComponent: walkIds.get(best),
    });
  }
}
candidates.sort((a, b) => a.gap - b.gap);
console.log(`road-run nodes with a walking node within 20m: ${candidates.length}`);
for (const c of candidates) {
  console.log(`\n  road node ${c.roadNode} (${c.roadCoord.lat},${c.roadCoord.lon}) <-> walk node ${c.walkNode} (${c.walkCoord.lat},${c.walkCoord.lon}): ${c.gap}m (walk comp ${c.walkComponent})`);
  console.log(`    road edges: ${c.roadEdges.join(' | ')}`);
  console.log(`    walk edges: ${c.walkEdges.join(' | ')}`);
}

// OSM context: what do the footways near those walking nodes look like (crossing vs sidewalk)?
// Check OSM ways whose matched edges touch the walking nodes
const walkNodeSet = new Set(candidates.map(c => c.walkNode));
const relevantEdges = new Set();
for (const wn of walkNodeSet) {
  for (const e of incident.get(wn) ?? []) if (e.kind !== 'road') relevantEdges.add(e.id);
}
const osmWayContext = [];
for (const [edgeId, info] of osmMatch.atlasEdgeOsmAccessibility) {
  if (!relevantEdges.has(edgeId)) continue;
  const w = osmNew.elements.find(x => x.id === info.osmWayId);
  if (!w) continue;
  const t = w.tags ?? {};
  osmWayContext.push({ edgeId, wayId: info.osmWayId, highway: t.highway, footway: t.footway, crossing: t.crossing, name: t.name });
}
console.log(`\nOSM context for walking edges at candidate nodes:`);
const seen = new Set();
for (const c of osmWayContext) {
  const key = `${c.wayId}`;
  if (seen.has(key)) continue;
  seen.add(key);
  console.log(`  way ${c.wayId} [${c.highway}] footway=${c.footway ?? '-'} crossing=${c.crossing ?? '-'} "${c.name ?? ''}"`);
}

// ============================================================
// 3. CORRIDOR C: the walking alternative
// ============================================================
console.log('\n' + '='.repeat(64));
console.log('3. CORRIDOR C: Engineering walking alternative (20x simulation)');
console.log('='.repeat(64));

function dij(start, dest, roadMult) {
  const adj = new Map();
  for (const e of edges) {
    const info = osmMatch.getEdgeAccessibility(e.id);
    let el;
    if (e.kind === 'stairway') el = 'blocked';
    else el = ps.getRouteEligibility({ classification: info?.classification ?? 'unknown', accessStatus: info?.accessStatus ?? 'unknown' });
    if (el === 'blocked') continue;
    const mult = el === 'confirmed' ? 1 : (el === 'caution' ? (e.kind === 'road' ? roadMult : 3) : Infinity);
    if (!Number.isFinite(mult)) continue;
    const w = e.lengthMetres * mult;
    if (!adj.has(e.from)) adj.set(e.from, []);
    if (!adj.has(e.to)) adj.set(e.to, []);
    adj.get(e.from).push({ to: e.to, w, eid: e.id });
    adj.get(e.to).push({ to: e.from, w, eid: e.id });
  }
  const dist = new Map([[start, 0]]);
  const prev = new Map();
  const visited = new Set();
  const q = [[0, start]];
  while (q.length) {
    let bi = 0;
    for (let i = 1; i < q.length; i++) if (q[i][0] < q[bi][0]) bi = i;
    const [cost, cur] = q.splice(bi, 1)[0];
    if (visited.has(cur)) continue;
    visited.add(cur);
    if (cur === dest) break;
    for (const { to, w, eid } of adj.get(cur) ?? []) {
      if (visited.has(to)) continue;
      if (cost + w < (dist.get(to) ?? Infinity)) { dist.set(to, cost + w); prev.set(to, { node: cur, eid }); q.push([dist.get(to), to]); }
    }
  }
  if (!dist.has(dest)) return null;
  const eids = [];
  let c = dest;
  while (c !== start) { const p = prev.get(c); eids.push(p.eid); c = p.node; }
  return eids.reverse();
}

const alt5 = dij(7888, 6199, 5);
const alt8 = dij(7888, 6199, 8);
const alt12 = dij(7888, 6199, 12);
const alt20 = dij(7888, 6199, 20);
function describe(eids) {
  let d = 0; const kinds = { road: 0, footpath: 0, coveredWalkway: 0, stairway: 0 };
  for (const id of eids) { const e = atlas.atlasEdges[id]; kinds[e.kind]++; d += e.lengthMetres; }
  return { distance: Number(d.toFixed(1)), edges: eids.length, kinds, edgeIds: eids };
}
const c5 = describe(alt5), c8 = describe(alt8), c12 = describe(alt12), c20 = describe(alt20);
console.log('road 5x :', JSON.stringify({ ...c5, edgeIds: undefined }));
console.log('road 8x :', JSON.stringify({ ...c8, edgeIds: undefined }));
console.log('road 12x:', JSON.stringify({ ...c12, edgeIds: undefined }));
console.log('road 20x:', JSON.stringify({ ...c20, edgeIds: undefined }));
// the multiplier at which the route flips:
console.log(`\nroute flips to walking-dominant between 5x and 20x; check 8x/12x above`);
// walking-only integrity of the 20x alternative: any walking-component breaks?
let breaks = 0;
for (let i = 1; i < alt20.length; i++) {
  const ca = walkIds.get(atlas.atlasEdges[alt20[i - 1]].to);
  const cb = walkIds.get(atlas.atlasEdges[alt20[i]].from);
  // continuity through shared node; both should be same node actually
}
// simpler: verify node continuity
let discontinuities = 0;
for (let i = 0; i < alt20.length - 1; i++) {
  const e1 = atlas.atlasEdges[alt20[i]];
  const e2 = atlas.atlasEdges[alt20[i + 1]];
  const shared = (e1.to === e2.from || e1.to === e2.to || e1.from === e2.from || e1.from === e2.to);
  if (!shared) discontinuities++;
}
console.log(`alternative route node discontinuities: ${discontinuities}`);
// OSM-matched share
const matchedAlt = alt20.filter(id => osmMatch.atlasEdgeOsmAccessibility.has(id)).length;
console.log(`alternative OSM-matched edges: ${matchedAlt} of ${alt20.length}`);
// road runs in the alternative
let roadRun = 0, longest = 0;
for (const id of alt20) {
  if (atlas.atlasEdges[id].kind === 'road') { roadRun += atlas.atlasEdges[id].lengthMetres; longest = Math.max(longest, roadRun); }
  else roadRun = 0;
}
console.log(`alternative longest road run: ${longest.toFixed(1)}m`);

// ============================================================
// 4. Road-only entrance nodes
// ============================================================
console.log('\n' + '='.repeat(64));
console.log('4. Road-only entrance nodes');
console.log('='.repeat(64));

for (const [name, n] of [['Main Library entrance (7888)', 7888], ['PJ Gate (3544)', 3544]]) {
  console.log(`\n${name}:`);
  console.log(`  coordinates: ${nodes[n].latitude.toFixed(6)}, ${nodes[n].longitude.toFixed(6)}`);
  console.log(`  incident edges: ${(incident.get(n) ?? []).map(e => `${e.id}:${e.kind}:"${e.name}" ${e.lengthMetres}m`).join(' | ')}`);
  // nearest walking node
  let best = null, bd = Infinity;
  for (const wn of walkNodesAll) {
    const d = dist(nodes[n], nodes[wn]);
    if (d < bd) { bd = d; best = wn; }
  }
  console.log(`  nearest walking node: ${best} at ${bd.toFixed(1)}m (${nodes[best].latitude.toFixed(6)},${nodes[best].longitude.toFixed(6)})`);
  console.log(`    its edges: ${(incident.get(best) ?? []).map(e => `${e.id}:${e.kind}`).join(', ')}`);
  // OSM-matched context of those walking edges
  const walkEdgeIds = (incident.get(best) ?? []).filter(e => e.kind !== 'road').map(e => e.id);
  const osmIds = walkEdgeIds.map(id => osmMatch.atlasEdgeOsmAccessibility.get(id)?.osmWayId).filter(Boolean);
  const osmWays = osmIds.map(id => osmNew.elements.find(w => w.id === id)).filter(Boolean);
  const tags = osmWays.map(w => { const t = w.tags ?? {}; return `way ${w.id} [${t.highway}${t.footway ? '/' + t.footway : ''}${t.crossing ? '/crossing=' + t.crossing : ''}]`; });
  console.log(`    OSM context: ${tags.join(' | ') || 'none'}`);
}

// ============================================================
// write JSON
// ============================================================
fs.writeFileSync(path.join(__dirname, 'stage6c-walkway-validation.json'), JSON.stringify({
  corridorA: {
    bridgeEdge: { id: 8211, from: bridge.from, to: bridge.to, length: bridge.lengthMetres, name: bridge.name },
    endpointA: nodeInfo(bridge.from),
    endpointB: nodeInfo(bridge.to),
    comp3Size: comp3Nodes.length,
    comp5246Size: comp5246Nodes.length,
    closestPairs: pairs.slice(0, 8).map(p => ({
      a: nodeInfo(p.a), b: nodeInfo(p.b), distance: p.d,
    })),
    osmCrossingsNearBridge: crossingWays,
  },
  corridorB: {
    candidates: candidates.map(c => ({
      roadNode: c.roadNode, roadCoord: c.roadCoord, walkNode: c.walkNode, walkCoord: c.walkCoord,
      gap: c.gap, roadEdges: c.roadEdges, walkEdges: c.walkEdges, walkComponent: c.walkComponent,
    })),
  },
  corridorC: {
    routeAt5x: c5, routeAt8x: c8, routeAt12x: c12, routeAt20x: c20,
    discontinuities, matchedAlt, longestRoadRunMetres: Number(longest.toFixed(1)),
  },
  entranceNodes: {
    library: { node: 7888 },
    pjGate: { node: 3544 },
  },
}, null, 2));
console.log('\nWrote stage6c-walkway-validation.json');
fs.rmSync(OUT, { recursive: true, force: true });
console.log('Cleaned build artifacts.');
