import { atlasNodes, atlasEdges, AtlasEdge } from './atlasGraphService';
import rawExpandedOSMData from '../../data/umPaths.new.json';

// ==========================================
// ATLAS ↔ EXPANDED OSM EDGE MATCHING (Stage 4A)
// ==========================================
//
// The Atlas routing graph carries no accessibility tags. The
// expanded OSM pedestrian export (src/data/umPaths.new.json,
// 2,058 ways, campus-wide bbox) does — wheelchair, ramp, surface,
// incline, handrail, access, foot, tactile_paving, crossing,
// footway.
//
// Atlas remains the topology backbone. Expanded OSM supplies
// accessibility tags and OSM provenance only. The original OSM
// system (umPaths.json, pathService, networkService,
// routingService) is untouched and continues to work unchanged.
// This module is not connected to App.tsx.
//
// Matching algorithm (upgraded from the original Stage 4 version
// that used the 413-way central-campus export):
//
// 1. SNAP: each OSM way vertex snaps to its nearest Atlas node
//    within MATCH_TOLERANCE_METRES (15 m).
// 2. WAY RELIABILITY: a way transfers tags only when >= 80% of
//    its vertices snapped.
// 3. EDGE MAPPING: a consecutive pair of snapped vertices (a, b)
//    maps to the Atlas edge connecting exactly those node indices.
// 4. PATH-KIND GUARD (NEW): an OSM pedestrian way only transfers
//    tags to Atlas edges whose inferred kind is a walking kind
//    (footpath / coveredWalkway / stairway). This prevents the
//    small number of cross-matches (~0.5%) where an OSM footway
//    vertex snaps onto a nearby Atlas ROAD node and would
//    incorrectly decorate a road edge with footway tags.
// 5. AMBIGUITY GUARD (NEW): when a snapped vertex pair maps to
//    multiple candidate Atlas edges (parallel geometries between
//    the same node pair), the pair is skipped rather than guessed.
//
// Provenance (per edge):
//   - matched edges: source 'osm-matched', osmWayId preserved.
//   - unmatched edges: 'atlas-only' (absent from the map), status
//     unknown — never assumed accessible.
//
// Accessibility information provenance levels:
//   - OSM-derived tags: crowd-sourced OSM data (this module).
//   - User field-verified: ONLY the 24 paths in
//     umTactileSurveyDraft.json, which this module never reads
//     and never overwrites. OSM wheelchair=yes or
//     tactile_paving=yes is NEVER treated as field verification.
//   - Unknown/unverified: edges with no OSM match.
//
// Validation: Stage 3B's geometric audit predicted ~5,975 walking
// edges within 2 m of expanded OSM geometry; this module's exact
// node-pair matching is stricter (shared vertices required) and
// yields a subset of that. Audit results are validation context,
// not automatic proof of matching.
//
// ==========================================
// TYPES
// ==========================================

import {
  classifyPath,
  classifyAccessStatus,
  PathClassification,
} from '../../services/pathService';

/**
 * Where an edge's information comes from.
 * - 'osm-matched': geometrically matched to an expanded-OSM way.
 * - 'atlas-only': no OSM match; all accessibility values unknown.
 */
export type AtlasEdgeSource = 'osm-matched' | 'atlas-only';

/**
 * Verification level of accessibility information.
 * - 'osm-derived': from OSM tags (crowd-sourced, not field
 *   verified by this project).
 * - 'field-verified': only ever produced by
 *   tactileSurveyService from the 24 surveyed tactile paths.
 *   This module never sets this value.
 * - 'unknown': no information.
 */
export type AccessibilityProvenance =
  | 'osm-derived'
  | 'field-verified'
  | 'unknown';

