import type { LinkingOptions } from '@react-navigation/native';
import type { RootStackParamList } from './types';
import { parseReelId } from './reelDeepLink';
import { parseEventIdOrSlug } from './eventDeepLink';

const ALLOWED_LEGAL_TYPES = new Set<RootStackParamList['LegalDocument']['type']>([
  'PRIVACY_POLICY',
  'TERMS_CONDITIONS',
  'REWARDS_POLICY',
  'COMMUNITY_GUIDELINES',
  'VENDOR_TERMS',
  'CREATOR_TERMS',
  'REFUND_POLICY',
  'ABOUT_US',
  'CONTACT_INFO',
  'FAQ',
]);

function sanitizeRouteParam(raw: string): string {
  const cleaned = raw.trim().replace(/[/?#\s\\]/g, '').slice(0, 128);
  return /^[A-Za-z0-9_-]+$/.test(cleaned) ? cleaned : '';
}

/**
 * Production deep links / App Links.
 * Custom scheme: palsafar://
 * HTTPS App Links: https://palsafar.in (requires assetlinks.json on the host).
 */
export const linking: LinkingOptions<RootStackParamList> = {
  prefixes: [
    'palsafar://',
    'https://palsafar.in',
  ],
  config: {
    screens: {
      MainTabs: {
        path: '',
        screens: {
          Home: 'home',
          Explore: 'reels',
          Map: 'map',
          Itinerary: 'trips',
          Profile: 'profile',
        },
      },
      SpotDetail: {
        path: 'place/:spotId',
        parse: {
          spotId: (id: string) => sanitizeRouteParam(id),
        },
      },
      VendorProfile: {
        path: 'vendor/:vendorId',
        parse: {
          vendorId: (id: string) => sanitizeRouteParam(id),
        },
      },
      TripShared: 'trip/shared/:token',
      ReelDetail: {
        path: 'reel/:reelId',
        parse: {
          // `parse` is a per-param map of (rawValue) => parsedValue. A malformed id
          // must still resolve to ReelDetail with '' so the screen renders its own
          // not-found state instead of the link silently falling through to Home.
          reelId: (reelId: string) => parseReelId(reelId) ?? '',
        },
      },
      Events: 'events',
      EventDetail: {
        path: 'event/:eventIdOrSlug',
        parse: {
          // Same contract as ReelDetail: a malformed id must still resolve to
          // EventDetail with '' so the screen renders its own not-found state
          // instead of the link silently falling through to Home.
          eventIdOrSlug: (raw: string) => parseEventIdOrSlug(raw) ?? '',
        },
      },
      LegalDocument: {
        path: 'legal/:type',
        parse: {
          type: (type: string) => {
            const upper = type.trim().toUpperCase() as RootStackParamList['LegalDocument']['type'];
            return ALLOWED_LEGAL_TYPES.has(upper) ? upper : 'PRIVACY_POLICY';
          },
        },
      },
      LegalHub: 'legal',
      Rewards: 'rewards',
      Wallet: 'wallet',
      Settings: 'settings',
      Notifications: 'notifications',
      CollaborationsDashboard: 'collaborations',
      CollaborationDetail: {
        path: 'collaboration/:collaborationId',
        parse: {
          collaborationId: (id: string) => sanitizeRouteParam(id),
        },
      },
      CollaborationReview: {
        path: 'collaboration/:collaborationId/review',
        parse: {
          collaborationId: (id: string) => sanitizeRouteParam(id),
        },
      },
      CollaborationRequest: {
        path: 'collaboration/request/:creatorProfileId',
        parse: {
          creatorProfileId: (id: string) => sanitizeRouteParam(id),
        },
      },
      Auth: {
        path: 'auth',
        screens: {
          LoginSplash: '',
          Login: 'login',
          Signup: 'signup',
          ForgotPassword: 'forgot-password',
          // Phone / OTP routes intentionally omitted from deep links for closed beta.
          // Screens remain registered in AuthNavigator for a future release.
        },
      },
    },
  },
};
