/**
 * OSRM routing service — OpenStreetMap-based road routing.
 *
 * Architecture: Mobile App → OSRM API → OSM road network → Real road route
 *
 * Coordinate convention: OSRM expects [longitude, latitude] order.
 * Internal usage: { lat, lng } — convert to [lng, lat] before OSRM calls.
 *
 * Routing profiles: 'driving', 'walking', 'cycling'
 * — Must be supported by the deployed OSRM instance.
 *
 * Cache: lightweight TTL cache keyed by origin+destination+profile.
 * GPS coordinates rounded before key generation to avoid stale cache misses.
 */
export type TravelProfile = 'driving' | 'walking' | 'cycling';

/**
 * Normalized route result — all consumers use this shape.
 */
export type RouteResult = {
  /** Road distance in meters (from OSRM API). */
  distanceMeters: number;
  /** Travel duration in seconds (from OSRM API). */
  durationSeconds: number;
  /**
   * Route geometry as GeoJSON [longitude, latitude] pairs.
   * Use as-is with Leaflet polyline via L.polyline(route.geometry).
   * Internal format: { lat, lng } — convert to [lng, lat] for OSRM.
   */
  geometry: [number, number][];
  /** Travel profile used. */
  profile: TravelProfile;
  /** Always 'routing' when routing succeeded. */
  source: 'routing';
  /** Underlying routing provider. */
  provider?: 'google' | 'osrm';
};

/** OSRM base URL — configure via environment variable VITE_ROUTING_BASE_URL */
const DEFAULT_ROUTING_BASE_URL = 'https://router.project-osrm.org';
const MIRROR_ROUTING_URLS: Record<TravelProfile, string> = {
  driving: 'https://routing.openstreetmap.de/routed-car',
  walking: 'https://routing.openstreetmap.de/routed-foot',
  cycling: 'https://routing.openstreetmap.de/routed-bike',
};
let routingBaseUrl: string = DEFAULT_ROUTING_BASE_URL;

/** Set the OSRM routing base URL (e.g. self-hosted deployment). */
export function setRoutingBaseUrl(url: string): void {
  routingBaseUrl = url;
}

/**
 * Cache for route results — TTL 10 minutes, bounded by origin+dest+profile key.
 * GPS coordinates rounded before key generation to avoid cache misses
 * from minor location jitter.
 */
const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_ROUTE_CACHE_ENTRIES = 200;
type CachedRoute = RouteResult & { expiresAt: number };
const routeCache = new Map<string, CachedRoute>();

function setBoundedRouteCache(key: string, value: CachedRoute): void {
  if (routeCache.has(key)) routeCache.delete(key);
  while (routeCache.size >= MAX_ROUTE_CACHE_ENTRIES) {
    const oldest = routeCache.keys().next().value;
    if (oldest === undefined) break;
    routeCache.delete(oldest);
  }
  routeCache.set(key, value);
}

/**
 * Round coordinates to suppress GPS jitter in cache keys.
 *
 * Bucket size is 1e-4 deg (~11 m), which is coarser than typical handheld GPS
 * drift (~5-10 m). Rounding to a finer precision would let sub-bucket jitter
 * produce a distinct key and defeat the cache, which is the opposite of what
 * this is here for.
 */
