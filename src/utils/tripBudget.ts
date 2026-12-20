import type { TripPlan, TripPlanStop } from '../services/api/trips';
import { resolveTravellerCount, resolveTripDayCount } from './tripSummary';

export type EffectiveBudgetTier = 'LOW' | 'MEDIUM' | 'HIGH';

export const TIER_RATES: Record<
  EffectiveBudgetTier,
  {
    foodPerPersonPerDay: number;
    stayPerRoomPerNight: number;
    transportPerKm: number;
    dailyLocalTransportMin: number;
  }
> = {
  LOW: {
    foodPerPersonPerDay: 500,
    stayPerRoomPerNight: 1200,
    transportPerKm: 10,
    dailyLocalTransportMin: 250,
  },
  MEDIUM: {
    foodPerPersonPerDay: 800,
    stayPerRoomPerNight: 2500,
    transportPerKm: 12,
    dailyLocalTransportMin: 400,
  },
  HIGH: {
    foodPerPersonPerDay: 1500,
    stayPerRoomPerNight: 6000,
    transportPerKm: 16,
    dailyLocalTransportMin: 700,
  },
};

/** Legacy export retained for callers/tests inspecting per-km fallback rate. */
export const TRANSPORT_COST_PER_KM = TIER_RATES.MEDIUM.transportPerKm;

export function resolveEffectiveBudgetTier(
  trip: Pick<TripPlan, 'budget' | 'customBudgetAmount' | 'days' | 'travelers' | 'collaborators'>,
): EffectiveBudgetTier {
  const raw = String(trip.budget || '').toUpperCase();
  if (raw === 'LOW' || raw === 'HIGH' || raw === 'MEDIUM') {
    return raw;
  }
  const custom = Number(trip.customBudgetAmount);
  if (Number.isFinite(custom) && custom > 0) {
    const days = Math.max(1, Number(trip.days) || 1);
    const travellers = resolveTravellerCount(trip);
    const perPersonPerDay = custom / (days * travellers);
    if (perPersonPerDay < 1500) return 'LOW';
    if (perPersonPerDay <= 3500) return 'MEDIUM';
    return 'HIGH';
  }
  return 'MEDIUM';
}

export function parseEntryFee(ticketPrice: unknown): number | null {
  if (!ticketPrice || typeof ticketPrice !== 'object') return null;
  const tp = ticketPrice as { adult?: number; child?: number; foreigner?: number };
  if (typeof tp.adult === 'number') return tp.adult;
  if (typeof tp.foreigner === 'number') return tp.foreigner;
  if (typeof tp.child === 'number') return tp.child;
  return null;
}

export function getStopEntryFee(stop: TripPlanStop): number | null {
  if (typeof stop.entryFee === 'number') return stop.entryFee;
  const stringFee = stop.entryFee as unknown;
  if (typeof stringFee === 'string') {
    const parsed = parseInt(stringFee.replace(/\D/g, ''), 10);
    if (!isNaN(parsed)) return parsed;
  }
  if (typeof stop.cost === 'number' && stop.cost > 0) return stop.cost;
  return parseEntryFee(stop.place?.ticketPrice);
}

export function formatInr(amount: number): string {
  return `₹ ${Math.round(amount).toLocaleString('en-IN')}`;
}

export function formatBudgetApprox(amount: number): string {
  return `${formatInr(amount)} approx`;
}

const WALKING_ONLY_MODES = new Set(['WALKING', 'WALK']);
const BIKE_MODES = new Set(['BIKE', 'CYCLE', 'SCOOTER']);
const MOTORIZED_MODES = new Set(['CAR', 'TRAIN', 'FLIGHT', 'BUS', 'CAB']);

function normalizeCity(value?: string | null): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function citiesMatch(a?: string | null, b?: string | null): boolean {
  const left = normalizeCity(a);
  const right = normalizeCity(b);
  if (!left || !right) return false;
  return left === right || left.includes(right) || right.includes(left);
}

export function isHomeCityTrip(trip: TripPlan, travelerCity?: string | null): boolean {
  const city = travelerCity?.trim() || '';
  if (!city) return false;
  if (citiesMatch(city, trip.destination)) return true;

  const stopCities = (trip.tripDays || [])
    .flatMap(day => day.stops || [])
    .map(stop => stop.place?.city)
    .filter((name): name is string => !!name);
  return stopCities.length > 0 && stopCities.every(name => citiesMatch(city, name));
}

export function isWalkingOnlyTrip(trip: Pick<TripPlan, 'transportation'>): boolean {
  const modes = (trip.transportation || []).map(mode => String(mode).toUpperCase());
  return (
    modes.length > 0
    && modes.every(mode => WALKING_ONLY_MODES.has(mode))
    && !modes.some(mode => MOTORIZED_MODES.has(mode))
  );
}

/** Local traveller: lives in the destination city or travels strictly on foot. */
export function isLocalTraveler(trip: TripPlan, travelerCity?: string | null): boolean {
  return isHomeCityTrip(trip, travelerCity) || isWalkingOnlyTrip(trip);
}

export type BudgetLineItem = {
  stopId: string;
  dayNumber: number;
  name: string;
  entryFee: number | null;
  transportKm: number;
  transportCost: number;
};

export type DayBudget = {
  dayNumber: number;
  dayId: string;
  entryTotal: number;
  entryTotalPerPerson: number;
  transportTotal: number;
  foodEstimate: number;
  dayTotal: number;
  items: BudgetLineItem[];
};

