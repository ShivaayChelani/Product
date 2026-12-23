/**
 * Travel-time utilities for PalSafar.
 *
 * Routing priority for driving:
 *   1. PalSafar backend /routing/directions (Google Routes API with TRAFFIC_AWARE ETA).
 *   2. OSRM fallback with realistic India driving-speed calibration.
 *   3. Geodesic-based estimate (source: "fallback") when all routing fails.
 */
import { parseLatLng, type LatLng } from './distance';

export type TravelMode = 'driving' | 'walking';
export type TravelTimeSource = 'routing' | 'fallback';
export type TravelRouteProvider = 'google' | 'osrm' | 'fallback' | string;

export type TravelTimeResult = {
  durationSeconds: number;
  /** Road/walking meters when source is routing; road-factored geodesic meters when fallback. */
  distanceMeters: number;
  source: TravelTimeSource;
  provider?: TravelRouteProvider;
};

/** Default mixed India driving speed km/h */
export const DEFAULT_DRIVING_SPEED_KMH = 28;
export const DEFAULT_WALKING_SPEED_KMH = 4.5;
const MAX_OSRM_URBAN_SPEED_KMH = 30;
const MAX_OSRM_MIXED_END_SPEED_KMH = 42;
const MAX_OSRM_INTERCITY_SPEED_KMH = 48;
const MAX_OSRM_WALKING_SPEED_KMH = 5.2;
const URBAN_CORE_THRESHOLD_KM = 15;
const MIXED_CORRIDOR_THRESHOLD_KM = 40;
const FALLBACK_ROAD_FACTOR = 1.32;
const FALLBACK_METERS_PER_SECOND = (DEFAULT_DRIVING_SPEED_KMH * 1000) / 3600;
const FALLBACK_WALK_METERS_PER_SECOND = (DEFAULT_WALKING_SPEED_KMH * 1000) / 3600;

type CacheEntry = { result: TravelTimeResult; expiresAt: number };

const MAX_TRAVEL_CACHE_ENTRIES = 250;
const travelCache = new Map<string, CacheEntry>();
const inFlightTravel = new Map<string, Promise<TravelTimeResult | null>>();

function setBoundedTravelCache(key: string, entry: CacheEntry): void {
  if (travelCache.has(key)) travelCache.delete(key);
  while (travelCache.size >= MAX_TRAVEL_CACHE_ENTRIES) {
    const oldest = travelCache.keys().next().value;
    if (oldest === undefined) break;
    travelCache.delete(oldest);
  }
  travelCache.set(key, entry);
}

export function originBucketKey(lat: number, lng: number): string {
  const q = (n: number) => (Math.floor(n / 0.0002) * 0.0002).toFixed(4);
  return `${q(lat)},${q(lng)}`;
}

export function travelCacheKey(origin: LatLng, destination: LatLng, mode: TravelMode = 'driving'): string {
  return `${mode}|${originBucketKey(origin.latitude, origin.longitude)}|${destination.latitude.toFixed(5)},${destination.longitude.toFixed(5)}`;
}

/**
 * Public OSRM ignores live traffic, intersections, and Indian city road speeds
 * (often assuming ~50 km/h inside cities). Floor duration to a realistic speed
 * ceiling when live-traffic routing was unavailable.
 */
export function calibrateOsrmDrivingSeconds(distanceMeters: number, rawDurationSeconds: number): number {
  if (!Number.isFinite(distanceMeters) || distanceMeters <= 0) return rawDurationSeconds;
  if (!Number.isFinite(rawDurationSeconds) || rawDurationSeconds <= 0) return rawDurationSeconds;
  const distanceKm = distanceMeters / 1000;
  const scaledRawSeconds =
    distanceKm <= MIXED_CORRIDOR_THRESHOLD_KM
      ? Math.round(rawDurationSeconds * 1.3 + 90)
      : Math.round(rawDurationSeconds * 1.2);
  let maxSpeedKmh = MAX_OSRM_URBAN_SPEED_KMH;
  if (distanceKm > MIXED_CORRIDOR_THRESHOLD_KM) {
    maxSpeedKmh = MAX_OSRM_INTERCITY_SPEED_KMH;
  } else if (distanceKm > URBAN_CORE_THRESHOLD_KM) {
    const t =
      (distanceKm - URBAN_CORE_THRESHOLD_KM) /
      (MIXED_CORRIDOR_THRESHOLD_KM - URBAN_CORE_THRESHOLD_KM);
    maxSpeedKmh =
      MAX_OSRM_URBAN_SPEED_KMH +
      t * (MAX_OSRM_MIXED_END_SPEED_KMH - MAX_OSRM_URBAN_SPEED_KMH);
  }
  const minRealisticSeconds = Math.round(distanceMeters / ((maxSpeedKmh * 1000) / 3600));
  return Math.max(scaledRawSeconds, minRealisticSeconds);
}

