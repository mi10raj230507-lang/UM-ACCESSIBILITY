import umBuildingsJson from './umBuildings.json';
import { atlasNodes } from './atlasGraphService';

// ==========================================
// UM 3D ATLAS — BUILDINGS
// ==========================================
//
// Source: external-datasets/um-3d-atlas/um_building.geojson
// (copied verbatim to src/data/atlas/umBuildings.json).
//
// 880 building footprint polygons. Each feature carries:
//   id, name, name_ms, code, faculty_id, faculty_color, levels,
//   height, category, is_canopy, is_inferred_name, wheelchair,
//   website, center, has_rooms, entrance_node.
//
// entrance_node is an index into the Atlas graph node array
// (atlasGraphService.atlasNodes) — preserved unchanged so
// entrance snapping keeps working.
//
// ==========================================
// PROVENANCE WARNINGS
// ==========================================
//
// 1. Wheelchair values in the Atlas dataset are UNVERIFIED.
//    688 of 880 buildings claim wheelchair: "yes", which is far
//    above real OSM wheelchair-tag coverage and appears to be a
//    default assignment. This module therefore does NOT expose a
//    wheelchair-accessibility flag derived from Atlas data, and no
//    building may be classified as wheelchair-accessible based on
//    this dataset alone.
//
// 2. 399 of 880 names carry is_inferred_name: true. These names
//    are guesses derived from context, not confirmed labels. The
//    nameIsInferred flag below marks them explicitly.
//
// 3. Names may contain mojibake (broken multi-byte characters)
//    from a prior encoding conversion — e.g. "KK13  Residential
//    Wing". They are preserved as-is rather than edited, so the
//    data remains traceable to its source.
//
// ==========================================
// TYPES
// ==========================================

/** Atlas building categories (as provided in the dataset). */
export type AtlasBuildingCategory =
  | 'residential'
  | 'academic'
  | 'shelter'
  | 'admin'
  | 'medical'
  | 'research'
  | 'lecture_hall'
  | 'dining'
  | 'worship'
  | 'lab'
  | 'sports'
  | 'hall'
  | 'library'
  | 'parking'
  | 'religious';

export type AtlasFootprint = {
  /** Ring coordinates as GeoJSON [longitude, latitude] pairs. */
  coordinates: [number, number][];
};

export type AtlasBuilding = {
  /** Atlas feature id, e.g. "rel/5550119" or "way/359487784". */
  id: string;
  name: string;
  /** Malay name where present; undefined otherwise. */
  nameMs: string | undefined;
  /** Building code (e.g. "B") where present; undefined otherwise. */
  code: string | undefined;
  category: AtlasBuildingCategory;
  facultyId: string | undefined;
  levels: number | undefined;
  /** Building height in metres. */
  heightMetres: number | undefined;
  /**
   * Complete footprint polygon (NOT just a centre point).
   * Ring is closed (first point repeated at the end).
   */
  footprint: AtlasFootprint | undefined;
  /** Building centre as [longitude, latitude]. */
  center: [number, number] | undefined;
  /** True when the Atlas feature is a canopy/shade structure. */
  isCanopy: boolean;
  /** True when the building has room-level data in um_rooms. */
  hasRooms: boolean;
  /**
   * Index into the Atlas graph node array. Validated against
   * atlasNodes at parse time; undefined when the reference is
   * out of range (none currently are).
   */
  entranceNode: number | undefined;
  /**
   * True when the Atlas dataset marked this name as inferred
   * (is_inferred_name). NOT a confirmed label.
   */
  nameIsInferred: boolean;
};

/** Raw GeoJSON shapes (private to this module). */
type RawBuildingsFile = {
  type: 'FeatureCollection';
  features: RawBuildingFeature[];
};

