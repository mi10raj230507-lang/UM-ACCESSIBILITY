// ============================================================
// Stage 5D-B2: road-edge cost policy audit + simulation (READ-ONLY)
// ============================================================
// Simulates policies A-D on the four test routes with Stage 5D-B1
// snapping (identical endpoints across all policies), using an
// isolated Dijkstra replica of the production router (same
// eligibility rules, same cost model, only the road multiplier
// varies per policy).
//
//   A. current: roads caution at 3x
//   B. roads at 5x
//   C. roads at 8x
//   D. roads without pedestrian evidence blocked (analytical only)
//
// Endpoints: the Stage 5D-B1 snap nodes (pedestrian-preferred),
// identical across policies. The FSKTM route uses the exact
// entrance node 10946.
// ============================================================
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(__dirname, '.stage5db2-build');

console.log('Compiling TypeScript modules...');
execSync(
  'node node_modules/typescript/bin/tsc --module commonjs --target es2020 --resolveJsonModule --esModuleInterop --ignoreConfig --outDir external-datasets/atlas-osm-audit/.stage5db2-build src/data/atlas/atlasGraphService.ts src/data/atlas/atlasOsmService.ts src/services/atlasRoutingService.ts src/services/pathService.ts',
  { cwd: ROOT, stdio: 'pipe' }
);

const atlas = require(path.join(OUT, 'data/atlas/atlasGraphService.js'));
const osmMatch = require(path.join(OUT, 'data/atlas/atlasOsmService.js'));
const routing = require(path.join(OUT, 'services/atlasRoutingService.js'));
const ps = require(path.join(OUT, 'services/pathService.js'));

const nodes = atlas.atlasNodes;
const edges = atlas.atlasEdges;

// ---------- identical endpoints: Stage 5D-B1 snap nodes ----------
const snap = (lat, lon) => routing.findNearestAtlasNode(lat, 50 && 50, 50).nodeIndex; // placeholder, fixed below
function snapNode(lat, lon) {
  return routing.findNearestAtlasNode(lat, lon, 50).nodeIndex;
}
const S_LIB = snapNode(3.1203572, 101.6540619);
const D_SCI = snapNode(3.122278, 101.6538409);
const D_SOUTH = snapNode(3.1250, 101.6520);
const S_PJ = snapNode(3.11578, 101.651094);
const S_DEMO = snapNode(3.1200, 101.6544);
const D_FSKTM = 10946; // exact entrance node

console.log('Snap nodes (Stage 5D-B1, identical across policies):');
console.log(`  Library ${S_LIB}, Science ${D_SCI}, South ${D_SOUTH}, PJ ${S_PJ}, Demo ${S_DEMO}, FSKTM entrance ${D_FSKTM}`);

// ---------- pedestrian-evidence set (same proxy as 5D-A) ----------
const osmNew = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/umPaths.new.json'), 'utf8').replace(/^\uFEFF/, ''));
const vGrid = new Map();
for (const w of osmNew.elements) {
  if (!Array.isArray(w.geometry)) continue;
  for (const p of w.geometry) {
    const k = Math.floor(p.lon / 0.0005) + ',' + Math.floor(p.lat / 0.0005);
    if (!vGrid.has(k)) vGrid.set(k, []);
    vGrid.get(k).push([p.lon, p.lat]);
  }
}
const evidenceRoads = new Set();
for (const e of edges) {
  if (e.kind !== 'road') continue;
  const a = nodes[e.from], b = nodes[e.to];
  const check = (p) => {
    const cx = Math.floor(p.longitude / 0.0005), cy = Math.floor(p.latitude / 0.0005);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const arr = vGrid.get((cx + dx) + ',' + (cy + dy));
      if (!arr) continue;
      for (const v of arr) {
        if (Math.hypot(Math.abs(v[0] - p.longitude) * LON_M(), Math.abs(v[1] - p.latitude) * LAT_M()) <= 15) return true;
      }
    }
    return false;
  };
  if (check(a) || check(b)) evidenceRoads.add(e.id);
}
function LON_M() { return 111320 * Math.cos(3.12 * Math.PI / 180); }
function LAT_M() { return 111320; }
console.log(`Pedestrian-evidence road edges (proxy, <=15m of an expanded-OSM vertex): ${evidenceRoads.size} of ${edges.filter((e) => e.kind === 'road').length}`);

// ---------- eligibility (production rules replicated) ----------
function eligibility(e) {
  if (e.kind === 'stairway') return 'blocked';
  const info = osmMatch.getEdgeAccessibility(e.id);
  return ps.getRouteEligibility({
    classification: info?.classification ?? 'unknown',
    accessStatus: info?.accessStatus ?? 'unknown',
  });
}

// ---------- Dijkstra replica with policy-specific road cost ----------
function routeWithPolicy(start, dest, roadMultiplier, blockNoEvidence) {
  const adj = new Map();
  for (const e of edges) {
    const el = eligibility(e);
    if (el === 'blocked') continue;
    let multiplier;
    if (e.kind === 'road') {
      if (blockNoEvidence && !evidenceRoads.has(e.id)) continue;
      multiplier = el === 'confirmed' ? 1 : (el === 'caution' ? roadMultiplier : Infinity);
    } else {
      multiplier = el === 'confirmed' ? 1 : (el === 'caution' ? 3 : Infinity);
    }
    if (!Number.isFinite(multiplier)) continue;
    const w = e.lengthMetres * multiplier;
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
      if (cost + w < (dist.get(to) ?? Infinity)) {
        dist.set(to, cost + w);
        prev.set(to, { node: cur, eid });
        q.push([dist.get(to), to]);
      }
    }
  }
  if (!dist.has(dest)) return null;
  const eids = [];
  let c = dest;
  while (c !== start) { const p = prev.get(c); eids.push(p.eid); c = p.node; }
  return eids.reverse();
}