export type OsmAccessibilityInfo = {
  /** OSM way id that provided the tags (preserved). */
  osmWayId: number;
  /** Provenance: always 'osm-derived' from this module. */
  provenance: AccessibilityProvenance;
  /** classification derived from OSM tags (classifyPath). */
  classification: PathClassification;
  /** accessStatus derived from OSM tags (classifyAccessStatus). */
  accessStatus: 'restricted' | 'unrestricted' | 'unknown';
  /** Raw OSM tags preserved for future use (explicit values only). */
  tags: {
    highway?: string;
    wheelchair?: string;
    ramp?: string;
    surface?: string;
    incline?: string;
    handrail?: string;
    access?: string;
    foot?: string;
    tactile_paving?: string;
    crossing?: string;
    footway?: string;
    name?: string;
  };
};

type OSMWay = {
  id: number;
  nodes?: number[];
  geometry?: { lat: number; lon: number }[];
  tags?: Record<string, string | undefined>;
};

// ==========================================
// CONSTANTS + SPATIAL INDEX
// ==========================================

const CELL_DEGREES = 0.0005; // ~55 m at campus latitude
const MATCH_TOLERANCE_METRES = 15;
const WAY_MATCH_MIN_RATIO = 0.8;

const METRES_PER_DEG_LAT = 111320;
const METRES_PER_DEG_LON =
  METRES_PER_DEG_LAT * Math.cos((3.12 * Math.PI) / 180);

/** Atlas inferred kinds that pedestrian OSM ways may decorate. */
const WALKING_EDGE_KINDS = new Set<string>([
  'footpath',
  'coveredWalkway',
  'stairway',
]);

type NodeGrid = Map<string, number[]>;

function buildNodeGrid(): NodeGrid {
  const grid: NodeGrid = new Map();
  atlasNodes.forEach((node, index) => {
    const key = cellKey(node.longitude, node.latitude);
    const bucket = grid.get(key);
    if (bucket) {
      bucket.push(index);
    } else {
      grid.set(key, [index]);
    }
  });
  return grid;
}

function cellKey(longitude: number, latitude: number): string {
  return `${Math.floor(longitude / CELL_DEGREES)},${Math.floor(latitude / CELL_DEGREES)}`;
}

function nearbyNodeIndices(
  grid: NodeGrid,
  longitude: number,
  latitude: number
): number[] {
  const cx = Math.floor(longitude / CELL_DEGREES);
  const cy = Math.floor(latitude / CELL_DEGREES);
  const result: number[] = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const bucket = grid.get(`${cx + dx},${cy + dy}`);
      if (bucket) {
        result.push(...bucket);
      }
    }
  }
  return result;
}

function distanceMetres(
  lon1: number,
  lat1: number,
  lon2: number,
  lat2: number
): number {
  const dLon = Math.abs(lon2 - lon1) * METRES_PER_DEG_LON;
  const dLat = Math.abs(lat2 - lat1) * METRES_PER_DEG_LAT;
  return Math.hypot(dLon, dLat);
}

// ==========================================
// EDGE INDEX
// ==========================================

/** Key: "minNodeId:maxNodeId" for undirected lookup. */
function edgeKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

/**
 * Index of Atlas walking edges (footpath/coveredWalkway/stairway)
 * by unordered node pair. Road edges are excluded — pedestrian
 * OSM ways never decorate road edges (path-kind guard).
 */
function buildWalkingEdgeIndex(): Map<string, AtlasEdge[]> {
  const index = new Map<string, AtlasEdge[]>();
  for (const edge of atlasEdges) {
    if (!WALKING_EDGE_KINDS.has(edge.kind)) {
      continue;
    }
    const key = edgeKey(edge.from, edge.to);
    const bucket = index.get(key);
    if (bucket) {
      bucket.push(edge);
    } else {
      index.set(key, [edge]);
    }
  }
  return index;
}

/**
 * Full edge index (all kinds) by node pair — used only for
// diagnostics counting of kind-guard rejections.
 */
function buildAllEdgeIndex(): Map<string, AtlasEdge[]> {
  const index = new Map<string, AtlasEdge[]>();
  for (const edge of atlasEdges) {
    const key = edgeKey(edge.from, edge.to);
    const bucket = index.get(key);
    if (bucket) {
      bucket.push(edge);
    } else {
      index.set(key, [edge]);
    }
  }
  return index;
}

