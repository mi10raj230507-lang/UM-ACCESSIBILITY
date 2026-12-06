// ============================================================
// Stage 6B: Missing Walkway Data Investigation (READ-ONLY)
// ============================================================
// For each of the three corridors from Stage 6A:
//   1. Find OSM pedestrian ways near the corridor (from
//      umPaths.new.json) that are NOT represented in the Atlas
//      graph walking edges.
//   2. Check whether those ways' endpoints can connect to Atlas
//      nodes (snap distance per endpoint).
//   3. Diagnose the cause: missing edge / unmatched way / node
//      distance / classification / no connection node.
// Also traces the Engineering alternative route's exact edges.
// ============================================================
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(__dirname, '.stage6b-build');

execSync(
  'node node_modules/typescript/bin/tsc --module commonjs --target es2020 --resolveJsonModule --esModuleInterop --ignoreConfig --outDir external-datasets/atlas-osm-audit/.stage6b-build src/services/atlasRoutingService.ts src/services/pathService.ts src/data/atlas/atlasGraphService.ts src/data/atlas/atlasOsmService.ts',
  { cwd: ROOT, stdio: 'pipe' }
);

const atlas = require(path.join(OUT, 'data/atlas/atlasGraphService.js'));
const osmMatch = require(path.join(OUT, 'data/atlas/atlasOsmService.js'));
const nodes = atlas.atlasNodes;
const edges = atlas.atlasEdges;

const LAT_M = 111320, LON_M = 111320 * Math.cos(3.12 * Math.PI / 180);
const osmNew = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/umPaths.new.json'), 'utf8').replace(/^\uFEFF/, ''));

// ---------- Atlas walking-edge node grid (nodes incident to footpath/coveredWalkway/stairway) ----------
const walkNodeKinds = new Map();
for (const e of edges) {
  if (e.kind === 'road') continue;
  for (const n of [e.from, e.to]) {
    if (!walkNodeKinds.has(n)) walkNodeKinds.set(n, new Set());
    walkNodeKinds.get(n).add(e.kind);
  }
}
const walkNodeGrid = new Map();
for (const n of walkNodeKinds.keys()) {
  const node = nodes[n];
  const k = Math.floor(node.longitude / 0.0005) + ',' + Math.floor(node.latitude / 0.0005);
  if (!walkNodeGrid.has(k)) walkNodeGrid.set(k, []);
  walkNodeGrid.get(k).push(n);
}
function nearestWalkNode(lon, lat) {
  let best = null, bd = Infinity;
  const cx = Math.floor(lon / 0.0005), cy = Math.floor(lat / 0.0005);
  for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
    const arr = walkNodeGrid.get((cx + dx) + ',' + (cy + dy));
    if (!arr) continue;
    for (const n of arr) {
      const q = nodes[n];
      const d = Math.hypot((q.longitude - lon) * LON_M, (q.latitude - lat) * LAT_M);
      if (d < bd) { bd = d; best = n; }
    }
  }
  return best !== null ? { node: best, distance: bd } : null;
}

// ---------- OSM ways matched to the graph (reuse Stage 4A semantics) ----------
// A way is "represented" when ANY of its consecutive vertex pairs maps to a
// walking edge in the Atlas graph (matched edges set from atlasOsmService).
const matchedEdgeIds = new Set();
for (const [edgeId] of osmMatch.atlasEdgeOsmAccessibility) matchedEdgeIds.add(edgeId);
const matchedWays = new Set();
for (const info of osmMatch.atlasEdgeOsmAccessibility.values()) matchedWays.add(info.osmWayId);

// ---------- corridor definitions (from Stage 6A) ----------
const corridors = [
  {
    name: 'A. Persiaran Bernas (Main Library -> South Campus)',
    from: [101.65159, 3.12258],
    to: [101.65081, 3.12220],
    routeEdges: [7470, 7469, 7584, 7705, 7834, 7965],
    dest: 'Bangunan Anggerik (entrance 6644)',
  },
  {
    name: 'B. Persiaran Akal (PJ Gate exit)',
    from: [101.65447, 3.11881],
    to: [101.65462, 3.11987],
    routeEdges: [6314, 6424, 6548, 6672, 6805, 6949],
    dest: 'Main Library (entrance 7888)',
  },
  {
    name: 'C. Lingkungan Budi (Main Library -> Engineering)',
    from: [101.65461, 3.11971],
    to: [101.65492, 3.11873],
    routeEdges: [7391, 7247, 7246, 7390, 7518, 7528],
    dest: 'Engineering zone (snap 6199)',
  },
];

