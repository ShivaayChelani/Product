import AsyncStorage from '@react-native-async-storage/async-storage';
import { API_CONFIG } from '../../config/api';

const TOKEN_KEY = 'ps_api_tk';
const REFRESH_TOKEN_KEY = 'ps_ref_tk';

let EncryptedStorageModule: any = null;
try {
  EncryptedStorageModule = require('react-native-encrypted-storage');
} catch {
}

function getES() {
  return EncryptedStorageModule;
}

const SafeEncryptedStorage = {
  async getItem(key: string): Promise<string | null> {
    try {
      const es = getES();
      if (es && typeof es.getItem === 'function') {
        const fromEs = await es.getItem(key);
        if (fromEs != null) return fromEs;
      }
    } catch (err) {
    }
    try {
      return await AsyncStorage.getItem(key);
    } catch {
      return null;
    }
  },

  async setItem(key: string, value: string): Promise<void> {
    let esOk = false;
    try {
      const es = getES();
      if (es && typeof es.setItem === 'function') {
        await es.setItem(key, value);
        esOk = true;
        try {
          await AsyncStorage.removeItem(key);
        } catch { /* migrated off plaintext */ }
        return;
      }
    } catch (err) {
    }
    if (!esOk) {
      await AsyncStorage.setItem(key, value);
    }
  },

  async removeItem(key: string): Promise<void> {
    try {
      const es = getES();
      if (es && typeof es.removeItem === 'function') {
        await es.removeItem(key);
      }
    } catch (err) {
    }
    try {
      await AsyncStorage.removeItem(key);
    } catch { /* optional */ }
  }
};

interface StandardApiResponse<T = any> {
  success: boolean;
  data: T;
  message: string;
  pagination?: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNext: boolean;
    hasPrev: boolean;
    cursor?: string | null;
  };
  errors?: any;
}

type AuthExpiredHandler = () => void;

/**
 * Reject with `timeoutMs` if the wrapped promise does not settle, invoking
 * `onTimeout` so native work can be cancelled. Guarantees every HTTP call
 * settles within the deadline — even a body read that stalls after response
 * headers have been received.
 */
function withTimeout<T>(promise: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout();
      const err = new Error('Request timed out. Please check your connection.') as Error & { name: string };
      err.name = 'AbortError';
      reject(err);
    }, ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

class ApiClient {
  private token: string | null = null;
  private refreshToken: string | null = null;
  private refreshPromise: Promise<boolean> | null = null;
  private refreshClearOnFailure = true;
  private authEpoch = 0;
  private authExpiredHandler: AuthExpiredHandler | null = null;

  onAuthExpired(handler: AuthExpiredHandler | null) {
    this.authExpiredHandler = handler;
  }

  private notifyAuthExpired() {
    this.authExpiredHandler?.();
  }

  async init() {
    try {
      const [stored, storedRefresh] = await Promise.all([
        SafeEncryptedStorage.getItem(TOKEN_KEY),
        SafeEncryptedStorage.getItem(REFRESH_TOKEN_KEY),
      ]);
      if (stored) this.token = stored;
      if (storedRefresh) this.refreshToken = storedRefresh;
    } catch (err) {
    }

    // Wake Render cold starts in the background without stalling splash/restore offline.
    void this.warmUp();
  }

  /** Best-effort ping so the first user-facing request is less likely to abort. */
  async warmUp(): Promise<void> {
    try {
      await this.request('GET', API_CONFIG.endpoints.health, undefined, false, true, 4000);
    } catch {
      // Ignore — subsequent calls still run with extended timeouts.
    }
  }

  async destroy() {
    this.authEpoch += 1;
    this.token = null;
    this.refreshToken = null;
    await SafeEncryptedStorage.removeItem(TOKEN_KEY);
    await SafeEncryptedStorage.removeItem(REFRESH_TOKEN_KEY);
  }

