import { GoogleSignin } from '@react-native-google-signin/google-signin';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { UserActiveMode, UserPermission, UserProfile } from '../types';
import { DEV_FLAGS } from '../config/devFlags';
import { apiClient, authApi, type GoogleLoginInput } from './api';
import {
  ensureGoogleSignInConfigured,
} from '../config/googleAuth';
import { isGoogleSignInCancelled, mapGoogleAuthFailure } from './googleAuthErrors';
import {
  logGoogleAuthFailure,
  logGoogleAuthStage,
  type GoogleAuthStage,
} from './googleAuthDiagnostics';
import { appleAuth, generateAppleNonce } from '../config/appleAuth';
import { isAppleSignInCancelled, mapAppleAuthFailure } from './appleAuthErrors';
import { toAppleApiBody } from './appleLoginRequest';
import { forgetAppleUserId, rememberAppleUserId } from './appleCredentialState';
import { parseJsonObject } from '../utils/safeJson';
import { purgeUserLocalData } from './localStorageService';

const AUTH_SESSION_KEY = '@palsasafar_session';
const AUTH_USER_KEY = '@palsasafar_auth_user';

interface Session {
  userId: string;
  email: string;
  role: 'tourist' | 'vendor' | 'creator' | 'admin';
  expiresAt: number;
}

function defaultUserProfile(uid: string, displayName: string, email: string, role: 'tourist' | 'vendor' | 'creator' | 'admin'): UserProfile {
  return {
    uid,
    email,
    phoneNumber: '',
    displayName,
    avatarStyle: 0,
    role,
    totalPoints: 0,
    visitedSpots: [],
    currentItinerary: [],
    completedItineraryStops: [],
    completedActivities: [],
    redemptions: [],
    createdAt: Date.now(),
    lastActive: Date.now(),
  };
}

function mapApiRole(role: string): 'tourist' | 'vendor' | 'creator' | 'admin' {
  if (role === 'ADMIN') return 'admin';
  if (role === 'VENDOR') return 'vendor';
  if (role === 'CONTENT_CREATOR') return 'creator';
  return 'tourist';
}

function normalizeRoles(apiUser: any): string[] {
  const fromApproved = Array.isArray(apiUser?.approvedRoles) ? apiUser.approvedRoles : null;
  const fromRoles = Array.isArray(apiUser?.roles) ? apiUser.roles : null;
  const fromAssignments = Array.isArray(apiUser?.roleAssignments)
    ? apiUser.roleAssignments
        .filter((a: any) => a?.status === 'ACTIVE' || a?.status === 'APPROVED')
        .map((a: any) => a.role)
    : null;
  const roles: unknown[] = fromApproved || fromRoles || fromAssignments || [apiUser?.role || 'USER'];
  const normalized = [...new Set(roles.filter(Boolean).map((value) => String(value).toUpperCase()))];
  if (!normalized.includes('USER') && !normalized.includes('ADMIN')) {
    normalized.unshift('USER');
  }
  return normalized;
}

function normalizePermission(apiUser: any, roles: string[]): UserPermission {
  if (apiUser?.permission) return String(apiUser.permission) as UserPermission;
  if (roles.includes('ADMIN')) return 'ADMIN';
  if (roles.includes('VENDOR')) return 'VENDOR';
  if (roles.includes('CONTENT_CREATOR')) return 'CONTENT_CREATOR';
  return 'USER';
}

function normalizeActiveMode(apiUser: any, _permission: UserPermission, _roles: string[]): UserActiveMode {
  const explicit = String(apiUser?.activeMode || apiUser?.activeRole || '').toUpperCase();
  if (explicit === 'CREATOR' || explicit === 'CONTENT_CREATOR') return 'CONTENT_CREATOR';
  if (explicit === 'VENDOR' || explicit === 'ADMIN' || explicit === 'USER') return explicit as UserActiveMode;
  // Legacy sessions: never infer creator/vendor shell from permission alone
  return 'USER';
}

