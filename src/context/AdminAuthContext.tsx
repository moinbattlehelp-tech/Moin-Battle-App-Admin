import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  User,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from 'firebase/auth';
import { auth, googleProvider } from '../firebase/config';
import { getAdminProfile, bootstrapSuperAdmin } from '../services/adminService';
import {
  ADMIN_2SV_EXPIRED_EVENT,
  buildAdminApiHeaders,
  clearInMemoryAdminSession,
  setInMemoryAdminSession
} from '../services/adminSessionClient';
import { AdminUser, AdminRole } from '../types';

interface AdminAuthContextType {
  currentUser: User | null;
  adminProfile: AdminUser | null;
  isLoading: boolean;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  isTwoStepVerified: boolean;
  twoStepSetupRequired: boolean;
  twoStepFailedAttempts: number;
  twoStepRemainingSeconds: number;
  verifyTwoStepCode: (code: string) => Promise<boolean>;
  setupInitialTwoStepCode: (code: string) => Promise<boolean>;
  authError: string | null;
  setAuthError: (err: string | null) => void;
  loginWithGoogle: (preEnteredTwoStepCode?: string) => Promise<void>;
  logout: () => Promise<void>;
  hasPermission: (permission: string) => boolean;
  refreshProfile: () => Promise<void>;
}

const AdminAuthContext = createContext<AdminAuthContextType | undefined>(undefined);

const MAX_LOCKOUT_SECONDS = 24 * 60 * 60; // 24 hours (86400 seconds)

export function getLockoutDurationForTier(tier: number): number {
  if (tier <= 0) return 30;
  return Math.min(30 * Math.pow(2, tier - 1), MAX_LOCKOUT_SECONDS);
}

export function formatLockoutDuration(totalSeconds: number): string {
  const sec = Math.max(0, Math.ceil(totalSeconds));
  if (sec < 60) {
    return `${sec} second${sec === 1 ? '' : 's'}`;
  }
  if (sec < 3600) {
    const mins = Math.floor(sec / 60);
    const remSec = sec % 60;
    return remSec > 0 ? `${mins}m ${remSec}s (${sec}s)` : `${mins}m (${sec}s)`;
  }
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const remSec = sec % 60;
  return `${hrs}h ${mins}m ${remSec}s`;
}

// Designated Super Admin Allowlist (verified on both server-side and Firestore security rules)
export const DESIGNATED_ADMIN_EMAIL = 'allgaming95110@gmail.com';
export const DESIGNATED_ADMIN_EMAILS = ['moinbattlehelp@gmail.com', 'allgaming95110@gmail.com'];
export const DESIGNATED_ADMIN_UID = 'eezF2XrzTnbmxOhaYNRdaZwgl233';
export const DESIGNATED_ADMIN_UIDS = [
  'eezF2XrzTnbmxOhaYNRdaZwgl233',
  '4OW4PUFY6sZsT6mwRdpSVs38b7s1',
  'caIhHZFviNYTIvdjpoZGDR2JPlb2',
  'I0ZkTa5p4cgCTzpOV1tOyHLdVm82'
];

export function isAllowlistedSuperAdminIdentity(
  email?: string | null,
  uid?: string | null,
  emailVerified: boolean = true
): boolean {
  if (uid && DESIGNATED_ADMIN_UIDS.includes(uid)) return true;
  if (email && emailVerified && DESIGNATED_ADMIN_EMAILS.includes(email.toLowerCase())) return true;
  return false;
}