function corridorBBox(a, b, padDeg = 0.0012) { // ~130m pad
  return {
    minLon: Math.min(a[0], b[0]) - padDeg,
    maxLon: Math.max(a[0], b[0]) + padDeg,
    minLat: Math.min(a[1], b[1]) - padDeg,
    maxLat: Math.max(a[1], b[1]) + padDeg,
  };
}

// ---------- per-corridor analysis ----------
const results = {};
for (const corridor of corridors) {
  console.log('\n' + '='.repeat(60));
  console.log(corridor.name);
  console.log('='.repeat(60));
  const bbox = corridorBBox(corridor.from, corridor.to);
  console.log(`bbox: lon ${bbox.minLon.toFixed(5)}..${bbox.maxLon.toFixed(5)} lat ${bbox.minLat.toFixed(5)}..${bbox.maxLat.toFixed(5)}`);

  // OSM ways in the corridor area
  const waysInArea = [];
  for (const w of osmNew.elements) {
    if (!Array.isArray(w.geometry) || w.geometry.length < 2) continue;
    const inArea = w.geometry.some(p => p.lon >= bbox.minLon && p.lon <= bbox.maxLon && p.lat >= bbox.minLat && p.lat <= bbox.maxLat);
    if (!inArea) continue;
    const length = wayLength(w.geometry);
    waysInArea.push({ way: w, length });
  }
  console.log(`OSM pedestrian ways in corridor area: ${waysInArea.length}`);

  // classify each: fully matched (in Atlas), partially, unmatched
  const unmatched = [];
  for (const { way, length } of waysInArea) {
    const isMatched = matchedWays.has(way.id);
    if (isMatched) continue;
    // check if it merely passes through but snaps loosely: nearest walk node per endpoint
    const first = way.geometry[0];
    const last = way.geometry[way.geometry.length - 1];
    const snapA = nearestWalkNode(first.lon, first.lat);
    const snapB = nearestWalkNode(last.lon, last.lat);
    // highway type & tags
    const tags = way.tags ?? {};
    unmatched.push({
      wayId: way.id,
      highway: tags.highway,
      foot: tags.foot,
      wheelchair: tags.wheelchair,
      surface: tags.surface,
      name: tags.name,
      length: Number(length.toFixed(1)),
      vertexCount: way.geometry.length,
      first: [first.lon, first.lat],
      last: [last.lon, last.lat],
      snapA: snapA ? { node: snapA.node, distance: Number(snapA.distance.toFixed(1)) } : null,
      snapB: snapB ? { node: snapB.node, distance: Number(snapB.distance.toFixed(1)) } : null,
      connectableBothEnds: snapA !== null && snapB !== null && snapA.distance <= 15 && snapB.distance <= 15,
      connectableLoose: snapA !== null && snapB !== null && snapA.distance <= 40 && snapB.distance <= 40,
    });
  }
  unmatched.sort((a, b) => b.length - a.length);
  console.log(`unmatched OSM ways (not in Atlas matching): ${unmatched.length}`);
  const connectable = unmatched.filter(u => u.connectableBothEnds);
  const loose = unmatched.filter(u => !u.connectableBothEnds && u.connectableLoose);
  console.log(`  both endpoints within 15m of a walking node: ${connectable.length}`);
  console.log(`  both endpoints within 40m (loose): ${loose.length}`);

  // print top candidates (longest, connectable first)
  const candidates = [...connectable, ...loose].slice(0, 8);
  console.log('\n  Top candidates:');
  for (const c of candidates) {
    console.log(`    way ${c.wayId} [${c.highway}] "${c.name ?? ''}" ${c.length}m (${c.vertexCount}v) foot=${c.foot ?? '-'} wc=${c.wheelchair ?? '-'} surface=${c.surface ?? '-'}`);
    console.log(`      from (${c.first[1].toFixed(5)},${c.first[0].toFixed(5)}) snap node ${c.snapA?.node ?? 'NONE'} @${c.snapA?.distance ?? '∞'}m`);
    console.log(`      to   (${c.last[1].toFixed(5)},${c.last[0].toFixed(5)}) snap node ${c.snapB?.node ?? 'NONE'} @${c.snapB?.distance ?? '∞'}m`);
  }

  // Atlas walking edges in the same bbox (count)
  let atlasWalkEdgesInArea = 0;
  for (const e of edges) {
    if (e.kind === 'road') continue;
    const a = nodes[e.from];
    if (a.longitude >= bbox.minLon && a.longitude <= bbox.maxLon && a.latitude >= bbox.minLat && a.latitude <= bbox.maxLat) atlasWalkEdgesInArea++;
  }
  console.log(`\n  Atlas walking edges in corridor area: ${atlasWalkEdgesInArea}`);

  results[corridor.name] = {
    bbox,
    osmWaysInArea: waysInArea.length,
    unmatchedCount: unmatched.length,
    connectableBothEnds: connectable.length,
    connectableLoose: loose.length,
    atlasWalkEdgesInArea,
    candidates: candidates.map(c => ({
      wayId: c.wayId, highway: c.highway, name: c.name, length: c.length,
      foot: c.foot, wheelchair: c.wheelchair, surface: c.surface,
      first: c.first, last: c.last, snapA: c.snapA, snapB: c.snapB,
      connectableBothEnds: c.connectableBothEnds,
    })),
    allUnmatched: unmatched.slice(0, 25),
  };
}