type RawBuildingFeature = {
  type: 'Feature';
  geometry: {
    type: 'Polygon';
    coordinates: [number, number][][];
  };
  properties: {
    id: string;
    name: string;
    name_ms: string | null;
    code: string;
    faculty_id: string;
    faculty_color: string;
    levels: number;
    height: number;
    category: string;
    is_canopy: boolean;
    is_inferred_name: boolean;
    wheelchair: string;
    website: string;
    center: [number, number];
    has_rooms: boolean;
    entrance_node: number;
  };
};

// ==========================================
// VALIDATION + PARSE
// ==========================================

const CATEGORIES: AtlasBuildingCategory[] = [
  'residential',
  'academic',
  'shelter',
  'admin',
  'medical',
  'research',
  'lecture_hall',
  'dining',
  'worship',
  'lab',
  'sports',
  'hall',
  'library',
  'parking',
  'religious',
];

export type AtlasBuildingsValidation = {
  buildingCount: number;
  valid: boolean;
  errors: string[];
  invalidEntranceNodes: number;
  invalidFootprints: number;
};

function isValidCoordinate(
  pair: unknown
): pair is [number, number] {
  return (
    Array.isArray(pair) &&
    pair.length >= 2 &&
    typeof pair[0] === 'number' &&
    Number.isFinite(pair[0]) &&
    typeof pair[1] === 'number' &&
    Number.isFinite(pair[1])
  );
}

function parseBuilding(
  feature: RawBuildingFeature
): AtlasBuilding | null {
  const props = feature.properties;
  if (!props || typeof props.id !== 'string') {
    return null;
  }

  // Footprint: first (outer) ring of the polygon, when valid.
  let footprint: AtlasFootprint | undefined;
  const rings = feature.geometry?.coordinates;
  if (Array.isArray(rings) && Array.isArray(rings[0])) {
    const ring = rings[0].filter(isValidCoordinate);
    if (ring.length >= 4) {
      footprint = { coordinates: ring };
    }
  }

  // entrance_node: only preserved when it references a real node.
  let entranceNode: number | undefined;
  if (
    typeof props.entrance_node === 'number' &&
    Number.isInteger(props.entrance_node) &&
    props.entrance_node >= 0 &&
    props.entrance_node < atlasNodes.length
  ) {
    entranceNode = props.entrance_node;
  }

  const category = CATEGORIES.includes(
    props.category as AtlasBuildingCategory
  )
    ? (props.category as AtlasBuildingCategory)
    : undefined;

  return {
    id: props.id,
    name: typeof props.name === 'string' ? props.name : props.id,
    nameMs:
      typeof props.name_ms === 'string' && props.name_ms !== ''
        ? props.name_ms
        : undefined,
    code:
      typeof props.code === 'string' && props.code !== ''
        ? props.code
        : undefined,
    category: category as AtlasBuildingCategory,
    facultyId:
      typeof props.faculty_id === 'string' && props.faculty_id !== ''
        ? props.faculty_id
        : undefined,
    levels:
      typeof props.levels === 'number' && Number.isFinite(props.levels)
        ? props.levels
        : undefined,
    heightMetres:
      typeof props.height === 'number' && Number.isFinite(props.height)
        ? props.height
        : undefined,
    footprint,
    center: isValidCoordinate(props.center)
      ? [props.center[0], props.center[1]]
      : undefined,
    isCanopy: props.is_canopy === true,
    hasRooms: props.has_rooms === true,
    entranceNode,
    nameIsInferred: props.is_inferred_name === true,
  };
}

const rawBuildings = umBuildingsJson as RawBuildingsFile;

const parseErrors: string[] = [];
let invalidEntranceNodes = 0;
let invalidFootprints = 0;

const parsedBuildings: AtlasBuilding[] = [];

for (const feature of rawBuildings.features ?? []) {
  const building = parseBuilding(feature);
  if (building === null) {
    parseErrors.push(`feature ${feature?.properties?.id} failed to parse`);
    continue;
  }
  if (building.entranceNode === undefined) {
    invalidEntranceNodes++;
  }
  if (building.footprint === undefined) {
    invalidFootprints++;
  }
  parsedBuildings.push(building);
}