// ---------- run the 4 routes under each policy ----------
const routeTests = [
  ['Library->Science', S_LIB, D_SCI],
  ['Library->South', S_LIB, D_SOUTH],
  ['PJ->Library', S_PJ, S_LIB],
  ['Demo->FSKTM', S_DEMO, D_FSKTM],
];
const policies = [
  ['A. current (roads 3x)', 3, false],
  ['B. roads 5x', 5, false],
  ['C. roads 8x', 8, false],
  ['D. block no-evidence roads', 3, true],
];

const results = { snapNodes: { Library: S_LIB, Science: D_SCI, South: D_SOUTH, PJ: S_PJ, Demo: S_DEMO, FSKTM: D_FSKTM }, evidenceRoadCount: evidenceRoads.size, policies: {} };

for (const [pname, mult, block] of policies) {
  console.log(`\n=== ${pname} ===`);
  results.policies[pname] = [];
  for (const [rname, s, d] of routeTests) {
    const eids = routeWithPolicy(s, d, mult, block);
    if (!eids) {
      console.log(`  ${rname}: UNREACHABLE`);
      results.policies[pname].push({ route: rname, reachable: false });
      continue;
    }
    const byKind = { road: 0, footpath: 0, coveredWalkway: 0, stairway: 0 };
    let dist = 0;
    for (const eid of eids) {
      const e = edges[eid];
      byKind[e.kind]++;
      dist += e.lengthMetres;
    }
    const roadShare = (100 * byKind.road / eids.length).toFixed(1);
    const pedShare = (100 * (byKind.footpath + byKind.coveredWalkway) / eids.length).toFixed(1);
    const roadOnlyDep = eids.some((eid, i) => {
      const e = edges[eid];
      if (e.kind !== 'road') return false;
      // road-only dependence: a road edge whose removal disconnects
      // this specific route — approximate: consecutive road runs
      // where neighbors are also roads; report road presence instead
      return true; // per-edge analysis below
    });
    results.policies[pname].push({
      route: rname,
      reachable: true,
      distance: Number(dist.toFixed(1)),
      edges: eids.length,
      byKind,
      roadShare: Number(roadShare),
      pedShare: Number(pedShare),
      roadEdgeIds: eids.filter((eid) => edges[eid].kind === 'road'),
    });
    console.log(`  ${rname}: ${dist.toFixed(1)}m, ${eids.length} edges | road ${byKind.road} (${roadShare}%) | footpath ${byKind.footpath} | cw ${byKind.coveredWalkway} | stairs ${byKind.stairway}`);
  }
}

// ---------- road-only dependence analysis ----------
console.log('\n=== Road-only connectivity dependence (policy A routes) ===');
for (const r of results.policies['A. current (roads 3x)']) {
  if (!r.reachable) continue;
  // Remove each road edge (individually) and test reachability
  const [rname, s, d] = routeTests.find((t) => t[0] === r.route);
  let criticalRoads = 0;
  for (const eid of r.roadEdgeIds) {
    const without = routeWithPolicyExcluding(s, d, 3, [eid]);
    if (without === null) criticalRoads++;
  }
  console.log(`  ${r.route}: ${criticalRoads} of ${r.roadEdgeIds.length} road edges are individually critical`);
  r.criticalRoadEdges = criticalRoads;
}
function routeWithPolicyExcluding(start, dest, mult, excludeIds) {
  const excl = new Set(excludeIds);
  const adj = new Map();
  for (const e of edges) {
    if (excl.has(e.id)) continue;
    const el = eligibility(e);
    if (el === 'blocked') continue;
    const multiplier = el === 'confirmed' ? 1 : (el === 'caution' ? (e.kind === 'road' ? mult : 3) : Infinity);
    if (!Number.isFinite(multiplier)) continue;
    const w = e.lengthMetres * multiplier;
    if (!adj.has(e.from)) adj.set(e.from, []);
    if (!adj.has(e.to)) adj.set(e.to, []);
    adj.get(e.from).push({ to: e.to, w });
    adj.get(e.to).push({ to: e.from, w });
  }
  const dist = new Map([[start, 0]]);
  const visited = new Set();
  const q = [[0, start]];
  while (q.length) {
    let bi = 0;
    for (let i = 1; i < q.length; i++) if (q[i][0] < q[bi][0]) bi = i;
    const [cost, cur] = q.splice(bi, 1)[0];
    if (visited.has(cur)) continue;
    visited.add(cur);
    if (cur === dest) break;
    for (const { to, w } of adj.get(cur) ?? []) {
      if (visited.has(to)) continue;
      if (cost + w < (dist.get(to) ?? Infinity)) { dist.set(to, cost + w); q.push([dist.get(to), to]); }
    }
  }
  return dist.has(dest) ? true : null;
}

fs.writeFileSync(path.join(__dirname, 'stage5db2-policy-comparison.json'), JSON.stringify(results, null, 2));
console.log('\nWrote stage5db2-policy-comparison.json');
fs.rmSync(OUT, { recursive: true, force: true });
console.log('Cleaned build artifacts.');
