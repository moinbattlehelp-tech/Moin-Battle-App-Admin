import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  User,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from 'firebase/auth';
import { auth, googleProvider } from '../firebase/config';
import { bootstrapSuperAdmin } from '../services/adminService';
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

// Exactly two authorized Admin accounts (verified Firebase Auth UID + verified email pairs)
export const PRIMARY_ADMIN = {
  uid: 'I0ZkTa5p4cgCTzpOV1tOyHLdVm82',
  email: 'moinbattlehelp@gmail.com',
  tier: 'primary' as const,
  label: 'Primary Admin'
};
export const SECONDARY_ADMIN = {
  uid: 'gVAbMBMPTDTVBdcCNOSxNnsNe',
  email: 'allgaming95110@gmail.com',
  tier: 'secondary' as const,
  label: 'Secondary Admin'
};
export const AUTHORIZED_ADMINS = [PRIMARY_ADMIN, SECONDARY_ADMIN] as const;

export const DESIGNATED_ADMIN_EMAIL = PRIMARY_ADMIN.email;
export const DESIGNATED_ADMIN_EMAILS = [PRIMARY_ADMIN.email, SECONDARY_ADMIN.email];
export const DESIGNATED_ADMIN_UID = PRIMARY_ADMIN.uid;
export const DESIGNATED_ADMIN_UIDS = [PRIMARY_ADMIN.uid, SECONDARY_ADMIN.uid];

export function getAuthorizedAdminEntry(
  email?: string | null,
  uid?: string | null,
  emailVerified: boolean = false
) {
  if (!uid || !email || emailVerified !== true) return null;
  const cleanUid = uid.trim();
  const cleanEmail = email.trim().toLowerCase();
  return AUTHORIZED_ADMINS.find((a) => a.uid === cleanUid && a.email === cleanEmail) || null;
}

