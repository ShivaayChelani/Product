import { travelSocialQueryClient } from '../features/travelSocial/api/queryClient';
import { invalidateVendorMapCache } from './mapViewportManager';

/**
 * Invalidate in-memory vendor map caches and React Query caches after a vendor
 * creates/updates/pauses/deletes an offer or updates business location/visibility.
 */
export function invalidateVendorSurfaces(): number {
  const version = invalidateVendorMapCache();
  try {
    void travelSocialQueryClient.invalidateQueries({ queryKey: ['vendor-map-detail'] });
    void travelSocialQueryClient.invalidateQueries({ queryKey: ['map-feed'] });
  } catch {
    // Safe fallback if query client is mocked or unavailable in unit tests.
  }
  return version;
}