function mapCreatorProfile(raw: any): UserProfile['creatorProfile'] | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  return {
    id: raw.id,
    username: raw.username,
    fullName: raw.fullName ?? null,
    bio: raw.bio || undefined,
    travelCategories: raw.travelCategories || [],
    instagramUrl: raw.instagramUrl ?? null,
    youtubeUrl: raw.youtubeUrl ?? null,
    sampleReelUrl: raw.sampleReelUrl ?? null,
    applicationReason: raw.applicationReason ?? null,
    rejectionReason: raw.rejectionReason ?? null,
    status: raw.status || 'PENDING',
    followerCount: raw.followerCount || 0,
    totalViews: raw.totalViews || 0,
    verified: !!raw.verified,
  };
}

function buildProfileFromApiUser(apiUser: any): UserProfile {
  let visitedSpots: string[] = [];
  if (Array.isArray(apiUser?.checkIns)) {
    visitedSpots = apiUser.checkIns.map((c: any) => c.placeId).filter(Boolean);
  }
  const roles = normalizeRoles(apiUser);
  const permission = normalizePermission(apiUser, roles);
  const activeMode = normalizeActiveMode(apiUser, permission, roles);
  const role = mapApiRole(activeMode);
  return {
    ...defaultUserProfile(apiUser.id, apiUser.name, apiUser.email, role),
    visitedSpots,
    reviewsCount: apiUser?._count?.reviews || 0,
    bio: apiUser?.bio || undefined,
    avatar: apiUser?.avatar || undefined,
    avatarStyle: apiUser?.avatarStyle ?? 0,
    interests: apiUser?.interests || [],
    roles,
    permission,
    activeMode,
    // Temporary compatibility for unconverted screens and persisted sessions.
    activeRole: activeMode,
    creatorProfile: mapCreatorProfile(apiUser?.creatorProfile),
    vendor: apiUser?.vendor
      ? {
          id: apiUser.vendor.id,
          businessName: apiUser.vendor.businessName,
          status: apiUser.vendor.status,
          vendorCode: apiUser.vendor.vendorCode || undefined,
        }
      : undefined,
  };
}

export async function persistAuthUser(profile: UserProfile, sessionRole?: Session['role']): Promise<void> {
  const session: Session = {
    userId: profile.uid,
    email: profile.email || '',
    role: sessionRole || profile.role,
    expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
  };
  await AsyncStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session));
  await AsyncStorage.setItem(AUTH_USER_KEY, JSON.stringify(profile));
}

export async function login(
  email: string,
  password: string
): Promise<{ user: UserProfile; session: Session } | null> {
  if (!DEV_FLAGS.USE_SERVER_API) {
    throw new Error('Server API is required. Set USE_SERVER_API=true in devFlags.');
  }

  try {
    const result = await authApi.login({ email, password });
    await apiClient.setToken(result.accessToken);

    const profile = buildProfileFromApiUser(result.user);
    await persistAuthUser(profile);
    return { user: profile, session: {
      userId: profile.uid,
      email: result.user.email,
      role: profile.role,
      expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
    }};
  } catch (e: any) {
    // Server returns 401 + EMAIL_NOT_VERIFIED so unverified accounts can resume OTP
    // without treating the login as a wrong password.
    if (e.status === 401 && (e.code === 'EMAIL_NOT_VERIFIED' || e.details?.requiresEmailVerification)) {
      throw e;
    }
    if (e.status === 401) return null;
    if (e.status === 403 && (e.code === 'EMAIL_NOT_VERIFIED' || e.details?.requiresEmailVerification)) {
      throw e;
    }
    const msg = e?.message || '';
    if (e.status === 429 || msg.toLowerCase().includes('too many login')) {
      const rateLimitError = new Error('Please try again in a moment.') as Error & { status: number };
      rateLimitError.status = 429;
      throw rateLimitError;
    }
    if (e.name === 'AbortError' || msg.includes('timed out') || msg.includes('Network request failed')) {
      const networkError = new Error('Cannot reach the server. Make sure the API is running and your device can connect to it.') as Error & { cause?: unknown };
      networkError.cause = e;
      throw networkError;
    }
    throw e;
  }
}

