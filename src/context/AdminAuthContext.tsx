import React, { createContext, useContext, useEffect, useState } from 'react';
import { 
  User, 
  signInWithPopup, 
  signOut, 
  onAuthStateChanged 
} from 'firebase/auth';
import { auth, googleProvider } from '../firebase/config';
import { getAdminProfile, bootstrapSuperAdmin } from '../services/adminService';
import { AdminUser, AdminRole } from '../types';

interface AdminAuthContextType {
  currentUser: User | null;
  adminProfile: AdminUser | null;
  isLoading: boolean;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  isTwoStepVerified: boolean;
  twoStepFailedAttempts: number;
  twoStepRemainingSeconds: number;
  verifyTwoStepCode: (code: string) => boolean;
  authError: string | null;
  setAuthError: (err: string | null) => void;
  loginWithGoogle: (preEnteredTwoStepCode?: string) => Promise<void>;
  logout: () => Promise<void>;
  hasPermission: (permission: string) => boolean;
  refreshProfile: () => Promise<void>;
}

const AdminAuthContext = createContext<AdminAuthContextType | undefined>(undefined);

export const TWO_STEP_VERIFICATION_CODE = 'Kajal';
const TWO_STEP_STORAGE_KEY = 'moin_battle_admin_2step_verified';
const TWO_STEP_FAILED_ATTEMPTS_KEY = 'moin_battle_admin_2step_failed_attempts';
const TWO_STEP_LOCKOUT_UNTIL_KEY = 'moin_battle_admin_2step_lockout_until';
const MAX_LOCKOUT_SECONDS = 24 * 60 * 60; // 24 hours (86400 seconds)

