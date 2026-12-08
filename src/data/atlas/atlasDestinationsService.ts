import umFacultiesJson from './umFaculties.json';
import { destinationBuildings, AtlasBuilding } from './atlasBuildingsService';

// ==========================================
// UM 3D ATLAS — FACULTY ZONES + DESTINATION LAYER
// ==========================================
//
// Source: external-datasets/um-3d-atlas/um_faculties.geojson
// (copied verbatim to src/data/atlas/umFaculties.json).
//
// 46 zones: 17 faculty, 14 college, 7 institute, 6 landmark,
// 2 medical. Rich metadata (bilingual names, categories,
// facilities, departments). Camera presets (zoom/pitch/bearing)
// are 3D-visualisation artifacts and intentionally dropped.
//
// This module PREPARES the building/facility destination layer
// without replacing the existing destination search UI
// (src/components/DestinationSearch.tsx, which serves the 3
// hardcoded destinations in destinationData.ts). The existing
// destinations remain fully functional and untouched; this layer
// is additive.
//
// To keep search results manageable with 742 candidate buildings:
//   - searchAtlasDestinations() requires a query of at least 2
//     characters and returns at most `limit` results (default 20),
//     ranked by name-match quality.
//   - Buildings with confirmed names rank above inferred names.
//   - Category filters (destination categories + faculty zones)
//     allow the UI to group results later.
//
// ==========================================
// TYPES
// ==========================================

export type AtlasZoneKind =
  | 'faculty'
  | 'landmark'
  | 'institute'
  | 'medical'
  | 'college';

export type AtlasFacultyZone = {
  id: string;
  code: string | undefined;
  zoneKind: AtlasZoneKind;
  name: string;
  nameMs: string | undefined;
  category: string | undefined;
  color: string | undefined;
  website: string | undefined;
  center: { latitude: number; longitude: number } | undefined;
  facilities: string[];
  departments: string[];
  description: string | undefined;
};

/**
 * Unified search destination combining Atlas buildings and
 * faculty zones. `kind` distinguishes the two sources.
 */
export type AtlasSearchDestination = {
  id: string;
  name: string;
  /** Display category for grouping. */
  category: string;
  kind: 'building' | 'faculty-zone';
  latitude: number;
  longitude: number;
  /** Atlas graph node index when the building has an entrance. */
  entranceNode: number | undefined;
  /** True when the Atlas name is inferred, not confirmed. */
  nameIsInferred: boolean;
  building: AtlasBuilding | undefined;
};

/** Raw GeoJSON shapes (private). */
type RawFacultiesFile = {
  type: 'FeatureCollection';
  features: unknown[];
};

const ZONE_KINDS: AtlasZoneKind[] = [
  'faculty',
  'landmark',
  'institute',
  'medical',
  'college',
];

// ==========================================
// PARSE
// ==========================================

const rawFaculties = umFacultiesJson as unknown as RawFacultiesFile;

type RawZoneProperties = {
  id?: unknown;
  code?: unknown;
  zone_kind?: unknown;
  name?: unknown;
  name_ms?: unknown;
  category?: unknown;
  color?: unknown;
  website?: unknown;
  center?: unknown;
  facilities?: unknown;
  departments?: unknown;
  description?: unknown;
};

type RawZoneFeature = { properties?: RawZoneProperties };

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function asCoordinate(
  value: unknown
): { latitude: number; longitude: number } | undefined {
  if (
    Array.isArray(value) &&
    typeof value[0] === 'number' &&
    Number.isFinite(value[0]) &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[1])
  ) {
    return { latitude: value[1], longitude: value[0] };
  }
  return undefined;
}

const atlasFacultyZones: AtlasFacultyZone[] = (rawFaculties.features as RawZoneFeature[])
  .map((feature) => {
    const p = feature.properties ?? {};
    const id = asString(p.id);
    const name = asString(p.name);
    if (id === undefined || name === undefined) {
      return undefined;
    }
    const zoneKind = asString(p.zone_kind);
    return {
      id,
      code: asString(p.code),
      zoneKind:
        zoneKind !== undefined &&
        ZONE_KINDS.includes(zoneKind as AtlasZoneKind)
          ? (zoneKind as AtlasZoneKind)
          : 'landmark',
      name,
      nameMs: asString(p.name_ms),
      category: asString(p.category),
      color: asString(p.color),
      website: asString(p.website),
      center: asCoordinate(p.center),
      facilities: Array.isArray(p.facilities)
        ? p.facilities.filter((f): f is string => typeof f === 'string')
        : [],
      departments: Array.isArray(p.departments)
        ? p.departments.filter((d): d is string => typeof d === 'string')
        : [],
      description: asString(p.description),
    };
  })
  .filter((zone): zone is AtlasFacultyZone => zone !== undefined);