export interface LegalMeta {
  termsVersion: number;
  privacyVersion: number;
  platform: 'ios' | 'android' | 'web';
}

/**
 * Phase 1 of Google Sign-In:
 * - Initiates Google OAuth (shows the Google account picker)
 * - Sends idToken to backend
 * - Returns full session for EXISTING accounts (no legal gate)
 * - Returns { requiresLegalAcceptance: true, idToken } for BRAND-NEW accounts
 * - Returns null if user cancelled Google sign-in
 */
export async function googleLogin(
  legalMeta?: LegalMeta,
): Promise<
  | { user: UserProfile; session: Session }
  | { requiresLegalAcceptance: true; pendingIdToken: string }
  | null
> {
  if (!DEV_FLAGS.USE_SERVER_API) {
    throw new Error('Server API is required. Set USE_SERVER_API=true in devFlags.');
  }

  let stage: GoogleAuthStage = 'configure';
  try {
    logGoogleAuthStage('configure');
    ensureGoogleSignInConfigured();
    stage = 'play-services';
    try {
      logGoogleAuthStage('play-services');
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    } catch (playError) {
      throw mapGoogleAuthFailure(playError);
    }

    stage = 'sign-in';
    logGoogleAuthStage('sign-in');
    const response = await GoogleSignin.signIn();
    if (!response || response.type !== 'success') {
      return null;
    }
    const idToken = response.data?.idToken;
    stage = 'id-token';
    // Only the presence of a token is logged, never the token itself.
    logGoogleAuthStage('id-token', { hasIdToken: Boolean(idToken) });
    if (!idToken) {
      const missing = new Error(
        'Google Sign-In did not return an ID token. Check that the web client ID is configured.',
      ) as Error & { status?: number };
      missing.status = 500;
      throw missing;
    }

    // Backend call — if legalMeta was pre-accepted on Signup screen, send it directly
    stage = 'backend-auth';
    logGoogleAuthStage('backend-auth');
    const apiInput: GoogleLoginInput = { idToken };
    if (legalMeta) {
      apiInput.termsAccepted = true;
      apiInput.privacyAccepted = true;
      apiInput.termsVersion = legalMeta.termsVersion;
      apiInput.privacyVersion = legalMeta.privacyVersion;
      apiInput.platform = legalMeta.platform;
    }
    const result = await authApi.googleLogin(apiInput);

    // New account: return signal + idToken for Phase 2
    if ('requiresLegalAcceptance' in result) {
      return { requiresLegalAcceptance: true, pendingIdToken: idToken };
    }

    // Existing user or direct registration: full session
    const userCandidate = (result as any)?.user;
    const userId = userCandidate?.id || userCandidate?.userId || userCandidate?.uid;
    if (!result?.accessToken || !userId) {
      throw new Error('Google Sign-In returned an incomplete session. Please try again.');
    }

    stage = 'session';
    let profile: UserProfile;
    try {
      profile = buildProfileFromApiUser(userCandidate);
      await persistAuthUser(profile);
    } catch {
      await apiClient.setToken(null);
      throw new Error('Google Sign-In returned an incomplete session. Please try again.');
    }
    logGoogleAuthStage('session', { hasUser: Boolean(profile.uid), role: profile.role });
    return {
      user: profile,
      session: {
        userId: profile.uid,
        email: userCandidate.email,
        role: profile.role,
        expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
      },
    };
  } catch (e: unknown) {
    if (isGoogleSignInCancelled(e)) {
      logGoogleAuthStage('cancelled');
      return null;
    }
    logGoogleAuthFailure(stage, e);
    throw mapGoogleAuthFailure(e);
  }
}

