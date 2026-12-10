import {
  getEstimatedTravelTime,
  calibrateOsrmDrivingSeconds,
  _resetTravelTimeCacheForTests,
} from '../services/location/travelTime';

jest.mock('../services/routing/directionsService', () => ({
  getBackendDirectionsRoute: jest.fn(),
}));

jest.mock('../services/routing/osrmService', () => ({
  getOSRMRoute: jest.fn(),
}));

describe('travel time', () => {
  beforeEach(() => {
    _resetTravelTimeCacheForTests();
    (require('../services/routing/directionsService') as any).getBackendDirectionsRoute.mockReset();
    (require('../services/routing/directionsService') as any).getBackendDirectionsRoute.mockResolvedValue(null);
    (require('../services/routing/osrmService') as any).getOSRMRoute.mockReset();
  });

  it('prefers backend traffic-aware directions (Google Routes) when available', async () => {
    (require('../services/routing/directionsService') as any).getBackendDirectionsRoute.mockResolvedValue({
      distanceMeters: 14600,
      durationSeconds: 1680,
      geometry: [[79.9864, 23.1815], [80.0573, 23.1706]],
      profile: 'driving',
      source: 'routing',
    });

    const USER = { latitude: 23.1686, longitude: 79.9339 };
    const PLACE = { latitude: 23.1706, longitude: 80.0573 };

    const result = await getEstimatedTravelTime({
      origin: USER,
      destination: PLACE,
      mode: 'driving',
    });

    expect(result).toEqual({
      distanceMeters: 14600,
      durationSeconds: 1680,
      source: 'routing',
      provider: 'google',
    });
    expect((require('../services/routing/osrmService') as any).getOSRMRoute).not.toHaveBeenCalled();
  });

  it('uses OSRM fallback with realistic urban speed calibration when backend directions unavailable', async () => {
    const mockRoute = {
      distanceMeters: 12200,
      durationSeconds: 900, // 48.8 km/h unrealistic free-flow OSRM
      geometry: [[79.9864, 23.1815], [79.9800, 23.1700]],
      profile: 'driving',
      source: 'routing',
    };
    (require('../services/routing/osrmService') as any).getOSRMRoute.mockResolvedValue(mockRoute);

    const USER = { latitude: 28.6139, longitude: 77.2090 };
    const PLACE = { latitude: 28.7041, longitude: 77.1025 };

    const result = await getEstimatedTravelTime({
      origin: USER,
      destination: PLACE,
      mode: 'driving',
    });

    expect(result).not.toBeNull();
    expect(result?.source).toBe('routing');
    expect(result?.provider).toBe('osrm');
    expect(result?.distanceMeters).toBe(12200);
    // Calibrated from 15 min (900s) to >= 24 min (1464s at 30 km/h urban cap)
    expect(result?.durationSeconds).toBe(calibrateOsrmDrivingSeconds(12200, 900));
    expect(result!.durationSeconds).toBeGreaterThanOrEqual(1460);
  });

  it('falls back to geodesic estimate when both Google Routes and OSRM unavailable', async () => {
    (require('../services/routing/osrmService') as any).getOSRMRoute.mockResolvedValue(null);

    const USER = { latitude: 28.6139, longitude: 77.2090 };
    const PLACE = { latitude: 28.7041, longitude: 77.1025 };

    const result = await getEstimatedTravelTime({
      origin: USER,
      destination: PLACE,
      mode: 'driving',
    });

    expect(result).not.toBeNull();
    expect(result?.source).toBe('fallback');
    expect(result?.provider).toBe('fallback');
    expect(result?.durationSeconds).toBeGreaterThan(0);
    expect(result?.distanceMeters).toBeGreaterThan(0);
  });

  it('caches routed results and reuses cache within TTL', async () => {
    const mockRoute = {
      distanceMeters: 5000,
      durationSeconds: 600,
      geometry: [[79.9864, 23.1815], [79.9800, 23.1700]],
      profile: 'driving',
      source: 'routing',
    };
    (require('../services/routing/osrmService') as any).getOSRMRoute.mockResolvedValue(mockRoute);

    _resetTravelTimeCacheForTests();

    const USER = { latitude: 28.6139, longitude: 77.2090 };
    const PLACE = { latitude: 28.7041, longitude: 77.1025 };

    const result1 = await getEstimatedTravelTime({
      origin: USER,
      destination: PLACE,
      mode: 'driving',
    });
    const result2 = await getEstimatedTravelTime({
      origin: USER,
      destination: PLACE,
      mode: 'driving',
    });

    expect(result1).toEqual(result2);
    expect((require('../services/routing/osrmService') as any).getOSRMRoute).toHaveBeenCalledTimes(1);
  });
});