const AUTH_REQUEST_TIMEOUT_MS = 15_000;
const FIREBASE_TOKEN_TIMEOUT_MS = 10_000;
const PROFILE_SYNC_TIMEOUT_MS = 8_000;
const SIGNOUT_TIMEOUT_MS = 5_000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)} seconds.`));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit,
  timeoutMs: number = AUTH_REQUEST_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
}

export function isAllowlistedSuperAdminIdentity(
  email?: string | null,
  uid?: string | null,
  emailVerified: boolean = false
): boolean {
  return Boolean(getAuthorizedAdminEntry(email, uid, emailVerified));
}

export const AdminAuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [adminProfile, setAdminProfile] = useState<AdminUser | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  // Authoritative Two-Step verification state comes strictly from backend APIs (never sessionStorage/localStorage)
  const [isTwoStepVerified, setIsTwoStepVerified] = useState<boolean>(false);
  const [sessionExpiresAt, setSessionExpiresAt] = useState<number>(0);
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
      setSessionExpiresAt(0);
      setIsTwoStepVerified(false);
      setAuthError('Your 2-Step Verification session expired. Please enter your 2-Step code again to continue.');
    };
    window.addEventListener(ADMIN_2SV_EXPIRED_EVENT, handleSessionExpired);
    return () => window.removeEventListener(ADMIN_2SV_EXPIRED_EVENT, handleSessionExpired);
  }, []);

  // Safely refresh an active 2-Step session shortly before its configured TTL expires.
  // Never logs the user out on transient network or Firestore quota (503) errors.
  useEffect(() => {
    if (!currentUser || !isTwoStepVerified || !sessionExpiresAt) return;
    const remainingMs = sessionExpiresAt - Date.now();
    if (remainingMs <= 0) return;

    const refreshLeadMs = Math.min(5 * 60_000, Math.max(60_000, Math.floor(remainingMs * 0.2)));
    const delayMs = Math.max(15_000, remainingMs - refreshLeadMs);
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const runRefresh = async () => {
      if (cancelled) return;
      try {
        const activeUser = auth.currentUser || currentUser;
        const idToken = await withTimeout(
          activeUser.getIdToken(),
          FIREBASE_TOKEN_TIMEOUT_MS,
          'Firebase ID token fetch'
        );
        const resp = await fetchWithTimeout(
          '/api/admin/two-step/refresh',
          {
            method: 'POST',
            credentials: 'include',
            headers: buildAdminApiHeaders(idToken, { 'Content-Type': 'application/json' })
          },
          AUTH_REQUEST_TIMEOUT_MS
        );
        if (cancelled) return;
        const data = await resp.json().catch(() => ({}));
        if (resp.ok && data.verified && data.sessionToken && data.csrfToken && data.expiresAt) {
          const nextExp = Number(data.expiresAt);
          setInMemoryAdminSession({
            sessionToken: String(data.sessionToken),
            csrfToken: String(data.csrfToken),
            expiresAt: nextExp,
            uid: activeUser.uid
          });
          setSessionExpiresAt(nextExp);
          return;
        }
        if (
          (resp.status === 403 && data?.errorCode === 'TWO_STEP_SESSION_REQUIRED') ||
          data?.errorCode === 'ACCOUNT_DISABLED' ||
          data?.errorCode === 'NOT_ALLOWLISTED'
        ) {
          clearInMemoryAdminSession();
          setSessionExpiresAt(0);
          setIsTwoStepVerified(false);
          setAuthError(
            data?.message || 'Your 2-Step Verification session expired. Please enter your 2-Step code again to continue.'
          );
          return;
        }
        // Transient failure (e.g. 503 quota / 5xx): keep current valid session alive and retry once before expiry
        if (sessionExpiresAt - Date.now() > 30_000) {
          retryTimer = setTimeout(() => {
            void runRefresh();
          }, Math.min(60_000, Math.max(15_000, sessionExpiresAt - Date.now() - 20_000)));
        }
      } catch {
        // Network blip during background refresh: do not force logout while current session is unexpired
        if (!cancelled && sessionExpiresAt - Date.now() > 30_000) {
          retryTimer = setTimeout(() => {
            void runRefresh();
          }, Math.min(60_000, Math.max(15_000, sessionExpiresAt - Date.now() - 20_000)));
        }
      }
    };

    const timer = setTimeout(() => {
      void runRefresh();
    }, delayMs);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [currentUser, isTwoStepVerified, sessionExpiresAt]);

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
      const statusRes = await fetchWithTimeout(
        '/api/admin/two-step/status',
        {
          method: 'GET',
          credentials: 'include',
          headers: buildAdminApiHeaders(idToken)
        },
        AUTH_REQUEST_TIMEOUT_MS
      );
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
        const nextExp = Number(data.expiresAt);
        setInMemoryAdminSession({
          sessionToken: String(data.sessionToken),
          csrfToken: String(data.csrfToken),
          expiresAt: nextExp,
          uid: firebaseUser.uid
        });
        setSessionExpiresAt(nextExp);
        setIsTwoStepVerified(true);
      } else {
        clearInMemoryAdminSession();
        setSessionExpiresAt(0);
        setIsTwoStepVerified(false);
      }
    } catch {
      clearInMemoryAdminSession();
      setSessionExpiresAt(0);
      setIsTwoStepVerified(false);
    }
  };

  // Securely verify admin status via trusted server-side ID token verification + Firestore admins/{uid}
  const runVerifyAndAuthorizeUser = async (firebaseUser: User): Promise<AdminUser | null> => {
    const authorizedEntry = getAuthorizedAdminEntry(
      firebaseUser.email,
      firebaseUser.uid,
      firebaseUser.emailVerified
    );
    const isDesignatedSuperAdmin = Boolean(authorizedEntry);

    // Reject unverified Google emails before calling the backend verification endpoint
    if (!firebaseUser.email || firebaseUser.emailVerified !== true) {
      clearInMemoryAdminSession();
      setIsTwoStepVerified(false);
      try {
        await withTimeout(signOut(auth), SIGNOUT_TIMEOUT_MS, 'Firebase sign-out');
      } catch {
        // ignore signout errors or timeouts
      }
      setCurrentUser(null);
      setAdminProfile(null);
      setIsLoading(false);
      const attemptedEmail = firebaseUser.email ? ` (${firebaseUser.email})` : '';
      console.warn(
        `[Security] Unverified Google login attempt blocked: ${firebaseUser.email} (UID: ${firebaseUser.uid}, verified: ${firebaseUser.emailVerified})`
      );
      setAuthError(
        `Access Denied. This Google account${attemptedEmail} is not authorized to access the Moin Battle Admin Panel.`
      );
      return null;
    }

    const requestVerifySession = async (token: string) => {
      const res = await fetchWithTimeout(
        '/api/admin/verify-session',
        {
          method: 'POST',
          credentials: 'include',
          redirect: 'manual',
          headers: buildAdminApiHeaders(token, { 'Content-Type': 'application/json' })
        },
        AUTH_REQUEST_TIMEOUT_MS
      );
      const isRedirect = res.type === 'opaqueredirect' || res.redirected;
      const contentType = String(res.headers.get('content-type') || '').toLowerCase();
      let body: Record<string, any> = {};
      let isJson = false;
      if (!isRedirect) {
        try {
          const parsed = await res.json();
          if (parsed && typeof parsed === 'object') {
            body = parsed;
            isJson = contentType.includes('application/json') || typeof parsed.authorized === 'boolean';
          }
        } catch {
          body = {};
          isJson = false;
        }
      }
      return { res, body, isRedirect, isJson, contentType };
    };

    try {
      // 1. Obtain fresh Firebase ID token (bounded timeout; retry once with force refresh on 401)
      let idToken = await withTimeout(
        firebaseUser.getIdToken(),
        FIREBASE_TOKEN_TIMEOUT_MS,
        'Firebase ID token fetch'
      );

      // 2. Verify with trusted server-side endpoint (/api/admin/verify-session)
      let serverAuthResult: {
        authorized?: boolean;
        isSuperAdmin?: boolean;
        role?: string;
        adminTier?: 'primary' | 'secondary';
        permissions?: string[];
        name?: string;
        twoStepVerified?: boolean;
        twoStepSetupRequired?: boolean;
        twoStepLocked?: boolean;
        twoStepFailedAttempts?: number;
        twoStepRemainingSeconds?: number;
        sessionToken?: string;
        csrfToken?: string;
        expiresAt?: number;
        errorCode?: string;
        message?: string;
      } | null = null;
      let serverHttpStatus: number | null = null;
      let serverNetworkError = false;
      let serverTimedOut = false;
      let serverRedirected = false;
      let serverNonJsonResponse = false;
      let serverContentType = '';

      try {
        let attempt = await requestVerifySession(idToken);
        if (!attempt.isRedirect && attempt.res.status === 401) {
          idToken = await withTimeout(
            firebaseUser.getIdToken(true),
            FIREBASE_TOKEN_TIMEOUT_MS,
            'Firebase ID token refresh'
          );
          attempt = await requestVerifySession(idToken);
        }
        serverHttpStatus = attempt.res.status;
        serverRedirected = attempt.isRedirect;
        serverContentType = attempt.contentType;
        serverNonJsonResponse = !attempt.isRedirect && !attempt.isJson;
        if (!attempt.isRedirect && attempt.isJson) {
          serverAuthResult = attempt.body;
        } else {
          serverAuthResult = null;
        }
      } catch (serverErr) {
        const isAbort =
          (serverErr instanceof DOMException && serverErr.name === 'AbortError') ||
          (serverErr instanceof Error &&
            (serverErr.name === 'AbortError' || serverErr.message.toLowerCase().includes('timed out')));
        if (isAbort) {
          serverTimedOut = true;
        } else {
          serverNetworkError = true;
        }
        console.warn('[Security] Server session verification notice:', serverErr);
      }

      // 3. Build authoritative profile from the server-verified response (avoids duplicate client Firestore reads)
      let profile: AdminUser | null = null;
      if (serverAuthResult?.authorized === true) {
        if (isDesignatedSuperAdmin && authorizedEntry) {
          profile = {
            uid: authorizedEntry.uid,
            email: authorizedEntry.email,
            name: serverAuthResult.name || firebaseUser.displayName || authorizedEntry.label,
            role: 'super_admin',
            active: true,
            permissions: Array.isArray(serverAuthResult.permissions) ? serverAuthResult.permissions : ['all'],
            createdAt: new Date().toISOString()
          };
          try {
            const synced = await withTimeout(
              bootstrapSuperAdmin({
                uid: authorizedEntry.uid,
                email: authorizedEntry.email,
                displayName: firebaseUser.displayName || profile.name || authorizedEntry.label,
                adminTier: authorizedEntry.tier
              }),
              PROFILE_SYNC_TIMEOUT_MS,
              'Firestore admin profile sync'
            );
            profile = {
              ...profile,
              ...synced,
              role: 'super_admin',
              active: true
            };
          } catch (bootErr) {
            console.warn('[Security] Non-fatal warning provisioning allowlisted super admin:', bootErr);
          }
        } else {
          // Provisioned staff profile: strictly enforce server-verified role & permissions (never escalate to super_admin)
          const serverRole = serverAuthResult.role === 'admin' ? 'admin' : 'staff';
          const serverPermissions = Array.isArray(serverAuthResult.permissions)
            ? serverAuthResult.permissions
            : [];
          profile = {
            uid: firebaseUser.uid,
            email: (firebaseUser.email || '').toLowerCase(),
            name: serverAuthResult.name || firebaseUser.displayName || 'Staff Member',
            role: serverRole as AdminRole,
            active: true,
            permissions: serverPermissions,
            createdAt: new Date().toISOString()
          };
        }
      }

      // 4. Strict Authorization Check: must be explicitly verified by server authorization
      const isAuthorizedAdmin = Boolean(
        serverAuthResult?.authorized === true &&
        profile &&
        profile.active !== false
      );

      if (isAuthorizedAdmin && profile) {
        setCurrentUser(firebaseUser);
        setAdminProfile(profile);
        setAuthError(null);
        if (serverAuthResult?.twoStepVerified && serverAuthResult.sessionToken && serverAuthResult.csrfToken && serverAuthResult.expiresAt) {
          const nextExp = Number(serverAuthResult.expiresAt);
          setInMemoryAdminSession({
            sessionToken: String(serverAuthResult.sessionToken),
            csrfToken: String(serverAuthResult.csrfToken),
            expiresAt: nextExp,
            uid: firebaseUser.uid
          });
          setSessionExpiresAt(nextExp);
          setTwoStepSetupRequired(Boolean(serverAuthResult.twoStepSetupRequired));
          setIsTwoStepVerified(true);
        } else if (
          typeof serverAuthResult?.twoStepFailedAttempts === 'number' &&
          typeof serverAuthResult?.twoStepRemainingSeconds === 'number'
        ) {
          // Apply server-provided lockout state directly without firing a redundant /api/admin/two-step/status call
          setTwoStepSetupRequired(Boolean(serverAuthResult.twoStepSetupRequired));
          setTwoStepFailedAttempts(Number(serverAuthResult.twoStepFailedAttempts || 0));
          const remSec = Number(serverAuthResult.twoStepRemainingSeconds || 0);
          if (remSec > 0) {
            setTwoStepLockoutUntil(Date.now() + remSec * 1000);
            setTwoStepRemainingSeconds(remSec);
          } else {
            setTwoStepLockoutUntil(0);
            setTwoStepRemainingSeconds(0);
          }
          clearInMemoryAdminSession();
          setSessionExpiresAt(0);
          setIsTwoStepVerified(false);
        } else {
          setTwoStepSetupRequired(Boolean(serverAuthResult?.twoStepSetupRequired));
          await syncServerTwoStepStatus(firebaseUser, idToken);
        }
        return profile;
      }

      clearInMemoryAdminSession();
      setSessionExpiresAt(0);
      setIsTwoStepVerified(false);
      const isDefinitiveAuthRejection =
        serverAuthResult?.errorCode === 'ACCOUNT_DISABLED' ||
        (serverHttpStatus === 403 &&
          (serverAuthResult?.errorCode === 'NOT_ALLOWLISTED' ||
            serverAuthResult?.errorCode === 'EMAIL_NOT_VERIFIED')) ||
        serverHttpStatus === 401 ||
        (serverAuthResult?.authorized === true && profile?.active === false);

      if (isDefinitiveAuthRejection) {
        try {
          await withTimeout(signOut(auth), SIGNOUT_TIMEOUT_MS, 'Firebase sign-out');
        } catch {
          // ignore signout errors or timeouts
        }
        setCurrentUser(null);
      } else {
        // Keep the valid Firebase Auth session intact on transient network/timeout/5xx/quota failures
        setCurrentUser(firebaseUser);
      }
      setAdminProfile(null);

      if (serverTimedOut) {
        setAuthError(
          'Admin verification timed out after 15 seconds. Please check your connection or confirm the backend API (/api/admin/verify-session) is responding, then try signing in again.'
        );
      } else if (serverRedirected) {
        console.warn('[Security] /api/admin/verify-session was redirected (proxy/cookie check).');
        setAuthError(
          'Session verification was redirected by the browser preview proxy (session cookie missing or blocked). Please refresh the page or open the app in a full browser tab, then sign in again.'
        );
      } else if (serverHttpStatus === 404) {
        setAuthError(
          'Admin verification API (/api/admin/verify-session) returned HTTP 404 Not Found. Verify the backend serverless function and vercel.json are deployed to production.'
        );
      } else if (serverNetworkError) {
        setAuthError(
          'Unable to reach the Admin verification server (network error). Please check your internet connection and try again.'
        );
      } else if (serverHttpStatus !== null && serverHttpStatus >= 500) {
        if (serverAuthResult?.message) {
          const codeTag = serverAuthResult.errorCode ? `${serverAuthResult.errorCode}` : 'SERVER_ERROR';
          setAuthError(`${serverAuthResult.message} (HTTP ${serverHttpStatus}: ${codeTag})`);
        } else if (serverNonJsonResponse) {
          const typeLabel = serverContentType || 'non-JSON';
          console.warn(
            `[Security] /api/admin/verify-session crashed with non-JSON HTTP ${serverHttpStatus} (${typeLabel})`
          );
          setAuthError(
            `Admin verification server returned a server error (HTTP ${serverHttpStatus}, ${typeLabel}). Open /api/health and check Vercel Runtime Logs for details.`
          );
        } else {
          const codeTag = serverAuthResult?.errorCode ? `: ${serverAuthResult.errorCode}` : '';
          setAuthError(
            `Admin verification server error (HTTP ${serverHttpStatus}${codeTag}). Please refresh and try again.`
          );
        }
      } else if (serverNonJsonResponse) {
        const typeLabel = serverContentType || 'non-JSON';
        console.warn(
          `[Security] /api/admin/verify-session returned non-JSON response: HTTP ${serverHttpStatus} (${typeLabel})`
        );
        setAuthError(
          `Admin verification server returned an unexpected response (HTTP ${serverHttpStatus}, ${typeLabel}). Please ensure the backend server is running and reload the app.`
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
      } else if (serverHttpStatus === 403 && serverAuthResult?.errorCode === 'NOT_ALLOWLISTED') {
        const attemptedEmail = firebaseUser.email ? ` (${firebaseUser.email})` : '';
        console.warn(
          `[Security] Unauthorized Google login attempt blocked: ${firebaseUser.email} (UID: ${firebaseUser.uid}, verified: ${firebaseUser.emailVerified})`
        );
        setAuthError(
          `Access Denied. This Google account${attemptedEmail} is not authorized to access the Moin Battle Admin Panel.`
        );
      } else if (serverAuthResult?.authorized === true && profile?.active === false) {
        setAuthError('This Admin profile is currently marked inactive. Contact a Super Admin.');
      } else {
        const codeSuffix = serverAuthResult?.errorCode ? `: ${serverAuthResult.errorCode}` : '';
        console.warn(
          `[Security] Unexpected verify-session failure: HTTP ${serverHttpStatus}${codeSuffix}`
        );
        setAuthError(
          serverAuthResult?.message ||
            `Unable to verify Admin session (HTTP ${serverHttpStatus ?? 'unknown'}${codeSuffix}). Please refresh and try again.`
        );
      }
      return null;
    } catch (err) {
      console.error('[Security] Admin verification error:', err);
      clearInMemoryAdminSession();
      setSessionExpiresAt(0);
      setIsTwoStepVerified(false);
      // Do not terminate a valid Firebase Auth session on transient client/network errors or timeouts
      setCurrentUser(firebaseUser);
      setAdminProfile(null);
      const isTimeout = err instanceof Error && err.message.toLowerCase().includes('timed out');
      setAuthError(
        isTimeout
          ? 'Admin verification timed out after 15 seconds. Please check your connection and try signing in again.'
          : 'Unable to complete Admin verification right now. Please try signing in again.'
      );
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
    let authStateResolved = false;
    const safetyTimer = setTimeout(() => {
      if (!authStateResolved) {
        console.warn('[Security] onAuthStateChanged did not respond within 15s.');
        clearInMemoryAdminSession();
        setIsTwoStepVerified(false);
        setCurrentUser(null);
        setAdminProfile(null);
        setAuthError('Authentication check timed out after 15 seconds. Please refresh and sign in again.');
        setIsLoading(false);
      }
    }, AUTH_REQUEST_TIMEOUT_MS);

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      authStateResolved = true;
      clearTimeout(safetyTimer);
      await verifyAndAuthorizeUser(user);
    });

    return () => {
      clearTimeout(safetyTimer);
      unsubscribe();
    };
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
      const idToken = await withTimeout(activeUser.getIdToken(), FIREBASE_TOKEN_TIMEOUT_MS, 'Firebase ID token fetch');
      const resp = await fetchWithTimeout(
        '/api/admin/two-step/verify',
        {
          method: 'POST',
          credentials: 'include',
          headers: buildAdminApiHeaders(idToken, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({ code: cleaned })
        },
        AUTH_REQUEST_TIMEOUT_MS
      );
      const data = await resp.json().catch(() => ({}));

      if (data.setupRequired) {
        setTwoStepSetupRequired(true);
        setAuthError(data.message || 'Initial 2-Step Verification secret must be configured by a Super Admin.');
        return false;
      }

      if (resp.ok && data.verified && data.sessionToken && data.csrfToken && data.expiresAt) {
        const nextExp = Number(data.expiresAt);
        setInMemoryAdminSession({
          sessionToken: String(data.sessionToken),
          csrfToken: String(data.csrfToken),
          expiresAt: nextExp,
          uid: activeUser.uid
        });
        setSessionExpiresAt(nextExp);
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
    } catch (err) {
      const isTimeout =
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && (err.name === 'AbortError' || err.message.toLowerCase().includes('timed out')));
      setAuthError(
        isTimeout
          ? '2-Step Verification timed out after 15 seconds. Please try again.'
          : 'Unable to reach server for 2-Step Verification. Please try again.'
      );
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
      const idToken = await withTimeout(activeUser.getIdToken(), FIREBASE_TOKEN_TIMEOUT_MS, 'Firebase ID token fetch');
      const resp = await fetchWithTimeout(
        '/api/admin/two-step/setup',
        {
          method: 'POST',
          credentials: 'include',
          headers: buildAdminApiHeaders(idToken, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({ code: cleaned })
        },
        AUTH_REQUEST_TIMEOUT_MS
      );
      const data = await resp.json().catch(() => ({}));

      if (resp.ok && data.verified && data.sessionToken && data.csrfToken && data.expiresAt) {
        const nextExp = Number(data.expiresAt);
        setInMemoryAdminSession({
          sessionToken: String(data.sessionToken),
          csrfToken: String(data.csrfToken),
          expiresAt: nextExp,
          uid: activeUser.uid
        });
        setSessionExpiresAt(nextExp);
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
    } catch (err) {
      const isTimeout =
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && (err.name === 'AbortError' || err.message.toLowerCase().includes('timed out')));
      setAuthError(
        isTimeout
          ? 'Two-Step setup timed out after 15 seconds. Please try again.'
          : 'Unable to reach server to initialize Two-Step Verification.'
      );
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
    setSessionExpiresAt(0);
    setIsTwoStepVerified(false);
    setTwoStepSetupRequired(false);

    try {
      const activeUser = currentUser || auth.currentUser;
      const idToken = activeUser
        ? await withTimeout(activeUser.getIdToken(), SIGNOUT_TIMEOUT_MS, 'Firebase token').catch(() => '')
        : '';
      await fetchWithTimeout(
        '/api/admin/two-step/logout',
        {
          method: 'POST',
          credentials: 'include',
          headers: idToken
            ? buildAdminApiHeaders(idToken, { 'Content-Type': 'application/json' })
            : { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }
        },
        SIGNOUT_TIMEOUT_MS
      ).catch(() => {});
    } finally {
      clearInMemoryAdminSession();
    }

    try {
      await withTimeout(signOut(auth), SIGNOUT_TIMEOUT_MS, 'Firebase sign-out');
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
    if (isAllowlistedSuperAdminIdentity(currentUser.email, currentUser.uid, currentUser.emailVerified)) {
      return true;
    }
    const perms = Array.isArray(adminProfile.permissions) ? adminProfile.permissions : [];
    return perms.includes('all') || perms.includes(permission);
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
    currentUser.emailVerified === true
  );

  const isSuperAdmin = Boolean(
    currentUser &&
    adminProfile &&
    adminProfile.active !== false &&
    isAllowlistedSuperAdminIdentity(currentUser.email, currentUser.uid, currentUser.emailVerified)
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
