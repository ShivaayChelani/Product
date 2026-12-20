import fs from 'fs';
import path from 'path';
import {
  parseCoordinateOrMapInput,
  searchEventLocations,
} from '../services/location/searchEventLocations';

jest.mock('../services/api/search', () => ({
  searchApi: {
    search: jest.fn(async () => ({
      data: [
        {
          id: 'p1',
          name: 'Gateway of India',
          city: 'Mumbai',
          state: 'Maharashtra',
          address: 'Apollo Bandar, Colaba',
          latitude: 18.922,
          longitude: 72.8347,
        },
      ],
    })),
  },
}));

describe('PickEventLocation remote search & coordinate parsing', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    (global as any).fetch = jest.fn(async () => ({
      ok: true,
      json: async () => [
        {
          place_id: 901,
          lat: '23.1815',
          lon: '79.9864',
          name: 'Wright Town Stadium',
          display_name: 'Wright Town Stadium, Jabalpur, Madhya Pradesh, India',
          type: 'stadium',
          address: {
            city: 'Jabalpur',
            state: 'Madhya Pradesh',
          },
        },
      ],
    }));
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it('parses plain lat,lng and Google Maps links directly', () => {
    expect(parseCoordinateOrMapInput('19.0760, 72.8777')).toEqual({
      latitude: 19.076,
      longitude: 72.8777,
    });
    expect(
      parseCoordinateOrMapInput('https://www.google.com/maps/place/Mumbai/@19.0760,72.8777,15z'),
    ).toEqual({
      latitude: 19.076,
      longitude: 72.8777,
    });
    expect(parseCoordinateOrMapInput('https://maps.google.com/?q=23.1815,79.9864')).toEqual({
      latitude: 23.1815,
      longitude: 79.9864,
    });
    expect(parseCoordinateOrMapInput('Gateway of India')).toBeNull();
  });

  it('returns immediate jump suggestion when user pastes a Maps link or coordinate', async () => {
    const res = await searchEventLocations('23.1815, 79.9864');
    expect(res).toHaveLength(1);
    expect(res[0]).toMatchObject({
      source: 'coordinates',
      latitude: 23.1815,
      longitude: 79.9864,
      zoom: 16,
    });
  });

  it('combines PalSafar places and Nominatim results for venue/city queries', async () => {
    const res = await searchEventLocations('Wright Town');
    expect(res.length).toBeGreaterThanOrEqual(2);
    expect(res.some(r => r.source === 'palsafar' && r.title === 'Gateway of India')).toBe(true);
    expect(res.some(r => r.source === 'nominatim' && r.city === 'Jabalpur')).toBe(true);
  });

  it('PickEventLocationScreen renders search input and flies map to selected suggestion', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '../screens/PickEventLocationScreen.tsx'),
      'utf8',
    );
    expect(src).toMatch(/pick-location-search-input/);
    expect(src).toMatch(/searchEventLocations\(/);
    expect(src).toMatch(/type:\s*'flyTo'/);
    expect(src).toMatch(/selectSuggestion/);
  });
});
