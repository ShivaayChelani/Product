import { env } from '../../config/env';

const GOOGLE_ROUTES_API_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';
const GOOGLE_ROUTES_TIMEOUT_MS = 8_000;
const OSRM_PRIMARY_BASE_URL = process.env.OSRM_BASE_URL || 'https://router.project-osrm.org';
const OSRM_MIRROR_BASE_URLS = [
  { baseUrl: 'https://routing.openstreetmap.de/routed-car', walkingBaseUrl: 'https://routing.openstreetmap.de/routed-foot' },
] as const;
const OSRM_TIMEOUT_MS = 4_500;
const ROUTE_CACHE_TTL_MS = 10 * 60 * 1000;

export type RouteTravelMode = 'driving' | 'walking';

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface DirectionsResult {
  distanceMeters: number;
  durationSeconds: number;
  /** Leaflet [lat, lng] pairs when geometry is requested. */
  geometry?: Array<[number, number]>;
  provider?: 'google' | 'osrm';
}

const routeCache = new Map<string, { result: DirectionsResult; expiresAt: number }>();

function routeCacheKey(origin: GeoPoint, destination: GeoPoint, mode: RouteTravelMode, geometry: boolean): string {
  return `${mode}|${geometry ? 'g' : 'n'}|${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}|${destination.lat.toFixed(4)},${destination.lng.toFixed(4)}`;
}

interface GoogleRoutesResponse {
  routes?: Array<{
    distanceMeters?: number;
    /** Google returns a string like "1560s". */
    duration?: string;
    polyline?: {
      geoJsonLinestring?: {
        type?: string;
        /** [lng, lat] pairs from Google — mapped to [lat, lng] below. */
        coordinates?: Array<[number, number]>;
      };
    };
  }>;
}

/**
 * Converts Google's "1560s" duration string to whole seconds.
 */
function parseGoogleDurationSeconds(duration: string | undefined): number {
  if (typeof duration !== 'string') return Number.NaN;
  const seconds = Number(duration.replace(/\D/g, ''));
  return Number.isFinite(seconds) ? seconds : Number.NaN;
}

function calibrateOsrmDurationSeconds(
  distanceMeters: number,
  rawDurationSeconds: number,
  mode: RouteTravelMode,
): number {
  if (!Number.isFinite(distanceMeters) || distanceMeters <= 0) return rawDurationSeconds;
  if (!Number.isFinite(rawDurationSeconds) || rawDurationSeconds <= 0) return rawDurationSeconds;
  if (mode === 'walking') {
    // Cap unrealistic foot speeds above 5.2 km/h while trusting street-path geometry.
    const minWalkSeconds = Math.round(distanceMeters / ((5.2 * 1000) / 3600));
    return Math.max(Math.round(rawDurationSeconds), minWalkSeconds);
  }
  const distanceKm = distanceMeters / 1000;
  // OSRM free-flow ignores traffic signals, intersections, and mixed Indian road speeds.
  // Scale raw route time modestly and blend urban->highway speed ceilings by distance.
  const scaledRawSeconds =
    distanceKm <= 40
      ? Math.round(rawDurationSeconds * 1.3 + 90)
      : Math.round(rawDurationSeconds * 1.2);
  let maxSpeedKmh = 30;
  if (distanceKm > 40) {
    maxSpeedKmh = 48;
  } else if (distanceKm > 15) {
    const t = (distanceKm - 15) / 25;
    maxSpeedKmh = 30 + t * 12; // 30 km/h at 15 km -> 42 km/h at 40 km
  }
  const minRealisticSeconds = Math.round(distanceMeters / ((maxSpeedKmh * 1000) / 3600));
  return Math.max(scaledRawSeconds, minRealisticSeconds);
}

/**
 * Calls the Google Routes API (computeRoutes) for driving (traffic-aware) or walking.
 * Returns null on any failure or missing configuration so callers degrade gracefully.
 */
