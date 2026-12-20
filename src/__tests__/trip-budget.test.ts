import {
  computeTripBudget,
  TIER_RATES,
  parseEntryFee,
  getStopEntryFee,
} from '../utils/tripBudget';
import type { TripPlan } from '../services/api/trips';

function makeStop(id: string, name: string, entryFee: number, km: number) {
  return {
    id,
    dayNumber: 1,
    order: 0,
    placeId: `place-${id}`,
    place: { name, city: 'Jaipur', ticketPrice: { adult: entryFee, basis: 'PER_PERSON' } },
    entryFee,
    distanceFromPrev: km,
  };
}

const baseTrip = {
  id: 'trip_a',
  destination: 'Jaipur',
  days: 2,
  travelers: 'COUPLE',
  collaborators: [],
  transportation: ['CAR'],
  budget: 'MEDIUM',
  totalDistance: null,
  tripDays: [
    {
      id: 'day1',
      dayNumber: 1,
      stops: [
        makeStop('s1', 'Hawa Mahal', 50, 5),
        makeStop('s2', 'Amber Fort', 200, 12),
      ],
    },
    { id: 'day2', dayNumber: 2, stops: [] },
  ],
} as unknown as TripPlan;

describe('computeTripBudget realistic complete estimate (entry + transport + food + stay)', () => {
  it('includes entry fees, local transport (min daily floor or km rate), food, and multi-night stay', () => {
    const b = computeTripBudget(baseTrip);
    const med = TIER_RATES.MEDIUM;
    expect(b.travellerCount).toBe(2);
    expect(b.tier).toBe('MEDIUM');
    expect(b.entryTotalPerPerson).toBe(250);
    expect(b.entryTotal).toBe(500);
    // 1 active day with stops -> Math.max(400, (5 + 12) * 12 = 204) = 400
    expect(b.transportTotal).toBe(med.dailyLocalTransportMin);
    expect(b.foodTotal).toBe(med.foodPerPersonPerDay * 2); // 1600
    expect(b.nights).toBe(1);
    expect(b.rooms).toBe(1);
    expect(b.stayTotal).toBe(med.stayPerRoomPerNight); // 2500
    expect(b.grandTotal).toBe(500 + 400 + 1600 + 2500); // 5000
    expect(b.perPersonTotal).toBe(2500);
    expect(b.scopeLabel).toBe('Entry, transport, food & stay');
  });

  it('produces realistic ₹11,000+ budget for a 3-day / 2-night couple trip to Vrindavan with free temples', () => {
    const vrindavanCouple = {
      id: 'trip_vrindavan',
      destination: 'Vrindavan',
      days: 3,
      travelers: 'COUPLE',
      collaborators: [],
      transportation: ['CAR'],
      budget: 'MEDIUM',
      tripDays: [
        { id: 'd1', dayNumber: 1, stops: [makeStop('a', 'Banke Bihari', 0, 0), makeStop('b', 'Prem Mandir', 0, 2.2)] },
        { id: 'd2', dayNumber: 2, stops: [makeStop('c', 'Govind Dev Ji', 0, 0), makeStop('d', 'Yamuna Ghat', 0, 0.2)] },
        { id: 'd3', dayNumber: 3, stops: [makeStop('e', 'Nidhivan', 0, 0), makeStop('f', 'Kesi Ghat', 0, 0.3)] },
      ],
    } as unknown as TripPlan;

    const b = computeTripBudget(vrindavanCouple);
    expect(b.entryTotal).toBe(0);
    expect(b.transportTotal).toBe(3 * 400); // 1200 local conveyance across 3 active days
    expect(b.foodTotal).toBe(3 * 2 * 800); // 4800
    expect(b.stayTotal).toBe(2 * 1 * 2500); // 5000 (2 nights)
    expect(b.grandTotal).toBe(11000);
    expect(b.perPersonTotal).toBe(5500);
  });

  it('scales cleanly with LOW, HIGH, and CUSTOM budget tiers', () => {
    const low = computeTripBudget({ ...baseTrip, budget: 'LOW' } as unknown as TripPlan);
    const high = computeTripBudget({ ...baseTrip, budget: 'HIGH' } as unknown as TripPlan);
    const customLow = computeTripBudget({
      ...baseTrip,
      budget: 'CUSTOM',
      customBudgetAmount: 4000,
    } as unknown as TripPlan);

    expect(low.tier).toBe('LOW');
    expect(high.tier).toBe('HIGH');
    expect(customLow.tier).toBe('LOW');
    expect(low.grandTotal).toBeLessThan(high.grandTotal);
  });
});

describe('computeTripBudget edge cases', () => {
  it('one-day trip has zero stay cost and includes food + transport + entry', () => {
    const trip = {
      ...baseTrip,
      days: 1,
      tripDays: [
        { id: 'day1', dayNumber: 1, stops: [makeStop('s1', 'Public Garden', 0, 3)] },
      ],
    } as unknown as TripPlan;
    const b = computeTripBudget(trip);
    expect(b.nights).toBe(0);
    expect(b.stayTotal).toBe(0);
    expect(b.entryTotal).toBe(0);
    expect(b.transportTotal).toBe(400);
    expect(b.foodTotal).toBe(1600);
    expect(b.grandTotal).toBe(2000);
  });

  it('walking-only multi-night outstation trip drops local transport while keeping food & stay', () => {
    const trip = { ...baseTrip, transportation: ['WALKING'] } as unknown as TripPlan;
    const b = computeTripBudget(trip);
    expect(b.includesTravel).toBe(false);
    expect(b.transportTotal).toBe(0);
    expect(b.foodTotal).toBe(1600);
    expect(b.stayTotal).toBe(2500);
    expect(b.grandTotal).toBe(500 + 1600 + 2500);
  });

  it('home-city day trip omits transport and stay, keeping entry + food', () => {
    const trip = { ...baseTrip, days: 1 } as unknown as TripPlan;
    const b = computeTripBudget(trip, { travelerCity: 'Jaipur' });
    expect(b.isLocal).toBe(true);
    expect(b.transportTotal).toBe(0);
    expect(b.stayTotal).toBe(0);
    expect(b.grandTotal).toBe(500 + 1600);
  });
});

describe('getStopEntryFee', () => {
  it('number entryFee wins', () => {
    expect(getStopEntryFee(makeStop('x', 'X', 42, 0))).toBe(42);
  });

  it('string entryFee is parsed to its digits', () => {
    const stop = { ...makeStop('x', 'X', 0, 0), entryFee: '₹350' as unknown as number };
    expect(getStopEntryFee(stop)).toBe(350);
  });

  it('falls back to place.ticketPrice', () => {
    const stop = {
      id: 'x',
      dayNumber: 1,
      order: 0,
      placeId: 'p1',
      entryFee: undefined,
      cost: undefined,
      distanceFromPrev: 0,
      place: { name: 'X', ticketPrice: { adult: 120, basis: 'PER_PERSON' } },
    };
    expect(getStopEntryFee(stop)).toBe(120);
    expect(parseEntryFee(undefined)).toBeNull();
    expect(parseEntryFee({ child: 25 })).toBe(25);
  });
});
