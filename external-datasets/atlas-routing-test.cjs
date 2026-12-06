// Offline verification of the Atlas routing pipeline logic.
// Mirrors src/services/atlasRoutingService.ts using the same data
// and the same cost model, executed under plain Node.
const fs = require('fs');

const g = JSON.parse(fs.readFileSync('src/data/atlas/umGraph.json', 'utf8'));
const osm = JSON.parse(
  fs.readFileSync('src/data/umPaths.json', 'utf8').replace(/^\uFEFF/, '')
);
const buildings = JSON.parse(
  fs.readFileSync('src/data/atlas/umBuildings.json', 'utf8')
);

const nodes = g.nodes;
const edges = g.edges.map((e, i) => ({
  id: i, from: e[0], to: e[1], lengthMetres: e[2], kind: e[3], cls: e[4], name: e[5],
}));

// ---- OSM matching (same rules as atlasOsmService) ----
const CELL = 0.0005, TOL = 15, MIN_RATIO = 0.8;
const LAT_M = 111320, LON_M = 111320 * Math.cos(3.12 * Math.PI / 180);
const grid = new Map();
nodes.forEach((n, i) => {
  const k = Math.floor(n[0] / CELL) + ',' + Math.floor(n[1] / CELL);
  if (!grid.has(k)) grid.set(k, []);
  grid.get(k).push(i);
});
function nearby(lon, lat) {
  const cx = Math.floor(lon / CELL), cy = Math.floor(lat / CELL), out = [];
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      const a = grid.get((cx + dx) + ',' + (cy + dy));
      if (a) out.push(...a);
    }
  return out;
}
const edgeIndex = new Map();
edges.forEach((e) => {
  const k = e.from < e.to ? e.from + ':' + e.to : e.to + ':' + e.from;
  if (!edgeIndex.has(k)) edgeIndex.set(k, []);
  edgeIndex.get(k).push(e);
});
const edgeAcc = new Map();
for (const way of osm.elements) {
  const geom = way.geometry;
  if (!Array.isArray(geom) || geom.length < 2) continue;
  const snapped = [];
  let hits = 0;
  for (const pt of geom) {
    let best = undefined, bestD = Infinity;
    for (const ni of nearby(pt.lon, pt.lat)) {
      const d = Math.hypot(
        Math.abs(nodes[ni][0] - pt.lon) * LON_M,
        Math.abs(nodes[ni][1] - pt.lat) * LAT_M
      );
      if (d < bestD) { bestD = d; best = ni; }
    }
    if (best !== undefined && bestD <= TOL) { snapped.push(best); hits++; }
    else snapped.push(undefined);
  }
  if (hits / geom.length < MIN_RATIO) continue;
  for (let i = 0; i < snapped.length - 1; i++) {
    const a = snapped[i], b = snapped[i + 1];
    if (a === undefined || b === undefined || a === b) continue;
    const es = edgeIndex.get(a < b ? a + ':' + b : b + ':' + a);
    if (es) for (const e of es) if (!edgeAcc.has(e.id)) edgeAcc.set(e.id, way);
  }
}

// ---- classification (mirrors pathService) ----
function classify(tags) {
  if (!tags) return { classification: 'unknown', accessStatus: 'unknown' };
  const highway = (tags.highway || '').toLowerCase();
  const wheelchair = (tags.wheelchair || '').toLowerCase();
  let classification = 'unknown';
  if (highway === 'steps') classification = 'stairs';
  else if (wheelchair === 'no') classification = 'inaccessible';
  else if (wheelchair === 'yes') classification = 'accessible';
  const access = (tags.access || '').toLowerCase();
  const foot = (tags.foot || '').toLowerCase();
  let accessStatus = 'unknown';
  if (['private', 'no', 'permit', 'restricted', 'military'].includes(access) ||
      ['private', 'no', 'permit', 'restricted', 'military'].includes(foot)) {
    accessStatus = 'restricted';
  } else if (['yes', 'permissive', 'designated'].includes(access) ||
             ['yes', 'permissive', 'designated'].includes(foot)) {
    accessStatus = 'unrestricted';
  }
  return { classification, accessStatus };
}
function eligibilityOf(edge) {
  const way = edgeAcc.get(edge.id);
  if (!way) return 'caution'; // unknown -> caution, same as existing logic
  const { classification, accessStatus } = classify(way.tags);
  if (accessStatus === 'restricted') return 'blocked';
  if (classification === 'stairs' || classification === 'inaccessible') return 'blocked';
  if (classification === 'accessible' && accessStatus === 'unrestricted') return 'confirmed';
  return 'caution';
}

// ---- adjacency ----
const adj = new Map();
nodes.forEach((_, i) => adj.set(i, []));
edges.forEach((e) => {
  adj.get(e.from).push({ edge: e, neighbour: e.to });
  adj.get(e.to).push({ edge: e, neighbour: e.from });
});

