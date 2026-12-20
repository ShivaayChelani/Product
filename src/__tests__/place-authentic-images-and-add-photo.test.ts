import fs from 'fs';
import path from 'path';
import { getCategoryFallbackAsset, normalizeImageUrl } from '../utils/imageUrl';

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

  it('upgrades protocol-relative image URLs to https', () => {
    expect(normalizeImageUrl('//upload.wikimedia.org/example.jpg')).toBe(
      'https://upload.wikimedia.org/example.jpg',
    );
  });

  it('ReliableImage keys reset logic by primitive candidatesKey, clears spinner on onLoadEnd, and supports addPhotoPaddingBottom', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '..', 'components', 'ui', 'ReliableImage.tsx'),
      'utf8',
    );
    expect(src).toMatch(/prevCandidatesKeyRef\.current === candidatesKey/);
    expect(src).toMatch(/onLoadEnd=\{handleLoadEnd\}/);
    expect(src).toMatch(/addPhotoPaddingBottom/);
    expect(src).toMatch(/SESSION_LOADED_IMAGE_URIS/);
  });
});