/** All parsed Atlas buildings, including canopies. */
export const atlasBuildings: AtlasBuilding[] = parsedBuildings;

export const atlasBuildingsValidation: AtlasBuildingsValidation = {
  buildingCount: parsedBuildings.length,
  valid: parseErrors.length === 0,
  errors: parseErrors,
  invalidEntranceNodes,
  invalidFootprints,
};

// ==========================================
// CANOPY EXCLUSION
// ==========================================

// 137 of the 164 Atlas canopies are named "… — Covered Walkway
// Canopy": they are segments of covered walkways, not navigable
// destinations. The remaining 27 canopies are genuine landmarks
// (bus terminals, outdoor gym, Centrepoint, motorcycle shelters,
// dining canopies), so they stay in the destination set.
const COVERED_WALKWAY_PATTERN = /covered walkway/i;

/**
 * Buildings usable as ordinary destinations. Excludes covered
 * walkway canopy segments; keeps landmark canopies (shelters,
 * dining canopies) students actually navigate to.
 */
export const destinationBuildings: AtlasBuilding[] =
  atlasBuildings.filter(
    (building) =>
      !building.isCanopy ||
      !COVERED_WALKWAY_PATTERN.test(building.name)
  );

/**
 * Canopy structures excluded from destinationBuildings (covered
 * walkway segments). Retained separately so they can still be
 * surfaced as shelter/landmark features if needed.
 */
export const canopyStructures: AtlasBuilding[] =
  atlasBuildings.filter(
    (building) =>
      building.isCanopy &&
      COVERED_WALKWAY_PATTERN.test(building.name)
  );

// ==========================================
// LOOKUP HELPERS
// ==========================================

/** Finds an Atlas building by its id (e.g. "rel/7088374"). */
export function getAtlasBuildingById(
  id: string
): AtlasBuilding | undefined {
  return atlasBuildings.find((building) => building.id === id);
}

/**
 * Returns the footprint centre of a building (average of ring
 * vertices). Falls back to the Atlas `center` property when no
 * valid footprint exists.
 */
export function getBuildingCenter(
  building: AtlasBuilding
): { latitude: number; longitude: number } | undefined {
  if (building.footprint && building.footprint.coordinates.length > 0) {
    const ring = building.footprint.coordinates;
    // Exclude the duplicated closing vertex from the average.
    const open = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] &&
      ring[0][1] === ring[ring.length - 1][1]
      ? ring.slice(0, -1)
      : ring;
    const sumLon = open.reduce((s, c) => s + c[0], 0);
    const sumLat = open.reduce((s, c) => s + c[1], 0);
    return {
      latitude: sumLat / open.length,
      longitude: sumLon / open.length,
    };
  }
  if (building.center) {
    return {
      latitude: building.center[1],
      longitude: building.center[0],
    };
  }
  return undefined;
}

// ==========================================
// SUMMARY
// ==========================================

export function getAtlasBuildingsSummary() {
  const categories: Record<string, number> = {};
  let inferredNames = 0;
  let withEntrance = 0;
  let withFootprint = 0;

  for (const building of atlasBuildings) {
    const key = building.category ?? 'unknown';
    categories[key] = (categories[key] ?? 0) + 1;
    if (building.nameIsInferred) {
      inferredNames++;
    }
    if (building.entranceNode !== undefined) {
      withEntrance++;
    }
    if (building.footprint !== undefined) {
      withFootprint++;
    }
  }

  return {
    totalBuildings: atlasBuildings.length,
    destinationBuildings: destinationBuildings.length,
    canopyStructures: canopyStructures.length,
    categories,
    inferredNames,
    withEntranceNodes: withEntrance,
    withFootprints: withFootprint,
    validation: atlasBuildingsValidation.valid
      ? 'passed'
      : `${atlasBuildingsValidation.errors.length} errors`,
  };
}