// ==========================================
// MATCHING
// ==========================================

export type AtlasOsmMatching = {
  /** OSM ways processed from the expanded dataset. */
  osmWaysProcessed: number;
  /** OSM ways reliably matched (>= 80% vertex hit ratio). */
  osmWaysMatched: number;
  /** Atlas walking edges with OSM accessibility info attached. */
  atlasEdgesMatched: number;
  /** Atlas edges with NO OSM info — 'atlas-only', unknown status. */
  atlasEdgesUnmatched: number;
  /** Vertex pairs skipped: multiple parallel Atlas edges matched. */
  ambiguousPairsSkipped: number;
  /** Vertex pairs skipped: only a non-walking (road) edge exists. */
  nonWalkingPairsSkipped: number;
  /** Ways carrying each accessibility tag (explicit values only). */
  tagTransferCounts: Record<string, number>;
};

function matchOsmWaysToAtlasEdges(
  osmWays: OSMWay[]
): {
  edgeAccessibility: Map<number, OsmAccessibilityInfo>;
  stats: AtlasOsmMatching;
} {
  const grid = buildNodeGrid();
  const walkingEdgeIndex = buildWalkingEdgeIndex();
  const allEdgeIndex = buildAllEdgeIndex();
  const edgeAccessibility = new Map<number, OsmAccessibilityInfo>();

  let waysMatched = 0;
  let ambiguousPairsSkipped = 0;
  let nonWalkingPairsSkipped = 0;

  const tagTransferCounts: Record<string, number> = {
    wheelchair: 0,
    tactile_paving: 0,
    ramp: 0,
    surface: 0,
    incline: 0,
    handrail: 0,
    access: 0,
    foot: 0,
    crossing: 0,
    footway: 0,
    name: 0,
  };

  for (const way of osmWays) {
    const geometry = way.geometry;
    if (!Array.isArray(geometry) || geometry.length < 2) {
      continue;
    }

    // Snap each OSM vertex to its nearest Atlas node.
    const snapped: (number | undefined)[] = [];
    let hits = 0;

    for (const point of geometry) {
      let bestNode: number | undefined;
      let bestDistance = Infinity;

      for (const candidate of nearbyNodeIndices(
        grid,
        point.lon,
        point.lat
      )) {
        const node = atlasNodes[candidate];
        const distance = distanceMetres(
          point.lon,
          point.lat,
          node.longitude,
          node.latitude
        );
        if (distance < bestDistance) {
          bestDistance = distance;
          bestNode = candidate;
        }
      }

      if (bestNode !== undefined && bestDistance <= MATCH_TOLERANCE_METRES) {
        snapped.push(bestNode);
        hits++;
      } else {
        snapped.push(undefined);
      }
    }

    const hitRatio = hits / geometry.length;

    // Only reliably matched ways transfer their tags.
    if (hitRatio < WAY_MATCH_MIN_RATIO) {
      continue;
    }

    waysMatched++;

    const tags = way.tags ?? {};

    // Count tag availability per matched way.
    for (const key of Object.keys(tagTransferCounts)) {
      if (tags[key] !== undefined) {
        tagTransferCounts[key]++;
      }
    }

    const accessibility: OsmAccessibilityInfo = {
      osmWayId: way.id,
      provenance: 'osm-derived',
      classification: classifyPath(tags),
      accessStatus: classifyAccessStatus(tags),
      tags: {
        highway: tags.highway,
        wheelchair: tags.wheelchair,
        ramp: tags.ramp,
        surface: tags.surface,
        incline: tags.incline,
        handrail: tags.handrail,
        access: tags.access,
        foot: tags.foot,
        tactile_paving: tags.tactile_paving,
        crossing: tags.crossing,
        footway: tags.footway,
        name: tags.name,
      },
    };

    // Map consecutive matched vertex pairs onto Atlas edges.
    for (let i = 0; i < snapped.length - 1; i++) {
      const from = snapped[i];
      const to = snapped[i + 1];

      if (from === undefined || to === undefined || from === to) {
        continue;
      }

      const key = edgeKey(from, to);
      const candidates = walkingEdgeIndex.get(key);

      if (!candidates || candidates.length === 0) {
        // Diagnostics: was there a non-walking edge here?
        if (allEdgeIndex.has(key)) {
          nonWalkingPairsSkipped++;
        }
        continue;
      }

      // Ambiguity guard: multiple walking edges between the same
      // node pair — cannot know which the OSM way follows.
      if (candidates.length > 1) {
        ambiguousPairsSkipped++;
        continue;
      }

      const edge = candidates[0];

      // First match wins; later ways do not overwrite.
      if (!edgeAccessibility.has(edge.id)) {
        edgeAccessibility.set(edge.id, accessibility);
      }
    }
  }

  return {
    edgeAccessibility,
    stats: {
      osmWaysProcessed: osmWays.length,
      osmWaysMatched: waysMatched,
      atlasEdgesMatched: edgeAccessibility.size,
      atlasEdgesUnmatched: atlasEdges.length - edgeAccessibility.size,
      ambiguousPairsSkipped,
      nonWalkingPairsSkipped,
      tagTransferCounts,
    },
  };
}

