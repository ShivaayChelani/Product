import fs from 'fs';
import path from 'path';
import { isPublicVendorOfferLive } from '../features/mapExplore/utils/vendorFilters';
import {
  getMemoryCachedVendors,
  getVendorMapVersion,
  invalidateVendorMapCache,
  setMemoryCachedVendors,
} from '../utils/mapViewportManager';

describe('vendor offer visibility and map cache invalidation', () => {
  it('keeps an offer valid until the end of its local validTill date', () => {
    const nowLateToday = new Date(2026, 11, 20, 18, 30, 0);
    expect(
      isPublicVendorOfferLive(
        {
          id: 'offer-today',
          title: '20% Off Coffee',
          validTill: '2026-12-20T00:00:00.000Z',
        },
        nowLateToday,
      ),
    ).toBe(true);

    expect(
      isPublicVendorOfferLive(
        {
          id: 'offer-yesterday',
          title: 'Old Deal',
          validTill: '2026-12-19T00:00:00.000Z',
        },
        nowLateToday,
      ),
    ).toBe(false);
  });

  it('clears cached vendor viewports and bumps version when invalidateVendorMapCache is called', () => {
    setMemoryCachedVendors('vendors:test-panagar', [{ id: 'v1' }]);
    expect(getMemoryCachedVendors('vendors:test-panagar')).toEqual([{ id: 'v1' }]);

    const beforeVersion = getVendorMapVersion();
    const afterVersion = invalidateVendorMapCache();

    expect(afterVersion).toBe(beforeVersion + 1);
    expect(getVendorMapVersion()).toBe(afterVersion);
    expect(getMemoryCachedVendors('vendors:test-panagar')).toBeNull();
  });

  it('wires force-bypass and focus refresh into MapScreen for newly created offers', () => {
    const mapSource = fs.readFileSync(
      path.join(__dirname, '../screens/MapScreen.tsx'),
      'utf8',
    );
    expect(mapSource).toMatch(/fetchVendorsForViewport\(lastBoundsRef\.current,\s*undefined,\s*force\)/);
    expect(mapSource).toMatch(/currentVersion\s*!==\s*lastVendorVersionRef\.current/);
    expect(mapSource).toMatch(/dedupeMapMarkers\(list,\s*0\.0005\)/);
  });
});
