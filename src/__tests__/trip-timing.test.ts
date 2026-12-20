import {
  buildCoherentDayStops,
  estimateTransitMinutes,
  legMinutesFromRoute,
  legRouteKey,
  resolveLegMode,
  syncReasonDistanceAndTime,
} from '../utils/tripTiming';
import type { TripPlanStop } from '../services/api/trips';

function makeStop(overrides: Partial<TripPlanStop>): TripPlanStop {
  return {
    id: overrides.id || 'stop-1',
    placeId: overrides.placeId || 'place-1',
    order: overrides.order ?? 0,
    startTime: overrides.startTime || '09:10',
    endTime: overrides.endTime || '09:55',
    duration: overrides.duration ?? 45,
    distanceFromPrev: overrides.distanceFromPrev,
    reason: overrides.reason,
    isPinned: overrides.isPinned ?? false,
    place: overrides.place ?? ({ id: overrides.placeId || 'place-1', name: 'Stop', latitude: 27.5814, longitude: 77.6994 } as any),
  } as TripPlanStop;
}

describe('tripTiming (distance & travel time coherence)', () => {
  it('calculates natural walking minutes for short hops without 10-minute inflation', () => {
    expect(estimateTransitMinutes(0.2, ['CAR'])).toBe(3);
    expect(estimateTransitMinutes(0.2, ['WALKING'])).toBe(3);
    expect(estimateTransitMinutes(0.26, ['CAR'])).toBe(4);
    expect(estimateTransitMinutes(0.5, ['CAR'])).toBe(8);
    expect(estimateTransitMinutes(0.93, ['WALKING'])).toBe(16);
    expect(estimateTransitMinutes(2.6, ['CAR'])).toBeGreaterThanOrEqual(15);
  });

  it('uses walking mode automatically for short hops (< 0.8 km)', () => {
    expect(resolveLegMode(0.2, ['CAR'])).toBe('walking');
    expect(resolveLegMode(0.26, [])).toBe('walking');
    expect(resolveLegMode(1.5, ['CAR'])).toBe('driving');
    expect(resolveLegMode(1.5, ['WALKING'])).toBe('walking');
  });

  it('converts routed walking and driving durations cleanly', () => {
    expect(legMinutesFromRoute(0.25, 195, 'walking')).toBe(3);
    expect(legMinutesFromRoute(0.2, 70, 'walking')).toBe(2);
    expect(legMinutesFromRoute(2.6, 540, 'driving')).toBe(12);
  });

  it('heals inflated persisted +10m gaps and syncs routed distances/times across timeline copy', () => {
    const stop1 = makeStop({
      id: 's1',
      placeId: 'p1',
      order: 0,
      startTime: '09:10',
      endTime: '09:55',
      duration: 45,
      reason: 'Great morning opener near trip-origin.',
    });
    const stop2 = makeStop({
      id: 's2',
      placeId: 'p2',
      order: 1,
      startTime: '10:05',
      endTime: '11:05',
      duration: 60,
      distanceFromPrev: 0.2,
      reason: '0.2 km (~10 min) from Govind Dev Ji Temple — best explored early.',
    });
    const stop3 = makeStop({
      id: 's3',
      placeId: 'p3',
      order: 2,
      startTime: '11:15',
      endTime: '12:00',
      duration: 45,
      distanceFromPrev: 0.26,
      reason: '0.3 km (~10 min) from Yamuna Riverfront — well placed next.',
    });

    // Fallback (before async route resolves): heals 200m / 260m from ~10 min to 3 / 4 min
    const healedFallback = buildCoherentDayStops([stop1, stop2, stop3], ['CAR']);
    expect(healedFallback[1].startTime).toBe('09:58');
    expect(healedFallback[1].endTime).toBe('10:58');
    expect(healedFallback[1].reason).toContain('0.2 km (~3 min) from Govind Dev Ji Temple');
    expect(healedFallback[2].startTime).toBe('11:02');
    expect(healedFallback[2].endTime).toBe('11:47');

    // With resolved OSRM / Google street-route lengths & times:
    const legs = {
      [legRouteKey(stop1, stop2)]: { distanceKm: 0.48, durationMins: 6, mode: 'walking' as const },
      [legRouteKey(stop2, stop3)]: { distanceKm: 0.35, durationMins: 5, mode: 'walking' as const },
    };
    const routed = buildCoherentDayStops([stop1, stop2, stop3], ['CAR'], legs);
    expect(routed[1].distanceFromPrev).toBe(0.48);
    expect(routed[1].startTime).toBe('10:01');
    expect(routed[1].reason).toContain('0.5 km (~6 min) from Govind Dev Ji Temple');
    expect(routed[2].distanceFromPrev).toBe(0.35);
    expect(routed[2].startTime).toBe('11:06');
  });

  it('preserves midday lunch breaks and pinned stop schedules', () => {
    const s1 = makeStop({ id: 's1', placeId: 'p1', startTime: '11:45', endTime: '12:45', duration: 60 });
    const s2 = makeStop({ id: 's2', placeId: 'p2', startTime: '13:35', endTime: '14:35', duration: 60, distanceFromPrev: 0.4 });
    const coherent = buildCoherentDayStops([s1, s2], ['CAR']);
    expect(coherent[1].startTime).toBe('13:35');
  });

  it('rewrites only leading distance/time phrases cleanly', () => {
    expect(syncReasonDistanceAndTime('0.2 km (~10 min) from Temple — scenic', 0.45, 6)).toBe(
      '0.5 km (~6 min) from Temple — scenic',
    );
    expect(syncReasonDistanceAndTime('Great morning opener near hotel.', 0.45, 6)).toBe(
      'Great morning opener near hotel.',
    );
  });
});
