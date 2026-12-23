import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { Alert, AppState, Platform, type AppStateStatus } from 'react-native';
import { UserActiveMode, UserProfile } from '../types';
import { loadUserProgress, saveUserProgress } from '../services/localStorageService';
import {
  login, signup, logout, restoreSession, forgotPassword, setActiveMode as persistActiveMode,
  refreshSessionRoles, verifyRegisterEmail, resendRegisterOtp, googleLogin, finalizeGoogleLogin,
  appleLogin, finalizeAppleLogin, submitAppleEmailCompletion, clearAuthSessionStorage,
  type LegalMeta, type PendingAppleAuthorization, type AppleLoginClientResult,
} from '../services/authService';
import { notificationService } from '../services/notificationService';
import { apiClient } from '../services/api/client';
import { legalApi, type LegalCurrentVersions } from '../services/api/legal';
import { clearMonitoringUser, setMonitoringUser, trackAuthEvent, trackRoleSwitch } from '../services/monitoring';
import { LogoutModal } from '../components/ui/LogoutModal';
import { LegalAcceptanceModal } from '../components/auth/LegalAcceptanceModal';
import { AppleEmailCompletionModal } from '../components/auth/AppleEmailCompletionModal';
import { clearAppCaches } from '../features/settings/utils/storageManager';
import { applyWalletPalPoints } from '../utils/syncPalPoints';
import { attemptDailyOpenReward } from '../services/dailyOpenReward';
import { canUseSignInWithApple } from '../config/appleAuth';
import {
  checkAppleCredentialState,
  isAppleAccessRevoked,
  isAppleIdentityTransferred,
  observeAppleCredentialRevocation,
} from '../services/appleCredentialState';

interface UserContextType {
  user: UserProfile;
  isAuthenticated: boolean;
  isGuest: boolean;
  /** True only while restoring session on app boot — blocks the root navigator. */
  isInitializing: boolean;
  /** True while a login/signup request is in flight — for button spinners only. */
  authLoading: boolean;
  isStorageLoaded: boolean;
  isLoggingOut: boolean;
  setUser: React.Dispatch<React.SetStateAction<UserProfile>>;
  setIsAuthenticated: React.Dispatch<React.SetStateAction<boolean>>;
  onGoogleLogin: (legalMeta?: LegalMeta) => Promise<boolean>;
  onAppleLogin: () => Promise<boolean>;
  onLogin: (
    email: string,
    password: string,
  ) => Promise<true | false | { requiresEmailVerification: true; email: string }>;
  /** Returns email when verification is required; true when signed in; false on conflict. */
  onSignup: (
    name: string,
    email: string,
    password: string,
    legalMeta: LegalMeta,
  ) => Promise<true | false | { requiresEmailVerification: true; email: string }>;
  onVerifyRegisterEmail: (email: string, code: string) => Promise<boolean>;
  onResendRegisterOtp: (email: string) => Promise<void>;
  onLogout: () => Promise<void>;
  confirmLogout: () => void;
  onGuestContinue: () => void;
  onForgotPassword: (email: string) => Promise<boolean>;
  setActiveMode: (mode: UserActiveMode) => Promise<void>;
  /** Temporary compatibility alias for mode switching. */
  setActiveRole: (role: UserActiveMode) => Promise<void>;
  /** Re-fetch JWT roles + profile from server (after specialty approval). */
  refreshSession: () => Promise<void>;
  handleResetProgress: () => void;
}

function roleForActiveMode(mode: UserActiveMode, fallback: UserProfile['role']): UserProfile['role'] {
  switch (mode) {
    case 'USER':
      return 'tourist';
    case 'VENDOR':
      return 'vendor';
    case 'CONTENT_CREATOR':
      return 'creator';
    case 'ADMIN':
      return 'admin';
    default:
      return fallback;
  }
}