export async function fetchGoogleRouteDirections(
  origin: GeoPoint,
  destination: GeoPoint,
  options?: { timeoutMs?: number; geometry?: boolean; mode?: RouteTravelMode },
): Promise<DirectionsResult | null> {
  const apiKey = env.googleMapsApiKey;
  if (!apiKey) return null;

  const mode: RouteTravelMode = options?.mode === 'walking' ? 'walking' : 'driving';
  const includeGeometry = options?.geometry !== false;
  const isTestEnv = process.env.NODE_ENV === 'test' || process.env.VITEST === 'true';
  const key = routeCacheKey(origin, destination, mode, includeGeometry);
  const cached = !isTestEnv ? routeCache.get(key) : undefined;
  if (cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    options?.timeoutMs ?? GOOGLE_ROUTES_TIMEOUT_MS,
  );

  const body: Record<string, unknown> = {
    origin: { location: { latLng: { latitude: origin.lat, longitude: origin.lng } } },
    destination: {
      location: { latLng: { latitude: destination.lat, longitude: destination.lng } },
    },
    travelMode: mode === 'walking' ? 'WALK' : 'DRIVE',
    units: 'METRIC',
  };
  if (mode === 'driving') {
    body.routingPreference = 'TRAFFIC_AWARE';
  }
  if (includeGeometry) {
    body.polylineEncoding = 'GEOJSON_LINESTRING';
  }

  try {
    const res = await fetch(GOOGLE_ROUTES_API_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': includeGeometry
          ? 'routes.duration,routes.distanceMeters,routes.polyline'
          : 'routes.duration,routes.distanceMeters',
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as GoogleRoutesResponse;
    const route = data?.routes?.[0];
    if (!route) return null;

    const distanceMeters = Number(route.distanceMeters);
    const durationSeconds = parseGoogleDurationSeconds(route.duration);
    if (!Number.isFinite(distanceMeters) || distanceMeters < 0) return null;
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return null;

    const coordinates = route.polyline?.geoJsonLinestring?.coordinates;
    const geometry =
      includeGeometry && Array.isArray(coordinates)
        ? coordinates.map((c) => [c[1], c[0]] as [number, number])
        : undefined;

    const result: DirectionsResult = { distanceMeters, durationSeconds, geometry };
    if (!isTestEnv) {
      routeCache.set(key, { result, expiresAt: Date.now() + ROUTE_CACHE_TTL_MS });
    }
    return result;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchOsrmSingleHost(
  baseUrl: string,
  origin: GeoPoint,
  destination: GeoPoint,
  mode: RouteTravelMode,
  includeGeometry: boolean,
  timeoutMs: number,
): Promise<DirectionsResult | null> {
  const profile = mode === 'walking' ? 'foot' : 'driving';
  const overview = includeGeometry ? 'full&geometries=geojson' : 'false';
  const url = `${baseUrl}/route/v1/${profile}/${origin.lng},${origin.lat};${destination.lng},${destination.lat}?overview=${overview}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'PalSafar/1.0',
      },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      code?: string;
      routes?: Array<{
        distance?: number;
        duration?: number;
        geometry?: { coordinates?: Array<[number, number]> };
      }>;
    };
    const route = json?.routes?.[0];
    if (!route || json?.code !== 'Ok') return null;

    const distanceMeters = Number(route.distance);
    const rawDurationSeconds = Number(route.duration);
    if (!Number.isFinite(distanceMeters) || distanceMeters <= 0) return null;
    if (!Number.isFinite(rawDurationSeconds) || rawDurationSeconds <= 0) return null;

    const durationSeconds = calibrateOsrmDurationSeconds(distanceMeters, rawDurationSeconds, mode);
    const coords = route.geometry?.coordinates;
    const geometry = includeGeometry && Array.isArray(coords)
      ? coords.map((c) => [c[1], c[0]] as [number, number])
      : undefined;

    return { distanceMeters, durationSeconds, geometry, provider: 'osrm' };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Resolves real street/road distance and duration using Google Routes first and
 * OSRM fallback (primary + OSM DE mirror), returning null cleanly if offline or in tests.
 */
export async function fetchRouteDirectionsWithFallback(
  origin: GeoPoint,
  destination: GeoPoint,
  options?: { timeoutMs?: number; geometry?: boolean; mode?: RouteTravelMode; allowOsrmInTest?: boolean },
): Promise<DirectionsResult | null> {
  if (
    !Number.isFinite(origin.lat) || !Number.isFinite(origin.lng)
    || !Number.isFinite(destination.lat) || !Number.isFinite(destination.lng)
  ) {
    return null;
  }
  if (Math.abs(origin.lat - destination.lat) < 1e-6 && Math.abs(origin.lng - destination.lng) < 1e-6) {
    return null;
  }

  const google = await fetchGoogleRouteDirections(origin, destination, options);
  if (google) return { ...google, provider: 'google' };

  const isTestEnv = process.env.NODE_ENV === 'test' || process.env.VITEST === 'true';
  if (isTestEnv && !options?.allowOsrmInTest) {
    return null;
  }

  const mode: RouteTravelMode = options?.mode === 'walking' ? 'walking' : 'driving';
  const includeGeometry = options?.geometry === true;
  const key = `osrm|${routeCacheKey(origin, destination, mode, includeGeometry)}`;
  const cached = !isTestEnv ? routeCache.get(key) : undefined;
  if (cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }

  const timeoutMs = options?.timeoutMs ?? OSRM_TIMEOUT_MS;
  const candidateHosts = [
    OSRM_PRIMARY_BASE_URL,
    ...(!process.env.OSRM_BASE_URL
      ? OSRM_MIRROR_BASE_URLS.map((m) => (mode === 'walking' ? m.walkingBaseUrl : m.baseUrl))
      : []),
  ];

  for (const host of candidateHosts) {
    const result = await fetchOsrmSingleHost(host, origin, destination, mode, includeGeometry, timeoutMs);
    if (result) {
      if (!isTestEnv) {
        routeCache.set(key, { result, expiresAt: Date.now() + ROUTE_CACHE_TTL_MS });
      }
      return result;
    }
  }
  return null;
}