export type TripBudgetSummary = {
  tier: EffectiveBudgetTier;
  entryTotal: number;
  entryTotalPerPerson: number;
  transportTotal: number;
  foodTotal: number;
  stayTotal: number;
  nights: number;
  rooms: number;
  grandTotal: number;
  perPersonTotal: number;
  totalDistanceKm: number;
  paidStops: number;
  freeStops: number;
  travellerCount: number;
  isLocal: boolean;
  includesTravel: boolean;
  includesStay: boolean;
  scopeLabel: string;
  byDay: DayBudget[];
  lineItems: BudgetLineItem[];
};

export function computeTripBudget(
  trip: TripPlan,
  opts?: { travelerCity?: string | null },
): TripBudgetSummary {
  const days = trip.tripDays || [];
  const travellerCount = resolveTravellerCount(trip);
  const tier = resolveEffectiveBudgetTier(trip);
  const rates = TIER_RATES[tier];
  const modes = (trip.transportation || []).map(m => String(m).toUpperCase());
  const homeCity = isHomeCityTrip(trip, opts?.travelerCity);
  const walkingOnly = isWalkingOnlyTrip(trip);
  const isBikeOnly =
    modes.length > 0
    && modes.every(m => WALKING_ONLY_MODES.has(m) || BIKE_MODES.has(m))
    && !modes.some(m => MOTORIZED_MODES.has(m));
  const isLocal = homeCity || walkingOnly;
  const includesTravel = !walkingOnly && !homeCity;

  const perKmRate = isBikeOnly ? Math.max(4, Math.round(rates.transportPerKm * 0.5)) : rates.transportPerKm;
  const dailyTransportFloor = isBikeOnly
    ? Math.round(rates.dailyLocalTransportMin * 0.4)
    : rates.dailyLocalTransportMin;

  const byDay: DayBudget[] = [];
  const lineItems: BudgetLineItem[] = [];
  let entryTotalPerPerson = 0;
  let transportTotal = 0;
  let totalDistanceKm = 0;
  let paidStops = 0;
  let freeStops = 0;
  let activeDaysCount = 0;

  for (const day of days) {
    const stops = day.stops || [];
    const items: BudgetLineItem[] = [];
    let dayEntry = 0;
    let dayDistanceKm = 0;
    let dayRouteTransport = 0;

    for (const stop of stops) {
      const fee = getStopEntryFee(stop);
      const km = stop.distanceFromPrev || 0;
      const transportCost = includesTravel && km > 0 ? Math.round(km * perKmRate) : 0;

      if (fee === null) {
        /* unknown */
      } else if (fee <= 0) {
        freeStops += 1;
      } else {
        paidStops += 1;
        dayEntry += fee;
        entryTotalPerPerson += fee;
      }

      dayDistanceKm += km;
      dayRouteTransport += transportCost;
      totalDistanceKm += km;

      const item: BudgetLineItem = {
        stopId: stop.id,
        dayNumber: day.dayNumber,
        name: stop.place?.name || 'Place',
        entryFee: fee,
        transportKm: includesTravel ? km : 0,
        transportCost,
      };
      items.push(item);
      lineItems.push(item);
    }

    const hasStops = stops.length > 0;
    if (hasStops) activeDaysCount += 1;

    const foodEstimate = hasStops ? rates.foodPerPersonPerDay * travellerCount : 0;
    const dayEntryTotal = dayEntry * travellerCount;
    const dayTransport = includesTravel && hasStops
      ? Math.max(dailyTransportFloor, dayRouteTransport)
      : 0;

    transportTotal += dayTransport;

    byDay.push({
      dayNumber: day.dayNumber,
      dayId: day.id,
      entryTotal: dayEntryTotal,
      entryTotalPerPerson: dayEntry,
      transportTotal: dayTransport,
      foodEstimate,
      dayTotal: dayEntryTotal + dayTransport + foodEstimate,
      items,
    });
  }

  const totalTripDays = resolveTripDayCount(trip);
  const nights = homeCity || activeDaysCount === 0 ? 0 : Math.max(totalTripDays - 1, 0);
  const rooms = travellerCount <= 2 ? 1 : Math.ceil(travellerCount / 2);
  const includesStay = nights > 0;
  const stayTotal = includesStay ? nights * rooms * rates.stayPerRoomPerNight : 0;

  const entryTotal = entryTotalPerPerson * travellerCount;
  const foodTotal = byDay.reduce((s, d) => s + d.foodEstimate, 0);
  const grandTotal = entryTotal + transportTotal + foodTotal + stayTotal;
  const perPersonTotal = Math.round(grandTotal / Math.max(travellerCount, 1));

  const scopeParts = ['Entry'];
  if (includesTravel) scopeParts.push('transport');
  scopeParts.push('food');
  if (includesStay) scopeParts.push('stay');
  const scopeLabel =
    scopeParts.length > 2
      ? `${scopeParts.slice(0, -1).join(', ')} & ${scopeParts[scopeParts.length - 1]}`
      : scopeParts.join(' & ');

  return {
    tier,
    entryTotal,
    entryTotalPerPerson,
    transportTotal,
    foodTotal,
    stayTotal,
    nights,
    rooms,
    grandTotal,
    perPersonTotal,
    totalDistanceKm: totalDistanceKm > 0 ? Math.round(totalDistanceKm * 10) / 10 : (trip.totalDistance ?? 0),
    paidStops,
    freeStops,
    travellerCount,
    isLocal,
    includesTravel,
    includesStay,
    scopeLabel,
    byDay,
    lineItems,
  };
}
