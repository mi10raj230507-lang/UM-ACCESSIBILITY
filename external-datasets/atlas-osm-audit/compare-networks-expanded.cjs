// ============================================================
// Stage 3B: Atlas ↔ expanded OSM (umPaths.new.json) comparison
// ============================================================
// READ-ONLY audit. Same methodology as Stage 3's compare-networks.cjs
// (point-to-segment distance, thresholds 2/5/10/15 m, grid
// acceleration), applied to the expanded OSM dataset
// src/data/umPaths.new.json (~2,058 ways, wider bbox).
//
// Additional Stage 3B analyses:
//   - geographic overlap between the two datasets' bboxes/areas
//   - OSM-only path identification (reverse direction)
//   - duplicate geometry detection
//   - walking-subgraph component analysis (size distribution,
//     classification of what each component is, and whether
//     disconnection is caused by topology or by the exclusion of
//     road edges)
//   - routing reachability between representative components,
//     using the FULL Atlas graph (all edge kinds) as the offline
//     routing service does.
//
// Usage: node compare-networks-expanded.cjs
// ============================================================

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const ATLAS_GRAPH = path.join(ROOT, 'src', 'data', 'atlas', 'umGraph.json');
const OSM_PATHS_NEW = path.join(ROOT, 'src', 'data', 'umPaths.new.json');
const OUT_JSON = path.join(__dirname, 'comparison-results-3b.json');
const OUT_DETAIL = path.join(__dirname, 'comparison-detail-3b.json');

const METRES_PER_DEG_LAT = 111320;
const METRES_PER_DEG_LON = 111320 * Math.cos((3.12 * Math.PI) / 180);
const CELL_DEGREES = 0.0005;
const SEARCH_RADIUS_CELLS = 2;
const THRESHOLDS = [2, 5, 10, 15];
const WALKING_KINDS = new Set([1, 2, 3]);
const KIND_NAMES = { 0: 'road', 1: 'footpath', 2: 'coveredWalkway', 3: 'stairway' };

// --------------- load data ---------------
console.log('Loading datasets...');
const graph = JSON.parse(fs.readFileSync(ATLAS_GRAPH, 'utf8'));
const osmRaw = JSON.parse(
  fs.readFileSync(OSM_PATHS_NEW, 'utf8').replace(/^\uFEFF/, '')
);
const nodes = graph.nodes;
const osmWays = osmRaw.elements.filter(
  (e) => Array.isArray(e.geometry) && e.geometry.length >= 2
);

const atlasWalking = graph.edges
  .map((e, i) => ({ id: i, from: e[0], to: e[1], kind: e[3], name: e[5] }))
  .filter((e) => WALKING_KINDS.has(e.kind));

console.log(`Atlas walking edges: ${atlasWalking.length}`);
console.log(`Expanded OSM ways: ${osmWays.length}`);

// OSM bbox
let mnLat = 999, mxLat = -999, mnLon = 999, mxLon = -999;
for (const w of osmWays) for (const p of w.geometry) {
  mnLat = Math.min(mnLat, p.lat); mxLat = Math.max(mxLat, p.lat);
  mnLon = Math.min(mnLon, p.lon); mxLon = Math.max(mxLon, p.lon);
}
const OSM_BBOX = { south: mnLat, west: mnLon, north: mxLat, east: mxLon };
console.log('Expanded OSM bbox:', JSON.stringify(OSM_BBOX));

// Atlas bbox
let amnLat = 999, amxLat = -999, amnLon = 999, amxLon = -999;
for (const n of nodes) {
  amnLat = Math.min(amnLat, n[1]); amxLat = Math.max(amxLat, n[1]);
  amnLon = Math.min(amnLon, n[0]); amxLon = Math.max(amxLon, n[0]);
}
const ATLAS_BBOX = { south: amnLat, west: amnLon, north: amxLat, east: amxLon };

// Geographic overlap (intersection bbox area vs union)
const inter = {
  south: Math.max(OSM_BBOX.south, ATLAS_BBOX.south),
  west: Math.max(OSM_BBOX.west, ATLAS_BBOX.west),
  north: Math.min(OSM_BBOX.north, ATLAS_BBOX.north),
  east: Math.min(OSM_BBOX.east, ATLAS_BBOX.east),
};
const area = (b) => Math.max(0, b.north - b.south) * Math.max(0, b.east - b.west);
const osmArea = area(OSM_BBOX);
const atlasArea = area(ATLAS_BBOX);
const interArea = area(inter);
console.log(`bbox overlap: OSM ${osmArea.toFixed(6)} deg2, Atlas ${atlasArea.toFixed(6)} deg2, intersection ${interArea.toFixed(6)} deg2 (${(100 * interArea / osmArea).toFixed(1)}% of OSM bbox, ${(100 * interArea / atlasArea).toFixed(1)}% of Atlas bbox)`);

