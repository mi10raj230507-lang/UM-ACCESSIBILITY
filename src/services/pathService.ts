import rawOSMData from '../data/umPaths.json';

// ==========================================
// TYPES
// ==========================================

export type PathClassification =
  | 'accessible'
  | 'limited'
  | 'inaccessible'
  | 'stairs'
  | 'unknown';

export type AccessStatus =
  | 'restricted'
  | 'unrestricted'
  | 'unknown';


export type RouteEligibility =
  | 'confirmed'
  | 'caution'
  | 'blocked';

export interface PathCoordinate {
  latitude: number;
  longitude: number;
}

export interface CampusPath {
  id: number;
  nodeIds: number[];
  classification: PathClassification;
  accessStatus: AccessStatus;

  highway?: string;
  wheelchair?: string;
  ramp?: string;
  surface?: string;
  incline?: string;
  handrail?: string;
  access?: string;
  foot?: string;
  tactilePaving?: string;
  crossing?: string;
  footway?: string;
  name?: string;

  coordinates: PathCoordinate[];
}

interface OSMWay {
  id: number;
  nodes?: number[];

  geometry?: {
    lat: number;
    lon: number;
  }[];

  tags?: {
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
    [key: string]: string | undefined;
  };
}


// ==========================================
// ACCESS RESTRICTION CLASSIFICATION
// ==========================================


export function classifyAccessStatus(
  tags: OSMWay['tags']
): AccessStatus {

  if (!tags) return 'unknown';

  const access = tags.access?.toLowerCase();
  const foot = tags.foot?.toLowerCase();

  const restrictedValues = [
    'private',
    'no',
    'permit',
    'restricted',
    'military',
  ];

  if (
    [access, foot].some(
      value => value !== undefined &&
        restrictedValues.includes(value)
    )
  ) {
    return 'restricted';
  }

  const unrestrictedValues = [
    'yes',
    'permissive',
    'designated',
  ];

  if (
    unrestrictedValues.includes(access ?? '') ||
    unrestrictedValues.includes(foot ?? '')
  ) {
    return 'unrestricted';
  }

  return 'unknown';
}

// ==========================================
// ACCESSIBILITY CLASSIFICATION
// ==========================================


export function classifyPath(
  tags: OSMWay['tags']
): PathClassification {

  if (!tags) return 'unknown';

  const highway = tags.highway?.toLowerCase();
  const wheelchair = tags.wheelchair?.toLowerCase();

  if (highway === 'steps') {
    return 'stairs';
  }

  if (wheelchair === 'no') {
    return 'inaccessible';
  }

  if (wheelchair === 'yes') {
    return 'accessible';
  }

  // wheelchair=limited: known partial accessibility (e.g.
  // accessible with assistance, or a steep but passable route).
  // Kept distinct from 'unknown' so known-limited information is
  // never silently collapsed into no-information. It is NEVER
  // treated as fully accessible; routing stays conservative
  // (caution) — see getRouteEligibility.
  if (wheelchair === 'limited') {
    return 'limited';
  }

  return 'unknown';
}

// ==========================================
// WHEELCHAIR ROUTE ELIGIBILITY
// ==========================================

export function getRouteEligibility(
  path: Pick<CampusPath, 'classification' | 'accessStatus'>
): RouteEligibility {

  // Known restricted access.

  if (path.accessStatus === 'restricted') {
    return 'blocked';
  }

  // Known physical barriers.

  if (
    path.classification === 'stairs' ||
    path.classification === 'inaccessible'
  ) {
    return 'blocked';
  }

  // OSM explicitly indicates wheelchair accessibility,
  // with no known access restriction.
  // Note: 'limited' never reaches here — it falls through to
  // caution below, preserving the conservative rule that
  // wheelchair=limited is not fully accessible.

  if (
  path.classification === 'accessible' &&
  path.accessStatus === 'unrestricted'
) {
  return 'confirmed';
}

  // wheelchair=limited and all insufficient-information cases
  // (including 'limited' with unrestricted access): caution.

  return 'caution';
}
// ==========================================
// CONVERT OSM DATA INTO CAMPUS PATHS
// ==========================================

const osmWays = rawOSMData.elements as OSMWay[];

// Parses an Overpass way export into CampusPath records.
// Used for the routing dataset (umPaths.json) and, separately,
// for display-only datasets. No value inference: missing tags
// stay undefined (unknown).
export function parseCampusPaths(elements: unknown): CampusPath[] {
  return (elements as OSMWay[])
    .filter(
      (way) =>
      way.geometry &&
      way.geometry.length >= 2
    )
    .map((way) => {

      const tags = way.tags ?? {};

      return {

      id: way.id,

      nodeIds: way.nodes ?? [],

      classification: classifyPath(tags),

      accessStatus: classifyAccessStatus(tags),

      highway: tags.highway,

      wheelchair: tags.wheelchair,

      ramp: tags.ramp,

      surface: tags.surface,

      incline: tags.incline,

      handrail: tags.handrail,

      access: tags.access,

      foot: tags.foot,

      tactilePaving: tags.tactile_paving,

      crossing: tags.crossing,

      footway: tags.footway,

      name: tags.name,

      coordinates: way.geometry!.map(
        (point) => ({
          latitude: point.lat,
          longitude: point.lon,
        })
      ),

      };

    });
}

export const campusPaths: CampusPath[] = parseCampusPaths(osmWays);


// ==========================================
// PATH SUMMARY
// ==========================================

export function getPathSummary() {

  const summary = {
    totalPaths: campusPaths.length,
    accessible: 0,
    limited: 0,
    inaccessible: 0,
    stairs: 0,
    unknown: 0,
    restricted: 0,
    unrestricted: 0,
    accessUnknown: 0,
  };

  campusPaths.forEach((path) => {

    switch (path.classification) {

      case 'accessible':
        summary.accessible++;
        break;

      case 'limited':
        summary.limited++;
        break;

      case 'inaccessible':
        summary.inaccessible++;
        break;

      case 'stairs':
        summary.stairs++;
        break;

      case 'unknown':
        summary.unknown++;
        break;

    }

    switch (path.accessStatus) {

      case 'restricted':
        summary.restricted++;
        break;

      case 'unrestricted':
        summary.unrestricted++;
        break;

      case 'unknown':
        summary.accessUnknown++;
        break;

    }

  });

  return summary;

}
// ==========================================
// ROUTE ELIGIBILITY SUMMARY
// ==========================================

export function getRouteEligibilitySummary() {

  const summary = {
    confirmed: 0,
    caution: 0,
    blocked: 0,
  };

  campusPaths.forEach((path) => {

    const eligibility = getRouteEligibility(path);

    summary[eligibility]++;

  });

  return summary;
}
// ==========================================
// DEBUG: ROUTE ELIGIBILITY RESULTS
// ==========================================

console.log(
  'UM ROUTE ELIGIBILITY:',
  getRouteEligibilitySummary()
);

// ==========================================
// DEBUG: WHEELCHAIR-YES PATHS
// ==========================================

console.log(
  'WHEELCHAIR YES PATHS:',
  campusPaths
    .filter((path) => path.wheelchair === 'yes')
    .map((path) => ({
      id: path.id,
      highway: path.highway,
      classification: path.classification,
      accessStatus: path.accessStatus,
      eligibility: getRouteEligibility(path),
      ramp: path.ramp,
      surface: path.surface,
    }))
);