/**
 * Phase 2 of Google Sign-In — called after user has accepted legal docs in the modal.
 * Does NOT re-open the Google account picker (idToken was captured in Phase 1).
 */
export async function finalizeGoogleLogin(
  idToken: string,
  legalMeta: LegalMeta,
): Promise<{ user: UserProfile; session: Session } | null> {
  if (!DEV_FLAGS.USE_SERVER_API) {
    throw new Error('Server API is required. Set USE_SERVER_API=true in devFlags.');
  }

  try {
    const result = await authApi.googleLogin({
      idToken,
      termsAccepted: true,
      privacyAccepted: true,
      termsVersion: legalMeta.termsVersion,
      privacyVersion: legalMeta.privacyVersion,
      platform: legalMeta.platform,
    });

    if ('requiresLegalAcceptance' in result) {
      // Should not happen — means server still rejected the acceptance
      throw new Error('Legal acceptance was not recorded. Please reload and try again.');
    }

    const userCandidate = (result as any)?.user;
    const userId = userCandidate?.id || userCandidate?.userId || userCandidate?.uid;
    if (!result?.accessToken || !userId) {
      throw new Error('Google Sign-In returned an incomplete session. Please try again.');
    }

    const profile = buildProfileFromApiUser(userCandidate);
    await persistAuthUser(profile);
    return {
      user: profile,
      session: {
        userId: profile.uid,
        email: userCandidate.email,
        role: profile.role,
        expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
      },
    };
  } catch (e: unknown) {
    if (isGoogleSignInCancelled(e)) return null;
    throw mapGoogleAuthFailure(e);
  }
}

export async function signup(
  name: string,
  email: string,
  password: string,
  legalMeta: LegalMeta,
): Promise<
  | { requiresEmailVerification: true; email: string; name: string }
  | { requiresEmailVerification: false; user: UserProfile; session: Session }
  | null
> {
  if (!DEV_FLAGS.USE_SERVER_API) {
    throw new Error('Server API is required. Set USE_SERVER_API=true in devFlags.');
  }

  try {
    const result = await authApi.register({
      name,
      email,
      password,
      termsAccepted: true,
      privacyAccepted: true,
      termsVersion: legalMeta.termsVersion,
      privacyVersion: legalMeta.privacyVersion,
      platform: legalMeta.platform,
    });
    if (result.requiresEmailVerification) {
      return {
        requiresEmailVerification: true,
        email: result.email,
        name: result.name,
      };
    }

    const sessionPayload = result.session;
    const profile = buildProfileFromApiUser({ ...sessionPayload.user, name, email });
    const role = profile.role;
    const session: Session = {
      userId: profile.uid,
      email,
      role,
      expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
    };
    await AsyncStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session));
    await AsyncStorage.setItem(AUTH_USER_KEY, JSON.stringify(profile));
    return { requiresEmailVerification: false, user: profile, session };
  } catch (e: any) {
    if (e.status === 409) return null;
    throw e;
  }
}


export async function verifyRegisterEmail(
  email: string,
  token: string,
): Promise<{ user: UserProfile; session: Session } | null> {
  try {
    const result = await authApi.verifyRegisterEmail(email, token);
    const profile = buildProfileFromApiUser(result.user);
    await persistAuthUser(profile);
    return {
      user: profile,
      session: {
        userId: profile.uid,
        email: result.user.email,
        role: profile.role,
        expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
      },
    };
  } catch (e: any) {
    if (e.status === 400 || e.status === 401) return null;
    throw e;
  }
}

export async function resendRegisterOtp(email: string): Promise<boolean> {
  await authApi.resendRegisterOtp(email);
  return true;
}

export type PendingAppleAuthorization = {
  identityToken: string;
  nonce: string;
  appleUserId?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  emailVerificationCode?: string;
};

export type AppleLoginClientResult =
  | { user: UserProfile; session: Session }
  | { requiresLegalAcceptance: true; pendingAppleAuthorization: PendingAppleAuthorization }
  | { requiresEmailCompletion: true; pendingAppleAuthorization: PendingAppleAuthorization }
  | { requiresEmailVerification: true; email: string; pendingAppleAuthorization: PendingAppleAuthorization };

