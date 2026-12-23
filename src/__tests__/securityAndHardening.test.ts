import AsyncStorage from '@react-native-async-storage/async-storage';
import { linking } from '../navigation/linking';
import { resolveNotificationRoute } from '../services/notifications/notificationPayload';
import { scrubObject, REDACTED } from '../services/monitoringScrubber';
import { API_CONFIG } from '../config/api';
import { apiClient } from '../services/api/client';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

describe('Wave 2 mobile security & hardening regressions', () => {
  const originalFetch = global.fetch;

  beforeEach(async () => {
    jest.clearAllMocks();
    await apiClient.destroy();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  describe('deep linking parameter validation', () => {
    it('allowlists LegalDocument types and rejects unknown or traversal segments', () => {
      const parseType = (linking.config?.screens?.LegalDocument as any)?.parse?.type;
      expect(parseType('privacy_policy')).toBe('PRIVACY_POLICY');
      expect(parseType('TERMS_CONDITIONS')).toBe('TERMS_CONDITIONS');
      expect(parseType('../../etc/passwd')).toBe('PRIVACY_POLICY');
      expect(parseType('unknown_doc')).toBe('PRIVACY_POLICY');
    });

    it('sanitizes spotId and collaborationId params against path injection', () => {
      const parseSpot = (linking.config?.screens?.SpotDetail as any)?.parse?.spotId;
      const parseCollab = (linking.config?.screens?.CollaborationDetail as any)?.parse?.collaborationId;
      expect(parseSpot('spot_123-abc')).toBe('spot_123-abc');
      expect(parseSpot('../../admin?x=1')).toBe('');
      expect(parseCollab('collab-99')).toBe('collab-99');
      expect(parseCollab('a/b')).toBe('ab');
    });
  });

  describe('notification deep route allowlist', () => {
    it('blocks unknown or admin-named screen overrides in push payloads', () => {
      const blocked = resolveNotificationRoute({
        type: 'custom',
        screen: 'AdminUsersScreen',
        params: {},
      });
      expect(blocked?.screen).toBe('Notifications');

      const allowed = resolveNotificationRoute({
        type: 'place_approved',
        screen: 'SpotDetail',
        entityId: 'spot-1',
        params: {},
      });
      expect(allowed?.screen).toBe('SpotDetail');
    });
  });

  describe('monitoring scrubber secret coverage', () => {
    it('redacts OTPs, tokens, vendorCode, and signatures', () => {
      const scrubbed = scrubObject({
        passwordHash: 'hash123',
        resetSessionToken: 'uuid-token',
        devCode: 'ABCD1234',
        vendorCode: 'VND99',
        razorpaySignature: 'sig_abc',
        safeField: 'Jabalpur',
      });
      expect(scrubbed.passwordHash).toBe(REDACTED);
      expect(scrubbed.resetSessionToken).toBe(REDACTED);
      expect(scrubbed.devCode).toBe(REDACTED);
      expect(scrubbed.vendorCode).toBe(REDACTED);
      expect(scrubbed.razorpaySignature).toBe(REDACTED);
      expect(scrubbed.safeField).toBe('Jabalpur');
    });
  });

  describe('API URL path encoding', () => {
    it('encodes dynamic segments in API_CONFIG endpoints', () => {
      expect(API_CONFIG.endpoints.places.byId('a/../../admin')).toBe('/places/a%2F..%2F..%2Fadmin');
      expect(API_CONFIG.endpoints.events.byIdOrSlug('ev?x=1')).toBe('/events/ev%3Fx%3D1');
    });
  });

  describe('apiClient refresh concurrency, transient preservation & authEpoch safety', () => {
    it('coalesces concurrent forceRefreshAccessToken calls into one /auth/refresh request', async () => {
      await apiClient.setToken('expired-access');
      await apiClient.setRefreshToken('refresh-1');

      let refreshCalls = 0;
      let resolveFetch!: (val: any) => void;
      global.fetch = jest.fn(() => {
        refreshCalls += 1;
        return new Promise((resolve) => {
          resolveFetch = resolve;
        });
      }) as any;

      const p1 = apiClient.forceRefreshAccessToken();
      const p2 = apiClient.forceRefreshAccessToken();
      await Promise.resolve();

      expect(refreshCalls).toBe(1);
      resolveFetch({
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({
          success: true,
          data: { accessToken: 'new-access', refreshToken: 'new-refresh' },
        }),
      });

      const [r1, r2] = await Promise.all([p1, p2]);
      expect(r1).toBe(true);
      expect(r2).toBe(true);
      expect(apiClient.getToken()).toBe('new-access');
    });

    it('preserves session on transient 5xx failure during 401 refresh', async () => {
      await apiClient.setToken('access-1');
      await apiClient.setRefreshToken('refresh-1');
      const expiredSpy = jest.fn();
      apiClient.onAuthExpired(expiredSpy);

      let call = 0;
      global.fetch = jest.fn(async () => {
        call += 1;
        if (call === 1) {
          return {
            ok: false,
            status: 401,
            headers: { get: () => 'application/json' },
            json: async () => ({ success: false, message: 'Expired' }),
          };
        }
        return {
          ok: false,
          status: 503,
          headers: { get: () => 'application/json' },
          json: async () => ({ success: false, message: 'Unavailable' }),
        };
      }) as any;

      await expect(apiClient.get('/places/saved')).rejects.toThrow();
      expect(expiredSpy).not.toHaveBeenCalled();
      expect(apiClient.getToken()).toBe('access-1');
      expect(await apiClient.getRefreshToken()).toBe('refresh-1');
      apiClient.onAuthExpired(null);
    });

    it('fires onAuthExpired once and clears tokens on definitive 401 refresh rejection', async () => {
      await apiClient.setToken('access-bad');
      await apiClient.setRefreshToken('refresh-bad');
      const expiredSpy = jest.fn();
      apiClient.onAuthExpired(expiredSpy);

      global.fetch = jest.fn(async () => ({
        ok: false,
        status: 401,
        headers: { get: () => 'application/json' },
        json: async () => ({ success: false, message: 'Unauthorized' }),
      })) as any;

      await expect(apiClient.get('/auth/profile')).rejects.toThrow();
      expect(expiredSpy).toHaveBeenCalledTimes(1);
      expect(apiClient.getToken()).toBeNull();
      expect(await AsyncStorage.getItem('ps_api_tk')).toBeNull();
      apiClient.onAuthExpired(null);
    });

    it('discards late refresh result if destroy() was called while refresh was in flight', async () => {
      await apiClient.setToken('access-old');
      await apiClient.setRefreshToken('refresh-old');

      let resolveFetch!: (val: any) => void;
      global.fetch = jest.fn(
        () =>
          new Promise((resolve) => {
            resolveFetch = resolve;
          }),
      ) as any;

      const pendingRefresh = apiClient.forceRefreshAccessToken();
      await Promise.resolve();
      await apiClient.destroy();

      resolveFetch({
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({
          success: true,
          data: { accessToken: 'zombie-token', refreshToken: 'zombie-refresh' },
        }),
      });

      const ok = await pendingRefresh;
      expect(ok).toBe(false);
      expect(apiClient.getToken()).toBeNull();
    });
  });

  describe('Task 3, 4 & 9 checkout, XSS & billing safety regressions', () => {
    it('blocks non-compliant digital Razorpay WebView checkout on both iOS and Android when native billing is unlinked', async () => {
      const { Platform, Alert } = require('react-native');
      const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
      const origOs = Platform.OS;
      try {
        const {
          getStoreBillingCapabilities,
          ensurePlatformCheckoutAllowed,
          isDigitalPurchaseAvailableInApp,
        } = require('../services/iapBilling');

        for (const os of ['ios', 'android'] as const) {
          Platform.OS = os;
          const caps = getStoreBillingCapabilities();
          expect(caps.allowWebCheckoutInApp).toBe(false);
          expect(isDigitalPurchaseAvailableInApp()).toBe(false);

          const allowed = await ensurePlatformCheckoutAllowed({ audience: 'USER_PREMIUM' });
          expect(allowed).toBe(false);
        }
        expect(alertSpy).toHaveBeenCalledTimes(2);
      } finally {
        Platform.OS = origOs;
        alertSpy.mockRestore();
      }
    });

    it('escapes HTML/script breakouts in RazorpayCheckoutScreen and URL-encodes invoiceId', () => {
      const fs = require('fs');
      const path = require('path');
      const rzp = fs.readFileSync(path.join(__dirname, '../screens/RazorpayCheckoutScreen.tsx'), 'utf8');
      const billing = fs.readFileSync(path.join(__dirname, '../screens/BillingHistoryScreen.tsx'), 'utf8');

      expect(rzp).toContain(".replace(/</g, '\\\\u003c')");
      expect(rzp).toMatch(/prefill:\s*\$\{safeInlineJson/);
      expect(billing).toMatch(/encodeURIComponent\(invoiceId\)/);
    });
  });
});