export function getLockoutDurationForTier(tier: number): number {
  if (tier <= 0) return 30;
  // tier 1 (3 failures) = 30s, tier 2 (6 failures) = 60s, tier 3 (9 failures) = 120s ... up to 24 hours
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
export const DESIGNATED_ADMIN_UIDS = ['eezF2XrzTnbmxOhaYNRdaZwgl233', '4OW4PUFY6sZsT6mwRdpSVs38b7s1', 'caIhHZFviNYTIvdjpoZGDR2JPlb2', 'I0ZkTa5p4cgCTzpOV1tOyHLdVm82'];

export function isAllowlistedSuperAdminIdentity(email?: string | null, uid?: string | null, emailVerified: boolean = true): boolean {
  if (uid && DESIGNATED_ADMIN_UIDS.includes(uid)) return true;
  if (email && emailVerified && DESIGNATED_ADMIN_EMAILS.includes(email.toLowerCase())) return true;
  return false;
}

export const AdminAuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [adminProfile, setAdminProfile] = useState<AdminUser | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isTwoStepVerified, setIsTwoStepVerified] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(TWO_STEP_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [twoStepFailedAttempts, setTwoStepFailedAttempts] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(TWO_STEP_FAILED_ATTEMPTS_KEY);
      return saved ? Math.max(0, parseInt(saved, 10) || 0) : 0;
    } catch {
      return 0;
    }
  });
  const [twoStepLockoutUntil, setTwoStepLockoutUntil] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(TWO_STEP_LOCKOUT_UNTIL_KEY);
      return saved ? Math.max(0, parseInt(saved, 10) || 0) : 0;
    } catch {
      return 0;
    }
  });
  const [twoStepRemainingSeconds, setTwoStepRemainingSeconds] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(TWO_STEP_LOCKOUT_UNTIL_KEY);
      const until = saved ? parseInt(saved, 10) || 0 : 0;
      return until > Date.now() ? Math.ceil((until - Date.now()) / 1000) : 0;
    } catch {
      return 0;
    }
  });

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

  // Securely verify admin status via trusted server-side ID token verification + Firestore admins/{uid}
  const verifyAndAuthorizeUser = async (firebaseUser: User | null): Promise<AdminUser | null> => {
    if (!firebaseUser) {
      setCurrentUser(null);
      setAdminProfile(null);
      setIsLoading(false);
      return null;
    }

    const isDesignatedSuperAdmin = isAllowlistedSuperAdminIdentity(
      firebaseUser.email,
      firebaseUser.uid,
      firebaseUser.emailVerified
    );

    try {
      // 1. Obtain fresh Firebase ID token
      const idToken = await firebaseUser.getIdToken();

      // 2. Verify with trusted server-side endpoint (/api/admin/verify-session)
      let serverAuthResult: {
        authorized?: boolean;
        isSuperAdmin?: boolean;
        role?: string;
        permissions?: string[];
        name?: string;
      } | null = null;

      try {
        const res = await fetch('/api/admin/verify-session', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${idToken}`
          }
        });
        if (res.ok) {
          serverAuthResult = await res.json();
        }
      } catch (serverErr) {
        console.warn('[Security] Server session verification notice:', serverErr);
      }

      // 3. Fetch record from secure admins/{uid} / adminUsers/{uid} collection
      let profile: AdminUser | null = null;
      try {
        profile = await getAdminProfile(firebaseUser.uid);
      } catch (readErr) {
        console.warn('[Security] Non-fatal warning reading admin profile:', readErr);
      }

      // 4. If user is a designated allowlisted Super Admin, always ensure their adminUsers/admins record is synced & active
      if (isDesignatedSuperAdmin) {
        try {
          const synced = await bootstrapSuperAdmin({
            uid: firebaseUser.uid,
            email: firebaseUser.email || DESIGNATED_ADMIN_EMAIL,
            displayName: firebaseUser.displayName || profile?.name || 'Super Admin',
            twoStepCode: profile?.twoStepCode
          });
          profile = {
            ...(profile || {}),
            ...synced,
            twoStepCode: profile?.twoStepCode || synced.twoStepCode
          };
        } catch (bootErr) {
          console.warn('[Security] Non-fatal warning provisioning allowlisted super admin:', bootErr);
        }
      }

      if (!profile && serverAuthResult?.authorized) {
        profile = {
          uid: firebaseUser.uid,
          email: (firebaseUser.email || '').toLowerCase(),
          name: serverAuthResult.name || firebaseUser.displayName || 'Administrator',
          role: (serverAuthResult.role as AdminRole) || (serverAuthResult.isSuperAdmin ? 'super_admin' : 'staff'),
          active: true,
          permissions: Array.isArray(serverAuthResult.permissions) ? serverAuthResult.permissions : ['all'],
          createdAt: new Date().toISOString()
        };
      }

      // 5. Strict Authorization Check:
      // Must be verified by server allowlist OR exist in admins/{uid} / adminUsers/{uid} with active !== false
      const isAuthorizedAdmin = Boolean(
        profile &&
        profile.active !== false &&
        (
          serverAuthResult?.authorized === true ||
          profile.role === 'super_admin' ||
          profile.role === 'admin' ||
          (Array.isArray(profile.permissions) && profile.permissions.length > 0) ||
          isDesignatedSuperAdmin
        )
      );

      if (isAuthorizedAdmin && profile) {
        setCurrentUser(firebaseUser);
        setAdminProfile(profile);
        setAuthError(null);
        return profile;
      } else {
        console.warn(`[Security] Unauthorized Google login attempt blocked: ${firebaseUser.email} (UID: ${firebaseUser.uid})`);
        await signOut(auth);
        setCurrentUser(null);
        setAdminProfile(null);
        setAuthError('Access Denied. This Google account is not authorized to access the Moin Battle Admin Panel.');
        return null;
      }
    } catch (err) {
      console.error('[Security] Admin verification error:', err);
      try {
        await signOut(auth);
      } catch {
        // ignore signout errors
      }
      setCurrentUser(null);
      setAdminProfile(null);
      setAuthError('Access Denied. This Google account is not authorized to access the Moin Battle Admin Panel.');
      return null;
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      await verifyAndAuthorizeUser(user);
    });

    return () => unsubscribe();
  }, []);

  const verifyTwoStepCode = (
    code: string,
    targetProfile?: AdminUser | null,
    targetUser?: User | null
  ): boolean => {
    if (twoStepLockoutUntil > Date.now()) {
      const rem = Math.ceil((twoStepLockoutUntil - Date.now()) / 1000);
      setTwoStepRemainingSeconds(rem);
      setAuthError(`2-Step Verification is locked due to wrong attempts. Please wait ${formatLockoutDuration(rem)}.`);
      return false;
    }

    const cleaned = (code || '').trim();
    const activeProfile = targetProfile !== undefined ? targetProfile : adminProfile;
    const activeUser = targetUser !== undefined ? targetUser : currentUser;

    const assignedStaffCode = activeProfile?.twoStepCode?.trim();
    const isDesignatedMaster = isAllowlistedSuperAdminIdentity(
      activeUser?.email || activeProfile?.email,
      activeUser?.uid || activeProfile?.uid,
      activeUser ? activeUser.emailVerified : true
    );

    // If staff member has a specific 2-Step Verification Code assigned in Add Staff Member, validate against it.
    // Designated Super Admins can always use "Kajal" (or their custom code if set).
    const isCodeMatch = assignedStaffCode
      ? (
          cleaned.toLowerCase() === assignedStaffCode.toLowerCase() ||
          (isDesignatedMaster && cleaned.toLowerCase() === TWO_STEP_VERIFICATION_CODE.toLowerCase())
        )
      : cleaned.toLowerCase() === TWO_STEP_VERIFICATION_CODE.toLowerCase();

    if (cleaned.length > 0 && isCodeMatch) {
      setIsTwoStepVerified(true);
      setTwoStepFailedAttempts(0);
      setTwoStepLockoutUntil(0);
      setTwoStepRemainingSeconds(0);
      setAuthError(null);
      try {
        sessionStorage.setItem(TWO_STEP_STORAGE_KEY, 'true');
        localStorage.removeItem(TWO_STEP_FAILED_ATTEMPTS_KEY);
        localStorage.removeItem(TWO_STEP_LOCKOUT_UNTIL_KEY);
      } catch {
        // ignore storage errors
      }
      return true;
    }

    const nextAttempts = twoStepFailedAttempts + 1;
    setTwoStepFailedAttempts(nextAttempts);
    try {
      localStorage.setItem(TWO_STEP_FAILED_ATTEMPTS_KEY, String(nextAttempts));
    } catch {
      // ignore storage errors
    }

    if (nextAttempts % 3 === 0) {
      const tier = Math.floor(nextAttempts / 3);
      const lockoutSec = getLockoutDurationForTier(tier);
      const until = Date.now() + lockoutSec * 1000;
      setTwoStepLockoutUntil(until);
      setTwoStepRemainingSeconds(lockoutSec);
      try {
        localStorage.setItem(TWO_STEP_LOCKOUT_UNTIL_KEY, String(until));
      } catch {
        // ignore storage errors
      }
      setAuthError(
        `3 wrong attempts reached (${nextAttempts} total). Please wait ${formatLockoutDuration(lockoutSec)} before trying again.`
      );
    } else {
      setAuthError('Invalid Code. Try Again.');
    }
    return false;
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
        verifyTwoStepCode(preEnteredTwoStepCode, loadedProfile, cred.user);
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
    try {
      sessionStorage.removeItem(TWO_STEP_STORAGE_KEY);
    } catch {
      // ignore storage errors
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
    if (!adminProfile || !currentUser) return false;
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
        twoStepFailedAttempts,
        twoStepRemainingSeconds,
        verifyTwoStepCode,
        authError,
        setAuthError,
        loginWithGoogle,
        logout,
        hasPermission,
        refreshProfile,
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