async function settleAppleApiResult(
  result: Awaited<ReturnType<typeof authApi.appleLogin>>,
  pending: PendingAppleAuthorization,
): Promise<AppleLoginClientResult> {
  if ('requiresEmailCompletion' in result && result.requiresEmailCompletion) {
    return { requiresEmailCompletion: true, pendingAppleAuthorization: pending };
  }
  if ('requiresEmailVerification' in result && result.requiresEmailVerification) {
    return {
      requiresEmailVerification: true,
      email: result.email,
      pendingAppleAuthorization: { ...pending, email: result.email },
    };
  }
  if ('requiresLegalAcceptance' in result && result.requiresLegalAcceptance) {
    return { requiresLegalAcceptance: true, pendingAppleAuthorization: pending };
  }
  if (!('accessToken' in result) || !result.accessToken || !result.user?.id) {
    throw new Error('Apple Sign-In returned an incomplete session. Please try again.');
  }

  const profile = buildProfileFromApiUser(result.user);
  try {
    await persistAuthUser(profile);
    await rememberAppleUserId(pending.appleUserId);
  } catch {
    await apiClient.setToken(null);
    throw new Error('Apple Sign-In returned an incomplete session. Please try again.');
  }
  return {
    user: profile,
    session: {
      userId: profile.uid,
      email: result.user.email,
      role: profile.role,
      expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
    },
  };
}

export async function appleLogin(): Promise<AppleLoginClientResult | null> {
  if (!DEV_FLAGS.USE_SERVER_API) {
    throw new Error('Server API is required. Set USE_SERVER_API=true in devFlags.');
  }

  try {
    const nonce = generateAppleNonce();
    const response = await appleAuth.performRequest({
      requestedScopes: [appleAuth.Scope.EMAIL, appleAuth.Scope.FULL_NAME],
      requestedOperation: appleAuth.Operation.LOGIN,
      nonce,
    });
    if (!response) return null;

    if (!response.identityToken) {
      const missingToken = new Error('Apple did not return an identity token. Please try again.') as Error & {
        status?: number;
      };
      missingToken.status = 502;
      throw missingToken;
    }

    const appleUserId = typeof response.user === 'string' ? response.user : undefined;
    const pendingAppleAuthorization: PendingAppleAuthorization = {
      identityToken: response.identityToken,
      nonce: response.nonce || nonce,
      ...(appleUserId ? { appleUserId } : {}),
      ...(response.fullName?.givenName ? { firstName: response.fullName.givenName } : {}),
      ...(response.fullName?.familyName ? { lastName: response.fullName.familyName } : {}),
    };

    const result = await authApi.appleLogin(toAppleApiBody(pendingAppleAuthorization));
    return settleAppleApiResult(result, pendingAppleAuthorization);
  } catch (error: unknown) {
    if (isAppleSignInCancelled(error)) return null;
    throw mapAppleAuthFailure(error);
  }
}

export async function submitAppleEmailCompletion(
  authorization: PendingAppleAuthorization,
  input: { email: string; emailVerificationCode?: string },
): Promise<AppleLoginClientResult> {
  if (!DEV_FLAGS.USE_SERVER_API) {
    throw new Error('Server API is required. Set USE_SERVER_API=true in devFlags.');
  }

  const pending: PendingAppleAuthorization = {
    ...authorization,
    email: input.email.trim(),
  };
  if (input.emailVerificationCode) {
    pending.emailVerificationCode = input.emailVerificationCode.trim();
  } else {
    delete pending.emailVerificationCode;
  }
  try {
    const result = await authApi.appleLogin(toAppleApiBody(pending));
    return settleAppleApiResult(result, pending);
  } catch (error: unknown) {
    throw mapAppleAuthFailure(error);
  }
}