/** All 46 Atlas faculty/college/institute/landmark zones. */
export const atlasZones: AtlasFacultyZone[] = atlasFacultyZones;

// ==========================================
// BUILDING CENTER RESOLUTION
// ==========================================

import { getBuildingCenter } from './atlasBuildingsService';

function buildingCenterLatLon(
  building: AtlasBuilding
): { latitude: number; longitude: number } | undefined {
  return getBuildingCenter(building);
}

// ==========================================
// DESTINATION LAYER
// ==========================================

/** All destination buildings + faculty zones as search targets. */
export const atlasSearchDestinations: AtlasSearchDestination[] = [
  ...destinationBuildings
    .map((building): AtlasSearchDestination | undefined => {
      const center = buildingCenterLatLon(building);
      if (!center) {
        return undefined;
      }
      return {
        id: `atlas-building-${building.id}`,
        name: building.name,
        category: building.category ?? 'building',
        kind: 'building',
        latitude: center.latitude,
        longitude: center.longitude,
        entranceNode: building.entranceNode,
        nameIsInferred: building.nameIsInferred,
        building,
      };
    })
    .filter(
      (destination): destination is AtlasSearchDestination =>
        destination !== undefined
    ),
  ...atlasFacultyZones
    .filter((zone) => zone.center !== undefined)
      .map((zone): AtlasSearchDestination => ({
      id: `atlas-zone-${zone.id}`,
      name: zone.name,
      category: zone.zoneKind,
      kind: 'faculty-zone',
      latitude: zone.center!.latitude,
      longitude: zone.center!.longitude,
      entranceNode: undefined,
      nameIsInferred: false,
      building: undefined,
    })),
];

// ==========================================
// SEARCH
// ==========================================

const MIN_QUERY_LENGTH = 2;
const DEFAULT_RESULT_LIMIT = 20;

/**
 * Ranks how well a destination name matches a query.
 * 0 = no match. Higher = better.
 */
function matchScore(query: string, name: string): number {
  const q = query.toLowerCase();
  const n = name.toLowerCase();
  if (n === q) return 100;
  if (n.startsWith(q)) return 80;
  const idx = n.indexOf(q);
  if (idx >= 0) return 50 - Math.min(idx, 20);
  return 0;
}

/**
 * Searches Atlas buildings and faculty zones by name.
 * Returns at most `limit` results, best matches first;
 * confirmed names rank above inferred names.
 */
export function searchAtlasDestinations(
  query: string,
  limit: number = DEFAULT_RESULT_LIMIT
): AtlasSearchDestination[] {
  const trimmed = query.trim();
  if (trimmed.length < MIN_QUERY_LENGTH) {
    return [];
  }

  return atlasSearchDestinations
    .map((destination) => ({
      destination,
      score: matchScore(trimmed, destination.name),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      // Confirmed names above inferred names at equal score.
      if (a.destination.nameIsInferred !== b.destination.nameIsInferred) {
        return a.destination.nameIsInferred ? 1 : -1;
      }
      return a.destination.name.localeCompare(b.destination.name);
    })
    .slice(0, limit)
    .map((entry) => entry.destination);
}

// ==========================================
// SUMMARY
// ==========================================

export function getAtlasDestinationsSummary() {
  const kinds = { building: 0, 'faculty-zone': 0 };
  let withEntrance = 0;
  let inferredNames = 0;

  for (const destination of atlasSearchDestinations) {
    kinds[destination.kind]++;
    if (destination.entranceNode !== undefined) {
      withEntrance++;
    }
    if (destination.nameIsInferred) {
      inferredNames++;
    }
  }

  return {
    totalDestinations: atlasSearchDestinations.length,
    buildings: kinds.building,
    facultyZones: kinds['faculty-zone'],
    withEntranceNodes: withEntrance,
    inferredNames,
  };
}
