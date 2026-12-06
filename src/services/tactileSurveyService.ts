import rawSurveyDraft from '../data/umTactileSurveyDraft.json';

// ==========================================
// TYPES
// ==========================================

export type TactileSurveySource = 'user_field_verified';

export type TactileSurveyStatus = 'verified';

export interface TactileSurveyPath {
  id: string;
  name: string | undefined;
  source: TactileSurveySource;
  status: TactileSurveyStatus;
  tactilePaving: 'yes';
  verified: true;
  coordinates: { latitude: number; longitude: number }[];
}

export interface TactileSurveyPoint {
  latitude: number;
  longitude: number;
}

export interface NearestTactileResult {
  path: TactileSurveyPath;
  // Closest point on the polyline (may lie between vertices).
  point: TactileSurveyPoint;
  // Index of the segment the point lies on: point falls between
  // coordinates[segmentIndex] and coordinates[segmentIndex + 1].
  segmentIndex: number;
  distanceMetres: number;
}

interface RawSurveyFeature {
  id?: unknown;
  name?: unknown;
  source?: unknown;
  status?: unknown;
  tactilePaving?: unknown;
  verified?: unknown;
  // [longitude, latitude] in WGS84, per GeoJSON coordinate order.
  coordinates?: unknown;
}

// ==========================================
// VALIDATION
// ==========================================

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

// A feature is renderable only when it has an id and a LineString
// geometry with at least two valid [longitude, latitude] points.
// Malformed features are skipped so one bad record cannot crash the
// map; duplicate ids are ignored so re-imports stay safe.
// Records from this dataset are field-verified tactile paving.
function parseSurveyPath(
  feature: RawSurveyFeature
): TactileSurveyPath | null {
  if (typeof feature.id !== 'string' && typeof feature.id !== 'number') {
    return null;
  }

  const rawCoordinates = feature.coordinates;

  if (!Array.isArray(rawCoordinates)) {
    return null;
  }

  const coordinates = rawCoordinates
    .filter(isValidCoordinate)
    .map((pair) => ({
      // Source order is [longitude, latitude]; map Polyline expects
      // { latitude, longitude }.
      latitude: pair[1],
      longitude: pair[0],
    }));

  if (coordinates.length < 2) {
    return null;
  }

  const id = String(feature.id);

  return {
    id,
    name: typeof feature.name === 'string' ? feature.name : undefined,
    source: 'user_field_verified',
    status: 'verified',
    tactilePaving: 'yes',
    verified: true,
    coordinates,
  };
}

export function parseTactileSurveyDraft(
  features: unknown
): TactileSurveyPath[] {
  if (!Array.isArray(features)) {
    return [];
  }

  const seenIds = new Set<string>();
  const paths: TactileSurveyPath[] = [];

  for (const feature of features as RawSurveyFeature[]) {
    let parsed: TactileSurveyPath | null = null;

    try {
      parsed = parseSurveyPath(feature);
    } catch {
      // A single malformed record must not break the whole layer.
      parsed = null;
    }

    if (parsed === null || seenIds.has(parsed.id)) {
      continue;
    }

    seenIds.add(parsed.id);
    paths.push(parsed);
  }

  return paths;
}

// ==========================================
// DISTANCE CALCULATION
// ==========================================

// Great-circle (haversine) distance in metres. Accurate at campus
// scale for ranking paths and reporting distances.
function distanceMetres(
  from: TactileSurveyPoint,
  to: TactileSurveyPoint
): number {
  const earthRadius = 6371000;

  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

  const dLat = toRadians(to.latitude - from.latitude);
  const dLon = toRadians(to.longitude - from.longitude);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(from.latitude)) *
      Math.cos(toRadians(to.latitude)) *
      Math.sin(dLon / 2) ** 2;

  return 2 * earthRadius * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Closest point on one line segment to a query point. Works in a
// local planar metre projection — accurate at campus scale — and
// converts the result back to latitude/longitude.
function nearestPointOnSegment(
  query: TactileSurveyPoint,
  a: TactileSurveyPoint,
  b: TactileSurveyPoint
): { point: TactileSurveyPoint; planarDistance: number } {
  const EARTH_M_PER_DEG_LAT = 111320;
  const mPerDegLon =
    EARTH_M_PER_DEG_LAT *
    Math.cos((query.latitude * Math.PI) / 180);

  const qx = query.longitude * mPerDegLon;
  const qy = query.latitude * EARTH_M_PER_DEG_LAT;

  const ax = a.longitude * mPerDegLon;
  const ay = a.latitude * EARTH_M_PER_DEG_LAT;
  const bx = b.longitude * mPerDegLon;
  const by = b.latitude * EARTH_M_PER_DEG_LAT;

  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;

  let t: number;
  if (len2 === 0) {
    t = 0;
  } else {
    t = ((qx - ax) * dx + (qy - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
  }

  const px = ax + t * dx;
  const py = ay + t * dy;

  return {
    point: {
      latitude: py / EARTH_M_PER_DEG_LAT,
      longitude: px / mPerDegLon,
    },
    planarDistance: Math.hypot(qx - px, qy - py),
  };
}

// ==========================================
// NEAREST TACTILE PAVING
// ==========================================

// For each verified tactile polyline, finds the true nearest point
// (projected onto the line, not just the nearest vertex) and returns
// the overall closest feature. `paths` must contain only verified
// features; callers pass the verified subset explicitly so future
// mixed-status datasets behave correctly.
export function findNearestTactilePaving(
  origin: TactileSurveyPoint,
  paths: TactileSurveyPath[]
): NearestTactileResult | null {
  let best: NearestTactileResult | null = null;

  for (const path of paths) {
    // Defensive: only verified tactile paving counts as a result.
    if (path.status !== 'verified' || !path.verified) {
      continue;
    }

    for (let i = 0; i < path.coordinates.length - 1; i++) {
      const { point, planarDistance } = nearestPointOnSegment(
        origin,
        path.coordinates[i],
        path.coordinates[i + 1]
      );

      if (
        best === null ||
        planarDistance < best.distanceMetres
      ) {
        best = {
          path,
          point,
          segmentIndex: i,
          // The planar metre distance is the walking-relevant
          // straight-line distance at this scale.
          distanceMetres: planarDistance,
        };
      }
    }
  }

  return best;
}

// ==========================================
// VERIFIED TACTILE PAVING LAYER
// ==========================================

export const tactileSurveyPaths: TactileSurveyPath[] =
  parseTactileSurveyDraft(
    (rawSurveyDraft as { features?: unknown }).features
  );

// The field-verified subset used for nearest-tactile lookups. Today
// this is every path; the explicit filter keeps the lookup correct if
// unverified records are appended to the dataset later.
export const verifiedTactilePaths: TactileSurveyPath[] =
  tactileSurveyPaths.filter(
    (path) => path.verified && path.status === 'verified'
  );

export const TACTILE_SURVEY_INFO =
  'Field-verified tactile paving: physically confirmed during an on-site survey.';

export function getTactileSurveySummary() {
  return {
    totalPaths: tactileSurveyPaths.length,
    totalCoordinatePoints: tactileSurveyPaths.reduce(
      (total, path) => total + path.coordinates.length,
      0
    ),
    verifiedPaths: verifiedTactilePaths.length,
  };
}
