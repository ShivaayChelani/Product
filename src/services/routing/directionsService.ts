import { API_CONFIG } from '../../config/api';
import { getOSRMRoute, type RouteResult } from './osrmService';

const DIRECTIONS_TIMEOUT_MS = 5000;
const CACHE_TTL_MS = 5 * 60 * 1000;

type CachedRoute = RouteResult & { expiresAt: number };
const directionsCache = new Map<string, CachedRoute>();

function roundCoord(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function makeCacheKey(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number,
): string {
  return `${roundCoord(originLat).toFixed(4)},${roundCoord(originLng).toFixed(4)}|${roundCoord(destLat).toFixed(4)},${roundCoord(destLng).toFixed(4)}`;
}

/**
 * Calls PalSafar backend POST /routing/directions (Google Routes TRAFFIC_AWARE).
 * Normalizes geometry from [lat, lng] to GeoJSON [lng, lat] to match RouteResult.
 */
export async function getBackendDirectionsRoute(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number,
): Promise<RouteResult | null> {
  if (
    !Number.isFinite(originLat) ||
    !Number.isFinite(originLng) ||
    !Number.isFinite(destLat) ||
    !Number.isFinite(destLng)
  ) {
    return null;
  }
  if (
    Math.abs(originLat - destLat) < 1e-6 &&
    Math.abs(originLng - destLng) < 1e-6
  ) {
    return null;
  }

  const cacheKey = makeCacheKey(originLat, originLng, destLat, destLng);
  const cached = directionsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    const { expiresAt: _exp, ...route } = cached;
    return route;
  }

  if (typeof fetch !== 'function') return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DIRECTIONS_TIMEOUT_MS);

  try {
    const url = `${API_CONFIG.baseUrl}${API_CONFIG.endpoints.routing.directions}`;
    const res = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        originLat,
        originLng,
        destinationLat: destLat,
        destinationLng: destLng,
      }),
    });
    if (!res.ok) return null;

    const json = await res.json();
    const payload = json?.data ?? json;
    const distanceMeters = Number(payload?.distanceMeters);
    const durationSeconds = Number(payload?.durationSeconds);

    if (
      !Number.isFinite(distanceMeters) ||
      distanceMeters <= 0 ||
      !Number.isFinite(durationSeconds) ||
      durationSeconds <= 0
    ) {
      return null;
    }

    // Backend returns [lat, lng] pairs; convert to GeoJSON [lng, lat] to match OSRM RouteResult
    const rawGeom: unknown = payload?.geometry;
    const geometry: [number, number][] = [];
    if (Array.isArray(rawGeom)) {
      for (const pt of rawGeom) {
        if (
          Array.isArray(pt) &&
          pt.length >= 2 &&
          typeof pt[0] === 'number' &&
          typeof pt[1] === 'number' &&
          Number.isFinite(pt[0]) &&
          Number.isFinite(pt[1]) &&
          Math.abs(pt[0]) <= 90 &&
          Math.abs(pt[1]) <= 180
        ) {
          geometry.push([pt[1], pt[0]]);
        }
      }
    }

    const result: RouteResult = {
      distanceMeters,
      durationSeconds,
      geometry:
        geometry.length >= 2
          ? geometry
          : [
              [originLng, originLat],
              [destLng, destLat],
            ],
      profile: 'driving',
      source: 'routing',
    };

    directionsCache.set(cacheKey, {
      ...result,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });
    return result;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Primary traffic-aware driving route (Google Routes via backend) with OSRM fallback.
 */
export async function getTrafficAwareDrivingRoute(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number,
): Promise<RouteResult | null> {
  const trafficRoute = await getBackendDirectionsRoute(
    originLat,
    originLng,
    destLat,
    destLng,
  );
  if (trafficRoute) return trafficRoute;
  return getOSRMRoute(originLat, originLng, destLat, destLng, 'driving');
}

export function clearDirectionsCache(): void {
  directionsCache.clear();
}
