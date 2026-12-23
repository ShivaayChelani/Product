import { Platform } from 'react-native';
import { DEV_FLAGS } from './devFlags';

/**
 * Normalize any configured API root to the backend mount: `/api/v1`.
 */
export function normalizeApiV1BaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (/\/api\/v1$/i.test(trimmed)) return trimmed;
  if (/\/api$/i.test(trimmed)) return `${trimmed}/v1`;
  return `${trimmed}/api/v1`;
}

/**
 * Debug-build API selection. Release builds always use the remote production
 * API. Debug builds follow DEV_FLAGS.API_TARGET — 'local' points at the dev
 * Express server on :3000, anything else means the live production Render API.
 */
const WANT_LOCAL_API = Boolean(__DEV__ && DEV_FLAGS.API_TARGET === 'local');

const REMOTE_API_URL = 'https://palsafar-api-fh7i.onrender.com/api/v1';

function resolveBaseUrl(): string {
  if (!WANT_LOCAL_API) {
    return REMOTE_API_URL;
  }
  const configured = (DEV_FLAGS.LOCAL_API_HOST || '').trim();
  if (Platform.OS === 'android') {
    const host = configured || '10.0.2.2';
    return `http://${host}:3000/api/v1`;
  }
  // iOS Simulator can reach the host via localhost; physical iPhone needs LAN IP.
  const host = configured || 'localhost';
  return `http://${host}:3000/api/v1`;
}

const RESOLVED_BASE_URL = resolveBaseUrl();

// Startup diagnostic (debug only): prints the exact API root this build will
// call. Hostname/path only — never contains credentials or tokens. Helps catch
// debug builds accidentally pointing at the local API instead of production.
if (__DEV__) {
  console.log(`[API] base URL: ${RESOLVED_BASE_URL}`);
}