function roundCoord(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/** Stable cache key incorporating profile, rounded origin, and destination */
function makeRouteCacheKey(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number,
  profile: TravelProfile,
): string {
  return (
    profile +
    '|' +
    roundCoord(originLat).toFixed(4) +
    ',' +
    roundCoord(originLng).toFixed(4) +
    '|' +
    roundCoord(destLat).toFixed(4) +
    ',' +
    roundCoord(destLng).toFixed(4)
  );
}

/**
 * Get a road route from OSRM API.
 *
 * @param originLat - Origin latitude
 * @param originLng - Origin longitude
 * @param destLat - Destination latitude
 * @param destLng - Destination longitude
 * @param profile - Travel profile: 'driving', 'walking', or 'cycling'
 * @returns RouteResult with road distance, ETA, and GeoJSON geometry, or null on failure
 */
const OSRM_TIMEOUT_MS = 4500;

async function fetchSingleOsrmHost(
  baseUrl: string,
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number,
  profile: TravelProfile,
): Promise<RouteResult | null> {
  const coords = `${originLng},${originLat};${destLng},${destLat}`;
  const url =
    baseUrl +
    '/route/v1/' +
    profile +
    '/' +
    coords +
    '?overview=full&geometries=geojson&steps=true';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OSRM_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'PalSafar/1.0',
      },
    });
    if (!res.ok) {
      console.info('[OSRM] route result', {
        httpStatus: res.status,
        success: false,
        reason: 'http_error',
      });
      return null;
    }

    const json = await res.json();
    const route = json?.route ?? json?.routes?.[0];
    if (!route) {
      console.info('[OSRM] route result', {
        httpStatus: res.status,
        success: false,
        reason: 'no_route',
        responseCode: typeof json?.code === 'string' ? json.code : null,
      });
      return null;
    }

    const distanceMeters = Number(route.distance);
    const durationSeconds = Number(route.duration);
    const rawCoordinates: unknown = route.geometry?.coordinates;
    const geometry: [number, number][] = [];
    if (Array.isArray(rawCoordinates)) {
      for (const point of rawCoordinates) {
        if (
          !Array.isArray(point) ||
          point.length < 2 ||
          typeof point[0] !== 'number' ||
          typeof point[1] !== 'number' ||
          !Number.isFinite(point[0]) ||
          !Number.isFinite(point[1]) ||
          Math.abs(point[0]) > 180 ||
          Math.abs(point[1]) > 90
        ) {
          console.info('[OSRM] route result', {
            httpStatus: res.status,
            success: false,
            reason: 'invalid_geometry',
          });
          return null;
        }
        geometry.push([point[0], point[1]]);
      }
    }

    if (
      !Number.isFinite(distanceMeters) ||
      distanceMeters <= 0 ||
      !Number.isFinite(durationSeconds) ||
      durationSeconds <= 0 ||
      geometry.length < 2
    ) {
      console.info('[OSRM] route result', {
        httpStatus: res.status,
        success: false,
        reason: geometry.length < 2 ? 'missing_geometry' : 'invalid_metrics',
        geometryPointCount: geometry.length,
      });
      return null;
    }

    const result: RouteResult = {
      distanceMeters,
      durationSeconds,
      geometry,
      profile,
      source: 'routing',
    };

    console.info('[OSRM] route result', {
      httpStatus: res.status,
      success: true,
      geometryPointCount: geometry.length,
      distanceMeters,
      durationSeconds,
    });

    return result;
  } catch {
    console.info('[OSRM] route result', {
      httpStatus: null,
      success: false,
      reason: 'request_failed',
    });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function getOSRMRoute(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number,
  profile: TravelProfile = 'driving',
): Promise<RouteResult | null> {
  // Validate coordinates defensively
  if (
    !Number.isFinite(originLat) ||
    !Number.isFinite(originLng) ||
    !Number.isFinite(destLat) ||
    !Number.isFinite(destLng)
  ) {
    return null;
  }
  // Skip trivially same location
  if (
    Math.abs(originLat - destLat) < 1e-6 &&
    Math.abs(originLng - destLng) < 1e-6
  ) {
    return null;
  }

  const cacheKey = makeRouteCacheKey(
    originLat,
    originLng,
    destLat,
    destLng,
    profile,
  );
  const cached = routeCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    const { expiresAt: _exp, ...result } = cached;
    console.info('[OSRM] route result', {
      httpStatus: 'cached',
      success: true,
      geometryPointCount: result.geometry.length,
      distanceMeters: result.distanceMeters,
      durationSeconds: result.durationSeconds,
    });
    return result as RouteResult;
  }

  const hosts =
    routingBaseUrl === DEFAULT_ROUTING_BASE_URL
      ? [routingBaseUrl, MIRROR_ROUTING_URLS[profile]]
      : [routingBaseUrl];

  for (const host of hosts) {
    const result = await fetchSingleOsrmHost(host, originLat, originLng, destLat, destLng, profile);
    if (result) {
      setBoundedRouteCache(cacheKey, { ...result, expiresAt: Date.now() + CACHE_TTL_MS });
      return result;
    }
  }
  return null;
}

/**
 * Format road distance for display.
 * Distance is in meters from OSRM.
 */
export function formatRouteDistance(result: RouteResult): string {
  const m = result.distanceMeters;
  if (!Number.isFinite(m) || m <= 0) return '';
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(1)} km`;
}

/**
 * Format ETA for display.
 * Duration is in seconds from OSRM.
 */
export function formatRouteDuration(result: RouteResult): string {
  const s = result.durationSeconds;
  if (!Number.isFinite(s) || s <= 0) return '';
  const mins = Math.max(1, Math.round(s / 60));
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem === 0 ? `${hrs} hr` : `${hrs} hr ${rem} min`;
}

/** Clear route cache — useful when user changes destination */
export function clearRouteCache(): void {
  routeCache.clear();
}

/** Get current routing base URL */
export function getRoutingBaseUrl(): string {
  return routingBaseUrl;
}