// --------------- grid over OSM segments ---------------
const osmSegments = [];
for (const way of osmWays) {
  for (let i = 0; i < way.geometry.length - 1; i++) {
    osmSegments.push({
      wayId: way.id,
      a: [way.geometry[i].lon, way.geometry[i].lat],
      b: [way.geometry[i + 1].lon, way.geometry[i + 1].lat],
    });
  }
}
console.log(`Expanded OSM segments: ${osmSegments.length}`);

const grid = new Map();
function cellKey(lon, lat) {
  return `${Math.floor(lon / CELL_DEGREES)},${Math.floor(lat / CELL_DEGREES)}`;
}
for (let si = 0; si < osmSegments.length; si++) {
  const { a, b } = osmSegments[si];
  const key = cellKey((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  if (!grid.has(key)) grid.set(key, []);
  grid.get(key).push(si);
}
function nearbySegments(lon, lat) {
  const cx = Math.floor(lon / CELL_DEGREES);
  const cy = Math.floor(lat / CELL_DEGREES);
  const out = [];
  for (let dx = -SEARCH_RADIUS_CELLS; dx <= SEARCH_RADIUS_CELLS; dx++) {
    for (let dy = -SEARCH_RADIUS_CELLS; dy <= SEARCH_RADIUS_CELLS; dy++) {
      const arr = grid.get(`${cx + dx},${cy + dy}`);
      if (arr) out.push(...arr);
    }
  }
  return out;
}

function pointToSegmentMetres(p, a, b) {
  const px = p[0] * METRES_PER_DEG_LON, py = p[1] * METRES_PER_DEG_LAT;
  const ax = a[0] * METRES_PER_DEG_LON, ay = a[1] * METRES_PER_DEG_LAT;
  const bx = b[0] * METRES_PER_DEG_LON, by = b[1] * METRES_PER_DEG_LAT;
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = 0;
  if (len2 > 0) {
    t = ((px - ax) * dx + (py - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
  }
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function nearestOsmDistanceMetres(lon, lat) {
  let best = Infinity;
  let bestWayId = null;
  for (const si of nearbySegments(lon, lat)) {
    const seg = osmSegments[si];
    const d = pointToSegmentMetres([lon, lat], seg.a, seg.b);
    if (d < best) { best = d; bestWayId = seg.wayId; }
  }
  return { distance: best, wayId: bestWayId };
}

// --------------- Atlas walking edge → OSM matching ---------------
console.log('Matching Atlas walking edges to expanded OSM...');
const edgeResults = new Map();
for (const edge of atlasWalking) {
  const a = nodes[edge.from];
  const b = nodes[edge.to];
  const da = nearestOsmDistanceMetres(a[0], a[1]);
  const db = nearestOsmDistanceMetres(b[0], b[1]);
  const segDist = Math.max(da.distance, db.distance);
  edgeResults.set(edge.id, {
    edgeId: edge.id,
    from: edge.from,
    to: edge.to,
    kind: KIND_NAMES[edge.kind],
    name: edge.name,
    // null-safe: null = Infinity in JSON output
    distanceMetres: Number.isFinite(segDist) ? Number(segDist.toFixed(2)) : null,
    matchedOsmWayId: da.distance <= db.distance ? da.wayId : db.wayId,
  });
}

// --------------- reverse: OSM way → Atlas walking ---------------
console.log('Matching expanded OSM ways to Atlas walking edges...');
const atlasSegGrid = new Map();
const atlasWalkSegments = atlasWalking.map((e) => ({
  edgeId: e.id, a: nodes[e.from], b: nodes[e.to],
}));
for (let i = 0; i < atlasWalkSegments.length; i++) {
  const { a, b } = atlasWalkSegments[i];
  const key = cellKey((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  if (!atlasSegGrid.has(key)) atlasSegGrid.set(key, []);
  atlasSegGrid.get(key).push(i);
}
function nearbyAtlasSegments(lon, lat) {
  const cx = Math.floor(lon / CELL_DEGREES);
  const cy = Math.floor(lat / CELL_DEGREES);
  const out = [];
  for (let dx = -SEARCH_RADIUS_CELLS; dx <= SEARCH_RADIUS_CELLS; dx++) {
    for (let dy = -SEARCH_RADIUS_CELLS; dy <= SEARCH_RADIUS_CELLS; dy++) {
      const arr = atlasSegGrid.get(`${cx + dx},${cy + dy}`);
      if (arr) out.push(...arr);
    }
  }
  return out;
}
function nearestAtlasDistanceMetres(lon, lat) {
  let best = Infinity;
  let bestEdgeId = null;
  for (const si of nearbyAtlasSegments(lon, lat)) {
    const seg = atlasWalkSegments[si];
    const d = pointToSegmentMetres([lon, lat], seg.a, seg.b);
    if (d < best) { best = d; bestEdgeId = seg.edgeId; }
  }
  return { distance: best, edgeId: bestEdgeId };
}

// NOTE for reverse check: Atlas ROAD edges were excluded from the
// walking subgraph. OSM ways that follow roads (service streets)
// will look "uncovered" even when the Atlas graph has the road.
// To fairly identify OSM-only paths, check against ALL Atlas edges.
const atlasAllSegGrid = new Map();
const atlasAllSegments = graph.edges.map((e, i) => ({
  edgeId: i, a: nodes[e[0]], b: nodes[e[1]], kind: e[3],
}));
for (let i = 0; i < atlasAllSegments.length; i++) {
  const { a, b } = atlasAllSegments[i];
  const key = cellKey((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  if (!atlasAllSegGrid.has(key)) atlasAllSegGrid.set(key, []);
  atlasAllSegGrid.get(key).push(i);
}
function nearbyAllAtlasSegments(lon, lat) {
  const cx = Math.floor(lon / CELL_DEGREES);
  const cy = Math.floor(lat / CELL_DEGREES);
  const out = [];
  for (let dx = -SEARCH_RADIUS_CELLS; dx <= SEARCH_RADIUS_CELLS; dx++) {
    for (let dy = -SEARCH_RADIUS_CELLS; dy <= SEARCH_RADIUS_CELLS; dy++) {
      const arr = atlasAllSegGrid.get(`${cx + dx},${cy + dy}`);
      if (arr) out.push(...arr);
    }
  }
  return out;
}
function nearestAllAtlasDistanceMetres(lon, lat) {
  let best = Infinity;
  let bestKind = null;
  for (const si of nearbyAllAtlasSegments(lon, lat)) {
    const seg = atlasAllSegments[si];
    const d = pointToSegmentMetres([lon, lat], seg.a, seg.b);
    if (d < best) { best = d; bestKind = seg.kind; }
  }
  return { distance: best, kind: bestKind };
}

const osmWayResults = new Map();
const osmOnlyWays = [];
for (const way of osmWays) {
  let near = 0;
  let worst = 0;
  for (const pt of way.geometry) {
    const { distance } = nearestAtlasDistanceMetres(pt.lon, pt.lat);
    if (distance <= 15) near++;
    if (distance > worst) worst = distance;
  }
  const ratio = near / way.geometry.length;
  const r = {
    osmWayId: way.id,
    vertexCount: way.geometry.length,
    nearVertexRatio: Number(ratio.toFixed(3)),
    worstVertexDistanceMetres: Number.isFinite(worst) ? Number(worst.toFixed(1)) : null,
    highway: way.tags?.highway,
    classification: ratio >= 0.8 ? 'covered' : ratio >= 0.3 ? 'partially-covered' : 'not-covered',
  };
  osmWayResults.set(way.id, r);
  if (r.classification !== 'covered') osmOnlyWays.push(r);
}

// For not-covered ways: is the geometry present in the FULL Atlas
// graph (roads included)? Distinguishes "Atlas walking filter
// excluded it" from "truly absent from Atlas".
for (const r of osmOnlyWays) {
  const way = osmWays.find((w) => w.id === r.osmWayId);
  let nearAll = 0;
  let bestKind = null;
  for (const pt of way.geometry) {
    const { distance, kind } = nearestAllAtlasDistanceMetres(pt.lon, pt.lat);
    if (distance <= 15) nearAll++;
    if (bestKind === null) bestKind = kind;
  }
  r.fullGraphNearRatio = Number((nearAll / way.geometry.length).toFixed(3));
  r.inFullAtlasGraph = nearAll / way.geometry.length >= 0.8;
}

// --------------- duplicates ---------------
console.log('Detecting duplicate geometries...');
const pairCount = new Map();
for (const edge of atlasWalking) {
  const key = edge.from < edge.to ? `${edge.from}:${edge.to}` : `${edge.to}:${edge.from}`;
  pairCount.set(key, (pairCount.get(key) ?? 0) + 1);
}
const parallelEdges = [...pairCount.entries()]
  .filter(([, count]) => count > 1)
  .map(([nodePair, count]) => ({ nodePair, count }));

const coordKey = (p) => `${p[0].toFixed(7)},${p[1].toFixed(7)}`;
const coordPairMap = new Map();
for (const seg of atlasWalkSegments) {
  const ka = coordKey(seg.a), kb = coordKey(seg.b);
  const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
  if (!coordPairMap.has(key)) coordPairMap.set(key, []);
  coordPairMap.get(key).push(seg.edgeId);
}
const coincidentSegments = [...coordPairMap.entries()]
  .filter(([, ids]) => ids.length > 1)
  .map(([segment, edgeIds]) => ({ segment, edgeIds }));

// --------------- Atlas walking component analysis ---------------
console.log('Analysing walking-subgraph components (walking edges only)...');
const walkAdj = new Map();
for (const edge of atlasWalking) {
  if (!walkAdj.has(edge.from)) walkAdj.set(edge.from, []);
  if (!walkAdj.has(edge.to)) walkAdj.set(edge.to, []);
  walkAdj.get(edge.from).push(edge.to);
  walkAdj.get(edge.to).push(edge.from);
}
const visitedNodes = new Set();
const walkComponents = [];
for (const startNode of walkAdj.keys()) {
  if (visitedNodes.has(startNode)) continue;
  const component = [];
  const queue = [startNode];
  visitedNodes.add(startNode);
  let qi = 0;
  while (qi < queue.length) {
    const current = queue[qi++];
    component.push(current);
    for (const nb of walkAdj.get(current) ?? []) {
      if (!visitedNodes.has(nb)) { visitedNodes.add(nb); queue.push(nb); }
    }
  }
  walkComponents.push(component);
}
walkComponents.sort((a, b) => b.length - a.length);

// For each component: geographic centre + is it connected to the
// giant component when ROAD edges are included (topology vs filter)?
const fullAdj = new Map();
for (let i = 0; i < graph.edges.length; i++) {
  const e = graph.edges[i];
  if (!fullAdj.has(e[0])) fullAdj.set(e[0], []);
  if (!fullAdj.has(e[1])) fullAdj.set(e[1], []);
  fullAdj.get(e[0]).push(e[1]);
  fullAdj.get(e[1]).push(e[0]);
}
// full-graph components
const fullVisited = new Set();
const fullComponents = [];
const nodeToFullComponent = new Map();
for (const startNode of fullAdj.keys()) {
  if (fullVisited.has(startNode)) continue;
  const component = [];
  const queue = [startNode];
  fullVisited.add(startNode);
  let qi = 0;
  while (qi < queue.length) {
    const current = queue[qi++];
    component.push(current);
    nodeToFullComponent.set(current, fullComponents.length);
    for (const nb of fullAdj.get(current) ?? []) {
      if (!fullVisited.has(nb)) { fullVisited.add(nb); queue.push(nb); }
    }
  }
  fullComponents.push(component);
}

// classify each walking component
const giantCompId = nodeToFullComponent.get(walkComponents[0][0]);
const componentAnalysis = walkComponents.map((comp, idx) => {
  const fullId = nodeToFullComponent.get(comp[0]);
  let sumLon = 0, sumLat = 0;
  for (const n of comp) { sumLon += nodes[n][0]; sumLat += nodes[n][1]; }
  return {
    rank: idx + 1,
    nodeCount: comp.length,
    center: {
      longitude: Number((sumLon / comp.length).toFixed(6)),
      latitude: Number((sumLat / comp.length).toFixed(6)),
    },
    connectedInFullGraph: fullId === giantCompId,
    isGiant: idx === 0,
  };
});

// size distribution buckets
const sizes = walkComponents.map((c) => c.length);
const sizeBuckets = { '1': 0, '2-5': 0, '6-20': 0, '21-100': 0, '101+': 0 };
for (const s of sizes) {
  if (s === 1) sizeBuckets['1']++;
  else if (s <= 5) sizeBuckets['2-5']++;
  else if (s <= 20) sizeBuckets['6-20']++;
  else if (s <= 100) sizeBuckets['21-100']++;
  else sizeBuckets['101+']++;
}

// What are the non-giant components? Cross-reference building
// entrance nodes and POI entrances for context.
const buildingsRaw = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src', 'data', 'atlas', 'umBuildings.json'), 'utf8')
);
const entranceToBuilding = new Map();
for (const f of buildingsRaw.features) {
  entranceToBuilding.set(f.properties.entrance_node, f.properties.name);
}
const contextRaw = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'external-datasets', 'um-3d-atlas', 'um_context.geojson'), 'utf8')
);
const entranceToPoi = new Map();
for (const p of contextRaw.pois.features) {
  if (p.properties.entrance_node !== undefined) {
    entranceToPoi.set(p.properties.entrance_node, p.properties.name);
  }
}

const componentContext = componentAnalysis.slice(1, 41).map((c) => {
  const compNodes = walkComponents[c.rank - 1];
  const buildingNames = new Set();
  const poiNames = new Set();
  for (const n of compNodes) {
    if (entranceToBuilding.has(n)) buildingNames.add(entranceToBuilding.get(n));
    if (entranceToPoi.has(n)) poiNames.add(entranceToPoi.get(n));
  }
  return {
    ...c,
    nearbyBuildings: [...buildingNames].slice(0, 4),
    nearbyPois: [...poiNames].slice(0, 3),
  };
});

// --------------- routing reachability test ---------------
// Replicates atlasRoutingService behaviour: Dijkstra over the FULL
// Atlas graph (all kinds), with blocked edges excluded (stairways
// with class 0 + OSM-tagged restricted/inaccessible ways from
// umPaths.json matching — reuse the simple rule from the module:
// unmatched -> caution).
console.log('Building routing adjacency (full graph, kind 3 stairways with class 0 are blocked)...');

// OSM accessibility matching from umPaths.json (the active dataset
// used by atlasOsmService) — reimplemented compactly here.
const osmActive = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src', 'data', 'umPaths.json'), 'utf8').replace(/^\uFEFF/, '')
);
const activeGrid = new Map();
const activeSegs = [];
for (const w of osmActive.elements) {
  if (!Array.isArray(w.geometry)) continue;
  for (let i = 0; i < w.geometry.length - 1; i++) {
    activeSegs.push({ wayId: w.id, a: [w.geometry[i].lon, w.geometry[i].lat], b: [w.geometry[i + 1].lon, w.geometry[i + 1].lat] });
  }
}
for (let i = 0; i < activeSegs.length; i++) {
  const { a, b } = activeSegs[i];
  const key = cellKey((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  if (!activeGrid.has(key)) activeGrid.set(key, []);
  activeGrid.get(key).push(i);
}
function nearestActiveWay(lon, lat) {
  const cx = Math.floor(lon / CELL_DEGREES), cy = Math.floor(lat / CELL_DEGREES);
  let best = Infinity, bestWay = null;
  for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
    const arr = activeGrid.get(`${cx + dx},${cy + dy}`);
    if (!arr) continue;
    for (const si of arr) {
      const seg = activeSegs[si];
      const d = pointToSegmentMetres([lon, lat], seg.a, seg.b);
      if (d < best) { best = d; bestWay = seg.wayId; }
    }
  }
  return { distance: best, wayId: bestWay };
}

// edge accessibility: for Atlas edge, check if both endpoints snap
// to the same active OSM way within 15 m
const edgeAccessibility = new Map();
for (let i = 0; i < graph.edges.length; i++) {
  const e = graph.edges[i];
  const a = nodes[e[0]], b = nodes[e[1]];
  const wa = nearestActiveWay(a[0], a[1]);
  const wb = nearestActiveWay(b[0], b[1]);
  if (wa.distance <= 15 && wb.distance <= 15 && wa.wayId === wb.wayId) {
    edgeAccessibility.set(i, wa.wayId);
  }
}
// way tags
const wayTags = new Map();
for (const w of osmActive.elements) wayTags.set(w.id, w.tags ?? {});

function eligibility(edgeIndex) {
  const e = graph.edges[edgeIndex];
  // Atlas stairways class 0 = blocked
  if (e[3] === 3 && e[4] === 0) return 'blocked';
  const wayId = edgeAccessibility.get(edgeIndex);
  if (wayId === undefined) return 'caution';
  const t = wayTags.get(wayId) ?? {};
  const hw = (t.highway || '').toLowerCase();
  const wc = (t.wheelchair || '').toLowerCase();
  const ac = (t.access || '').toLowerCase();
  const ft = (t.foot || '').toLowerCase();
  if (['private','no','permit','restricted','military'].includes(ac) ||
      ['private','no','permit','restricted','military'].includes(ft)) return 'blocked';
  if (hw === 'steps' || wc === 'no') return 'blocked';
  if (wc === 'yes' && ['yes','permissive','designated'].includes(ac || ft || '')) return 'confirmed';
  if (wc === 'yes' && (ac === undefined || ac === '') && (ft === undefined || ft === '')) return 'caution';
  return 'caution';
}

// routing adjacency with eligibility filter
const routeAdj = new Map();
for (let i = 0; i < graph.edges.length; i++) {
  const e = graph.edges[i];
  const el = eligibility(i);
  if (el === 'blocked') continue;
  if (!routeAdj.has(e[0])) routeAdj.set(e[0], []);
  if (!routeAdj.has(e[1])) routeAdj.set(e[1], []);
  routeAdj.get(e[0]).push({ to: e[1], len: e[2], el });
  routeAdj.get(e[1]).push({ to: e[0], len: e[2], el });
}

function dijkstra(start, dest) {
  const dist = new Map([[start, 0]]);
  const prev = new Map();
  const visited = new Set();
  const queue = [[0, start]];
  while (queue.length) {
    let bi = 0;
    for (let i = 1; i < queue.length; i++) if (queue[i][0] < queue[bi][0]) bi = i;
    const [cost, cur] = queue.splice(bi, 1)[0];
    if (visited.has(cur)) continue;
    visited.add(cur);
    if (cur === dest) break;
    for (const { to, len, el } of routeAdj.get(cur) ?? []) {
      if (visited.has(to)) continue;
      const step = el === 'confirmed' ? len : len * 3;
      if (cost + step < (dist.get(to) ?? Infinity)) {
        dist.set(to, cost + step);
        prev.set(to, cur);
        queue.push([dist.get(to), to]);
      }
    }
  }
  return dist.has(dest) ? { cost: dist.get(dest), prev, dist } : null;
}

// Representative routing tests:
// 1. giant walking component center -> a small component's node
// 2. PJ gate (3544) -> KL gate (10179) - both in walking network?
// 3. Library area -> medical area (across campus)
function nodeOf(lat, lon) {
  let best = -1, bestD = Infinity;
  for (let i = 0; i < nodes.length; i++) {
    const d = Math.hypot(Math.abs(nodes[i][0] - lon) * METRES_PER_DEG_LON, Math.abs(nodes[i][1] - lat) * METRES_PER_DEG_LAT);
    if (d < bestD) { bestD = d; best = i; }
  }
  return { node: best, dist: bestD };
}

const routingTests = [];
// test A: giant component -> a medium disconnected component
const mediumComp = componentAnalysis.find((c) => !c.isGiant && c.nodeCount >= 6 && c.nodeCount <= 20);
if (mediumComp) {
  const compNodes = walkComponents[mediumComp.rank - 1];
  const giantCenterNode = nodeOf(3.12, 101.6544).node;
  const r = dijkstra(giantCenterNode, compNodes[0]);
  routingTests.push({
    test: 'giant-component-center -> medium disconnected walking component',
    from: { node: giantCenterNode, label: 'campus center (giant component)' },
    to: { node: compNodes[0], label: mediumComp.nearbyBuildings?.[0] ?? `walking component #${mediumComp.rank} (${mediumComp.nodeCount} nodes)` },
    reachable: r !== null,
    distanceMetres: r ? Number((r.cost).toFixed(1)) : null,
    note: r ? 'reachable via FULL Atlas graph (roads bridge the walking fragments)' : 'not reachable even in full graph',
  });
}
// test B: PJ gate -> KL gate
{
  const r = dijkstra(3544, 10179);
  routingTests.push({
    test: 'PJ gate (node 3544) -> KL gate (node 10179)',
    from: { node: 3544, label: 'PJ gate' },
    to: { node: 10179, label: 'KL gate' },
    reachable: r !== null,
    distanceMetres: r ? Number(r.cost.toFixed(1)) : null,
  });
}
// test C: library -> medical (existing destinations)
{
  const lib = nodeOf(3.1203572, 101.6540619);
  const med = nodeOf(3.1390, 101.6613); // northern medical edge
  const r = dijkstra(lib.node, med.node);
  routingTests.push({
    test: 'Main Library -> northern medical campus area',
    from: { node: lib.node, label: 'Main Library centre (nearest node)' },
    to: { node: med.node, label: 'medical area northern node' },
    reachable: r !== null,
    distanceMetres: r ? Number(r.cost.toFixed(1)) : null,
  });
}
// test D: to a small isolated component (1-2 nodes)
{
  const smallComp = componentAnalysis.find((c) => !c.isGiant && c.nodeCount <= 2);
  if (smallComp) {
    const compNodes = walkComponents[smallComp.rank - 1];
    const giantCenterNode = nodeOf(3.12, 101.6544).node;
    const r = dijkstra(giantCenterNode, compNodes[0]);
    routingTests.push({
      test: 'giant-component-center -> smallest isolated walking component',
      from: { node: giantCenterNode, label: 'campus center' },
      to: { node: compNodes[0], label: `isolated component (${smallComp.nodeCount} node(s))` },
      reachable: r !== null,
      distanceMetres: r ? Number(r.cost.toFixed(1)) : null,
      note: r ? 'reachable via full graph' : 'not reachable in full graph either',
    });
  }
}

// --------------- threshold coverage ---------------
const thresholdCoverage = {};
for (const t of THRESHOLDS) {
  let count = 0;
  for (const r of edgeResults.values()) {
    if (r.distanceMetres !== null && r.distanceMetres <= t) count++;
  }
  thresholdCoverage[`${t}m`] = {
    matchedEdges: count,
    percentage: Number(((count / atlasWalking.length) * 100).toFixed(1)),
  };
}

let strong = 0, possible = 0, none = 0;
const unmatchedSamples = [];
for (const r of edgeResults.values()) {
  if (r.distanceMetres !== null && r.distanceMetres <= 2) { strong++; r.classification = 'strong-overlap'; }
  else if (r.distanceMetres !== null && r.distanceMetres <= 15) { possible++; r.classification = 'possible-overlap'; }
  else { none++; r.classification = 'no-osm-match'; if (unmatchedSamples.length < 200) unmatchedSamples.push(r); }
}

const osmCoverage = { covered: 0, 'partially-covered': 0, 'not-covered': 0 };
for (const r of osmWayResults.values()) osmCoverage[r.classification]++;

// inside expanded bbox?
let unmatchedInside = 0, unmatchedOutside = 0;
for (const r of edgeResults.values()) {
  if (r.classification !== 'no-osm-match') continue;
  const a = nodes[r.from];
  const inside = a[1] >= OSM_BBOX.south && a[1] <= OSM_BBOX.north && a[0] >= OSM_BBOX.west && a[0] <= OSM_BBOX.east;
  if (inside) unmatchedInside++; else unmatchedOutside++;
}

// --------------- write results ---------------
const results = {
  metadata: {
    stage: '3B',
    generatedAt: new Date().toISOString(),
    atlasGraphFile: 'src/data/atlas/umGraph.json',
    osmPathsFile: 'src/data/umPaths.new.json (expanded dataset)',
    atlasWalkingEdges: atlasWalking.length,
    osmWays: osmWays.length,
    osmSegments: osmSegments.length,
    method: 'same as Stage 3: max endpoint distance to nearest OSM segment, thresholds 2/5/10/15 m, grid-accelerated',
  },
  geographicOverlap: {
    osmBbox: OSM_BBOX,
    atlasBbox: ATLAS_BBOX,
    intersectionBbox: inter,
    osmBboxAreaDeg2: Number(osmArea.toFixed(6)),
    atlasBboxAreaDeg2: Number(atlasArea.toFixed(6)),
    intersectionAreaDeg2: Number(interArea.toFixed(6)),
    intersectionPctOfOsmBbox: Number((100 * interArea / osmArea).toFixed(1)),
    intersectionPctOfAtlasBbox: Number((100 * interArea / atlasArea).toFixed(1)),
  },
  atlasWalkingEdgeCoverage: thresholdCoverage,
  atlasEdgeClassification: {
    strongOverlap: { count: strong, percentage: Number(((strong / atlasWalking.length) * 100).toFixed(1)) },
    possibleOverlap: { count: possible, percentage: Number(((possible / atlasWalking.length) * 100).toFixed(1)) },
    noOsmMatch: { count: none, percentage: Number(((none / atlasWalking.length) * 100).toFixed(1)) },
    noOsmMatchInsideOsmBbox: unmatchedInside,
    noOsmMatchOutsideOsmBbox: unmatchedOutside,
  },
  osmWayCoverage: {
    counts: osmCoverage,
    percentages: {
      covered: Number(((osmCoverage.covered / osmWays.length) * 100).toFixed(1)),
      partiallyCovered: Number(((osmCoverage['partially-covered'] / osmWays.length) * 100).toFixed(1)),
      notCovered: Number(((osmCoverage['not-covered'] / osmWays.length) * 100).toFixed(1)),
    },
    osmOnlyWaysCount: osmOnlyWays.length,
    osmOnlyWaysOfWhichInFullAtlasGraph: osmOnlyWays.filter((w) => w.inFullAtlasGraph).length,
    osmOnlyWaysTrulyAbsentFromAtlas: osmOnlyWays.filter((w) => !w.inFullAtlasGraph).length,
  },
  duplicates: {
    parallelEdgeNodePairs: parallelEdges,
    coincidentCoordinateSegments: coincidentSegments,
  },
  walkingComponentAnalysis: {
    totalComponents: walkComponents.length,
    giantComponentNodes: walkComponents[0]?.length ?? 0,
    sizeDistribution: sizeBuckets,
    smallest: walkComponents[walkComponents.length - 1]?.length ?? 0,
    componentsConnectedViaFullGraph: componentAnalysis.filter((c) => c.connectedInFullGraph).length - 1, // minus giant itself
    componentsIsolatedEvenInFullGraph: componentAnalysis.filter((c) => !c.isGiant && !c.connectedInFullGraph).length,
    fullGraphComponents: fullComponents.length,
    topComponents: componentAnalysis.slice(0, 25),
    componentContext: componentContext,
  },
  routingTests,
  samples: { unmatchedAtlasEdges: unmatchedSamples },
};

fs.writeFileSync(OUT_JSON, JSON.stringify(results, null, 2));
fs.writeFileSync(
  OUT_DETAIL,
  JSON.stringify({
    atlasWalkingEdges: [...edgeResults.values()],
    osmWays: [...osmWayResults.values()],
  })
);
console.log(`\nWrote ${OUT_JSON} and ${OUT_DETAIL}`);

// --------------- console summary ---------------
console.log('\n=== STAGE 3B SUMMARY ===');
console.log(`Atlas walking edges: ${atlasWalking.length} | Expanded OSM ways: ${osmWays.length} (${osmSegments.length} segments)`);
console.log('Coverage by threshold:');
for (const [t, v] of Object.entries(thresholdCoverage)) {
  console.log(`  <= ${t}: ${v.matchedEdges} edges (${v.percentage}%)`);
}
console.log(`Strong (<=2m): ${strong} (${((strong / atlasWalking.length) * 100).toFixed(1)}%) | Possible (2-15m): ${possible} (${((possible / atlasWalking.length) * 100).toFixed(1)}%) | No match: ${none} (${((none / atlasWalking.length) * 100).toFixed(1)})`);
console.log(`  no-match inside expanded OSM bbox: ${unmatchedInside} | outside: ${unmatchedOutside}`);
console.log(`OSM ways covered: ${osmCoverage.covered} (${((osmCoverage.covered / osmWays.length) * 100).toFixed(1)}%) | partial: ${osmCoverage['partially-covered']} | not covered: ${osmCoverage['not-covered']}`);
console.log(`OSM-only ways: ${osmOnlyWays.length} (of which ${osmOnlyWays.filter((w) => w.inFullAtlasGraph).length} present in full Atlas graph incl. roads)`);
console.log(`Walking components: ${walkComponents.length} | giant ${walkComponents[0]?.length} | smallest ${walkComponents[walkComponents.length - 1]?.length}`);
console.log(`size distribution:`, sizeBuckets);
console.log(`non-giant components connected to giant via roads: ${results.walkingComponentAnalysis.componentsConnectedViaFullGraph}`);
console.log(`non-giant components isolated even in full graph: ${results.walkingComponentAnalysis.componentsIsolatedEvenInFullGraph}`);
console.log(`full-graph components: ${fullComponents.length}`);
console.log('Routing tests:');
for (const t of routingTests) {
  console.log(`  ${t.test}: ${t.reachable ? 'REACHABLE' : 'NOT REACHABLE'}${t.distanceMetres !== null ? ` (${t.distanceMetres} m cost)` : ''}`);
}
