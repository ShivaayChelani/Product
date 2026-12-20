import type { ImageSourcePropType } from 'react-native';

const DEAD_IMAGE_URL_PATTERNS = [
  'photo-1596423735880-5c2921568e64', // Dead unsplash 404
];

export const APP_IMAGE_HEADERS = {
  'User-Agent': 'PalSafar/1.0 (https://palsafar.in; contact@palsafar.in)',
  Accept: 'image/avif,image/webp,image/apng,image/jpeg,image/png,image/*,*/*;q=0.8',
} as const;

/**
 * Normalizes remote or local image URLs, stripping broken/dead links and invalid formats.
 */
export function normalizeImageUrl(url?: string | null): string | undefined {
  if (!url || typeof url !== 'string') return undefined;
  let trimmed = url.trim();
  if (!trimmed) return undefined;

  if (trimmed.startsWith('//')) {
    trimmed = `https:${trimmed}`;
  }

  for (const deadPattern of DEAD_IMAGE_URL_PATTERNS) {
    if (trimmed.includes(deadPattern)) {
      return undefined;
    }
  }

  if (
    !trimmed.startsWith('https://') &&
    !trimmed.startsWith('http://') &&
    !trimmed.startsWith('file://') &&
    !trimmed.startsWith('data:image/')
  ) {
    return undefined;
  }

  return trimmed;
}

/** Returns true when a remote/local image URI is present, valid, and non-empty. */
export function hasValidImageUrl(url?: string | null): url is string {
  return normalizeImageUrl(url) !== undefined;
}

/** RN/Fresco downsample hint for remote/local image of known on-screen size. */
export function sizedImageSource(uri: string, width?: number, height?: number) {
  const normalized = normalizeImageUrl(uri) || uri;
  return {
    uri: normalized,
    ...(width && height
      ? {
          width: Math.max(1, Math.round(width)),
          height: Math.max(1, Math.round(height)),
        }
      : {}),
  };
}

/**
 * Category-aware fallback asset selector from approved app design assets.
 * NEVER returns random unrelated tourist photography or generic photo covers.
 */
export function getCategoryFallbackAsset(category?: string | null): ImageSourcePropType {
  const cat = (category || '').toLowerCase();

  if (cat.includes('adventure') || cat.includes('hunt') || cat.includes('explore')) {
    return require('../assets/treasure_hunt_bg.png');
  }

  return require('../assets/banner_placeholder.png');
}

export const IMAGE_COMING_SOON_LABEL = 'Image coming soon';