export function calibrateOsrmWalkingSeconds(distanceMeters: number, rawDurationSeconds: number): number {
  if (!Number.isFinite(distanceMeters) || distanceMeters <= 0) return rawDurationSeconds;
  if (!Number.isFinite(rawDurationSeconds) || rawDurationSeconds <= 0) return rawDurationSeconds;
  const minRealisticSeconds = Math.round(distanceMeters / ((MAX_OSRM_WALKING_SPEED_KMH * 1000) / 3600));
  return Math.max(60, Math.max(Math.round(rawDurationSeconds), minRealisticSeconds));
}

export function estimateFallbackTravelSeconds(geodesicMeters: number, mode: TravelMode = 'driving'): number {
  if (!Number.isFinite(geodesicMeters) || geodesicMeters < 0) return Number.NaN;
  const roadish = geodesicMeters * FALLBACK_ROAD_FACTOR;
  const mps = mode === 'walking' ? FALLBACK_WALK_METERS_PER_SECOND : FALLBACK_METERS_PER_SECOND;
  return Math.max(60, Math.round(roadish / mps));
}

export function formatTravelTimeLabel(result: TravelTimeResult): string {
  const minutes = Math.max(1, Math.round(result.durationSeconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  return rem === 0 ? `${hours} hr` : `${hours} hr ${rem} min`;
}

export function formatDriveDistanceMeters(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatDriveDistanceLabel(distanceMeters: number, _durationSeconds?: number): string {
  return formatDriveDistanceMeters(distanceMeters);
}

/**
 * Estimated travel time from origin to destination.
 * Prefers backend Google Routes (TRAFFIC_AWARE), falls back to calibrated OSRM,
 * and finally to geodesic estimate when all routing is unavailable.
 */
export async function getEstimatedTravelTime(input: {
  origin: LatLng;
  destination: LatLng;
  mode?: TravelMode;
}): Promise<TravelTimeResult | null> {
  const origin = parseLatLng(input.origin.latitude, input.origin.longitude);
  const destination = parseLatLng(input.destination.latitude, input.destination.longitude);
  if (!origin || !destination) return null;

  const mode = input.mode ?? 'driving';
  const cacheKey = travelCacheKey(origin, destination, mode);
  const cached = travelCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }

  const pending = inFlightTravel.get(cacheKey);
  if (pending) return pending;

  const task = computeTravelTime(origin, destination, mode, cacheKey).finally(() => {
    inFlightTravel.delete(cacheKey);
  });
  inFlightTravel.set(cacheKey, task);
  return task;
}

async function computeTravelTime(
  origin: LatLng,
  destination: LatLng,
  mode: TravelMode,
  cacheKey: string,
): Promise<TravelTimeResult | null> {

  // 1. Try live directions from backend (Google Routes API)
  const { getBackendDirectionsRoute } = await import('../routing/directionsService');
  const trafficRouted = await getBackendDirectionsRoute(
    origin.latitude,
    origin.longitude,
    destination.latitude,
    destination.longitude,
    mode,
  );
  if (trafficRouted && trafficRouted.source === 'routing') {
    const result: TravelTimeResult = {
      durationSeconds: trafficRouted.durationSeconds,
      distanceMeters: trafficRouted.distanceMeters,
      source: 'routing',
      provider: trafficRouted.provider ?? 'google',
    };
    setBoundedTravelCache(cacheKey, {
      result,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });
    return result;
  }

  // 2. Fall back to OSRM with urban-speed sanity calibration
  const { getOSRMRoute } = await import('../routing/osrmService');
  const routed = await getOSRMRoute(
    origin.latitude,
    origin.longitude,
    destination.latitude,
    destination.longitude,
    mode,
  );

  if (routed && routed.source === 'routing') {
    const durationSeconds =
      mode === 'walking'
        ? calibrateOsrmWalkingSeconds(routed.distanceMeters, routed.durationSeconds)
        : calibrateOsrmDrivingSeconds(routed.distanceMeters, routed.durationSeconds);
    const result: TravelTimeResult = {
      durationSeconds,
      distanceMeters: routed.distanceMeters,
      source: 'routing',
      provider: 'osrm',
    };
    setBoundedTravelCache(cacheKey, {
      result,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });
    return result;
  }

  // 3. Complete routing failure — use geodesic estimate
  const geodesic = haversineDistance(
    origin.latitude,
    origin.longitude,
    destination.latitude,
    destination.longitude,
  );
  if (!Number.isFinite(geodesic)) return null;
  const durationSeconds = estimateFallbackTravelSeconds(geodesic, mode);
  if (!Number.isFinite(durationSeconds)) return null;
  const roadishMeters = Math.round(geodesic * FALLBACK_ROAD_FACTOR);
  const result: TravelTimeResult = {
    durationSeconds,
    distanceMeters: roadishMeters,
    source: 'fallback',
    provider: 'fallback',
  };
  setBoundedTravelCache(cacheKey, {
    result,
    expiresAt: Date.now() + 2 * 60 * 1000,
  });
  return result;
}

/** Test helper — do not use in production UI. */
export function _resetTravelTimeCacheForTests(): void {
  travelCache.clear();
}

/** Haversine distance in meters (straight-line) — used as fallback only */
const R = 6371000;
function haversineDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δφ = ((lat2 - lat1) * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;

  const sinHalf =
    Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
    Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(sinHalf), Math.sqrt(1 - sinHalf));

  return R * c;
}