export const API_CONFIG = {
  baseUrl: RESOLVED_BASE_URL,
  timeout: 60000,
  endpoints: {
    auth: {
      register: '/auth/register',
      verifyRegisterEmail: '/auth/register/verify-email',
      resendRegisterOtp: '/auth/register/resend-otp',
      login: '/auth/login',
      google: '/auth/google',
      apple: '/auth/apple',
      me: '/auth/me',
      refresh: '/auth/refresh',
      logout: '/auth/logout',
      activeMode: '/auth/active-mode',
      activeRole: '/auth/active-role',
    },
    users: {
      list: '/users',
      byId: (id: string) => `/users/${id}`,
      role: (id: string) => `/users/${id}/role`,
    },
    places: {
      list: '/places',
      mine: '/places/mine',
      byId: (id: string) => `/places/${encodeURIComponent(id)}`,
      status: (id: string) => `/places/${encodeURIComponent(id)}/status`,
      search: '/places/search',
      trending: '/places/trending',
      hiddenGems: '/places/hidden-gems',
      recommendations: (id: string) => `/places/${encodeURIComponent(id)}/recommendations`,
      viewport: '/places/viewport',
      map: '/places/map',
      mapCategories: '/places/map/categories',
      adminPending: '/admin/places/pending',
      adminApprove: (id: string) => `/admin/places/${encodeURIComponent(id)}/approve`,
      adminReject: (id: string) => `/admin/places/${encodeURIComponent(id)}/reject`,
      images: (id: string) => `/places/${encodeURIComponent(id)}/images`,
    },
    hiddenGems: {
      list: '/hidden-gems',
      byId: (id: string) => `/hidden-gems/${encodeURIComponent(id)}`,
      approve: (id: string) => `/admin/hidden-gems/${encodeURIComponent(id)}/approve`,
      reject: (id: string) => `/admin/hidden-gems/${encodeURIComponent(id)}/reject`,
    },
    trips: {
      list: '/trips',
      byId: (id: string) => `/trips/${encodeURIComponent(id)}`,
      create: '/trips',
      update: (id: string) => `/trips/${encodeURIComponent(id)}`,
      delete: (id: string) => `/trips/${encodeURIComponent(id)}`,
      duplicate: (id: string) => `/trips/${encodeURIComponent(id)}/duplicate`,
      addStop: (dayId: string) => `/trips/days/${encodeURIComponent(dayId)}/stops`,
      updateStop: (stopId: string) => `/trips/stops/${encodeURIComponent(stopId)}`,
      deleteStop: (stopId: string) => `/trips/stops/${encodeURIComponent(stopId)}`,
      reorderStops: (dayId: string) => `/trips/days/${encodeURIComponent(dayId)}/stops/reorder`,
      generateItinerary: (id: string) => `/trips/${encodeURIComponent(id)}/generate`,
      optimizeRoute: (id: string) => `/trips/${encodeURIComponent(id)}/optimize`,
      aiGenerate: '/trips/ai-generate',
      plan: '/trips/plan',
      replaceStop: (stopId: string) => `/trips/stops/${encodeURIComponent(stopId)}/replace`,
      quickAdd: '/trips/quick-add',
      addCollaborator: (id: string) => `/trips/${encodeURIComponent(id)}/collaborators`,
      removeCollaborator: (id: string, userId: string) => `/trips/${encodeURIComponent(id)}/collaborators/${encodeURIComponent(userId)}`,
      updateCollaboratorRole: (id: string, userId: string) => `/trips/${encodeURIComponent(id)}/collaborators/${encodeURIComponent(userId)}`,
      start: (id: string) => `/trips/${encodeURIComponent(id)}/start`,
      complete: (id: string) => `/trips/${encodeURIComponent(id)}/complete`,
      progress: (id: string) => `/trips/${encodeURIComponent(id)}/progress`,
      history: '/trips/history/completed',
      visitStop: (stopId: string) => `/trips/stops/${encodeURIComponent(stopId)}/visit`,
      skipStop: (stopId: string) => `/trips/stops/${encodeURIComponent(stopId)}/skip`,
      shareToken: (id: string) => `/trips/${encodeURIComponent(id)}/share-token`,
      sharedTrip: (token: string) => `/trips/shared/${encodeURIComponent(token)}`,
    },
    vendors: {
      list: '/vendors',
      nearby: '/vendors/nearby',
      mapList: '/vendors/map-list',
      locationSearch: '/vendors/location-search',
      map: '/vendors/map',
      register: '/vendors/register',
      me: '/vendors/me',
      listingPreview: '/vendors/me/listing-preview',
      byId: (id: string) => `/vendors/${encodeURIComponent(id)}`,
      details: (id: string) => `/vendors/${encodeURIComponent(id)}/details`,
      taggedReels: (id: string) => `/vendors/${encodeURIComponent(id)}/tagged-reels`,
      myTaggedReels: '/vendors/me/tagged-reels',
      allowTaggedReel: (reelId: string) => `/vendors/me/tagged-reels/${encodeURIComponent(reelId)}/allow`,
      rejectTaggedReel: (reelId: string) => `/vendors/me/tagged-reels/${encodeURIComponent(reelId)}/reject`,
      reviews: (id: string) => `/vendors/${encodeURIComponent(id)}/reviews`,
      review: (id: string) => `/vendors/${encodeURIComponent(id)}/review`,
      reviewHelpful: (id: string, reviewId: string) => `/vendors/${encodeURIComponent(id)}/reviews/${encodeURIComponent(reviewId)}/helpful`,
      createReel: '/vendors/reels',
      reels: (id: string) => `/vendors/${encodeURIComponent(id)}/reels`,
      deleteReel: (reelId: string) => `/vendors/reels/${encodeURIComponent(reelId)}`,
      updateReel: (reelId: string) => `/vendors/reels/${encodeURIComponent(reelId)}`,
      archiveReel: (reelId: string) => `/vendors/reels/${reelId}/archive`,
      verify: (id: string) => `/vendors/${encodeURIComponent(id)}/verify`,
      location: (id: string) => `/vendors/${encodeURIComponent(id)}/location`,
      offers: {
        list: '/vendors/offers',
        mine: '/vendors/offers/mine',
        byId: (id: string) => `/vendors/offers/${encodeURIComponent(id)}`,
        create: '/vendors/offers',
        update: (id: string) => `/vendors/offers/${encodeURIComponent(id)}`,
        delete: (id: string) => `/vendors/offers/${encodeURIComponent(id)}`,
        pause: (id: string) => `/vendors/offers/${encodeURIComponent(id)}/pause`,
        resume: (id: string) => `/vendors/offers/${encodeURIComponent(id)}/resume`,
        duplicate: (id: string) => `/vendors/offers/${encodeURIComponent(id)}/duplicate`,
        view: (id: string) => `/vendors/offers/${encodeURIComponent(id)}/view`,
        click: (id: string) => `/vendors/offers/${encodeURIComponent(id)}/click`,
      },
      dashboard: '/vendors/me/dashboard',
      analytics: '/vendors/me/analytics',
      offerAnalytics: (id: string) => `/vendors/me/offers/${encodeURIComponent(id)}/analytics`,
    },
    wallet: {
      profile: '/wallet/profile',
      transactions: '/wallet/transactions',
      earn: '/wallet/earn',
      spend: '/wallet/spend',
      adjust: (userId: string) => `/wallet/adjust/${encodeURIComponent(userId)}`,
    },
    rewards: {
      list: '/rewards',
      byId: (id: string) => `/rewards/${encodeURIComponent(id)}`,
      offers: '/rewards/offers',
      nearby: '/rewards/nearby',
    },
    pointRules: {
      list: '/point-rules',
      byKey: (key: string) => `/point-rules/${encodeURIComponent(key)}`,
    },
    sync: {
      batch: '/sync/batch',
      pending: '/sync/pending',
      status: '/sync/status',
    },
    upload: {
      single: '/upload/single',
      multiple: '/upload/multiple',
      video: '/upload/video',
      delete: '/upload',
    },
    notifications: {
      registerToken: '/notifications/register-token',
      unregisterToken: '/notifications/unregister-token',
      list: '/notifications',
      markRead: '/notifications/mark-read',
      markAllRead: '/notifications/mark-all-read',
    },
    placeImages: {
      contribute: (id: string) => `/places/${encodeURIComponent(id)}/contribute-image`,
      contributionStatus: (id: string) => `/places/${encodeURIComponent(id)}/contribution-status`,
    },
    collaborations: {
      create: '/collaborations',
      vendor: '/collaborations/vendor',
      creator: '/collaborations/creator',
      byId: (id: string) => `/collaborations/${encodeURIComponent(id)}`,
      canCollaborate: (creatorProfileId: string) => `/collaborations/vendor/can-collaborate/${encodeURIComponent(creatorProfileId)}`,
    },
    /**
     * Community Events. `/map`, `/nearby` and `/featured` are declared before
     * `/:idOrSlug` on the server router, so those three segments are reserved
     * and must never be used as an event id.
     */
    events: {
      list: '/events',
      create: '/events',
      featured: '/events/featured',
      map: '/events/map',
      nearby: '/events/nearby',
      byIdOrSlug: (idOrSlug: string) => `/events/${encodeURIComponent(idOrSlug)}`,
    },
    health: '/health',
    routing: {
      directions: '/routing/directions',
    },
  },
};

export function apiUrl(path: string): string {
  return `${API_CONFIG.baseUrl}${path}`;
}
