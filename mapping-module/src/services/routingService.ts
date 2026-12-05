
export type RouteCoordinate = {
  latitude: number;
  longitude: number;
};

export type WalkingRoute = {
  coordinates: RouteCoordinate[];
  distanceKm: number;
  durationMinutes: number;
};

const VALHALLA_URL = 'https://valhalla1.openstreetmap.de/route';

// Decode Valhalla's encoded polyline (precision 6)
function decodePolyline(encoded: string): RouteCoordinate[] {
  const coordinates: RouteCoordinate[] = [];

  let index = 0;
  let latitude = 0;
  let longitude = 0;

  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let byte: number;

    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);

    const latitudeChange =
      (result & 1) ? ~(result >> 1) : (result >> 1);

    latitude += latitudeChange;

    result = 0;
    shift = 0;

    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);

    const longitudeChange =
      (result & 1) ? ~(result >> 1) : (result >> 1);

    longitude += longitudeChange;

    coordinates.push({
      latitude: latitude / 1000000,
      longitude: longitude / 1000000,
    });
  }

  return coordinates;
}

export async function calculateWalkingRoute(
  origin: RouteCoordinate,
  destination: RouteCoordinate
): Promise<WalkingRoute> {

  const requestBody = {
    locations: [
      {
        lat: origin.latitude,
        lon: origin.longitude,
        type: 'break',
      },
      {
        lat: destination.latitude,
        lon: destination.longitude,
        type: 'break',
      },
    ],
    costing: 'pedestrian',
    units: 'kilometers',
    shape_format: 'polyline6',
    directions_type: 'none',
  };

  const REQUEST_TIMEOUT_MS = 10000;

  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS
  );

  let response: Response;

  try {
    response = await fetch(VALHALLA_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(
        'The routing request timed out. Please check your connection and try again.'
      );
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    throw new Error(`Routing server error: ${response.status}`);
  }

  const data = await response.json();

  if (data.error) {
    const errorMessage =
      typeof data.error === 'object' && data.error.message
        ? String(data.error.message)
        : typeof data.error === 'string'
          ? data.error
          : JSON.stringify(data.error);

    throw new Error(errorMessage);
  }

  const leg = data.trip?.legs?.[0];

  if (!leg?.shape) {
    throw new Error('No walking route was found.');
  }

  const coordinates = decodePolyline(leg.shape);

  return {
    coordinates,
    distanceKm: data.trip.summary.length,
    durationMinutes: data.trip.summary.time / 60,
  };
}
