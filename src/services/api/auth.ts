import { apiClient } from './client';
import { API_CONFIG } from '../../config/api';
import type { UserActiveMode, UserPermission } from '../../types';
import { classifyAppleServerPayload } from '../appleLoginRequest';

export interface LoginResponse {
  user: {
    id: string;
    email: string;
    name: string;
    role?: 'USER' | 'ADMIN' | 'VENDOR' | 'CONTENT_CREATOR';
    roles?: string[];
    permission?: UserPermission;
    activeMode?: UserActiveMode;
    activeRole?: string;
    createdAt: string;
    checkIns?: { placeId: string }[];
  };
  accessToken: string;
  refreshToken: string;
}

export interface ActiveModeResponse {
  user: LoginResponse['user'];
  accessToken: string;
}

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
  /** Must be true — enforced by backend. Frontend disables Create Account until checked. */
  termsAccepted: true;
  /** Must be true — enforced by backend. Frontend disables Create Account until checked. */
  privacyAccepted: true;
  /** Current published version number of the Terms & Conditions document. */
  termsVersion: number;
  /** Current published version number of the Privacy Policy document. */
  privacyVersion: number;
  /** Platform origin for audit trail. */
  platform?: 'ios' | 'android' | 'web';
}

export interface GoogleLoginInput {
  idToken: string;
  termsAccepted?: boolean;
  privacyAccepted?: boolean;
  termsVersion?: number;
  privacyVersion?: number;
  platform?: 'ios' | 'android' | 'web';
}

export interface AppleLoginInput {
  identityToken: string;
  nonce: string;
  firstName?: string;
  lastName?: string;
  /** Mailbox to complete a new Apple account. Not proof of Apple identity. */
  email?: string;
  emailVerificationCode?: string;
  termsAccepted?: boolean;
  privacyAccepted?: boolean;
  termsVersion?: number;
  privacyVersion?: number;
  platform?: 'ios' | 'android' | 'web';
}

export interface AppleLoginRequiresLegal {
  requiresLegalAcceptance: true;
}

export interface AppleLoginRequiresEmailCompletion {
  requiresEmailCompletion: true;
}

export interface AppleLoginRequiresEmailVerification {
  requiresEmailVerification: true;
  email: string;
}

export type AppleLoginResult =
  | LoginResponse
  | AppleLoginRequiresLegal
  | AppleLoginRequiresEmailCompletion
  | AppleLoginRequiresEmailVerification;

/** Returned by Phase 1 of Google login when a brand-new account needs legal acceptance. */
export interface GoogleLoginRequiresLegal {
  requiresLegalAcceptance: true;
}

