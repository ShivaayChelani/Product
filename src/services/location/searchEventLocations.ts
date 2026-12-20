import { searchApi } from '../api/search';
import { isValidLatLng } from './distance';
import { matchIndianState } from './reverseGeocodeAddress';

const NOMINATIM_HEADERS = {
  'Accept-Language': 'en',
  'User-Agent': 'PalSafar-Mobile/1.0',
};

export interface EventLocationSuggestion {
  id: string;
  title: string;
  subtitle: string;
  latitude: number;
  longitude: number;
  address: string;
  city: string;
  state: string;
  zoom: number;
  source: 'coordinates' | 'nominatim' | 'palsafar';
}

/**
 * Parse raw `"lat, lng"` text or Google/Apple/geo map URLs containing coordinates.
 * Works offline and lets organizers paste a pin directly from Maps or WhatsApp.
 */
export function parseCoordinateOrMapInput(
  raw: string,
): { latitude: number; longitude: number } | null {
  const input = raw.trim();
  if (!input) return null;

  const patterns = [
    // Google Maps @lat,lng
    /@(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/,
    // ?q=lat,lng or ?ll=lat,lng or ?center=lat,lng or geo:lat,lng
    /(?:[?&](?:q|ll|center)=|geo:)(-?\d{1,2}\.\d+)[,\s+]+(-?\d{1,3}\.\d+)/i,
    // Google Maps !3dLAT!4dLNG
    /!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/,
    // Plain "lat, lng" or "lat lng"
    /^(-?\d{1,2}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)$/,
  ];

  for (const rx of patterns) {
    const m = input.match(rx);
    if (!m) continue;
    const lat = Number(m[1]);
    const lng = Number(m[2]);
    if (isValidLatLng(lat, lng) && !(lat === 0 && lng === 0)) {
      return { latitude: lat, longitude: lng };
    }
  }
  return null;
}

type NominatimSearchItem = {
  place_id?: number | string;
  lat?: string;
  lon?: string;
  name?: string;
  display_name?: string;
  type?: string;
  class?: string;
  address?: {
    house_number?: string;
    road?: string;
    neighbourhood?: string;
    suburb?: string;
    city?: string;
    town?: string;
    village?: string;
    municipality?: string;
    county?: string;
    state_district?: string;
    state?: string;
    'ISO3166-2-lvl4'?: string;
    region?: string;
  };
};

function pickNominatimCity(addr: NonNullable<NominatimSearchItem['address']>): string {
  return (
    addr.city ||
    addr.town ||
    addr.village ||
    addr.municipality ||
    addr.suburb ||
    addr.county ||
    addr.state_district ||
    ''
  ).trim();
}

function zoomForNominatimType(item: NominatimSearchItem): number {
  const t = String(item.type || '').toLowerCase();
  if (t === 'city' || t === 'administrative' || t === 'state') return 12;
  if (t === 'town' || t === 'suburb' || t === 'village') return 14;
  return 16;
}

async function fetchNominatimPlaces(
  query: string,
  limit = 6,
): Promise<EventLocationSuggestion[]> {
  const { fetchWithTimeout } = require('../../utils/fetchWithTimeout') as typeof import('../../utils/fetchWithTimeout');
  try {
    const res = await fetchWithTimeout(
      `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(query)}&countrycodes=in&addressdetails=1&limit=${limit}`,
      { headers: NOMINATIM_HEADERS },
      5500,
    );
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data)) return [];

    const out: EventLocationSuggestion[] = [];
    for (const raw of data as NominatimSearchItem[]) {
      const lat = Number(raw.lat);
      const lng = Number(raw.lon);
      if (!isValidLatLng(lat, lng)) continue;

      const addr = raw.address || {};
      const city = pickNominatimCity(addr);
      const state = matchIndianState(addr.state, addr['ISO3166-2-lvl4'], addr.region);
      const display = (raw.display_name || '').trim();
      const firstPart = display.split(',')[0]?.trim() || '';
      const title = (raw.name || firstPart || city || 'Selected Location').trim();
      const subtitleParts = display
        .split(',')
        .map(p => p.trim())
        .filter(Boolean)
        .slice(1, 4);
      const subtitle = subtitleParts.join(', ') || [city, state].filter(Boolean).join(', ');

      out.push({
        id: `nom:${raw.place_id ?? `${lat.toFixed(5)},${lng.toFixed(5)}`}`,
        title,
        subtitle,
        latitude: lat,
        longitude: lng,
        address: display.slice(0, 500) || [title, city, state].filter(Boolean).join(', '),
        city: city.slice(0, 100),
        state: state.slice(0, 100),
        zoom: zoomForNominatimType(raw),
        source: 'nominatim',
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchPalSafarPlaces(
  query: string,
  limit = 5,
): Promise<EventLocationSuggestion[]> {
  try {
    const res = await searchApi.search({ q: query, limit });
    const rows = Array.isArray((res as any)?.data)
      ? (res as any).data
      : Array.isArray(res)
        ? res
        : [];
    const out: EventLocationSuggestion[] = [];
    for (const p of rows) {
      const lat = Number(p?.latitude);
      const lng = Number(p?.longitude);
      if (!isValidLatLng(lat, lng) || !p?.name) continue;
      const city = String(p.city || '').trim();
      const state = matchIndianState(p.state);
      out.push({
        id: `ps:${p.id || `${lat.toFixed(5)},${lng.toFixed(5)}`}`,
        title: String(p.name).trim(),
        subtitle: [city, state].filter(Boolean).join(', '),
        latitude: lat,
        longitude: lng,
        address: [p.address || p.name, city, state].filter(Boolean).join(', ').slice(0, 500),
        city: city.slice(0, 100),
        state: state.slice(0, 100),
        zoom: 16,
        source: 'palsafar',
      });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Search Indian venues, neighborhoods, cities, or parsed coordinates/Maps links
 * so event organizers can drop the pin anywhere without dragging across states.
 */
export async function searchEventLocations(
  rawQuery: string,
): Promise<EventLocationSuggestion[]> {
  const query = rawQuery.trim();
  if (query.length < 2) return [];

  const direct = parseCoordinateOrMapInput(query);
  if (direct) {
    return [
      {
        id: `coord:${direct.latitude.toFixed(5)},${direct.longitude.toFixed(5)}`,
        title: `Jump to ${direct.latitude.toFixed(5)}, ${direct.longitude.toFixed(5)}`,
        subtitle: 'Exact coordinates / Maps pin',
        latitude: direct.latitude,
        longitude: direct.longitude,
        address: '',
        city: '',
        state: '',
        zoom: 16,
        source: 'coordinates',
      },
    ];
  }

  const [palSafarMatches, nominatimMatches] = await Promise.all([
    fetchPalSafarPlaces(query, 4),
    fetchNominatimPlaces(query, 6),
  ]);

  const seen = new Set<string>();
  const combined: EventLocationSuggestion[] = [];
  for (const item of [...palSafarMatches, ...nominatimMatches]) {
    const key = `${item.title.toLowerCase()}|${item.latitude.toFixed(2)}|${item.longitude.toFixed(2)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    combined.push(item);
  }
  return combined.slice(0, 8);
}