  async setToken(token: string | null) {
    this.token = token;
    if (token) {
      await SafeEncryptedStorage.setItem(TOKEN_KEY, token);
    } else {
      await SafeEncryptedStorage.removeItem(TOKEN_KEY);
    }
  }

  getToken(): string | null {
    return this.token;
  }

  /** Whether a session is persisted on this device (access or refresh token). */
  async hasStoredSession(): Promise<boolean> {
    try {
      const stored = await SafeEncryptedStorage.getItem(TOKEN_KEY);
      if (stored) return true;
    } catch {
    }
    try {
      const storedRefresh = await SafeEncryptedStorage.getItem(REFRESH_TOKEN_KEY);
      return Boolean(storedRefresh);
    } catch {
      return false;
    }
  }

  async setRefreshToken(token: string | null) {
    this.refreshToken = token;
    if (token) {
      await SafeEncryptedStorage.setItem(REFRESH_TOKEN_KEY, token);
    } else {
      await SafeEncryptedStorage.removeItem(REFRESH_TOKEN_KEY);
    }
  }

  async getRefreshToken(): Promise<string | null> {
    if (this.refreshToken) return this.refreshToken;
    try {
      const stored = await SafeEncryptedStorage.getItem(REFRESH_TOKEN_KEY);
      if (stored) this.refreshToken = stored;
      return stored;
    } catch {
      return null;
    }
  }

  /** Ensure an access token is present; refresh if needed. Returns false if user must re-login. */
  async ensureAuth(): Promise<boolean> {
    if (!this.token) {
      await this.init();
    }
    if (this.token) return true;
    return this.tryRefresh();
  }

  /**
   * Force refresh so JWT roles match current DB assignments (e.g. after approval).
   * Shares the in-flight refresh promise to avoid refresh-token rotation races,
   * and preserves the persisted session on transient network/server failures.
   */
  async forceRefreshAccessToken(): Promise<boolean> {
    return this.tryRefresh({ clearOnFailure: false });
  }

  private async tryRefresh(options?: { clearOnFailure?: boolean }): Promise<boolean> {
    const clearOnFailure = options?.clearOnFailure ?? true;
    if (clearOnFailure) {
      this.refreshClearOnFailure = true;
    }
    if (this.refreshPromise) return this.refreshPromise;

    this.refreshClearOnFailure = clearOnFailure;
    const startEpoch = this.authEpoch;

    this.refreshPromise = (async () => {
      const refreshToken = await this.getRefreshToken();
      if (!refreshToken || startEpoch !== this.authEpoch) {
        if (this.refreshClearOnFailure && startEpoch === this.authEpoch) {
          await this.destroy();
          this.notifyAuthExpired();
        }
        return false;
      }
      try {
        const refreshRes = await this.request<{ accessToken: string; refreshToken?: string }>(
          'POST',
          '/auth/refresh',
          { refreshToken },
          false,
          true,
        );
        if (startEpoch !== this.authEpoch) {
          return false;
        }
        if (refreshRes?.success && refreshRes.data?.accessToken) {
          await this.setToken(refreshRes.data.accessToken);
          if (refreshRes.data.refreshToken) {
            await this.setRefreshToken(refreshRes.data.refreshToken);
          }
          return true;
        }
        if (this.refreshClearOnFailure && startEpoch === this.authEpoch) {
          await this.destroy();
          this.notifyAuthExpired();
        }
        return false;
      } catch (err: any) {
        const status = err?.status;
        const isDefinitiveAuthRejection = status === 401 || status === 403 || status === 406;
        if (isDefinitiveAuthRejection && this.refreshClearOnFailure && startEpoch === this.authEpoch) {
          await this.destroy();
          this.notifyAuthExpired();
        }
        return false;
      }
    })();

    try {
      return await this.refreshPromise;
    } finally {
      this.refreshPromise = null;
      this.refreshClearOnFailure = true;
    }
  }