// ---- Dijkstra (same cost model) ----
function routeBetween(start, dest) {
  const N = nodes.length;
  const dist = new Float64Array(N).fill(Infinity);
  const prevNode = new Int32Array(N).fill(-1);
  const prevEdge = new Int32Array(N).fill(-1);
  const visited = new Uint8Array(N);
  dist[start] = 0;
  const queue = [[0, start]];
  while (queue.length) {
    let bi = 0;
    for (let i = 1; i < queue.length; i++) if (queue[i][0] < queue[bi][0]) bi = i;
    const [cost, cur] = queue.splice(bi, 1)[0];
    if (visited[cur]) continue;
    visited[cur] = 1;
    if (cur === dest) break;
    for (const { edge, neighbour } of adj.get(cur)) {
      if (visited[neighbour]) continue;
      const el = eligibilityOf(edge);
      if (el === 'blocked') continue;
      const step = el === 'confirmed' ? edge.lengthMetres : edge.lengthMetres * 3;
      if (cost + step < dist[neighbour]) {
        dist[neighbour] = cost + step;
        prevNode[neighbour] = cur;
        prevEdge[neighbour] = edge.id;
        queue.push([dist[neighbour], neighbour]);
      }
    }
  }
  if (!Number.isFinite(dist[dest])) return null;
  const pathNodes = [dest], pathEdges = [];
  let c = dest;
  while (c !== start) {
    pathEdges.push(prevEdge[c]);
    pathNodes.push(prevNode[c]);
    c = prevNode[c];
  }
  return { pathNodes: pathNodes.reverse(), pathEdges: pathEdges.reverse(), cost: dist[dest] };
}

// ---- TESTS ----
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name, extra ?? ''); }
  else { fail++; console.log('FAIL', name, extra ?? ''); }
}

// T1: match stats
check('T1 OSM edges matched = 1429 (7.3%)', edgeAcc.size === 1429, `got ${edgeAcc.size}`);

// T2: route between the two existing hardcoded destinations
const lib = buildings.features.find(f => f.properties.osm_note === undefined &&
  f.properties.center && Math.abs(f.properties.center[1] - 3.1203572) < 0.0001);
// find by proximity: Main Library centre 3.1203572,101.6540619; Science Dean 3.1222780,101.6538409
function nearestNode(lat, lon) {
  let best = -1, bestD = Infinity;
  for (let i = 0; i < nodes.length; i++) {
    const d = Math.hypot(Math.abs(nodes[i][0] - lon) * LON_M, Math.abs(nodes[i][1] - lat) * LAT_M);
    if (d < bestD) { bestD = d; best = i; }
  }
  return { node: best, dist: bestD };
}
const libNode = nearestNode(3.1203572, 101.6540619);
const sciNode = nearestNode(3.122278, 101.6538409);
const r1 = routeBetween(libNode.node, sciNode.node);
check('T2 route Library -> Science Dean exists', r1 !== null,
  r1 ? `${r1.pathNodes.length} nodes, ${(r1.pathEdges.reduce((s, ei) => s + edges[ei].lengthMetres, 0)).toFixed(0)} m` : 'no route');

// T3: route to a building entrance_node
const fsktm = buildings.features.find(f => f.properties.id === 'rel/7088374');
check('T3 FSKTM building found with entrance', !!fsktm && Number.isInteger(fsktm.properties.entrance_node));
const demoNode = nearestNode(3.1200, 101.6544);
const r2 = routeBetween(demoNode.node, fsktm.properties.entrance_node);
check('T3 route demo -> FSKTM entrance exists', r2 !== null,
  r2 ? `${r2.pathNodes.length} nodes, ${(r2.pathEdges.reduce((s, ei) => s + edges[ei].lengthMetres, 0)).toFixed(0)} m` : 'no route');

// T4: route uses entrance node exactly
check('T4 route destination node === entrance_node', r2 && r2.pathNodes[r2.pathNodes.length - 1] === fsktm.properties.entrance_node);

// T5: unknown vs confirmed edges remain distinguishable
const unverified = r2.pathEdges.filter(ei => !edgeAcc.has(ei)).length;
const confirmed = r2.pathEdges.filter(ei => {
  const w = edgeAcc.get(ei);
  if (!w) return false;
  const { classification, accessStatus } = classify(w.tags);
  return classification === 'accessible' && accessStatus === 'unrestricted';
}).length;
console.log('  T5 detail: unverified edges on route:', unverified, 'of', r2.pathEdges.length, '| confirmed:', confirmed);

// T6: tactile survey intact
const tactile = JSON.parse(
  fs.readFileSync('src/data/umTactileSurveyDraft.json', 'utf8').replace(/^\uFEFF/, '')
);
check('T6 tactile paths === 24', tactile.features.length === 24, `got ${tactile.features.length}`);
const coordCount = tactile.features.reduce((s, f) => s + f.coordinates.length, 0);
check('T6 tactile coordinates === 157', coordCount === 157, `got ${coordCount}`);

// T7: PJ gate entrance node resolves to gate location
const pj = nodes[3544];
check('T7 node 3544 = PJ gate location',
  Math.abs(pj[0] - 101.651094) < 0.001 && Math.abs(pj[1] - 3.11578) < 0.001);

// T8: multi-hop route across campus (KL gate to PJ gate)
const klGateNode = 10179;
const r3 = routeBetween(klGateNode, 3544);
check('T8 route KL gate -> PJ gate exists', r3 !== null,
  r3 ? `${r3.pathNodes.length} nodes, ${(r3.pathEdges.reduce((s, ei) => s + edges[ei].lengthMetres, 0)).toFixed(0)} m` : 'no route');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