export async function finalizeAppleLogin(
  authorization: PendingAppleAuthorization,
  legalMeta: LegalMeta,
): Promise<{ user: UserProfile; session: Session } | null> {
  if (!DEV_FLAGS.USE_SERVER_API) {
    throw new Error('Server API is required. Set USE_SERVER_API=true in devFlags.');
  }

  try {
    const result = await authApi.appleLogin(toAppleApiBody(authorization, {
      termsAccepted: true,
      privacyAccepted: true,
      termsVersion: legalMeta.termsVersion,
      privacyVersion: legalMeta.privacyVersion,
      platform: legalMeta.platform,
    }));
    const settled = await settleAppleApiResult(result, authorization);
    if (!('user' in settled)) {
      throw new Error('Legal acceptance was not recorded. Please reload and try again.');
    }
    return settled;
  } catch (error: unknown) {
    if (isAppleSignInCancelled(error)) return null;
    throw mapAppleAuthFailure(error);
  }
}

export async function logout(): Promise<void> {
  try {
    await GoogleSignin.signOut();
  } catch {
    // Native Google session may already be cleared or unavailable.
  }
  try {
    await authApi.logout();
  } catch {
    // Always clear local session even if the API logout fails.
  }
  await forgetAppleUserId();
  await clearAuthSessionStorage();
}

/** Wipe persisted tokens, cached user identity, and per-user local data on expiry/sign-out. */
export async function clearAuthSessionStorage(): Promise<void> {
  await apiClient.setToken(null);
  if (typeof apiClient.setRefreshToken === 'function') {
    await apiClient.setRefreshToken(null);
  }
  if (typeof (apiClient as any).destroy === 'function') {
    await apiClient.destroy();
  }
  await AsyncStorage.multiRemove([AUTH_SESSION_KEY, AUTH_USER_KEY]);
  await purgeUserLocalData();
}

export async function restoreSession(): Promise<UserProfile | null> {
  try {
    await apiClient.init();
    const token = apiClient.getToken();
    if (!token) {
      return null;
    }
    try {
      // Force JWT role refresh so post-approval UserRole matches the access token.
      const refreshed = await apiClient.forceRefreshAccessToken();
      if (refreshed) {
        const resultUser = await authApi.getProfile();
        const profile = buildProfileFromApiUser(resultUser);
        await persistAuthUser(profile);
        return profile;
      }
      // Refresh could not complete (missing/network/transient). Keep the
      // persisted session and use the last-known profile. Do NOT call
      // getProfile() here — it would 401 with the stale token and trip the
      // in-flight refresh path, destroying the session on a mere network blip.
      return await cachedSessionProfile();
    } catch (err: any) {
      // Only treat a definitive server rejection as an expired session. A
      // transient network blip must NOT destroy a still-valid session on boot —
      // otherwise a cold Render start or brief offline window logs the user out
      // permanently instead of restoring it on the next successful launch.
      const status = err?.status;
      const isDefinitiveRejection = status === 401 || status === 403 || status === 406;
      if (isDefinitiveRejection) {
        await clearAuthSessionStorage();
        return null;
      }
      // Transient network/server failure: keep the persisted session and fall
      // back to the last-known profile so the user stays signed in across
      // restarts even when the backend is briefly unreachable at boot.
      return await cachedSessionProfile();
    }
  } catch (err) {
    return null;
  }
}

/** Last-known profile for a stored session, when the backend is briefly unreachable at boot. */
async function cachedSessionProfile(): Promise<UserProfile | null> {
  try {
    const cachedRaw = await AsyncStorage.getItem(AUTH_USER_KEY);
    if (!cachedRaw) return null;
    const cached = parseJsonObject(cachedRaw) as UserProfile | null;
    if (cached && cached.uid && cached.uid !== 'guest-user') {
      return cached;
    }
  } catch {
  }
  return null;
}

