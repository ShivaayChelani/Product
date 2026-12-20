import type { TripPlanStop } from '../services/api/trips';
import { parseLatLng } from '../services/location/distance';
import type { TravelMode } from '../services/location/travelTime';

export type RoutedLegEstimate = {
  distanceKm: number;
  durationMins: number;
  mode: TravelMode;
  source?: string;
};

/** Parse "09:30" (24h HH:MM) to minutes since midnight. */
export function parseTimeMinutes(time?: string | null): number | null {
  if (!time || !/^\d{1,2}:\d{2}$/.test(time)) return null;
  const [hStr, mStr] = time.split(':');
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

/** Format "09:30" -> "9:30 AM". Returns '' for invalid input. */
export function formatTime12h(time?: string | null): string {
  const mins = parseTimeMinutes(time);
  if (mins === null) return '';
  const h = Math.floor(mins / 60);
  const m = String(mins % 60).padStart(2, '0');
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m} ${period}`;
}

export function minutesToTime24h(mins: number): string {
  const clamped = ((mins % 1440) + 1440) % 1440;
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function legRouteKey(prevStop: TripPlanStop, currStop: TripPlanStop): string {
  const fromId = prevStop.placeId || prevStop.place?.id || prevStop.id;
  const toId = currStop.placeId || currStop.place?.id || currStop.id;
  return `${fromId}->${toId}`;
}

export function resolveLegMode(distanceKm?: number | null, transportation?: string[]): TravelMode {
  const modes = (transportation || []).map((t) => t.toUpperCase());
  if (modes.includes('WALKING')) return 'walking';
  if (distanceKm != null && Number.isFinite(distanceKm) && distanceKm < 0.8) {
    return 'walking';
  }
  return 'driving';
}

export function stopLatLng(stop?: TripPlanStop | null) {
  if (!stop) return null;
  return parseLatLng(
    stop.place?.latitude ?? (stop.event as any)?.latitude,
    stop.place?.longitude ?? (stop.event as any)?.longitude,
  );
}

/**
 * Realistic stop-to-stop transition time in minutes.
 * Short walkable hops (< 0.8 km) and WALKING trips use natural walking speed (~4.5 km/h)
 * without an artificial car parking buffer or 10-min minimum floor.
 */
export function estimateTransitMinutes(
  distanceKm?: number | null,
  transportation?: string[],
  alreadyRouted = false,
): number | null {
  if (distanceKm == null || !Number.isFinite(distanceKm) || distanceKm <= 0) return null;
  const modes = (transportation || []).map((t) => t.toUpperCase());

  if (modes.includes('WALKING') || distanceKm < 0.8) {
    const walkKm = alreadyRouted ? distanceKm : distanceKm * 1.25;
    const rawWalk = (walkKm / 4.5) * 60;
    return Math.max(2, Math.round(rawWalk));
  }

  let roadFactor = alreadyRouted ? 1 : 1.35;
  let speedKmh = distanceKm <= 6 ? 20 : 26;
  let bufferMins = 6;

  if (modes.includes('BIKE')) {
    roadFactor = alreadyRouted ? 1 : 1.3;
    speedKmh = distanceKm <= 6 ? 18 : 24;
    bufferMins = 4;
  } else if (modes.includes('TRAIN') || modes.includes('FLIGHT')) {
    roadFactor = alreadyRouted ? 1 : 1.35;
    speedKmh = distanceKm <= 6 ? 20 : 32;
    bufferMins = 10;
  }

  const raw = ((distanceKm * roadFactor) / speedKmh) * 60 + bufferMins;
  const minFloor = modes.includes('BIKE') ? 8 : 10;
  return Math.max(minFloor, Math.round(raw));
}

/** Convert routed travel result (meters, seconds) into practical stop-to-stop minutes. */
export function legMinutesFromRoute(distanceKm: number, durationSeconds: number, mode: TravelMode): number {
  const baseMins = Math.max(1, Math.round(durationSeconds / 60));
  if (mode === 'walking' || distanceKm < 0.8) {
    return Math.max(2, baseMins);
  }
  const parkBuffer = baseMins >= 5 ? 3 : 2;
  return Math.max(4, baseMins + parkBuffer);
}

/** Rewrite any leading "X.X km (~Y min) from ..." reason prefix so copy matches badge/clock. */
export function syncReasonDistanceAndTime(
  reason: string | null | undefined,
  distanceKm?: number | null,
  durationMins?: number | null,
): string | undefined {
  if (!reason) return reason ?? undefined;
  if (distanceKm == null || !Number.isFinite(distanceKm) || distanceKm <= 0) return reason;
  if (durationMins == null || !Number.isFinite(durationMins) || durationMins <= 0) return reason;
  return reason.replace(
    /^\d+(?:\.\d+)?\s*km\s*\(~\d+\s*min\)\s*from\s+/i,
    `${distanceKm.toFixed(1)} km (~${durationMins} min) from `,
  );
}

/**
 * Reconcile day stops with resolved route distances/times and physically coherent transitions.
 * Preserves pinned stops, midday lunch gaps, and opening-hour waits while healing inflated +10m short walks.
 */
export function buildCoherentDayStops(
  stops: TripPlanStop[],
  transportation?: string[],
  routedLegsByKey?: Record<string, RoutedLegEstimate>,
): TripPlanStop[] {
  if (stops.length <= 1) return stops;
  const result: TripPlanStop[] = [stops[0]];

  for (let i = 1; i < stops.length; i++) {
    const prevRaw = stops[i - 1];
    const prevAdjusted = result[i - 1];
    const curr = stops[i];
    const legKey = legRouteKey(prevRaw, curr);
    const routed = routedLegsByKey?.[legKey];

    const effectiveDistanceKm = routed?.distanceKm ?? curr.distanceFromPrev;
    const accurateTransit =
      routed?.durationMins
      ?? estimateTransitMinutes(effectiveDistanceKm, transportation, Boolean(routed));

    const prevRawEnd = parseTimeMinutes(prevRaw?.endTime);
    const currRawStart = parseTimeMinutes(curr.startTime);
    const currRawEnd = parseTimeMinutes(curr.endTime);

    if (prevRawEnd === null || currRawStart === null) {
      result.push({
        ...curr,
        distanceFromPrev: effectiveDistanceKm ?? curr.distanceFromPrev,
        reason: syncReasonDistanceAndTime(curr.reason, effectiveDistanceKm, accurateTransit),
      });
      continue;
    }

    const prevAdjEnd = parseTimeMinutes(prevAdjusted?.endTime) ?? prevRawEnd;
    const rawGap = Math.max(0, currRawStart - prevRawEnd);
    const transit = accurateTransit ?? 5;
    const isIntentionalLongGap = rawGap >= 38 || Boolean(curr.isPinned) || rawGap >= transit + 20;
    const desiredGap = isIntentionalLongGap ? Math.max(rawGap, transit) : transit;
    const shiftedStart = prevAdjEnd + desiredGap;
    const visitDur =
      currRawEnd !== null && currRawEnd > currRawStart
        ? currRawEnd - currRawStart
        : Math.max(30, curr.duration || 60);

    result.push({
      ...curr,
      distanceFromPrev: effectiveDistanceKm ?? curr.distanceFromPrev,
      startTime: minutesToTime24h(shiftedStart),
      endTime: minutesToTime24h(shiftedStart + visitDur),
      reason: syncReasonDistanceAndTime(curr.reason, effectiveDistanceKm, transit),
    });
  }

  return result;
}