function wayLength(geometry) {
  let len = 0;
  for (let i = 0; i < geometry.length - 1; i++) {
    len += Math.hypot(
      (geometry[i + 1].lon - geometry[i].lon) * LON_M,
      (geometry[i + 1].lat - geometry[i].lat) * LAT_M
    );
  }
  return len;
}

// ---------- Engineering alternative route trace ----------
console.log('\n' + '='.repeat(60));
console.log('D. Engineering alternative route (road multiplier 20x) — exact edges');
console.log('='.repeat(60));
const ps = require(path.join(OUT, 'services/pathService.js'));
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
// engineering snap node 6199 (from Stage 6A)
const alt = dij(7888, 6199, 20);
const current = dij(7888, 6199, 5);
function describe(eids) {
  let dist = 0;
  const kinds = { road: 0, footpath: 0, coveredWalkway: 0, stairway: 0 };
  for (const eid of eids) {
    const e = atlas.atlasEdges[eid];
    kinds[e.kind]++;
    dist += e.lengthMetres;
  }
  return { distance: Number(dist.toFixed(1)), edges: eids.length, kinds, edgeIds: eids };
}
const currentD = describe(current);
const altD = describe(alt);
console.log('current (5x):', JSON.stringify({ ...currentD, edgeIds: currentD.edgeIds.slice(0, 12).join(',') + '...' }));
console.log('alternative (20x):', JSON.stringify({ ...altD, edgeIds: altD.edgeIds.slice(0, 12).join(',') + '...' }));
// what does the alternative use that the current doesn't?
const altSet = new Set(altD.edgeIds);
const onlyAlt = currentD.edgeIds.filter(id => !altSet.has(id));
console.log('edges in current route but NOT alternative (road-heavy parts):', onlyAlt.slice(0, 12).join(','));
// path names of alternative
const altNames = [...new Set(alt.map(id => atlas.atlasEdges[id].name))];
console.log('alternative route path names:', altNames.join(' | '));
// is the alternative route's walking path near OSM walkways (matched)?
const altMatched = alt.filter(id => matchedEdgeIds.has(id)).length;
console.log(`alternative edges OSM-matched: ${altMatched} of ${alt.length}`);

fs.writeFileSync(path.join(__dirname, 'stage6b-walkway-investigation.json'), JSON.stringify({
  corridors: results,
  engineering: { current: currentD, alternative: altD, altNames, altMatched },
}, null, 2));
console.log('\nWrote stage6b-walkway-investigation.json');
fs.rmSync(OUT, { recursive: true, force: true });
console.log('Cleaned build artifacts.');