export async function forgotPassword(email: string): Promise<boolean> {
  try {
    await authApi.forgotPassword(email);
    // Backend always soft-succeeds for unknown emails (anti-enumeration).
    return true;
  } catch (err) {
    // Network / server failure — not "account missing".
    throw err instanceof Error ? err : new Error('Unable to send verification code. Please try again.');
  }
}

export async function verifyResetOtp(email: string, token: string): Promise<string | null> {
  try {
    const data = await authApi.verifyResetOtp(email, token);
    return data?.resetSessionToken ?? null;
  } catch (err) {
    return null;
  }
}

export async function resetPassword(input: { email: string; token: string; passwordStr: string }): Promise<boolean> {
  try {
    await authApi.resetPassword({
      email: input.email,
      token: input.token,
      password: input.passwordStr,
    });
    return true;
  } catch (err) {
    return false;
  }
}

export async function updateUserProfile(uid: string, updates: Partial<UserProfile>): Promise<void> {
  if (DEV_FLAGS.USE_SERVER_API && uid !== 'guest-user') {
    const serverUpdates: Record<string, unknown> = {};
    if (updates.displayName !== undefined) serverUpdates.name = updates.displayName;
    if (updates.bio !== undefined) serverUpdates.bio = updates.bio;
    if (updates.interests !== undefined) serverUpdates.interests = updates.interests;
    if (updates.travelInterests !== undefined) serverUpdates.interests = updates.travelInterests;
    if (updates.avatarStyle !== undefined) serverUpdates.avatarStyle = updates.avatarStyle;
    if (updates.avatar !== undefined) serverUpdates.avatar = updates.avatar;

    await authApi.updateProfile(serverUpdates);
  }

  const userRaw = await AsyncStorage.getItem(AUTH_USER_KEY);
  if (userRaw) {
    let existing: Record<string, unknown> = {};
    try {
      const parsed = parseJsonObject(userRaw);
      if (parsed) existing = parsed;
    } catch {
      existing = {};
    }
    await AsyncStorage.setItem(AUTH_USER_KEY, JSON.stringify({ ...existing, ...updates }));
  }
}

export async function setActiveMode(activeMode: UserActiveMode): Promise<UserProfile> {
  // Server JWT + roles are authoritative. Never persist a local-only mode/role.
  const apiUser = await authApi.setActiveMode(activeMode);
  const raw = await AsyncStorage.getItem(AUTH_USER_KEY);
  let existing: Partial<UserProfile> = {};
  if (raw) {
    try {
      const parsed = parseJsonObject(raw);
      if (parsed) existing = parsed as Partial<UserProfile>;
    } catch {
      existing = {};
    }
  }
  const profile = buildProfileFromApiUser({ ...apiUser, activeMode });
  const merged: UserProfile = {
    ...existing,
    ...profile,
    creatorProfile: profile.creatorProfile ?? existing.creatorProfile,
    vendor: profile.vendor ?? existing.vendor,
    activeMode: (profile.activeMode || activeMode) as UserActiveMode,
    activeRole: (profile.activeMode || activeMode) as UserActiveMode,
    roles: profile.roles?.length ? profile.roles : existing.roles,
  };
  await persistAuthUser(merged);
  return merged;
}

/**
 * Re-issue access token (roles refreshed from DB) + reload profile.
 * Call after specialty approval so JWT matches server UserRole assignments.
 */
export async function refreshSessionRoles(): Promise<UserProfile | null> {
  try {
    await apiClient.init();
    const ok = await apiClient.forceRefreshAccessToken();
    if (!ok) return null;
    const resultUser = await authApi.getProfile();
    const profile = buildProfileFromApiUser(resultUser);
    await persistAuthUser(profile);
    return profile;
  } catch (err) {
    return null;
  }
}

/** Temporary mobile compatibility alias. */
export const setActiveRole = setActiveMode;

export function convertToUserProfile(data: { uid: string; displayName?: string; email?: string; role?: string }): UserProfile {
  return defaultUserProfile(data.uid, data.displayName || 'User', data.email || '', (data.role as any) || 'tourist');
}