const expandedOsmWays = (rawExpandedOSMData as { elements?: OSMWay[] })
  .elements ?? [];

const matchResult = matchOsmWaysToAtlasEdges(expandedOsmWays);

/**
 * Atlas edge id → OSM accessibility information (expanded dataset),
 * for reliably matched edges only. Unmatched edges are absent
 * from this map and must be treated as UNKNOWN ('atlas-only').
 */
export const atlasEdgeOsmAccessibility: ReadonlyMap<
  number,
  OsmAccessibilityInfo
> = matchResult.edgeAccessibility;

export const atlasOsmMatchingStats: AtlasOsmMatching =
  matchResult.stats;

// ==========================================
// ACCESSORS
// ==========================================

/**
 * Returns OSM accessibility info for an Atlas edge when a reliable
 * match exists. Returns undefined otherwise — meaning UNKNOWN
 * ('atlas-only'), never "accessible".
 */
export function getEdgeAccessibility(
  edgeId: number
): OsmAccessibilityInfo | undefined {
  return atlasEdgeOsmAccessibility.get(edgeId);
}

/**
 * Source of an Atlas edge's information: 'osm-matched' when a
 * reliable expanded-OSM match exists, 'atlas-only' otherwise.
 */
export function getEdgeSource(edge: AtlasEdge): AtlasEdgeSource {
  return atlasEdgeOsmAccessibility.has(edge.id)
    ? 'osm-matched'
    : 'atlas-only';
}

/**
 * Effective accessibility classification for an Atlas edge:
 * OSM-derived when matched, otherwise unknown.
 */
export function getEffectiveEdgeClassification(
  edge: AtlasEdge
): PathClassification {
  const info = getEdgeAccessibility(edge.id);
  return info?.classification ?? 'unknown';
}

/**
 * Effective access status for an Atlas edge: OSM-derived when
 * matched, otherwise unknown.
 */
export function getEffectiveEdgeAccessStatus(
  edge: AtlasEdge
): 'restricted' | 'unrestricted' | 'unknown' {
  const info = getEdgeAccessibility(edge.id);
  return info?.accessStatus ?? 'unknown';
}

/**
 * Provenance of an edge's accessibility information: 'osm-derived'
 * when matched, 'unknown' otherwise. NEVER 'field-verified' from
 * this module — field verification lives exclusively in
 * tactileSurveyService over umTactileSurveyDraft.json.
 */
export function getAccessibilityProvenance(
  edge: AtlasEdge
): AccessibilityProvenance {
  return atlasEdgeOsmAccessibility.has(edge.id)
    ? 'osm-derived'
    : 'unknown';
}