export interface RegisterPendingResponse {
  requiresEmailVerification: true;
  email: string;
  name: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

function unwrapAuthPayload<T = any>(res: any): T {
  if (!res || typeof res !== 'object') return res as T;
  let candidate = res.data !== undefined ? res.data : res;
  if (
    candidate &&
    typeof candidate === 'object' &&
    candidate.data !== undefined &&
    !candidate.accessToken &&
    !candidate.token &&
    !candidate.requiresLegalAcceptance &&
    !candidate.requiresEmailVerification &&
    !candidate.requiresEmailCompletion
  ) {
    candidate = candidate.data;
  }
  return candidate as T;
}

export const authApi = {
  async register(input: RegisterInput) {
    // Pass the complete payload including legal acceptance fields — backend validates all fields
    const payload = {
      name: input.name,
      email: input.email,
      password: input.password,
      termsAccepted: input.termsAccepted,
      privacyAccepted: input.privacyAccepted,
      termsVersion: input.termsVersion,
      privacyVersion: input.privacyVersion,
      platform: input.platform,
    };
    const path = API_CONFIG.endpoints.auth.register;
    const url = `${API_CONFIG.baseUrl}${path}`;

    try {
      const res = await apiClient.post<RegisterPendingResponse | LoginResponse>(path, payload);

      const data = unwrapAuthPayload<any>(res);
      if (data?.requiresEmailVerification) {
        return {
          requiresEmailVerification: true as const,
          email: data.email,
          name: data.name,
        };
      }

      // Legacy: immediate session (should not happen for new register flow)
      const accessToken = data?.accessToken || data?.token;
      if (accessToken) {
        await apiClient.setToken(accessToken);
        const refreshToken = data?.refreshToken || data?.refresh_token;
        if (refreshToken) await apiClient.setRefreshToken(refreshToken);
        return {
          requiresEmailVerification: false as const,
          session: { ...(typeof data === 'object' ? data : {}), accessToken, refreshToken } as LoginResponse,
        };
      }

      throw new Error('Unexpected registration response.');
    } catch (err: any) {
      const status = err?.status;
      if (status === 404) {
        const notFound = new Error(
          `Not Found — registration endpoint missing: POST ${url}`,
        ) as Error & { status?: number; data?: unknown; url?: string };
        notFound.status = 404;
        notFound.data = err?.data;
        notFound.url = url;
        throw notFound;
      }
      throw err;
    }
  },

  async verifyRegisterEmail(email: string, token: string) {
    const res = await apiClient.post<LoginResponse>(
      API_CONFIG.endpoints.auth.verifyRegisterEmail,
      { email, token },
    );
    const data = unwrapAuthPayload<any>(res);
    const accessToken = data?.accessToken || data?.token;
    if (!accessToken) {
      throw new Error('Verification succeeded but no access token was returned.');
    }
    const refreshToken = data?.refreshToken || data?.refresh_token || '';
    const loginData: LoginResponse = {
      ...(typeof data === 'object' ? data : {}),
      accessToken,
      refreshToken,
    };
    await apiClient.setToken(accessToken);
    if (refreshToken) await apiClient.setRefreshToken(refreshToken);
    return loginData;
  },

  async resendRegisterOtp(email: string) {
    const res = await apiClient.post<any>(API_CONFIG.endpoints.auth.resendRegisterOtp, { email });
    return unwrapAuthPayload(res);
  },

  async login(input: LoginInput) {
    const res = await apiClient.post<LoginResponse>(
      API_CONFIG.endpoints.auth.login,
      input,
    );
    const data = unwrapAuthPayload<any>(res);
    const accessToken = data?.accessToken || data?.token;
    if (!accessToken) {
      throw new Error('Login succeeded but no access token was returned. Please try again.');
    }
    const refreshToken = data?.refreshToken || data?.refresh_token || '';
    const loginData: LoginResponse = {
      ...(typeof data === 'object' ? data : {}),
      accessToken,
      refreshToken,
    };
    await apiClient.setToken(accessToken);
    if (refreshToken) {
      await apiClient.setRefreshToken(refreshToken);
    }
    return loginData;
  },

  /**
   * Two-phase Google Sign-In:
   *   Phase 1 (input has only idToken) → backend returns { requiresLegalAcceptance: true } for new accounts.
   *   Phase 2 (input has idToken + acceptance) → backend creates account + returns session tokens.
   *   Existing users: always returns session tokens directly (no acceptance needed).
   */
  async googleLogin(input: GoogleLoginInput): Promise<LoginResponse | GoogleLoginRequiresLegal> {
    const res = await apiClient.post<LoginResponse | GoogleLoginRequiresLegal>(
      API_CONFIG.endpoints.auth.google,
      input,
    );
    const data = unwrapAuthPayload<any>(res);

    // Phase 1: new account needs legal acceptance — return the signal to the caller
    const requiresLegal =
      (data && typeof data === 'object' && ('requiresLegalAcceptance' in data && data.requiresLegalAcceptance)) ||
      (res && typeof res === 'object' && ('requiresLegalAcceptance' in res && (res as any).requiresLegalAcceptance));

    if (requiresLegal) {
      return { requiresLegalAcceptance: true };
    }

    const accessToken = data?.accessToken || data?.token || (res as any)?.accessToken || (res as any)?.token;
    if (!accessToken) {
      throw new Error('Google Login succeeded but no access token was returned.');
    }
    const refreshToken =
      data?.refreshToken || data?.refresh_token || (res as any)?.refreshToken || (res as any)?.refresh_token || '';
    const loginData: LoginResponse = {
      ...(typeof data === 'object' ? data : {}),
      accessToken,
      refreshToken,
    };
    await apiClient.setToken(accessToken);
    if (refreshToken) {
      await apiClient.setRefreshToken(refreshToken);
    }
    return loginData;
  },

  async appleLogin(input: AppleLoginInput): Promise<AppleLoginResult> {
    const res = await apiClient.post<AppleLoginResult>(
      API_CONFIG.endpoints.auth.apple,
      input,
    );
    const payload = unwrapAuthPayload<any>(res);
    const outcome = classifyAppleServerPayload(payload);

    if (outcome.type === 'email_completion') {
      return { requiresEmailCompletion: true };
    }
    if (outcome.type === 'email_verification') {
      return { requiresEmailVerification: true, email: outcome.email };
    }
    if (outcome.type === 'legal') {
      return { requiresLegalAcceptance: true };
    }

    const accessToken = payload?.accessToken || payload?.token || (res as any)?.accessToken || (res as any)?.token;
    if (!accessToken) {
      throw new Error('Apple Login succeeded but no access token was returned.');
    }
    const refreshToken =
      payload?.refreshToken || payload?.refresh_token || (res as any)?.refreshToken || (res as any)?.refresh_token || '';
    const loginData: LoginResponse = {
      ...(typeof payload === 'object' ? payload : {}),
      accessToken,
      refreshToken,
    };
    await apiClient.setToken(accessToken);
    if (refreshToken) {
      await apiClient.setRefreshToken(refreshToken);
    }
    return loginData;
  },

  async getProfile() {
    const res = await apiClient.get<LoginResponse['user']>(
      API_CONFIG.endpoints.auth.me,
    );
    return res.data;
  },

  async logout() {
    const refreshToken = await apiClient.getRefreshToken();
    try {
      if (refreshToken) {
        await apiClient.post(API_CONFIG.endpoints.auth.logout, { refreshToken });
      }
    } catch (err) {
    }
    await apiClient.setToken(null);
    await apiClient.setRefreshToken(null);
  },

  async forgotPassword(email: string) {
    const res = await apiClient.post<any>('/auth/forgot-password', { email });
    return res.data;
  },

  async verifyResetOtp(email: string, token: string) {
    const res = await apiClient.post<any>('/auth/verify-reset-otp', { email, token });
    return res.data;
  },

  async resetPassword(input: ResetPasswordInput) {
    const res = await apiClient.post<any>('/auth/reset-password', input);
    return res.data;
  },

  async updateProfile(data: any) {
    const res = await apiClient.patch<any>('/auth/profile', data);
    return res.data;
  },

  async changePassword(input: { currentPassword: string; newPassword: string }) {
    const res = await apiClient.patch<any>('/auth/password', input);
    return res.data;
  },

  async getDeletionInfo() {
    const res = await apiClient.get<AccountDeletionInfo>('/auth/account/deletion-info');
    return res.data;
  },

  async deleteAccount(input: { password?: string; confirmDeletion: true; reason?: string; otp?: string }) {
    const res = await apiClient.delete<any>('/auth/account', input);
    await apiClient.setToken(null);
    await apiClient.setRefreshToken(null);
    return res.data;
  },

  async requestAccountDeletionCode() {
    const res = await apiClient.post<any>('/auth/account/deletion-code', {});
    return res.data;
  },

  async setActiveMode(activeMode: UserActiveMode) {
    const attempts: Array<{ path: string; body: Record<string, string> }> = [
      { path: API_CONFIG.endpoints.auth.activeMode, body: { activeMode } },
      { path: API_CONFIG.endpoints.auth.activeRole, body: { activeRole: activeMode } },
      { path: API_CONFIG.endpoints.auth.activeRole, body: { activeMode } },
    ];

    let lastError: any;
    for (const attempt of attempts) {
      try {
        const res = await apiClient.patch<ActiveModeResponse>(attempt.path, attempt.body);
        const data = res.data;
        if (!data?.user || !data?.accessToken) {
          throw new Error('Profile switched but the server returned an incomplete session.');
        }
        await apiClient.setToken(data.accessToken);
        return data.user;
      } catch (err: any) {
        lastError = err;
        const status = err?.status;
        const msg = String(err?.message || '').toLowerCase();
        const missingRoute =
          status === 404 ||
          msg.includes('route not found') ||
          msg.includes('cannot find') ||
          msg.includes('not found');
        if (!missingRoute) throw err;
      }
    }

    // Server is source of truth — never invent a local mode-switch success.
    throw lastError || new Error('Could not switch profile.');
  },

  /** Temporary mobile compatibility alias. */
  async setActiveRole(activeRole: UserActiveMode) {
    return this.setActiveMode(activeRole);
  },
};

export interface ResetPasswordInput {
  email: string;
  token: string;
  password: string;
}

export interface AccountDeletionInfo {
  hasPassword?: boolean;
  palPoints: number;
  pendingRedemptions: number;
  vendor: { id: string; status: string; businessName: string } | null;
  creator: { id: string; status: string; username: string } | null;
  canSelfDelete: boolean;
}