function canActivateWorkspace(user: UserProfile, mode: UserActiveMode): boolean {
  const approved = (user.roles || []).map((r) => String(r).toUpperCase());
  const permission = String(user.permission || '').toUpperCase();
  const creatorApproved =
    approved.includes('CONTENT_CREATOR') ||
    permission === 'CONTENT_CREATOR' ||
    user.creatorProfile?.status === 'APPROVED';
  const vendorStatus = String((user as any)?.vendor?.status || '').toUpperCase();
  const vendorApproved =
    approved.includes('VENDOR') ||
    permission === 'VENDOR' ||
    vendorStatus === 'APPROVED';

  return (
    mode === 'USER' ||
    (mode === 'CONTENT_CREATOR' && creatorApproved) ||
    (mode === 'VENDOR' && vendorApproved) ||
    (mode === 'ADMIN' && (approved.includes('ADMIN') || permission === 'ADMIN'))
  );
}

function GuestUser(): UserProfile {
  return {
    uid: 'guest-user',
    email: '',
    phoneNumber: '',
    displayName: 'Guest User',
    avatarStyle: 0,
    role: 'tourist',
    roles: ['USER'],
    permission: 'USER',
    activeMode: 'USER',
    activeRole: 'USER',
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

const UserContext = createContext<UserContextType | null>(null);

export function UserProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserProfile>(() => GuestUser());
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isInitializing, setIsInitializing] = useState(true);
  const [authLoading, setAuthLoading] = useState(false);
  const [isStorageLoaded, setIsStorageLoaded] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [isLogoutModalVisible, setIsLogoutModalVisible] = useState(false);

  useEffect(() => {
    apiClient.onAuthExpired(() => {
      clearMonitoringUser();
      void clearAuthSessionStorage();
      void clearAppCaches();
      setUser(GuestUser());
      setIsAuthenticated(false);
    });
    return () => apiClient.onAuthExpired(null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let hasStoredSession = false;
    const timeout = setTimeout(() => {
      if (cancelled) return;
      setIsStorageLoaded(true);
      // Only reveal the Login screen early when there is no stored session.
      // With a persisted token we must wait for restore to settle, otherwise a
      // cold Render start flashes the auth screen before the session restores.
      if (!hasStoredSession) {
        setIsInitializing(false);
      }
    }, 15000);

    (async () => {
      try {
        hasStoredSession = await apiClient.hasStoredSession();
      } catch {
      }
      try {
        const saved = await loadUserProgress();
        if (cancelled) return;
        if (saved) {
          setUser({ ...GuestUser(), ...saved, lastActive: Date.now() });
        }
      } catch (err) {
      }
      if (cancelled) return;
      setIsStorageLoaded(true);

      const sessionUser = await restoreSession();
      if (cancelled) return;
      if (sessionUser) {
        setUser(prev => ({ ...prev, ...sessionUser }));
        setIsAuthenticated(true);
        trackAuthEvent('session_restored', { mode: sessionUser.activeMode || sessionUser.activeRole });
        notificationService.syncDeviceAfterSessionRestore().catch((err) => {
        });
        void applyWalletPalPoints(setUser);
        void attemptDailyOpenReward(setUser);
      }
      if (cancelled) return;
      setIsInitializing(false);
      clearTimeout(timeout);
    })();
    return () => { cancelled = true; clearTimeout(timeout); };
  }, []);

  useEffect(() => {
    if (isStorageLoaded) saveUserProgress(user);
  }, [user, isStorageLoaded]);

  useEffect(() => {
    if (!isAuthenticated) {
      clearMonitoringUser();
      return;
    }
    setMonitoringUser({
      id: user.uid,
      role: user.permission,
      activeMode: user.activeMode || user.activeRole,
      roles: user.roles,
    });
  }, [
    isAuthenticated,
    user.uid,
    user.permission,
    user.activeMode,
    user.activeRole,
    user.roles,
  ]);

  const [legalModalVisible, setLegalModalVisible] = useState(false);
  const [pendingGoogleIdToken, setPendingGoogleIdToken] = useState<string | null>(null);
  const [pendingAppleAuthorization, setPendingAppleAuthorization] = useState<PendingAppleAuthorization | null>(null);
  const [pendingSessionLegal, setPendingSessionLegal] = useState(false);
  const [googleLegalLoading, setGoogleLegalLoading] = useState(false);
  const [appleLegalLoading, setAppleLegalLoading] = useState(false);
  const [legalVersions, setLegalVersions] = useState<LegalCurrentVersions | null>(null);
  const [appleEmailVisible, setAppleEmailVisible] = useState(false);
  const [appleEmailStep, setAppleEmailStep] = useState<'email' | 'code'>('email');
  const [appleCompletionEmail, setAppleCompletionEmail] = useState('');
  const [appleEmailError, setAppleEmailError] = useState<string | null>(null);
  const [appleEmailLoading, setAppleEmailLoading] = useState(false);

  const onGoogleLogin = useCallback(async (legalMeta?: LegalMeta): Promise<boolean> => {
    setAuthLoading(true);
    try {
      const result = await googleLogin(legalMeta);
      if (!result) return false;

      // Phase 1: new Google account needs legal acceptance — show modal
      if ('requiresLegalAcceptance' in result) {
        setPendingGoogleIdToken(result.pendingIdToken);
        // Fetch the current published versions so the modal can pass them back at acceptance time
        try {
          const versionRes = await legalApi.getCurrentVersions();
          setLegalVersions(versionRes.data);
        } catch {
          setLegalVersions(null);
        }
        setLegalModalVisible(true);
        // Return false here — the modal handler will complete login after acceptance
        return false;
      }

      // Existing user: session immediately
      setUser(prev => ({ ...prev, ...result.user }));
      setIsAuthenticated(true);
      trackAuthEvent('login', { mode: result.user.activeMode || result.user.activeRole });
      void applyWalletPalPoints(setUser);

      notificationService.requestPermission().then((granted) => {
        if (granted) {
          notificationService.registerDeviceToken().catch((err) => {
            if (typeof __DEV__ !== 'undefined' && __DEV__) {
              console.log('[Push] Token registration failed:', err?.message);
            }
          });
        }
      });

      return true;
    } catch (e: any) {
      if (
        (e.status === 401 || e.status === 403) &&
        (e.code === 'EMAIL_NOT_VERIFIED' || e.details?.requiresEmailVerification)
      ) {
        throw e;
      }
      throw e;
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const routeAppleResult = useCallback(async (result: AppleLoginClientResult | null): Promise<boolean> => {
    if (!result) return false;

    if ('requiresEmailCompletion' in result) {
      setPendingAppleAuthorization(result.pendingAppleAuthorization);
      setAppleEmailStep('email');
      setAppleEmailError(null);
      setAppleEmailVisible(true);
      return false;
    }

    if ('requiresEmailVerification' in result) {
      setPendingAppleAuthorization(result.pendingAppleAuthorization);
      setAppleCompletionEmail(result.email);
      setAppleEmailStep('code');
      setAppleEmailError(null);
      setAppleEmailVisible(true);
      return false;
    }

    if ('requiresLegalAcceptance' in result) {
      setAppleEmailVisible(false);
      setPendingAppleAuthorization(result.pendingAppleAuthorization);
      try {
        const versionRes = await legalApi.getCurrentVersions();
        setLegalVersions(versionRes.data);
      } catch {
        setLegalVersions(null);
      }
      setLegalModalVisible(true);
      return false;
    }

    setAppleEmailVisible(false);
    setPendingAppleAuthorization(null);
    setUser(prev => ({ ...prev, ...result.user }));
    setIsAuthenticated(true);
    trackAuthEvent('login', { mode: result.user.activeMode || result.user.activeRole });
    void applyWalletPalPoints(setUser);
    notificationService.requestPermission().then((granted) => {
      if (granted) notificationService.registerDeviceToken().catch(() => {});
    }).catch(() => {});
    return true;
  }, []);

  const onAppleLogin = useCallback(async (): Promise<boolean> => {
    if (!canUseSignInWithApple()) {
      throw new Error('Sign in with Apple is not available on this device.');
    }

    setAuthLoading(true);
    try {
      return await routeAppleResult(await appleLogin());
    } finally {
      setAuthLoading(false);
    }
  }, [routeAppleResult]);

  const handleAppleEmailSubmit = useCallback(async (email: string) => {
    if (!pendingAppleAuthorization) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setAppleEmailError('Enter a valid email address.');
      return;
    }
    setAppleEmailLoading(true);
    setAppleEmailError(null);
    try {
      await routeAppleResult(await submitAppleEmailCompletion(pendingAppleAuthorization, { email }));
    } catch (err: any) {
      setAppleEmailError(err?.message || 'Could not continue with that email.');
    } finally {
      setAppleEmailLoading(false);
    }
  }, [pendingAppleAuthorization, routeAppleResult]);

  const handleAppleCodeSubmit = useCallback(async (code: string) => {
    if (!pendingAppleAuthorization || !appleCompletionEmail) return;
    if (!/^[A-Za-z0-9]{8}$/.test(code)) {
      setAppleEmailError('Enter the 8-character verification code.');
      return;
    }
    setAppleEmailLoading(true);
    setAppleEmailError(null);
    try {
      await routeAppleResult(await submitAppleEmailCompletion(pendingAppleAuthorization, {
        email: appleCompletionEmail,
        emailVerificationCode: code,
      }));
    } catch (err: any) {
      setAppleEmailError(err?.message || 'That verification code was not accepted.');
    } finally {
      setAppleEmailLoading(false);
    }
  }, [pendingAppleAuthorization, appleCompletionEmail, routeAppleResult]);

  const handleAppleEmailResend = useCallback(async () => {
    if (!pendingAppleAuthorization || !appleCompletionEmail) return;
    setAppleEmailLoading(true);
    setAppleEmailError(null);
    try {
      await routeAppleResult(await submitAppleEmailCompletion(pendingAppleAuthorization, {
        email: appleCompletionEmail,
      }));
    } catch (err: any) {
      setAppleEmailError(err?.message || 'Could not resend the verification code.');
    } finally {
      setAppleEmailLoading(false);
    }
  }, [pendingAppleAuthorization, appleCompletionEmail, routeAppleResult]);

  const handleAppleEmailCancel = useCallback(() => {
    setAppleEmailVisible(false);
    setAppleEmailError(null);
    setAppleEmailLoading(false);
    setPendingAppleAuthorization(null);
  }, []);

  /** Called when user accepts legal docs in the Google legal gate modal. */
  const handleGoogleLegalAccept = useCallback(async (legalVersions: { termsVersion: number; privacyVersion: number }) => {
    if (!pendingGoogleIdToken) return;
    setGoogleLegalLoading(true);
    try {
      const platform = typeof Platform !== 'undefined' && Platform.OS === 'ios' ? 'ios' : 'android';
      const result = await finalizeGoogleLogin(pendingGoogleIdToken, {
        termsVersion: legalVersions.termsVersion,
        privacyVersion: legalVersions.privacyVersion,
        platform,
      });
      setLegalModalVisible(false);
      setPendingGoogleIdToken(null);

      if (!result) return;
      setUser(prev => ({ ...prev, ...result.user }));
      setIsAuthenticated(true);
      trackAuthEvent('signup', { mode: result.user.activeMode || result.user.activeRole });
      void applyWalletPalPoints(setUser);

      notificationService.requestPermission().then((granted) => {
        if (granted) {
          notificationService.registerDeviceToken().catch(() => {});
        }
      }).catch(() => {});
    } catch (err: any) {
      // Keep modal open on error so user can retry
      setGoogleLegalLoading(false);
      throw err;
    } finally {
      setGoogleLegalLoading(false);
    }
  }, [pendingGoogleIdToken]);

  const handleAppleLegalAccept = useCallback(async (legalVersions: { termsVersion: number; privacyVersion: number }) => {
    if (!pendingAppleAuthorization) return;
    setAppleLegalLoading(true);
    try {
      const result = await finalizeAppleLogin(pendingAppleAuthorization, {
        termsVersion: legalVersions.termsVersion,
        privacyVersion: legalVersions.privacyVersion,
        platform: Platform.OS === 'ios' ? 'ios' : 'android',
      });
      setLegalModalVisible(false);
      setPendingAppleAuthorization(null);
      if (!result) return;

      setUser(prev => ({ ...prev, ...result.user }));
      setIsAuthenticated(true);
      trackAuthEvent('signup', { mode: result.user.activeMode || result.user.activeRole });
      void applyWalletPalPoints(setUser);
      notificationService.requestPermission().then((granted) => {
        if (granted) notificationService.registerDeviceToken().catch(() => {});
      }).catch(() => {});
    } finally {
      setAppleLegalLoading(false);
    }
  }, [pendingAppleAuthorization]);

  const handleSessionLegalAccept = useCallback(async (versions: { termsVersion: number; privacyVersion: number }) => {
    setGoogleLegalLoading(true);
    try {
      await legalApi.acceptCurrent({
        termsAccepted: true,
        privacyAccepted: true,
        termsVersion: versions.termsVersion,
        privacyVersion: versions.privacyVersion,
        platform: Platform.OS === 'ios' ? 'ios' : 'android',
      });
      setLegalModalVisible(false);
      setPendingSessionLegal(false);
    } finally {
      setGoogleLegalLoading(false);
    }
  }, []);

  const handleLegalAccept = useCallback(
    (versions: { termsVersion: number; privacyVersion: number }) => {
      if (pendingSessionLegal) return handleSessionLegalAccept(versions);
      if (pendingAppleAuthorization) return handleAppleLegalAccept(versions);
      return handleGoogleLegalAccept(versions);
    },
    [pendingSessionLegal, pendingAppleAuthorization, handleSessionLegalAccept, handleAppleLegalAccept, handleGoogleLegalAccept],
  );

  const handleGoogleLegalCancel = useCallback(() => {
    const sessionGate = pendingSessionLegal;
    setLegalModalVisible(false);
    setPendingGoogleIdToken(null);
    setPendingAppleAuthorization(null);
    setAppleEmailVisible(false);
    setPendingSessionLegal(false);
    setGoogleLegalLoading(false);
    setAppleLegalLoading(false);
    if (sessionGate) {
      trackAuthEvent('logout');
      notificationService.unregisterDeviceToken().catch(() => {});
      logout().catch(() => {});
      clearMonitoringUser();
      void clearAppCaches();
      setUser(GuestUser());
      setIsAuthenticated(false);
    }
  }, [pendingSessionLegal]);

  const onLogin = useCallback(async (
    email: string,
    password: string,
  ): Promise<true | false | { requiresEmailVerification: true; email: string }> => {
    setAuthLoading(true);
    try {
      const result = await login(email, password);
      if (result) {
        setUser(prev => ({ ...prev, ...result.user }));
        setIsAuthenticated(true);
        trackAuthEvent('login', { mode: result.user.activeMode || result.user.activeRole });
        void applyWalletPalPoints(setUser);

        notificationService.requestPermission().then((granted) => {
          if (granted) {
            notificationService.registerDeviceToken().catch((err) => {
            });
          }
        }).catch((err) => {
        });

        return true;
      }
      return false;
    } catch (err: any) {
      if (
        (err?.status === 401 || err?.status === 403) &&
        (err?.code === 'EMAIL_NOT_VERIFIED' || err?.details?.requiresEmailVerification)
      ) {
        return {
          requiresEmailVerification: true,
          email: String(err?.details?.email || email).toLowerCase(),
        };
      }
      throw err;
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const onSignup = useCallback(async (
    name: string,
    email: string,
    password: string,
    legalMeta: LegalMeta,
  ): Promise<true | false | { requiresEmailVerification: true; email: string }> => {
    setAuthLoading(true);
    try {
      const result = await signup(name, email, password, legalMeta);
      if (!result) return false;

      if (result.requiresEmailVerification) {
        return { requiresEmailVerification: true, email: result.email };
      }

      setUser(prev => ({ ...prev, ...result.user }));
      setIsAuthenticated(true);
      trackAuthEvent('signup', { mode: result.user.activeMode || result.user.activeRole });
      void applyWalletPalPoints(setUser);

      notificationService.requestPermission().then((granted) => {
        if (granted) {
          notificationService.registerDeviceToken().catch((err) => {
          });
        }
      }).catch((err) => {
      });

      return true;
    } finally {
      setAuthLoading(false);
    }
  }, []);


  const onVerifyRegisterEmail = useCallback(async (email: string, code: string): Promise<boolean> => {
    setAuthLoading(true);
    try {
      const result = await verifyRegisterEmail(email, code);
      if (!result) return false;
      setUser(prev => ({ ...prev, ...result.user }));
      setIsAuthenticated(true);
      trackAuthEvent('signup', { mode: result.user.activeMode || result.user.activeRole });
      void applyWalletPalPoints(setUser);
      notificationService.requestPermission().then((granted) => {
        if (granted) {
          notificationService.registerDeviceToken().catch(() => {});
        }
      }).catch(() => {});
      return true;
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const onResendRegisterOtp = useCallback(async (email: string) => {
    await resendRegisterOtp(email);
  }, []);

  const onLogout = useCallback(async () => {
    trackAuthEvent('logout');
    try {
      await Promise.race([
        notificationService.unregisterDeviceToken().catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ]);
    } catch {
    }
    try {
      await logout();
    } catch {
    }
    clearMonitoringUser();
    void clearAppCaches();
    setUser(GuestUser());
    setIsAuthenticated(false);
    setPendingSessionLegal(false);
    setLegalModalVisible(false);
    setIsLoggingOut(true);
    setTimeout(() => setIsLoggingOut(false), 500);
  }, []);

  const promptLegalIfNeeded = useCallback(async () => {
    try {
      const res = await legalApi.getAcceptanceStatus();
      if (!res.data.requiresAcceptance) return;
      setLegalVersions({
        termsVersion: res.data.termsVersion,
        privacyVersion: res.data.privacyVersion,
      });
      setPendingSessionLegal(true);
      setLegalModalVisible(true);
    } catch {
      // Keep the session; the next foreground refresh will retry.
    }
  }, []);

  const enforceAppleCredentialState = useCallback(async () => {
    const state = await checkAppleCredentialState();
    if (!isAppleAccessRevoked(state) && !isAppleIdentityTransferred(state)) return;

    await onLogout();
    Alert.alert(
      'Sign in again',
      isAppleAccessRevoked(state)
        ? 'Your access to PalSafar was removed from your Apple ID. Please sign in again to continue.'
        : 'Your Apple ID changed to a different Apple account. Please sign in again to continue.',
    );
  }, [onLogout]);

  const confirmLogout = useCallback(() => {
    setIsLogoutModalVisible(true);
  }, []);

  const onGuestContinue = useCallback(() => {
    setUser(GuestUser());
    setIsAuthenticated(true);
    trackAuthEvent('guest');
    setMonitoringUser({ id: 'guest-user', role: 'GUEST', activeMode: 'USER' });
  }, []);

  const onForgotPassword = useCallback(async (email: string): Promise<boolean> => {
    return forgotPassword(email);
  }, []);

  const refreshSession = useCallback(async () => {
    if (!isAuthenticated || user.uid === 'guest-user') return;
    const profile = await refreshSessionRoles();
    if (profile) {
      setUser((prev) => ({
        ...prev,
        ...profile,
        creatorProfile: profile.creatorProfile ?? prev.creatorProfile,
        vendor: profile.vendor ?? prev.vendor,
      }));
    }
  }, [isAuthenticated, user.uid]);

  useEffect(() => {
    if (!isAuthenticated || user.uid === 'guest-user') return;
    const onChange = (state: AppStateStatus) => {
      if (state === 'active') {
        refreshSession().catch(() => undefined);
        void applyWalletPalPoints(setUser);
        void attemptDailyOpenReward(setUser);
        void enforceAppleCredentialState();
      }
    };
    const sub = AppState.addEventListener('change', onChange);
    return () => sub.remove();
  }, [isAuthenticated, user.uid, refreshSession, enforceAppleCredentialState]);

  useEffect(() => {
    if (!isAuthenticated || user.uid === 'guest-user') return;
    void enforceAppleCredentialState();
    return observeAppleCredentialRevocation(() => {
      void enforceAppleCredentialState();
    });
  }, [isAuthenticated, user.uid, enforceAppleCredentialState]);

  useEffect(() => {
    if (!isAuthenticated || user.uid === 'guest-user') return;
    if (pendingGoogleIdToken || pendingAppleAuthorization) return;
    void promptLegalIfNeeded();
  }, [isAuthenticated, user.uid, pendingGoogleIdToken, pendingAppleAuthorization, promptLegalIfNeeded]);

  const setActiveMode = useCallback(async (mode: UserActiveMode) => {
    if (!isAuthenticated || user.uid === 'guest-user') {
      throw new Error('Sign in to switch workspace.');
    }

    const previousMode = (user.activeMode || user.activeRole || 'USER') as UserActiveMode;
    if (previousMode === mode) return;

    trackRoleSwitch(previousMode, mode);

    if (!canActivateWorkspace(user, mode)) {
      throw new Error('This workspace is not available for your account.');
    }

    const nextRole = roleForActiveMode(mode, user.role);

    // Switch shell immediately — don't block UI on network.
    setUser((prev) => ({
      ...prev,
      activeMode: mode,
      activeRole: mode,
      role: nextRole,
    }));

    const revertMode = () => {
      setUser((prev) => ({
        ...prev,
        activeMode: previousMode,
        activeRole: previousMode,
        role: roleForActiveMode(previousMode, prev.role),
      }));
    };

    const applyServerProfile = (updated: UserProfile) => {
      setUser((prev) => ({
        ...prev,
        ...updated,
        roles: updated.roles?.length ? updated.roles : prev.roles,
        permission: updated.permission || prev.permission,
        creatorProfile: updated.creatorProfile ?? prev.creatorProfile,
        vendor: updated.vendor ?? prev.vendor,
        activeMode: (updated.activeMode || mode) as UserActiveMode,
        activeRole: (updated.activeMode || mode) as UserActiveMode,
        role: nextRole,
      }));
    };

    const syncMode = async () => {
      try {
        const updated = await persistActiveMode(mode);
        applyServerProfile(updated);
        return;
      } catch (firstErr) {
        // JWT may be stale right after specialty approval — refresh once, then retry.
        if (mode !== 'USER') {
          try {
            const profile = await refreshSessionRoles();
            if (profile) {
              const updated = await persistActiveMode(mode);
              applyServerProfile(updated);
              return;
            }
          } catch {
            // fall through to revert
          }
        }
        revertMode();
        throw firstErr;
      }
    };

    void syncMode().catch(() => undefined);
  }, [isAuthenticated, user]);

  const handleResetProgress = useCallback(() => {
    setUser(GuestUser());
  }, []);

  const isGuest = user.uid === 'guest-user';

  const contextValue = React.useMemo(
    () => ({
      user,
      isAuthenticated,
      isGuest,
      isInitializing,
      authLoading,
      isStorageLoaded,
      isLoggingOut,
      setUser,
      setIsAuthenticated,
      onGoogleLogin,
      onAppleLogin,
      onLogin,
      onSignup,
      onVerifyRegisterEmail,
      onResendRegisterOtp,
      onLogout,
      confirmLogout,
      onGuestContinue,
      onForgotPassword,
      setActiveMode,
      setActiveRole: setActiveMode,
      refreshSession,
      handleResetProgress,
    }),
    [
      user,
      isAuthenticated,
      isGuest,
      isInitializing,
      authLoading,
      isStorageLoaded,
      isLoggingOut,
      onGoogleLogin,
      onAppleLogin,
      onLogin,
      onSignup,
      onVerifyRegisterEmail,
      onResendRegisterOtp,
      onLogout,
      confirmLogout,
      onGuestContinue,
      onForgotPassword,
      setActiveMode,
      refreshSession,
      handleResetProgress,
    ],
  );

  return (
    <UserContext.Provider value={contextValue}>
      {children}
      <LogoutModal
        visible={isLogoutModalVisible}
        onConfirm={() => {
          setIsLogoutModalVisible(false);
          void onLogout();
        }}
        onCancel={() => setIsLogoutModalVisible(false)}
      />
      <AppleEmailCompletionModal
        visible={appleEmailVisible}
        step={appleEmailStep}
        email={appleCompletionEmail}
        isLoading={appleEmailLoading}
        error={appleEmailError}
        onSubmitEmail={(email) => { void handleAppleEmailSubmit(email); }}
        onSubmitCode={(code) => { void handleAppleCodeSubmit(code); }}
        onResend={() => { void handleAppleEmailResend(); }}
        onCancel={handleAppleEmailCancel}
      />
      <LegalAcceptanceModal
        visible={legalModalVisible}
        legalVersions={legalVersions}
        isLoading={googleLegalLoading || appleLegalLoading}
        onAccept={handleLegalAccept}
        onCancel={handleGoogleLegalCancel}
        onOpenDocument={(type) => {
          // Navigate to the legal document screen using the root navigator ref.
          // LegalDocument is in RootStackParamList so it works from any auth state.
          const { navigateRoot } = require('../navigation/navigationRef');
          navigateRoot('LegalDocument', { type });
        }}
      />
    </UserContext.Provider>
  );
}

export function useUserContext(): UserContextType {
  const ctx = useContext(UserContext);
  if (!ctx) throw new Error('useUserContext must be used within UserProvider');
  return ctx;
}