  private async request<T>(
    method: string,
    path: string,
    body?: any,
    isFormData = false,
    isRetry = false,
    timeoutOverrideMs?: number,
  ): Promise<StandardApiResponse<T>> {
    const url = `${API_CONFIG.baseUrl}${path}`;
    const headers: Record<string, string> = {};

    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    if (!isFormData) {
      headers['Content-Type'] = 'application/json';
    }

    const controller = new AbortController();
    let didSettleSuccessfully = false;
    const basePath = path.split('?')[0];
    // Render free tier can take >60s to wake; give map/bootstrap reads the same budget as login.
    // Auth-email endpoints (forgot-password / verify-reset-otp / reset-password) must also survive a
    // cold start plus actual email delivery — 60s caused false aborts on the reset flow.
    const timeoutMs = timeoutOverrideMs ?? (
      basePath === API_CONFIG.endpoints.auth.login
      || basePath === API_CONFIG.endpoints.auth.register
      || basePath === API_CONFIG.endpoints.auth.verifyRegisterEmail
      || basePath === API_CONFIG.endpoints.auth.resendRegisterOtp
      || basePath === '/auth/forgot-password'
      || basePath === '/auth/verify-reset-otp'
      || basePath === '/auth/reset-password'
      || basePath === API_CONFIG.endpoints.trips.aiGenerate
      || basePath === API_CONFIG.endpoints.trips.plan
      || basePath === API_CONFIG.endpoints.health
      || basePath === API_CONFIG.endpoints.vendors.mapList
      || basePath === API_CONFIG.endpoints.vendors.list
      || basePath === API_CONFIG.endpoints.upload.video
      || basePath === '/social/reels'
      || basePath === '/creator/reels'
      || (path.includes('/trips/') && path.endsWith('/generate'))
      ? 120_000
      : API_CONFIG.timeout
    );
    const startedAt = Date.now();

    const perform = async () => {
      const response = await fetch(url, {
        method,
        headers,
        body: isFormData ? body : body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      let json: any = {};
      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        try {
          json = await response.json();
        } catch {
          // JSON parsing failed
        }
      } else {
        const text = await response.text();
        const isHtml = typeof text === 'string' && (/<html/i.test(text) || /<!doctype/i.test(text));
        if (response.status === 502 || response.status === 503 || response.status === 504 || isHtml) {
          json = {
            success: false,
            code: 'SERVER_COLD_START',
            message: 'Server is waking up. Please retry in a few seconds.',
            isGatewayError: true,
          };
        } else {
          json = { message: text || `Request failed with status ${response.status}` };
        }
      }

      return { response, json };
    };

    try {
      // The deadline must cover the FULL request lifecycle (headers + body read),
      // not just until fetch() resolves. Otherwise a stalled body transfer leaves
      // callers awaiting response.json() forever — e.g. the Forgot Password screen
      // stuck indefinitely on "Processing...".
      const { response, json } = await withTimeout(perform(), timeoutMs, () => controller.abort());

      if (!response.ok) {
        const isColdStartGateway =
          response.status === 502 ||
          response.status === 503 ||
          response.status === 504 ||
          json?.isGatewayError === true ||
          json?.code === 'SERVER_COLD_START' ||
          json?.code === 'DATABASE_UNAVAILABLE';

        // Safe automatic single retry for idempotent GET requests on cold start / 502 / 503
        if (isColdStartGateway && method === 'GET' && !isRetry) {
          await new Promise((r) => setTimeout(r, 1500));
          return this.request<T>(method, path, body, isFormData, true);
        }

        if (
          response.status === 401
          && !isRetry
          && !path.includes('/auth/refresh')
          && !path.includes('/auth/login')
          && !path.includes('/auth/register')
          && !path.includes('/auth/logout')
          && !path.includes('/auth/forgot-password')
          && !path.includes('/auth/verify-reset-otp')
          && !path.includes('/auth/reset-password')
          && !path.includes('/auth/verify-register-email')
          && !path.includes('/auth/resend-register-otp')
          && !path.includes('/auth/google')
          && !path.includes('/auth/apple')
        ) {
          // Guests / anonymous callers hit auth-required endpoints without credentials.
          // Do not treat that as a session expiry — it would kick them to the splash screen.
          const hadAccessToken = Boolean(this.token);
          const hadRefreshToken = Boolean(await this.getRefreshToken());
          if (hadAccessToken || hadRefreshToken) {
            const refreshed = await this.tryRefresh({ clearOnFailure: true });
            if (refreshed) {
              return this.request<T>(method, path, body, isFormData, true, timeoutOverrideMs);
            }
          }
        }

        const fieldErrors = Array.isArray(json.errors)
          ? json.errors
              .map((e: any) => (e?.message ? String(e.message) : e?.field ? `${e.field} is invalid` : null))
              .filter(Boolean)
          : [];
        const message = fieldErrors.length > 0
          ? fieldErrors.join('\n')
          : (json.message || 'Request failed');
        const err = new Error(message) as any;
        err.status = response.status;
        err.data = json;
        err.errors = json.errors;
        // Structured error code from the backend (e.g. SWITCH_CONFIRMATION_REQUIRED) —
        // clients must branch on this, never on the message text.
        err.code = json.code;
        err.details = json.details;
        err.isGatewayError = isColdStartGateway;
        err.isRetryable = isColdStartGateway;
        throw err;
      }

      const durationMs = Date.now() - startedAt;
      try {
        const { reportApiCall } = require('../monitoring');
        reportApiCall({ method, path, status: response.status, durationMs });
      } catch { /* monitoring optional at bootstrap */ }

      didSettleSuccessfully = true;
      return json as StandardApiResponse<T>;
    } catch (error: any) {
      const durationMs = Date.now() - startedAt;
      const status = error?.status;
      try {
        const { reportApiCall } = require('../monitoring');
        reportApiCall({
          method,
          path,
          status,
          durationMs,
          error,
          responseBody: error?.data,
        });
      } catch { /* monitoring optional */ }

      if (error.name === 'AbortError') {
        const timeoutErr = new (Error as any)('Request timed out. Please check your connection.', { cause: error });
        timeoutErr.name = 'AbortError';
        throw timeoutErr;
      }
      throw error;
    } finally {
      // Only abort native transfer if the request failed or timed out before completing.
      // Aborting on success forcibly destroys native sockets in React Native, leading to
      // spurious 'request aborted' reverse-proxy logs.
      if (!didSettleSuccessfully) {
        controller.abort();
      }
    }
  }

  get<T>(path: string) {
    return this.request<T>('GET', path);
  }

  post<T>(path: string, body?: any) {
    return this.request<T>('POST', path, body);
  }

  patch<T>(path: string, body?: any) {
    return this.request<T>('PATCH', path, body);
  }

  delete<T>(path: string, body?: any) {
    return this.request<T>('DELETE', path, body);
  }

  upload<T>(path: string, formData: FormData) {
    return this.request<T>('POST', path, formData, true);
  }
}

export const apiClient = new ApiClient();
export type { StandardApiResponse };

/** Machine-readable error codes shared with the server (see server ApiError/ErrorCodes). */
export const ApiErrorCodes = {
  SWITCH_CONFIRMATION_REQUIRED: 'SWITCH_CONFIRMATION_REQUIRED',
  ROLE_ALREADY_EXISTS: 'ROLE_ALREADY_EXISTS',
  APPLICATION_PENDING: 'APPLICATION_PENDING',
  APPLICATION_REQUIRED: 'APPLICATION_REQUIRED',
  ROLE_NOT_APPROVED: 'ROLE_NOT_APPROVED',
  ROLE_REQUIRED: 'ROLE_REQUIRED',
  ROLE_SUSPENDED: 'ROLE_SUSPENDED',
  CITY_MISMATCH: 'CITY_MISMATCH',
} as const;

export function getApiErrorCode(err: unknown): string | undefined {
  return (err as { code?: string } | null)?.code;
}
