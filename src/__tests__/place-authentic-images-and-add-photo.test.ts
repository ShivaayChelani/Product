import { getCategoryFallbackAsset } from '../utils/imageUrl';

describe('Place Authentic Images & Add Photo Fallback Policy', () => {
  it('never returns random stock photos (Homescreen_cover or saved_places) as category fallbacks', () => {
    const templeFallback = getCategoryFallbackAsset('temple');
    const parkFallback = getCategoryFallbackAsset('park');
    const lakeFallback = getCategoryFallbackAsset('lake');
    const fortFallback = getCategoryFallbackAsset('fort');
    const defaultFallback = getCategoryFallbackAsset(undefined);

    // Verify none of them resolve to stock covers or badges
    expect(templeFallback).not.toBe(require('../assets/Homescreen_cover.jpeg'));
    expect(parkFallback).not.toBe(require('../assets/Homescreen_cover.jpeg'));
    expect(lakeFallback).not.toBe(require('../assets/Homescreen_cover.jpeg'));
    expect(fortFallback).not.toBe(require('../assets/saved_places.png'));

    // Returns standard neutral banner placeholder
    expect(templeFallback).toEqual(require('../assets/banner_placeholder.png'));
    expect(parkFallback).toEqual(require('../assets/banner_placeholder.png'));
    expect(lakeFallback).toEqual(require('../assets/banner_placeholder.png'));
    expect(fortFallback).toEqual(require('../assets/banner_placeholder.png'));
    expect(defaultFallback).toEqual(require('../assets/banner_placeholder.png'));
  });

  it('preserves approved adventure / hunt banner for treasure hunt activities', () => {
    const adventureFallback = getCategoryFallbackAsset('adventure');
    expect(adventureFallback).toEqual(require('../assets/treasure_hunt_bg.png'));
  });
});