export const AdminAuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [adminProfile, setAdminProfile] = useState<AdminUser | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  // Authoritative Two-Step verification state comes strictly from backend APIs (never sessionStorage/localStorage)
  const [isTwoStepVerified, setIsTwoStepVerified] = useState<boolean>(false);
  const [twoStepSetupRequired, setTwoStepSetupRequired] = useState<boolean>(false);
  const [twoStepFailedAttempts, setTwoStepFailedAttempts] = useState<number>(0);
  const [twoStepLockoutUntil, setTwoStepLockoutUntil] = useState<number>(0);
  const [twoStepRemainingSeconds, setTwoStepRemainingSeconds] = useState<number>(0);
  const inFlightVerifyRef = useRef<{ uid: string; promise: Promise<AdminUser | null> } | null>(null);

  // Clean up any legacy client-side 2-step storage keys from earlier versions
  useEffect(() => {
    try {
      sessionStorage.removeItem('moin_battle_admin_2step_verified');
      localStorage.removeItem('moin_battle_admin_2step_failed_attempts');
      localStorage.removeItem('moin_battle_admin_2step_lockout_until');
    } catch {
      // ignore storage restrictions
    }

    const handleSessionExpired = () => {
      clearInMemoryAdminSession();
      setIsTwoStepVerified(false);
      setAuthError('Your 2-Step Verification session expired. Please enter your 2-Step code again to continue.');
    };
    window.addEventListener(ADMIN_2SV_EXPIRED_EVENT, handleSessionExpired);
    return () => window.removeEventListener(ADMIN_2SV_EXPIRED_EVENT, handleSessionExpired);
  }, []);

  useEffect(() => {
    const updateTimer = () => {
      if (!twoStepLockoutUntil || twoStepLockoutUntil <= Date.now()) {
        setTwoStepRemainingSeconds(0);
        return;
      }
      setTwoStepRemainingSeconds(Math.ceil((twoStepLockoutUntil - Date.now()) / 1000));
    };

    updateTimer();
    const interval = setInterval(updateTimer, 500);
    return () => clearInterval(interval);
  }, [twoStepLockoutUntil]);

  const syncServerTwoStepStatus = async (firebaseUser: User, idToken: string) => {
    try {
      const statusRes = await fetch('/api/admin/two-step/status', {
        method: 'GET',
        credentials: 'include',
        headers: buildAdminApiHeaders(idToken)
      });
      if (!statusRes.ok) {
        clearInMemoryAdminSession();
        setIsTwoStepVerified(false);
        return;
      }
      const data = await statusRes.json().catch(() => ({}));
      setTwoStepSetupRequired(Boolean(data.setupRequired));
      setTwoStepFailedAttempts(Number(data.failedAttempts || 0));

      const remSec = Number(data.remainingSeconds || 0);
      if (remSec > 0) {
        setTwoStepLockoutUntil(Date.now() + remSec * 1000);
        setTwoStepRemainingSeconds(remSec);
      } else {
        setTwoStepLockoutUntil(0);
        setTwoStepRemainingSeconds(0);
      }

      if (data.verified && data.sessionToken && data.csrfToken && data.expiresAt) {
        setInMemoryAdminSession({
          sessionToken: String(data.sessionToken),
          csrfToken: String(data.csrfToken),
          expiresAt: Number(data.expiresAt),
          uid: firebaseUser.uid
        });
        setIsTwoStepVerified(true);
      } else {
        clearInMemoryAdminSession();
        setIsTwoStepVerified(false);
      }
    } catch {
      clearInMemoryAdminSession();
      setIsTwoStepVerified(false);
    }
  };

  // Securely verify admin status via trusted server-side ID token verification + Firestore admins/{uid}
  const runVerifyAndAuthorizeUser = async (firebaseUser: User): Promise<AdminUser | null> => {
    const isDesignatedSuperAdmin = isAllowlistedSuperAdminIdentity(
      firebaseUser.email,
      firebaseUser.uid,
      firebaseUser.emailVerified
    );

    const requestVerifySession = async (token: string) => {
      const res = await fetch('/api/admin/verify-session', {
        method: 'POST',
        credentials: 'include',
        headers: buildAdminApiHeaders(token, { 'Content-Type': 'application/json' })
      });
      const body = await res.json().catch(() => ({}));
      return { res, body };
    };

    try {
      // 1. Obtain fresh Firebase ID token (retry once with force refresh on 401)
      let idToken = await firebaseUser.getIdToken();

      // 2. Verify with trusted server-side endpoint (/api/admin/verify-session)
      let serverAuthResult: {
        authorized?: boolean;
        isSuperAdmin?: boolean;
        role?: string;
        permissions?: string[];
        name?: string;
        twoStepVerified?: boolean;
        twoStepSetupRequired?: boolean;
        sessionToken?: string;
        csrfToken?: string;
        expiresAt?: number;
        errorCode?: string;
        message?: string;
      } | null = null;
      let serverHttpStatus: number | null = null;
      let serverNetworkError = false;

      try {
        let attempt = await requestVerifySession(idToken);
        if (attempt.res.status === 401) {
          idToken = await firebaseUser.getIdToken(true);
          attempt = await requestVerifySession(idToken);
        }
        serverHttpStatus = attempt.res.status;
        if (attempt.res.ok) {
          serverAuthResult = attempt.body;
        } else {
          serverAuthResult = attempt.body || null;
        }
      } catch (serverErr) {
        serverNetworkError = true;
        console.warn('[Security] Server session verification notice:', serverErr);
      }

      // 3. Fetch record from secure admins/{uid} / adminUsers/{uid} collection
      let profile: AdminUser | null = null;
      try {
        profile = await getAdminProfile(firebaseUser.uid);
      } catch (readErr) {
        console.warn('[Security] Non-fatal warning reading admin profile:', readErr);
      }

      // 4. If user is a designated allowlisted Super Admin, ensure their adminUsers/admins record is synced & active
      if (isDesignatedSuperAdmin) {
        try {
          const synced = await bootstrapSuperAdmin({
            uid: firebaseUser.uid,
            email: firebaseUser.email || DESIGNATED_ADMIN_EMAIL,
            displayName: firebaseUser.displayName || profile?.name || 'Super Admin'
          });
          profile = {
            ...(profile || {}),
            ...synced
          };
        } catch (bootErr) {
          console.warn('[Security] Non-fatal warning provisioning allowlisted super admin:', bootErr);
        }
      }

      // Build profile when server explicitly authorized the account (or allowlisted Super Admin hits stale active flag)
      if (serverAuthResult?.authorized === true) {
        if (!profile || (isDesignatedSuperAdmin && serverAuthResult.isSuperAdmin && profile.active === false)) {
          profile = {
            uid: firebaseUser.uid,
            email: (firebaseUser.email || '').toLowerCase(),
            name: serverAuthResult.name || firebaseUser.displayName || profile?.name || 'Administrator',
            role: (serverAuthResult.role as AdminRole) || (serverAuthResult.isSuperAdmin ? 'super_admin' : 'staff'),
            active: true,
            permissions: Array.isArray(serverAuthResult.permissions) ? serverAuthResult.permissions : ['all'],
            createdAt: profile?.createdAt || new Date().toISOString()
          };
        }
      }

      // 5. Strict Authorization Check: must be explicitly verified by server authorization
      const isAuthorizedAdmin = Boolean(
        serverAuthResult?.authorized === true &&
        profile &&
        profile.active !== false
      );

      if (isAuthorizedAdmin && profile) {
        setCurrentUser(firebaseUser);
        setAdminProfile(profile);
        setAuthError(null);
        await syncServerTwoStepStatus(firebaseUser, idToken);
        return profile;
      }

      clearInMemoryAdminSession();
      setIsTwoStepVerified(false);
      await signOut(auth);
      setCurrentUser(null);
      setAdminProfile(null);

      if (serverNetworkError || (serverHttpStatus !== null && serverHttpStatus >= 500)) {
        setAuthError(
          serverAuthResult?.message ||
            'Unable to reach the Admin verification server right now. Please refresh and try again.'
        );
      } else if (serverHttpStatus === 429) {
        setAuthError('Too many login attempts. Please wait a minute and try again.');
      } else if (serverHttpStatus === 401) {
        setAuthError(
          serverAuthResult?.message ||
            'Google session token expired or could not be verified. Please sign in again.'
        );
      } else if (serverAuthResult?.errorCode === 'ACCOUNT_DISABLED') {
        setAuthError(serverAuthResult.message || 'This Admin account has been disabled.');
      } else {
        const attemptedEmail = firebaseUser.email ? ` (${firebaseUser.email})` : '';
        console.warn(
          `[Security] Unauthorized Google login attempt blocked: ${firebaseUser.email} (UID: ${firebaseUser.uid})`
        );
        setAuthError(
          `Access Denied. This Google account${attemptedEmail} is not authorized to access the Moin Battle Admin Panel.`
        );
      }
      return null;
    } catch (err) {
      console.error('[Security] Admin verification error:', err);
      clearInMemoryAdminSession();
      setIsTwoStepVerified(false);
      try {
        await signOut(auth);
      } catch {
        // ignore signout errors
      }
      setCurrentUser(null);
      setAdminProfile(null);
      setAuthError('Unable to complete Admin verification right now. Please try signing in again.');
      return null;
    } finally {
      setIsLoading(false);
    }
  };

  const verifyAndAuthorizeUser = async (firebaseUser: User | null): Promise<AdminUser | null> => {
    if (!firebaseUser) {
      inFlightVerifyRef.current = null;
      clearInMemoryAdminSession();
      setIsTwoStepVerified(false);
      setTwoStepSetupRequired(false);
      setCurrentUser(null);
      setAdminProfile(null);
      setIsLoading(false);
      return null;
    }

    // Deduplicate concurrent auth checks triggered by both onAuthStateChanged and loginWithGoogle
    if (inFlightVerifyRef.current && inFlightVerifyRef.current.uid === firebaseUser.uid) {
      return inFlightVerifyRef.current.promise;
    }

    const promise = runVerifyAndAuthorizeUser(firebaseUser).finally(() => {
      if (inFlightVerifyRef.current?.promise === promise) {
        inFlightVerifyRef.current = null;
      }
    });
    inFlightVerifyRef.current = { uid: firebaseUser.uid, promise };
    return promise;
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      await verifyAndAuthorizeUser(user);
    });

    return () => unsubscribe();
  }, []);

  const verifyTwoStepCode = async (
    code: string,
    targetUser?: User | null
  ): Promise<boolean> => {
    const activeUser = targetUser || currentUser || auth.currentUser;
    if (!activeUser) {
      setAuthError('Please sign in with your authorized Google Admin account first.');
      return false;
    }

    const cleaned = (code || '').trim();
    if (!cleaned) {
      setAuthError('Please enter your 2-Step Verification Code.');
      return false;
    }

    try {
      const idToken = await activeUser.getIdToken();
      const resp = await fetch('/api/admin/two-step/verify', {
        method: 'POST',
        credentials: 'include',
        headers: buildAdminApiHeaders(idToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ code: cleaned })
      });
      const data = await resp.json().catch(() => ({}));

      if (data.setupRequired) {
        setTwoStepSetupRequired(true);
        setAuthError(data.message || 'Initial 2-Step Verification secret must be configured by a Super Admin.');
        return false;
      }

      if (resp.ok && data.verified && data.sessionToken && data.csrfToken && data.expiresAt) {
        setInMemoryAdminSession({
          sessionToken: String(data.sessionToken),
          csrfToken: String(data.csrfToken),
          expiresAt: Number(data.expiresAt),
          uid: activeUser.uid
        });
        setIsTwoStepVerified(true);
        setTwoStepSetupRequired(false);
        setTwoStepFailedAttempts(0);
        setTwoStepLockoutUntil(0);
        setTwoStepRemainingSeconds(0);
        setAuthError(null);
        return true;
      }

      const failedCount = Number(data.failedAttempts ?? twoStepFailedAttempts + 1);
      const remSec = Number(data.remainingSeconds || 0);
      setTwoStepFailedAttempts(failedCount);
      if (remSec > 0) {
        setTwoStepLockoutUntil(Date.now() + remSec * 1000);
        setTwoStepRemainingSeconds(remSec);
      }
      setAuthError(data.message || 'Invalid Code. Try Again.');
      return false;
    } catch {
      setAuthError('Unable to reach server for 2-Step Verification. Please try again.');
      return false;
    }
  };

  const setupInitialTwoStepCode = async (code: string): Promise<boolean> => {
    const activeUser = currentUser || auth.currentUser;
    if (!activeUser) {
      setAuthError('Please sign in with your authorized Super Admin Google account first.');
      return false;
    }

    const cleaned = (code || '').trim();
    if (cleaned.length < 6) {
      setAuthError('Please choose a 2-Step Verification secret of at least 6 characters.');
      return false;
    }

    try {
      const idToken = await activeUser.getIdToken();
      const resp = await fetch('/api/admin/two-step/setup', {
        method: 'POST',
        credentials: 'include',
        headers: buildAdminApiHeaders(idToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ code: cleaned })
      });
      const data = await resp.json().catch(() => ({}));

      if (resp.ok && data.verified && data.sessionToken && data.csrfToken && data.expiresAt) {
        setInMemoryAdminSession({
          sessionToken: String(data.sessionToken),
          csrfToken: String(data.csrfToken),
          expiresAt: Number(data.expiresAt),
          uid: activeUser.uid
        });
        setTwoStepSetupRequired(false);
        setIsTwoStepVerified(true);
        setTwoStepFailedAttempts(0);
        setTwoStepLockoutUntil(0);
        setTwoStepRemainingSeconds(0);
        setAuthError(null);
        return true;
      }

      setAuthError(data.message || 'Failed to initialize Two-Step Verification secret.');
      return false;
    } catch {
      setAuthError('Unable to reach server to initialize Two-Step Verification.');
      return false;
    }
  };

  const loginWithGoogle = async (preEnteredTwoStepCode?: string) => {
    if (twoStepLockoutUntil > Date.now()) {
      const rem = Math.ceil((twoStepLockoutUntil - Date.now()) / 1000);
      setTwoStepRemainingSeconds(rem);
      setAuthError(`2-Step Verification is locked. Please wait ${formatLockoutDuration(rem)} before trying again.`);
      return;
    }

    setIsLoading(true);
    setAuthError(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const loadedProfile = await verifyAndAuthorizeUser(cred.user);
      if (loadedProfile && preEnteredTwoStepCode && preEnteredTwoStepCode.trim()) {
        await verifyTwoStepCode(preEnteredTwoStepCode, cred.user);
      }
    } catch (err: unknown) {
      setIsLoading(false);
      const errMessage = err instanceof Error ? err.message : String(err);
      if (errMessage.includes('popup-closed-by-user') || errMessage.includes('cancelled-popup-request')) {
        return;
      }
      setAuthError(`Google authentication failed: ${errMessage}`);
    }
  };

  const logout = async () => {
    setIsLoading(true);
    setAuthError(null);
    setIsTwoStepVerified(false);
    setTwoStepSetupRequired(false);

    try {
      const activeUser = currentUser || auth.currentUser;
      const idToken = activeUser ? await activeUser.getIdToken().catch(() => '') : '';
      await fetch('/api/admin/two-step/logout', {
        method: 'POST',
        credentials: 'include',
        headers: idToken
          ? buildAdminApiHeaders(idToken, { 'Content-Type': 'application/json' })
          : { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }
      }).catch(() => {});
    } finally {
      clearInMemoryAdminSession();
    }

    try {
      await signOut(auth);
    } catch (e) {
      console.warn('Sign out warning:', e);
    }
    setAdminProfile(null);
    setCurrentUser(null);
    setIsLoading(false);
  };

  const hasPermission = (permission: string): boolean => {
    if (!adminProfile || !currentUser || !isTwoStepVerified) return false;
    if (adminProfile.active === false) return false;
    if (adminProfile.role === 'super_admin') return true;
    if (isAllowlistedSuperAdminIdentity(currentUser.email, currentUser.uid, currentUser.emailVerified)) return true;
    if (adminProfile.permissions.includes('all')) return true;
    return adminProfile.permissions.includes(permission);
  };

  const refreshProfile = async () => {
    if (auth.currentUser) {
      await verifyAndAuthorizeUser(auth.currentUser);
    }
  };

  const isAdmin = Boolean(
    currentUser &&
    adminProfile &&
    adminProfile.active !== false &&
    (
      adminProfile.role === 'super_admin' ||
      adminProfile.role === 'admin' ||
      (adminProfile.permissions && adminProfile.permissions.length > 0) ||
      isAllowlistedSuperAdminIdentity(currentUser.email, currentUser.uid, currentUser.emailVerified)
    )
  );

  const isSuperAdmin = Boolean(
    currentUser &&
    adminProfile &&
    adminProfile.active !== false &&
    (
      adminProfile.role === 'super_admin' ||
      isAllowlistedSuperAdminIdentity(currentUser.email, currentUser.uid, currentUser.emailVerified)
    )
  );

  return (
    <AdminAuthContext.Provider
      value={{
        currentUser,
        adminProfile,
        isLoading,
        isAdmin,
        isSuperAdmin,
        isTwoStepVerified,
        twoStepSetupRequired,
        twoStepFailedAttempts,
        twoStepRemainingSeconds,
        verifyTwoStepCode,
        setupInitialTwoStepCode,
        authError,
        setAuthError,
        loginWithGoogle,
        logout,
        hasPermission,
        refreshProfile
      }}
    >
      {children}
    </AdminAuthContext.Provider>
  );
};

export const useAdminAuth = () => {
  const context = useContext(AdminAuthContext);
  if (!context) {
    throw new Error('useAdminAuth must be used within an AdminAuthProvider');
  }
  return context;
};
