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

  it('supports walking mode end-to-end with walking speed calibration and fallback', async () => {
    (require('../services/routing/osrmService') as any).getOSRMRoute.mockResolvedValue({
      distanceMeters: 250,
      durationSeconds: 195,
      geometry: [[77.6994, 27.5814], [77.6987, 27.5873]],
      profile: 'walking',
      source: 'routing',
    });

    const A = { latitude: 27.5814, longitude: 77.6994 };
    const B = { latitude: 27.5831, longitude: 77.6998 };

    const routed = await getEstimatedTravelTime({ origin: A, destination: B, mode: 'walking' });
    expect(routed).toEqual({
      distanceMeters: 250,
      durationSeconds: 195,
      source: 'routing',
      provider: 'osrm',
    });
    expect((require('../services/routing/directionsService') as any).getBackendDirectionsRoute).toHaveBeenCalledWith(
      A.latitude, A.longitude, B.latitude, B.longitude, 'walking',
    );
    expect((require('../services/routing/osrmService') as any).getOSRMRoute).toHaveBeenCalledWith(
      A.latitude, A.longitude, B.latitude, B.longitude, 'walking',
    );

    _resetTravelTimeCacheForTests();
    (require('../services/routing/osrmService') as any).getOSRMRoute.mockResolvedValue(null);
    const fallback = await getEstimatedTravelTime({ origin: A, destination: B, mode: 'walking' });
    expect(fallback?.source).toBe('fallback');
    // ~200m straight -> ~250m path -> ~200s (~3 min), never inflated to 10 min
    expect(fallback!.durationSeconds).toBeLessThan(300);
  });

  it('preserves backend provider when server resolves OSRM fallback and calibrates mixed corridors accurately', async () => {
    (require('../services/routing/directionsService') as any).getBackendDirectionsRoute.mockResolvedValueOnce({
      distanceMeters: 21111,
      durationSeconds: 2299,
      geometry: [[79.988, 23.298], [79.9084, 23.1484]],
      profile: 'driving',
      source: 'routing',
      provider: 'osrm',
    });

    const result = await getEstimatedTravelTime({
      origin: { latitude: 23.298, longitude: 79.988 },
      destination: { latitude: 23.1484, longitude: 79.9084 },
      mode: 'driving',
    });
    expect(result).toEqual({
      distanceMeters: 21111,
      durationSeconds: 2299,
      source: 'routing',
      provider: 'osrm',
    });

    // Mixed corridor 21.1 km scales naturally above raw free-flow without flattening to 30 km/h across all distances
    const mixedSeconds = calibrateOsrmDrivingSeconds(21111, 1173);
    expect(mixedSeconds).toBeGreaterThan(1500);
    expect(mixedSeconds).toBeLessThan(2400);
  });
});