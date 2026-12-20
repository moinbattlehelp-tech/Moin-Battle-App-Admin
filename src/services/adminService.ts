import { 
  collection, 
  doc, 
  getDoc, 
  getDocFromServer,
  getDocs, 
  setDoc, 
  updateDoc, 
  deleteDoc,
  deleteField,
  query, 
  where, 
  orderBy, 
  limit, 
  serverTimestamp,
  writeBatch,
  runTransaction,
  onSnapshot,
  Timestamp,
  DocumentReference
} from 'firebase/firestore';
import { db, auth, storage, FIREBASE_PROJECT_ID, FIRESTORE_DATABASE_ID } from '../firebase/config';
import { ref as storageRef, uploadBytes, getDownloadURL } from 'firebase/storage';
import { handleFirestoreError, OperationType } from '../firebase/errors';
import { resolveHttpsQrCodeUrl, verifyHttpsImageUrlLoads } from '../utils/qrUploadUtils';
import { aggregateCumulativeLeaderboard, isTestOrDummyRecord } from '../utils/leaderboardUtils';
import { buildAdminApiHeaders, notifyTwoStepSessionExpired } from './adminSessionClient';
import { 
  AdminUser, 
  AdminRole,
  UserProfile, 
  Tournament, 
  TournamentType,
  TournamentStatus,
  TournamentRoom, 
  Wallet, 
  Transaction, 
  TransactionType,
  PaymentOrder, 
  DepositRequest, 
  WithdrawalRequest, 
  TournamentResult, 
  TournamentPlayerScore,
  JoinedParticipant,
  MatchFormat,
  PaymentOrderStatus,
  Announcement, 
  AnnouncementType,
  AnnouncementTarget,
  AppSettings,
  AdMobSettings,
  SupportTicket,
  SupportTicketReply,
  AdminNotificationAlert,
  AuditLog,
  LeaderboardEntry,
  AppContentItem,
  ContentStatus,
  SupportItem,
  SocialChannel,
  LegalPolicy,
  ManualUpiSettings,
  ActivePaymentGateway,
  PaymentGatewayControlState,
  PromoCode,
  PromoRedemption,
  PromoBalanceType,
  PromoEligibility,
  PromoAutoStatus,
  getPromoAutoStatus,
  SlideBanner,
  SlideBannerTargetType,
  TelegramPromoAnnouncement,
  TelegramPromoSettings
} from '../types';

// Admin audit logger
export async function logAdminAction(
  actionType: string,
  targetCollection: string,
  targetRecordId: string,
  reason: string = 'Administrative action',
  previousValues: Record<string, unknown> = {},
  updatedValues: Record<string, unknown> = {}
): Promise<void> {
  const currentUser = auth.currentUser;
  const auditId = 'audit_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
  const auditPath = 'auditLogs';

  const auditData: AuditLog = {
    id: auditId,
    auditId,
    adminUid: currentUser?.uid || 'system_admin',
    adminEmail: currentUser?.email || 'admin@moinbattle.com',
    actionType,
    targetRecordId,
    targetCollection,
    previousValues,
    updatedValues,
    reason,
    timestamp: new Date().toISOString(),
  };

  // Fire-and-forget audit persistence in the background so UI mutations return immediately
  void (async () => {
    try {
      await setDoc(doc(db, auditPath, auditId), auditData);
    } catch {
      // Fallback to appSettings/auditLogs_store if top-level auditLogs rule is restricted
      try {
        const storeRef = doc(db, 'appSettings', 'auditLogs_store');
        const snap = await getDoc(storeRef).catch(() => null);
        const existing = Array.isArray(snap?.data()?.items) ? snap!.data()!.items : [];
        const sanitizedAudit = {
          id: auditData.id,
          auditId: auditData.auditId,
          adminUid: auditData.adminUid,
          adminEmail: auditData.adminEmail,
          actionType: auditData.actionType,
          targetRecordId: auditData.targetRecordId,
          targetCollection: auditData.targetCollection,
          reason: auditData.reason,
          timestamp: auditData.timestamp
        };
        const updated = [sanitizedAudit, ...existing].slice(0, 80);
        await setDoc(storeRef, { items: updated, updatedAt: auditData.timestamp }, { merge: true }).catch(() => {});
      } catch {
        // Ignore non-fatal audit fallback error
      }
    }
  })();
}

// Ensure Firebase Auth session is active before any admin Firestore write
export function requireAuthenticatedAdmin(actionLabel: string = 'this administrative action') {
  const user = auth.currentUser;
  if (!user) {
    throw new Error(`Admin session expired or not signed in. Please login with an authorized Admin account before performing ${actionLabel}.`);
  }
  return user;
}

export function isFirestorePermissionError(err: unknown): boolean {
  if (!err) return false;
  const str = err instanceof Error ? err.message : String(err);
  return (
    str.includes('Missing or insufficient permissions') ||
    str.includes('PERMISSION_DENIED') ||
    str.includes('permission-denied') ||
    str.includes('insufficient permissions')
  );
}

// Clean user-friendly error formatting
export function formatUserFacingError(err: unknown): string {
  if (!err) return 'An unexpected error occurred.';
  const str = err instanceof Error ? err.message : String(err);
  const lower = str.toLowerCase();
  if (lower.includes('quota exceeded') || lower.includes('resource-exhausted')) {
    return 'Firestore daily quota exceeded. Free-tier quota resets tomorrow at midnight Pacific time.';
  }
  if (isFirestorePermissionError(str)) {
    return auth.currentUser
      ? `Permission denied by Firestore rules for ${auth.currentUser.email || auth.currentUser.uid}. Ensure your Admin account is active in admins/adminUsers.`
      : 'Permission denied. Please login as Admin.';
  }
  try {
    const parsed = JSON.parse(str);
    if (parsed && typeof parsed === 'object') {
      if (parsed.error && typeof parsed.error === 'string') {
        const parsedLower = parsed.error.toLowerCase();
        if (parsedLower.includes('quota exceeded') || parsedLower.includes('resource-exhausted')) {
          return 'Firestore daily quota exceeded. Free-tier quota resets tomorrow at midnight Pacific time.';
        }
        if (isFirestorePermissionError(parsed.error)) {
          const actor =
            auth.currentUser?.email ||
            auth.currentUser?.uid ||
            parsed.authInfo?.email ||
            parsed.authInfo?.userId;
          return actor
            ? `Permission denied by Firestore rules for ${actor}. Verify your staff account is active and has the required assigned permissions.`
            : 'Permission denied. Please login as Admin.';
        }
        return parsed.error;
      }
    }
  } catch {
    // string was not JSON, return as-is
  }
  return str;
}

// ----------------- ADMIN & ROLES -----------------
export async function getAdminProfile(uid: string): Promise<AdminUser | null> {
  let adminUsersData: Record<string, any> | null = null;
  let adminsData: Record<string, any> | null = null;

  // 1. Check adminUsers collection
  try {
    const snap = await getDoc(doc(db, 'adminUsers', uid));
    if (snap.exists()) {
      adminUsersData = snap.data();
    }
  } catch (error) {
    console.warn(`Non-fatal warning checking adminUsers/${uid}:`, error);
  }

  // 2. Check admins collection
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    if (snap.exists()) {
      adminsData = snap.data();
    }
  } catch (error) {
    console.warn(`Non-fatal warning checking admins/${uid}:`, error);
  }

  const merged = adminUsersData || adminsData ? { ...(adminUsersData || {}), ...(adminsData || {}) } : null;
  if (merged) {
    return {
      uid,
      email: merged.email || '',
      name: merged.name || merged.displayName || 'Admin',
      role: merged.role || 'admin',
      active: merged.active !== false,
      permissions: Array.isArray(merged.permissions) ? merged.permissions : ['all'],
      createdAt: merged.createdAt || new Date().toISOString(),
      ...merged,
      // Never expose plaintext 2-step codes on client profiles
      twoStepCode: undefined
    } as AdminUser;
  }

  return null;
}

export async function setStaffTwoStepCodeServer(targetUid: string, plainCode: string): Promise<void> {
  const currentUser = requireAuthenticatedAdmin('setting staff 2-Step Verification secret');
  const token = await currentUser.getIdToken();
  const resp = await fetch(`/api/admin/staff/${encodeURIComponent(targetUid)}/two-step`, {
    method: 'POST',
    credentials: 'include',
    headers: buildAdminApiHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ code: plainCode })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    if (resp.status === 403 && data?.errorCode === 'TWO_STEP_SESSION_REQUIRED') {
      notifyTwoStepSessionExpired();
    }
    throw new Error(data?.message || `Failed to save staff 2-Step secret (HTTP ${resp.status}).`);
  }
}

export interface StaffAuthRecoveryResult {
  ok: boolean;
  mode: 'inspect' | 'generate_reset_link';
  emailDispatched: boolean;
  account: {
    uid: string;
    email: string;
    emailVerified: boolean;
    disabled: boolean;
    providers: string[];
    hasPasswordProvider: boolean;
    hasGoogleProvider: boolean;
    lastSignInTime: string | null;
  };
  resetLink?: string;
  message?: string;
}

export async function recoverStaffAuthAccount(
  targetUid: string,
  mode: 'inspect' | 'generate_reset_link'
): Promise<StaffAuthRecoveryResult> {
  const currentUser = requireAuthenticatedAdmin('checking staff account recovery');
  const token = await currentUser.getIdToken();
  const resp = await fetch(`/api/admin/staff/${encodeURIComponent(targetUid)}/auth-recovery`, {
    method: 'POST',
    credentials: 'include',
    headers: buildAdminApiHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ mode })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || data?.ok !== true) {
    if (resp.status === 403 && data?.errorCode === 'TWO_STEP_SESSION_REQUIRED') {
      notifyTwoStepSessionExpired();
    }
    throw new Error(data?.message || `Staff auth recovery request failed (HTTP ${resp.status}).`);
  }
  return data as StaffAuthRecoveryResult;
}

export async function bootstrapSuperAdmin(user: {
  uid: string;
  email: string;
  displayName?: string | null;
  adminTier?: 'primary' | 'secondary';
}): Promise<AdminUser> {
  const nowIso = new Date().toISOString();
  const isPrimary =
    user.uid === 'I0ZkTa5p4cgCTzpOV1tOyHLdVm82' &&
    user.email.toLowerCase() === 'moinbattlehelp@gmail.com';
  const resolvedTier = user.adminTier || (isPrimary ? 'primary' : 'secondary');
  const adminData: AdminUser & Record<string, any> = {
    uid: user.uid,
    id: user.uid,
    email: user.email.toLowerCase(),
    name: user.displayName || user.email.split('@')[0],
    role: 'super_admin',
    adminTier: resolvedTier,
    isPrimaryAdmin: resolvedTier === 'primary',
    active: true,
    isActive: true,
    isAdmin: true,
    isSuperAdmin: true,
    status: 'active',
    permissions: ['all'],
    createdAt: nowIso,
    updatedAt: nowIso
  };

  // 1. Provision in adminUsers collection
  try {
    await setDoc(doc(db, 'adminUsers', user.uid), adminData, { merge: true });
  } catch {
    // Non-fatal if rules handle designated admin directly
  }

  // 2. Provision in admins collection
  try {
    await setDoc(doc(db, 'admins', user.uid), adminData, { merge: true });
  } catch {
    // Non-fatal if rules handle designated admin directly
  }

  // 3. Also ensure users/{uid} has isAdmin / role metadata for rules that check users/{uid}
  try {
    await setDoc(
      doc(db, 'users', user.uid),
      {
        uid: user.uid,
        email: user.email.toLowerCase(),
        role: 'super_admin',
        isAdmin: true,
        active: true,
        updatedAt: nowIso
      },
      { merge: true }
    );
  } catch {
    // Ignore if users rule forbids role field on self
  }

  await logAdminAction('BOOTSTRAP_SUPER_ADMIN', 'adminUsers', user.uid, 'Designated Super Admin verified & active in adminUsers & admins');
  return adminData;
}

export async function provisionStaffAdmin(adminData: AdminUser): Promise<void> {
  requireAuthenticatedAdmin('provisioning staff admin');
  const path = 'admins';
  const { twoStepCode: _stripPlainCode, ...safeAdminData } = adminData;
  const enrichedData = {
    ...safeAdminData,
    id: adminData.uid,
    active: adminData.active !== false,
    isActive: adminData.active !== false,
    isAdmin: true,
    status: adminData.active !== false ? 'active' : 'inactive',
    updatedAt: new Date().toISOString()
  };
  try {
    await setDoc(doc(db, path, adminData.uid), enrichedData, { merge: true });
    await setDoc(doc(db, 'adminUsers', adminData.uid), enrichedData, { merge: true }).catch(() => {});
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${path}/${adminData.uid}`);
  }
  if (typeof _stripPlainCode === 'string' && _stripPlainCode.trim()) {
    await setStaffTwoStepCodeServer(adminData.uid, _stripPlainCode.trim());
  }
  await logAdminAction(
    'PROVISION_STAFF_ROLE',
    'admins',
    adminData.uid,
    `Provisioned ${adminData.email} with ${adminData.permissions.length} features: ${adminData.permissions.join(', ')}`
  );
}

export async function toggleAdminActiveStatus(adminUid: string, active: boolean): Promise<void> {
  requireAuthenticatedAdmin('updating admin status');
  const path = 'admins';
  try {
    const adminRef = doc(db, path, adminUid);
    const updates = {
      active,
      updatedAt: new Date().toISOString()
    };
    await setDoc(adminRef, updates, { merge: true });
    await setDoc(doc(db, 'adminUsers', adminUid), updates, { merge: true }).catch(() => {});
    await logAdminAction('TOGGLE_ADMIN_STATUS', 'admins', adminUid, `Admin account active set to: ${active}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${path}/${adminUid}`);
  }
}

export async function deleteStaffAdmin(adminUid: string): Promise<void> {
  requireAuthenticatedAdmin('revoking staff access');
  const path = 'admins';
  try {
    const adminRef = doc(db, path, adminUid);
    const snap = await getDoc(adminRef);
    const prevData = snap.exists() ? snap.data() : {};
    await deleteDoc(adminRef);
    await deleteDoc(doc(db, 'adminUsers', adminUid)).catch(() => {});
    await logAdminAction('REVOKE_STAFF_ACCESS', 'admins', adminUid, `Revoked staff access for: ${prevData.email || adminUid}`, prevData, {});
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${path}/${adminUid}`);
  }
}

export async function updateStaffPermissions(
  adminUid: string,
  role: AdminRole,
  permissions: string[],
  twoStepCode?: string
): Promise<void> {
  requireAuthenticatedAdmin('updating staff permissions');
  const path = 'admins';
  let prevData: Record<string, any> = {};
  try {
    const adminRef = doc(db, path, adminUid);
    const snap = await getDoc(adminRef);
    prevData = snap.exists() ? snap.data() : {};
    const updates: Record<string, any> = {
      role,
      permissions,
      twoStepCode: deleteField(),
      updatedAt: new Date().toISOString()
    };
    await setDoc(adminRef, updates, { merge: true });
    await setDoc(doc(db, 'adminUsers', adminUid), updates, { merge: true }).catch(() => {});
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${path}/${adminUid}`);
  }
  if (typeof twoStepCode === 'string' && twoStepCode.trim()) {
    await setStaffTwoStepCodeServer(adminUid, twoStepCode.trim());
  }
  await logAdminAction('UPDATE_STAFF_PERMISSIONS', 'admins', adminUid, `Updated permissions for ${prevData.email || adminUid} to: ${permissions.join(', ')}`, prevData, { role, permissions });
}

// ----------------- USER MANAGEMENT -----------------
const KNOWN_TEST_USER_IDS = new Set([
  'user_ff_akash99',
  'user_ff_rohit_god',
  'user_ff_samir_hax',
  'user_ff_priya_sniper'
]);

const KNOWN_TEST_USER_EMAILS = new Set([
  'akash.ffpro@gmail.com',
  'rohit.verma.ff@gmail.com',
  'samir.khan99@gmail.com',
  'priya.esports@gmail.com',
  'promotest_verify@moinbattle.com'
]);

const TEST_UID_PREFIX_RE =
  /^(user_ff_|user_player_|test[_-]|demo[_-]|dummy[_-]|sample[_-]|mock[_-]|fake[_-]|seed[_-]|promotest|promo_test)/i;

const TEST_UID_EXACT_RE =
  /^(test|testuser|test_user|demo|demouser|dummy|sample|mock|fake|promotest)\d*$/i;

const TEST_EMAIL_DOMAIN_RE =
  /@(example\.com|test\.com|moinbattle\.com|fake\.com|dummy\.com|demo\.com|mailinator\.com|tempmail\.[a-z]+)$/i;

const TEST_EMAIL_LOCAL_RE =
  /^(test|testuser|test_user|test\.user|demo|demouser|dummy|sample|fake|mock|promotest|promo_test)(\d*|[._-](user|player|account|verify|promo|test)\d*)?$/i;

const TEST_DISPLAY_NAME_RE =
  /^(test\s*user|test\s*player|test\s*account|demo\s*user|demo\s*player|dummy\s*user|sample\s*user|sample\s*player|promo\s*test|fake\s*user|mock\s*user)(\s*#?\d+)?$/i;

export function isTestOrSampleUser(u: Record<string, unknown> | UserProfile | null | undefined): boolean {
  if (!u || typeof u !== 'object') return true;
  const raw = u as Record<string, unknown>;

  if (
    raw.isTest === true ||
    raw.isTestUser === true ||
    raw.isDemo === true ||
    raw.isSample === true ||
    raw.isMock === true ||
    raw.isSeeded === true ||
    raw.isFake === true
  ) {
    return true;
  }

  const accountType = String(raw.accountType || raw.userType || raw.environment || '').trim().toLowerCase();
  if (accountType === 'test' || accountType === 'demo' || accountType === 'sample' || accountType === 'mock') {
    return true;
  }

  const uid = String(raw.uid || raw.id || raw.userId || '').trim();
  const uidLower = uid.toLowerCase();
  if (uidLower) {
    if (KNOWN_TEST_USER_IDS.has(uidLower)) return true;
    if (TEST_UID_PREFIX_RE.test(uid)) return true;
    if (TEST_UID_EXACT_RE.test(uid)) return true;
  }

  const email = String(raw.email || raw.userEmail || raw.mail || '').trim().toLowerCase();
  if (email) {
    if (KNOWN_TEST_USER_EMAILS.has(email)) return true;
    if (TEST_EMAIL_DOMAIN_RE.test(email)) return true;
    const localPart = email.split('@')[0] || '';
    if (TEST_EMAIL_LOCAL_RE.test(localPart)) return true;
  }

  const nameCandidates = [
    raw.fullName,
    raw.name,
    raw.userName,
    raw.displayName,
    raw.freeFireName,
    raw.ffName
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean);

  for (const nameVal of nameCandidates) {
    if (TEST_DISPLAY_NAME_RE.test(nameVal)) return true;
  }

  return false;
}

function filterRealPlayers(userProfiles: UserProfile[]): UserProfile[] {
  const adminEmailsSet = new Set(['moinbattlehelp@gmail.com', 'allgaming95110@gmail.com']);
  const adminUidsSet = new Set(['I0ZkTa5p4cgCTzpOV1tOyHLdVm82', 'gVAbMBMPTDTVBdcCNOSxNnsNe']);
  if (auth.currentUser?.uid) adminUidsSet.add(auth.currentUser.uid);
  if (auth.currentUser?.email) adminEmailsSet.add(auth.currentUser.email.toLowerCase());

  return userProfiles.filter((u) => {
    const raw = u as unknown as Record<string, unknown>;
    if (raw.isAdmin === true || raw.isSuperAdmin === true) return false;
    if (raw.role === 'admin' || raw.role === 'super_admin') return false;
    if (u.uid && adminUidsSet.has(u.uid)) return false;
    if (u.email && adminEmailsSet.has(u.email.toLowerCase())) return false;
    if (isTestOrSampleUser(u)) return false;
    return true;
  });
}

function mapRawUserDocument(
  docId: string,
  data: Record<string, any>,
  regMeta?: { ffName: string; ffUid: string; userName: string; email: string; phone: string }
): UserProfile {
  const uid = String(data.uid || data.userId || docId).trim();

  const resolvedFfName = String(
    data.freeFireName ||
    data.ffName ||
    data.ff_name ||
    data.ign ||
    data.inGameName ||
    data.in_game_name ||
    data.gameName ||
    regMeta?.ffName ||
    ''
  ).trim();

  const resolvedFfUid = String(
    data.freeFireUid ||
    data.ffUid ||
    data.ff_uid ||
    data.gameUid ||
    data.game_uid ||
    data.inGameUid ||
    data.in_game_uid ||
    data.uid_game ||
    regMeta?.ffUid ||
    ''
  ).trim();

  const resolvedFullName = String(
    data.fullName ||
    data.name ||
    data.userName ||
    data.user_name ||
    data.displayName ||
    data.display_name ||
    data.playerName ||
    regMeta?.userName ||
    (resolvedFfName ? resolvedFfName : 'Player')
  ).trim();

  const resolvedEmail = String(
    data.email ||
    data.userEmail ||
    data.mail ||
    regMeta?.email ||
    ''
  ).trim();

  const resolvedPhone = String(
    data.phone ||
    data.phoneNumber ||
    data.phone_number ||
    data.mobile ||
    data.mobileNumber ||
    data.mobile_number ||
    data.userPhone ||
    data.whatsappNumber ||
    data.whatsapp ||
    data.contactNumber ||
    data.contact ||
    regMeta?.phone ||
    ''
  ).trim();

  const toIsoIfTimestamp = (val: unknown): string => {
    if (!val) return '';
    if (typeof val === 'string') return val;
    if (typeof val === 'number' && Number.isFinite(val)) return new Date(val).toISOString();
    if (typeof (val as any)?.toDate === 'function') {
      try {
        return (val as any).toDate().toISOString();
      } catch {
        return '';
      }
    }
    return '';
  };

  return {
    ...data,
    id: docId,
    uid,
    fullName: resolvedFullName,
    userName: resolvedFullName,
    email: resolvedEmail,
    phone: resolvedPhone || undefined,
    freeFireName: resolvedFfName,
    ffName: resolvedFfName,
    freeFireUid: resolvedFfUid,
    ffUid: resolvedFfUid,
    accountStatus: data.accountStatus || 'active',
    kycStatus: data.kycStatus || 'not_submitted',
    totalMatches: Number(data.totalMatches || 0),
    createdAt: toIsoIfTimestamp(data.createdAt || data.created_at),
    updatedAt: toIsoIfTimestamp(data.updatedAt || data.updated_at),
  } as UserProfile;
}

export async function fetchUsersList(): Promise<UserProfile[]> {
  const path = 'users';
  try {
    // 1. Fetch real player records from 'users', enriched with 'profiles' and 'registrations' metadata
    const [usersSnap, profilesSnap, regSnap] = await Promise.all([
      getDocs(collection(db, path)),
      getDocs(collection(db, 'profiles')).catch(() => ({ docs: [] } as any)),
      getDocs(collection(db, 'registrations')).catch((err) => {
        console.warn('Non-fatal: could not query registrations for user metadata:', err);
        return { docs: [] } as any;
      })
    ]);

    // 2. Build map of user registration metadata from Android User App
    const regMetaMap = new Map<string, { ffName: string; ffUid: string; userName: string; email: string; phone: string }>();
    const regDocs = regSnap?.docs || [];
    for (const rDoc of regDocs) {
      const r = rDoc.data() || {};
      const uid = String(r.userId || r.uid || r.user_id || '').trim();
      const ffName = String(r.ffName || r.freeFireName || r.ign || r.inGameName || r.in_game_name || r.playerName || r.player_name || '').trim();
      const ffUid = String(r.ffUid || r.freeFireUid || r.gameUid || r.inGameUid || r.in_game_uid || r.uid_game || '').trim();
      const userName = String(r.userName || r.user_name || r.name || r.fullName || r.full_name || '').trim();
      const email = String(r.email || r.userEmail || r.user_email || '').trim();
      const phone = String(r.phone || r.phoneNumber || r.userPhone || '').trim();

      if (uid && (ffName || ffUid || userName || email)) {
        const existing = regMetaMap.get(uid);
        regMetaMap.set(uid, {
          ffName: ffName || existing?.ffName || '',
          ffUid: ffUid || existing?.ffUid || '',
          userName: userName || existing?.userName || '',
          email: email || existing?.email || '',
          phone: phone || existing?.phone || ''
        });
      }
    }

    const seenUserIds = new Set<string>();

    // 3. Map real user documents with rich fallbacks
    const userProfiles: UserProfile[] = usersSnap.docs.map((d) => {
      const data = d.data();
      const uid = String(data.uid || d.id).trim();
      seenUserIds.add(uid);
      seenUserIds.add(d.id);
      const regMeta = regMetaMap.get(uid) || regMetaMap.get(d.id);
      return mapRawUserDocument(d.id, data, regMeta);
    });

    // 4. Include real players present in 'profiles' who have a real email/phone/game profile
    for (const pDoc of profilesSnap?.docs || []) {
      const pData = pDoc.data() || {};
      const uid = String(pData.uid || pData.userId || pDoc.id).trim();
      if (uid && !seenUserIds.has(uid) && !seenUserIds.has(pDoc.id)) {
        const mapped = mapRawUserDocument(pDoc.id, pData, regMetaMap.get(uid));
        if (mapped.email || mapped.phone || mapped.freeFireUid) {
          seenUserIds.add(uid);
          seenUserIds.add(pDoc.id);
          userProfiles.push(mapped);
        }
      }
    }

    // 5. Return strictly real non-admin, non-test players
    return filterRealPlayers(userProfiles);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeToUsers(
  onUpdate: (users: UserProfile[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = 'users';
  return onSnapshot(
    collection(db, path),
    (snap) => {
      const mapped = snap.docs.map((d) => mapRawUserDocument(d.id, d.data()));
      onUpdate(filterRealPlayers(mapped));
    },
    (error) => {
      if (onError) onError(error);
    }
  );
}

/**
 * Permanently removes any seeded, demo, or test user documents from Firestore
 * (`users`, `profiles`, `wallets`) without touching any real player or admin accounts.
 */
export async function deleteTestUsersFromFirestore(): Promise<{
  deletedCount: number;
  deletedIds: string[];
}> {
  requireAuthenticatedAdmin('removing test user records');
  const adminEmailsSet = new Set(['moinbattlehelp@gmail.com', 'allgaming95110@gmail.com']);
  const adminUidsSet = new Set(['I0ZkTa5p4cgCTzpOV1tOyHLdVm82', 'gVAbMBMPTDTVBdcCNOSxNnsNe']);
  if (auth.currentUser?.uid) adminUidsSet.add(auth.currentUser.uid);
  if (auth.currentUser?.email) adminEmailsSet.add(auth.currentUser.email.toLowerCase());

  const testIds = new Set<string>();
  const deleteTargets: Array<{ col: string; id: string }> = [];

  for (const colName of ['users', 'profiles', 'wallets'] as const) {
    try {
      const snap = await getDocs(collection(db, colName));
      for (const d of snap.docs) {
        const data = d.data() || {};
        const uid = String(data.uid || data.userId || d.id).trim();
        const email = String(data.email || data.userEmail || '').trim().toLowerCase();
        if (adminUidsSet.has(uid) || adminUidsSet.has(d.id) || (email && adminEmailsSet.has(email))) {
          continue;
        }
        if (
          isTestOrSampleUser({ ...data, id: d.id, uid }) ||
          testIds.has(d.id) ||
          testIds.has(uid)
        ) {
          testIds.add(d.id);
          if (uid) testIds.add(uid);
          deleteTargets.push({ col: colName, id: d.id });
        }
      }
    } catch (err) {
      console.warn(`deleteTestUsersFromFirestore skip ${colName}:`, err);
    }
  }

  for (const target of deleteTargets) {
    await deleteDoc(doc(db, target.col, target.id)).catch((err) => {
      console.warn(`Could not delete ${target.col}/${target.id}:`, err);
    });
  }

  if (deleteTargets.length > 0) {
    void logAdminAction(
      'CLEANUP_TEST_USERS',
      'users',
      'batch',
      `Removed ${deleteTargets.length} test/sample user records (${Array.from(testIds).join(', ')})`
    );
  }

  return {
    deletedCount: deleteTargets.length,
    deletedIds: Array.from(testIds)
  };
}

export interface SupplementalUserActivityData {
  authUsers: Array<{
    uid: string;
    email: string;
    displayName: string;
    phoneNumber: string;
    lastSignInTime: string;
    lastRefreshTime: string;
    creationTime: string;
  }>;
  activityByUid: Record<string, { ms: number; iso: string; source: string }>;
  authAvailable: boolean;
}

/**
 * Fetches live user activity timestamps from Firebase Auth (lastRefreshTime / lastSignInTime via server),
 * users/{uid}/fcmTokens subcollections, profiles, daily spins, promo redemptions, and support tickets.
 */
export async function fetchSupplementalUserActivity(
  knownUserIds: string[] = []
): Promise<SupplementalUserActivityData> {
  const activityByUid: Record<string, { ms: number; iso: string; source: string }> = {};
  let authUsers: SupplementalUserActivityData['authUsers'] = [];
  let authAvailable = false;

  const parseMs = (raw: unknown): number => {
    if (!raw) return 0;
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw < 1e12 ? raw * 1000 : raw;
    if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? 0 : raw.getTime();
    if (typeof raw === 'object') {
      const obj = raw as Record<string, any>;
      if (typeof obj.toMillis === 'function') return obj.toMillis();
      if (typeof obj.seconds === 'number') return obj.seconds * 1000;
      if (typeof obj._seconds === 'number') return obj._seconds * 1000;
    }
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed) return 0;
      if (/^\d+$/.test(trimmed)) {
        const n = Number(trimmed);
        return n < 1e12 ? n * 1000 : n;
      }
      const d = Date.parse(trimmed);
      return Number.isNaN(d) ? 0 : d;
    }
    return 0;
  };

  const bump = (uid: string | undefined, rawTs: unknown, source: string) => {
    const cleanUid = String(uid || '').trim();
    const ms = parseMs(rawTs);
    if (!cleanUid || ms <= 0) return;
    const prev = activityByUid[cleanUid];
    if (!prev || ms > prev.ms) {
      activityByUid[cleanUid] = { ms, iso: new Date(ms).toISOString(), source };
    }
  };

  // 1. Server-side Firebase Auth + Admin Firestore activity (captures lastRefreshTime on every app open!)
  try {
    const token = await auth.currentUser?.getIdToken().catch(() => undefined);
    if (token) {
      const resp = await fetch('/api/admin/users-activity', {
        credentials: 'include',
        headers: buildAdminApiHeaders(token)
      });
      if (resp.ok) {
        const json = await resp.json();
        authAvailable = Boolean(json.authAvailable);
        if (Array.isArray(json.authUsers)) {
          authUsers = json.authUsers.filter((au: any) => !isTestOrSampleUser(au));
        }
        if (json.activityByUid && typeof json.activityByUid === 'object') {
          Object.entries(json.activityByUid as Record<string, any>).forEach(([uid, rec]) => {
            if (rec && typeof rec.ms === 'number' && rec.ms > 0) {
              bump(uid, rec.ms, String(rec.source || 'App Activity'));
            }
          });
        }
      }
    }
  } catch {
    // Non-fatal: continue with client Firestore fallbacks
  }

  // 2. Client Firestore supplemental collections (works even if Admin SDK ADC is not configured)
  const auxQueries: Array<{ col: string; source: string; fields: string[] }> = [
    {
      col: 'profiles',
      source: 'App Profile',
      fields: ['lastOnlineAt', 'lastOnline', 'lastActiveAt', 'lastActive', 'lastLoginAt', 'lastLogin', 'lastSeenAt', 'lastSeen', 'updatedAt', 'createdAt']
    },
    {
      col: 'userDailySpins',
      source: 'Daily Spin',
      fields: ['updatedAt', 'lastSpinAt', 'createdAt']
    },
    {
      col: 'user_daily_spins',
      source: 'Daily Spin',
      fields: ['updatedAt', 'lastSpinAt', 'createdAt']
    },
    {
      col: 'promoRedemptions',
      source: 'Promo Redeemed',
      fields: ['redeemedAt', 'createdAt', 'updatedAt']
    },
    {
      col: 'promo_redemptions',
      source: 'Promo Redeemed',
      fields: ['redeemedAt', 'createdAt', 'updatedAt']
    },
    {
      col: 'supportTickets',
      source: 'Support Ticket',
      fields: ['updatedAt', 'createdAt']
    }
  ];

  await Promise.all(
    auxQueries.map(async ({ col, source, fields }) => {
      try {
        const snap = await getDocs(collection(db, col));
        snap.docs.forEach((docSnap) => {
          const d = docSnap.data() || {};
          const uid = String(
            d.userId ||
              d.uid ||
              (col === 'profiles' ? docSnap.id : docSnap.id.includes('_') ? docSnap.id.split('_')[0] : '')
          ).trim();
          if (!uid) return;
          for (const f of fields) {
            if (d[f]) bump(uid, d[f], source);
          }
        });
      } catch {
        // Ignore missing/inaccessible optional collection
      }
    })
  );

  // 3. Check users/{uid}/fcmTokens subcollection in small parallel batches if server didn't already populate them
  const uniqueKnownUids = Array.from(new Set(knownUserIds.map((u) => String(u || '').trim()).filter(Boolean))).slice(0, 150);
  if (uniqueKnownUids.length > 0) {
    const CHUNK = 20;
    for (let i = 0; i < uniqueKnownUids.length; i += CHUNK) {
      const slice = uniqueKnownUids.slice(i, i + CHUNK);
      await Promise.all(
        slice.map(async (uid) => {
          try {
            const tokSnap = await getDocs(collection(db, 'users', uid, 'fcmTokens'));
            tokSnap.docs.forEach((tDoc) => {
              const td = tDoc.data() || {};
              bump(uid, td.updatedAt, 'App Device Sync');
              bump(uid, td.lastUsedAt, 'App Device Sync');
              bump(uid, td.lastActiveAt, 'App Device Sync');
              bump(uid, td.timestamp, 'App Device Sync');
              bump(uid, td.createdAt, 'App Device Sync');
            });
          } catch {
            // Ignore per-user subcollection error
          }
        })
      );
    }
  }

  return { authUsers, activityByUid, authAvailable };
}

/**
 * Real-time listener on `users` and `wallets` collections so Today's Active Users
 * reflects players coming online immediately without requiring a manual reload.
 */
export function subscribeToLiveUsersAndWallets(
  onUsersSnapshot: (rawUsersByUid: Record<string, Record<string, any>>) => void,
  onWalletsSnapshot: (rawWalletsByUid: Record<string, Record<string, any>>) => void
): () => void {
  const unsubUsers = onSnapshot(
    collection(db, 'users'),
    (snap) => {
      const map: Record<string, Record<string, any>> = {};
      snap.docs.forEach((d) => {
        const data = d.data() || {};
        const uid = String(data.uid || d.id).trim();
        map[uid] = { ...data, id: d.id, uid };
      });
      onUsersSnapshot(map);
    },
    () => {
      // Non-fatal
    }
  );

  const unsubWallets = onSnapshot(
    collection(db, 'wallets'),
    (snap) => {
      const map: Record<string, Record<string, any>> = {};
      snap.docs.forEach((d) => {
        const data = d.data() || {};
        const uid = String(data.userId || d.id).trim();
        map[uid] = { ...data, userId: uid };
      });
      onWalletsSnapshot(map);
    },
    () => {
      // Non-fatal
    }
  );

  return () => {
    unsubUsers();
    unsubWallets();
  };
}

export async function updateUserAccountStatus(
  userId: string, 
  status: 'active' | 'blocked' | 'suspended', 
  reason: string
): Promise<void> {
  const path = 'users';
  const userRef = doc(db, path, userId);
  const currentUser = auth.currentUser;

  try {
    const prevSnap = await getDoc(userRef);
    const prevData = prevSnap.data() || {};

    const updates: Partial<UserProfile> = {
      accountStatus: status,
      blockReason: status !== 'active' ? reason : '',
      blockedAt: status !== 'active' ? new Date().toISOString() : '',
      blockedBy: status !== 'active' ? (currentUser?.email || currentUser?.uid) : '',
      updatedAt: new Date().toISOString()
    };

    await updateDoc(userRef, updates);
    await logAdminAction(
      `USER_STATUS_${status.toUpperCase()}`,
      'users',
      userId,
      reason,
      { accountStatus: prevData.accountStatus },
      updates
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${path}/${userId}`);
  }
}

export async function updateUserPermittedDetails(
  userId: string,
  updates: {
    fullName?: string;
    freeFireName?: string;
    freeFireUid?: string;
    phone?: string;
  }
): Promise<void> {
  requireAuthenticatedAdmin('updating user profile details');
  const path = 'users';
  const userRef = doc(db, path, userId);

  try {
    const prevSnap = await getDoc(userRef);
    const prevData = prevSnap.exists() ? prevSnap.data() : {};
    const nowIso = new Date().toISOString();

    const safePayload: Record<string, any> = {
      updatedAt: nowIso
    };
    if (updates.fullName !== undefined) {
      safePayload.fullName = updates.fullName.trim();
      safePayload.userName = updates.fullName.trim();
      safePayload.name = updates.fullName.trim();
    }
    if (updates.freeFireName !== undefined) {
      safePayload.freeFireName = updates.freeFireName.trim();
      safePayload.ffName = updates.freeFireName.trim();
      safePayload.ign = updates.freeFireName.trim();
    }
    if (updates.freeFireUid !== undefined) {
      safePayload.freeFireUid = updates.freeFireUid.trim();
      safePayload.ffUid = updates.freeFireUid.trim();
    }
    if (updates.phone !== undefined) {
      const cleanedPhone = updates.phone.trim();
      safePayload.phone = cleanedPhone;
      safePayload.phoneNumber = cleanedPhone;
      safePayload.mobile = cleanedPhone;
      safePayload.mobileNumber = cleanedPhone;
    }

    await setDoc(userRef, safePayload, { merge: true });
    await logAdminAction(
      'UPDATE_USER_PROFILE',
      path,
      userId,
      'Updated permitted player profile fields',
      {
        fullName: prevData.fullName,
        freeFireName: prevData.freeFireName || prevData.ffName,
        freeFireUid: prevData.freeFireUid || prevData.ffUid,
        phone: prevData.phone
      },
      safePayload
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${path}/${userId}`);
  }
}

export async function fetchRecentRegistrations(maxCount: number = 25): Promise<JoinedParticipant[]> {
  try {
    const snap = await getDocs(collection(db, 'registrations'));
    const list: JoinedParticipant[] = snap.docs.map((d) => {
      const data = d.data() || {};
      const uid = String(data.userId || data.uid || data.playerId || d.id).trim();
      const ffName = String(data.ffName || data.freeFireName || data.ign || data.inGameName || data.playerName || '').trim();
      const ffUid = String(data.ffUid || data.freeFireUid || data.gameUid || '').trim();
      const userName = String(data.userName || data.fullName || data.name || ffName || 'Player').trim();
      const joinedAtRaw = data.joinedAt || data.registeredAt || data.createdAt || data.timestamp;
      let joinedAt = '';
      if (joinedAtRaw) {
        if (typeof joinedAtRaw.toDate === 'function') joinedAt = joinedAtRaw.toDate().toISOString();
        else if (typeof joinedAtRaw === 'number') joinedAt = new Date(joinedAtRaw > 1e11 ? joinedAtRaw : joinedAtRaw * 1000).toISOString();
        else if (typeof joinedAtRaw === 'string') joinedAt = joinedAtRaw;
      }
      const entryFee = Number(data.entryFeePaid ?? data.entryFee ?? 0);
      return {
        id: d.id,
        uid,
        userId: uid,
        playerName: userName,
        userName,
        fullName: userName,
        email: String(data.email || data.userEmail || ''),
        ffName,
        freeFireName: ffName,
        ffUid,
        freeFireUid: ffUid,
        tournamentId: String(data.tournamentId || data.matchId || ''),
        matchName: String(data.matchName || data.tournamentName || ''),
        slotNumber: Number(data.slotNumber || data.slot || 0) || undefined,
        entryFee,
        entryFeePaid: entryFee,
        status: String(data.status || 'confirmed'),
        kills: Number(data.kills ?? data.verifiedKills ?? 0),
        totalPrize: Number(data.totalPrize ?? data.totalReward ?? data.prize ?? 0),
        joinedAt
      };
    });

    return list
      .sort((a, b) => (new Date(b.joinedAt || 0).getTime() || 0) - (new Date(a.joinedAt || 0).getTime() || 0))
      .slice(0, maxCount);
  } catch {
    return [];
  }
}

// ----------------- TOURNAMENT MANAGEMENT -----------------

/**
 * Normalizes any tournament document from Firestore, supporting both
 * Admin Web fields and Firebase Console / Android User App fields
 * (e.g. title vs tournamentName, status vs tournamentStatus, scheduleTime Timestamp, etc.)
 */
export function normalizeTournamentDoc(id: string, raw: Record<string, any> = {}): Tournament {
  // Title / Tournament Name
  const tournamentName = String(
    raw.tournamentName ||
    raw.title ||
    raw.name ||
    raw.matchTitle ||
    raw.matchName ||
    raw.tournament_name ||
    `Tournament ${id.substring(0, 8)}`
  ).trim();

  // Description & Rules
  const description = String(raw.description || raw.desc || raw.info || '').trim();
  const matchRules = String(raw.matchRules || raw.rules || raw.match_rules || '').trim();

  // Media
  const posterUrl = String(
    raw.posterUrl ||
    raw.bannerUrl ||
    raw.banner ||
    raw.imageUrl ||
    raw.image ||
    raw.poster_url ||
    ''
  ).trim();

  // Game & Format
  // Game & Format
  const gameName = String(raw.gameName || raw.game || raw.game_name || 'Free Fire MAX').trim();
  const gameTitle = String(raw.gameTitle || raw.game_title || raw.gameName || raw.game || 'Free Fire MAX').trim();
  const tournamentType = (raw.tournamentType || raw.type || raw.matchType || raw.match_type || 'Squad') as TournamentType;
  const format = String(raw.format || raw.matchFormat || raw.vsType || raw.modeFormat || raw.gameFormat || '').trim();
  const mapName = String(raw.mapName || raw.map || raw.map_name || 'Bermuda').trim();
  const map = mapName;
  const matchNumber = Number(raw.matchNumber ?? raw.match_number ?? raw.matchNo ?? 1);
  const rawBooyahPrize = Number(raw.booyahPrize ?? raw.booyah_prize ?? raw.winnerPrize ?? raw.rankReward ?? 0);
  const explicitBooyahEnabled = raw.booyahPrizeEnabled ?? raw.booyah_prize_enabled;

  // Format detection
  const fmtLower = (format || tournamentName).toLowerCase();
  const isCsFormat =
    fmtLower.includes('clash squad') ||
    /^cs(\b|_|-)/.test(fmtLower) ||
    /\bcs\s*(1v1|1vs1|2v2|2vs2|4v4|4vs4)\b/.test(fmtLower) ||
    String(tournamentType).toLowerCase() === 'cs' ||
    String(tournamentType).toLowerCase() === 'clash squad';
  const isLwFormat = fmtLower.includes('lone wolf') || fmtLower.includes('lonewolf');
  const isClashOrLone = isCsFormat || isLwFormat || (fmtLower.includes('1vs1') && !fmtLower.includes('br')) || (fmtLower.includes('2vs2') && !fmtLower.includes('br'));
  const isBr = (fmtLower.includes('br') || fmtLower.includes('full map')) && !isCsFormat && !isLwFormat;
  const rawMode = String(raw.mode || '').trim();
  const normalizedRawMode = /^clash\s*squad$/i.test(rawMode) ? 'CS' : rawMode;
  const mode = normalizedRawMode || (isCsFormat ? 'CS' : isLwFormat ? 'Lone Wolf' : 'Battle Royale');

  // Dates & Schedule
  let matchDate = raw.matchDate || raw.date || '';
  let matchTime = raw.matchTime || raw.time || '';
  let registrationDeadline = raw.registrationDeadline || '';

  // Parse schedule timestamp if present
  const rawSchedule = raw.scheduleTime || raw.matchSchedule || raw.timestamp || raw.matchTimestamp || raw.dateTime;
  if (rawSchedule) {
    let d: Date | null = null;
    if (typeof rawSchedule.toDate === 'function') {
      d = rawSchedule.toDate();
    } else if (typeof rawSchedule === 'number') {
      d = new Date(rawSchedule > 1e11 ? rawSchedule : rawSchedule * 1000);
    } else if (typeof rawSchedule === 'string') {
      const parsed = Date.parse(rawSchedule);
      if (!isNaN(parsed)) d = new Date(parsed);
    }
    if (d && !isNaN(d.getTime())) {
      if (!matchDate) {
        matchDate = d.toISOString().split('T')[0];
      }
      if (!matchTime) {
        matchTime = d.toTimeString().substring(0, 5);
      }
    }
  }

  if (!matchDate) matchDate = new Date(Date.now() + 86400000).toISOString().split('T')[0];
  if (!matchTime) matchTime = '19:00';
  if (!registrationDeadline) registrationDeadline = `${matchDate} ${matchTime}`;

  const booyahPrizeEnabled = isClashOrLone
    ? true
    : explicitBooyahEnabled !== undefined
      ? Boolean(explicitBooyahEnabled)
      : rawBooyahPrize > 0;
  const booyahPrize = booyahPrizeEnabled ? rawBooyahPrize : 0;

  // Numbers
  const entryFee = Number(raw.entryFee ?? raw.fee ?? raw.entry_fee ?? raw.feeAmount ?? 0);
  const prizePool = Number(raw.prizePool ?? raw.prize ?? raw.totalPrize ?? raw.prize_pool ?? raw.total_prize ?? (booyahPrize || 0));
  // In Clash Squad and Lone Wolf, per kill reward is 0 (replaced by booyah prize)
  const rawPerKill = Number(raw.perKillReward ?? raw.perKill ?? raw.perKillPrize ?? raw.killReward ?? raw.per_kill ?? 0);
  const perKillReward = (isClashOrLone && !isBr) ? 0 : rawPerKill;
  // Slots calculation
  // IMPORTANT: Free Fire Battle Royale (BR Full map) is ALWAYS a 48-player custom room (48 slots)
  let fallbackSlots = 48;
  if (isBr) {
    fallbackSlots = 48;
  } else if (isCsFormat) {
    fallbackSlots = (fmtLower.includes('1vs1') || fmtLower.includes('1v1')) ? 2 : (fmtLower.includes('2vs2') || fmtLower.includes('2v2')) ? 4 : 8;
  } else if (isLwFormat) {
    fallbackSlots = (fmtLower.includes('1vs1') || fmtLower.includes('1v1')) ? 2 : 4;
  } else if (fmtLower.includes('1vs1') || fmtLower.includes('1v1')) {
    fallbackSlots = 2;
  } else if (fmtLower.includes('2vs2') || fmtLower.includes('2v2')) {
    fallbackSlots = 4;
  }

  // If format is BR Full map, totalSlots is ALWAYS 48 as requested ("BR Full map me total sloat 48 rhega")
  const totalSlots = isBr 
    ? 48 
    : Number(raw.totalSlots ?? raw.slots ?? raw.maxSlots ?? raw.maxParticipants ?? raw.maxPlayers ?? raw.total_slots ?? fallbackSlots);

  // Registered / Joined count calculation from document data
  let registeredCount = 0;
  if (Array.isArray(raw.participants) && raw.participants.length > 0) {
    registeredCount = raw.participants.length;
  } else if (Array.isArray(raw.joinedPlayersList) && raw.joinedPlayersList.length > 0) {
    registeredCount = raw.joinedPlayersList.length;
  } else if (Array.isArray(raw.registeredPlayers) && raw.registeredPlayers.length > 0) {
    registeredCount = raw.registeredPlayers.length;
  } else if (typeof raw.joinedSlots === 'number' && raw.joinedSlots > 0) {
    registeredCount = raw.joinedSlots;
  } else if (typeof raw.registeredCount === 'number' && raw.registeredCount > 0) {
    registeredCount = raw.registeredCount;
  } else if (typeof raw.joined === 'number' && raw.joined > 0) {
    registeredCount = raw.joined;
  } else if (typeof raw.joinedCount === 'number' && raw.joinedCount > 0) {
    registeredCount = raw.joinedCount;
  } else if (typeof raw.currentParticipants === 'number' && raw.currentParticipants > 0) {
    registeredCount = raw.currentParticipants;
  } else if (typeof raw.joinedPlayers === 'number' && raw.joinedPlayers > 0) {
    registeredCount = raw.joinedPlayers;
  } else if (typeof raw.registered_count === 'number' && raw.registered_count > 0) {
    registeredCount = raw.registered_count;
  }

  // Status mapping
  const rawStatus = String(raw.tournamentStatus || raw.status || raw.matchStatus || raw.state || 'Registration Open').trim();
  const lowerStatus = rawStatus.toLowerCase();
  let tournamentStatus: TournamentStatus = 'Registration Open';
  if (lowerStatus === 'draft') {
    tournamentStatus = 'Draft';
  } else if (lowerStatus.includes('cancel')) {
    tournamentStatus = 'Cancelled';
  } else if (lowerStatus.includes('complete') || lowerStatus.includes('finish') || lowerStatus.includes('ended')) {
    tournamentStatus = 'Completed';
  } else if (lowerStatus.includes('live') || lowerStatus.includes('ongoing')) {
    tournamentStatus = 'Live';
  } else if (lowerStatus.includes('full')) {
    tournamentStatus = 'Full';
  } else if (lowerStatus.includes('open') || lowerStatus.includes('reg')) {
    tournamentStatus = 'Registration Open';
  } else if (lowerStatus.includes('upcoming')) {
    tournamentStatus = 'Upcoming';
  }

  // Timestamps
  let createdAt = new Date().toISOString();
  const rawCreated = raw.createdAt || raw.created_at || raw.serverCreatedAt;
  if (rawCreated) {
    if (typeof rawCreated.toDate === 'function') {
      createdAt = rawCreated.toDate().toISOString();
    } else if (typeof rawCreated === 'string') {
      createdAt = rawCreated;
    } else if (typeof rawCreated === 'number') {
      createdAt = new Date(rawCreated > 1e11 ? rawCreated : rawCreated * 1000).toISOString();
    }
  }

  let updatedAt = createdAt;
  const rawUpdated = raw.updatedAt || raw.updated_at || raw.serverUpdatedAt;
  if (rawUpdated) {
    if (typeof rawUpdated.toDate === 'function') {
      updatedAt = rawUpdated.toDate().toISOString();
    } else if (typeof rawUpdated === 'string') {
      updatedAt = rawUpdated;
    } else if (typeof rawUpdated === 'number') {
      updatedAt = new Date(rawUpdated > 1e11 ? rawUpdated : rawUpdated * 1000).toISOString();
    }
  }

  return {
    id: String(raw.id || raw.tournamentId || raw.matchId || id),
    tournamentName,
    description,
    posterUrl,
    gameName,
    gameTitle,
    mode,
    format: format || undefined,
    map,
    mapName,
    tournamentType,
    matchNumber,
    matchDate,
    matchTime,
    registrationDeadline,
    scheduledTime: `${matchDate} ${matchTime}`,
    entryFee,
    prizePool,
    booyahPrize: booyahPrizeEnabled
      ? (raw.booyahPrizeMode === 'per_winner' ? booyahPrize : (booyahPrize || (isClashOrLone ? prizePool : 0)))
      : 0,
    booyahPrizeEnabled,
    booyahPrizeMode: raw.booyahPrizeMode === 'per_winner' ? 'per_winner' : raw.booyahPrizeMode === 'total_team' ? 'total_team' : undefined,
    platformChargePerUser: raw.platformChargePerUser !== undefined ? Math.max(0, Number(raw.platformChargePerUser) || 0) : undefined,
    perKillReward,
    totalSlots,
    registeredCount,
    tournamentStatus,
    status: lowerStatus,
    matchRules,
    roomId: raw.roomId || raw.room_id || '',
    roomPassword: raw.roomPassword || raw.room_password || '',
    isRoomReleased: Boolean(raw.isRoomReleased || raw.roomReleased),
    isFreeMatch: Boolean(raw.isFreeMatch ?? raw.is_free_match ?? (entryFee === 0)),
    isSundaySpecial: Boolean(
      (raw.isSundaySpecial ?? raw.is_sunday_special) !== undefined
        ? (raw.isSundaySpecial ?? raw.is_sunday_special)
        : (
            String(raw.matchCategory || raw.category || '').toLowerCase() === 'sunday_special' ||
            String(tournamentName || '').toLowerCase().includes('sunday')
          )
    ),
    matchCategory: (raw.matchCategory || raw.category || (
      (raw.isSundaySpecial || String(tournamentName || '').toLowerCase().includes('sunday'))
        ? 'sunday_special'
        : (raw.isFreeMatch || entryFee === 0)
        ? 'free_match'
        : 'regular'
    )) as Tournament['matchCategory'],
    specialTag: raw.specialTag || raw.special_tag || undefined,
    cancellationReason: raw.cancellationReason || raw.cancelReason || undefined,
    cancelledAt: raw.cancelledAt ? parseFirestoreTimestamp(raw.cancelledAt) : undefined,
    cancelledBy: raw.cancelledBy || undefined,
    createdBy: raw.createdBy || raw.created_by || 'admin',
    createdAt,
    updatedAt
  };
}

export function subscribeToTournaments(
  onData: (tournaments: Tournament[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = 'tournaments';
  const tournCol = collection(db, path);
  const regCol = collection(db, 'registrations');

  let rawTournDocs: { id: string; data: any }[] = [];
  let regCountsByTournId: Record<string, number> = {};

  const emitCombined = () => {
    const list = rawTournDocs.map(({ id, data }) => {
      const tourn = normalizeTournamentDoc(id, data);
      const liveRegCount = regCountsByTournId[id] || 0;
      if (liveRegCount > tourn.registeredCount) {
        tourn.registeredCount = liveRegCount;
      }
      return tourn;
    });
    list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    onData(list);
  };

  const unsubscribeTournaments = onSnapshot(
    tournCol,
    (snapshot) => {
      rawTournDocs = snapshot.docs.map((docSnap) => ({ id: docSnap.id, data: docSnap.data() }));
      emitCombined();
    },
    (error) => {
      console.error('[subscribeToTournaments error]:', error);
      if (onError) {
        onError(error);
      } else {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    }
  );

  let unsubscribeRegistrations: (() => void) | null = null;
  try {
    unsubscribeRegistrations = onSnapshot(
      regCol,
      (snapshot) => {
        const counts: Record<string, number> = {};
        snapshot.docs.forEach((docSnap) => {
          const d = docSnap.data();
          let tId = String(d.tournamentId || d.matchId || '').trim();
          if (!tId && docSnap.id.includes('_')) {
            tId = docSnap.id.split('_')[0].trim();
          }
          if (tId) {
            counts[tId] = (counts[tId] || 0) + 1;
          }
        });
        regCountsByTournId = counts;
        emitCombined();
      },
      (regError) => {
        console.warn('[subscribeToRegistrations warning]:', regError);
      }
    );
  } catch (e) {
    console.warn('Could not attach registrations listener:', e);
  }

  return () => {
    unsubscribeTournaments();
    if (unsubscribeRegistrations) {
      unsubscribeRegistrations();
    }
  };
}

export async function fetchTournaments(): Promise<Tournament[]> {
  const path = 'tournaments';
  try {
    const [snap, regSnap] = await Promise.all([
      getDocs(collection(db, path)),
      getDocs(collection(db, 'registrations')).catch(() => ({ docs: [] } as any))
    ]);

    const regCounts: Record<string, number> = {};
    if (regSnap && regSnap.docs) {
      regSnap.docs.forEach((docSnap: any) => {
        const d = docSnap.data();
        let tId = String(d.tournamentId || d.matchId || '').trim();
        if (!tId && docSnap.id.includes('_')) {
          tId = docSnap.id.split('_')[0].trim();
        }
        if (tId) {
          regCounts[tId] = (regCounts[tId] || 0) + 1;
        }
      });
    }

    const list = snap.docs.map((d) => {
      const tourn = normalizeTournamentDoc(d.id, d.data());
      const liveRegCount = regCounts[tourn.id] || 0;
      if (liveRegCount > tourn.registeredCount) {
        tourn.registeredCount = liveRegCount;
      }
      return tourn;
    });

    return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createTournament(tournament: Omit<Tournament, 'id' | 'createdAt' | 'updatedAt'>): Promise<string> {
  const path = 'tournaments';
  const id = 'tourn_' + Date.now();
  const currentUser = auth.currentUser;

  // Compute schedule Date object and Timestamp
  const [year, month, day] = (tournament.matchDate || '').split('-').map(Number);
  const [hours, minutes] = (tournament.matchTime || '').split(':').map(Number);
  const scheduleDate = (!isNaN(year) && !isNaN(month) && !isNaN(day))
    ? new Date(year, month - 1, day, hours || 0, minutes || 0, 0)
    : new Date(Date.now() + 86400000);
  const scheduleTimestamp = Timestamp.fromDate(scheduleDate);

  const rawStatus = tournament.tournamentStatus || 'Upcoming';
  const isDraft = rawStatus === 'Draft';
  const isCancelled = rawStatus === 'Cancelled';
  const isCompleted = rawStatus === 'Completed';
  const isLive = rawStatus === 'Live';
  const isOpen = rawStatus === 'Registration Open';
  const isUpcoming = rawStatus === 'Upcoming' || (!isDraft && !isCancelled && !isCompleted && !isLive && !isOpen);

  const statusString = isDraft ? 'draft' 
    : isCancelled ? 'cancelled' 
    : isCompleted ? 'completed' 
    : isLive ? 'live' 
    : isOpen ? 'open' 
    : 'upcoming';

  const statusTitleCase = isDraft ? 'Draft'
    : isCancelled ? 'Cancelled'
    : isCompleted ? 'Completed'
    : isLive ? 'Live'
    : isOpen ? 'Registration Open'
    : 'Upcoming';

  const initialRoomId = tournament.roomId?.trim() || '';
  const initialRoomPassword = tournament.roomPassword?.trim() || '';
  const hasInitialRoom = Boolean(initialRoomId && initialRoomPassword);

  // Slots & Registrations (All BR Full map matches have 48 slots)
  const fmtCheck = String(tournament.format || tournament.tournamentType || '').toLowerCase();
  const isBrMatch = fmtCheck.includes('br') || fmtCheck.includes('full map');
  const safeSlots = isBrMatch ? 48 : (Number(tournament.totalSlots) || 48);

  const firestoreData: Record<string, any> = {
    // Primary identifiers
    id,
    tournamentId: id,
    matchId: id,

    // Tournament Titles & Names
    tournamentName: tournament.tournamentName,
    title: tournament.tournamentName,
    name: tournament.tournamentName,
    matchTitle: tournament.tournamentName,
    matchName: tournament.tournamentName,

    // Game & Type
    gameName: tournament.gameName || 'Free Fire MAX',
    game: tournament.gameName || 'Free Fire MAX',
    game_name: tournament.gameName || 'Free Fire MAX',
    tournamentType: tournament.tournamentType,
    type: tournament.tournamentType,
    matchType: tournament.tournamentType,
    match_type: tournament.tournamentType,

    // Specific Format, Mode & Match Number
    format: tournament.format || '',
    matchFormat: tournament.format || '',
    vsType: tournament.format || '',
    gameTitle: tournament.gameTitle || tournament.gameName || 'Free Fire MAX',
    mode: tournament.mode || ((String(tournament.format || '').toLowerCase().includes('clash squad') || /^cs(\b|_|-)/i.test(String(tournament.format || '').trim())) ? 'CS' : String(tournament.format || '').toLowerCase().includes('lone wolf') ? 'Lone Wolf' : 'Battle Royale'),
    matchNumber: Number(tournament.matchNumber) || 1,
    match_number: Number(tournament.matchNumber) || 1,
    booyahPrizeEnabled: tournament.booyahPrizeEnabled !== undefined
      ? Boolean(tournament.booyahPrizeEnabled)
      : Number(tournament.booyahPrize) > 0,
    booyah_prize_enabled: tournament.booyahPrizeEnabled !== undefined
      ? Boolean(tournament.booyahPrizeEnabled)
      : Number(tournament.booyahPrize) > 0,
    booyahPrize: tournament.booyahPrizeEnabled === false ? 0 : Math.max(0, Number(tournament.booyahPrize) || 0),
    booyah_prize: tournament.booyahPrizeEnabled === false ? 0 : Math.max(0, Number(tournament.booyahPrize) || 0),
    ...(tournament.booyahPrizeMode ? { booyahPrizeMode: tournament.booyahPrizeMode } : {}),
    ...(tournament.platformChargePerUser !== undefined
      ? { platformChargePerUser: Math.max(0, Number(tournament.platformChargePerUser) || 0) }
      : {}),

    // Map
    mapName: tournament.mapName || tournament.map || 'Bermuda',
    map: tournament.map || tournament.mapName || 'Bermuda',
    map_name: tournament.mapName || tournament.map || 'Bermuda',

    // Schedule: BOTH native Firestore Timestamp and String formats
    scheduleTime: scheduleTimestamp,
    matchSchedule: scheduleTimestamp,
    timestamp: scheduleTimestamp,
    matchTimestamp: scheduleTimestamp,
    matchDate: tournament.matchDate,
    matchTime: tournament.matchTime,
    registrationDeadline: tournament.registrationDeadline || `${tournament.matchDate} ${tournament.matchTime}`,
    dateTime: `${tournament.matchDate} ${tournament.matchTime}`,
    date: tournament.matchDate,
    time: tournament.matchTime,

    // Financials (guarantee Free Match always saves ₹0 and Paid Match always saves > ₹0)
    entryFee: tournament.isFreeMatch ? 0 : Math.max(0, Number(tournament.entryFee) || 0),
    fee: tournament.isFreeMatch ? 0 : Math.max(0, Number(tournament.entryFee) || 0),
    entry_fee: tournament.isFreeMatch ? 0 : Math.max(0, Number(tournament.entryFee) || 0),
    prizePool: Number(tournament.prizePool) || 0,
    prize: Number(tournament.prizePool) || 0,
    totalPrize: Number(tournament.prizePool) || 0,
    prize_pool: Number(tournament.prizePool) || 0,
    perKillReward: Number(tournament.perKillReward) || 0,
    perKill: Number(tournament.perKillReward) || 0,
    perKillPrize: Number(tournament.perKillReward) || 0,
    killReward: Number(tournament.perKillReward) || 0,
    per_kill: Number(tournament.perKillReward) || 0,

    // Slots & Registrations (All BR Full map matches have 48 slots)
    totalSlots: safeSlots,
    slots: safeSlots,
    maxSlots: safeSlots,
    maxParticipants: safeSlots,
    maxPlayers: safeSlots,
    total_slots: safeSlots,
    registeredCount: Number(tournament.registeredCount) || 0,
    joined: Number(tournament.registeredCount) || 0,
    joinedCount: Number(tournament.registeredCount) || 0,
    currentParticipants: Number(tournament.registeredCount) || 0,
    joinedParticipants: Number(tournament.registeredCount) || 0,
    joinedPlayers: Number(tournament.registeredCount) || 0,
    registered_count: Number(tournament.registeredCount) || 0,

    // Statuses across all possible casing / naming conventions
    tournamentStatus: hasInitialRoom && isUpcoming ? 'Live' : statusTitleCase,
    status: hasInitialRoom && isUpcoming ? 'live' : statusString,
    matchStatus: hasInitialRoom && isUpcoming ? 'Live' : statusTitleCase,
    match_status: hasInitialRoom && isUpcoming ? 'Live' : statusTitleCase,
    state: hasInitialRoom && isUpcoming ? 'live' : statusString,

    // Visibility & Publishing flags
    isPublished: !isDraft && !isCancelled,
    published: !isDraft && !isCancelled,
    active: !isDraft && !isCancelled && !isCompleted,
    isActive: !isDraft && !isCancelled && !isCompleted,
    visible: !isDraft,
    isVisible: !isDraft,

    // Content & Rules
    description: tournament.description || '',
    matchRules: tournament.matchRules || '',
    rules: tournament.matchRules || '',
    posterUrl: tournament.posterUrl || '',
    bannerUrl: tournament.posterUrl || '',
    banner: tournament.posterUrl || '',
    imageUrl: tournament.posterUrl || '',
    image: tournament.posterUrl || '',

    // Direct room credentials on tournament doc
    roomId: initialRoomId,
    roomPassword: initialRoomPassword,
    room_id: initialRoomId,
    room_password: initialRoomPassword,
    isRoomReleased: Boolean(tournament.isRoomReleased || hasInitialRoom),
    roomReleased: Boolean(tournament.isRoomReleased || hasInitialRoom),

    // Free Match & Sunday Special tags
    isFreeMatch: Boolean(tournament.isFreeMatch || Number(tournament.entryFee) === 0),
    is_free_match: Boolean(tournament.isFreeMatch || Number(tournament.entryFee) === 0),
    isSundaySpecial: Boolean(tournament.isSundaySpecial),
    is_sunday_special: Boolean(tournament.isSundaySpecial),
    matchCategory: tournament.isSundaySpecial
      ? 'sunday_special'
      : (tournament.isFreeMatch || Number(tournament.entryFee) === 0)
      ? 'free_match'
      : (tournament.matchCategory === 'free_match' ? 'regular' : (tournament.matchCategory || 'regular')),
    category: tournament.isSundaySpecial
      ? 'sunday_special'
      : (tournament.isFreeMatch || Number(tournament.entryFee) === 0)
      ? 'free_match'
      : (tournament.matchCategory === 'free_match' ? 'regular' : (tournament.matchCategory || 'regular')),
    specialTag: tournament.isSundaySpecial
      ? (tournament.specialTag || 'SUNDAY SPECIAL')
      : (tournament.isFreeMatch || Number(tournament.entryFee) === 0)
      ? (tournament.specialTag || 'FREE MATCH')
      : (String(tournament.specialTag || '').toUpperCase() === 'FREE MATCH' ? '' : (tournament.specialTag || '')),

    // Metadata & Timestamps
    createdBy: currentUser?.email || 'admin',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    serverCreatedAt: serverTimestamp(),
    serverUpdatedAt: serverTimestamp()
  };

  try {
    await setDoc(doc(db, path, id), firestoreData);

    // Also initialize private room credentials doc
    try {
      await setDoc(doc(db, 'tournamentRooms', id), {
        tournamentId: id,
        roomId: initialRoomId,
        roomPassword: initialRoomPassword,
        releaseDateTime: hasInitialRoom ? new Date().toISOString() : '',
        matchStartTime: `${tournament.matchDate} ${tournament.matchTime}`,
        isReleased: Boolean(tournament.isRoomReleased || hasInitialRoom),
        updatedBy: currentUser?.email || 'admin',
        updatedAt: new Date().toISOString()
      });
    } catch (roomErr) {
      console.warn('Non-fatal: could not write tournamentRooms doc:', roomErr);
    }

    await logAdminAction('CREATE_TOURNAMENT', 'tournaments', id, `Created tournament: ${tournament.tournamentName}`, {}, firestoreData);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${path}/${id}`);
  }
}

export async function updateTournament(id: string, updates: Partial<Tournament>, reason: string = 'Updated tournament details'): Promise<void> {
  const path = 'tournaments';
  const tournRef = doc(db, path, id);

  try {
    const prevSnap = await getDoc(tournRef);
    const prevData = prevSnap.data() || {};

    const finalUpdates: Record<string, any> = {
      ...updates,
      updatedAt: new Date().toISOString(),
      serverUpdatedAt: serverTimestamp()
    };

    // Dual-update names
    if (updates.tournamentName !== undefined) {
      finalUpdates.title = updates.tournamentName;
      finalUpdates.name = updates.tournamentName;
      finalUpdates.matchTitle = updates.tournamentName;
      finalUpdates.matchName = updates.tournamentName;
    }

    // Dual-update game & map & type
    if (updates.gameName !== undefined || updates.gameTitle !== undefined) {
      const gTitle = updates.gameTitle || updates.gameName;
      finalUpdates.game = gTitle;
      finalUpdates.game_name = gTitle;
      finalUpdates.gameName = gTitle;
      finalUpdates.gameTitle = gTitle;
    }
    if (updates.mapName !== undefined || updates.map !== undefined) {
      const mMap = updates.mapName || updates.map;
      finalUpdates.map = mMap;
      finalUpdates.map_name = mMap;
      finalUpdates.mapName = mMap;
    }
    if (updates.tournamentType !== undefined) {
      finalUpdates.type = updates.tournamentType;
      finalUpdates.matchType = updates.tournamentType;
      finalUpdates.match_type = updates.tournamentType;
    }
    if (updates.format !== undefined) {
      finalUpdates.format = updates.format;
      finalUpdates.matchFormat = updates.format;
      finalUpdates.vsType = updates.format;
    }
    if (updates.mode !== undefined) {
      finalUpdates.mode = updates.mode;
    }
    if (updates.matchNumber !== undefined) {
      finalUpdates.matchNumber = Number(updates.matchNumber);
      finalUpdates.match_number = Number(updates.matchNumber);
    }
    if (updates.booyahPrizeEnabled !== undefined) {
      const enabled = Boolean(updates.booyahPrizeEnabled);
      finalUpdates.booyahPrizeEnabled = enabled;
      finalUpdates.booyah_prize_enabled = enabled;
      if (!enabled) {
        finalUpdates.booyahPrize = 0;
        finalUpdates.booyah_prize = 0;
      }
    }
    if (updates.booyahPrize !== undefined) {
      const booyahVal = updates.booyahPrizeEnabled === false ? 0 : Math.max(0, Number(updates.booyahPrize) || 0);
      finalUpdates.booyahPrize = booyahVal;
      finalUpdates.booyah_prize = booyahVal;
    }
    if (updates.booyahPrizeMode !== undefined) {
      finalUpdates.booyahPrizeMode = updates.booyahPrizeMode;
    }
    if (updates.platformChargePerUser !== undefined) {
      finalUpdates.platformChargePerUser = Math.max(0, Number(updates.platformChargePerUser) || 0);
    }

    // Dual-update schedule and timestamp
    if (updates.matchDate !== undefined || updates.matchTime !== undefined) {
      const mDate = updates.matchDate || prevData.matchDate || new Date().toISOString().split('T')[0];
      const mTime = updates.matchTime || prevData.matchTime || '19:00';
      const [year, month, day] = mDate.split('-').map(Number);
      const [hours, minutes] = mTime.split(':').map(Number);
      if (!isNaN(year) && !isNaN(month) && !isNaN(day)) {
        const scheduleDate = new Date(year, month - 1, day, hours || 0, minutes || 0, 0);
        const schedTimestamp = Timestamp.fromDate(scheduleDate);
        finalUpdates.scheduleTime = schedTimestamp;
        finalUpdates.matchSchedule = schedTimestamp;
        finalUpdates.timestamp = schedTimestamp;
        finalUpdates.matchTimestamp = schedTimestamp;
        finalUpdates.dateTime = `${mDate} ${mTime}`;
        finalUpdates.date = mDate;
        finalUpdates.time = mTime;
      }
    }

    // Dual-update room credentials & auto-transition to LIVE
    const newRoomId = updates.roomId !== undefined ? String(updates.roomId).trim() : (prevData.roomId || '');
    const newRoomPassword = updates.roomPassword !== undefined ? String(updates.roomPassword).trim() : (prevData.roomPassword || '');
    const hasRoomCreds = Boolean(newRoomId && newRoomPassword);

    if (updates.roomId !== undefined) {
      finalUpdates.roomId = newRoomId;
      finalUpdates.room_id = newRoomId;
    }
    if (updates.roomPassword !== undefined) {
      finalUpdates.roomPassword = newRoomPassword;
      finalUpdates.room_password = newRoomPassword;
    }

    // When both Room ID and Room Password are set or updated, auto-transition to LIVE
    if (hasRoomCreds && (updates.roomId !== undefined || updates.roomPassword !== undefined)) {
      finalUpdates.isRoomReleased = true;
      finalUpdates.roomReleased = true;
      finalUpdates.roomReleaseTime = new Date().toISOString();

      const currentSt = String(updates.tournamentStatus || prevData.tournamentStatus || prevData.status || '').toLowerCase();
      if (!currentSt.includes('complet') && !currentSt.includes('cancel')) {
        finalUpdates.tournamentStatus = 'Live';
        finalUpdates.status = 'live';
        finalUpdates.matchStatus = 'Live';
        finalUpdates.match_status = 'Live';
        finalUpdates.state = 'live';
        finalUpdates.isPublished = true;
        finalUpdates.published = true;
        finalUpdates.active = true;
        finalUpdates.isActive = true;
      }

      // Synchronize with tournamentRooms collection
      try {
        await setDoc(doc(db, 'tournamentRooms', id), {
          tournamentId: id,
          roomId: newRoomId,
          roomPassword: newRoomPassword,
          isReleased: true,
          releaseDateTime: new Date().toISOString(),
          matchStartTime: `${updates.matchDate || prevData.matchDate || ''} ${updates.matchTime || prevData.matchTime || ''}`,
          updatedBy: auth.currentUser?.email || 'admin',
          updatedAt: new Date().toISOString()
        }, { merge: true });
      } catch (roomErr) {
        console.warn('Non-fatal: could not sync tournamentRooms:', roomErr);
      }
    }

    // Dual-update status & visibility
    if (updates.tournamentStatus !== undefined) {
      const rawStatus = updates.tournamentStatus;
      const isDraft = rawStatus === 'Draft';
      const isCancelled = rawStatus === 'Cancelled';
      const isCompleted = rawStatus === 'Completed';
      const isLive = rawStatus === 'Live';
      const isOpen = rawStatus === 'Registration Open';

      // Guard: Only Free Match or Sunday Special can go LIVE without Room ID & Password
      if (isLive && !hasRoomCreds) {
        const effectiveEntryFee =
          updates.isFreeMatch === true
            ? 0
            : updates.entryFee !== undefined
            ? Number(updates.entryFee)
            : Number(prevData.entryFee ?? prevData.fee ?? 0);
        const effectiveCategory = String(updates.matchCategory ?? prevData.matchCategory ?? prevData.category ?? '').toLowerCase();
        const effectiveTag = String(updates.specialTag ?? prevData.specialTag ?? '').toLowerCase();
        const effectiveName = String(updates.tournamentName ?? prevData.tournamentName ?? prevData.title ?? '').toLowerCase();
        const effectiveMode = String(updates.mode ?? prevData.mode ?? '').toLowerCase();

        const isFreeMatchEligible =
          updates.isFreeMatch === true ||
          prevData.isFreeMatch === true ||
          prevData.is_free_match === true ||
          effectiveCategory === 'free_match' ||
          effectiveCategory === 'free' ||
          (!isNaN(effectiveEntryFee) && effectiveEntryFee === 0) ||
          effectiveTag.includes('free match');

        const isSundayEligible =
          updates.isSundaySpecial === true ||
          prevData.isSundaySpecial === true ||
          prevData.is_sunday_special === true ||
          effectiveCategory === 'sunday_special' ||
          effectiveCategory === 'sunday' ||
          effectiveTag.includes('sunday') ||
          effectiveName.includes('sunday special') ||
          effectiveName.includes('sunday spisal') ||
          effectiveMode.includes('sunday');

        if (!isFreeMatchEligible && !isSundayEligible) {
          throw new Error(
            'Only Free Match or Sunday Special can go LIVE without Room ID & Password. Please enter Room ID and Password first.'
          );
        }
      }

      const statusString = isDraft ? 'draft' 
        : isCancelled ? 'cancelled' 
        : isCompleted ? 'completed' 
        : isLive ? 'live' 
        : isOpen ? 'open' 
        : 'upcoming';

      const statusTitleCase = isDraft ? 'Draft'
        : isCancelled ? 'Cancelled'
        : isCompleted ? 'Completed'
        : isLive ? 'Live'
        : isOpen ? 'Registration Open'
        : 'Upcoming';

      finalUpdates.status = statusString;
      finalUpdates.matchStatus = statusTitleCase;
      finalUpdates.match_status = statusTitleCase;
      finalUpdates.state = statusString;

      finalUpdates.isPublished = !isDraft && !isCancelled;
      finalUpdates.published = !isDraft && !isCancelled;
      finalUpdates.active = !isDraft && !isCancelled && !isCompleted;
      finalUpdates.isActive = !isDraft && !isCancelled && !isCompleted;
      finalUpdates.visible = !isDraft;
      finalUpdates.isVisible = !isDraft;
    }

    // Dual-update financials
    if (updates.entryFee !== undefined) {
      finalUpdates.fee = Number(updates.entryFee);
      finalUpdates.entry_fee = Number(updates.entryFee);
    }
    if (updates.prizePool !== undefined) {
      finalUpdates.prize = Number(updates.prizePool);
      finalUpdates.totalPrize = Number(updates.prizePool);
      finalUpdates.prize_pool = Number(updates.prizePool);
    }
    if (updates.perKillReward !== undefined) {
      finalUpdates.perKill = Number(updates.perKillReward);
      finalUpdates.perKillPrize = Number(updates.perKillReward);
      finalUpdates.killReward = Number(updates.perKillReward);
      finalUpdates.per_kill = Number(updates.perKillReward);
    }

    // Format check for BR Full Map slots (always 48 slots for BR Full map)
    const updatedFmt = String(updates.format || prevData.format || prevData.tournamentType || '').toLowerCase();
    const isBrUpdated = updatedFmt.includes('br') || updatedFmt.includes('full map');

    // Dual-update slots & counts
    if (updates.totalSlots !== undefined || isBrUpdated) {
      const targetSlots = isBrUpdated ? 48 : Number(updates.totalSlots ?? prevData.totalSlots ?? 48);
      finalUpdates.totalSlots = targetSlots;
      finalUpdates.slots = targetSlots;
      finalUpdates.maxSlots = targetSlots;
      finalUpdates.maxParticipants = targetSlots;
      finalUpdates.maxPlayers = targetSlots;
      finalUpdates.total_slots = targetSlots;
    }
    if (updates.registeredCount !== undefined) {
      finalUpdates.joined = Number(updates.registeredCount);
      finalUpdates.joinedCount = Number(updates.registeredCount);
      finalUpdates.currentParticipants = Number(updates.registeredCount);
      finalUpdates.joinedParticipants = Number(updates.registeredCount);
      finalUpdates.joinedPlayers = Number(updates.registeredCount);
      finalUpdates.registered_count = Number(updates.registeredCount);
    }

    // Media & Rules
    if (updates.posterUrl !== undefined) {
      finalUpdates.bannerUrl = updates.posterUrl;
      finalUpdates.banner = updates.posterUrl;
      finalUpdates.imageUrl = updates.posterUrl;
      finalUpdates.image = updates.posterUrl;
    }
    if (updates.matchRules !== undefined) {
      finalUpdates.rules = updates.matchRules;
    }

    // Free Match & Sunday Special flags (keep entryFee and isFreeMatch strictly in sync)
    if (updates.isFreeMatch !== undefined || updates.entryFee !== undefined) {
      const nextEntryFee =
        updates.isFreeMatch === true
          ? 0
          : updates.entryFee !== undefined
          ? Math.max(0, Number(updates.entryFee) || 0)
          : Math.max(0, Number(prevData.entryFee ?? prevData.fee ?? 0) || 0);
      const nextIsFree = nextEntryFee === 0;

      finalUpdates.entryFee = nextEntryFee;
      finalUpdates.fee = nextEntryFee;
      finalUpdates.entry_fee = nextEntryFee;
      finalUpdates.isFreeMatch = nextIsFree;
      finalUpdates.is_free_match = nextIsFree;

      const nextIsSunday =
        updates.isSundaySpecial !== undefined
          ? Boolean(updates.isSundaySpecial)
          : Boolean(prevData.isSundaySpecial ?? prevData.is_sunday_special);

      if (updates.matchCategory === undefined) {
        const nextCategory = nextIsSunday ? 'sunday_special' : nextIsFree ? 'free_match' : 'regular';
        finalUpdates.matchCategory = nextCategory;
        finalUpdates.category = nextCategory;
      }
      if (updates.specialTag === undefined) {
        const prevTag = String(prevData.specialTag || '').trim();
        if (nextIsFree && !prevTag) {
          finalUpdates.specialTag = nextIsSunday ? 'SUNDAY SPECIAL' : 'FREE MATCH';
        } else if (!nextIsFree && prevTag.toUpperCase() === 'FREE MATCH') {
          finalUpdates.specialTag = nextIsSunday ? 'SUNDAY SPECIAL' : '';
        }
      }
    }
    if (updates.isSundaySpecial !== undefined) {
      finalUpdates.isSundaySpecial = Boolean(updates.isSundaySpecial);
      finalUpdates.is_sunday_special = Boolean(updates.isSundaySpecial);
    }
    if (updates.matchCategory !== undefined) {
      finalUpdates.matchCategory = updates.matchCategory;
      finalUpdates.category = updates.matchCategory;
    }
    if (updates.specialTag !== undefined) {
      finalUpdates.specialTag = updates.specialTag;
    }

    await updateDoc(tournRef, finalUpdates);
    await logAdminAction('UPDATE_TOURNAMENT', 'tournaments', id, reason, prevData, finalUpdates);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${path}/${id}`);
  }
}

export async function deleteTournament(id: string): Promise<void> {
  const path = 'tournaments';

  try {
    const tournRef = doc(db, path, id);
    const prevSnap = await getDoc(tournRef);
    const prevData = prevSnap.data() || {};

    await deleteDoc(tournRef);

    // Also delete associated room doc if exists
    try {
      await deleteDoc(doc(db, 'tournamentRooms', id));
    } catch (e) {
      console.warn('Non-fatal: could not delete tournamentRooms doc:', e);
    }

    await logAdminAction('DELETE_TOURNAMENT', 'tournaments', id, `Deleted tournament: ${id}`, prevData, {});
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${path}/${id}`);
  }
}

export async function cancelTournament(
  tournamentId: string,
  options: {
    reason?: string;
    refundJoinedPlayers?: boolean;
    notifyJoinedPlayers?: boolean;
  } = {}
): Promise<{ refundedCount: number; notifiedCount: number }> {
  const currentUser = requireAuthenticatedAdmin('cancelling tournament match');
  const adminEmail = currentUser.email || 'admin';
  const tournRef = doc(db, 'tournaments', tournamentId);
  const cleanReason = (options.reason || 'Match cancelled by Admin').trim();
  const nowIso = new Date().toISOString();

  try {
    const snap = await getDoc(tournRef);
    if (!snap.exists()) {
      throw new Error('Match not found.');
    }
    const rawData = snap.data() || {};
    const tourn = normalizeTournamentDoc(tournamentId, rawData);

    if (tourn.tournamentStatus === 'Completed') {
      throw new Error('Completed matches cannot be cancelled.');
    }

    await updateDoc(tournRef, {
      tournamentStatus: 'Cancelled',
      status: 'cancelled',
      matchStatus: 'Cancelled',
      match_status: 'Cancelled',
      state: 'cancelled',
      isPublished: false,
      published: false,
      active: false,
      isActive: false,
      isRoomReleased: false,
      roomReleased: false,
      cancellationReason: cleanReason,
      cancelReason: cleanReason,
      cancelledAt: nowIso,
      cancelledBy: adminEmail,
      updatedAt: nowIso,
      serverUpdatedAt: serverTimestamp()
    });

    await setDoc(doc(db, 'tournamentRooms', tournamentId), {
      tournamentId,
      isReleased: false,
      isRoomReleased: false,
      roomReleased: false,
      published: false,
      updatedBy: adminEmail,
      updatedAt: nowIso
    }, { merge: true }).catch(() => {});

    let refundedCount = 0;
    let notifiedCount = 0;

    if (options.refundJoinedPlayers || options.notifyJoinedPlayers) {
      const joinedPlayers = await fetchJoinedUsersForTournament(tournamentId);
      const uniquePlayersMap = new Map<string, JoinedParticipant>();
      joinedPlayers.forEach((p) => {
        const uid = String(p.userId || '').trim();
        if (uid && !uniquePlayersMap.has(uid)) {
          uniquePlayersMap.set(uid, p);
        }
      });

      const entryFee = Number(tourn.entryFee || 0);
      for (const [uid] of uniquePlayersMap) {
        if (options.refundJoinedPlayers && entryFee > 0) {
          const refundTxnId = `txn_match_refund_${tournamentId}_${uid}`;
          const refundTxnRef = doc(db, 'transactions', refundTxnId);
          const existingTxn = await getDoc(refundTxnRef).catch(() => null);
          if (!existingTxn || !existingTxn.exists()) {
            const walletRef = doc(db, 'wallets', uid);
            const walletSnap = await getDoc(walletRef).catch(() => null);
            const currentWallet = walletSnap && walletSnap.exists()
              ? (walletSnap.data() as Wallet)
              : {
                  userId: uid,
                  mainBalance: 0,
                  bonusBalance: 0,
                  winningBalance: 0,
                  totalDeposits: 0,
                  totalWithdrawals: 0,
                  updatedAt: nowIso
                };
            const prevBal = Number(currentWallet.mainBalance || 0);
            const newBal = prevBal + entryFee;

            await setDoc(walletRef, {
              ...currentWallet,
              userId: uid,
              mainBalance: newBal,
              updatedAt: nowIso
            }, { merge: true });

            await updateDoc(doc(db, 'users', uid), {
              mainBalance: newBal,
              updatedAt: nowIso
            }).catch(() => {});

            await setDoc(refundTxnRef, {
              id: refundTxnId,
              transactionId: refundTxnId,
              userId: uid,
              amount: entryFee,
              walletType: 'main',
              transactionType: 'Deposit Refund',
              previousBalance: prevBal,
              newBalance: newBal,
              status: 'successful',
              reference: `Entry Fee Refunded (Cancelled: ${tourn.tournamentName}) - ${cleanReason}`,
              relatedId: tournamentId,
              createdBy: adminEmail,
              timestamp: nowIso
            } as Transaction);

            refundedCount++;
          }
        }

        if (options.notifyJoinedPlayers) {
          const notifId = `notif_cancel_${tournamentId}_${uid}`;
          await setDoc(doc(db, 'notifications', notifId), {
            id: notifId,
            userId: uid,
            tournamentId,
            targetId: tournamentId,
            targetScreen: 'tournaments',
            title: `Match Cancelled: ${tourn.tournamentName}`,
            message: `${tourn.tournamentName} (${tourn.matchDate} ${tourn.matchTime} IST) has been cancelled. Reason: ${cleanReason}.${options.refundJoinedPlayers && entryFee > 0 ? ` ₹${entryFee} entry fee has been refunded to your Main Wallet.` : ''}`,
            type: 'tournament',
            priority: 'high',
            isPublished: true,
            isActive: true,
            status: 'published',
            read: false,
            isRead: false,
            createdBy: adminEmail,
            createdAt: nowIso,
            updatedAt: nowIso
          }, { merge: true }).catch(() => {});
          notifiedCount++;
        }
      }
    }

    await logAdminAction(
      'CANCEL_TOURNAMENT',
      'tournaments',
      tournamentId,
      `Cancelled tournament "${tourn.tournamentName}": ${cleanReason} (Refunded: ${refundedCount}, Notified: ${notifiedCount})`,
      { tournamentStatus: tourn.tournamentStatus },
      { tournamentStatus: 'Cancelled', cancellationReason: cleanReason }
    );

    return { refundedCount, notifiedCount };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `tournaments/${tournamentId}`);
    throw error;
  }
}

export async function sendMatchTargetedNotification(params: {
  tournament: Tournament;
  audience: 'non_joined' | 'joined' | 'all';
  title: string;
  message: string;
  priority?: 'normal' | 'high' | 'urgent';
}): Promise<{ announcementId: string; deliveredCount: number; fcmResult?: FcmPushDeliverySummary }> {
  const currentUser = requireAuthenticatedAdmin('sending match notification');
  const createdBy = currentUser.email || 'admin';
  const annId = `ann_match_${params.tournament.id}_${Date.now()}`;
  const cleanTitle = params.title.trim();
  const cleanMessage = params.message.trim();

  if (!cleanTitle || !cleanMessage) {
    throw new Error('Notification title and message are required.');
  }

  try {
    const [usersSnap, joinedParticipants] = await Promise.all([
      getDocs(collection(db, 'users')),
      fetchJoinedUsersForTournament(params.tournament.id)
    ]);

    const allUserUids = new Set<string>();
    usersSnap.docs.forEach((d) => {
      const data = d.data();
      const uid = String(data?.uid || d.id || '').trim();
      const statusStr = String(data?.status || 'active').toLowerCase();
      if (uid && statusStr !== 'banned' && statusStr !== 'deleted') {
        allUserUids.add(uid);
      }
    });

    const joinedUids = new Set<string>();
    joinedParticipants.forEach((p) => {
      const uid = String(p.userId || '').trim();
      if (uid) joinedUids.add(uid);
    });

    const targetUids: string[] = [];
    if (params.audience === 'joined') {
      joinedUids.forEach((uid) => targetUids.push(uid));
    } else if (params.audience === 'non_joined') {
      allUserUids.forEach((uid) => {
        if (!joinedUids.has(uid)) targetUids.push(uid);
      });
    } else {
      allUserUids.forEach((uid) => targetUids.push(uid));
    }

    const targetTypeLabel: AnnouncementTarget =
      params.audience === 'joined' ? 'match_players' : 'all';

    await setDoc(doc(db, 'announcements', annId), {
      id: annId,
      announcementId: annId,
      title: cleanTitle,
      message: cleanMessage,
      type: 'tournament',
      target: params.audience === 'non_joined' ? 'non_joined_match_players' : targetTypeLabel,
      audience: params.audience,
      targetScreen: 'MATCHES',
      targetId: params.tournament.id,
      tournamentId: params.tournament.id,
      eventId: params.tournament.id,
      targetTournamentId: params.tournament.id,
      targetTournamentName: params.tournament.tournamentName,
      priority: params.priority || 'high',
      status: 'published',
      isPublished: true,
      isActive: true,
      createdBy,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      publishedAt: serverTimestamp()
    });

    const ops: Array<{ type: 'set'; ref: ReturnType<typeof doc>; data: Record<string, any> }> = [];

    if (params.audience === 'all') {
      ops.push({
        type: 'set',
        ref: doc(db, 'notifications', annId),
        data: {
          id: annId,
          announcementId: annId,
          title: cleanTitle,
          message: cleanMessage,
          type: 'tournament',
          priority: params.priority || 'high',
          target: 'all',
          targetScreen: 'MATCHES',
          targetId: params.tournament.id,
          tournamentId: params.tournament.id,
          eventId: params.tournament.id,
          isPublished: true,
          isActive: true,
          status: 'published',
          read: false,
          isRead: false,
          createdBy,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          publishedAt: serverTimestamp()
        }
      });
    }

    targetUids.forEach((uid) => {
      const docId = `${annId}_${uid}`;
      ops.push({
        type: 'set',
        ref: doc(db, 'notifications', docId),
        data: {
          id: docId,
          announcementId: annId,
          userId: uid,
          title: cleanTitle,
          message: cleanMessage,
          type: 'tournament',
          priority: params.priority || 'high',
          target: params.audience,
          targetScreen: 'MATCHES',
          targetId: params.tournament.id,
          tournamentId: params.tournament.id,
          eventId: params.tournament.id,
          isPublished: true,
          isActive: true,
          status: 'published',
          read: false,
          isRead: false,
          createdBy,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          publishedAt: serverTimestamp()
        }
      });
    });

    if (ops.length > 0) {
      await commitWriteOpsInChunks(ops);
    }

    let fcmResult: FcmPushDeliverySummary | undefined;
    if (targetUids.length > 0) {
      fcmResult = await sendFcmPushForTargetUsers({
        userIds: targetUids,
        userId: 'all',
        title: cleanTitle,
        message: cleanMessage,
        type: 'MATCH',
        targetScreen: 'MATCHES',
        targetId: params.tournament.id,
        tournamentId: params.tournament.id,
        eventId: params.tournament.id,
        notificationId: annId,
        priority: params.priority || 'high'
      });
    }

    await logAdminAction(
      'SEND_MATCH_NOTIFICATION',
      'notifications',
      annId,
      `Sent "${cleanTitle}" for match ${params.tournament.tournamentName} to ${params.audience} (${targetUids.length} users, FCM sent: ${fcmResult?.sentCount ?? 0})`
    );

    return { announcementId: annId, deliveredCount: targetUids.length, fcmResult };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `notifications/${annId}`);
    throw error;
  }
}

export async function getTournamentRoom(tournamentId: string): Promise<TournamentRoom | null> {
  const path = 'tournamentRooms';
  if (!auth.currentUser) {
    return null;
  }
  try {
    const snap = await getDoc(doc(db, path, tournamentId));
    if (snap.exists()) {
      return snap.data() as TournamentRoom;
    }
  } catch (roomErr) {
    console.warn(`[getTournamentRoom] Fallback after ${path}/${tournamentId} read warning:`, roomErr);
  }

  try {
    const altSnap = await getDoc(doc(db, 'roomCredentials', tournamentId)).catch(() => null);
    if (altSnap && altSnap.exists()) {
      return altSnap.data() as TournamentRoom;
    }

    const tournSnap = await getDoc(doc(db, 'tournaments', tournamentId)).catch(() => null);
    if (tournSnap && tournSnap.exists()) {
      const td = tournSnap.data() || {};
      const roomId = String(td.roomId || td.room_id || '').trim();
      const roomPassword = String(td.roomPassword || td.room_password || '').trim();
      const isReleased = Boolean(td.isRoomReleased || td.roomReleased || td.isReleased);
      if (roomId || roomPassword || isReleased) {
        return {
          tournamentId,
          roomId,
          roomPassword,
          isReleased,
          releaseDateTime: String(td.roomReleaseTime || td.releaseDateTime || ''),
          matchStartTime: `${td.matchDate || ''} ${td.matchTime || ''}`.trim(),
          updatedBy: String(td.updatedBy || 'admin'),
          updatedAt: String(td.updatedAt || '')
        };
      }
    }
    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `${path}/${tournamentId}`);
    return null;
  }
}

export async function saveTournamentRoom(room: TournamentRoom): Promise<void> {
  const path = 'tournamentRooms';
  const currentUser = auth.currentUser;

  if (!room.tournamentId) {
    throw new Error('Tournament ID is required.');
  }

  const roomIdTrim = (room.roomId || '').trim();
  const roomPasswordTrim = (room.roomPassword || '').trim();
  const hasBothCredentials = Boolean(roomIdTrim && roomPasswordTrim);
  const isReleased = Boolean(room.isReleased);

  if (isReleased && !hasBothCredentials) {
    throw new Error('Both Room ID and Room Password are required before releasing to players.');
  }

  try {
    const prevSnap = await getDoc(doc(db, path, room.tournamentId)).catch(() => null);
    const prevData = prevSnap && prevSnap.exists() ? (prevSnap.data() || {}) : {};
    const nowIso = new Date().toISOString();

    const data: TournamentRoom & Record<string, any> = {
      ...room,
      roomId: roomIdTrim,
      roomPassword: roomPasswordTrim,
      room_id: roomIdTrim,
      room_password: roomPasswordTrim,
      isReleased,
      isRoomReleased: isReleased,
      roomReleased: isReleased,
      published: isReleased,
      releaseDateTime: room.releaseDateTime || (isReleased ? nowIso : ''),
      updatedBy: currentUser?.email || 'admin',
      updatedAt: nowIso
    };

    // 1. Save to tournamentRooms/{tournamentId} (and optionally roomCredentials if permitted)
    let roomDocError: unknown = null;
    try {
      await setDoc(doc(db, path, room.tournamentId), data, { merge: true });
    } catch (err) {
      roomDocError = err;
      console.warn(`[saveTournamentRoom] ${path}/${room.tournamentId} write warning:`, err);
    }
    await setDoc(doc(db, 'roomCredentials', room.tournamentId), data, { merge: true }).catch(() => {});

    // 2. Update the tournament document for the User App
    // Before release: keep credentials hidden on the public tournament doc
    // After release: publish Room ID & Password and transition match to LIVE
    let tournamentUpdated = false;
    try {
      const tournRef = doc(db, 'tournaments', room.tournamentId);
      const tournSnap = await getDoc(tournRef);
      const currentTourn = tournSnap.data() || {};
      const currentStatus = String(currentTourn.tournamentStatus || currentTourn.status || '').toLowerCase();

      const tournamentUpdates: Record<string, any> = {
        roomId: isReleased ? roomIdTrim : '',
        roomPassword: isReleased ? roomPasswordTrim : '',
        room_id: isReleased ? roomIdTrim : '',
        room_password: isReleased ? roomPasswordTrim : '',
        isRoomReleased: isReleased,
        roomReleased: isReleased,
        roomReleaseTime: isReleased ? data.releaseDateTime : '',
        updatedAt: nowIso
      };

      if (isReleased && hasBothCredentials && (currentStatus.includes('upcoming') || currentStatus.includes('open') || currentStatus.includes('full') || currentStatus === 'draft' || currentStatus === '')) {
        tournamentUpdates.tournamentStatus = 'Live';
        tournamentUpdates.status = 'live';
        tournamentUpdates.matchStatus = 'Live';
        tournamentUpdates.match_status = 'Live';
        tournamentUpdates.state = 'live';
        tournamentUpdates.isPublished = true;
        tournamentUpdates.published = true;
        tournamentUpdates.active = true;
        tournamentUpdates.isActive = true;
      }

      await updateDoc(tournRef, tournamentUpdates);
      tournamentUpdated = true;
    } catch (e) {
      console.warn('Direct tournament room credentials update:', e);
    }

    if (roomDocError && !tournamentUpdated) {
      throw roomDocError;
    }

    await logAdminAction(
      isReleased ? 'RELEASE_ROOM_CREDENTIALS' : 'SAVE_ROOM_DRAFT',
      'tournamentRooms',
      room.tournamentId,
      `Room ID: ${roomIdTrim}, Released: ${isReleased}`,
      prevData,
      data as unknown as Record<string, unknown>
    );
  } catch (error) {
    console.error('[RoomReleaseError] Failed to save/release room credentials:', {
      tournamentId: room.tournamentId,
      isReleased,
      error
    });
    handleFirestoreError(error, OperationType.WRITE, `${path}/${room.tournamentId}`);
  }
}

// ----------------- WALLETS & TRANSACTIONS -----------------
export async function fetchUserWallet(userId: string): Promise<Wallet | null> {
  const path = 'wallets';
  try {
    const snap = await getDoc(doc(db, path, userId));
    if (snap.exists()) {
      return snap.data() as Wallet;
    }
    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `${path}/${userId}`);
  }
}

export async function fetchAllWallets(): Promise<Record<string, Wallet>> {
  const path = 'wallets';
  try {
    const snap = await getDocs(collection(db, path));
    const map: Record<string, Wallet> = {};
    snap.docs.forEach(d => {
      map[d.id] = { userId: d.id, ...d.data() } as Wallet;
    });
    return map;
  } catch (error) {
    console.warn('Failed to fetch all wallets:', error);
    return {};
  }
}

export function normalizeTransactionDoc(id: string, raw: Record<string, any> = {}): Transaction {
  const walletRaw = String(raw.walletType || raw.balanceType || raw.wallet || 'main').toLowerCase();
  const walletType: 'main' | 'bonus' | 'winning' =
    walletRaw === 'winning' || walletRaw === 'win'
      ? 'winning'
      : walletRaw === 'bonus'
      ? 'bonus'
      : 'main';

  const rawType = String(raw.transactionType || raw.type || raw.category || '').trim();
  const lowerType = rawType.toLowerCase();
  const rawContext = String(
    `${raw.source || ''} ${raw.reference || ''} ${raw.description || ''} ${raw.note || ''} ${raw.title || ''}`
  ).toLowerCase();
  let transactionType: TransactionType = 'Admin Adjustment';
  if (
    rawType === 'Deposit' ||
    rawType === 'Entry Fee' ||
    rawType === 'Prize Reward' ||
    rawType === 'Kill Reward' ||
    rawType === 'Referral Bonus' ||
    rawType === 'Promo Code Reward' ||
    rawType === 'Spin & Win Reward' ||
    rawType === 'Withdrawal Reserve' ||
    rawType === 'Withdrawal Payment' ||
    rawType === 'Withdrawal Refund' ||
    rawType === 'Deposit Refund' ||
    rawType === 'Admin Adjustment'
  ) {
    transactionType = rawType as TransactionType;
  } else if (
    (lowerType.includes('withdraw') && lowerType.includes('refund')) ||
    (rawContext.includes('withdraw') && rawContext.includes('refund'))
  ) {
    transactionType = 'Withdrawal Refund';
  } else if (lowerType.includes('withdraw') || rawContext.includes('withdraw')) {
    transactionType = 'Withdrawal Payment';
  } else if (
    lowerType.includes('entry') ||
    lowerType.includes('join') ||
    lowerType.includes('match_fee') ||
    rawContext.includes('match_join') ||
    rawContext.includes('joined match') ||
    rawContext.includes('entry fee') ||
    rawContext.includes('joined tournament')
  ) {
    transactionType = 'Entry Fee';
  } else if (lowerType.includes('promo') || lowerType.includes('coupon') || rawContext.includes('promo code')) {
    transactionType = 'Promo Code Reward';
  } else if (
    lowerType.includes('deposit') ||
    lowerType.includes('add_money') ||
    lowerType.includes('recharge') ||
    rawContext.includes('manual upi') ||
    rawContext.includes('manual_upi') ||
    rawContext.includes('lumoupi')
  ) {
    transactionType = 'Deposit';
  } else if (lowerType.includes('kill')) {
    transactionType = 'Kill Reward';
  } else if (lowerType.includes('prize') || lowerType.includes('win') || lowerType.includes('reward') || lowerType.includes('booyah')) {
    transactionType = 'Prize Reward';
  } else if (lowerType.includes('refer')) {
    transactionType = 'Referral Bonus';
  }

  const rawTs = raw.timestamp || raw.createdAt || raw.created_at || raw.date || raw.time;
  let timestamp = '';
  if (rawTs) {
    if (typeof rawTs.toDate === 'function') timestamp = rawTs.toDate().toISOString();
    else if (typeof rawTs === 'number') timestamp = new Date(rawTs > 1e11 ? rawTs : rawTs * 1000).toISOString();
    else if (typeof rawTs === 'string') timestamp = rawTs;
  }

  const rawRelated = raw.relatedId || raw.depositId || raw.deposit_id || raw.orderId || raw.order_id;

  return {
    id,
    transactionId: String(raw.transactionId || raw.txnId || raw.id || id),
    userId: String(raw.userId || raw.uid || raw.playerUid || ''),
    userEmail: String(raw.userEmail || raw.email || ''),
    amount: Number(raw.amount ?? 0) || 0,
    walletType,
    transactionType,
    previousBalance: Number(raw.previousBalance ?? raw.prevBalance ?? 0) || 0,
    newBalance: Number(raw.newBalance ?? raw.balanceAfter ?? raw.amount ?? 0) || 0,
    status: (raw.status === 'pending' || raw.status === 'failed' || raw.status === 'reversed') ? raw.status : 'successful',
    reference: String(raw.reference || raw.description || raw.note || raw.title || raw.utrNumber || raw.utr || transactionType),
    relatedId: rawRelated ? String(rawRelated) : undefined,
    createdBy: raw.createdBy ? String(raw.createdBy) : undefined,
    timestamp
  };
}

function extractCanonicalDepositUtr(reference: string): string {
  const ref = String(reference || '').trim();
  if (!ref) return '';

  // Matches "Manual UPI • UTR 123456789012", "UTR: 123456789012", "UTR #123456", etc.
  const labeledMatch = ref.match(/\butr\b\s*[:#\-•·]?\s*([a-z0-9]{4,40})/i);
  if (labeledMatch && labeledMatch[1]) {
    const cleaned = labeledMatch[1].toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleaned && cleaned !== 'PENDING' && cleaned !== 'PENDINGPAYMENT' && cleaned !== 'NONE') {
      return cleaned;
    }
  }

  // Matches raw alphanumeric UTR stored directly in reference (e.g. "432198765432")
  const compact = ref.replace(/\s+/g, '');
  if (/^[a-z0-9]{6,40}$/i.test(compact) && /\d/.test(compact)) {
    const cleaned = compact.toUpperCase();
    if (cleaned !== 'PENDINGPAYMENT') {
      return cleaned;
    }
  }

  return '';
}

function isDepositDuplicateCandidate(txn: Transaction): boolean {
  if (txn.transactionType === 'Deposit') return true;
  const refLower = String(txn.reference || '').toLowerCase();
  return refLower.includes('manual upi') || refLower.includes('utr');
}

function scoreDepositTxn(txn: Transaction): number {
  let score = 0;
  if (txn.status === 'successful') score += 100;
  else if (txn.status === 'pending') score += 20;
  if (String(txn.id || '').startsWith('txn_dep_')) score += 30;
  if (Number(txn.previousBalance || 0) > 0 || Number(txn.newBalance || 0) > 0) score += 10;
  if (txn.relatedId) score += 5;
  if (String(txn.reference || '').toLowerCase().includes('manual upi')) score += 2;
  return score;
}

/**
 * Deduplicates duplicate Manual UPI / Deposit ledger entries (e.g., when both the User App
 * and Admin Panel write separate transaction records for the same depositId or UTR).
 */
export function deduplicateDepositTransactions(
  list: Transaction[],
  options?: { singleUserScope?: boolean }
): Transaction[] {
  const result: Transaction[] = [];
  const keyToIndex = new Map<string, number>();

  for (const txn of list) {
    if (!isDepositDuplicateCandidate(txn)) {
      result.push(txn);
      continue;
    }

    const ownerKey = options?.singleUserScope
      ? 'single_user'
      : String(txn.userId || txn.userEmail || '').trim().toLowerCase();
    const amountPaise = Math.round(Math.abs(Number(txn.amount || 0)) * 100);
    const utr = extractCanonicalDepositUtr(txn.reference || '');
    const derivedDepId = String(txn.id || '').startsWith('txn_dep_')
      ? String(txn.id).slice('txn_dep_'.length).trim()
      : '';
    const relId = String(txn.relatedId || derivedDepId || '').trim();
    const refNorm = String(txn.reference || '').trim().toLowerCase().replace(/\s+/g, ' ');

    const keys: string[] = [];
    if (relId) {
      keys.push(`rel:${ownerKey}:${relId}`);
    }
    if (utr) {
      keys.push(`utr:${ownerKey}:${utr}:${amountPaise}`);
    }
    if (refNorm.includes('manual upi') && refNorm.includes('utr')) {
      keys.push(`ref:${ownerKey}:${refNorm}:${amountPaise}`);
    }

    let existingIndex: number | undefined;
    for (const k of keys) {
      const idx = keyToIndex.get(k);
      if (idx !== undefined) {
        existingIndex = idx;
        break;
      }
    }

    if (existingIndex === undefined) {
      const newIdx = result.length;
      result.push(txn);
      for (const k of keys) {
        keyToIndex.set(k, newIdx);
      }
    } else {
      const existing = result[existingIndex];
      const keepNew = scoreDepositTxn(txn) > scoreDepositTxn(existing);
      const primary = keepNew ? txn : existing;
      const secondary = keepNew ? existing : txn;

      // Prefer the human-readable "Manual UPI • UTR ..." reference when one record only stores raw digits
      const primaryRef = String(primary.reference || '').trim();
      const secondaryRef = String(secondary.reference || '').trim();
      const bestRef =
        primaryRef.toLowerCase().includes('manual upi')
          ? primaryRef
          : secondaryRef.toLowerCase().includes('manual upi')
          ? secondaryRef
          : primaryRef || secondaryRef;

      result[existingIndex] = {
        ...primary,
        reference: bestRef,
        relatedId: primary.relatedId || secondary.relatedId,
        userEmail: primary.userEmail || secondary.userEmail,
        timestamp: primary.timestamp || secondary.timestamp
      };

      for (const k of keys) {
        keyToIndex.set(k, existingIndex);
      }
    }
  }

  return result;
}

export async function fetchTransactions(): Promise<Transaction[]> {
  const path = 'transactions';
  try {
    const snap = await getDocs(collection(db, path));
    const list = snap.docs.map(d => normalizeTransactionDoc(d.id, d.data()));
    const sorted = list.sort((a, b) => (new Date(b.timestamp || 0).getTime() || 0) - (new Date(a.timestamp || 0).getTime() || 0));
    return deduplicateDepositTransactions(sorted);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function adjustUserWallet(
  userId: string,
  userEmail: string,
  walletType: 'main' | 'bonus' | 'winning',
  amount: number, // can be positive or negative
  reason: string
): Promise<void> {
  const currentUser = requireAuthenticatedAdmin('adjusting user wallet');
  const walletRef = doc(db, 'wallets', userId);
  const userRef = doc(db, 'users', userId);
  const txnId = 'txn_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
  const txnRef = doc(db, 'transactions', txnId);

  try {
    let prevBal = 0;
    let newBal = 0;
    let finalUpdatedWallet: Wallet | null = null;
    let finalTxnRecord: Record<string, any> | null = null;
    const nowIso = new Date().toISOString();

    await runTransaction(db, async (transaction) => {
      // 1. ALL READS FIRST
      const walletSnap = await transaction.get(walletRef);

      // 2. CALCULATE
      let currentWallet: Wallet;
      if (!walletSnap.exists()) {
        currentWallet = {
          userId,
          mainBalance: 0,
          bonusBalance: 0,
          winningBalance: 0,
          totalDeposits: 0,
          totalWithdrawals: 0,
          updatedAt: nowIso,
        };
      } else {
        currentWallet = walletSnap.data() as Wallet;
      }

      prevBal = walletType === 'main' 
        ? Number(currentWallet.mainBalance || 0)
        : walletType === 'bonus' 
          ? Number(currentWallet.bonusBalance || 0)
          : Number(currentWallet.winningBalance || 0);

      newBal = prevBal + Number(amount);
      if (newBal < 0) {
        throw new Error(`Insufficient ${walletType} balance to deduct ₹${Math.abs(amount)}. Current balance: ₹${prevBal}`);
      }

      const updatedWallet: Wallet = {
        ...currentWallet,
        [walletType === 'main' ? 'mainBalance' : walletType === 'bonus' ? 'bonusBalance' : 'winningBalance']: newBal,
        updatedAt: nowIso
      };
      finalUpdatedWallet = updatedWallet;

      const txnRecord = {
        id: txnId,
        transactionId: txnId,
        userId,
        userEmail,
        amount: Math.abs(amount),
        walletType,
        transactionType: 'Admin Adjustment' as TransactionType,
        type: amount >= 0 ? 'credit' : 'debit',
        source: 'admin_adjustment',
        previousBalance: prevBal,
        newBalance: newBal,
        status: 'successful' as const,
        reference: `Admin Adjustment: ${reason} (${amount >= 0 ? '+' : '-'}₹${Math.abs(amount)})`,
        createdBy: currentUser?.email || 'admin',
        createdAt: nowIso,
        timestamp: nowIso
      };
      finalTxnRecord = txnRecord;

      // 3. ALL WRITES AFTER READS (Canonical collections only inside transaction)
      transaction.set(walletRef, updatedWallet, { merge: true });
      transaction.set(txnRef, txnRecord);
    });

    // Optional mirror updates outside transaction in background so core wallet adjustment returns immediately
    const bgMirrorTasks: Promise<unknown>[] = [];
    if (finalUpdatedWallet) {
      const uw = finalUpdatedWallet as Wallet;
      const userUpdates: Record<string, any> = { updatedAt: nowIso };
      if (walletType === 'main') {
        userUpdates.mainBalance = newBal;
        userUpdates.walletBalance = newBal + Number(uw.bonusBalance || 0) + Number(uw.winningBalance || 0);
      } else if (walletType === 'bonus') {
        userUpdates.bonusBalance = newBal;
      } else if (walletType === 'winning') {
        userUpdates.winningBalance = newBal;
      }
      bgMirrorTasks.push(updateDoc(userRef, userUpdates).catch(() => {}));
    }
    if (finalTxnRecord) {
      bgMirrorTasks.push(setDoc(doc(db, 'walletTransactions', txnId), finalTxnRecord).catch(() => {}));
      bgMirrorTasks.push(setDoc(doc(db, 'wallet_transactions', txnId), finalTxnRecord).catch(() => {}));
    }
    bgMirrorTasks.push(
      logAdminAction(
        'ADMIN_WALLET_ADJUSTMENT',
        'wallets',
        userId,
        reason,
        { [walletType]: prevBal },
        { [walletType]: newBal, amount }
      )
    );
    void Promise.all(bgMirrorTasks);
  } catch (error) {
    console.error('[WalletAdjustmentError] Failed to adjust user wallet:', { userId, walletType, amount, error });
    handleFirestoreError(error, OperationType.WRITE, `wallets/${userId}`);
  }
}

// ----------------- DEPOSITS (MANUAL UPI & USER APP) -----------------
export function normalizeDepositDoc(id: string, raw: Record<string, any> = {}): DepositRequest {
  // Amount parsing (handles number, string with ₹, commas, or string numbers)
  let amount = 0;
  if (typeof raw.amount === 'number') {
    amount = raw.amount;
  } else if (typeof raw.amount === 'string') {
    amount = parseFloat(raw.amount.replace(/[^0-9.-]+/g, '')) || 0;
  } else if (raw.depositAmount !== undefined) {
    amount = typeof raw.depositAmount === 'number' ? raw.depositAmount : (parseFloat(String(raw.depositAmount).replace(/[^0-9.-]+/g, '')) || 0);
  } else if (raw.deposit_amount !== undefined) {
    amount = typeof raw.deposit_amount === 'number' ? raw.deposit_amount : (parseFloat(String(raw.deposit_amount).replace(/[^0-9.-]+/g, '')) || 0);
  } else if (typeof raw.coins === 'number') {
    amount = raw.coins;
  } else if (typeof raw.coinsAdded === 'number') {
    amount = raw.coinsAdded;
  } else if (typeof raw.coins_added === 'number') {
    amount = raw.coins_added;
  } else if (typeof raw.points === 'number') {
    amount = raw.points;
  } else if (typeof raw.price === 'number') {
    amount = raw.price;
  } else if (typeof raw.money === 'number') {
    amount = raw.money;
  } else if (typeof raw.value === 'number') {
    amount = raw.value;
  }

  // UTR / Transaction Reference ID
  const utrNumber = String(
    raw.utrNumber ||
    raw.utr ||
    raw.utr_number ||
    raw.utrNo ||
    raw.utr_no ||
    raw.transactionId ||
    raw.transaction_id ||
    raw.transId ||
    raw.trans_id ||
    raw.txnId ||
    raw.txn_id ||
    raw.refNo ||
    raw.ref_no ||
    raw.referenceNumber ||
    raw.reference_number ||
    raw.refNumber ||
    raw.reference ||
    raw.paymentId ||
    raw.payment_id ||
    raw.upiRef ||
    raw.upi_ref ||
    raw.paymentRef ||
    raw.orderId ||
    raw.order_id ||
    raw.id ||
    id ||
    '—'
  ).trim();

  // Screenshot / Proof URL
  const screenshotUrl = String(
    raw.screenshotUrl ||
    raw.screenshot_url ||
    raw.screenshot ||
    raw.screenShot ||
    raw.paymentProofUrl ||
    raw.payment_proof_url ||
    raw.paymentProof ||
    raw.payment_proof ||
    raw.proofImage ||
    raw.proof_image ||
    raw.screenshotBase64 ||
    raw.imageUrl ||
    raw.image_url ||
    raw.receiptUrl ||
    raw.receipt_url ||
    raw.proofUrl ||
    raw.proof_url ||
    raw.paymentScreenshot ||
    raw.payment_screenshot ||
    raw.slipUrl ||
    raw.slip_url ||
    raw.slip ||
    raw.photoUrl ||
    raw.photo_url ||
    raw.screenshotPath ||
    raw.screenshot_path ||
    raw.storagePath ||
    raw.storage_path ||
    raw.url ||
    raw.image ||
    ''
  ).trim();

  // Status mapping (IMPORTANT: do NOT treat isApproved === false as rejected when status is pending!)
  const rawStatus = String(raw.status || raw.approvalStatus || raw.paymentStatus || raw.payment_status || raw.depositStatus || raw.deposit_status || raw.state || 'pending').toLowerCase().trim();
  let status: 'pending' | 'approved' | 'rejected' = 'pending';
  if (
    rawStatus.includes('approve') ||
    rawStatus.includes('success') ||
    rawStatus.includes('complete') ||
    rawStatus.includes('paid') ||
    rawStatus.includes('verified') ||
    rawStatus.includes('accept') ||
    rawStatus.includes('done') ||
    raw.isApproved === true
  ) {
    status = 'approved';
  } else if (
    rawStatus.includes('reject') ||
    rawStatus.includes('fail') ||
    rawStatus.includes('cancel') ||
    rawStatus.includes('decline')
  ) {
    status = 'rejected';
  } else {
    status = 'pending';
  }

  // User identification
  const userId = String(
    raw.userId || 
    raw.user_id || 
    raw.uid || 
    raw.playerUid || 
    raw.playerId || 
    raw.player_id || 
    raw.userUid || 
    raw.user_uid || 
    raw.user?.uid || 
    raw.player?.uid || 
    '—'
  ).trim();

  const userEmail = String(
    raw.userEmail || 
    raw.email || 
    raw.user_email || 
    raw.mail || 
    raw.user?.email || 
    raw.player?.email || 
    '—'
  ).trim();

  const userName = String(
    raw.userName || 
    raw.user_name || 
    raw.name || 
    raw.fullName || 
    raw.full_name || 
    raw.playerName || 
    raw.player_name || 
    raw.displayName || 
    raw.display_name || 
    raw.user?.name || 
    raw.user?.displayName || 
    raw.player?.name || 
    ''
  ).trim();

  const userPhone = String(
    raw.userPhone || 
    raw.phone || 
    raw.phoneNumber || 
    raw.phone_number || 
    raw.mobile || 
    raw.mobileNumber || 
    raw.mobile_number || 
    raw.contact || 
    raw.user?.phone || 
    ''
  ).trim();

  const freeFireName = String(
    raw.freeFireName || 
    raw.ffName || 
    raw.ff_name || 
    raw.ign || 
    raw.inGameName || 
    raw.in_game_name || 
    raw.player_name || 
    raw.gameName || 
    ''
  ).trim();

  const freeFireUid = String(
    raw.freeFireUid || 
    raw.ffUid || 
    raw.ff_uid || 
    raw.gameUid || 
    raw.game_uid || 
    raw.uid_game || 
    raw.inGameUid || 
    ''
  ).trim();

  // Payment Method (normalized to MANUAL UPI for Manual UPI / UPI deposits)
  const rawPaymentMethod = String(
    raw.paymentMethod ||
    raw.payment_method ||
    raw.method ||
    raw.mode ||
    raw.paymentMode ||
    raw.payment_mode ||
    raw.type ||
    raw.gateway ||
    'MANUAL UPI'
  ).trim();
  const normalizedMethodKey = rawPaymentMethod.toLowerCase();
  const paymentMethod =
    !rawPaymentMethod ||
    normalizedMethodKey === 'upi' ||
    normalizedMethodKey === 'manual_upi' ||
    normalizedMethodKey === 'manual upi' ||
    normalizedMethodKey === 'manual'
      ? 'MANUAL UPI'
      : rawPaymentMethod.toUpperCase();

  // Date / Timestamp extraction
  let timestampMillis = Date.now();
  let createdAtStr = new Date().toISOString();
  const rawDate = raw.createdAt || raw.created_at || raw.timestamp || raw.date || raw.time || raw.dateTime || raw.datetime || raw.submittedAt || raw.submitted_at || raw.submissionDate;
  if (rawDate) {
    if (typeof rawDate.toDate === 'function') {
      const d = rawDate.toDate();
      timestampMillis = d.getTime();
      createdAtStr = d.toISOString();
    } else if (typeof rawDate === 'number') {
      timestampMillis = rawDate > 1e11 ? rawDate : rawDate * 1000;
      createdAtStr = new Date(timestampMillis).toISOString();
    } else if (typeof rawDate === 'string') {
      const parsed = Date.parse(rawDate);
      if (!isNaN(parsed)) {
        timestampMillis = parsed;
        createdAtStr = new Date(parsed).toISOString();
      } else {
        createdAtStr = rawDate;
      }
    }
  }

  const parseOptionalDate = (val: any): string | undefined => {
    if (!val) return undefined;
    if (typeof val.toDate === 'function') return val.toDate().toISOString();
    if (typeof val === 'number') return new Date(val > 1e11 ? val : val * 1000).toISOString();
    if (typeof val === 'string') return val;
    return undefined;
  };

  const approvedAt = parseOptionalDate(raw.approvedAt || raw.approved_at);
  const creditedAt = parseOptionalDate(raw.creditedAt || raw.credited_at) || approvedAt;
  const rejectedAt = parseOptionalDate(raw.rejectedAt || raw.rejected_at);
  const reviewedAt = parseOptionalDate(raw.reviewedAt || raw.reviewed_at);
  const verifiedAt = parseOptionalDate(raw.verifiedAt || raw.verified_at) || approvedAt;
  const processedAt = parseOptionalDate(raw.processedAt || raw.processed_at) || verifiedAt || approvedAt || rejectedAt || reviewedAt;
  const updatedAt = parseOptionalDate(raw.updatedAt || raw.updated_at) || processedAt || createdAtStr;
  const rejectionReason = raw.rejectionReason || raw.rejection_reason || raw.rejectReason || raw.reason || undefined;
  const adminRemark = raw.adminRemark || raw.admin_remark || raw.remark || raw.notes || rejectionReason || undefined;
  const transactionId = String(raw.transactionId || raw.transaction_id || raw.orderId || raw.order_id || raw.txnId || raw.requestId || id).trim();
  const providerReferenceId = String(
    raw.providerReferenceId ||
    raw.provider_reference_id ||
    raw.utrNumber ||
    raw.utr ||
    raw.bankReferenceId ||
    utrNumber ||
    '—'
  ).trim();
  const verificationSource = String(
    raw.verificationSource ||
    raw.verification_source ||
    (status === 'approved'
      ? 'Admin Verified (Manual UPI)'
      : status === 'rejected'
      ? 'Admin Rejected'
      : 'Awaiting Manual Verification')
  ).trim();
  const approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED' =
    status === 'approved' ? 'APPROVED' : status === 'rejected' ? 'REJECTED' : 'PENDING';

  return {
    id,
    requestId: String(raw.requestId || raw.depositId || raw.orderId || raw.txnId || raw.id || id).trim(),
    transactionId,
    providerReferenceId,
    userId,
    userEmail,
    userName: userName || undefined,
    userPhone: userPhone || undefined,
    freeFireName: freeFireName || undefined,
    freeFireUid: freeFireUid || undefined,
    amount,
    utrNumber,
    screenshotUrl,
    status,
    approvalStatus,
    rawStatus: String(raw.rawStatus || raw.paymentStatus || raw.status || raw.approvalStatus || rawStatus),
    adminRemark: adminRemark ? String(adminRemark).trim() : undefined,
    rejectionReason: rejectionReason ? String(rejectionReason).trim() : undefined,
    processedBy: raw.processedBy || raw.approvedBy || raw.rejectedBy || raw.reviewedBy || undefined,
    processedAt,
    verifiedAt,
    creditedAt,
    verificationSource,
    reviewedBy: raw.reviewedBy || raw.reviewed_by || undefined,
    reviewedAt,
    approvedBy: raw.approvedBy || raw.approved_by || raw.reviewedBy || undefined,
    approvedByEmail: raw.approvedByEmail || undefined,
    approvedAt,
    rejectedBy: raw.rejectedBy || raw.rejected_by || undefined,
    rejectedByEmail: raw.rejectedByEmail || undefined,
    rejectedAt,
    balanceCredited: Boolean(raw.balanceCredited || raw.balance_credited || (status === 'approved' && raw.credited !== false)),
    createdAt: createdAtStr,
    updatedAt,
    timestampMillis,
    paymentMethod,
    raw
  };
}

const resolvedScreenshotCache = new Map<string, string>();

/**
 * Resolves a deposit screenshot field whether it is an HTTPS URL, data:image URI,
 * gs:// Firebase Storage URI, or relative Firebase Storage object path.
 */
export async function resolveDepositScreenshotUrl(rawUrlOrPath?: string | null): Promise<string> {
  const val = String(rawUrlOrPath || '').trim();
  if (!val) return '';
  if (/^https?:\/\//i.test(val) || /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(val)) {
    return val;
  }
  if (resolvedScreenshotCache.has(val)) {
    return resolvedScreenshotCache.get(val)!;
  }
  try {
    const cleanPath = val.startsWith('gs://')
      ? val.replace(/^gs:\/\/[^/]+\//i, '')
      : val.replace(/^\/+/, '');
    if (!cleanPath) return '';
    const downloadUrl = await getDownloadURL(storageRef(storage, cleanPath));
    resolvedScreenshotCache.set(val, downloadUrl);
    return downloadUrl;
  } catch (err) {
    console.warn('[Storage] Failed to resolve deposit screenshot path:', val, err);
    return '';
  }
}

const LIVE_DEPOSIT_COLLECTIONS = ['deposits', 'depositRequests', 'deposit_requests'] as const;

// Real-time deposits listener across primary + User App alias collections
export function subscribeToDeposits(
  onData: (deposits: DepositRequest[]) => void,
  onError?: (err: Error) => void
): () => void {
  const buckets = new Map<string, DepositRequest[]>();
  const emitMerged = () => {
    const byId = new Map<string, DepositRequest>();
    for (const colName of LIVE_DEPOSIT_COLLECTIONS) {
      const items = buckets.get(colName) || [];
      for (const item of items) {
        if (!byId.has(item.id)) {
          byId.set(item.id, item);
        }
      }
    }
    const merged = Array.from(byId.values());
    merged.sort((a, b) => (b.timestampMillis || 0) - (a.timestampMillis || 0));
    onData(merged);
  };

  const unsubscribers = LIVE_DEPOSIT_COLLECTIONS.map((colName) =>
    onSnapshot(
      collection(db, colName),
      (snapshot) => {
        const list = snapshot.docs.map((docSnap) => ({
          ...normalizeDepositDoc(docSnap.id, docSnap.data()),
          sourceCollection: colName
        }));
        buckets.set(colName, list);
        emitMerged();
      },
      (error) => {
        console.warn(`[subscribeToDeposits:${colName} warning]:`, error.message || String(error));
        if (colName === 'deposits' && onError) {
          onError(error);
        }
      }
    )
  );

  return () => {
    unsubscribers.forEach((u) => {
      try {
        u();
      } catch {
        // ignore
      }
    });
  };
}

export async function fetchDeposits(): Promise<DepositRequest[]> {
  const byId = new Map<string, DepositRequest>();
  let primaryError: unknown = null;
  for (const colName of LIVE_DEPOSIT_COLLECTIONS) {
    try {
      const snap = await getDocs(collection(db, colName));
      snap.docs.forEach((d) => {
        if (!byId.has(d.id)) {
          byId.set(d.id, {
            ...normalizeDepositDoc(d.id, d.data()),
            sourceCollection: colName
          });
        }
      });
    } catch (error) {
      if (colName === 'deposits') {
        primaryError = error;
      }
    }
  }
  if (byId.size === 0 && primaryError) {
    handleFirestoreError(primaryError, OperationType.LIST, 'deposits');
  }
  const list = Array.from(byId.values());
  return list.sort((a, b) => (b.timestampMillis || 0) - (a.timestampMillis || 0));
}

export async function approveDepositRequest(depositId: string, adminRemark: string = ''): Promise<void> {
  const currentUser = requireAuthenticatedAdmin('approving deposit request');
  const token = await currentUser.getIdToken();
  const cleanRemark = (adminRemark || '').trim();

  // 1. Trusted server-side atomic deposit approval (enforces RBAC + double-credit protection)
  try {
    if (token) {
      const approveUrl = depositId.includes('/')
        ? '/api/deposits/approve'
        : `/api/deposits/${encodeURIComponent(depositId)}/approve`;
      const resp = await fetch(approveUrl, {
        method: 'POST',
        credentials: 'include',
        headers: buildAdminApiHeaders(token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ depositId, adminRemark: cleanRemark })
      });

      const rawText = await resp.text().catch(() => '');
      let payload: Record<string, any> = {};
      if (rawText) {
        try {
          payload = JSON.parse(rawText);
        } catch {
          payload = {};
        }
      }

      if (resp.ok && (payload.ok || payload.success)) {
        await logAdminAction(
          'APPROVE_DEPOSIT',
          payload.collection || 'deposits',
          depositId,
          `Approved ₹${payload.amount ?? ''} UTR: ${payload.utrNumber ?? '—'} for user: ${payload.userId ?? ''}${cleanRemark ? ` (Remark: ${cleanRemark})` : ''}`,
          { status: 'pending' },
          {
            status: 'approved',
            approvalStatus: 'APPROVED',
            balanceCredited: true,
            approvedBy: currentUser.uid,
            creditedAt: payload.creditedAt,
            transactionId: payload.transactionId,
            adminRemark: cleanRemark
          }
        ).catch(() => {});
        return;
      }

      const hasServerJsonPayload = Boolean(
        payload && (payload.message || payload.error || payload.errorCode || payload.status)
      );

      if (resp.status === 403 && payload.errorCode === 'TWO_STEP_SESSION_REQUIRED') {
        notifyTwoStepSessionExpired();
        throw new Error(
          payload.message || 'Your 2-Step Verification session expired. Please enter your 2-Step code again.'
        );
      }

      if (resp.status === 409) {
        throw new Error(payload.message || 'Deposit has already been processed.');
      }

      if (
        hasServerJsonPayload &&
        (resp.status === 400 || resp.status === 401 || resp.status === 403 || resp.status === 404)
      ) {
        const detail = String(payload.message || payload.error || '').trim();
        throw new Error(detail || `Server rejected deposit approval (HTTP ${resp.status}).`);
      }
      // If upstream proxy/CDN/static host returned an HTML or empty 403/404/405 response (non-JSON),
      // proceed to Step 2 atomic Firestore transaction protected by Firestore Security Rules.
    }
  } catch (serverErr) {
    if (
      serverErr instanceof Error &&
      (serverErr.message.includes('already been processed') ||
        serverErr.message.includes('Duplicate UTR') ||
        serverErr.message.includes('Unauthorized') ||
        serverErr.message.includes('Insufficient permissions') ||
        serverErr.message.includes('Insufficient privileges') ||
        serverErr.message.includes('2-Step Verification') ||
        serverErr.message.includes('CSRF') ||
        serverErr.message.includes('does not exist') ||
        serverErr.message.includes('not found') ||
        serverErr.message.includes('Invalid deposit') ||
        serverErr.message.includes('Server rejected'))
    ) {
      throw serverErr;
    }
  }

  // 2. Atomic Firestore runTransaction fallback with deterministic transaction ID (double-credit proof)
  const nowIso = new Date().toISOString();
  const safeId = depositId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const txnId = `txn_dep_${safeId}`;
  const txnRef = doc(db, 'transactions', txnId);
  const depositCollections = [
    'deposits',
    'depositRequests',
    'deposit_requests',
    'manualDeposits',
    'upi_deposits',
    'wallet_deposits'
  ];

  // Probe paymentIdempotency access BEFORE entering runTransaction so a permission-denied
  // error on that collection can never poison the Firestore transaction commit.
  let canUsePaymentIdempotency = true;
  try {
    await getDoc(doc(db, 'paymentIdempotency', `probe_${safeId}`));
  } catch (probeErr: any) {
    const code = String(probeErr?.code || '').toLowerCase();
    const msg = probeErr instanceof Error ? probeErr.message : String(probeErr || '');
    if (code === 'permission-denied' || msg.toLowerCase().includes('insufficient permissions')) {
      canUsePaymentIdempotency = false;
    }
  }

  try {
    let depositAmount = 0;
    let depositUtr = '';
    let targetUserId = '';
    let rawStatus = 'pending';
    let targetCollection = 'deposits';
    let finalNewBal = 0;
    let finalTxnRecord: Record<string, any> | null = null;

    await runTransaction(db, async (transaction) => {
      // PHASE 1: ALL TRANSACTION READS FIRST
      let activeDepositRef = doc(db, 'deposits', depositId);
      let depSnap = await transaction.get(activeDepositRef);

      if (!depSnap.exists()) {
        for (const col of depositCollections.slice(1)) {
          const altRef = doc(db, col, depositId);
          const altSnap = await transaction.get(altRef);
          if (altSnap.exists()) {
            depSnap = altSnap;
            activeDepositRef = altRef;
            targetCollection = col;
            break;
          }
        }
        if (!depSnap.exists()) {
          throw new Error('Deposit record not found.');
        }
      }

      const existingTxnSnap = await transaction.get(txnRef);

      const rawData = (depSnap.data() || {}) as Record<string, any>;
      const deposit = normalizeDepositDoc(depSnap.id, rawData);

      // Strict double-credit protection
      if (
        rawData.balanceCredited === true ||
        rawData.balance_credited === true ||
        deposit.balanceCredited === true ||
        deposit.status === 'approved' ||
        String(rawData.approvalStatus || '').toUpperCase() === 'APPROVED' ||
        existingTxnSnap.exists()
      ) {
        throw new Error('Deposit has already been processed.');
      }

      if (deposit.status !== 'pending') {
        throw new Error('Deposit has already been processed.');
      }

      if (!deposit.amount || isNaN(deposit.amount) || deposit.amount <= 0) {
        throw new Error('Invalid deposit amount. Amount must be greater than ₹0.');
      }

      if (!deposit.userId || deposit.userId === '—') {
        throw new Error('Deposit does not belong to a valid user.');
      }

      depositAmount = deposit.amount;
      depositUtr = deposit.utrNumber;
      targetUserId = deposit.userId;
      rawStatus = rawData.status || 'pending';

      const walletRef = doc(db, 'wallets', deposit.userId);
      const walletSnap = await transaction.get(walletRef);

      const cleanedUtr = String(deposit.utrNumber || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
      const utrLockRef =
        canUsePaymentIdempotency && cleanedUtr && cleanedUtr.length >= 6 && cleanedUtr !== 'PENDINGPAYMENT'
          ? doc(db, 'paymentIdempotency', `utr_${cleanedUtr.slice(0, 64)}`)
          : null;
      if (utrLockRef) {
        const utrLockSnap = await transaction.get(utrLockRef);
        if (utrLockSnap.exists() && String(utrLockSnap.data()?.depositId || '') !== depositId) {
          throw new Error(
            `Duplicate UTR detected (${deposit.utrNumber}). This UTR has already been approved and credited.`
          );
        }
      }

      // PHASE 2: CALCULATE NEW WALLET MAIN BALANCE
      const currentWallet: Wallet = !walletSnap.exists()
        ? {
            userId: deposit.userId,
            mainBalance: 0,
            bonusBalance: 0,
            winningBalance: 0,
            totalDeposits: 0,
            totalWithdrawals: 0,
            updatedAt: nowIso
          }
        : (walletSnap.data() as Wallet);

      const prevBal = Number(currentWallet.mainBalance || 0);
      const newBal = prevBal + deposit.amount;
      finalNewBal = newBal;

      // PHASE 3: ATOMIC WRITES (including UTR uniqueness lock when permitted)
      if (utrLockRef) {
        transaction.set(utrLockRef, {
          id: `utr_${cleanedUtr.slice(0, 64)}`,
          type: 'deposit_utr',
          utrNumber: deposit.utrNumber,
          depositId,
          userId: deposit.userId,
          amount: deposit.amount,
          approvedBy: currentUser.uid,
          createdAt: nowIso
        });
      }

      transaction.set(
        walletRef,
        {
          ...currentWallet,
          userId: deposit.userId,
          mainBalance: newBal,
          totalDeposits: Number(currentWallet.totalDeposits || 0) + deposit.amount,
          updatedAt: nowIso
        },
        { merge: true }
      );

      const txnRecord = {
        id: txnId,
        transactionId: txnId,
        userId: deposit.userId,
        userEmail: deposit.userEmail !== '—' ? deposit.userEmail : '',
        amount: deposit.amount,
        walletType: 'main',
        transactionType: 'Deposit',
        type: 'deposit',
        source: 'manual_upi',
        paymentMethod: 'MANUAL UPI',
        previousBalance: prevBal,
        newBalance: newBal,
        status: 'successful',
        reference: deposit.utrNumber,
        relatedId: depositId,
        adminRemark: cleanRemark || 'Verified & Approved by Admin',
        createdBy: currentUser.uid,
        createdByEmail: currentUser.email || '',
        createdAt: nowIso,
        timestamp: nowIso
      };
      finalTxnRecord = txnRecord;
      transaction.set(txnRef, txnRecord);

      const updatePayload: Record<string, any> = {
        status: 'approved',
        approvalStatus: 'APPROVED',
        paymentMethod: 'MANUAL UPI',
        balanceCredited: true,
        transactionId: txnId,
        providerReferenceId: deposit.utrNumber,
        verificationSource: `Admin Verified (${currentUser.email || currentUser.uid})`,
        verifiedAt: nowIso,
        processedAt: nowIso,
        processedBy: currentUser.uid,
        approvedAt: nowIso,
        creditedAt: nowIso,
        approvedBy: currentUser.uid,
        approvedByEmail: currentUser.email || '',
        reviewedBy: currentUser.uid,
        reviewedAt: nowIso,
        adminRemark: cleanRemark || 'Approved by Admin',
        updatedAt: nowIso
      };
      if (rawData.paymentStatus !== undefined) updatePayload.paymentStatus = 'approved';
      if (rawData.payment_status !== undefined) updatePayload.payment_status = 'approved';
      if (rawData.state !== undefined) updatePayload.state = 'approved';
      if (rawData.isApproved !== undefined) updatePayload.isApproved = true;

      transaction.update(activeDepositRef, updatePayload);

      const notifId = `notif_dep_${safeId}`;
      transaction.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: deposit.userId,
        title: 'Deposit Approved',
        message: `Your Manual UPI deposit of ₹${deposit.amount} (UTR: ${deposit.utrNumber}) has been verified and credited to your Main Balance.${cleanRemark ? ` Remark: ${cleanRemark}` : ''}`,
        type: 'deposit_approved',
        amount: deposit.amount,
        utrNumber: deposit.utrNumber,
        adminRemark: cleanRemark || '',
        createdAt: nowIso,
        isRead: false
      });
    });

    const bgTasks: Promise<unknown>[] = [];
    if (targetUserId && targetUserId !== '—') {
      bgTasks.push(
        updateDoc(doc(db, 'users', targetUserId), {
          mainBalance: finalNewBal,
          updatedAt: nowIso
        }).catch(() => {})
      );
    }
    if (finalTxnRecord) {
      bgTasks.push(setDoc(doc(db, 'walletTransactions', txnId), finalTxnRecord).catch(() => {}));
      bgTasks.push(setDoc(doc(db, 'wallet_transactions', txnId), finalTxnRecord).catch(() => {}));
    }
    bgTasks.push(
      logAdminAction(
        'APPROVE_DEPOSIT',
        targetCollection,
        depositId,
        `Approved ₹${depositAmount} UTR: ${depositUtr} for user: ${targetUserId}${cleanRemark ? ` (Remark: ${cleanRemark})` : ''}`,
        { status: rawStatus },
        {
          status: 'approved',
          approvalStatus: 'APPROVED',
          balanceCredited: true,
          approvedBy: currentUser.uid,
          creditedAt: nowIso,
          processedAt: nowIso,
          adminRemark: cleanRemark
        }
      )
    );
    void Promise.all(bgTasks);
  } catch (error) {
    if (error instanceof Error && error.message.includes('already been processed')) {
      throw error;
    }
    console.error('[DepositApprovalError] Failed to approve deposit:', { depositId, adminRemark, error });
    handleFirestoreError(error, OperationType.WRITE, `deposits/${depositId}`);
  }
}

export async function rejectDepositRequest(depositId: string, reason: string): Promise<void> {
  const currentUser = requireAuthenticatedAdmin('rejecting deposit request');
  const token = await currentUser.getIdToken();
  const cleanReason = (reason || '').trim();

  if (!cleanReason) {
    throw new Error('Mandatory rejection reason is required.');
  }

  // 1. Trusted server-side rejection (verifies RBAC, never touches wallet, notifies user)
  try {
    if (token) {
      const rejectUrl = depositId.includes('/')
        ? '/api/deposits/reject'
        : `/api/deposits/${encodeURIComponent(depositId)}/reject`;
      const resp = await fetch(rejectUrl, {
        method: 'POST',
        credentials: 'include',
        headers: buildAdminApiHeaders(token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ depositId, reason: cleanReason })
      });

      const rawText = await resp.text().catch(() => '');
      let payload: Record<string, any> = {};
      if (rawText) {
        try {
          payload = JSON.parse(rawText);
        } catch {
          payload = {};
        }
      }

      if (resp.ok && (payload.ok || payload.success)) {
        await logAdminAction(
          'REJECT_DEPOSIT',
          payload.collection || 'deposits',
          depositId,
          `Rejected reason: ${cleanReason}`,
          { status: 'pending' },
          {
            status: 'rejected',
            approvalStatus: 'REJECTED',
            processedBy: currentUser.uid,
            rejectionReason: cleanReason,
            updatedAt: payload.updatedAt
          }
        ).catch(() => {});
        return;
      }

      const hasServerJsonPayload = Boolean(
        payload && (payload.message || payload.error || payload.errorCode || payload.status)
      );

      if (resp.status === 403 && payload.errorCode === 'TWO_STEP_SESSION_REQUIRED') {
        notifyTwoStepSessionExpired();
        throw new Error(
          payload.message || 'Your 2-Step Verification session expired. Please enter your 2-Step code again.'
        );
      }

      if (resp.status === 409) {
        throw new Error(payload.message || 'Deposit has already been processed.');
      }

      if (
        hasServerJsonPayload &&
        (resp.status === 400 || resp.status === 401 || resp.status === 403 || resp.status === 404)
      ) {
        const detail = String(payload.message || payload.error || '').trim();
        throw new Error(detail || `Server rejected deposit rejection (HTTP ${resp.status}).`);
      }
      // If upstream proxy/CDN/static host returned an HTML or empty 403/404/405 response (non-JSON),
      // proceed to Step 2 atomic Firestore transaction protected by Firestore Security Rules.
    }
  } catch (serverErr) {
    if (
      serverErr instanceof Error &&
      (serverErr.message.includes('already been processed') ||
        serverErr.message.includes('Cannot reject') ||
        serverErr.message.includes('Unauthorized') ||
        serverErr.message.includes('Insufficient permissions') ||
        serverErr.message.includes('Insufficient privileges') ||
        serverErr.message.includes('2-Step Verification') ||
        serverErr.message.includes('CSRF') ||
        serverErr.message.includes('not found') ||
        serverErr.message.includes('required') ||
        serverErr.message.includes('Server rejected'))
    ) {
      throw serverErr;
    }
  }

  // 2. Atomic Firestore transaction fallback (NEVER credits wallet)
  const nowIso = new Date().toISOString();
  const depositCollections = [
    'deposits',
    'depositRequests',
    'deposit_requests',
    'manualDeposits',
    'upi_deposits',
    'wallet_deposits'
  ];
  try {
    let targetCollection = 'deposits';
    let targetUserId = '';
    let depositAmount = 0;
    let depositUtr = '';
    let prevStatus = 'pending';

    await runTransaction(db, async (transaction) => {
      let activeDepositRef = doc(db, 'deposits', depositId);
      let depSnap = await transaction.get(activeDepositRef);

      if (!depSnap.exists()) {
        for (const col of depositCollections.slice(1)) {
          const altRef = doc(db, col, depositId);
          const altSnap = await transaction.get(altRef);
          if (altSnap.exists()) {
            activeDepositRef = altRef;
            depSnap = altSnap;
            targetCollection = col;
            break;
          }
        }
        if (!depSnap.exists()) {
          throw new Error('Deposit record not found.');
        }
      }

      const rawData = (depSnap.data() || {}) as Record<string, any>;
      const deposit = normalizeDepositDoc(depSnap.id, rawData);

      if (deposit.status === 'approved' || deposit.balanceCredited === true || rawData.balanceCredited === true) {
        throw new Error('Deposit has already been processed.');
      }

      if (deposit.status === 'rejected') {
        throw new Error('Deposit has already been processed.');
      }

      targetUserId = deposit.userId !== '—' ? deposit.userId : '';
      depositAmount = deposit.amount;
      depositUtr = deposit.utrNumber;
      prevStatus = rawData.status || 'pending';

      const updatePayload: Record<string, any> = {
        status: 'rejected',
        approvalStatus: 'REJECTED',
        paymentMethod: 'MANUAL UPI',
        balanceCredited: false,
        adminRemark: cleanReason,
        rejectionReason: cleanReason,
        rejectReason: cleanReason,
        rejection_reason: cleanReason,
        processedBy: currentUser.uid,
        processedAt: nowIso,
        rejectedAt: nowIso,
        rejectedBy: currentUser.uid,
        rejectedByEmail: currentUser.email || '',
        reviewedBy: currentUser.uid,
        reviewedAt: nowIso,
        updatedAt: nowIso
      };
      if (rawData.paymentStatus !== undefined) updatePayload.paymentStatus = 'rejected';
      if (rawData.payment_status !== undefined) updatePayload.payment_status = 'rejected';
      if (rawData.state !== undefined) updatePayload.state = 'rejected';
      if (rawData.reason !== undefined) updatePayload.reason = cleanReason;
      if (rawData.isApproved !== undefined) updatePayload.isApproved = false;

      transaction.update(activeDepositRef, updatePayload);

      if (targetUserId) {
        const safeId = depositId.replace(/[^a-zA-Z0-9_-]/g, '_');
        const notifId = `notif_rej_${safeId}`;
        transaction.set(doc(db, 'notifications', notifId), {
          id: notifId,
          userId: targetUserId,
          title: 'Deposit Rejected',
          message: `Your Manual UPI deposit request for ₹${depositAmount} (UTR: ${depositUtr}) was rejected. Reason: ${cleanReason}`,
          type: 'deposit_rejected',
          amount: depositAmount,
          utrNumber: depositUtr,
          adminRemark: cleanReason,
          rejectionReason: cleanReason,
          createdAt: nowIso,
          isRead: false
        });
      }
    });

    await logAdminAction(
      'REJECT_DEPOSIT',
      targetCollection,
      depositId,
      `Rejected reason: ${cleanReason}`,
      { status: prevStatus },
      {
        status: 'rejected',
        approvalStatus: 'REJECTED',
        processedBy: currentUser.uid,
        adminRemark: cleanReason,
        rejectionReason: cleanReason,
        processedAt: nowIso
      }
    );
  } catch (error) {
    if (error instanceof Error && error.message.includes('already been processed')) {
      throw error;
    }
    console.error('[DepositRejectionError] Failed to reject deposit:', { depositId, reason: cleanReason, error });
    handleFirestoreError(error, OperationType.UPDATE, `deposits/${depositId}`);
  }
}

// ----------------- MANUAL UPI PAYMENT GATEWAY CONTROL -----------------

function parseActivePaymentGatewayClient(raw: unknown): ActivePaymentGateway | null {
  if (typeof raw !== 'string') return null;
  const norm = raw.trim().toLowerCase();
  if (
    norm === 'manual_upi' ||
    norm === 'lumoupi' ||
    norm === 'payu' ||
    norm === 'razorpay' ||
    norm === 'cashfree' ||
    norm === 'none'
  ) {
    return norm;
  }
  return null;
}

function resolveActivePaymentGatewayClient(
  globalDoc: Record<string, any> | null,
  gatewayDoc: Record<string, any> | null,
  manualPaymentDoc: Record<string, any> | null,
  configDoc: Record<string, any> | null,
  legacyManualDoc: Record<string, any> | null,
  lumoupiPaymentDoc?: Record<string, any> | null,
  payuPaymentDoc?: Record<string, any> | null,
  razorpayPaymentDoc?: Record<string, any> | null,
  cashfreePaymentDoc?: Record<string, any> | null
): ActivePaymentGateway {
  const fromGlobal = parseActivePaymentGatewayClient(globalDoc?.activePaymentGateway);
  if (fromGlobal) return fromGlobal;

  const fromGateway = parseActivePaymentGatewayClient(gatewayDoc?.activePaymentGateway);
  if (fromGateway) return fromGateway;

  if (lumoupiPaymentDoc?.enabled === true) return 'lumoupi';
  if (payuPaymentDoc?.enabled === true) return 'payu';
  if (razorpayPaymentDoc?.enabled === true) return 'razorpay';
  if (cashfreePaymentDoc?.enabled === true) return 'cashfree';

  const fromManualPayment = parseActivePaymentGatewayClient(manualPaymentDoc?.activePaymentGateway);
  if (fromManualPayment) return fromManualPayment;

  if (typeof manualPaymentDoc?.enabled === 'boolean') {
    return manualPaymentDoc.enabled ? 'manual_upi' : 'none';
  }
  if (typeof manualPaymentDoc?.enableManualDeposit === 'boolean') {
    return manualPaymentDoc.enableManualDeposit ? 'manual_upi' : 'none';
  }

  const fromConfig = parseActivePaymentGatewayClient(configDoc?.activePaymentGateway);
  if (fromConfig) return fromConfig;

  const fromLegacy = parseActivePaymentGatewayClient(legacyManualDoc?.activePaymentGateway);
  if (fromLegacy) return fromLegacy;

  const manualOn =
    legacyManualDoc?.enableManualDeposit !== undefined
      ? Boolean(legacyManualDoc.enableManualDeposit)
      : configDoc?.enableManualDeposit !== undefined
      ? Boolean(configDoc.enableManualDeposit)
      : true;

  return manualOn ? 'manual_upi' : 'none';
}

export async function fetchPaymentGatewayState(): Promise<PaymentGatewayControlState> {
  try {
    const token = await auth.currentUser?.getIdToken().catch(() => undefined);
    if (token) {
      const resp = await fetch('/api/payments/gateway/state', {
        credentials: 'include',
        headers: buildAdminApiHeaders(token)
      });
      if (resp.ok) {
        const data = await resp.json();
        const active = parseActivePaymentGatewayClient(data.activePaymentGateway) || 'none';
        return {
          activePaymentGateway: active,
          manualUpiEnabled: active === 'manual_upi',
          lumoupiEnabled: active === 'lumoupi',
          payuEnabled: active === 'payu',
          razorpayEnabled: active === 'razorpay',
          cashfreeEnabled: active === 'cashfree',
          updatedAt: data.updatedAt ? String(data.updatedAt) : undefined,
          updatedBy: data.updatedBy ? String(data.updatedBy) : undefined
        };
      }
    }
  } catch {
    // Fall back to direct Firestore read
  }

  const [
    globalSnap,
    manualPaymentSnap,
    lumoupiPaymentSnap,
    payuPaymentSnap,
    razorpayPaymentSnap,
    cashfreePaymentSnap,
    gatewaySnap,
    configSnap,
    legacyManualSnap
  ] = await Promise.all([
    getDoc(doc(db, 'appSettings', 'global')).catch(() => null),
    getDoc(doc(db, 'paymentSettings', 'manualUpi')).catch(() => null),
    getDoc(doc(db, 'paymentSettings', 'lumoupi')).catch(() => null),
    getDoc(doc(db, 'paymentSettings', 'payu')).catch(() => null),
    getDoc(doc(db, 'paymentSettings', 'razorpay')).catch(() => null),
    getDoc(doc(db, 'paymentSettings', 'cashfree')).catch(() => null),
    getDoc(doc(db, 'appSettings', 'paymentGateway')).catch(() => null),
    getDoc(doc(db, 'appSettings', 'config')).catch(() => null),
    getDoc(doc(db, 'settings', 'manual_upi')).catch(() => null)
  ]);

  const globalDoc = globalSnap?.exists() ? globalSnap.data() : null;
  const manualPaymentDoc = manualPaymentSnap?.exists() ? manualPaymentSnap.data() : null;
  const lumoupiPaymentDoc = lumoupiPaymentSnap?.exists() ? lumoupiPaymentSnap.data() : null;
  const payuPaymentDoc = payuPaymentSnap?.exists() ? payuPaymentSnap.data() : null;
  const razorpayPaymentDoc = razorpayPaymentSnap?.exists() ? razorpayPaymentSnap.data() : null;
  const cashfreePaymentDoc = cashfreePaymentSnap?.exists() ? cashfreePaymentSnap.data() : null;
  const gatewayDoc = gatewaySnap?.exists() ? gatewaySnap.data() : null;
  const configDoc = configSnap?.exists() ? configSnap.data() : null;
  const legacyManualDoc = legacyManualSnap?.exists() ? legacyManualSnap.data() : null;

  const activePaymentGateway = resolveActivePaymentGatewayClient(
    globalDoc,
    gatewayDoc,
    manualPaymentDoc,
    configDoc,
    legacyManualDoc,
    lumoupiPaymentDoc,
    payuPaymentDoc,
    razorpayPaymentDoc,
    cashfreePaymentDoc
  );

  return {
    activePaymentGateway,
    manualUpiEnabled: activePaymentGateway === 'manual_upi',
    lumoupiEnabled: activePaymentGateway === 'lumoupi',
    payuEnabled: activePaymentGateway === 'payu',
    razorpayEnabled: activePaymentGateway === 'razorpay',
    cashfreeEnabled: activePaymentGateway === 'cashfree',
    updatedAt:
      globalDoc?.updatedAt ||
      manualPaymentDoc?.updatedAt ||
      lumoupiPaymentDoc?.updatedAt ||
      payuPaymentDoc?.updatedAt ||
      razorpayPaymentDoc?.updatedAt ||
      cashfreePaymentDoc?.updatedAt ||
      gatewayDoc?.updatedAt ||
      undefined,
    updatedBy:
      globalDoc?.updatedBy ||
      manualPaymentDoc?.updatedBy ||
      lumoupiPaymentDoc?.updatedBy ||
      payuPaymentDoc?.updatedBy ||
      razorpayPaymentDoc?.updatedBy ||
      cashfreePaymentDoc?.updatedBy ||
      gatewayDoc?.updatedBy ||
      undefined
  };
}

/**
 * Real-time Firestore listener for activePaymentGateway across all 5 gateways.
 */
export function subscribeToPaymentGatewayState(
  onUpdate: (state: PaymentGatewayControlState) => void,
  onError?: (err: unknown) => void
): () => void {
  let globalDoc: Record<string, any> | null = null;
  let manualPaymentDoc: Record<string, any> | null = null;
  let lumoupiPaymentDoc: Record<string, any> | null = null;
  let payuPaymentDoc: Record<string, any> | null = null;
  let razorpayPaymentDoc: Record<string, any> | null = null;
  let cashfreePaymentDoc: Record<string, any> | null = null;
  let gatewayDoc: Record<string, any> | null = null;
  let configDoc: Record<string, any> | null = null;
  let legacyManualDoc: Record<string, any> | null = null;
  let initializedCount = 0;

  const emit = () => {
    if (initializedCount === 0) return;
    const activePaymentGateway = resolveActivePaymentGatewayClient(
      globalDoc,
      gatewayDoc,
      manualPaymentDoc,
      configDoc,
      legacyManualDoc,
      lumoupiPaymentDoc,
      payuPaymentDoc,
      razorpayPaymentDoc,
      cashfreePaymentDoc
    );
    onUpdate({
      activePaymentGateway,
      manualUpiEnabled: activePaymentGateway === 'manual_upi',
      lumoupiEnabled: activePaymentGateway === 'lumoupi',
      payuEnabled: activePaymentGateway === 'payu',
      razorpayEnabled: activePaymentGateway === 'razorpay',
      cashfreeEnabled: activePaymentGateway === 'cashfree',
      updatedAt:
        globalDoc?.updatedAt ||
        manualPaymentDoc?.updatedAt ||
        lumoupiPaymentDoc?.updatedAt ||
        payuPaymentDoc?.updatedAt ||
        razorpayPaymentDoc?.updatedAt ||
        cashfreePaymentDoc?.updatedAt ||
        gatewayDoc?.updatedAt ||
        undefined,
      updatedBy:
        globalDoc?.updatedBy ||
        manualPaymentDoc?.updatedBy ||
        lumoupiPaymentDoc?.updatedBy ||
        payuPaymentDoc?.updatedBy ||
        razorpayPaymentDoc?.updatedBy ||
        cashfreePaymentDoc?.updatedBy ||
        gatewayDoc?.updatedBy ||
        undefined
    });
  };

  const unsubGlobal = onSnapshot(
    doc(db, 'appSettings', 'global'),
    (snap) => {
      globalDoc = snap.exists() ? snap.data() : null;
      initializedCount += 1;
      emit();
    },
    (err) => onError?.(err)
  );

  let triggeredAutoHeal = false;
  const unsubManualPayment = onSnapshot(
    doc(db, 'paymentSettings', 'manualUpi'),
    (snap) => {
      manualPaymentDoc = snap.exists() ? snap.data() : null;
      initializedCount += 1;
      emit();
      if (
        !triggeredAutoHeal &&
        auth.currentUser &&
        manualPaymentDoc &&
        (String(manualPaymentDoc.qrCodeUrl || '').startsWith('data:image/') || !manualPaymentDoc.merchantName)
      ) {
        triggeredAutoHeal = true;
        fetchManualUpiSettings(true).catch(() => {});
      }
    },
    () => {
      // ignore if read restricted
    }
  );

  const unsubGateway = onSnapshot(
    doc(db, 'appSettings', 'paymentGateway'),
    (snap) => {
      gatewayDoc = snap.exists() ? snap.data() : null;
      initializedCount += 1;
      emit();
    },
    (err) => onError?.(err)
  );

  const unsubConfig = onSnapshot(
    doc(db, 'appSettings', 'config'),
    (snap) => {
      configDoc = snap.exists() ? snap.data() : null;
      initializedCount += 1;
      emit();
    },
    () => {
      // ignore if read restricted
    }
  );

  const unsubLegacyManual = onSnapshot(
    doc(db, 'settings', 'manual_upi'),
    (snap) => {
      legacyManualDoc = snap.exists() ? snap.data() : null;
      initializedCount += 1;
      emit();
    },
    () => {
      // ignore if read restricted
    }
  );

  const unsubLumoupiPayment = onSnapshot(
    doc(db, 'paymentSettings', 'lumoupi'),
    (snap) => {
      lumoupiPaymentDoc = snap.exists() ? snap.data() : null;
      initializedCount += 1;
      emit();
    },
    () => {}
  );

  const unsubPayuPayment = onSnapshot(
    doc(db, 'paymentSettings', 'payu'),
    (snap) => {
      payuPaymentDoc = snap.exists() ? snap.data() : null;
      initializedCount += 1;
      emit();
    },
    () => {}
  );

  const unsubRazorpayPayment = onSnapshot(
    doc(db, 'paymentSettings', 'razorpay'),
    (snap) => {
      razorpayPaymentDoc = snap.exists() ? snap.data() : null;
      initializedCount += 1;
      emit();
    },
    () => {}
  );

  const unsubCashfreePayment = onSnapshot(
    doc(db, 'paymentSettings', 'cashfree'),
    (snap) => {
      cashfreePaymentDoc = snap.exists() ? snap.data() : null;
      initializedCount += 1;
      emit();
    },
    () => {}
  );

  return () => {
    unsubGlobal();
    unsubManualPayment();
    unsubLumoupiPayment();
    unsubPayuPayment();
    unsubRazorpayPayment();
    unsubCashfreePayment();
    unsubGateway();
    unsubConfig();
    unsubLegacyManual();
  };
}

/**
 * Toggles Manual UPI activePaymentGateway ("manual_upi" | "none") atomically across
 * paymentSettings/manualUpi, appSettings/global, and backward-compatible mirrors.
 */
export async function switchActivePaymentGateway(
  targetGateway: ActivePaymentGateway
): Promise<PaymentGatewayControlState> {
  const validTarget = parseActivePaymentGatewayClient(targetGateway);
  if (!validTarget) {
    throw new Error(
      'Invalid payment gateway value. Allowed: "manual_upi", "lumoupi", "payu", "razorpay", "cashfree", or "none".'
    );
  }

  const currentUser = requireAuthenticatedAdmin('switching active payment gateway');
  const updatedBy = currentUser?.email || currentUser?.uid || 'admin';

  // 1. Server-enforced atomic switch first
  let allowClientFallback = false;
  try {
    const token = await currentUser.getIdToken();
    if (!token) {
      allowClientFallback = true;
    } else {
      const resp = await fetch('/api/payments/gateway/active', {
        method: 'POST',
        credentials: 'include',
        headers: buildAdminApiHeaders(token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ activePaymentGateway: validTarget })
      });

      if (resp.ok) {
        const data = await resp.json();
        const resolved = parseActivePaymentGatewayClient(data.activePaymentGateway) || validTarget;
        await logAdminAction(
          'SWITCH_ACTIVE_PAYMENT_GATEWAY',
          'appSettings',
          'global',
          `Active payment gateway updated (activePaymentGateway: "${resolved}")`
        ).catch(() => {});
        return {
          activePaymentGateway: resolved,
          manualUpiEnabled: resolved === 'manual_upi',
          lumoupiEnabled: resolved === 'lumoupi',
          payuEnabled: resolved === 'payu',
          razorpayEnabled: resolved === 'razorpay',
          cashfreeEnabled: resolved === 'cashfree',
          updatedAt: data.updatedAt ? String(data.updatedAt) : new Date().toISOString(),
          updatedBy: data.updatedBy ? String(data.updatedBy) : updatedBy
        };
      }

      if (resp.status === 404) {
        allowClientFallback = true;
      } else {
        const errData = await resp.json().catch(() => ({}));
        if (resp.status === 403 && errData?.errorCode === 'TWO_STEP_SESSION_REQUIRED') {
          notifyTwoStepSessionExpired();
        }
        throw new Error(
          errData.message ||
            errData.detail ||
            `Server rejected payment gateway update (HTTP ${resp.status}).`
        );
      }
    }
  } catch (serverErr) {
    if (serverErr instanceof TypeError) {
      allowClientFallback = true;
    } else {
      throw serverErr;
    }
  }

  if (!allowClientFallback) {
    throw new Error('Unable to switch active payment gateway via backend server.');
  }

  // 2. Atomic Firestore fallback
  const nowIso = new Date().toISOString();
  const manualUpiEnabled = validTarget === 'manual_upi';
  const lumoupiEnabled = validTarget === 'lumoupi';
  const payuEnabled = validTarget === 'payu';
  const razorpayEnabled = validTarget === 'razorpay';
  const cashfreeEnabled = validTarget === 'cashfree';
  const paymentMethodLabel = lumoupiEnabled
    ? 'LUMOUPI UPI'
    : payuEnabled
    ? 'PAYU'
    : razorpayEnabled
    ? 'RAZORPAY'
    : cashfreeEnabled
    ? 'CASHFREE'
    : manualUpiEnabled
    ? 'MANUAL UPI'
    : 'NONE';

  const globalPayload = {
    activePaymentGateway: validTarget,
    manualUpiEnabled,
    lumoupiEnabled,
    payuEnabled,
    razorpayEnabled,
    cashfreeEnabled,
    enabled: manualUpiEnabled,
    enableManualDeposit: manualUpiEnabled,
    paymentMethod: paymentMethodLabel,
    updatedAt: nowIso,
    updatedBy
  };
  const manualPaymentPayload = {
    enabled: manualUpiEnabled,
    enableManualDeposit: manualUpiEnabled,
    manualUpiEnabled,
    activePaymentGateway: validTarget,
    updatedAt: nowIso,
    updatedBy
  };
  const lumoupiPaymentPayload = {
    enabled: lumoupiEnabled,
    lumoupiEnabled,
    activePaymentGateway: validTarget,
    updatedAt: nowIso,
    updatedBy
  };
  const payuPaymentPayload = {
    enabled: payuEnabled,
    payuEnabled,
    activePaymentGateway: validTarget,
    updatedAt: nowIso,
    updatedBy
  };
  const razorpayPaymentPayload = {
    enabled: razorpayEnabled,
    razorpayEnabled,
    activePaymentGateway: validTarget,
    updatedAt: nowIso,
    updatedBy
  };
  const cashfreePaymentPayload = {
    enabled: cashfreeEnabled,
    cashfreeEnabled,
    activePaymentGateway: validTarget,
    updatedAt: nowIso,
    updatedBy
  };
  const gatewayPayload = {
    activePaymentGateway: validTarget,
    manualUpiEnabled,
    lumoupiEnabled,
    payuEnabled,
    razorpayEnabled,
    cashfreeEnabled,
    enabled: manualUpiEnabled,
    enableManualDeposit: manualUpiEnabled,
    updatedAt: nowIso,
    updatedBy
  };
  const configPayload = {
    activePaymentGateway: validTarget,
    enableManualDeposit: manualUpiEnabled,
    manualUpiEnabled,
    lumoupiEnabled,
    payuEnabled,
    razorpayEnabled,
    cashfreeEnabled,
    enabled: manualUpiEnabled,
    updatedAt: nowIso,
    updatedBy
  };

  try {
    const globalRef = doc(db, 'appSettings', 'global');
    const manualPaymentRef = doc(db, 'paymentSettings', 'manualUpi');
    const lumoupiPaymentRef = doc(db, 'paymentSettings', 'lumoupi');
    const payuPaymentRef = doc(db, 'paymentSettings', 'payu');
    const razorpayPaymentRef = doc(db, 'paymentSettings', 'razorpay');
    const cashfreePaymentRef = doc(db, 'paymentSettings', 'cashfree');
    const gatewayRef = doc(db, 'appSettings', 'paymentGateway');
    const configRef = doc(db, 'appSettings', 'config');
    const legacyManualRef = doc(db, 'settings', 'manual_upi');

    const batch = writeBatch(db);
    batch.set(globalRef, globalPayload, { merge: true });
    batch.set(manualPaymentRef, manualPaymentPayload, { merge: true });
    batch.set(lumoupiPaymentRef, lumoupiPaymentPayload, { merge: true });
    batch.set(payuPaymentRef, payuPaymentPayload, { merge: true });
    batch.set(razorpayPaymentRef, razorpayPaymentPayload, { merge: true });
    batch.set(cashfreePaymentRef, cashfreePaymentPayload, { merge: true });
    batch.set(gatewayRef, gatewayPayload, { merge: true });
    batch.set(configRef, configPayload, { merge: true });
    batch.set(legacyManualRef, manualPaymentPayload, { merge: true });
    await batch.commit();

    await logAdminAction(
      'SWITCH_ACTIVE_PAYMENT_GATEWAY',
      'appSettings',
      'global',
      `Active payment gateway updated (activePaymentGateway: "${validTarget}")`
    );

    return {
      activePaymentGateway: validTarget,
      manualUpiEnabled,
      lumoupiEnabled,
      payuEnabled,
      razorpayEnabled,
      cashfreeEnabled,
      updatedAt: nowIso,
      updatedBy
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'appSettings/global');
  }
}

// ----------------- MANUAL UPI SETTINGS -----------------
async function getDocFreshOrFallback(ref: DocumentReference, forceServer: boolean) {
  if (forceServer) {
    try {
      return await getDocFromServer(ref);
    } catch {
      return await getDoc(ref);
    }
  }
  return await getDoc(ref);
}

export async function fetchManualUpiSettings(forceServer: boolean = true): Promise<ManualUpiSettings> {
  const nowIso = new Date().toISOString();
  const defaultSettings: ManualUpiSettings = {
    upiId: 'md5510@ptyes',
    upiName: 'MOIN BATTLE ESPORTS',
    accountName: 'MOIN BATTLE ESPORTS',
    merchantName: 'MOIN BATTLE ESPORTS',
    qrCodeUrl: '',
    qrImageUrl: '',
    upiQrUrl: '',
    paymentInstructions:
      'Scan the QR code or pay to the UPI ID (md5510@ptyes). After successful payment, enter the 12-digit UTR/Reference number and upload screenshot.',
    instructions:
      'Scan the QR code or pay to the UPI ID (md5510@ptyes). After successful payment, enter the 12-digit UTR/Reference number and upload screenshot.',
    supportEmail: 'moinbattlehelp@gmail.com',
    supportContact: 'moinbattlehelp@gmail.com',
    minDeposit: 100,
    maxDeposit: 10000,
    enabled: true,
    enableManualDeposit: true,
    manualUpiEnabled: true,
    activePaymentGateway: 'manual_upi',
    updatedAt: nowIso,
    syncDiagnostics: {
      projectId: FIREBASE_PROJECT_ID,
      databaseId: FIRESTORE_DATABASE_ID,
      verifiedPaths: ['paymentSettings/manualUpi', 'appSettings/global'],
      manualUpiDocExists: false,
      globalDocExists: false,
      qrUrlIsHttps: false,
      lastVerifiedAt: nowIso
    }
  };

  try {
    const [manualPaymentSnap, globalSnap, legacyManualSnap, gatewaySnap, appSnap] = await Promise.all([
      getDocFreshOrFallback(doc(db, 'paymentSettings', 'manualUpi'), forceServer).catch(() => null),
      getDocFreshOrFallback(doc(db, 'appSettings', 'global'), forceServer).catch(() => null),
      getDocFreshOrFallback(doc(db, 'settings', 'manual_upi'), forceServer).catch(() => null),
      getDocFreshOrFallback(doc(db, 'appSettings', 'paymentGateway'), forceServer).catch(() => null),
      getDocFreshOrFallback(doc(db, 'appSettings', 'config'), forceServer).catch(() => null)
    ]);

    const manualPaymentData = manualPaymentSnap?.exists() ? manualPaymentSnap.data() : null;
    const globalData = globalSnap?.exists() ? globalSnap.data() : null;
    const legacyManualData = legacyManualSnap?.exists() ? legacyManualSnap.data() : null;
    const gatewayData = gatewaySnap?.exists() ? gatewaySnap.data() : null;
    const appData = appSnap?.exists() ? appSnap.data() : null;

    const activePaymentGateway = resolveActivePaymentGatewayClient(
      globalData,
      gatewayData,
      manualPaymentData,
      appData,
      legacyManualData
    );
    const manualUpiEnabled = activePaymentGateway === 'manual_upi';

    const upiId = String(
      manualPaymentData?.upiId ??
        globalData?.upiId ??
        legacyManualData?.upiId ??
        appData?.upiId ??
        defaultSettings.upiId
    );

    const accountName = String(
      manualPaymentData?.merchantName ??
        manualPaymentData?.accountName ??
        manualPaymentData?.upiName ??
        globalData?.merchantName ??
        globalData?.accountName ??
        globalData?.upiName ??
        legacyManualData?.accountName ??
        legacyManualData?.upiName ??
        appData?.upiName ??
        defaultSettings.upiName
    );

    const rawQrCodeUrl = String(
      manualPaymentData?.qrCodeUrl ??
        manualPaymentData?.qrImageUrl ??
        manualPaymentData?.upiQrUrl ??
        globalData?.qrCodeUrl ??
        legacyManualData?.qrCodeUrl ??
        appData?.qrCodeUrl ??
        ''
    );
    const resolvedQrCodeUrl = await resolveHttpsQrCodeUrl(rawQrCodeUrl, upiId, accountName);

    const paymentInstructions = String(
      manualPaymentData?.paymentInstructions ??
        manualPaymentData?.instructions ??
        globalData?.paymentInstructions ??
        globalData?.instructions ??
        legacyManualData?.paymentInstructions ??
        appData?.paymentInstructions ??
        defaultSettings.paymentInstructions
    );

    const supportEmail = String(
      manualPaymentData?.supportEmail ??
        manualPaymentData?.supportContact ??
        globalData?.supportEmail ??
        globalData?.supportContact ??
        legacyManualData?.supportEmail ??
        appData?.supportEmail ??
        defaultSettings.supportEmail
    );

    const resolvePositiveLimit = (candidates: unknown[], fallback: number): number => {
      for (const candidate of candidates) {
        if (candidate === undefined || candidate === null || candidate === '') continue;
        const num = Number(candidate);
        if (Number.isFinite(num) && num >= 1) {
          return Math.trunc(num);
        }
      }
      return fallback;
    };

    const minDeposit = resolvePositiveLimit(
      [
        manualPaymentData?.minDeposit,
        globalData?.minDeposit,
        legacyManualData?.minDeposit,
        appData?.minDeposit
      ],
      defaultSettings.minDeposit
    );

    const maxDeposit = resolvePositiveLimit(
      [
        manualPaymentData?.maxDeposit,
        globalData?.maxDeposit,
        legacyManualData?.maxDeposit,
        appData?.maxDeposit
      ],
      defaultSettings.maxDeposit
    );

    const rawQrImages = Array.isArray(manualPaymentData?.qrImages)
      ? manualPaymentData.qrImages
      : Array.isArray(globalData?.qrImages)
      ? globalData.qrImages
      : undefined;
    const qrImages = Array.isArray(rawQrImages)
      ? rawQrImages
          .map((u: unknown) => String(u ?? '').trim())
          .filter((u: string) => u.startsWith('https://'))
          .slice(0, 10)
      : undefined;

    const verifiedAt = new Date().toISOString();

    const resultSettings: ManualUpiSettings = {
      upiId,
      upiName: accountName,
      accountName,
      merchantName: accountName,
      qrCodeUrl: resolvedQrCodeUrl,
      qrImageUrl: resolvedQrCodeUrl,
      upiQrUrl: resolvedQrCodeUrl,
      ...(qrImages !== undefined ? { qrImages } : {}),
      paymentInstructions,
      instructions: paymentInstructions,
      supportEmail,
      supportContact: supportEmail,
      minDeposit,
      maxDeposit,
      enabled: manualUpiEnabled,
      enableManualDeposit: manualUpiEnabled,
      manualUpiEnabled,
      activePaymentGateway,
      updatedAt:
        manualPaymentData?.updatedAt ||
        globalData?.updatedAt ||
        legacyManualData?.updatedAt ||
        gatewayData?.updatedAt ||
        defaultSettings.updatedAt,
      updatedBy:
        manualPaymentData?.updatedBy ||
        globalData?.updatedBy ||
        legacyManualData?.updatedBy ||
        gatewayData?.updatedBy,
      syncDiagnostics: {
        projectId: FIREBASE_PROJECT_ID,
        databaseId: FIRESTORE_DATABASE_ID,
        verifiedPaths: ['paymentSettings/manualUpi', 'appSettings/global'],
        manualUpiDocExists: Boolean(manualPaymentSnap?.exists()),
        globalDocExists: Boolean(globalSnap?.exists()),
        qrUrlIsHttps: Boolean(resolvedQrCodeUrl && resolvedQrCodeUrl.startsWith('https://')),
        lastVerifiedAt: verifiedAt,
        savedMinDeposit: minDeposit,
        savedMaxDeposit: maxDeposit,
        lastError: null
      }
    };

    // Only auto-heal if legacy inline data:image/ QR is still present in Firestore
    const needsHttpsHeal =
      Boolean(resolvedQrCodeUrl && resolvedQrCodeUrl.startsWith('https://')) &&
      rawQrCodeUrl.startsWith('data:image/');

    if (needsHttpsHeal && auth.currentUser) {
      saveManualUpiSettings(resultSettings).catch(() => {});
    }

    return resultSettings;
  } catch (error) {
    console.warn('fetchManualUpiSettings error:', error);
    throw error;
  }
}

export class ManualUpiSaveError extends Error {
  httpStatus?: number;
  errorCode?: string;
  detail?: string;

  constructor(
    message: string,
    opts?: { httpStatus?: number; errorCode?: string; detail?: string }
  ) {
    super(message);
    this.name = 'ManualUpiSaveError';
    this.httpStatus = opts?.httpStatus;
    this.errorCode = opts?.errorCode;
    this.detail = opts?.detail || message;
  }
}

function validateDepositLimitClient(raw: unknown, fieldLabel: string): number {
  if (raw === undefined || raw === null || raw === '') {
    throw new ManualUpiSaveError(`${fieldLabel} is required and must be a positive whole number.`, {
      httpStatus: 400,
      errorCode: 'VALIDATION_ERROR'
    });
  }
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    throw new ManualUpiSaveError(`${fieldLabel} must be a valid number.`, {
      httpStatus: 400,
      errorCode: 'VALIDATION_ERROR'
    });
  }
  if (!Number.isInteger(num)) {
    throw new ManualUpiSaveError(
      `${fieldLabel} must be a whole number without decimals (e.g., ₹20, ₹50, ₹100, ₹200, ₹500).`,
      { httpStatus: 400, errorCode: 'VALIDATION_ERROR' }
    );
  }
  if (num < 1) {
    throw new ManualUpiSaveError(
      `${fieldLabel} must be at least ₹1. Zero and negative values are not allowed.`,
      { httpStatus: 400, errorCode: 'VALIDATION_ERROR' }
    );
  }
  if (num > 10000000) {
    throw new ManualUpiSaveError(`${fieldLabel} cannot exceed ₹1,00,00,000.`, {
      httpStatus: 400,
      errorCode: 'VALIDATION_ERROR'
    });
  }
  return num;
}

export async function saveManualUpiSettings(
  settings: Partial<ManualUpiSettings>
): Promise<ManualUpiSettings & PaymentGatewayControlState> {
  const currentUser = requireAuthenticatedAdmin('updating manual UPI settings');
  const updatedBy = currentUser?.email || currentUser?.uid || 'admin';
  const resolvedUpiId = String(settings.upiId ?? '').trim();
  const resolvedAccountName = String(
    settings.merchantName ?? settings.accountName ?? settings.upiName ?? ''
  ).trim();
  const resolvedInstructions = String(
    settings.paymentInstructions ?? settings.instructions ?? ''
  ).trim();
  const resolvedSupportEmail = String(
    settings.supportEmail ?? settings.supportContact ?? 'moinbattlehelp@gmail.com'
  ).trim();
  const resolvedEnabled =
    typeof settings.enabled === 'boolean'
      ? settings.enabled
      : typeof settings.enableManualDeposit === 'boolean'
      ? settings.enableManualDeposit
      : undefined;

  if (!resolvedUpiId) {
    throw new ManualUpiSaveError('UPI ID is required.', {
      httpStatus: 400,
      errorCode: 'VALIDATION_ERROR'
    });
  }
  if (!resolvedAccountName) {
    throw new ManualUpiSaveError('Account / Merchant Name is required.', {
      httpStatus: 400,
      errorCode: 'VALIDATION_ERROR'
    });
  }

  const validatedMinDeposit = validateDepositLimitClient(settings.minDeposit, 'Minimum Deposit');
  const validatedMaxDeposit = validateDepositLimitClient(settings.maxDeposit, 'Maximum Deposit');
  if (validatedMinDeposit > validatedMaxDeposit) {
    throw new ManualUpiSaveError(
      `Minimum Deposit (₹${validatedMinDeposit}) cannot be greater than Maximum Deposit (₹${validatedMaxDeposit}).`,
      { httpStatus: 400, errorCode: 'VALIDATION_ERROR' }
    );
  }

  // Ensure any QR code URL is resolved and verified as a valid, loadable HTTPS download URL before saving
  const rawQrInput = String(settings.qrCodeUrl ?? '').trim();
  let verifiedHttpsQrUrl = '';
  if (rawQrInput) {
    verifiedHttpsQrUrl = await resolveHttpsQrCodeUrl(rawQrInput, resolvedUpiId, resolvedAccountName);
    if (!verifiedHttpsQrUrl || !verifiedHttpsQrUrl.startsWith('https://')) {
      throw new ManualUpiSaveError(
        'QR Code URL must be a valid HTTPS download URL (starting with https://).',
        { httpStatus: 400, errorCode: 'INVALID_QR_URL' }
      );
    }
    const isFirebaseStorageUrl =
      verifiedHttpsQrUrl.includes('firebasestorage.googleapis.com') ||
      verifiedHttpsQrUrl.includes('.firebasestorage.app');
    if (!isFirebaseStorageUrl) {
      const loadsOk = await verifyHttpsImageUrlLoads(verifiedHttpsQrUrl);
      if (!loadsOk) {
        throw new ManualUpiSaveError(
          'QR Code image could not be loaded from the HTTPS URL. Please verify the QR image or upload a valid PNG/JPG/WEBP QR code.',
          { httpStatus: 400, errorCode: 'QR_IMAGE_UNREACHABLE' }
        );
      }
    }
  }

  const sanitizedQrImages = Array.isArray(settings.qrImages)
    ? settings.qrImages
        .map((u) => String(u ?? '').trim())
        .filter((u) => u.startsWith('https://'))
        .slice(0, 10)
    : undefined;

  // 1. Server-enforced atomic save first (performs server validation + read-back verification)
  let shouldFallbackToClientBatch = false;
  try {
    const token = await currentUser.getIdToken();
    if (token) {
      const resp = await fetch('/api/payments/manual-upi/config', {
        method: 'POST',
        credentials: 'include',
        headers: buildAdminApiHeaders(token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          upiId: resolvedUpiId,
          upiName: resolvedAccountName,
          accountName: resolvedAccountName,
          merchantName: resolvedAccountName,
          qrCodeUrl: verifiedHttpsQrUrl,
          ...(sanitizedQrImages !== undefined ? { qrImages: sanitizedQrImages } : {}),
          paymentInstructions: resolvedInstructions,
          instructions: resolvedInstructions,
          supportEmail: resolvedSupportEmail,
          supportContact: resolvedSupportEmail,
          minDeposit: validatedMinDeposit,
          maxDeposit: validatedMaxDeposit,
          enabled: resolvedEnabled,
          enableManualDeposit: resolvedEnabled
        })
      });

      if (resp.ok) {
        const data = await resp.json();
        const resolved = parseActivePaymentGatewayClient(data.activePaymentGateway) || 'none';
        const savedAccountName = String(
          data.merchantName ?? data.accountName ?? data.upiName ?? resolvedAccountName
        );
        const savedQrUrl = String(data.qrCodeUrl ?? verifiedHttpsQrUrl);
        const savedInstructions = String(
          data.paymentInstructions ?? data.instructions ?? resolvedInstructions
        );
        const savedSupport = String(
          data.supportEmail ?? data.supportContact ?? resolvedSupportEmail
        );
        const savedUpdatedAt = data.updatedAt ? String(data.updatedAt) : new Date().toISOString();
        const savedMinDeposit = Number(data.minDeposit ?? validatedMinDeposit);
        const savedMaxDeposit = Number(data.maxDeposit ?? validatedMaxDeposit);
        const savedQrImages = Array.isArray(data.qrImages) ? data.qrImages : sanitizedQrImages;

        void logAdminAction(
          'UPDATE_MANUAL_UPI_SETTINGS',
          'paymentSettings',
          'manualUpi',
          `Manual UPI payment gateway configuration updated & verified (minDeposit: ₹${savedMinDeposit}, maxDeposit: ₹${savedMaxDeposit}, activePaymentGateway: ${resolved})`
        );

        return {
          upiId: String(data.upiId ?? resolvedUpiId),
          upiName: savedAccountName,
          accountName: savedAccountName,
          merchantName: savedAccountName,
          qrCodeUrl: savedQrUrl,
          qrImageUrl: savedQrUrl,
          upiQrUrl: savedQrUrl,
          ...(savedQrImages !== undefined ? { qrImages: savedQrImages } : {}),
          paymentInstructions: savedInstructions,
          instructions: savedInstructions,
          supportEmail: savedSupport,
          supportContact: savedSupport,
          minDeposit: savedMinDeposit,
          maxDeposit: savedMaxDeposit,
          enabled: resolved === 'manual_upi',
          enableManualDeposit: resolved === 'manual_upi',
          activePaymentGateway: resolved,
          manualUpiEnabled: resolved === 'manual_upi',
          updatedAt: savedUpdatedAt,
          updatedBy: data.updatedBy ? String(data.updatedBy) : updatedBy,
          syncDiagnostics: {
            projectId: FIREBASE_PROJECT_ID,
            databaseId: FIRESTORE_DATABASE_ID,
            verifiedPaths: ['paymentSettings/manualUpi', 'appSettings/global'],
            manualUpiDocExists: true,
            globalDocExists: true,
            qrUrlIsHttps: Boolean(savedQrUrl && savedQrUrl.startsWith('https://')),
            lastVerifiedAt: new Date().toISOString(),
            savedMinDeposit,
            savedMaxDeposit,
            lastError: null
          }
        };
      }

      // Only allow fallback if the Express API endpoint itself does not exist (404)
      if (resp.status === 404) {
        shouldFallbackToClientBatch = true;
      } else {
        const rawText = await resp.text().catch(() => '');
        let parsed: Record<string, any> = {};
        try {
          parsed = rawText ? JSON.parse(rawText) : {};
        } catch {
          parsed = {};
        }
        const backendMessage =
          (typeof parsed.message === 'string' && parsed.message.trim()) ||
          (typeof parsed.error === 'string' && parsed.error.trim()) ||
          (rawText && rawText.trim().slice(0, 300)) ||
          `HTTP ${resp.status} ${resp.statusText || 'Error'} while saving Manual UPI settings.`;
        const backendDetail =
          (typeof parsed.detail === 'string' && parsed.detail.trim()) || backendMessage;
        const backendCode =
          (typeof parsed.errorCode === 'string' && parsed.errorCode.trim()) ||
          (typeof parsed.status === 'string' && parsed.status.trim()) ||
          `HTTP_${resp.status}`;

        if (resp.status === 403 && parsed?.errorCode === 'TWO_STEP_SESSION_REQUIRED') {
          notifyTwoStepSessionExpired();
        }

        throw new ManualUpiSaveError(backendMessage, {
          httpStatus: resp.status,
          errorCode: backendCode,
          detail: backendDetail
        });
      }
    } else {
      shouldFallbackToClientBatch = true;
    }
  } catch (serverErr) {
    if (serverErr instanceof ManualUpiSaveError) {
      throw serverErr;
    }
    // Only fall back to direct Firestore batch on network connectivity errors (e.g. TypeError: Failed to fetch)
    if (serverErr instanceof TypeError) {
      shouldFallbackToClientBatch = true;
    } else {
      const msg = serverErr instanceof Error ? serverErr.message : String(serverErr);
      throw new ManualUpiSaveError(msg, {
        errorCode: 'BACKEND_REQUEST_FAILED',
        detail: msg
      });
    }
  }

  if (!shouldFallbackToClientBatch) {
    throw new ManualUpiSaveError('Unable to reach backend save endpoint.', {
      errorCode: 'BACKEND_UNAVAILABLE'
    });
  }

  // 2. Atomic Firestore writeBatch fallback ONLY when backend API route is unreachable (404 / network)
  const nowIso = new Date().toISOString();
  try {
    const currentGwState = await fetchPaymentGatewayState().catch(() => null);
    const nextActive: ActivePaymentGateway =
      resolvedEnabled === true
        ? 'manual_upi'
        : currentGwState?.activePaymentGateway &&
          currentGwState.activePaymentGateway !== 'manual_upi'
        ? currentGwState.activePaymentGateway
        : 'none';
    const manualUpiEnabled = nextActive === 'manual_upi';
    const minDeposit = validatedMinDeposit;
    const maxDeposit = validatedMaxDeposit;

    const manualPayload: Record<string, unknown> = {
      upiId: resolvedUpiId,
      upiName: resolvedAccountName,
      accountName: resolvedAccountName,
      merchantName: resolvedAccountName,
      qrCodeUrl: verifiedHttpsQrUrl,
      qrImageUrl: verifiedHttpsQrUrl,
      upiQrUrl: verifiedHttpsQrUrl,
      ...(sanitizedQrImages !== undefined ? { qrImages: sanitizedQrImages } : {}),
      paymentInstructions: resolvedInstructions,
      instructions: resolvedInstructions,
      supportEmail: resolvedSupportEmail,
      supportContact: resolvedSupportEmail,
      minDeposit,
      maxDeposit,
      enabled: manualUpiEnabled,
      enableManualDeposit: manualUpiEnabled,
      manualUpiEnabled,
      activePaymentGateway: nextActive,
      paymentMethod: 'MANUAL UPI',
      updatedBy,
      updatedAt: nowIso
    };

    const manualRef = doc(db, 'paymentSettings', 'manualUpi');
    const globalRef = doc(db, 'appSettings', 'global');
    const gatewayRef = doc(db, 'appSettings', 'paymentGateway');
    const legacyManualRef = doc(db, 'settings', 'manual_upi');
    const configRef = doc(db, 'appSettings', 'config');

    const batch = writeBatch(db);
    batch.set(manualRef, manualPayload, { merge: true });
    batch.set(globalRef, { ...manualPayload }, { merge: true });
    batch.set(
      gatewayRef,
      {
        activePaymentGateway: nextActive,
        manualUpiEnabled,
        enabled: manualUpiEnabled,
        enableManualDeposit: manualUpiEnabled,
        updatedBy,
        updatedAt: nowIso
      },
      { merge: true }
    );
    batch.set(legacyManualRef, manualPayload, { merge: true });
    batch.set(configRef, { ...manualPayload }, { merge: true });
    await batch.commit();

    // Post-write read-back verification directly from Firestore server across BOTH primary docs
    const [verifyManualSnap, verifyGlobalSnap] = await Promise.all([
      getDocFromServer(manualRef).catch(() => getDoc(manualRef)),
      getDocFromServer(globalRef).catch(() => getDoc(globalRef))
    ]);

    const manualData = verifyManualSnap.exists() ? verifyManualSnap.data() : null;
    const globalData = verifyGlobalSnap.exists() ? verifyGlobalSnap.data() : null;

    if (
      !manualData ||
      !globalData ||
      manualData.upiId !== resolvedUpiId ||
      manualData.qrCodeUrl !== verifiedHttpsQrUrl ||
      Number(manualData.minDeposit) !== minDeposit ||
      Number(manualData.maxDeposit) !== maxDeposit ||
      globalData.activePaymentGateway !== nextActive ||
      Number(globalData.minDeposit) !== minDeposit ||
      Number(globalData.maxDeposit) !== maxDeposit
    ) {
      throw new ManualUpiSaveError(
        'Firestore read-back verification failed: paymentSettings/manualUpi or appSettings/global did not match the saved deposit limits.',
        { errorCode: 'FIRESTORE_VERIFICATION_FAILED' }
      );
    }

    await logAdminAction(
      'UPDATE_MANUAL_UPI_SETTINGS',
      'paymentSettings',
      'manualUpi',
      `Manual UPI payment gateway configuration updated & verified (minDeposit: ₹${minDeposit}, maxDeposit: ₹${maxDeposit}, activePaymentGateway: ${nextActive})`
    );

    return {
      upiId: resolvedUpiId,
      upiName: resolvedAccountName,
      accountName: resolvedAccountName,
      merchantName: resolvedAccountName,
      qrCodeUrl: verifiedHttpsQrUrl,
      qrImageUrl: verifiedHttpsQrUrl,
      upiQrUrl: verifiedHttpsQrUrl,
      ...(sanitizedQrImages !== undefined ? { qrImages: sanitizedQrImages } : {}),
      paymentInstructions: resolvedInstructions,
      instructions: resolvedInstructions,
      supportEmail: resolvedSupportEmail,
      supportContact: resolvedSupportEmail,
      minDeposit: Number(manualData.minDeposit),
      maxDeposit: Number(manualData.maxDeposit),
      enabled: manualUpiEnabled,
      enableManualDeposit: manualUpiEnabled,
      manualUpiEnabled,
      activePaymentGateway: nextActive,
      updatedBy,
      updatedAt: nowIso,
      syncDiagnostics: {
        projectId: FIREBASE_PROJECT_ID,
        databaseId: FIRESTORE_DATABASE_ID,
        verifiedPaths: ['paymentSettings/manualUpi', 'appSettings/global'],
        manualUpiDocExists: true,
        globalDocExists: true,
        qrUrlIsHttps: Boolean(verifiedHttpsQrUrl && verifiedHttpsQrUrl.startsWith('https://')),
        lastVerifiedAt: new Date().toISOString(),
        savedMinDeposit: Number(manualData.minDeposit),
        savedMaxDeposit: Number(manualData.maxDeposit),
        lastError: null
      }
    };
  } catch (error) {
    if (error instanceof ManualUpiSaveError) {
      throw error;
    }
    const rawMsg = error instanceof Error ? error.message : String(error);
    const firebaseCode = (error as any)?.code || 'FIRESTORE_WRITE_ERROR';
    throw new ManualUpiSaveError(rawMsg, {
      httpStatus: firebaseCode === 'permission-denied' ? 403 : 500,
      errorCode: String(firebaseCode),
      detail: rawMsg
    });
  }
}

// ----------------- WITHDRAWALS -----------------
export function normalizeWithdrawalDoc(
  id: string,
  raw: Record<string, any> = {},
  sourceCollection: string = 'withdrawals'
): WithdrawalRequest {
  const bankDetails = (raw.bankDetails || raw.bank_details || raw.bankInfo || raw.payoutDetails || {}) as Record<string, any>;

  const upiId = String(
    raw.upiId ||
    raw.upi ||
    raw.upi_id ||
    raw.vpa ||
    raw.upiAddress ||
    raw.upi_address ||
    bankDetails.upiId ||
    bankDetails.upi ||
    ''
  ).trim();

  const bankAccountNumber = String(
    raw.bankAccountNumber ||
    raw.accountNumber ||
    raw.account_number ||
    raw.bank_account_number ||
    raw.bankAccountNo ||
    raw.accountNo ||
    raw.accNumber ||
    raw.acc_number ||
    raw.bankAccount ||
    bankDetails.bankAccountNumber ||
    bankDetails.accountNumber ||
    bankDetails.account_number ||
    bankDetails.accountNo ||
    ''
  ).trim();

  const bankIfsc = String(
    raw.bankIfsc ||
    raw.ifsc ||
    raw.ifscCode ||
    raw.ifsc_code ||
    raw.bank_ifsc ||
    raw.bankIfscCode ||
    bankDetails.bankIfsc ||
    bankDetails.ifsc ||
    bankDetails.ifscCode ||
    bankDetails.ifsc_code ||
    ''
  ).trim().toUpperCase();

  const bankName = String(
    raw.bankName ||
    raw.bank_name ||
    bankDetails.bankName ||
    bankDetails.bank_name ||
    ''
  ).trim();

  const accountHolderName = String(
    raw.accountHolderName ||
    raw.holderName ||
    raw.account_holder_name ||
    raw.accountName ||
    raw.beneficiaryName ||
    raw.bankHolderName ||
    bankDetails.accountHolderName ||
    bankDetails.holderName ||
    bankDetails.name ||
    raw.userName ||
    raw.playerName ||
    raw.name ||
    'Player'
  ).trim();

  const rawMethod = String(
    raw.paymentMethod ||
    raw.payoutMethod ||
    raw.withdrawMethod ||
    raw.withdrawType ||
    raw.method ||
    raw.mode ||
    raw.payoutMode ||
    ''
  ).trim();

  const inferredMethod = rawMethod
    ? rawMethod
    : bankAccountNumber && upiId
    ? 'Bank & UPI'
    : bankAccountNumber
    ? 'Bank Transfer'
    : 'UPI';

  const rawStatus = String(raw.status || 'pending').toLowerCase().trim();
  let status: WithdrawalRequest['status'] = 'pending';
  if (rawStatus === 'paid' || rawStatus === 'completed' || rawStatus === 'success') status = 'paid';
  else if (rawStatus === 'approved') status = 'approved';
  else if (rawStatus === 'processing' || rawStatus === 'in_progress') status = 'processing';
  else if (rawStatus === 'rejected' || rawStatus === 'failed' || rawStatus === 'cancelled') status = 'rejected';

  return {
    id,
    requestId: String(raw.requestId || raw.withdrawalId || id),
    userId: String(raw.userId || raw.uid || raw.user_id || raw.playerId || ''),
    userEmail: raw.userEmail || raw.email || undefined,
    userName: raw.userName || raw.name || raw.fullName || undefined,
    freeFireName: raw.freeFireName || raw.ffName || raw.ign || undefined,
    freeFireUid: raw.freeFireUid || raw.ffUid || undefined,
    amount: Number(raw.amount || raw.withdrawAmount || raw.payoutAmount || 0),
    paymentMethod: inferredMethod,
    upiId,
    accountHolderName,
    bankAccountNumber: bankAccountNumber || undefined,
    bankIfsc: bankIfsc || undefined,
    bankName: bankName || undefined,
    sourceCollection,
    kycVerified: Boolean(raw.kycVerified || raw.isKycVerified),
    status,
    paymentReference: raw.paymentReference || raw.utr || raw.utrNumber || raw.transactionRef || undefined,
    rejectionReason: raw.rejectionReason || raw.adminRemark || raw.reason || undefined,
    reviewedBy: raw.reviewedBy || undefined,
    reviewedAt: raw.reviewedAt ? parseFirestoreTimestamp(raw.reviewedAt) : undefined,
    createdAt: parseFirestoreTimestamp(raw.createdAt || raw.timestamp || raw.requestedAt || raw.submittedAt)
  };
}

export async function fetchWithdrawals(): Promise<WithdrawalRequest[]> {
  const collections = ['withdrawals', 'withdrawal_requests', 'withdrawalRequests'];
  const merged = new Map<string, WithdrawalRequest>();

  for (const colName of collections) {
    try {
      const snap = await getDocs(collection(db, colName));
      snap.docs.forEach((d) => {
        if (!merged.has(d.id)) {
          merged.set(d.id, normalizeWithdrawalDoc(d.id, d.data(), colName));
        }
      });
    } catch (error) {
      if (colName === 'withdrawals') {
        handleFirestoreError(error, OperationType.LIST, colName);
      }
    }
  }

  return Array.from(merged.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export function subscribeToWithdrawals(
  onUpdate: (withdrawals: WithdrawalRequest[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = 'withdrawals';
  return onSnapshot(
    collection(db, path),
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeWithdrawalDoc(d.id, d.data(), path))
        .sort((a, b) => (new Date(b.createdAt).getTime() || 0) - (new Date(a.createdAt).getTime() || 0));
      onUpdate(list);
    },
    (err) => {
      console.warn('Real-time withdrawals sync error:', err);
      if (onError) onError(err);
    }
  );
}

/**
 * Locates existing withdrawal transaction document(s) so approval/rejection
 * ALWAYS updates the existing transaction instead of creating duplicate records.
 */
async function findExistingWithdrawalTxnIds(
  withdrawalId: string,
  rawWithdrawal: Record<string, any>
): Promise<Array<{ col: string; id: string }>> {
  const matches = new Map<string, { col: string; id: string }>();
  const addMatch = (col: string, id: string) => {
    const cleanId = String(id || '').trim();
    if (cleanId) matches.set(`${col}:${cleanId}`, { col, id: cleanId });
  };

  const explicitTxnId = String(
    rawWithdrawal.transactionId || rawWithdrawal.txnId || rawWithdrawal.transaction_id || ''
  ).trim();
  const safeWdId = withdrawalId.replace(/[^a-zA-Z0-9_-]/g, '_');

  const txnCollections = ['transactions', 'walletTransactions', 'wallet_transactions'] as const;

  // 1. Check explicit transactionId or deterministic txn_wd_<id> directly
  for (const col of txnCollections) {
    if (explicitTxnId) {
      const s = await getDoc(doc(db, col, explicitTxnId)).catch(() => null);
      if (s && s.exists()) addMatch(col, s.id);
    }
    const detSnap = await getDoc(doc(db, col, `txn_wd_${safeWdId}`)).catch(() => null);
    if (detSnap && detSnap.exists()) addMatch(col, detSnap.id);
  }

  // 2. Query by relatedId / withdrawalId / requestId in transactions & mirror collections
  const linkFields = ['relatedId', 'withdrawalId', 'requestId'] as const;
  for (const col of txnCollections) {
    for (const field of linkFields) {
      try {
        const snap = await getDocs(query(collection(db, col), where(field, '==', withdrawalId), limit(5)));
        snap.docs.forEach((d) => addMatch(col, d.id));
      } catch {
        // Ignore missing index or restricted alias collection
      }
    }
  }

  return Array.from(matches.values());
}

export async function updateWithdrawalStatus(
  withdrawalId: string,
  newStatus: 'processing' | 'paid' | 'rejected',
  paymentRefOrReason: string
): Promise<void> {
  const currentUser = requireAuthenticatedAdmin('updating withdrawal status');
  const candidateCollections = ['withdrawals', 'withdrawal_requests', 'withdrawalRequests'];
  const cleanNote = String(paymentRefOrReason || '').trim();

  if (newStatus === 'paid' && !cleanNote) {
    throw new Error('Payment reference or bank UTR is strictly required to mark as paid.');
  }
  if (newStatus === 'rejected' && !cleanNote) {
    throw new Error('Rejection reason is required to reject and refund a withdrawal.');
  }

  // 1. Try trusted server-side atomic withdrawal endpoint first (rate-limited + idempotent)
  try {
    const token = await currentUser.getIdToken();
    if (token) {
      const statusUrl = withdrawalId.includes('/')
        ? '/api/withdrawals/status'
        : `/api/withdrawals/${encodeURIComponent(withdrawalId)}/status`;
      const resp = await fetch(statusUrl, {
        method: 'POST',
        credentials: 'include',
        headers: buildAdminApiHeaders(token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          withdrawalId,
          status: newStatus,
          paymentRefOrReason: cleanNote
        })
      });
      const rawText = await resp.text().catch(() => '');
      let payload: Record<string, any> = {};
      if (rawText) {
        try {
          payload = JSON.parse(rawText);
        } catch {
          payload = {};
        }
      }
      if (resp.ok && payload.ok) {
        await logAdminAction(
          `WITHDRAWAL_${newStatus.toUpperCase()}`,
          payload.collection || 'withdrawals',
          withdrawalId,
          cleanNote,
          { status: payload.previousStatus || 'pending' },
          { status: newStatus, transactionId: payload.transactionId }
        );
        return;
      }
      if (resp.status === 403 && payload.errorCode === 'TWO_STEP_SESSION_REQUIRED') {
        notifyTwoStepSessionExpired();
        throw new Error(
          payload.message || 'Your 2-Step Verification session expired. Please enter your 2-Step code again.'
        );
      }
      if (resp.status === 409 || resp.status === 400 || resp.status === 401 || resp.status === 403 || resp.status === 404) {
        const fallbackDetail =
          payload.message ||
          payload.error ||
          (rawText && !rawText.trim().startsWith('<') ? rawText.trim().slice(0, 180) : '');
        throw new Error(fallbackDetail || `Server rejected withdrawal update (HTTP ${resp.status}).`);
      }
    }
  } catch (serverErr) {
    if (
      serverErr instanceof Error &&
      (serverErr.message.includes('already been') ||
        serverErr.message.includes('already marked') ||
        serverErr.message.includes('Unauthorized') ||
        serverErr.message.includes('Insufficient permissions') ||
        serverErr.message.includes('Insufficient privileges') ||
        serverErr.message.includes('2-Step Verification') ||
        serverErr.message.includes('CSRF') ||
        serverErr.message.includes('not found') ||
        serverErr.message.includes('required') ||
        serverErr.message.includes('Server rejected'))
    ) {
      throw serverErr;
    }
  }

  // 2. Atomic Firestore runTransaction fallback — GUARANTEES 1 withdrawal = 1 transaction record
  try {
    let resolvedCol = 'withdrawals';
    let initialRaw: Record<string, any> | null = null;
    for (const colName of candidateCollections) {
      const s = await getDoc(doc(db, colName, withdrawalId)).catch(() => null);
      if (s && s.exists()) {
        resolvedCol = colName;
        initialRaw = s.data() as Record<string, any>;
        break;
      }
    }
    if (!initialRaw) {
      throw new Error('Withdrawal record not found');
    }

    const existingTxns = await findExistingWithdrawalTxnIds(withdrawalId, initialRaw);
    const primaryExistingTxn =
      existingTxns.find((t) => t.col === 'transactions') || existingTxns[0] || null;
    const safeWdId = withdrawalId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const canonicalTxnId = primaryExistingTxn ? primaryExistingTxn.id : `txn_wd_${safeWdId}`;
    const canonicalTxnCol = primaryExistingTxn ? primaryExistingTxn.col : 'transactions';

    const withRef = doc(db, resolvedCol, withdrawalId);
    const idempotencyRef = doc(db, 'paymentIdempotency', `wd_${safeWdId}`);
    const canonicalTxnRef = doc(db, canonicalTxnCol, canonicalTxnId);
    const nowIso = new Date().toISOString();

    let prevStatusForLog = 'pending';
    let targetUserId = '';
    let withdrawalAmount = 0;
    let destinationSummary = '';
    let finalTxnPayload: Record<string, any> | null = null;

    await runTransaction(db, async (tx) => {
      // PHASE 1: ALL READS FIRST
      const snap = await tx.get(withRef);
      if (!snap.exists()) {
        throw new Error('Withdrawal record not found');
      }
      const rawData = (snap.data() || {}) as Record<string, any>;
      const withdrawal = normalizeWithdrawalDoc(snap.id, rawData, resolvedCol);
      prevStatusForLog = withdrawal.status;
      targetUserId = withdrawal.userId || '';
      withdrawalAmount = Number(withdrawal.amount || 0);
      destinationSummary = withdrawal.bankAccountNumber
        ? `Bank A/C: ${withdrawal.bankAccountNumber}${withdrawal.bankIfsc ? ` (IFSC: ${withdrawal.bankIfsc})` : ''}`
        : `UPI: ${withdrawal.upiId || 'N/A'}`;

      const idemSnap = await tx.get(idempotencyRef);
      const existingTxnSnap = await tx.get(canonicalTxnRef);
      const walletRef = targetUserId ? doc(db, 'wallets', targetUserId) : null;
      const walletSnap = walletRef ? await tx.get(walletRef) : null;

      // Strict idempotency & state machine guards
      if (withdrawal.status === 'paid' || rawData.payoutProcessed === true) {
        throw new Error('This withdrawal has already been finalized as PAID.');
      }
      if (withdrawal.status === 'rejected' || rawData.refundProcessed === true) {
        throw new Error('This withdrawal has already been REJECTED and refunded.');
      }
      if (idemSnap.exists() && (idemSnap.data()?.finalStatus === 'paid' || idemSnap.data()?.finalStatus === 'rejected')) {
        throw new Error(`This withdrawal has already been finalized as ${String(idemSnap.data()?.finalStatus).toUpperCase()}.`);
      }
      if (newStatus === 'processing' && withdrawal.status === 'processing') {
        throw new Error('This withdrawal is already marked as In Processing.');
      }

      const wData = walletSnap?.exists() ? (walletSnap.data() as Wallet) : null;
      const existingTxnData = existingTxnSnap.exists() ? (existingTxnSnap.data() as Record<string, any>) : null;

      // PHASE 2: ATOMIC WRITES (NEVER creates a second transaction when one already exists)
      if (newStatus === 'paid') {
        tx.set(
          withRef,
          {
            status: 'paid',
            payoutStatus: 'paid',
            payoutProcessed: true,
            transactionId: canonicalTxnId,
            paymentReference: cleanNote,
            reviewedBy: currentUser.email || currentUser.uid,
            reviewedAt: nowIso,
            processedAt: nowIso,
            updatedAt: nowIso
          },
          { merge: true }
        );

        tx.set(
          idempotencyRef,
          {
            id: `wd_${safeWdId}`,
            type: 'withdrawal',
            withdrawalId,
            finalStatus: 'paid',
            transactionId: canonicalTxnId,
            amount: withdrawalAmount,
            userId: targetUserId,
            processedBy: currentUser.uid,
            updatedAt: nowIso
          },
          { merge: true }
        );

        const prevTotalWd = Number(wData?.totalWithdrawals || 0);
        const curWinning = Number(wData?.winningBalance || 0);
        if (walletRef && wData) {
          tx.set(
            walletRef,
            {
              totalWithdrawals: Number((prevTotalWd + withdrawalAmount).toFixed(2)),
              updatedAt: nowIso
            },
            { merge: true }
          );
        }

        // UPDATE existing transaction record in-place (or create single deterministic record if none existed)
        const txnUpdate: Record<string, any> = {
          ...(existingTxnData || {}),
          id: canonicalTxnId,
          transactionId: canonicalTxnId,
          userId: targetUserId,
          amount: withdrawalAmount,
          walletType: existingTxnData?.walletType || 'winning',
          transactionType: existingTxnData?.transactionType || 'Withdrawal Payment',
          type: existingTxnData?.type || 'withdrawal',
          previousBalance: existingTxnData?.previousBalance ?? curWinning,
          newBalance: existingTxnData?.newBalance ?? curWinning,
          status: 'successful',
          paymentReference: cleanNote,
          reference: `Withdrawal Paid to ${destinationSummary} (Ref: ${cleanNote})`,
          relatedId: withdrawalId,
          withdrawalId,
          reviewedBy: currentUser.email || currentUser.uid,
          createdBy: existingTxnData?.createdBy || currentUser.email || 'admin',
          timestamp: existingTxnData?.timestamp || nowIso,
          updatedAt: nowIso
        };
        finalTxnPayload = txnUpdate;
        tx.set(canonicalTxnRef, txnUpdate, { merge: true });
      } else if (newStatus === 'rejected') {
        const prevBal = Number(wData?.winningBalance || 0);
        const newBal = Number((prevBal + withdrawalAmount).toFixed(2));

        if (walletRef && wData) {
          tx.set(
            walletRef,
            {
              winningBalance: newBal,
              updatedAt: nowIso
            },
            { merge: true }
          );
        }

        tx.set(
          withRef,
          {
            status: 'rejected',
            payoutStatus: 'rejected',
            refundProcessed: true,
            transactionId: canonicalTxnId,
            rejectionReason: cleanNote,
            reviewedBy: currentUser.email || currentUser.uid,
            reviewedAt: nowIso,
            processedAt: nowIso,
            updatedAt: nowIso
          },
          { merge: true }
        );

        tx.set(
          idempotencyRef,
          {
            id: `wd_${safeWdId}`,
            type: 'withdrawal',
            withdrawalId,
            finalStatus: 'rejected',
            transactionId: canonicalTxnId,
            amount: withdrawalAmount,
            userId: targetUserId,
            processedBy: currentUser.uid,
            updatedAt: nowIso
          },
          { merge: true }
        );

        // UPDATE existing transaction record in-place to rejected/refunded (NO duplicate record!)
        const txnUpdate: Record<string, any> = {
          ...(existingTxnData || {}),
          id: canonicalTxnId,
          transactionId: canonicalTxnId,
          userId: targetUserId,
          amount: withdrawalAmount,
          walletType: existingTxnData?.walletType || 'winning',
          transactionType: existingTxnData?.transactionType || 'Withdrawal Refund',
          type: existingTxnData?.type || 'withdrawal',
          previousBalance: existingTxnData?.previousBalance ?? prevBal,
          newBalance: newBal,
          status: 'failed',
          withdrawalStatus: 'rejected',
          refunded: true,
          rejectionReason: cleanNote,
          reference: `Withdrawal Rejected & Refunded: ${cleanNote}`,
          relatedId: withdrawalId,
          withdrawalId,
          reviewedBy: currentUser.email || currentUser.uid,
          createdBy: existingTxnData?.createdBy || currentUser.email || 'admin',
          timestamp: existingTxnData?.timestamp || nowIso,
          updatedAt: nowIso
        };
        finalTxnPayload = txnUpdate;
        tx.set(canonicalTxnRef, txnUpdate, { merge: true });
      } else if (newStatus === 'processing') {
        tx.set(
          withRef,
          {
            status: 'processing',
            reviewedBy: currentUser.email || currentUser.uid,
            reviewedAt: nowIso,
            updatedAt: nowIso
          },
          { merge: true }
        );
        if (existingTxnSnap.exists()) {
          tx.set(
            canonicalTxnRef,
            {
              status: 'pending',
              withdrawalStatus: 'processing',
              updatedAt: nowIso
            },
            { merge: true }
          );
        }
      }
    });

    // Synchronize any mirror transaction copies found in alias collections (in-place update, never create new)
    if (finalTxnPayload && existingTxns.length > 0) {
      for (const mirror of existingTxns) {
        if (mirror.col === canonicalTxnCol && mirror.id === canonicalTxnId) continue;
        await setDoc(doc(db, mirror.col, mirror.id), finalTxnPayload, { merge: true }).catch(() => {});
      }
    }

    // Send deterministic idempotent user notification for User App sync
    if (targetUserId && (newStatus === 'paid' || newStatus === 'rejected')) {
      const notifId = `notif_wd_${newStatus}_${safeWdId}`;
      await setDoc(
        doc(db, 'notifications', notifId),
        {
          id: notifId,
          userId: targetUserId,
          title: newStatus === 'paid' ? 'Withdrawal Paid!' : 'Withdrawal Rejected & Refunded',
          message:
            newStatus === 'paid'
              ? `Your withdrawal of ₹${withdrawalAmount} to ${destinationSummary} has been completed (Ref: ${cleanNote}).`
              : `Your withdrawal of ₹${withdrawalAmount} was rejected (${cleanNote}). ₹${withdrawalAmount} has been refunded to your Winning Wallet.`,
          type: newStatus === 'paid' ? 'withdrawal_paid' : 'withdrawal_rejected',
          relatedId: withdrawalId,
          transactionId: canonicalTxnId,
          isPublished: true,
          isActive: true,
          status: 'published',
          read: false,
          isRead: false,
          createdAt: nowIso
        },
        { merge: true }
      ).catch(() => {});
    }

    await logAdminAction(
      `WITHDRAWAL_${newStatus.toUpperCase()}`,
      resolvedCol,
      withdrawalId,
      cleanNote,
      { status: prevStatusForLog },
      { status: newStatus, transactionId: canonicalTxnId }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `withdrawals/${withdrawalId}`);
  }
}

// ----------------- PAYMENT ORDERS (HISTORICAL READ-ONLY LEDGER) -----------------
export async function fetchPaymentOrders(): Promise<PaymentOrder[]> {
  const candidates = ['paymentOrders', 'payments'];
  const merged = new Map<string, PaymentOrder>();

  for (const colName of candidates) {
    try {
      const snap = await getDocs(collection(db, colName));
      if (snap.empty) continue;
      snap.docs.forEach((d) => {
        const raw = d.data() || {};
        const rawOrderStatus = String(
          raw.orderStatus || raw.rawStatus || raw.status || 'PENDING'
        ).toUpperCase();

        let mappedStatus: PaymentOrder['status'] = 'created';
        let orderStatus: PaymentOrderStatus = 'PENDING';
        if (['RECONCILED', 'VERIFIED', 'CAPTURED', 'PAID', 'SUCCESS', 'COMPLETED'].includes(rawOrderStatus)) {
          mappedStatus = 'captured';
          orderStatus = 'SUCCESS';
        } else if (['CANCELLED', 'CANCELED', 'USER_CANCELLED', 'USER_DROPPED'].includes(rawOrderStatus)) {
          mappedStatus = 'failed';
          orderStatus = 'CANCELLED';
        } else if (['FAILED', 'FAILURE', 'REJECTED', 'EXPIRED'].includes(rawOrderStatus)) {
          mappedStatus = 'failed';
          orderStatus = 'FAILED';
        } else if (rawOrderStatus === 'REFUNDED') {
          mappedStatus = 'refunded';
          orderStatus = 'CANCELLED';
        } else if (rawOrderStatus === 'AUTHORIZED') {
          mappedStatus = 'authorized';
          orderStatus = 'PENDING';
        }

        const rawProvider = String(raw.provider || raw.gateway || '').toUpperCase().trim();
        const paymentMethodStr = String(raw.paymentMethod || '').trim();
        const resolvedProvider = rawProvider || 'MANUAL_UPI';

        const orderId = String(raw.orderId || raw.order_id || d.id);
        const providerRefId = raw.providerReferenceId || raw.paymentId || raw.txn_id
          ? String(raw.providerReferenceId || raw.paymentId || raw.txn_id)
          : undefined;

        const record: PaymentOrder = {
          id: d.id,
          internalTxnId: String(raw.internalTxnId || raw.transactionId || raw.txnId || d.id),
          userId: String(raw.userId || raw.uid || raw.customerUid || ''),
          userEmail: String(raw.userEmail || raw.email || raw.customerEmail || ''),
          userName: raw.userName || raw.customerName ? String(raw.userName || raw.customerName) : undefined,
          freeFireName: raw.freeFireName || raw.ffName ? String(raw.freeFireName || raw.ffName) : undefined,
          freeFireUid: raw.freeFireUid || raw.ffUid ? String(raw.freeFireUid || raw.ffUid) : undefined,
          provider: resolvedProvider,
          gatewayName: raw.gatewayName
            ? String(raw.gatewayName)
            : resolvedProvider === 'LUMOUPI'
            ? 'Lumoupi UPI'
            : resolvedProvider === 'PAYU'
            ? 'PayU'
            : resolvedProvider === 'RAZORPAY'
            ? 'Razorpay'
            : resolvedProvider === 'CASHFREE'
            ? 'Cashfree'
            : 'Manual UPI',
          orderId,
          paymentId: providerRefId,
          providerReferenceId: providerRefId,
          utrNumber: raw.utrNumber || raw.utr ? String(raw.utrNumber || raw.utr) : undefined,
          customerMobile: raw.customerMobile ? String(raw.customerMobile) : undefined,
          paymentUrl: raw.paymentUrl || raw.payment_url ? String(raw.paymentUrl || raw.payment_url) : undefined,
          cfOrderId: raw.cfOrderId ? String(raw.cfOrderId) : undefined,
          paymentSessionId: raw.paymentSessionId ? String(raw.paymentSessionId) : undefined,
          razorpayOrderId: raw.razorpayOrderId ? String(raw.razorpayOrderId) : undefined,
          razorpayPaymentId: raw.razorpayPaymentId ? String(raw.razorpayPaymentId) : undefined,
          payuTxnId: raw.payuTxnId ? String(raw.payuTxnId) : undefined,
          payuMihpayId: raw.payuMihpayId ? String(raw.payuMihpayId) : undefined,
          amount: Number(raw.amount ?? raw.orderAmount ?? 0) || 0,
          currency: String(raw.currency || raw.orderCurrency || 'INR'),
          paymentMethod:
            paymentMethodStr ||
            (resolvedProvider === 'LUMOUPI'
              ? 'LUMOUPI UPI'
              : resolvedProvider === 'PAYU'
              ? 'PAYU'
              : resolvedProvider === 'RAZORPAY'
              ? 'RAZORPAY'
              : resolvedProvider === 'CASHFREE'
              ? 'CASHFREE'
              : 'MANUAL UPI'),
          status: mappedStatus,
          orderStatus,
          rawStatus: rawOrderStatus,
          creditedToWallet: Boolean(raw.creditedToWallet),
          verificationStatus: raw.verificationStatus
            ? (String(raw.verificationStatus) as PaymentOrder['verificationStatus'])
            : raw.creditedToWallet
            ? 'VERIFIED'
            : orderStatus === 'FAILED' || orderStatus === 'CANCELLED'
            ? 'FAILED'
            : 'UNVERIFIED',
          failureReason: raw.failureReason ? String(raw.failureReason) : undefined,
          signatureVerified: Boolean(raw.signatureVerified ?? raw.creditedToWallet),
          webhookProcessed: Boolean(raw.webhookProcessed ?? raw.creditedToWallet),
          webhookEvent: raw.webhookEvent ? String(raw.webhookEvent) : undefined,
          verificationSource: raw.verificationSource ? String(raw.verificationSource) : undefined,
          createdAt: String(raw.createdAt || ''),
          verifiedAt: raw.verifiedAt ? String(raw.verifiedAt) : undefined,
          updatedAt: raw.updatedAt ? String(raw.updatedAt) : undefined
        };

        if (!merged.has(orderId)) {
          merged.set(orderId, record);
        }
      });
    } catch (error) {
      if (!isFirestorePermissionError(error)) {
        handleFirestoreError(error, OperationType.LIST, colName);
      }
    }
  }

  return Array.from(merged.values()).sort(
    (a, b) => (new Date(b.createdAt || 0).getTime() || 0) - (new Date(a.createdAt || 0).getTime() || 0)
  );
}

// ----------------- RESULTS & KILL PROOFS -----------------
function normalizeResultDoc(id: string, raw: Record<string, any> = {}): TournamentResult {
  const submittedKills = Math.max(0, Number(raw.submittedKills ?? rFallback(raw.kills)) || 0);
  const verifiedKills = Math.max(0, Number(raw.verifiedKills ?? rFallback(raw.kills)) || 0);
  const rank = Math.max(0, Number(raw.rank ?? 0) || 0);
  const rankReward = Math.max(0, Number(raw.rankReward ?? raw.positionPrize ?? 0) || 0);
  const perKillReward = Math.max(0, Number(raw.perKillReward ?? 0) || 0);
  const killReward = Math.max(
    0,
    Number(raw.killReward ?? (verifiedKills * perKillReward)) || 0
  );
  const totalReward = Math.max(
    0,
    Number(raw.totalReward ?? raw.finalPrize ?? (rankReward + killReward)) || 0
  );

  return {
    id,
    resultId: String(raw.resultId || id),
    tournamentId: String(raw.tournamentId || raw.matchId || ''),
    tournamentName: raw.tournamentName ? String(raw.tournamentName) : undefined,
    userId: String(raw.userId || raw.uid || ''),
    playerName: String(raw.playerName || raw.freeFireName || raw.ffName || raw.userName || 'Player'),
    freeFireName: String(raw.freeFireName || raw.ffName || raw.playerName || 'Player'),
    freeFireUid: String(raw.freeFireUid || raw.ffUid || ''),
    submittedKills,
    verifiedKills,
    perKillReward,
    rank,
    screenshotUrl: String(raw.screenshotUrl || raw.imageUrl || ''),
    rankReward,
    killReward,
    totalReward,
    status: (raw.status === 'approved' || raw.status === 'rejected') ? raw.status : 'pending',
    reviewNotes: raw.reviewNotes ? String(raw.reviewNotes) : undefined,
    payoutProcessed: Boolean(raw.payoutProcessed),
    reviewedBy: raw.reviewedBy ? String(raw.reviewedBy) : undefined,
    reviewedAt: raw.reviewedAt ? parseFirestoreTimestamp(raw.reviewedAt) : undefined,
    submittedAt: parseFirestoreTimestamp(raw.submittedAt || raw.createdAt)
  };
}

export async function fetchResults(): Promise<TournamentResult[]> {
  const path = 'results';
  try {
    const snap = await getDocs(collection(db, path));
    const list = snap.docs.map((d) => normalizeResultDoc(d.id, d.data()));
    return list.sort((a, b) => (new Date(b.submittedAt || 0).getTime() || 0) - (new Date(a.submittedAt || 0).getTime() || 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    throw error;
  }
}

export function subscribeToResults(
  onUpdate: (results: TournamentResult[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = 'results';
  return onSnapshot(
    collection(db, path),
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeResultDoc(d.id, d.data()))
        .sort((a, b) => (new Date(b.submittedAt || 0).getTime() || 0) - (new Date(a.submittedAt || 0).getTime() || 0));
      onUpdate(list);
    },
    (err) => {
      console.warn('Real-time results sync error:', err);
      if (onError) onError(err);
    }
  );
}

function rFallback(v: unknown): number {
  return Number(v ?? 0) || 0;
}

export async function processResultPayout(
  resultId: string,
  verifiedKills: number,
  rank: number,
  rankReward: number,
  killReward: number,
  notes: string = ''
): Promise<void> {
  const currentUser = requireAuthenticatedAdmin('approving match result payout');
  const resultRef = doc(db, 'results', resultId);

  try {
    const snap = await getDoc(resultRef);
    if (!snap.exists()) throw new Error('Result not found');
    const result = normalizeResultDoc(snap.id, snap.data() as Record<string, any>);

    if (result.payoutProcessed) {
      throw new Error('Reward payout for this result has already been credited.');
    }

    const safeKills = Math.max(0, Math.trunc(Number(verifiedKills) || 0));
    const safeRank = Math.max(1, Math.trunc(Number(rank) || 1));
    const safeRankReward = Math.max(0, Number(rankReward) || 0);
    const safeKillReward = Math.max(0, Number(killReward) || 0);
    const totalReward = safeRankReward + safeKillReward;
    const nowIso = new Date().toISOString();

    if (totalReward > 0 && result.userId) {
      // Credit winning balance to user wallet
      const walletRef = doc(db, 'wallets', result.userId);
      const wSnap = await getDoc(walletRef);
      const wallet = wSnap.exists() ? (wSnap.data() as Wallet) : {
        userId: result.userId,
        mainBalance: 0,
        bonusBalance: 0,
        winningBalance: 0,
        totalDeposits: 0,
        totalWithdrawals: 0,
        updatedAt: nowIso
      };

      const prevBal = Number(wallet.winningBalance || 0);
      const newBal = prevBal + totalReward;

      await setDoc(walletRef, {
        ...wallet,
        winningBalance: newBal,
        updatedAt: nowIso
      }, { merge: true });

      // Create immutable Prize Reward ledger entry
      if (safeRankReward > 0) {
        const txnRankId = 'txn_prize_' + Date.now();
        await setDoc(doc(db, 'transactions', txnRankId), {
          id: txnRankId,
          transactionId: txnRankId,
          userId: result.userId,
          amount: safeRankReward,
          walletType: 'winning',
          transactionType: 'Prize Reward',
          previousBalance: prevBal,
          newBalance: prevBal + safeRankReward,
          status: 'successful',
          reference: `Rank #${safeRank} Prize in Tournament ${result.tournamentName || result.tournamentId}`,
          relatedId: result.tournamentId,
          createdBy: currentUser?.email || 'admin',
          timestamp: nowIso
        } as Transaction);
      }

      if (safeKillReward > 0) {
        const txnKillId = 'txn_kill_' + (Date.now() + 1);
        await setDoc(doc(db, 'transactions', txnKillId), {
          id: txnKillId,
          transactionId: txnKillId,
          userId: result.userId,
          amount: safeKillReward,
          walletType: 'winning',
          transactionType: 'Kill Reward',
          previousBalance: prevBal + safeRankReward,
          newBalance: newBal,
          status: 'successful',
          reference: `${safeKills} Kills Reward in Tournament ${result.tournamentName || result.tournamentId}`,
          relatedId: result.tournamentId,
          createdBy: currentUser?.email || 'admin',
          timestamp: nowIso
        } as Transaction);
      }
    }

    // Update Result status
    await updateDoc(resultRef, {
      status: 'approved',
      verifiedKills: safeKills,
      rank: safeRank,
      rankReward: safeRankReward,
      killReward: safeKillReward,
      totalReward,
      perKillReward: safeKills > 0 ? Math.round(safeKillReward / safeKills) : (result.perKillReward || 0),
      payoutProcessed: true,
      reviewNotes: notes,
      reviewedBy: currentUser?.email || 'admin',
      reviewedAt: nowIso
    });

    // Recalculate exact cumulative leaderboard totals across all verified results
    await syncLeaderboardFromResults().catch((err) => {
      console.warn('Leaderboard cumulative sync after result approval failed:', err);
    });

    await logAdminAction(
      'APPROVE_RESULT_PAYOUT',
      'results',
      resultId,
      `Approved Rank #${safeRank}, ${safeKills} kills, total ₹${totalReward} credited`,
      { status: result.status },
      { status: 'approved', totalReward, verifiedKills: safeKills, rank: safeRank }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `results/${resultId}`);
    throw error;
  }
}

export async function saveOrEditMatchResult(payload: {
  resultId?: string;
  tournamentId: string;
  tournamentName?: string;
  userId: string;
  playerName: string;
  freeFireName?: string;
  freeFireUid: string;
  verifiedKills: number;
  perKillReward: number;
  rank: number;
  rankReward: number;
  reviewNotes?: string;
  creditWallet?: boolean;
}): Promise<string> {
  const currentUser = requireAuthenticatedAdmin('saving or editing match result');
  const cleanTournamentId = String(payload.tournamentId || '').trim();
  const cleanUserId = String(payload.userId || '').trim();
  if (!cleanTournamentId) throw new Error('Please select a tournament match.');
  if (!cleanUserId) throw new Error('Please select a registered player.');

  const safeKills = Math.max(0, Math.trunc(Number(payload.verifiedKills) || 0));
  const safePerKill = Math.max(0, Number(payload.perKillReward) || 0);
  const safeRank = Math.max(1, Math.trunc(Number(payload.rank) || 1));
  const safeRankReward = Math.max(0, Number(payload.rankReward) || 0);
  const killReward = safeKills * safePerKill;
  const totalReward = killReward + safeRankReward;

  const docId = payload.resultId || `res_${cleanTournamentId}_${cleanUserId}`;
  const resultRef = doc(db, 'results', docId);
  const nowIso = new Date().toISOString();

  try {
    const existingSnap = await getDoc(resultRef);
    const existing = existingSnap.exists() ? normalizeResultDoc(existingSnap.id, existingSnap.data() as Record<string, any>) : null;
    const alreadyPaid = Boolean(existing?.payoutProcessed);
    const shouldCreditWallet = Boolean(payload.creditWallet) && !alreadyPaid && totalReward > 0;

    if (shouldCreditWallet) {
      const walletRef = doc(db, 'wallets', cleanUserId);
      const wSnap = await getDoc(walletRef);
      const wallet = wSnap.exists() ? (wSnap.data() as Wallet) : {
        userId: cleanUserId,
        mainBalance: 0,
        bonusBalance: 0,
        winningBalance: 0,
        totalDeposits: 0,
        totalWithdrawals: 0,
        updatedAt: nowIso
      };
      const prevBal = Number(wallet.winningBalance || 0);
      const newBal = prevBal + totalReward;

      await setDoc(walletRef, {
        ...wallet,
        winningBalance: newBal,
        updatedAt: nowIso
      }, { merge: true });

      if (safeRankReward > 0) {
        const txnRankId = `txn_prize_${Date.now()}`;
        await setDoc(doc(db, 'transactions', txnRankId), {
          id: txnRankId,
          transactionId: txnRankId,
          userId: cleanUserId,
          amount: safeRankReward,
          walletType: 'winning',
          transactionType: 'Prize Reward',
          previousBalance: prevBal,
          newBalance: prevBal + safeRankReward,
          status: 'successful',
          reference: `Rank #${safeRank} Prize in ${payload.tournamentName || cleanTournamentId}`,
          relatedId: cleanTournamentId,
          createdBy: currentUser?.email || 'admin',
          timestamp: nowIso
        } as Transaction);
      }

      if (killReward > 0) {
        const txnKillId = `txn_kill_${Date.now() + 1}`;
        await setDoc(doc(db, 'transactions', txnKillId), {
          id: txnKillId,
          transactionId: txnKillId,
          userId: cleanUserId,
          amount: killReward,
          walletType: 'winning',
          transactionType: 'Kill Reward',
          previousBalance: prevBal + safeRankReward,
          newBalance: newBal,
          status: 'successful',
          reference: `${safeKills} Kills (₹${safePerKill}/kill) in ${payload.tournamentName || cleanTournamentId}`,
          relatedId: cleanTournamentId,
          createdBy: currentUser?.email || 'admin',
          timestamp: nowIso
        } as Transaction);
      }
    }

    await setDoc(resultRef, {
      id: docId,
      resultId: docId,
      tournamentId: cleanTournamentId,
      tournamentName: payload.tournamentName || existing?.tournamentName || '',
      userId: cleanUserId,
      playerName: (payload.playerName || payload.freeFireName || 'Player').trim(),
      freeFireName: (payload.freeFireName || payload.playerName || 'Player').trim(),
      freeFireUid: (payload.freeFireUid || '—').trim(),
      submittedKills: existing?.submittedKills ?? safeKills,
      verifiedKills: safeKills,
      perKillReward: safePerKill,
      rank: safeRank,
      rankReward: safeRankReward,
      killReward,
      totalReward,
      screenshotUrl: existing?.screenshotUrl || '',
      status: 'approved',
      payoutProcessed: alreadyPaid || shouldCreditWallet,
      reviewNotes: (payload.reviewNotes || '').trim(),
      reviewedBy: currentUser?.email || 'admin',
      reviewedAt: nowIso,
      submittedAt: existing?.submittedAt || nowIso,
      updatedAt: nowIso
    }, { merge: true });

    // Rebuild cumulative leaderboard totals immediately so Leaderboard stays strictly in sync
    await syncLeaderboardFromResults().catch((err) => {
      console.warn('Leaderboard cumulative sync after match result save failed:', err);
    });

    await logAdminAction(
      existing ? 'EDIT_MATCH_RESULT' : 'CREATE_MATCH_RESULT',
      'results',
      docId,
      `${existing ? 'Updated' : 'Recorded'} match result for ${payload.freeFireName || payload.playerName}: Rank #${safeRank}, ${safeKills} kills × ₹${safePerKill} + ₹${safeRankReward} = ₹${totalReward}${shouldCreditWallet ? ' (Wallet Credited)' : ''}`
    );

    return docId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `results/${docId}`);
    throw error;
  }
}

export async function rejectMatchResult(resultId: string, reason: string): Promise<void> {
  const currentUser = requireAuthenticatedAdmin('rejecting match result');
  const cleanReason = reason.trim();
  if (!cleanReason) {
    throw new Error('Rejection reason is required.');
  }
  const resultRef = doc(db, 'results', resultId);
  try {
    const snap = await getDoc(resultRef);
    if (!snap.exists()) throw new Error('Result record not found.');
    const existing = normalizeResultDoc(snap.id, snap.data() as Record<string, any>);
    if (existing.payoutProcessed) {
      throw new Error('Cannot reject a match result whose prize payout has already been credited.');
    }
    const nowIso = new Date().toISOString();
    await updateDoc(resultRef, {
      status: 'rejected',
      reviewNotes: cleanReason,
      reviewedBy: currentUser?.email || 'admin',
      reviewedAt: nowIso,
      updatedAt: nowIso
    });
    await syncLeaderboardFromResults().catch(() => {});
    await logAdminAction('REJECT_MATCH_RESULT', 'results', resultId, `Rejected match result: ${cleanReason}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `results/${resultId}`);
    throw error;
  }
}

// ----------------- PRIZE MANAGEMENT & PLAYERS -----------------
// ----------------- PRIZE MANAGEMENT, JOINED PARTICIPANTS & PLAYERS -----------------

/**
 * Fetches all registered players for a tournament across all possible Firestore collections:
 * - registrations (by tournamentId, matchId, or doc id prefix)
 * - tournamentRegistrations
 * - subcollections: tournaments/{id}/participants and tournaments/{id}/registrations
 * - inline tournament doc arrays (joinedPlayersList, participants, registeredPlayers)
 * Auto-enriches missing Free Fire IGN, UID, or email from /users/{userId}.
 */
function parseFirestoreTimestamp(ts: any): string {
  if (!ts) return new Date().toISOString();
  if (typeof ts.toDate === 'function') {
    return ts.toDate().toISOString();
  }
  if (typeof ts === 'string') return ts;
  if (typeof ts === 'number') {
    return new Date(ts > 1e11 ? ts : ts * 1000).toISOString();
  }
  if (ts.seconds) {
    return new Date(ts.seconds * 1000).toISOString();
  }
  return new Date().toISOString();
}

/**
 * Fetches all registered players for a tournament across all possible Firestore collections:
 * - registrations (by tournamentId, matchId, or doc id prefix)
 * - tournamentRegistrations
 * - subcollections: tournaments/{id}/participants and tournaments/{id}/registrations
 * - inline tournament doc arrays (joinedPlayersList, participants, registeredPlayers)
 * Auto-enriches missing Free Fire IGN, UID, or email from /users/{userId}.
 */
export async function fetchJoinedUsersForTournament(tournamentId: string): Promise<JoinedParticipant[]> {
  const participantsMap: Record<string, JoinedParticipant> = {};

  try {
    // 1. Fetch parent tournament doc
    const tournRef = doc(db, 'tournaments', tournamentId);
    const tournSnap = await getDoc(tournRef);
    const tournData = tournSnap.exists() ? tournSnap.data() : {};
    const matchName = String(tournData.tournamentName || tournData.title || tournData.name || 'Tournament').trim();
    const entryFee = Number(tournData.entryFee || 0);

    // 2. Query top-level 'registrations' collection FIRST
    // The Android User App creates docs in `registrations` with ffName, ffUid, userName, userId, entryFeePaid
    try {
      const regCol = collection(db, 'registrations');

      const processRegDoc = (docSnap: any) => {
        const d = docSnap.data();
        let uId = String(d.userId || d.uid || '').trim();
        if (!uId && docSnap.id.includes('_')) {
          uId = docSnap.id.split('_').slice(1).join('_').trim();
        }
        if (!uId) uId = docSnap.id;

        // Extract Free Fire IGN, Game UID, and User Full Name
        const ffName = String(d.ffName || d.freeFireName || d.ign || d.playerName || d.userName || d.name || 'Player').trim();
        const ffUid = String(d.ffUid || d.freeFireUid || d.gameUid || '—').trim();
        const userName = String(d.userName || d.fullName || d.playerName || ffName).trim();
        const email = String(d.email || d.userEmail || '').trim();
        const fee = Number(d.entryFeePaid ?? d.entryFee ?? d.fee ?? entryFee);
        const joinedAt = parseFirestoreTimestamp(d.joinedAt || d.registeredAt || d.createdAt || d.timestamp);
        const status = String(d.status || 'confirmed');
        const teamName = d.teamMembers || d.teamName || (d.category ? `Category: ${d.category}` : undefined);
        const slotNumber = Number(d.slotNumber || 0);

        participantsMap[uId] = {
          id: docSnap.id,
          tournamentId,
          userId: uId,
          playerName: userName,
          freeFireName: ffName,
          freeFireUid: ffUid,
          email,
          joinedAt,
          matchName: String(d.tournamentName || d.matchName || matchName),
          entryFee: fee,
          status,
          slotNumber,
          teamName
        };
      };

      // Query by tournamentId
      const q1 = query(regCol, where('tournamentId', '==', tournamentId));
      const snap1 = await getDocs(q1);
      snap1.docs.forEach(processRegDoc);

      // Query by matchId
      const q2 = query(regCol, where('matchId', '==', tournamentId));
      const snap2 = await getDocs(q2);
      snap2.docs.forEach(processRegDoc);

      // Check direct registration document by composite key: `${tournamentId}_${userId}`
      // If tournament document had inline participants list
      const inlineCheckList = tournData.participants || tournData.joinedPlayersList;
      if (Array.isArray(inlineCheckList)) {
        for (const item of inlineCheckList) {
          const checkUid = typeof item === 'string' ? item : item?.userId;
          if (checkUid && !participantsMap[checkUid]) {
            try {
              const directRegSnap = await getDoc(doc(db, 'registrations', `${tournamentId}_${checkUid}`));
              if (directRegSnap.exists()) {
                processRegDoc(directRegSnap);
              }
            } catch (e) {
              // ignore
            }
          }
        }
      }
    } catch (e) {
      console.warn('registrations query non-fatal:', e);
    }

    // 3. Query top-level 'tournamentRegistrations'
    try {
      const tournRegCol = collection(db, 'tournamentRegistrations');
      const qT1 = query(tournRegCol, where('tournamentId', '==', tournamentId));
      const snapT1 = await getDocs(qT1);
      snapT1.docs.forEach((docSnap) => {
        const d = docSnap.data();
        const uId = String(d.userId || d.uid || docSnap.id).trim();
        if (!participantsMap[uId]) {
          const ffName = String(d.ffName || d.freeFireName || d.playerName || d.ign || 'Player').trim();
          const ffUid = String(d.ffUid || d.freeFireUid || d.gameUid || '—').trim();
          participantsMap[uId] = {
            id: docSnap.id,
            tournamentId,
            userId: uId,
            playerName: String(d.userName || ffName).trim(),
            freeFireName: ffName,
            freeFireUid: ffUid,
            email: String(d.email || d.userEmail || '').trim(),
            joinedAt: parseFirestoreTimestamp(d.joinedAt || d.registeredAt || d.createdAt),
            matchName: String(d.tournamentName || matchName),
            entryFee: Number(d.entryFeePaid ?? entryFee),
            status: String(d.status || 'confirmed'),
            slotNumber: Number(d.slotNumber || 0)
          };
        }
      });
    } catch (e) {
      console.warn('tournamentRegistrations query non-fatal:', e);
    }

    // 3b. Query top-level 'matchParticipants' and 'match_participants'
    for (const partCollectionName of ['matchParticipants', 'match_participants']) {
      try {
        const mpCol = collection(db, partCollectionName);
        const [snapMp1, snapMp2] = await Promise.all([
          getDocs(query(mpCol, where('tournamentId', '==', tournamentId))),
          getDocs(query(mpCol, where('matchId', '==', tournamentId)))
        ]);
        const processMpDoc = (docSnap: any) => {
          const d = docSnap.data();
          const uId = String(d.userId || d.uid || d.playerUid || docSnap.id).trim();
          if (!participantsMap[uId]) {
            const ffName = String(d.ffName || d.freeFireName || d.playerName || d.ign || d.userName || 'Player').trim();
            const ffUid = String(d.ffUid || d.freeFireUid || d.gameUid || '—').trim();
            participantsMap[uId] = {
              id: docSnap.id,
              tournamentId,
              userId: uId,
              playerName: String(d.userName || d.fullName || d.playerName || ffName).trim(),
              freeFireName: ffName,
              freeFireUid: ffUid,
              email: String(d.email || d.userEmail || '').trim(),
              joinedAt: parseFirestoreTimestamp(d.joinedAt || d.registeredAt || d.createdAt),
              matchName: String(d.tournamentName || d.matchName || matchName),
              entryFee: Number(d.entryFeePaid ?? d.entryFee ?? entryFee),
              status: String(d.status || 'confirmed'),
              slotNumber: Number(d.slotNumber || d.slot || 0),
              teamName: d.teamName || d.teamMembers || undefined
            };
          }
        };
        snapMp1.docs.forEach(processMpDoc);
        snapMp2.docs.forEach(processMpDoc);
      } catch (e) {
        // non-fatal
      }
    }

    // 4. Query subcollection tournaments/{id}/participants
    try {
      const partCol = collection(db, 'tournaments', tournamentId, 'participants');
      const snapP = await getDocs(partCol);
      snapP.docs.forEach((docSnap) => {
        const d = docSnap.data();
        const uId = String(d.userId || d.uid || docSnap.id).trim();
        if (!participantsMap[uId]) {
          const ffName = String(d.ffName || d.freeFireName || d.playerName || d.ign || d.name || 'Player').trim();
          const ffUid = String(d.ffUid || d.freeFireUid || d.gameUid || '—').trim();
          participantsMap[uId] = {
            id: docSnap.id,
            tournamentId,
            userId: uId,
            playerName: String(d.userName || ffName).trim(),
            freeFireName: ffName,
            freeFireUid: ffUid,
            email: String(d.email || '').trim(),
            joinedAt: parseFirestoreTimestamp(d.joinedAt || d.createdAt),
            matchName,
            entryFee: Number(d.entryFee || entryFee),
            status: String(d.status || 'confirmed'),
            slotNumber: Number(d.slotNumber || 0),
            teamName: d.teamName || d.teamMembers || undefined
          };
        }
      });
    } catch (e) {
      // ignore
    }

    // 5. Check inline players array in tournament doc ONLY for players not yet loaded from registrations
    const inlineList = tournData.joinedPlayersList || tournData.participants || tournData.registeredPlayers || tournData.joinedUsers;
    if (Array.isArray(inlineList)) {
      inlineList.forEach((p: any, idx: number) => {
        const uId = typeof p === 'string' ? p : String(p.userId || p.uid || p.id || `player_${idx}`).trim();
        if (!participantsMap[uId]) {
          const pName = typeof p === 'object' ? (p.ffName || p.playerName || p.freeFireName || p.ign || p.name || `Player #${idx + 1}`) : `Player ${uId.substring(0, 6)}`;
          const ffUid = typeof p === 'object' ? (p.ffUid || p.freeFireUid || p.gameUid || '—') : '—';
          participantsMap[uId] = {
            id: `inline_${idx}_${uId}`,
            tournamentId,
            userId: uId,
            playerName: pName,
            freeFireName: pName,
            freeFireUid: ffUid,
            email: typeof p === 'object' ? (p.email || p.userEmail || '') : '',
            joinedAt: typeof p === 'object' ? parseFirestoreTimestamp(p.joinedAt || p.createdAt) : new Date().toISOString(),
            matchName,
            entryFee,
            status: 'confirmed',
            slotNumber: idx + 1
          };
        }
      });
    }

    // 6. Enrich with /users profile data if freeFireName, freeFireUid, or email is missing
    const participants = Object.values(participantsMap);
    for (let i = 0; i < participants.length; i++) {
      const p = participants[i];
      if (!p.slotNumber) {
        p.slotNumber = i + 1;
      }
      if (p.userId && (!p.email || !p.freeFireUid || p.freeFireUid === '—' || p.freeFireName === 'Player' || p.freeFireName.startsWith('Player '))) {
        try {
          const uSnap = await getDoc(doc(db, 'users', p.userId));
          if (uSnap.exists()) {
            const uData = uSnap.data();
            if (!p.email && uData.email) p.email = uData.email;
            const ign = uData.ffName || uData.freeFireName || uData.ign || uData.fullName || uData.userName;
            if ((!p.freeFireName || p.freeFireName === 'Player' || p.freeFireName.startsWith('Player ')) && ign) {
              p.freeFireName = ign;
              if (p.playerName === 'Player' || p.playerName.startsWith('Player ')) p.playerName = ign;
            }
            const uid = uData.ffUid || uData.freeFireUid || uData.gameUid;
            if ((!p.freeFireUid || p.freeFireUid === '—') && uid) {
              p.freeFireUid = uid;
            }
          }
        } catch (e) {
          // ignore
        }
      }
    }

    return participants;
  } catch (error) {
    console.error('[MatchPlayerListError] Error fetching joined users for tournament:', error);
    return [];
  }
}

/**
 * Real-time listener for joined players of a tournament across registrations, matchParticipants, and parent tournament doc.
 */
export function subscribeToJoinedUsersForTournament(
  tournamentId: string,
  onUpdate: (participants: JoinedParticipant[]) => void
): () => void {
  let isActive = true;
  const triggerRefresh = async () => {
    if (!isActive) return;
    const list = await fetchJoinedUsersForTournament(tournamentId);
    if (isActive) {
      onUpdate(list);
    }
  };

  // Initial load
  triggerRefresh();

  const unsubTourn = onSnapshot(
    doc(db, 'tournaments', tournamentId),
    () => triggerRefresh(),
    (err) => console.warn('[subscribeToJoinedUsers tourn warning]:', err)
  );

  const unsubReg = onSnapshot(
    query(collection(db, 'registrations'), where('tournamentId', '==', tournamentId)),
    () => triggerRefresh(),
    (err) => console.warn('[subscribeToJoinedUsers reg warning]:', err)
  );

  const unsubMatchPart = onSnapshot(
    query(collection(db, 'matchParticipants'), where('tournamentId', '==', tournamentId)),
    () => triggerRefresh(),
    (err) => console.warn('[subscribeToJoinedUsers matchParticipants warning]:', err)
  );

  return () => {
    isActive = false;
    unsubTourn();
    unsubReg();
    unsubMatchPart();
  };
}

/**
 * Admin helper to manually add a registered or custom player directly into a match's joined players list.
 * Syncs registrations/{tournamentId}_{userId}, tournaments/{tournamentId}/participants/{userId},
 * and parent tournament participant arrays & counters.
 */
export async function addParticipantToTournament(
  tournament: Tournament,
  participant: {
    userId?: string;
    playerName: string;
    freeFireName: string;
    freeFireUid: string;
    email?: string;
    teamName?: string;
    slotNumber?: number;
    entryFee?: number;
  }
): Promise<{ participant: JoinedParticipant; totalJoined: number }> {
  const currentUser = requireAuthenticatedAdmin('adding a player to match');
  const tournamentId = tournament.id;
  if (!tournamentId) {
    throw new Error('Tournament ID is required.');
  }

  const cleanPlayerName = (participant.playerName || participant.freeFireName || '').trim();
  const cleanFfName = (participant.freeFireName || participant.playerName || '').trim();
  const cleanFfUid = (participant.freeFireUid || '').trim();
  const cleanEmail = (participant.email || '').trim();
  const cleanTeam = (participant.teamName || '').trim();

  if (!cleanPlayerName || !cleanFfName) {
    throw new Error('Player Name and Free Fire Name are required.');
  }
  if (!cleanFfUid) {
    throw new Error('Free Fire UID is required.');
  }

  const userId =
    (participant.userId || '').trim() ||
    `manual_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

  try {
    const existingList = await fetchJoinedUsersForTournament(tournamentId);
    const totalSlots = Math.max(1, Number(tournament.totalSlots) || 48);

    const duplicate = existingList.find((p) => {
      if (p.userId === userId) return true;
      if (
        cleanFfUid &&
        cleanFfUid !== '—' &&
        p.freeFireUid &&
        p.freeFireUid !== '—' &&
        p.freeFireUid.trim().toLowerCase() === cleanFfUid.toLowerCase()
      ) {
        return true;
      }
      return false;
    });

    if (duplicate) {
      throw new Error(
        `Player "${duplicate.freeFireName || duplicate.playerName}" (UID: ${duplicate.freeFireUid}) is already joined in this match.`
      );
    }

    if (existingList.length >= totalSlots) {
      throw new Error(
        `All ${totalSlots} slots are already full. Remove a player first before adding a new one.`
      );
    }

    // Choose lowest free slot number (or requested slot if unused)
    const usedSlots = new Set(existingList.map((p) => Number(p.slotNumber || 0)).filter((n) => n > 0));
    let assignedSlot = Number(participant.slotNumber || 0);
    if (!assignedSlot || assignedSlot < 1 || assignedSlot > totalSlots || usedSlots.has(assignedSlot)) {
      assignedSlot = 1;
      while (usedSlots.has(assignedSlot) && assignedSlot <= totalSlots) {
        assignedSlot++;
      }
    }

    const nowIso = new Date().toISOString();
    const regDocId = `${tournamentId}_${userId}`;
    const feeVal = participant.entryFee !== undefined ? Math.max(0, Number(participant.entryFee) || 0) : Number(tournament.entryFee || 0);

    const regPayload: Record<string, any> = {
      id: regDocId,
      registrationId: regDocId,
      tournamentId,
      matchId: tournamentId,
      tournamentName: tournament.tournamentName,
      matchName: tournament.tournamentName,
      userId,
      uid: userId,
      playerUid: userId,
      userName: cleanPlayerName,
      fullName: cleanPlayerName,
      playerName: cleanPlayerName,
      ffName: cleanFfName,
      freeFireName: cleanFfName,
      ign: cleanFfName,
      ffUid: cleanFfUid,
      freeFireUid: cleanFfUid,
      gameUid: cleanFfUid,
      email: cleanEmail,
      userEmail: cleanEmail,
      entryFee: feeVal,
      entryFeePaid: feeVal,
      slotNumber: assignedSlot,
      slot: assignedSlot,
      status: 'confirmed',
      joinedAt: nowIso,
      registeredAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
      addedByAdmin: true,
      addedBy: currentUser.email || currentUser.uid
    };
    if (cleanTeam) {
      regPayload.teamName = cleanTeam;
      regPayload.teamMembers = cleanTeam;
    }

    // 1. Write primary registration record (read by Android User App & Admin Panel)
    await setDoc(doc(db, 'registrations', regDocId), regPayload, { merge: true });

    // 2. Mirror to tournaments/{id}/participants/{userId} (non-fatal)
    await setDoc(doc(db, 'tournaments', tournamentId, 'participants', userId), regPayload, { merge: true }).catch(() => {});

    // 3. Sync parent tournament doc arrays & exact participant counters
    const tournRef = doc(db, 'tournaments', tournamentId);
    const tournSnap = await getDoc(tournRef);
    const tournData = tournSnap.exists() ? (tournSnap.data() || {}) : {};
    const nextCount = existingList.length + 1;

    const inlineEntry = {
      userId,
      uid: userId,
      playerName: cleanPlayerName,
      ffName: cleanFfName,
      freeFireName: cleanFfName,
      ffUid: cleanFfUid,
      freeFireUid: cleanFfUid,
      email: cleanEmail,
      slotNumber: assignedSlot,
      teamName: cleanTeam || '',
      joinedAt: nowIso
    };

    const tournUpdates: Record<string, any> = {
      registeredCount: nextCount,
      joined: nextCount,
      joinedCount: nextCount,
      joinedSlots: nextCount,
      currentParticipants: nextCount,
      joinedParticipants: nextCount,
      joinedPlayers: nextCount,
      registered_count: nextCount,
      updatedAt: nowIso
    };

    if (Array.isArray(tournData.participants)) {
      const isStringArray = tournData.participants.length === 0 || typeof tournData.participants[0] === 'string';
      const existsInParticipants = tournData.participants.some((item: any) =>
        typeof item === 'string' ? item === userId : (item?.userId || item?.uid) === userId
      );
      if (!existsInParticipants) {
        tournUpdates.participants = [...tournData.participants, isStringArray ? userId : inlineEntry];
      }
    }

    if (Array.isArray(tournData.joinedPlayersList)) {
      const existsInList = tournData.joinedPlayersList.some((item: any) =>
        typeof item === 'string' ? item === userId : (item?.userId || item?.uid) === userId
      );
      if (!existsInList) {
        const isStringArr = tournData.joinedPlayersList.length > 0 && typeof tournData.joinedPlayersList[0] === 'string';
        tournUpdates.joinedPlayersList = [...tournData.joinedPlayersList, isStringArr ? userId : inlineEntry];
      }
    }

    if (Array.isArray(tournData.registeredPlayers)) {
      const existsInReg = tournData.registeredPlayers.some((item: any) =>
        typeof item === 'string' ? item === userId : (item?.userId || item?.uid) === userId
      );
      if (!existsInReg) {
        const isStringArr = tournData.registeredPlayers.length === 0 || typeof tournData.registeredPlayers[0] === 'string';
        tournUpdates.registeredPlayers = [...tournData.registeredPlayers, isStringArr ? userId : inlineEntry];
      }
    }

    await updateDoc(tournRef, tournUpdates);

    await logAdminAction(
      'ADD_MATCH_PARTICIPANT',
      'registrations',
      regDocId,
      `Manually added ${cleanFfName} (FF UID: ${cleanFfUid}) to match ${tournament.tournamentName}`,
      {},
      regPayload
    );

    const created: JoinedParticipant = {
      id: regDocId,
      tournamentId,
      userId,
      playerName: cleanPlayerName,
      freeFireName: cleanFfName,
      freeFireUid: cleanFfUid,
      email: cleanEmail,
      joinedAt: nowIso,
      matchName: tournament.tournamentName,
      entryFee: feeVal,
      status: 'confirmed',
      slotNumber: assignedSlot,
      teamName: cleanTeam || undefined
    };

    return { participant: created, totalJoined: nextCount };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('already joined') ||
        error.message.includes('slots are already full') ||
        error.message.includes('are required'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `registrations/${tournamentId}_${userId}`);
    throw error;
  }
}

/**
 * Admin helper to remove/delete a joined player from a match across all registration/participant collections
 * and inline tournament arrays, updating the match's joined count cleanly.
 */
export async function removeParticipantFromTournament(
  tournamentId: string,
  participant: {
    id?: string;
    userId: string;
    playerName?: string;
    freeFireName?: string;
    freeFireUid?: string;
  }
): Promise<{ remainingCount: number }> {
  requireAuthenticatedAdmin('removing a player from match');
  if (!tournamentId || !participant.userId) {
    throw new Error('Tournament ID and Player User ID are required.');
  }

  const targetUserId = participant.userId.trim();
  const targetDocId = (participant.id || '').trim();
  const targetFfUid = (participant.freeFireUid || '').trim().toLowerCase();
  const compositeId = `${tournamentId}_${targetUserId}`;

  try {
    const deletePromises: Promise<unknown>[] = [];
    const seenPaths = new Set<string>();
    const queueDelete = (ref: ReturnType<typeof doc>) => {
      if (seenPaths.has(ref.path)) return;
      seenPaths.add(ref.path);
      deletePromises.push(deleteDoc(ref).catch(() => {}));
    };

    // 1. Delete known direct doc IDs across all participant collections
    const topCols = ['registrations', 'tournamentRegistrations', 'matchParticipants', 'match_participants'];
    for (const colName of topCols) {
      queueDelete(doc(db, colName, compositeId));
      if (targetDocId && !targetDocId.startsWith('inline_')) {
        queueDelete(doc(db, colName, targetDocId));
      }
    }
    queueDelete(doc(db, 'tournaments', tournamentId, 'participants', targetUserId));
    queueDelete(doc(db, 'tournaments', tournamentId, 'registrations', targetUserId));
    if (targetDocId && !targetDocId.startsWith('inline_')) {
      queueDelete(doc(db, 'tournaments', tournamentId, 'participants', targetDocId));
      queueDelete(doc(db, 'tournaments', tournamentId, 'registrations', targetDocId));
    }

    // 2. Query-based cleanup for any auto-ID docs referencing this tournament & user
    const matchesTargetDoc = (docId: string, d: Record<string, any>): boolean => {
      if (targetDocId && !targetDocId.startsWith('inline_') && docId === targetDocId) return true;
      const uids = [d.userId, d.uid, d.playerUid, d.playerId].map((v) => String(v || '').trim());
      if (uids.includes(targetUserId)) return true;
      if (docId === compositeId || docId === targetUserId) return true;
      return false;
    };

    for (const colName of topCols) {
      try {
        const colRef = collection(db, colName);
        const [snap1, snap2] = await Promise.all([
          getDocs(query(colRef, where('tournamentId', '==', tournamentId))).catch(() => null),
          getDocs(query(colRef, where('matchId', '==', tournamentId))).catch(() => null)
        ]);
        for (const snap of [snap1, snap2]) {
          if (!snap) continue;
          snap.docs.forEach((docSnap) => {
            if (matchesTargetDoc(docSnap.id, docSnap.data() || {})) {
              queueDelete(docSnap.ref);
            }
          });
        }
      } catch {
        // non-fatal per collection
      }
    }

    try {
      const subSnap = await getDocs(collection(db, 'tournaments', tournamentId, 'participants'));
      subSnap.docs.forEach((docSnap) => {
        if (matchesTargetDoc(docSnap.id, docSnap.data() || {})) {
          queueDelete(docSnap.ref);
        }
      });
    } catch {
      // ignore
    }

    await Promise.all(deletePromises);

    // 3. Remove from parent tournament inline arrays and update exact joined count
    const tournRef = doc(db, 'tournaments', tournamentId);
    const tournSnap = await getDoc(tournRef);
    const tournData = tournSnap.exists() ? (tournSnap.data() || {}) : {};
    const nowIso = new Date().toISOString();

    const shouldKeepInlineItem = (item: any, idx: number): boolean => {
      if (typeof item === 'string') {
        return item.trim() !== targetUserId;
      }
      if (item && typeof item === 'object') {
        const itemUid = String(item.userId || item.uid || item.id || `player_${idx}`).trim();
        if (itemUid === targetUserId) return false;
        const itemFfUid = String(item.ffUid || item.freeFireUid || item.gameUid || '').trim().toLowerCase();
        if (targetFfUid && targetFfUid !== '—' && itemFfUid && itemFfUid === targetFfUid && targetDocId.startsWith('inline_')) {
          return false;
        }
      }
      return true;
    };

    const tournUpdates: Record<string, any> = {
      updatedAt: nowIso
    };

    for (const arrField of ['participants', 'joinedPlayersList', 'registeredPlayers', 'joinedUsers']) {
      if (Array.isArray(tournData[arrField])) {
        tournUpdates[arrField] = tournData[arrField].filter(shouldKeepInlineItem);
      }
    }

    // Apply inline array cleanup first so fetchJoinedUsersForTournament returns true remaining list
    if (Object.keys(tournUpdates).length > 1) {
      await updateDoc(tournRef, tournUpdates);
    }

    const remainingList = (await fetchJoinedUsersForTournament(tournamentId)).filter(
      (p) => p.userId !== targetUserId
    );
    const remainingCount = remainingList.length;

    const countUpdates: Record<string, any> = {
      registeredCount: remainingCount,
      joined: remainingCount,
      joinedCount: remainingCount,
      joinedSlots: remainingCount,
      currentParticipants: remainingCount,
      joinedParticipants: remainingCount,
      joinedPlayers: remainingCount,
      registered_count: remainingCount,
      updatedAt: nowIso
    };

    const currentStatus = String(tournData.tournamentStatus || tournData.status || '').toLowerCase();
    const totalSlots = Number(tournData.totalSlots || 48);
    if (currentStatus === 'full' && remainingCount < totalSlots) {
      countUpdates.tournamentStatus = 'Registration Open';
      countUpdates.status = 'open';
      countUpdates.matchStatus = 'Registration Open';
      countUpdates.match_status = 'Registration Open';
      countUpdates.state = 'open';
    }

    await updateDoc(tournRef, countUpdates);

    await logAdminAction(
      'REMOVE_MATCH_PARTICIPANT',
      'registrations',
      compositeId,
      `Removed player ${participant.freeFireName || participant.playerName || targetUserId} (UID: ${participant.freeFireUid || '—'}) from tournament ${tournamentId}`,
      { userId: targetUserId, freeFireName: participant.freeFireName, freeFireUid: participant.freeFireUid },
      { remainingCount }
    );

    return { remainingCount };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `registrations/${compositeId}`);
    throw error;
  }
}

/**
 * Atomic Match Join Transaction (All reads first -> All writes second).
 * Validates user authentication, match open status, available slots, entry fee balance,
 * and prevents duplicate join. Writes to registrations, matchParticipants, tournaments/{id}/participants,
 * updates tournament registeredCount, and deducts entry fee atomically.
 */
export async function joinTournamentMatch(params: {
  tournamentId: string;
  userId: string;
  playerName: string;
  freeFireName: string;
  freeFireUid: string;
  userEmail?: string;
  teamName?: string;
  slotNumber?: number;
}): Promise<{ registrationId: string; slotNumber: number }> {
  const { tournamentId, userId, playerName, freeFireName, freeFireUid, userEmail, teamName } = params;
  if (!tournamentId || !userId) {
    throw new Error('Tournament ID and User ID are required to join a match.');
  }

  const nowIso = new Date().toISOString();
  const regDocId = `${tournamentId}_${userId}`;
  const tournRef = doc(db, 'tournaments', tournamentId);
  const regRef = doc(db, 'registrations', regDocId);
  const matchPartRef = doc(db, 'matchParticipants', regDocId);
  const subPartRef = doc(db, 'tournaments', tournamentId, 'participants', userId);
  const walletRef = doc(db, 'wallets', userId);
  const userRef = doc(db, 'users', userId);
  const txnId = `txn_join_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  const txnRef = doc(db, 'transactions', txnId);

  try {
    let assignedSlot = params.slotNumber || 1;
    let finalParticipantRecord: Record<string, any> | null = null;
    let finalTxnRecord: Record<string, any> | null = null;
    let finalUserUpdate: Record<string, any> | null = null;

    await runTransaction(db, async (transaction) => {
      // ==========================================================
      // PHASE 1: ALL READS FIRST
      // ==========================================================
      const [tournSnap, regSnap, walletSnap, userSnap] = await Promise.all([
        transaction.get(tournRef),
        transaction.get(regRef),
        transaction.get(walletRef),
        transaction.get(userRef)
      ]);

      // ==========================================================
      // PHASE 2: VALIDATION
      // ==========================================================
      if (!tournSnap.exists()) {
        throw new Error('Match not found.');
      }

      if (regSnap.exists()) {
        throw new Error('Player has already joined this match.');
      }

      if (userSnap.exists() && userSnap.data()?.accountStatus === 'blocked') {
        throw new Error('Account is blocked from joining tournaments.');
      }

      const tournData = tournSnap.data() || {};
      const status = String(tournData.tournamentStatus || tournData.status || 'Upcoming').toLowerCase();
      if (status === 'completed' || status === 'cancelled') {
        throw new Error(`Cannot join a ${status} match.`);
      }

      const totalSlots = Number(tournData.totalSlots || tournData.slots || 48);
      const currentJoined = Number(tournData.registeredCount || tournData.joined || tournData.joinedCount || 0);
      if (currentJoined >= totalSlots) {
        throw new Error('Match is full. No slots available.');
      }

      assignedSlot = params.slotNumber || currentJoined + 1;
      const entryFee = Number(tournData.entryFee || 0);

      let currentWallet: Wallet = walletSnap.exists()
        ? (walletSnap.data() as Wallet)
        : {
            userId,
            mainBalance: 0,
            bonusBalance: 0,
            winningBalance: 0,
            totalDeposits: 0,
            totalWithdrawals: 0,
            updatedAt: nowIso
          };

      const mainBal = Number(currentWallet.mainBalance || 0);
      if (entryFee > 0 && mainBal < entryFee) {
        throw new Error(`Insufficient Main Balance (₹${mainBal}) for ₹${entryFee} entry fee.`);
      }

      // ==========================================================
      // PHASE 3: ALL WRITES AFTER ALL READS
      // ==========================================================
      const newJoinedCount = currentJoined + 1;
      const newMainBal = entryFee > 0 ? mainBal - entryFee : mainBal;

      if (entryFee > 0) {
        transaction.set(
          walletRef,
          {
            ...currentWallet,
            mainBalance: newMainBal,
            updatedAt: nowIso
          },
          { merge: true }
        );

        const txnRecord = {
          id: txnId,
          transactionId: txnId,
          userId,
          userEmail: userEmail || '',
          amount: entryFee,
          walletType: 'main',
          transactionType: 'Entry Fee',
          type: 'entry_fee',
          source: 'match_join',
          previousBalance: mainBal,
          newBalance: newMainBal,
          status: 'successful',
          reference: `Joined Match: ${tournData.tournamentName || tournamentId}`,
          relatedId: tournamentId,
          createdAt: nowIso,
          timestamp: nowIso
        };
        finalTxnRecord = txnRecord;
        transaction.set(txnRef, txnRecord);
      }

      const participantRecord = {
        id: regDocId,
        tournamentId,
        matchId: tournamentId,
        tournamentName: tournData.tournamentName || tournData.title || 'Tournament',
        userId,
        uid: userId,
        playerName: playerName || freeFireName || 'Player',
        userName: playerName || freeFireName || 'Player',
        freeFireName: freeFireName || playerName || 'Player',
        ffName: freeFireName || playerName || 'Player',
        freeFireUid: freeFireUid || '—',
        ffUid: freeFireUid || '—',
        email: userEmail || '',
        userEmail: userEmail || '',
        teamName: teamName || '',
        slotNumber: assignedSlot,
        entryFeePaid: entryFee,
        entryFee,
        status: 'confirmed',
        joinedAt: nowIso,
        registeredAt: nowIso,
        createdAt: nowIso
      };
      finalParticipantRecord = participantRecord;

      transaction.set(regRef, participantRecord);

      transaction.update(tournRef, {
        registeredCount: newJoinedCount,
        joined: newJoinedCount,
        joinedCount: newJoinedCount,
        currentParticipants: newJoinedCount,
        joinedParticipants: newJoinedCount,
        joinedPlayers: newJoinedCount,
        registered_count: newJoinedCount,
        updatedAt: nowIso
      });

      if (userSnap.exists()) {
        const prevMatches = Number(userSnap.data()?.totalMatches || 0);
        const uUpdate: Record<string, any> = {
          totalMatches: prevMatches + 1,
          updatedAt: nowIso
        };
        if (entryFee > 0) {
          uUpdate.mainBalance = newMainBal;
        }
        finalUserUpdate = uUpdate;
      }
    });

    // Optional mirror syncs outside transaction
    if (finalParticipantRecord) {
      await setDoc(matchPartRef, finalParticipantRecord).catch(() => {});
      await setDoc(subPartRef, finalParticipantRecord).catch(() => {});
    }
    if (finalTxnRecord) {
      await setDoc(doc(db, 'walletTransactions', txnId), finalTxnRecord).catch(() => {});
    }
    if (finalUserUpdate) {
      await updateDoc(userRef, finalUserUpdate).catch(() => {});
    }

    return { registrationId: regDocId, slotNumber: assignedSlot };
  } catch (error) {
    console.error('[MatchJoinError] Failed to join match:', { tournamentId, userId, error });
    handleFirestoreError(error, OperationType.WRITE, `registrations/${regDocId}`);
    throw error;
  }
}

export async function fetchTournamentPlayers(tournamentId: string): Promise<TournamentPlayerScore[]> {
  const existingScoresMap: Record<string, TournamentPlayerScore> = {};

  try {
    const parentTournSnap = await getDoc(doc(db, 'tournaments', tournamentId));
    const parentTourn = parentTournSnap.exists() ? parentTournSnap.data() : null;

    const format = String(parentTourn?.format || parentTourn?.matchFormat || parentTourn?.tournamentType || parentTourn?.type || parentTourn?.title || '').toLowerCase();
    const isCsOrLw = format.includes('clash squad') || /^cs(\b|_|-)/.test(format.trim()) || /\bcs\s*(1v1|1vs1|2v2|2vs2|4v4|4vs4)\b/.test(format) || format.includes('lone wolf');
    const isClashOrLone = isCsOrLw || (format.includes('1vs1') && !format.includes('br')) || (format.includes('2vs2') && !format.includes('br'));
    const isBrFullMap = (format.includes('br') || format.includes('full map')) && !isCsOrLw;
    const booyahPrize = Number(parentTourn?.booyahPrize || parentTourn?.booyah_prize || parentTourn?.prizePool || 0);
    const perKillReward = (isClashOrLone && !isBrFullMap) ? 0 : Number(parentTourn?.perKillReward || parentTourn?.perKill || parentTourn?.perKillPrize || parentTourn?.killReward || 20);

    // 1. Check existing scored results for this tournament safely
    try {
      const resultsSnap = await getDocs(query(collection(db, 'results'), where('tournamentId', '==', tournamentId)));
      resultsSnap.docs.forEach((d) => {
        const data = d.data();
        const uId = data.userId || d.id;
        const k = Number(data.verifiedKills ?? data.submittedKills ?? data.kills ?? 0);
        const posPrize = Number(data.rankReward ?? data.positionPrize ?? 0);
        const isPaid = data.payoutProcessed === true || data.status === 'approved';

        existingScoresMap[uId] = {
          userId: uId,
          freeFireName: data.playerName || data.freeFireName || data.ign || 'Player',
          freeFireUid: data.freeFireUid || data.gameUid || '—',
          kills: (isClashOrLone && !isBrFullMap) ? 0 : k,
          perKillReward: (isClashOrLone && !isBrFullMap) ? 0 : Number(data.perKillReward || perKillReward),
          positionPrize: posPrize || (data.rank === 1 && isClashOrLone ? booyahPrize : 0),
          finalPrize: Number(data.totalReward || ((k * ((isClashOrLone && !isBrFullMap) ? 0 : perKillReward)) + posPrize)),
          payoutStatus: isPaid ? 'Paid' : 'Unpaid',
          rank: data.rank || 1
        };
      });
    } catch (err) {
      console.warn('results query non-fatal in fetchTournamentPlayers:', err);
    }

    // 2. Fetch all registered participants from fetchJoinedUsersForTournament
    try {
      const joinedParticipants = await fetchJoinedUsersForTournament(tournamentId);

      for (let idx = 0; idx < joinedParticipants.length; idx++) {
        const p = joinedParticipants[idx];
        const uId = p.userId || p.id;
        if (!existingScoresMap[uId]) {
          existingScoresMap[uId] = {
            userId: uId,
            freeFireName: p.freeFireName || p.playerName || `Player #${idx + 1}`,
            freeFireUid: p.freeFireUid || '—',
            kills: 0,
            perKillReward: (isClashOrLone && !isBrFullMap) ? 0 : perKillReward,
            positionPrize: 0,
            finalPrize: 0,
            payoutStatus: 'Unpaid',
            rank: idx + 1
          };
        }
      }
    } catch (err) {
      console.warn('fetchJoinedUsersForTournament non-fatal in fetchTournamentPlayers:', err);
    }

    // 3. Fallback: If map is still empty, directly inspect parent tournament participants array
    if (Object.keys(existingScoresMap).length === 0 && parentTourn) {
      const inlineList = parentTourn.participants || parentTourn.joinedPlayers || parentTourn.joinedUsers || parentTourn.joinedPlayersList;
      if (Array.isArray(inlineList) && inlineList.length > 0) {
        for (let idx = 0; idx < inlineList.length; idx++) {
          const item = inlineList[idx];
          const uId = typeof item === 'string' ? item.trim() : String(item?.userId || item?.uid || item?.id || `player_${idx}`).trim();
          let ffName = typeof item === 'object' ? (item?.ffName || item?.freeFireName || item?.ign || item?.playerName || `Player #${idx + 1}`) : `Player ${uId.substring(0, 6)}`;
          let ffUid = typeof item === 'object' ? (item?.ffUid || item?.freeFireUid || item?.gameUid || '—') : '—';

          // Try to enrich from users doc
          try {
            const uSnap = await getDoc(doc(db, 'users', uId));
            if (uSnap.exists()) {
              const ud = uSnap.data();
              ffName = ud.ffName || ud.freeFireName || ud.ign || ud.fullName || ffName;
              ffUid = ud.ffUid || ud.freeFireUid || ud.gameUid || ffUid;
            }
          } catch (e) {
            // ignore
          }

          existingScoresMap[uId] = {
            userId: uId,
            freeFireName: ffName,
            freeFireUid: ffUid,
            kills: 0,
            perKillReward: (isClashOrLone && !isBrFullMap) ? 0 : perKillReward,
            positionPrize: 0,
            finalPrize: 0,
            payoutStatus: 'Unpaid',
            rank: idx + 1
          };
        }
      }
    }

    return Object.values(existingScoresMap);
  } catch (error) {
    console.error('Error fetching tournament players:', error);
    return Object.values(existingScoresMap);
  }
}

export async function distributeBulkTournamentPrizes(
  tournamentId: string,
  tournamentName: string,
  playerScores: TournamentPlayerScore[]
): Promise<{ success: boolean; paidCount: number; totalDistributed: number }> {
  const currentUser = auth.currentUser;
  const adminEmail = currentUser?.email || 'admin';

  let paidCount = 0;
  let totalDistributed = 0;

  const processedPlayersForLeaderboard: TournamentPlayerScore[] = [];

  for (const score of playerScores) {
    if (!score.userId) continue;
    const isAlreadyPaid = score.payoutStatus === 'Paid';

    // Record participation & score in leaderboard for ALL unpaid participants (even ₹0 earners get +1 match!)
    if (!isAlreadyPaid) {
      processedPlayersForLeaderboard.push(score);
    }

    // Only pay wallet if not already paid and finalPrize > 0
    if (!isAlreadyPaid && score.finalPrize > 0) {
      try {
        // 1. Fetch wallet
        const walletRef = doc(db, 'wallets', score.userId);
        const wSnap = await getDoc(walletRef);
        const currentWallet = wSnap.exists() ? (wSnap.data() as Wallet) : {
          userId: score.userId,
          mainBalance: 0,
          bonusBalance: 0,
          winningBalance: 0,
          totalDeposits: 0,
          totalWithdrawals: 0,
          updatedAt: new Date().toISOString()
        };

        const prevBal = currentWallet.winningBalance || 0;
        const newBal = prevBal + score.finalPrize;

        // Atomic credit to winning balance
        await setDoc(walletRef, {
          ...currentWallet,
          winningBalance: newBal,
          updatedAt: new Date().toISOString()
        });

        // 2. Ledger Transaction
        const txnId = 'txn_prize_' + tournamentId + '_' + score.userId + '_' + Date.now();
        const tournLower = tournamentName.toLowerCase();
        const isClashOrLone = (score.perKillReward === 0 || tournLower.includes('clash squad') || /^cs(\b|_|-)/.test(tournLower.trim()) || /\bcs\s*(1v1|1vs1|2v2|2vs2|4v4|4vs4)\b/.test(tournLower) || tournLower.includes('lone wolf'));
        const refMessage = isClashOrLone
          ? `Booyah Winner Prize (₹${score.finalPrize}) in ${tournamentName}`
          : `Prize Payout: ${score.kills} Kills (₹${score.kills * score.perKillReward}) + Rank #${score.rank || 1} (₹${score.positionPrize}) in ${tournamentName}`;

        const txnRecord: Transaction = {
          id: txnId,
          transactionId: txnId,
          userId: score.userId,
          userEmail: score.freeFireName,
          amount: score.finalPrize,
          walletType: 'winning',
          transactionType: 'Prize Reward',
          previousBalance: prevBal,
          newBalance: newBal,
          status: 'successful',
          reference: refMessage,
          relatedId: tournamentId,
          createdBy: adminEmail,
          timestamp: new Date().toISOString(),
        };
        await setDoc(doc(db, 'transactions', txnId), txnRecord);

        // 3. Save or update results document for idempotency
        const resultDocId = `res_${tournamentId}_${score.userId}`;
        await setDoc(doc(db, 'results', resultDocId), {
          id: resultDocId,
          resultId: resultDocId,
          tournamentId,
          tournamentName,
          userId: score.userId,
          playerName: score.freeFireName,
          freeFireUid: score.freeFireUid,
          submittedKills: score.kills,
          verifiedKills: score.kills,
          perKillReward: score.perKillReward,
          rank: score.rank || 1,
          rankReward: score.positionPrize,
          killReward: score.kills * score.perKillReward,
          totalReward: score.finalPrize,
          status: 'approved',
          payoutProcessed: true,
          reviewedBy: adminEmail,
          reviewedAt: new Date().toISOString(),
          submittedAt: new Date().toISOString()
        }, { merge: true });

        paidCount++;
        totalDistributed += score.finalPrize;
      } catch (err) {
        console.error(`Failed to credit prize for user ${score.userId}:`, err);
      }
    } else if (!isAlreadyPaid && (score.kills > 0 || score.positionPrize > 0 || (score.rank || 0) > 0)) {
      // Save result record for leaderboard & match history even when payout is ₹0
      try {
        const resultDocId = `res_${tournamentId}_${score.userId}`;
        await setDoc(doc(db, 'results', resultDocId), {
          id: resultDocId,
          resultId: resultDocId,
          tournamentId,
          tournamentName,
          userId: score.userId,
          playerName: score.freeFireName,
          freeFireUid: score.freeFireUid,
          submittedKills: score.kills,
          verifiedKills: score.kills,
          perKillReward: score.perKillReward,
          rank: score.rank || 2,
          rankReward: 0,
          killReward: 0,
          totalReward: 0,
          status: 'approved',
          payoutProcessed: false,
          reviewedBy: adminEmail,
          reviewedAt: new Date().toISOString(),
          submittedAt: new Date().toISOString()
        }, { merge: true });
      } catch (e) {
        console.warn('Could not write zero-payout match result:', e);
      }
    }
  }

  // 4. Auto-update Competitive Esports Leaderboard across ALL periods (daily, weekly, monthly, all_time) + rankings
  if (processedPlayersForLeaderboard.length > 0) {
    await updateLeaderboardStatsForMatchPlayers(processedPlayersForLeaderboard);
  }

  // Mark tournament as completed & payout distributed
  try {
    await updateDoc(doc(db, 'tournaments', tournamentId), {
      tournamentStatus: 'Completed',
      status: 'completed',
      matchStatus: 'Completed',
      match_status: 'Completed',
      state: 'completed',
      payoutStatus: 'Completed',
      payoutDistributedAt: new Date().toISOString(),
      payoutDistributedBy: adminEmail,
      updatedAt: new Date().toISOString()
    });

    await logAdminAction(
      'DISTRIBUTE_PRIZES',
      'tournaments',
      tournamentId,
      `Distributed total ₹${totalDistributed} prizes to ${paidCount} players in tournament: ${tournamentName}`
    );
  } catch (e) {
    console.warn('Failed to update tournament completion status:', e);
  }

  return { success: true, paidCount, totalDistributed };
}


// ----------------- LEADERBOARD -----------------
function normalizeLeaderboardDoc(id: string, raw: Record<string, any> = {}): LeaderboardEntry {
  const freeFireName = String(raw.freeFireName || raw.ffName || raw.playerName || raw.userName || 'Player');
  const realName = String(raw.realName || raw.fullName || raw.userName || raw.playerName || freeFireName);
  return {
    id,
    userId: String(raw.userId || raw.uid || id),
    playerName: String(raw.playerName || freeFireName || realName || 'Player'),
    realName,
    freeFireName,
    freeFireUid: String(raw.freeFireUid || raw.ffUid || ''),
    rank: Number(raw.rank ?? 999) || 999,
    totalMatches: Math.max(0, Number(raw.totalMatches ?? raw.matchesPlayed ?? 0) || 0),
    totalWins: Math.max(0, Number(raw.totalWins ?? raw.wins ?? 0) || 0),
    totalKills: Math.max(0, Number(raw.totalKills ?? raw.kills ?? 0) || 0),
    totalEarnings: Math.max(0, Number(raw.totalEarnings ?? raw.earnings ?? raw.totalPrize ?? 0) || 0),
    period: (['all_time', 'monthly', 'weekly', 'daily'].includes(raw.period) ? raw.period : 'all_time') as LeaderboardEntry['period'],
    updatedAt: parseFirestoreTimestamp(raw.updatedAt)
  };
}

export async function fetchLeaderboard(): Promise<LeaderboardEntry[]> {
  const path = 'leaderboard';
  try {
    const snap = await getDocs(collection(db, path));
    const list = snap.docs.map(d => normalizeLeaderboardDoc(d.id, d.data()));
    return list.sort((a, b) => a.rank - b.rank);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    throw error;
  }
}

export function subscribeToLeaderboard(
  onUpdate: (entries: LeaderboardEntry[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = 'leaderboard';
  return onSnapshot(
    collection(db, path),
    (snap) => {
      const list = snap.docs.map(d => normalizeLeaderboardDoc(d.id, d.data()));
      list.sort((a, b) => a.rank - b.rank);
      onUpdate(list);
    },
    (err) => {
      console.warn('Real-time leaderboard sync error:', err);
      if (onError) onError(err);
    }
  );
}

export async function recalculateLeaderboardRanks(
  targetPeriods: Array<LeaderboardEntry['period']> = ['daily', 'weekly', 'monthly', 'all_time']
): Promise<void> {
  try {
    const snap = await getDocs(collection(db, 'leaderboard'));
    const allEntries = snap.docs.map((d) => normalizeLeaderboardDoc(d.id, d.data()));
    const ops: Array<{ type: 'set'; ref: ReturnType<typeof doc>; data: Record<string, any> }> = [];
    const nowIso = new Date().toISOString();

    for (const period of targetPeriods) {
      const periodEntries = allEntries
        .filter((e) => (e.period || 'all_time') === period)
        .sort((a, b) => {
          const earnDiff = Number(b.totalEarnings || 0) - Number(a.totalEarnings || 0);
          if (earnDiff !== 0) return earnDiff;
          const killDiff = Number(b.totalKills || 0) - Number(a.totalKills || 0);
          if (killDiff !== 0) return killDiff;
          const winDiff = Number(b.totalWins || 0) - Number(a.totalWins || 0);
          if (winDiff !== 0) return winDiff;
          return Number(b.totalMatches || 0) - Number(a.totalMatches || 0);
        });

      periodEntries.forEach((entry, idx) => {
        const expectedRank = idx + 1;
        if (entry.rank !== expectedRank) {
          ops.push({
            type: 'set',
            ref: doc(db, 'leaderboard', entry.id),
            data: { rank: expectedRank, updatedAt: nowIso }
          });
        }
      });
    }

    if (ops.length > 0) {
      await commitWriteOpsInChunks(ops);
    }
  } catch (err) {
    console.warn('Could not recalculate leaderboard ranks:', err);
  }
}

export async function updateLeaderboardStatsForMatchPlayers(
  playerScores: TournamentPlayerScore[]
): Promise<void> {
  if (!playerScores || playerScores.length === 0) return;
  const nowIso = new Date().toISOString();

  try {
    for (const score of playerScores) {
      if (!score.userId) continue;
      // Update user profile totalMatches counter safely
      try {
        const userRef = doc(db, 'users', score.userId);
        const userSnap = await getDoc(userRef);
        if (userSnap.exists()) {
          const uData = userSnap.data() || {};
          await updateDoc(userRef, {
            totalMatches: Number(uData.totalMatches || 0) + 1,
            updatedAt: nowIso
          });
        }
      } catch {
        // Non-fatal if synthetic/manual player ID doesn't exist in users
      }
    }

    // Recompute exact cumulative leaderboard from verified match results so there are zero duplicates or drift
    await syncLeaderboardFromResults();
  } catch (e) {
    console.warn('Leaderboard auto-update skipped:', e);
  }
}

export async function syncLeaderboardFromResults(): Promise<{ syncedPlayers: number; updatedEntries: number }> {
  requireAuthenticatedAdmin('syncing competitive leaderboard from match results');
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  try {
    const [resultsSnap, usersSnap, existingLbSnap] = await Promise.all([
      getDocs(collection(db, 'results')),
      getDocs(collection(db, 'users')).catch(() => ({ docs: [] } as any)),
      getDocs(collection(db, 'leaderboard')).catch(() => ({ docs: [] } as any))
    ]);

    const usersList: UserProfile[] = (usersSnap?.docs || []).map((d: any) => {
      const u = d.data() || {};
      return {
        ...u,
        id: d.id,
        uid: String(u.uid || d.id || '').trim(),
        fullName: String(u.fullName || u.name || u.userName || u.displayName || '').trim(),
        freeFireName: String(u.freeFireName || u.ffName || u.ign || '').trim(),
        freeFireUid: String(u.freeFireUid || u.ffUid || '').trim(),
        email: String(u.email || u.userEmail || '').trim()
      } as UserProfile;
    });

    const rawResults = resultsSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() || {})
    }));

    const aggregated = aggregateCumulativeLeaderboard(rawResults, usersList, now);

    const writeOps: Array<
      | { type: 'set'; ref: ReturnType<typeof doc>; data: Record<string, any> }
      | { type: 'delete'; ref: ReturnType<typeof doc> }
    > = [];
    const canonicalDocIds = new Set<string>();
    const uniqueSyncedUsers = new Set<string>();

    (['daily', 'weekly', 'monthly', 'all_time'] as const).forEach((period) => {
      aggregated[period].forEach((entry) => {
        uniqueSyncedUsers.add(entry.userId);
        canonicalDocIds.add(entry.id);
        writeOps.push({
          type: 'set',
          ref: doc(db, 'leaderboard', entry.id),
          data: {
            id: entry.id,
            userId: entry.userId,
            playerName: entry.freeFireName || entry.realName || 'Player',
            realName: entry.realName || entry.freeFireName || 'Player',
            freeFireName: entry.freeFireName || entry.realName || 'Player',
            freeFireUid: entry.freeFireUid || '—',
            rank: entry.rank,
            totalMatches: entry.totalMatches,
            totalWins: entry.totalWins,
            totalKills: entry.totalKills,
            totalEarnings: entry.totalEarnings,
            period,
            updatedAt: nowIso
          }
        });
      });
    });

    // Clean up duplicate / test-user / stale auto-synced docs so only one cumulative entry per user exists
    if (existingLbSnap?.docs) {
      existingLbSnap.docs.forEach((d: any) => {
        const data = d.data() || {};
        const docId = d.id;
        const isTest = isTestOrDummyRecord(data);
        const isDuplicateForSyncedUser =
          !canonicalDocIds.has(docId) &&
          (uniqueSyncedUsers.has(String(data.userId || '').trim()) || docId.startsWith('lb_'));
        if (isTest || isDuplicateForSyncedUser) {
          writeOps.push({
            type: 'delete',
            ref: doc(db, 'leaderboard', docId)
          });
        }
      });
    }

    if (writeOps.length > 0) {
      await commitWriteOpsInChunks(writeOps);
    }

    await logAdminAction(
      'SYNC_LEADERBOARD',
      'leaderboard',
      'bulk_sync',
      `Synced ${canonicalDocIds.size} cumulative leaderboard entries across ${uniqueSyncedUsers.size} player(s) from verified match results`
    );

    return { syncedPlayers: uniqueSyncedUsers.size, updatedEntries: canonicalDocIds.size };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'leaderboard');
    throw error;
  }
}

export async function saveLeaderboardEntry(entry: Partial<LeaderboardEntry> & { playerName: string; freeFireUid: string }): Promise<string> {
  const path = 'leaderboard';
  const period = entry.period || 'all_time';
  const defaultId = entry.userId
    ? (period === 'all_time' ? `lb_${entry.userId}` : `lb_${period}_${entry.userId}`)
    : `lb_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const id = entry.id || defaultId;
  const docRef = doc(db, path, id);

  try {
    const prevSnap = await getDoc(docRef);
    const prevData = prevSnap.exists() ? prevSnap.data() : {};

    const payload: LeaderboardEntry = {
      id,
      userId: entry.userId || id,
      playerName: entry.playerName.trim(),
      freeFireUid: entry.freeFireUid.trim(),
      rank: Number(entry.rank) || 1,
      totalMatches: Number(entry.totalMatches) || 0,
      totalWins: Number(entry.totalWins) || 0,
      totalKills: Number(entry.totalKills) || 0,
      totalEarnings: Number(entry.totalEarnings) || 0,
      period,
      updatedAt: new Date().toISOString()
    };

    await setDoc(docRef, payload, { merge: true });
    await logAdminAction(
      prevSnap.exists() ? 'UPDATE_LEADERBOARD_ENTRY' : 'CREATE_LEADERBOARD_ENTRY',
      path,
      id,
      `Updated player ${payload.playerName} (Kills: ${payload.totalKills}, Won: ₹${payload.totalEarnings})`,
      prevData,
      payload as unknown as Record<string, unknown>
    );
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${path}/${id}`);
    throw error;
  }
}

export async function deleteLeaderboardEntry(id: string): Promise<void> {
  const path = 'leaderboard';
  const docRef = doc(db, path, id);
  try {
    const snap = await getDoc(docRef);
    const prevData = snap.exists() ? snap.data() : {};
    await deleteDoc(docRef);
    await logAdminAction('DELETE_LEADERBOARD_ENTRY', path, id, `Deleted leaderboard entry for ${prevData.playerName || id}`, prevData, {});
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${path}/${id}`);
    throw error;
  }
}

// ----------------- ANNOUNCEMENTS & BROADCAST NOTIFICATIONS -----------------
function parseOptionalFirestoreTimestamp(ts: any): string | null {
  if (!ts) return null;
  if (typeof ts.toDate === 'function') {
    return ts.toDate().toISOString();
  }
  if (typeof ts === 'string') return ts;
  if (typeof ts === 'number') {
    return new Date(ts > 1e11 ? ts : ts * 1000).toISOString();
  }
  if (ts.seconds) {
    return new Date(ts.seconds * 1000).toISOString();
  }
  return null;
}

function normalizeAnnouncementDoc(id: string, data: Record<string, any>): Announcement {
  const isPublished =
    data.isPublished !== undefined
      ? Boolean(data.isPublished)
      : data.status === 'published';
  const isActive =
    data.isActive !== undefined
      ? Boolean(data.isActive)
      : data.status !== 'archived' && isPublished;

  return {
    id,
    announcementId: data.announcementId || id,
    title: String(data.title || ''),
    message: String(data.message || ''),
    type: (data.type || 'general') as AnnouncementType,
    target: (data.target || 'all') as AnnouncementTarget,
    targetUserId: data.targetUserId || undefined,
    targetUserName: data.targetUserName || undefined,
    targetTournamentId: data.targetTournamentId || undefined,
    targetTournamentName: data.targetTournamentName || undefined,
    priority: (data.priority || 'normal') as Announcement['priority'],
    status: (data.status || (isPublished ? 'published' : 'draft')) as Announcement['status'],
    isPublished,
    isActive,
    scheduledAt: parseOptionalFirestoreTimestamp(data.scheduledAt) || undefined,
    publishedAt: parseOptionalFirestoreTimestamp(data.publishedAt),
    expiresAt: parseOptionalFirestoreTimestamp(data.expiresAt),
    createdBy: String(data.createdBy || 'admin'),
    createdAt: parseFirestoreTimestamp(data.createdAt),
    updatedAt: parseOptionalFirestoreTimestamp(data.updatedAt) || parseFirestoreTimestamp(data.createdAt)
  };
}

export async function fetchAnnouncements(): Promise<Announcement[]> {
  const path = 'announcements';
  try {
    const snap = await getDocs(collection(db, path));
    const list = snap.docs.map(d => normalizeAnnouncementDoc(d.id, d.data()));
    return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

export function subscribeToAnnouncements(
  onData: (announcements: Announcement[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = 'announcements';
  return onSnapshot(
    collection(db, path),
    (snapshot) => {
      const list = snapshot.docs.map(d => normalizeAnnouncementDoc(d.id, d.data()));
      list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      onData(list);
    },
    (error) => {
      console.warn('[subscribeToAnnouncements warning]:', error);
      if (onError) onError(error);
    }
  );
}

async function commitWriteOpsInChunks(
  ops: Array<{ type: 'set'; ref: ReturnType<typeof doc>; data: Record<string, any> } | { type: 'delete'; ref: ReturnType<typeof doc> }>
): Promise<void> {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    const slice = ops.slice(i, i + CHUNK_SIZE);
    for (const op of slice) {
      if (op.type === 'set') {
        batch.set(op.ref, op.data, { merge: true });
      } else {
        batch.delete(op.ref);
      }
    }
    await batch.commit();
  }
}

export interface FcmPushDeliverySummary {
  sentCount: number;
  failedCount: number;
  invalidTokenCount: number;
  tokensFound?: number;
  targetUserCount?: number;
  fcmError?: string;
}

interface ClientFcmTokenHint {
  uid: string;
  token: string;
  docPath?: string;
  source?: 'subcollection' | 'user_doc' | 'wallet_doc';
}

function mapTypeToTargetScreen(type: AnnouncementType, targetTournamentId?: string): string {
  const upper = String(type || '').toUpperCase();
  if (upper === 'MATCH' || upper === 'TOURNAMENT' || targetTournamentId) {
    return 'MATCHES';
  }
  if (upper === 'WALLET' || upper === 'REWARD') {
    return 'WALLET';
  }
  return 'NOTIFICATIONS';
}

async function collectClientFcmTokenHints(userIds: string[]): Promise<ClientFcmTokenHint[]> {
  const uniqueUids = Array.from(new Set(userIds.map((u) => String(u || '').trim()).filter(Boolean)));
  if (uniqueUids.length === 0) return [];

  const hints: ClientFcmTokenHint[] = [];
  const seenTokens = new Set<string>();

  const addHint = (
    uid: string,
    rawToken: unknown,
    docPath?: string,
    source?: 'subcollection' | 'user_doc' | 'wallet_doc'
  ) => {
    const token = typeof rawToken === 'string' ? rawToken.trim() : '';
    if (!token || token.length < 20 || seenTokens.has(token)) return;
    seenTokens.add(token);
    hints.push({ uid, token, docPath, source });
  };

  // Read users/{uid}/fcmTokens subcollection and user document fields in parallel batches of 25
  const BATCH_SIZE = 25;
  for (let i = 0; i < uniqueUids.length; i += BATCH_SIZE) {
    const slice = uniqueUids.slice(i, i + BATCH_SIZE);
    await Promise.all(
      slice.map(async (uid) => {
        try {
          const subSnap = await getDocs(collection(db, 'users', uid, 'fcmTokens')).catch(() => null);
          if (subSnap && !subSnap.empty) {
            subSnap.docs.forEach((tDoc) => {
              const tData = tDoc.data() || {};
              if (tData.active === false || tData.isActive === false || tData.enabled === false) return;
              const raw = tData.token || tData.fcmToken || tData.registrationToken || tDoc.id;
              addHint(uid, raw, `users/${uid}/fcmTokens/${tDoc.id}`, 'subcollection');
            });
          }

          const userSnap = await getDoc(doc(db, 'users', uid)).catch(() => null);
          if (userSnap && userSnap.exists()) {
            const uData = userSnap.data() || {};
            if (Array.isArray(uData.fcmTokens)) {
              uData.fcmTokens.forEach((item: unknown) => {
                if (typeof item === 'string') {
                  addHint(uid, item, undefined, 'user_doc');
                } else if (item && typeof item === 'object') {
                  const obj = item as Record<string, any>;
                  if (obj.active !== false && obj.isActive !== false) {
                    addHint(uid, obj.token || obj.fcmToken, undefined, 'user_doc');
                  }
                }
              });
            }
            addHint(uid, uData.fcmToken, undefined, 'user_doc');
            addHint(uid, uData.pushToken, undefined, 'user_doc');
            addHint(uid, uData.deviceToken, undefined, 'user_doc');
            addHint(uid, uData.androidFcmToken, undefined, 'user_doc');
          }
        } catch {
          // Ignore individual user token lookup errors so push continues for remaining users
        }
      })
    );
  }

  return hints;
}

export async function sendFcmPushForTargetUsers(params: {
  userIds: string[];
  userId?: string;
  title: string;
  message: string;
  type: AnnouncementType | string;
  targetScreen?: string;
  targetId?: string;
  tournamentId?: string;
  eventId?: string;
  notificationId: string;
  priority?: 'normal' | 'high' | 'urgent';
}): Promise<FcmPushDeliverySummary> {
  const uniqueUids = Array.from(new Set((params.userIds || []).map((u) => String(u || '').trim()).filter(Boolean)));
  if (uniqueUids.length === 0) {
    return {
      sentCount: 0,
      failedCount: 0,
      invalidTokenCount: 0,
      tokensFound: 0,
      targetUserCount: 0
    };
  }

  try {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      return {
        sentCount: 0,
        failedCount: 0,
        invalidTokenCount: 0,
        targetUserCount: uniqueUids.length,
        fcmError: 'Admin authentication session not available for FCM push.'
      };
    }

    const [idToken, clientTokenHints] = await Promise.all([
      currentUser.getIdToken(),
      collectClientFcmTokenHints(uniqueUids)
    ]);

    const resolvedTargetScreen =
      params.targetScreen ||
      mapTypeToTargetScreen(params.type as AnnouncementType, params.tournamentId || params.targetId);

    const response = await fetch('/api/notifications/send-fcm', {
      method: 'POST',
      credentials: 'include',
      headers: buildAdminApiHeaders(idToken, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        userIds: uniqueUids,
        userId: String(params.userId || (uniqueUids.length === 1 ? uniqueUids[0] : 'all')),
        title: params.title,
        message: params.message,
        type: String(params.type || 'GENERAL').toUpperCase(),
        targetScreen: resolvedTargetScreen,
        targetId: String(params.targetId || params.tournamentId || params.notificationId || ''),
        tournamentId: String(params.tournamentId || ''),
        eventId: String(params.eventId || params.tournamentId || ''),
        notificationId: String(params.notificationId || ''),
        priority: params.priority || 'high',
        clientTokenHints
      })
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 403 && data?.errorCode === 'TWO_STEP_SESSION_REQUIRED') {
        notifyTwoStepSessionExpired();
      }
      return {
        sentCount: 0,
        failedCount: 0,
        invalidTokenCount: 0,
        targetUserCount: uniqueUids.length,
        fcmError: data?.error || data?.message || `FCM server responded with HTTP ${response.status}`
      };
    }

    // If the server identified invalid/unregistered tokens that need client-assisted deactivation
    if (Array.isArray(data?.invalidTokenEntries) && data.invalidTokenEntries.length > 0) {
      const staleTokensByUid = new Map<string, Set<string>>();

      await Promise.all(
        data.invalidTokenEntries.map(async (entry: { uid?: string; userId?: string; docPath?: string; token?: string }) => {
          const targetUid = String(entry?.uid || entry?.userId || '').trim();
          const badTok = String(entry?.token || '').trim();
          if (targetUid && badTok) {
            if (!staleTokensByUid.has(targetUid)) {
              staleTokensByUid.set(targetUid, new Set<string>());
            }
            staleTokensByUid.get(targetUid)!.add(badTok);
          }

          if (entry?.docPath && entry.docPath.startsWith('users/')) {
            const segments = entry.docPath.split('/');
            if (segments.length === 4) {
              await updateDoc(doc(db, segments[0], segments[1], segments[2], segments[3]), {
                active: false,
                isActive: false,
                updatedAt: serverTimestamp()
              }).catch(() => {});
            }
          }
        })
      );

      // Also clear matching stale tokens from users/{uid} fields/arrays and wallets/{uid}
      const singleTokenFields = ['fcmToken', 'pushToken', 'deviceToken', 'messagingToken', 'androidFcmToken'];
      await Promise.all(
        Array.from(staleTokensByUid.entries()).map(async ([targetUid, badSet]) => {
          try {
            const userRef = doc(db, 'users', targetUid);
            const userSnap = await getDoc(userRef).catch(() => null);
            if (userSnap && userSnap.exists()) {
              const uData = userSnap.data() || {};
              const updates: Record<string, any> = {};
              for (const field of singleTokenFields) {
                if (typeof uData[field] === 'string' && badSet.has(uData[field].trim())) {
                  updates[field] = deleteField();
                }
              }
              if (Array.isArray(uData.fcmTokens)) {
                const filtered = uData.fcmTokens.filter((item: any) => {
                  if (typeof item === 'string') return !badSet.has(item.trim());
                  if (item && typeof item === 'object') {
                    const candidate = String(item.token || item.fcmToken || '').trim();
                    return !candidate || !badSet.has(candidate);
                  }
                  return true;
                });
                if (filtered.length !== uData.fcmTokens.length) {
                  updates.fcmTokens = filtered;
                }
              } else if (uData.fcmTokens && typeof uData.fcmTokens === 'object') {
                const nextMap: Record<string, any> = { ...uData.fcmTokens };
                let changed = false;
                for (const [k, val] of Object.entries(nextMap)) {
                  const candidate =
                    typeof val === 'string'
                      ? val.trim()
                      : val && typeof val === 'object'
                      ? String((val as any).token || (val as any).fcmToken || k).trim()
                      : '';
                  if (candidate && badSet.has(candidate)) {
                    delete nextMap[k];
                    changed = true;
                  }
                }
                if (changed) {
                  updates.fcmTokens = nextMap;
                }
              }
              if (Object.keys(updates).length > 0) {
                await updateDoc(userRef, updates).catch(() => {});
              }
            }

            const walletRef = doc(db, 'wallets', targetUid);
            const walletSnap = await getDoc(walletRef).catch(() => null);
            if (walletSnap && walletSnap.exists()) {
              const wData = walletSnap.data() || {};
              if (typeof wData.fcmToken === 'string' && badSet.has(wData.fcmToken.trim())) {
                await updateDoc(walletRef, { fcmToken: deleteField() }).catch(() => {});
              }
            }
          } catch {
            // Non-blocking cleanup
          }
        })
      );
    }

    return {
      sentCount: Number(data?.sentCount || 0),
      failedCount: Number(data?.failedCount || 0),
      invalidTokenCount: Number(data?.invalidTokenCount || 0),
      tokensFound: Number(data?.tokensFound || 0),
      targetUserCount: Number(data?.targetUserCount ?? uniqueUids.length),
      fcmError: data?.fcmError ? String(data.fcmError) : undefined
    };
  } catch (err) {
    console.warn('[MOIN_FCM] Push delivery warning (Firestore notification preserved):', err);
    return {
      sentCount: 0,
      failedCount: 0,
      invalidTokenCount: 0,
      targetUserCount: uniqueUids.length,
      fcmError: err instanceof Error ? err.message : 'Push delivery request failed'
    };
  }
}

async function syncAnnouncementToNotifications(
  annId: string,
  params: {
    title: string;
    message: string;
    type: AnnouncementType;
    priority: Announcement['priority'];
    target: AnnouncementTarget;
    targetUserId?: string;
    targetTournamentId?: string;
    isPublished: boolean;
    isActive: boolean;
    expiresAtTimestamp: Timestamp | null;
    createdBy: string;
  }
): Promise<{ deliveredCount: number; targetUserIds: string[]; targetScreen: string; targetId: string }> {
  const existingNotifSnap = await getDocs(
    query(collection(db, 'notifications'), where('announcementId', '==', annId))
  ).catch(() => null);

  const ops: Array<{ type: 'set'; ref: ReturnType<typeof doc>; data: Record<string, any> } | { type: 'delete'; ref: ReturnType<typeof doc> }> = [];
  const existingIds = new Set<string>();
  if (existingNotifSnap) {
    existingNotifSnap.docs.forEach(d => existingIds.add(d.id));
  }
  existingIds.add(annId);

  const targetScreen = mapTypeToTargetScreen(params.type, params.targetTournamentId);
  const targetId = params.targetTournamentId || annId;

  if (!params.isPublished || !params.isActive) {
    existingIds.forEach((docId) => {
      ops.push({ type: 'delete', ref: doc(db, 'notifications', docId) });
    });
    if (ops.length > 0) {
      await commitWriteOpsInChunks(ops);
    }
    return { deliveredCount: 0, targetUserIds: [], targetScreen, targetId };
  }

  const baseNotifPayload: Record<string, any> = {
    announcementId: annId,
    title: params.title,
    message: params.message,
    type: params.type,
    priority: params.priority,
    target: params.target,
    isPublished: true,
    isActive: true,
    status: 'published',
    read: false,
    isRead: false,
    targetScreen,
    targetId,
    expiresAt: params.expiresAtTimestamp,
    createdBy: params.createdBy,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    publishedAt: serverTimestamp()
  };

  const targetDocIds = new Set<string>();
  const targetUserIds: string[] = [];

  if (params.target === 'all') {
    // 1. Global broadcast document in `notifications`
    targetDocIds.add(annId);
    ops.push({
      type: 'set',
      ref: doc(db, 'notifications', annId),
      data: {
        ...baseNotifPayload,
        id: annId,
        target: 'all'
      }
    });

    // 2. Per-user delivery documents so User App queries filtering by `userId == uid` also receive it
    const usersSnap = await getDocs(collection(db, 'users')).catch(() => null);
    if (usersSnap) {
      usersSnap.docs.forEach((uDoc) => {
        const uData = uDoc.data();
        const uid = String(uData?.uid || uDoc.id || '').trim();
        if (!uid) return;
        const statusStr = String(uData?.status || 'active').toLowerCase();
        if (statusStr !== 'banned' && statusStr !== 'deleted') {
          targetUserIds.push(uid);
        }
        const userNotifId = `${annId}_${uid}`;
        targetDocIds.add(userNotifId);
        ops.push({
          type: 'set',
          ref: doc(db, 'notifications', userNotifId),
          data: {
            ...baseNotifPayload,
            id: userNotifId,
            userId: uid
          }
        });
      });
    }
  } else if (params.target === 'specific_user') {
    const uid = String(params.targetUserId || '').trim();
    if (!uid) {
      throw new Error('Target User ID is required when targeting a specific user.');
    }
    targetUserIds.push(uid);
    const userNotifId = `${annId}_${uid}`;
    targetDocIds.add(userNotifId);
    ops.push({
      type: 'set',
      ref: doc(db, 'notifications', userNotifId),
      data: {
        ...baseNotifPayload,
        id: userNotifId,
        userId: uid
      }
    });
  } else if (params.target === 'match_players') {
    const tId = String(params.targetTournamentId || '').trim();
    if (!tId) {
      throw new Error('Target Tournament / Match is required when targeting match players.');
    }
    const participants = await fetchJoinedUsersForTournament(tId);
    const uniqueUids = Array.from(
      new Set(participants.map(p => String(p.userId || '').trim()).filter(Boolean))
    );
    uniqueUids.forEach((uid) => {
      targetUserIds.push(uid);
      const userNotifId = `${annId}_${uid}`;
      targetDocIds.add(userNotifId);
      ops.push({
        type: 'set',
        ref: doc(db, 'notifications', userNotifId),
        data: {
          ...baseNotifPayload,
          id: userNotifId,
          userId: uid,
          targetTournamentId: tId,
          tournamentId: tId,
          eventId: tId
        }
      });
    });
  }

  // Delete any stale mirrored docs from a previous target configuration
  existingIds.forEach((oldId) => {
    if (!targetDocIds.has(oldId)) {
      ops.push({ type: 'delete', ref: doc(db, 'notifications', oldId) });
    }
  });

  if (ops.length > 0) {
    await commitWriteOpsInChunks(ops);
  }
  return {
    deliveredCount: targetDocIds.size,
    targetUserIds: Array.from(new Set(targetUserIds)),
    targetScreen,
    targetId
  };
}

export interface CreateAnnouncementInput {
  title: string;
  message: string;
  type: AnnouncementType;
  priority: 'normal' | 'high' | 'urgent';
  target?: AnnouncementTarget;
  targetUserId?: string;
  targetUserName?: string;
  targetTournamentId?: string;
  targetTournamentName?: string;
  status?: 'draft' | 'published' | 'archived';
  isPublished?: boolean;
  isActive?: boolean;
  expiresAt?: string | null;
}

export async function createAnnouncement(
  announcement: CreateAnnouncementInput
): Promise<{ id: string; deliveredCount: number; fcmResult?: FcmPushDeliverySummary }> {
  const path = 'announcements';
  const id = 'ann_' + Date.now();
  const currentUser = auth.currentUser;
  const createdBy = currentUser?.email || 'admin';

  const isPublished =
    announcement.isPublished !== undefined
      ? Boolean(announcement.isPublished)
      : announcement.status !== 'draft';
  const isActive =
    announcement.isActive !== undefined
      ? Boolean(announcement.isActive)
      : isPublished;
  const target: AnnouncementTarget = announcement.target || 'all';
  const expiresAtDate = announcement.expiresAt ? new Date(announcement.expiresAt) : null;
  const expiresAtTimestamp =
    expiresAtDate && !Number.isNaN(expiresAtDate.getTime())
      ? Timestamp.fromDate(expiresAtDate)
      : null;

  if (target === 'specific_user' && !announcement.targetUserId?.trim()) {
    throw new Error('Please select or enter a Target User ID.');
  }
  if (target === 'match_players' && !announcement.targetTournamentId?.trim()) {
    throw new Error('Please select a Target Match / Tournament.');
  }

  const targetScreen = mapTypeToTargetScreen(
    announcement.type || 'general',
    announcement.targetTournamentId?.trim()
  );

  const firestoreDoc: Record<string, any> = {
    id,
    announcementId: id,
    title: announcement.title.trim(),
    message: announcement.message.trim(),
    type: announcement.type || 'general',
    target,
    targetScreen,
    targetId: announcement.targetTournamentId?.trim() || id,
    priority: announcement.priority || 'normal',
    status: isPublished ? 'published' : 'draft',
    isPublished,
    isActive,
    expiresAt: expiresAtTimestamp,
    createdBy,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    publishedAt: isPublished ? serverTimestamp() : null
  };

  if (target === 'specific_user' && announcement.targetUserId) {
    firestoreDoc.targetUserId = announcement.targetUserId.trim();
    if (announcement.targetUserName) firestoreDoc.targetUserName = announcement.targetUserName;
  }
  if (target === 'match_players' && announcement.targetTournamentId) {
    firestoreDoc.targetTournamentId = announcement.targetTournamentId.trim();
    firestoreDoc.tournamentId = announcement.targetTournamentId.trim();
    firestoreDoc.eventId = announcement.targetTournamentId.trim();
    if (announcement.targetTournamentName) firestoreDoc.targetTournamentName = announcement.targetTournamentName;
  }

  try {
    await setDoc(doc(db, path, id), firestoreDoc);
    const syncRes = await syncAnnouncementToNotifications(id, {
      title: firestoreDoc.title,
      message: firestoreDoc.message,
      type: firestoreDoc.type,
      priority: firestoreDoc.priority,
      target,
      targetUserId: firestoreDoc.targetUserId,
      targetTournamentId: firestoreDoc.targetTournamentId,
      isPublished,
      isActive,
      expiresAtTimestamp,
      createdBy
    });

    let fcmResult: FcmPushDeliverySummary | undefined;
    if (isPublished && isActive && syncRes.targetUserIds.length > 0) {
      fcmResult = await sendFcmPushForTargetUsers({
        userIds: syncRes.targetUserIds,
        userId: target === 'specific_user' ? firestoreDoc.targetUserId || syncRes.targetUserIds[0] : 'all',
        title: firestoreDoc.title,
        message: firestoreDoc.message,
        type: firestoreDoc.type,
        targetScreen: syncRes.targetScreen,
        targetId: syncRes.targetId,
        tournamentId: firestoreDoc.targetTournamentId,
        eventId: firestoreDoc.targetTournamentId,
        notificationId: id,
        priority: firestoreDoc.priority
      });
    }

    await logAdminAction(
      'CREATE_ANNOUNCEMENT',
      'announcements',
      id,
      `Created ${target} broadcast: ${firestoreDoc.title} (Firestore records: ${syncRes.deliveredCount}, FCM sent: ${fcmResult?.sentCount ?? 0}, failed: ${fcmResult?.failedCount ?? 0})`
    );
    return { id, deliveredCount: syncRes.deliveredCount, fcmResult };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${path}/${id}`);
    throw error;
  }
}

export interface SendInactiveWinBackInput {
  userIds: string[];
  title: string;
  message: string;
  reasonKey: string;
  reasonLabel: string;
  priority?: 'normal' | 'high' | 'urgent';
  targetScreen?: string;
}

export async function sendInactiveWinBackNotification(
  params: SendInactiveWinBackInput
): Promise<{
  id: string;
  totalTargets: number;
  firestoreCreated: number;
  fcmResult: FcmPushDeliverySummary;
}> {
  const currentUser = requireAuthenticatedAdmin('sending 30-day comeback notifications');
  const uniqueUids = Array.from(
    new Set((params.userIds || []).map((u) => String(u || '').trim()).filter(Boolean))
  );

  if (uniqueUids.length === 0) {
    throw new Error('Please select at least one 30-day inactive user to notify.');
  }
  const cleanTitle = (params.title || '').trim();
  const cleanMessage = (params.message || '').trim();
  if (!cleanTitle || !cleanMessage) {
    throw new Error('Notification title and message are required.');
  }

  const id = 'winback_' + Date.now();
  const createdBy = currentUser?.email || 'admin';
  const priority = params.priority || 'high';
  const targetScreen = params.targetScreen || 'HOME';

  const announcementDoc: Record<string, any> = {
    id,
    announcementId: id,
    title: cleanTitle,
    message: cleanMessage,
    type: 'general',
    target: 'specific_user',
    audienceTag: 'inactive_30d',
    winBackReasonKey: params.reasonKey,
    winBackReasonLabel: params.reasonLabel,
    targetUserIds: uniqueUids,
    targetCount: uniqueUids.length,
    targetScreen,
    targetId: id,
    priority,
    status: 'published',
    isPublished: true,
    isActive: true,
    expiresAt: null,
    createdBy,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    publishedAt: serverTimestamp()
  };

  try {
    await setDoc(doc(db, 'announcements', id), announcementDoc);

    const ops: Array<{ type: 'set'; ref: ReturnType<typeof doc>; data: Record<string, any> }> =
      uniqueUids.map((uid) => {
        const userNotifId = `${id}_${uid}`;
        return {
          type: 'set',
          ref: doc(db, 'notifications', userNotifId),
          data: {
            id: userNotifId,
            announcementId: id,
            userId: uid,
            title: cleanTitle,
            message: cleanMessage,
            type: 'general',
            audienceTag: 'inactive_30d',
            winBackReasonKey: params.reasonKey,
            winBackReasonLabel: params.reasonLabel,
            priority,
            target: 'specific_user',
            isPublished: true,
            isActive: true,
            status: 'published',
            read: false,
            isRead: false,
            targetScreen,
            targetId: id,
            expiresAt: null,
            createdBy,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
            publishedAt: serverTimestamp()
          }
        };
      });

    if (ops.length > 0) {
      await commitWriteOpsInChunks(ops);
    }

    const fcmResult = await sendFcmPushForTargetUsers({
      userIds: uniqueUids,
      title: cleanTitle,
      message: cleanMessage,
      type: 'GENERAL',
      targetScreen,
      targetId: id,
      notificationId: id,
      priority
    });

    await logAdminAction(
      'SEND_30D_WINBACK_NOTIFICATION',
      'announcements',
      id,
      `Sent 30-day comeback notification (${params.reasonLabel}) to ${uniqueUids.length} inactive users — Firestore: ${ops.length}, FCM sent: ${fcmResult.sentCount}, failed: ${fcmResult.failedCount}`
    );

    return {
      id,
      totalTargets: uniqueUids.length,
      firestoreCreated: ops.length,
      fcmResult
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `announcements/${id}`);
    throw error;
  }
}

export async function updateAnnouncement(
  id: string,
  updates: CreateAnnouncementInput
): Promise<{ id: string; deliveredCount: number; fcmResult?: FcmPushDeliverySummary }> {
  const path = 'announcements';
  const docRef = doc(db, path, id);
  const currentUser = auth.currentUser;
  const updatedBy = currentUser?.email || 'admin';

  try {
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      throw new Error('Announcement not found.');
    }
    const prev = snap.data() as Record<string, any>;

    const isPublished =
      updates.isPublished !== undefined
        ? Boolean(updates.isPublished)
        : updates.status !== 'draft';
    const isActive =
      updates.isActive !== undefined
        ? Boolean(updates.isActive)
        : isPublished;
    const target: AnnouncementTarget = updates.target || prev.target || 'all';
    const expiresAtDate = updates.expiresAt ? new Date(updates.expiresAt) : null;
    const expiresAtTimestamp =
      expiresAtDate && !Number.isNaN(expiresAtDate.getTime())
        ? Timestamp.fromDate(expiresAtDate)
        : null;

    if (target === 'specific_user' && !updates.targetUserId?.trim()) {
      throw new Error('Please select or enter a Target User ID.');
    }
    if (target === 'match_players' && !updates.targetTournamentId?.trim()) {
      throw new Error('Please select a Target Match / Tournament.');
    }

    const targetScreen = mapTypeToTargetScreen(
      updates.type || 'general',
      updates.targetTournamentId?.trim()
    );

    const payload: Record<string, any> = {
      title: updates.title.trim(),
      message: updates.message.trim(),
      type: updates.type || 'general',
      target,
      targetScreen,
      targetId: target === 'match_players' ? updates.targetTournamentId?.trim() || id : id,
      targetUserId: target === 'specific_user' ? updates.targetUserId?.trim() || null : null,
      targetUserName: target === 'specific_user' ? updates.targetUserName || null : null,
      targetTournamentId: target === 'match_players' ? updates.targetTournamentId?.trim() || null : null,
      targetTournamentName: target === 'match_players' ? updates.targetTournamentName || null : null,
      priority: updates.priority || 'normal',
      status: isPublished ? 'published' : 'draft',
      isPublished,
      isActive,
      expiresAt: expiresAtTimestamp,
      updatedAt: serverTimestamp(),
      publishedAt: isPublished ? (prev.publishedAt || serverTimestamp()) : null
    };

    await updateDoc(docRef, payload);
    const syncRes = await syncAnnouncementToNotifications(id, {
      title: payload.title,
      message: payload.message,
      type: payload.type,
      priority: payload.priority,
      target,
      targetUserId: payload.targetUserId || undefined,
      targetTournamentId: payload.targetTournamentId || undefined,
      isPublished,
      isActive,
      expiresAtTimestamp,
      createdBy: prev.createdBy || updatedBy
    });

    let fcmResult: FcmPushDeliverySummary | undefined;
    if (isPublished && isActive && syncRes.targetUserIds.length > 0) {
      fcmResult = await sendFcmPushForTargetUsers({
        userIds: syncRes.targetUserIds,
        userId: target === 'specific_user' ? payload.targetUserId || syncRes.targetUserIds[0] : 'all',
        title: payload.title,
        message: payload.message,
        type: payload.type,
        targetScreen: syncRes.targetScreen,
        targetId: syncRes.targetId,
        tournamentId: payload.targetTournamentId || undefined,
        eventId: payload.targetTournamentId || undefined,
        notificationId: id,
        priority: payload.priority
      });
    }

    await logAdminAction(
      'UPDATE_ANNOUNCEMENT',
      'announcements',
      id,
      `Updated broadcast "${payload.title}" (${isPublished ? 'published' : 'draft'}, Firestore records: ${syncRes.deliveredCount}, FCM sent: ${fcmResult?.sentCount ?? 0})`
    );
    return { id, deliveredCount: syncRes.deliveredCount, fcmResult };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${path}/${id}`);
    throw error;
  }
}

export async function toggleAnnouncementPublish(
  id: string,
  shouldPublish: boolean
): Promise<{ id: string; deliveredCount: number; fcmResult?: FcmPushDeliverySummary }> {
  const path = 'announcements';
  const docRef = doc(db, path, id);
  try {
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      throw new Error('Announcement not found.');
    }
    const prev = snap.data() as Record<string, any>;
    const normalized = normalizeAnnouncementDoc(id, prev);
    const expiresAtDate = normalized.expiresAt ? new Date(normalized.expiresAt) : null;
    const expiresAtTimestamp =
      expiresAtDate && !Number.isNaN(expiresAtDate.getTime())
        ? Timestamp.fromDate(expiresAtDate)
        : null;

    await updateDoc(docRef, {
      status: shouldPublish ? 'published' : 'draft',
      isPublished: shouldPublish,
      isActive: shouldPublish,
      updatedAt: serverTimestamp(),
      publishedAt: shouldPublish ? serverTimestamp() : null
    });

    const syncRes = await syncAnnouncementToNotifications(id, {
      title: normalized.title,
      message: normalized.message,
      type: normalized.type,
      priority: normalized.priority,
      target: normalized.target || 'all',
      targetUserId: normalized.targetUserId,
      targetTournamentId: normalized.targetTournamentId,
      isPublished: shouldPublish,
      isActive: shouldPublish,
      expiresAtTimestamp,
      createdBy: normalized.createdBy
    });

    let fcmResult: FcmPushDeliverySummary | undefined;
    if (shouldPublish && syncRes.targetUserIds.length > 0) {
      fcmResult = await sendFcmPushForTargetUsers({
        userIds: syncRes.targetUserIds,
        userId: normalized.target === 'specific_user' ? normalized.targetUserId || syncRes.targetUserIds[0] : 'all',
        title: normalized.title,
        message: normalized.message,
        type: normalized.type,
        targetScreen: syncRes.targetScreen,
        targetId: syncRes.targetId,
        tournamentId: normalized.targetTournamentId,
        eventId: normalized.targetTournamentId,
        notificationId: id,
        priority: normalized.priority
      });
    }

    await logAdminAction(
      shouldPublish ? 'PUBLISH_ANNOUNCEMENT' : 'DEACTIVATE_ANNOUNCEMENT',
      'announcements',
      id,
      `${shouldPublish ? 'Published' : 'Deactivated'} broadcast: ${normalized.title} (Firestore records: ${syncRes.deliveredCount}, FCM sent: ${fcmResult?.sentCount ?? 0})`
    );

    return { id, deliveredCount: syncRes.deliveredCount, fcmResult };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${path}/${id}`);
    throw error;
  }
}

export async function deleteAnnouncement(id: string): Promise<void> {
  const path = 'announcements';
  const docRef = doc(db, path, id);
  try {
    const snap = await getDoc(docRef);
    const prev = snap.exists() ? snap.data() : {};
    await deleteDoc(docRef);

    // Also remove any mirrored broadcast notifications
    const notifSnap = await getDocs(
      query(collection(db, 'notifications'), where('announcementId', '==', id))
    ).catch(() => null);
    const ops: Array<{ type: 'delete'; ref: ReturnType<typeof doc> }> = [];
    const seen = new Set<string>([id]);
    if (notifSnap) {
      notifSnap.docs.forEach(d => seen.add(d.id));
    }
    seen.forEach((docId) => {
      ops.push({ type: 'delete', ref: doc(db, 'notifications', docId) });
    });
    if (ops.length > 0) {
      await commitWriteOpsInChunks(ops);
    }

    await logAdminAction(
      'DELETE_ANNOUNCEMENT',
      'announcements',
      id,
      `Deleted broadcast: ${(prev as any).title || id}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${path}/${id}`);
    throw error;
  }
}

// ----------------- APP SETTINGS -----------------
export async function fetchAppSettings(forceServer: boolean = false): Promise<AppSettings> {
  const path = 'appSettings';
  const defaultSettings: AppSettings = {
    appName: 'MOIN BATTLE',
    logoUrl: '',
    primaryColor: '#00e676',
    secondaryColor: '#8b5cf6',
    minDeposit: 50,
    minWithdrawal: 100,
    referralBonus: 0,
    supportEmail: 'moinbattlehelp@gmail.com',
    supportTelegram: 'https://t.me/moinbattle',
    supportInstagram: 'https://instagram.com/moinbattle',
    appVersion: '2.4.0',
    maintenanceMode: false,
    updatedBy: 'system',
    updatedAt: new Date().toISOString()
  };

  const reader = forceServer ? getDocFromServer : getDoc;

  try {
    const [configSnap, globalSnap] = await Promise.all([
      reader(doc(db, path, 'config')).catch(() => null),
      reader(doc(db, path, 'global')).catch(() => null)
    ]);

    const configData = (configSnap?.exists() ? configSnap.data() : {}) as Record<string, any>;
    const globalData = (globalSnap?.exists() ? globalSnap.data() : {}) as Record<string, any>;
    const merged: Record<string, any> = { ...globalData, ...configData };

    // Prefer the most recently updated minDeposit between appSettings/global (synced by Manual UPI) and appSettings/config
    const configUpdatedMs = Date.parse(String(configData.updatedAt || '')) || 0;
    const globalUpdatedMs = Date.parse(String(globalData.updatedAt || '')) || 0;
    const resolvedMinDeposit =
      globalUpdatedMs >= configUpdatedMs && typeof globalData.minDeposit === 'number' && globalData.minDeposit > 0
        ? globalData.minDeposit
        : typeof configData.minDeposit === 'number' && configData.minDeposit > 0
        ? configData.minDeposit
        : typeof globalData.minDeposit === 'number' && globalData.minDeposit > 0
        ? globalData.minDeposit
        : defaultSettings.minDeposit;

    const resolvedMinWithdrawal =
      typeof merged.minWithdrawal === 'number' && !Number.isNaN(merged.minWithdrawal)
        ? merged.minWithdrawal
        : defaultSettings.minWithdrawal;

    const resolvedReferralBonus =
      typeof merged.referralBonus === 'number' && !Number.isNaN(merged.referralBonus)
        ? merged.referralBonus
        : typeof merged.referralReward === 'number' && !Number.isNaN(merged.referralReward)
        ? merged.referralReward
        : defaultSettings.referralBonus;

    return {
      ...defaultSettings,
      ...merged,
      appName: String(merged.appName ?? defaultSettings.appName),
      logoUrl: String(merged.logoUrl ?? defaultSettings.logoUrl),
      primaryColor: String(merged.primaryColor ?? defaultSettings.primaryColor),
      secondaryColor: String(merged.secondaryColor ?? defaultSettings.secondaryColor),
      minDeposit: Math.trunc(resolvedMinDeposit),
      minWithdrawal: Math.trunc(resolvedMinWithdrawal),
      referralBonus: Math.trunc(Math.max(0, resolvedReferralBonus || 0)),
      appVersion: String(merged.appVersion ?? defaultSettings.appVersion),
      maintenanceMode: Boolean(merged.maintenanceMode),
      supportEmail: String(merged.supportEmail ?? defaultSettings.supportEmail),
      supportTelegram: String(merged.supportTelegram ?? defaultSettings.supportTelegram),
      supportInstagram: String(merged.supportInstagram ?? defaultSettings.supportInstagram),
      updatedBy: String(merged.updatedBy ?? defaultSettings.updatedBy),
      updatedAt: parseFirestoreTimestamp(merged.updatedAt)
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `${path}/config`);
    throw error;
  }
}

export async function saveAppSettings(settings: Partial<AppSettings>): Promise<AppSettings> {
  const path = 'appSettings';
  const currentUser = requireAuthenticatedAdmin('updating app settings');
  const nowIso = new Date().toISOString();

  const minDeposit = Math.trunc(Number(settings.minDeposit));
  const minWithdrawal = Math.trunc(Number(settings.minWithdrawal));
  const referralBonus = Math.trunc(Number(settings.referralBonus ?? 0));

  if (!Number.isFinite(minDeposit) || minDeposit < 1) {
    throw new Error('Minimum Deposit must be a positive whole number (at least ₹1).');
  }
  if (!Number.isFinite(minWithdrawal) || minWithdrawal < 1) {
    throw new Error('Minimum Withdrawal must be a positive whole number (at least ₹1).');
  }
  if (!Number.isFinite(referralBonus) || referralBonus < 0) {
    throw new Error('Referral Reward must be ₹0 or a positive whole number.');
  }

  try {
    const cleanPayload: Record<string, any> = {
      appName: String(settings.appName || 'MOIN BATTLE').trim(),
      logoUrl: String(settings.logoUrl || '').trim(),
      primaryColor: String(settings.primaryColor || '#00e676').trim(),
      secondaryColor: String(settings.secondaryColor || '#8b5cf6').trim(),
      minDeposit,
      minWithdrawal,
      referralBonus,
      referralReward: referralBonus,
      appVersion: String(settings.appVersion || '2.4.0').trim(),
      maintenanceMode: Boolean(settings.maintenanceMode),
      supportEmail: String(settings.supportEmail || '').trim(),
      supportTelegram: String(settings.supportTelegram || '').trim(),
      supportInstagram: String(settings.supportInstagram || '').trim(),
      updatedBy: currentUser?.email || 'admin',
      updatedAt: nowIso
    };

    // Keep appSettings/global maxDeposit >= minDeposit so Firestore rule validation passes on merge
    const globalRef = doc(db, path, 'global');
    const existingGlobalSnap = await getDoc(globalRef).catch(() => null);
    const existingGlobalData = existingGlobalSnap?.exists() ? existingGlobalSnap.data() || {} : {};
    const existingGlobalMax = Number(existingGlobalData.maxDeposit);
    const globalPayload: Record<string, any> = {
      ...cleanPayload,
      ...(Number.isFinite(existingGlobalMax) && existingGlobalMax < minDeposit
        ? { maxDeposit: Math.max(minDeposit, 10000) }
        : {})
    };

    // Write consistently to both appSettings/config and appSettings/global (preserving gateway fields via merge)
    await setDoc(doc(db, path, 'config'), cleanPayload, { merge: true });
    try {
      await setDoc(globalRef, globalPayload, { merge: true });
    } catch (globalErr) {
      handleFirestoreError(globalErr, OperationType.WRITE, `${path}/global`);
    }

    // Also keep paymentSettings/manualUpi.minDeposit synchronized if existing maxDeposit allows it
    try {
      const upiRef = doc(db, 'paymentSettings', 'manualUpi');
      const upiSnap = await getDoc(upiRef);
      if (upiSnap.exists()) {
        const upiData = upiSnap.data() || {};
        const maxDeposit = Math.trunc(Number(upiData.maxDeposit ?? upiData.maxDepositAmount ?? 10000));
        if (minDeposit <= maxDeposit) {
          await setDoc(upiRef, {
            minDeposit,
            minDepositAmount: minDeposit,
            updatedAt: nowIso,
            updatedBy: currentUser?.email || 'admin'
          }, { merge: true });
        }
      }
    } catch {
      // Non-fatal if paymentSettings/manualUpi doesn't exist yet
    }

    await logAdminAction(
      'UPDATE_APP_SETTINGS',
      'appSettings',
      'config',
      `Global platform configuration updated (Min Deposit: ₹${minDeposit}, Min Withdrawal: ₹${minWithdrawal}, Referral Bonus: ₹${referralBonus}, Maintenance: ${cleanPayload.maintenanceMode ? 'ON' : 'OFF'})`
    );

    return await fetchAppSettings(true);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${path}/config`);
    throw error;
  }
}

// ----------------- SUPPORT TICKETS & REAL-TIME CHAT -----------------
const SUPPORT_TICKET_COLLECTIONS = ['supportTickets', 'support_tickets', 'tickets', 'helpdesk'] as const;

function parseSupportTimestampIso(val: any, fallbackIso: string): string {
  if (!val) return fallbackIso;
  if (typeof val === 'string') {
    const ms = Date.parse(val);
    return Number.isNaN(ms) ? fallbackIso : new Date(ms).toISOString();
  }
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return new Date(val > 1e11 ? val : val * 1000).toISOString();
  }
  if (typeof val?.toDate === 'function') {
    return val.toDate().toISOString();
  }
  if (typeof val?.seconds === 'number') {
    return new Date(val.seconds * 1000).toISOString();
  }
  return fallbackIso;
}

function normalizeSupportStatus(rawStatus: unknown): SupportTicket['status'] {
  const s = String(rawStatus || 'open').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (s === 'closed' || s === 'close') return 'closed';
  if (s === 'resolved' || s === 'completed') return 'resolved';
  if (s === 'in_progress' || s === 'inprogress' || s === 'processing' || s === 'pending_user') return 'in_progress';
  return 'open';
}

function normalizeSupportReplyItem(raw: Record<string, any>, fallbackId: string): SupportTicketReply {
  const senderRaw = String(raw.sender || raw.senderRole || raw.role || raw.authorType || 'user').toLowerCase();
  const sender: 'user' | 'admin' =
    senderRaw === 'admin' || senderRaw === 'staff' || senderRaw === 'support' ? 'admin' : 'user';
  const nowIso = new Date().toISOString();
  return {
    id: String(raw.id || fallbackId),
    sender,
    senderUid: raw.senderUid || raw.senderId || raw.userId || raw.uid || undefined,
    senderName: String(
      raw.senderName || raw.authorName || raw.name || (sender === 'admin' ? 'Admin Staff' : 'Player')
    ).trim(),
    message: String(raw.message || raw.text || raw.body || raw.content || '').trim(),
    timestamp: parseSupportTimestampIso(raw.timestamp || raw.createdAt || raw.sentAt, nowIso),
    isInternal: Boolean(raw.isInternal)
  };
}

function normalizeSupportTicketDoc(
  id: string,
  data: Record<string, any>,
  sourceCollection: string = 'supportTickets'
): SupportTicket {
  const nowIso = new Date().toISOString();
  const createdAt = parseSupportTimestampIso(data.createdAt || data.created_at || data.timestamp, nowIso);
  const updatedAt = parseSupportTimestampIso(data.updatedAt || data.updated_at || data.lastMessageAt, createdAt);
  const rawReplies = Array.isArray(data.replies)
    ? data.replies
    : Array.isArray(data.messages)
    ? data.messages
    : [];
  const replies = rawReplies
    .filter((r: any) => r && typeof r === 'object')
    .map((r: any, idx: number) => normalizeSupportReplyItem(r, `${id}_rep_${idx}`))
    .filter((r: SupportTicketReply) => r.message.length > 0);

  const lastReply = replies.length > 0 ? replies[replies.length - 1] : null;
  const lastSender: 'user' | 'admin' =
    data.lastSender === 'admin' || data.lastSender === 'user'
      ? data.lastSender
      : lastReply
      ? lastReply.sender
      : 'user';

  return {
    id,
    ticketId: String(data.ticketId || data.ticket_id || id),
    sourceCollection,
    userId: String(data.userId || data.uid || data.user_id || data.playerUid || data.playerId || '').trim(),
    userEmail: String(data.userEmail || data.email || data.user_email || '').trim(),
    userName: (data.userName || data.user_name || data.name || data.fullName || data.playerName || data.displayName || '').trim() || undefined,
    freeFireName: (data.freeFireName || data.ffName || data.ign || '').trim() || undefined,
    freeFireUid: (data.freeFireUid || data.ffUid || '').trim() || undefined,
    subject: String(data.subject || data.title || data.topic || 'Support Inquiry').trim(),
    category: (data.category || data.issueType || 'Other') as SupportTicket['category'],
    message: String(data.message || data.description || data.issue || data.details || '').trim(),
    status: normalizeSupportStatus(data.status),
    replies,
    adminReply: data.adminReply || data.admin_reply || undefined,
    repliedAt: data.repliedAt ? parseSupportTimestampIso(data.repliedAt, updatedAt) : undefined,
    repliedBy: data.repliedBy || undefined,
    closedAt: data.closedAt ? parseSupportTimestampIso(data.closedAt, updatedAt) : undefined,
    closedBy: data.closedBy || undefined,
    lastMessageAt: lastReply ? lastReply.timestamp : updatedAt,
    lastSender,
    unreadByAdmin: data.unreadByAdmin === true || (normalizeSupportStatus(data.status) !== 'closed' && lastSender === 'user' && !data.adminReadAt),
    createdAt,
    updatedAt,
  };
}

export async function fetchSupportTickets(): Promise<SupportTicket[]> {
  const byId = new Map<string, SupportTicket>();
  let primaryErr: unknown = null;
  for (const colName of SUPPORT_TICKET_COLLECTIONS) {
    try {
      const snap = await getDocs(collection(db, colName));
      snap.docs.forEach((d) => {
        if (!byId.has(d.id)) {
          byId.set(d.id, normalizeSupportTicketDoc(d.id, d.data(), colName));
        }
      });
    } catch (error) {
      if (colName === 'supportTickets') primaryErr = error;
    }
  }
  if (byId.size === 0 && primaryErr && !isFirestorePermissionError(primaryErr)) {
    handleFirestoreError(primaryErr, OperationType.LIST, 'supportTickets');
  }
  return Array.from(byId.values()).sort(
    (a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime()
  );
}

export function subscribeToSupportTickets(
  onUpdate: (tickets: SupportTicket[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const buckets = new Map<string, SupportTicket[]>();

  const emitMerged = () => {
    const byId = new Map<string, SupportTicket>();
    for (const colName of SUPPORT_TICKET_COLLECTIONS) {
      const items = buckets.get(colName) || [];
      for (const item of items) {
        if (!byId.has(item.id)) {
          byId.set(item.id, item);
        }
      }
    }
    const merged = Array.from(byId.values()).sort(
      (a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime()
    );
    onUpdate(merged);
  };

  const unsubs = SUPPORT_TICKET_COLLECTIONS.map((colName) =>
    onSnapshot(
      collection(db, colName),
      (snap) => {
        buckets.set(
          colName,
          snap.docs.map((d) => normalizeSupportTicketDoc(d.id, d.data(), colName))
        );
        emitMerged();
      },
      (err) => {
        console.warn(`Real-time ${colName} sync error:`, err);
        if (colName === 'supportTickets' && onError) onError(err);
      }
    )
  );

  return () => {
    unsubs.forEach((u) => {
      try {
        u();
      } catch {
        // ignore
      }
    });
  };
}

/**
 * Real-time chat stream for an individual support ticket.
 * Merges BOTH the parent ticket's `replies` array AND its `messages` subcollection
 * so messages from Android User App (whether written to `messages` or `replies`) appear immediately.
 */
export function subscribeToSupportTicketMessages(
  ticket: Pick<SupportTicket, 'id' | 'sourceCollection'>,
  onUpdate: (messages: SupportTicketReply[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const colName = ticket.sourceCollection || 'supportTickets';
  let docReplies: SupportTicketReply[] = [];
  let subcolMessages: SupportTicketReply[] = [];

  const emitMerged = () => {
    const dedup = new Map<string, SupportTicketReply>();
    for (const msg of [...docReplies, ...subcolMessages]) {
      if (!msg.message) continue;
      // Deduplicate mirrored messages by ID or (sender + exact message + close timestamp)
      const contentSig = `${msg.sender}:${msg.message}:${msg.timestamp.slice(0, 16)}`;
      if (!dedup.has(msg.id) && !Array.from(dedup.values()).some((m) => `${m.sender}:${m.message}:${m.timestamp.slice(0, 16)}` === contentSig)) {
        dedup.set(msg.id, msg);
      }
    }
    const sorted = Array.from(dedup.values()).sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
    onUpdate(sorted);
  };

  const unsubDoc = onSnapshot(
    doc(db, colName, ticket.id),
    (snap) => {
      if (snap.exists()) {
        const normalized = normalizeSupportTicketDoc(snap.id, snap.data() as Record<string, any>, colName);
        docReplies = normalized.replies || [];
        emitMerged();
      }
    },
    (err) => {
      if (onError) onError(err);
    }
  );

  const unsubMessages = onSnapshot(
    collection(db, colName, ticket.id, 'messages'),
    (snap) => {
      subcolMessages = snap.docs
        .map((d) => normalizeSupportReplyItem(d.data() as Record<string, any>, d.id))
        .filter((m) => m.message.length > 0);
      emitMerged();
    },
    () => {
      // Non-fatal if subcollection is empty/unused
    }
  );

  return () => {
    unsubDoc();
    unsubMessages();
  };
}

async function resolveSupportTicketRef(ticketId: string, preferredCol?: string) {
  const ordered = preferredCol
    ? [preferredCol, ...SUPPORT_TICKET_COLLECTIONS.filter((c) => c !== preferredCol)]
    : [...SUPPORT_TICKET_COLLECTIONS];
  for (const colName of ordered) {
    const ref = doc(db, colName, ticketId);
    const snap = await getDoc(ref).catch(() => null);
    if (snap && snap.exists()) {
      return { colName, ref, snap };
    }
  }
  return null;
}

export async function createSupportTicket(params: {
  userId: string;
  userEmail: string;
  userName?: string;
  subject: string;
  category: SupportTicket['category'];
  message: string;
}): Promise<string> {
  const currentUser = requireAuthenticatedAdmin('creating support ticket');
  const path = 'supportTickets';
  const ticketId = `TKT_${Date.now()}_${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
  const now = new Date().toISOString();
  const trimmedUserName = params.userName?.trim();
  const payload: SupportTicket = {
    id: ticketId,
    ticketId,
    userId: params.userId.trim(),
    userEmail: params.userEmail.trim(),
    ...(trimmedUserName ? { userName: trimmedUserName } : {}),
    subject: params.subject.trim(),
    category: params.category || 'Other',
    message: params.message.trim(),
    status: 'open',
    replies: [],
    lastMessageAt: now,
    lastSender: 'user',
    unreadByAdmin: false,
    createdAt: now,
    updatedAt: now
  };
  try {
    await setDoc(doc(db, path, ticketId), payload);
    await logAdminAction('CREATE_SUPPORT_TICKET', path, ticketId, `Support ticket created by ${currentUser.email || 'admin'}: ${payload.subject}`);
    return ticketId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${path}/${ticketId}`);
  }
}

export async function replyToSupportTicket(
  ticketId: string,
  message: string,
  newStatus?: 'open' | 'in_progress' | 'resolved' | 'closed',
  isInternal: boolean = false,
  sourceCollection?: string
): Promise<void> {
  const currentUser = requireAuthenticatedAdmin('replying to support ticket');
  const adminName = currentUser.displayName || currentUser.email || 'Admin Staff';
  const trimmedMessage = message.trim();
  if (!trimmedMessage) throw new Error('Reply message cannot be empty.');

  const now = new Date().toISOString();
  let resolvedPath = sourceCollection || 'supportTickets';

  try {
    const resolved = await resolveSupportTicketRef(ticketId, sourceCollection);
    if (!resolved) throw new Error('Ticket not found');
    resolvedPath = resolved.colName;
    const rawTicket = resolved.snap.data() as Record<string, any>;
    const ticket = normalizeSupportTicketDoc(resolved.snap.id, rawTicket, resolvedPath);

    if (ticket.status === 'closed' && (!newStatus || newStatus === 'closed') && !isInternal) {
      throw new Error('This ticket is closed. Re-open it explicitly if you need to send a new reply.');
    }

    const existingReplies = Array.isArray(rawTicket.replies) ? rawTicket.replies : [];
    const nextStatus = newStatus || (ticket.status === 'open' ? 'in_progress' : ticket.status);
    const replyId = `rep_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    const newReply: SupportTicketReply = {
      id: replyId,
      sender: 'admin',
      senderUid: currentUser.uid,
      senderName: adminName,
      message: trimmedMessage,
      timestamp: now,
      isInternal
    };

    const updates: Record<string, unknown> = {
      replies: [...existingReplies, newReply],
      status: nextStatus,
      lastMessageAt: now,
      lastSender: 'admin',
      unreadByAdmin: false,
      adminReadAt: now,
      updatedAt: now,
      ...(nextStatus === 'closed' ? { closedAt: now, closedBy: adminName } : {}),
      ...(isInternal
        ? {}
        : {
            adminReply: trimmedMessage,
            repliedAt: now,
            repliedBy: adminName
          })
    };

    // 1. Update ticket document (preserves all previous replies)
    await updateDoc(resolved.ref, updates);

    // 2. Mirror message into subcollection `{collection}/{ticketId}/messages/{replyId}` for User App real-time chat
    if (!isInternal) {
      await setDoc(doc(db, resolvedPath, ticketId, 'messages', replyId), {
        id: replyId,
        ticketId,
        userId: ticket.userId,
        sender: 'admin',
        senderRole: 'admin',
        senderUid: currentUser.uid,
        senderName: adminName,
        message: trimmedMessage,
        text: trimmedMessage,
        timestamp: now,
        createdAt: now,
        isInternal: false
      }).catch(() => {});

      // 3. Notify User immediately in User App
      if (ticket.userId) {
        const notifId = `notif_tkt_rep_${replyId}`;
        await setDoc(doc(db, 'notifications', notifId), {
          id: notifId,
          userId: ticket.userId,
          title: 'Support Reply Received',
          message: `Admin replied to "${ticket.subject}": ${trimmedMessage.slice(0, 140)}`,
          type: 'support_reply',
          ticketId,
          isPublished: true,
          isActive: true,
          status: 'published',
          read: false,
          isRead: false,
          createdAt: now
        }).catch(() => {});
      }
    }

    await logAdminAction('REPLY_SUPPORT_TICKET', resolvedPath, ticketId, `Reply added. Status: ${nextStatus}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${resolvedPath}/${ticketId}`);
  }
}

export const replySupportTicket = replyToSupportTicket;

export async function updateSupportTicketStatus(
  ticketId: string,
  status: 'open' | 'in_progress' | 'resolved' | 'closed',
  sourceCollection?: string
): Promise<void> {
  const currentUser = requireAuthenticatedAdmin('updating support ticket status');
  const adminName = currentUser.displayName || currentUser.email || 'Admin Staff';
  const now = new Date().toISOString();
  let resolvedPath = sourceCollection || 'supportTickets';

  try {
    const resolved = await resolveSupportTicketRef(ticketId, sourceCollection);
    if (!resolved) throw new Error('Ticket not found');
    resolvedPath = resolved.colName;
    const prev = resolved.snap.data() || {};
    const ticket = normalizeSupportTicketDoc(resolved.snap.id, prev as Record<string, any>, resolvedPath);

    // Preserves entire chat history untouched; only updates status & metadata
    const updates: Record<string, unknown> = {
      status,
      unreadByAdmin: false,
      adminReadAt: now,
      updatedAt: now,
      ...(status === 'closed'
        ? {
            closedAt: now,
            closedBy: adminName,
            closedByUid: currentUser.uid
          }
        : {})
    };

    await updateDoc(resolved.ref, updates);

    if (status === 'closed' && ticket.userId) {
      const notifId = `notif_tkt_closed_${ticketId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
      await setDoc(
        doc(db, 'notifications', notifId),
        {
          id: notifId,
          userId: ticket.userId,
          title: 'Support Ticket Closed',
          message: `Your support ticket "${ticket.subject}" has been closed by Admin. Previous chat messages remain visible in your history.`,
          type: 'support_closed',
          ticketId,
          isPublished: true,
          isActive: true,
          status: 'published',
          read: false,
          isRead: false,
          createdAt: now
        },
        { merge: true }
      ).catch(() => {});
    }

    await logAdminAction('UPDATE_SUPPORT_TICKET_STATUS', resolvedPath, ticketId, `Status updated to ${status}`, prev, { status });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${resolvedPath}/${ticketId}`);
  }
}

// ----------------- ADMIN NOTIFICATIONS (15-MIN MATCH ALERTS & LIVE SUPPORT) -----------------
export function subscribeToAdminNotifications(
  onUpdate: (alerts: AdminNotificationAlert[]) => void,
  onError?: (err: unknown) => void
): () => void {
  return onSnapshot(
    collection(db, 'adminNotifications'),
    (snap) => {
      const list = snap.docs
        .map((d) => {
          const data = d.data() || {};
          return {
            id: d.id,
            type: (data.type || 'match_15min') as AdminNotificationAlert['type'],
            title: String(data.title || 'Admin Alert'),
            message: String(data.message || ''),
            tournamentId: data.tournamentId ? String(data.tournamentId) : undefined,
            tournamentName: data.tournamentName ? String(data.tournamentName) : undefined,
            scheduledStartTime: data.scheduledStartTime ? String(data.scheduledStartTime) : undefined,
            ticketId: data.ticketId ? String(data.ticketId) : undefined,
            userId: data.userId ? String(data.userId) : undefined,
            userName: data.userName ? String(data.userName) : undefined,
            read: Boolean(data.read),
            createdAt: parseSupportTimestampIso(data.createdAt, new Date().toISOString()),
            source: (data.source || 'firestore') as AdminNotificationAlert['source']
          } as AdminNotificationAlert;
        })
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      onUpdate(list);
    },
    (err) => {
      if (onError) onError(err);
    }
  );
}

export async function markAdminNotificationRead(notifId: string): Promise<void> {
  const cleanId = String(notifId || '').trim();
  if (!cleanId) return;
  const nowIso = new Date().toISOString();
  await setDoc(
    doc(db, 'adminNotifications', cleanId),
    {
      read: true,
      readAt: nowIso,
      readBy: auth.currentUser?.email || auth.currentUser?.uid || 'admin'
    },
    { merge: true }
  ).catch(() => {});
  try {
    const token = await auth.currentUser?.getIdToken();
    if (token) {
      await fetch(`/api/admin/match-alerts/${encodeURIComponent(cleanId)}/read`, {
        method: 'POST',
        credentials: 'include',
        headers: buildAdminApiHeaders(token)
      }).catch(() => {});
    }
  } catch {
    // Non-fatal
  }
}

const persistedAdminAlertIds = new Set<string>();

export async function persistAdminAlertOnce(alert: AdminNotificationAlert): Promise<void> {
  if (!alert.id || !auth.currentUser) return;
  if (persistedAdminAlertIds.has(alert.id)) return;
  const ref = doc(db, 'adminNotifications', alert.id);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      persistedAdminAlertIds.add(alert.id);
      return; // Guaranteed once per tournament/event across sessions & refreshes
    }
    await setDoc(ref, {
      ...alert,
      read: false,
      createdAt: alert.createdAt || new Date().toISOString()
    });
    persistedAdminAlertIds.add(alert.id);
  } catch {
    // Non-fatal
  }
}

// ----------------- AUDIT LOGS -----------------
export async function fetchAuditLogs(): Promise<AuditLog[]> {
  const path = 'auditLogs';
  const normalizeAuditDoc = (id: string, raw: Record<string, any>): AuditLog => ({
    ...raw,
    id: String(raw.id || id),
    adminUid: String(raw.adminUid || 'system'),
    adminEmail: String(raw.adminEmail || '—'),
    actionType: String(raw.actionType || raw.action || 'ADMIN_ACTION'),
    targetCollection: String(raw.targetCollection || raw.source || 'system'),
    targetRecordId: String(raw.targetRecordId || raw.recordId || '—'),
    reason: raw.reason ? String(raw.reason) : raw.detail ? String(raw.detail) : undefined,
    timestamp: String(raw.timestamp || raw.createdAt || new Date().toISOString())
  } as AuditLog);

  try {
    const snap = await getDocs(collection(db, path));
    const list = snap.docs.map((d) => normalizeAuditDoc(d.id, d.data() || {}));
    return list.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  } catch (error) {
    if (isFirestorePermissionError(error)) {
      try {
        const fallbackSnap = await getDoc(doc(db, 'appSettings', 'auditLogs_store')).catch(() => null);
        const rawItems = Array.isArray(fallbackSnap?.data()?.items) ? fallbackSnap!.data()!.items : [];
        const items: AuditLog[] = rawItems.map((item: any, idx: number) =>
          normalizeAuditDoc(String(item?.id || `store_${idx}`), item || {})
        );
        return items.sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());
      } catch {
        return [];
      }
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

// ----------------- INITIAL SEEDING HELPER -----------------
// Seeds realistic Free Fire tournaments, sample users, and initial platform configuration
export async function seedInitialEsportsData(): Promise<void> {
  const currentUser = auth.currentUser;
  const adminEmail = currentUser?.email || 'moinbattlehelp@gmail.com';

  // 1. Initial settings
  await saveAppSettings({
    appName: 'MOIN BATTLE',
    logoUrl: '',
    primaryColor: '#00e676',
    secondaryColor: '#8b5cf6',
    minDeposit: 50,
    minWithdrawal: 100,
    referralBonus: 20,
    supportEmail: 'support@moinbattle.com',
    supportTelegram: 'https://t.me/moinbattle',
    supportInstagram: 'https://instagram.com/moinbattle',
    appVersion: '2.4.0',
    maintenanceMode: false
  });

  // 2. Initial Tournaments
  const sampleTournaments: Omit<Tournament, 'id' | 'createdAt' | 'updatedAt'>[] = [
    {
      tournamentName: 'GRAND BERMUDA BATTLE ROYALE SQUAD #101',
      description: 'High stakes 48-slot Squad tournament on Bermuda. Top 3 teams win cash prizes + ₹25 per confirmed kill.',
      posterUrl: '',
      gameName: 'Free Fire MAX',
      tournamentType: 'Squad',
      mapName: 'Bermuda',
      matchDate: '2026-11-02',
      matchTime: '18:00',
      registrationDeadline: '2026-11-02 17:30',
      entryFee: 40,
      prizePool: 1500,
      perKillReward: 25,
      totalSlots: 48,
      registeredCount: 36,
      tournamentStatus: 'Registration Open',
      matchRules: '1. No emulators allowed. Mobile players only.\n2. No hacking, scripts, or teaming.\n3. Room ID & Password released 15 mins before match.\n4. Screen recording mandatory for proof.',
      createdBy: adminEmail
    },
    {
      tournamentName: 'PURGATORY SNIPER ELITE SOLO SHOWDOWN',
      description: 'Pure Solo showdown on Purgatory. Prove your individual gun skills and dominate the island.',
      posterUrl: '',
      gameName: 'Free Fire MAX',
      tournamentType: 'Solo',
      mapName: 'Purgatory',
      matchDate: '2026-11-01',
      matchTime: '20:30',
      registrationDeadline: '2026-11-01 20:00',
      entryFee: 20,
      prizePool: 800,
      perKillReward: 15,
      totalSlots: 48,
      registeredCount: 48,
      tournamentStatus: 'Full',
      matchRules: '1. Solo players only.\n2. Kar98k & AWM allowed.\n3. Room credentials will appear in joined tournament screen.',
      createdBy: adminEmail
    },
    {
      tournamentName: 'CLASH SQUAD 4v4 HARDCORE SHOWDOWN',
      description: 'Intense 7-round Clash Squad battle. Winner takes 80% of prize pool.',
      posterUrl: '',
      gameName: 'Free Fire MAX',
      tournamentType: 'Clash Squad',
      mapName: 'Kalahari',
      matchDate: '2026-11-03',
      matchTime: '19:00',
      registrationDeadline: '2026-11-03 18:45',
      entryFee: 100,
      prizePool: 700,
      perKillReward: 0,
      totalSlots: 2,
      registeredCount: 2,
      tournamentStatus: 'Upcoming',
      matchRules: 'Best of 7 rounds. Unlimited ammo OFF. Gun attributes OFF.',
      createdBy: adminEmail
    },
    {
      tournamentName: 'ALPINE NOOB TO PRO DUO CUP',
      description: 'Duo championship for competitive rank pushers.',
      posterUrl: '',
      gameName: 'Free Fire MAX',
      tournamentType: 'Duo',
      mapName: 'Alpine',
      matchDate: '2026-10-30',
      matchTime: '21:00',
      registrationDeadline: '2026-10-30 20:30',
      entryFee: 30,
      prizePool: 1000,
      perKillReward: 20,
      totalSlots: 24,
      registeredCount: 24,
      tournamentStatus: 'Completed',
      matchRules: 'Completed tournament. Payouts verified and distributed.',
      createdBy: adminEmail
    }
  ];

  for (const t of sampleTournaments) {
    await createTournament(t);
  }

  // Sample/test user accounts are intentionally NOT seeded so Users contains only real players.
  // 4. Sample Ledger Transactions & financial records are also omitted for test users.

  // 5. Sample Manual Deposit Request
  await setDoc(doc(db, 'deposits', 'dep_req_101'), {
    id: 'dep_req_101',
    requestId: 'DEP-98124',
    userId: 'user_ff_rohit_god',
    userEmail: 'rohit.verma.ff@gmail.com',
    amount: 150,
    utrNumber: '430192847561',
    screenshotUrl: 'https://images.unsplash.com/photo-1559526324-4b87b5e36e44?w=600&auto=format&fit=crop&q=80',
    status: 'pending',
    createdAt: new Date().toISOString()
  });

  // 6. Sample Withdrawal Request
  await setDoc(doc(db, 'withdrawals', 'wd_req_201'), {
    id: 'wd_req_201',
    requestId: 'WD-77402',
    userId: 'user_ff_priya_sniper',
    userEmail: 'priya.esports@gmail.com',
    amount: 300,
    upiId: 'priyapatel@oksbi',
    accountHolderName: 'Priya Patel',
    kycVerified: true,
    status: 'pending',
    createdAt: new Date().toISOString()
  });

  // 7. Sample Tournament Result to review
  await setDoc(doc(db, 'results', 'res_match_101'), {
    id: 'res_match_101',
    resultId: 'RES-993',
    tournamentId: 'tourn_sample_duo',
    userId: 'user_ff_akash99',
    playerName: '⚡VORTEX_99⚡',
    freeFireUid: '1092837465',
    submittedKills: 7,
    verifiedKills: 7,
    rank: 1,
    screenshotUrl: 'https://images.unsplash.com/photo-1542751371-adc38448a05e?w=600&auto=format&fit=crop&q=80',
    rankReward: 500,
    killReward: 140,
    totalReward: 640,
    status: 'pending',
    payoutProcessed: false,
    submittedAt: new Date().toISOString()
  });

  // 9. Sample Leaderboard
  const sampleLeaderboard: LeaderboardEntry[] = [
    {
      id: 'lb_1',
      userId: 'user_ff_priya_sniper',
      playerName: '✿ QUEEN_AWM ✿',
      freeFireUid: '4839201948',
      rank: 1,
      totalMatches: 32,
      totalWins: 14,
      totalKills: 89,
      totalEarnings: 4250,
      period: 'all_time',
      updatedAt: new Date().toISOString()
    },
    {
      id: 'lb_2',
      userId: 'user_ff_akash99',
      playerName: '⚡VORTEX_99⚡',
      freeFireUid: '1092837465',
      rank: 2,
      totalMatches: 24,
      totalWins: 9,
      totalKills: 67,
      totalEarnings: 2980,
      period: 'all_time',
      updatedAt: new Date().toISOString()
    },
    {
      id: 'lb_3',
      userId: 'user_ff_rohit_god',
      playerName: '亗_DEVIL_GOD_亗',
      freeFireUid: '9847291842',
      rank: 3,
      totalMatches: 18,
      totalWins: 5,
      totalKills: 41,
      totalEarnings: 1450,
      period: 'all_time',
      updatedAt: new Date().toISOString()
    }
  ];

  for (const lb of sampleLeaderboard) {
    await setDoc(doc(db, 'leaderboard', lb.id), lb);
  }

  // 10. Sample Announcement
  await setDoc(doc(db, 'announcements', 'ann_welcome'), {
    id: 'ann_welcome',
    announcementId: 'ann_welcome',
    title: '🏆 Welcome to MOIN BATTLE Season 5!',
    message: 'Registrations are now open for the Grand Bermuda Squad Tournament! Make sure your Free Fire UID is updated and verified in your profile.',
    type: 'general',
    priority: 'high',
    status: 'published',
    createdBy: adminEmail,
    createdAt: new Date().toISOString(),
    publishedAt: new Date().toISOString()
  });

  // 11. Sample Support Ticket
  await setDoc(doc(db, 'supportTickets', 'ticket_01'), {
    id: 'ticket_01',
    ticketId: 'TCK-8921',
    userId: 'user_ff_rohit_god',
    userEmail: 'rohit.verma.ff@gmail.com',
    subject: 'Deposit pending verification via UPI',
    category: 'Deposit Issue',
    message: 'I made a payment of ₹150 via PhonePe and submitted UTR 430192847561. Please approve so I can join the squad tournament.',
    status: 'open',
    replies: [
      {
        id: 'rep_1',
        sender: 'user',
        senderName: 'Rohit Verma',
        message: 'I have attached the screenshot in deposit requests.',
        timestamp: new Date().toISOString()
      }
    ],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  });

  await logAdminAction('INITIAL_ESPORTS_DATA_SEEDED', 'system', 'root', 'Initial realistic tournaments, users, and ledger seeded');
}

// ----------------- DYNAMIC SUPPORT & POLICIES (app_content) -----------------

export function normalizeAppContentDoc(id: string, raw: Record<string, any> = {}): AppContentItem {
  return {
    id,
    title: String(raw.title || 'Untitled Document').trim(),
    section: (raw.section === 'legal' ? 'legal' : 'support'),
    description: String(raw.description || raw.shortDescription || '').trim(),
    icon: String(raw.icon || (raw.section === 'legal' ? 'Scale' : 'BookOpen')).trim(),
    contentType: (raw.contentType || raw.type || 'rich_text'),
    content: String(raw.content || raw.body || '').trim(),
    externalUrl: String(raw.externalUrl || raw.url || raw.link || '').trim(),
    contactType: raw.contactType || (raw.externalUrl?.includes('wa.me') ? 'whatsapp' : undefined),
    contactValue: raw.contactValue || raw.contact || '',
    status: (raw.status === 'draft' ? 'draft' : raw.status === 'hidden' ? 'hidden' : 'published'),
    displayOrder: Number(raw.displayOrder ?? raw.order ?? 1),
    openIn: (raw.openIn === 'browser' ? 'browser' : raw.openIn === 'external_link' ? 'external_link' : 'app_screen'),
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: raw.updatedAt || new Date().toISOString(),
    lastUpdatedByAdmin: raw.lastUpdatedByAdmin || raw.updatedBy || ''
  };
}

export async function fetchAppContent(): Promise<AppContentItem[]> {
  const path = 'app_content';
  try {
    const snap = await getDocs(collection(db, path));
    const list = snap.docs.map(d => normalizeAppContentDoc(d.id, d.data()));
    return list.sort((a, b) => a.displayOrder - b.displayOrder);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeToAppContent(
  onData: (items: AppContentItem[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = 'app_content';
  return onSnapshot(
    collection(db, path),
    (snap) => {
      const list = snap.docs.map(d => normalizeAppContentDoc(d.id, d.data()));
      list.sort((a, b) => a.displayOrder - b.displayOrder);
      onData(list);
    },
    (err) => {
      console.warn('Real-time app_content sync error:', err);
      if (onError) onError(err);
    }
  );
}

export async function saveAppContentItem(item: Partial<AppContentItem> & { id?: string }): Promise<string> {
  const path = 'app_content';
  const currentUser = auth.currentUser;
  const itemId = item.id || 'content_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
  const now = new Date().toISOString();

  const data: Record<string, any> = {
    title: (item.title || 'Untitled Document').trim(),
    section: item.section || 'support',
    description: (item.description || '').trim(),
    icon: item.icon || 'BookOpen',
    contentType: item.contentType || 'rich_text',
    content: (item.content || '').trim(),
    externalUrl: (item.externalUrl || '').trim(),
    status: item.status || 'published',
    displayOrder: Number(item.displayOrder || 1),
    openIn: item.openIn || 'app_screen',
    updatedAt: now,
    lastUpdatedByAdmin: currentUser?.email || 'admin'
  };

  if (item.contactType) data.contactType = item.contactType;
  if (item.contactValue) data.contactValue = item.contactValue;
  if (!item.id) {
    data.createdAt = now;
  }

  try {
    await setDoc(doc(db, path, itemId), data, { merge: true });
    await logAdminAction(
      item.id ? 'UPDATE_APP_CONTENT' : 'CREATE_APP_CONTENT',
      'app_content',
      itemId,
      `${item.id ? 'Updated' : 'Created'} ${data.section} policy: ${data.title}`
    );
    return itemId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${path}/${itemId}`);
  }
}

export async function updateAppContentStatus(id: string, status: ContentStatus): Promise<void> {
  const path = 'app_content';
  const currentUser = auth.currentUser;
  try {
    await updateDoc(doc(db, path, id), {
      status,
      updatedAt: new Date().toISOString(),
      lastUpdatedByAdmin: currentUser?.email || 'admin'
    });
    await logAdminAction('UPDATE_CONTENT_STATUS', 'app_content', id, `Changed status to ${status}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${path}/${id}`);
  }
}

export async function deleteAppContentItem(id: string): Promise<void> {
  const path = 'app_content';
  try {
    const snap = await getDoc(doc(db, path, id));
    const prev = snap.exists() ? snap.data() : {};
    await deleteDoc(doc(db, path, id));
    await logAdminAction('DELETE_APP_CONTENT', 'app_content', id, `Deleted policy: ${prev.title || id}`, prev, {});
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${path}/${id}`);
  }
}

export async function reorderAppContentItems(orderedIds: string[]): Promise<void> {
  const path = 'app_content';
  const batch = writeBatch(db);
  const now = new Date().toISOString();

  orderedIds.forEach((id, index) => {
    batch.update(doc(db, path, id), {
      displayOrder: index + 1,
      updatedAt: now
    });
  });

  try {
    await batch.commit();
    await logAdminAction('REORDER_APP_CONTENT', 'app_content', 'batch', `Reordered ${orderedIds.length} items`);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function seedInitialAppContent(): Promise<void> {
  const path = 'app_content';
  const snap = await getDocs(collection(db, path));
  if (!snap.empty) {
    return; // Already initialized
  }

  const batch = writeBatch(db);
  const now = new Date().toISOString();
  const adminEmail = auth.currentUser?.email || 'admin';

  const defaultContent: Partial<AppContentItem>[] = [
    // SUPPORT & GUIDELINES
    {
      id: 'support_live_help',
      title: 'Live Support',
      section: 'support',
      description: 'Instant WhatsApp & Telegram chat with our dedicated esports desk.',
      icon: 'Headphones',
      contentType: 'contact',
      content: '### Instant Support Assistance\n\nNeed immediate help with a match, custom room credentials, or payment confirmation? Reach out to our 24/7 dedicated game masters.\n\n- **WhatsApp Escalation Desk**: +91 98765 43210\n- **Telegram Direct Channel**: @moinbattle_support\n- **Response Time**: Usually under 3 minutes during live tournament hours.',
      externalUrl: 'https://wa.me/919876543210?text=Hi%20Moin%20Battle%20Support,%20I%20need%20assistance',
      contactType: 'whatsapp',
      contactValue: '+91 98765 43210',
      status: 'published',
      displayOrder: 1,
      openIn: 'app_screen'
    },
    {
      id: 'support_tournament_rules',
      title: 'Tournament Rules & Scoring',
      section: 'support',
      description: 'Official points breakdown, placement scoring, and per-kill calculations.',
      icon: 'BookOpen',
      contentType: 'rich_text',
      content: '### Official Free Fire Match Scoring Structure\n\n**1. Battle Royale Points System:**\n- **#1 Booyah**: 12 Placement Points + Rank Cash Prize\n- **#2 Runner Up**: 9 Placement Points\n- **#3 Position**: 8 Placement Points\n- **#4-#5 Position**: 6 Placement Points\n- **Per Kill Reward**: As specified per match card (Directly credited to Winning Balance)\n\n**2. Clash Squad & Lone Wolf Format:**\n- Direct Booyah winner-takes-all cash payout.\n- No Per-Kill calculation for Clash Squad/Lone Wolf.',
      status: 'published',
      displayOrder: 2,
      openIn: 'app_screen'
    },
    {
      id: 'support_how_to_join',
      title: 'How to Join Match',
      section: 'support',
      description: 'Step-by-step visual guide on registration, wallet deduction, and entering rooms.',
      icon: 'HelpCircle',
      contentType: 'rich_text',
      content: '### How to Join a Tournament\n\n1. **Verify Your Profile**: Ensure your Free Fire In-Game Name (IGN) and Free Fire UID exactly match your actual game client.\n2. **Check Wallet Balance**: Entry fee is deducted seamlessly from your Main or Winning balance.\n3. **Select Your Match**: Choose your preferred format (BR Full Map Squads, Clash Squad, or Lone Wolf).\n4. **Get Room Credentials**: 15 minutes prior to match launch, Room ID & Password unlock in your registered match card.',
      status: 'published',
      displayOrder: 3,
      openIn: 'app_screen'
    },
    {
      id: 'support_room_creds_guide',
      title: 'Room ID & Password Guide',
      section: 'support',
      description: 'Timings, single-click copy tips, and anti-leak room safety policies.',
      icon: 'Key',
      contentType: 'rich_text',
      content: '### Room ID & Password Entry Timeline\n\n- **Release Window**: Room ID and Password are automatically published **15 minutes** before start time.\n- **Entry Steps**: Open Free Fire MAX -> Custom -> Join -> Enter Room ID -> Enter Password.\n- **Slot Positioning**: For squad tournaments, sit strictly in your assigned team slot.\n- **Warning**: Sharing credentials with unregistered players results in permanent device blacklist.',
      status: 'published',
      displayOrder: 4,
      openIn: 'app_screen'
    },
    {
      id: 'support_prizes_payouts',
      title: 'Prize Distribution & Withdrawals Guide',
      section: 'support',
      description: 'Instant settlement to Winning Balance and UPI/Bank payouts.',
      icon: 'Award',
      contentType: 'rich_text',
      content: '### Winning Payouts & Settlement\n\n- **Instant Auto-Credit**: Winning rewards and kill bonuses are credited directly into your Winning Balance within 15-30 minutes after kill-proof validation.\n- **Withdrawal Methods**: UPI (Instant) or direct IMPS Bank Transfer.\n- **Minimum Withdrawal**: ₹100.\n- **Withdrawal Hours**: 24/7 instant payout processing.',
      status: 'published',
      displayOrder: 5,
      openIn: 'app_screen'
    },

    // LEGAL & POLICIES
    {
      id: 'legal_official_rules',
      title: 'Official Free Fire Match Rules',
      section: 'legal',
      description: 'Game settings, forbidden weapons, character skill restrictions, and map bounds.',
      icon: 'Scale',
      contentType: 'rich_text',
      content: '### Official Tournament Regulations\n\n1. **Mobile Devices Only**: All tournaments are strictly for Android & iOS smartphone players. Tablets, iPads, emulators (BlueStacks, LDPlayer, Gameloop) are strictly forbidden.\n2. **Screen Recording**: Top 3 squads must retain gameplay screen recordings for 6 hours post-match in case of referee dispute.\n3. **Network Stability**: Players are responsible for their own internet ping. Disconnects during live gameplay will not lead to match restarts.',
      status: 'published',
      displayOrder: 6,
      openIn: 'app_screen'
    },
    {
      id: 'legal_anti_cheat',
      title: 'Fair Play & Anti-Cheat Rules',
      section: 'legal',
      description: 'Zero-tolerance policy for auto-aim, radar, teaming, and config files.',
      icon: 'ShieldCheck',
      contentType: 'rich_text',
      content: '### Zero Tolerance Fair Play Policy\n\nMOIN BATTLE deploys heuristic server-side anti-cheat monitoring.\n\n- **Strictly Banned**: Auto-aim, ESP, wallhack, modified APKs, config files, game boosters, script injection, teaming with rival squads.\n- **Enforcement**: Instant account termination, total wallet forfeiture, and permanent hardware identification ban.',
      status: 'published',
      displayOrder: 7,
      openIn: 'app_screen'
    },
    {
      id: 'legal_terms_conditions',
      title: 'Terms & Conditions',
      section: 'legal',
      description: 'User agreement, account ownership, and platform liability terms.',
      icon: 'FileText',
      contentType: 'rich_text',
      content: '### Platform Terms of Service\n\nBy participating in MOIN BATTLE esports competitions, you acknowledge and agree to:\n\n1. You are at least 18 years of age or participating under legal guardian supervision.\n2. Skill-based esports competitions are recognized under Indian law and are distinct from gambling or betting.\n3. MOIN BATTLE reserves the right to withhold winnings if match fraud or identity impersonation is detected.',
      status: 'published',
      displayOrder: 8,
      openIn: 'app_screen'
    },
    {
      id: 'legal_refund_cancellation',
      title: 'Refund & Cancellation Policy',
      section: 'legal',
      description: 'Automated 100% refund guarantees on cancelled or rescheduled matches.',
      icon: 'RefreshCw',
      contentType: 'rich_text',
      content: '### Guaranteed Refund Protections\n\n- **Cancelled Matches**: If a match is cancelled due to server downtime or insufficient slot fill, 100% of the entry fee is automatically refunded to your original balance.\n- **Disqualification Refunds**: Players disqualified for rule infractions, emulator usage, or toxicity are not eligible for entry fee refunds.\n- **Player Withdrawal**: Players can cancel match registration up to 30 minutes before match kickoff for a full refund.',
      status: 'published',
      displayOrder: 9,
      openIn: 'app_screen'
    },
    {
      id: 'legal_responsible_gaming',
      title: '18+ Responsible Gaming Notice',
      section: 'legal',
      description: 'Advisory on skill gaming limits, self-exclusion, and financial safety.',
      icon: 'AlertTriangle',
      contentType: 'rich_text',
      content: '### Responsible Gaming Advisory\n\nMOIN BATTLE encourages healthy, balanced gaming practices.\n\n- Play purely for competitive enjoyment and skill improvement.\n- Set personal daily deposit and time limits.\n- Gaming should never interfere with personal, academic, or financial obligations.\n- Self-exclusion options are available upon written request to our support desk.',
      status: 'published',
      displayOrder: 10,
      openIn: 'app_screen'
    },
    {
      id: 'legal_support_contact',
      title: 'Help & Support Contact',
      section: 'legal',
      description: 'Official corporate communications, grievance office, and escalation channels.',
      icon: 'Mail',
      contentType: 'contact',
      content: '### Grievance & Escalation Office\n\n- **Official Support Email**: support@moinbattle.com\n- **Grievance Officer**: legal@moinbattle.com\n- **Hours of Operation**: Monday to Sunday, 10:00 AM - 11:00 PM IST\n- **Registered Office**: MOIN BATTLE Esports Media Pvt Ltd, Bengaluru, Karnataka, India',
      externalUrl: 'mailto:support@moinbattle.com',
      contactType: 'email',
      contactValue: 'support@moinbattle.com',
      status: 'published',
      displayOrder: 11,
      openIn: 'app_screen'
    }
  ];

  defaultContent.forEach(item => {
    const docRef = doc(db, path, item.id!);
    batch.set(docRef, {
      ...item,
      createdAt: now,
      updatedAt: now,
      lastUpdatedByAdmin: adminEmail
    });
  });

  await batch.commit();
  await logAdminAction('SEED_APP_CONTENT', 'app_content', 'all', 'Seeded 11 standard Support and Legal policy items');
}

// ============================================================================
// DYNAMIC CUSTOMER SUPPORT ITEMS (supportItems)
// ============================================================================

export async function fetchSupportItems(): Promise<SupportItem[]> {
  const path = 'supportItems';
  try {
    const snap = await getDocs(collection(db, path));
    const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as SupportItem));
    return list.sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

export function subscribeToSupportItems(
  onUpdate: (items: SupportItem[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = 'supportItems';
  return onSnapshot(
    collection(db, path),
    (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as SupportItem));
      list.sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));
      onUpdate(list);
    },
    (err) => {
      console.warn('Real-time supportItems sync error:', err);
      if (onError) onError(err);
    }
  );
}

export async function saveSupportItem(item: Partial<SupportItem>): Promise<string> {
  requireAuthenticatedAdmin('saving customer support item');
  const path = 'supportItems';
  const id = item.id || `sup_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  const docRef = doc(db, path, id);
  const now = new Date().toISOString();

  try {
    const prevSnap = await getDoc(docRef);
    const prevData = prevSnap.exists() ? prevSnap.data() : {};

    const payload: SupportItem = {
      id,
      title: (item.title || 'Support Option').trim(),
      description: (item.description || '').trim(),
      icon: item.icon || 'headset',
      logoUrl: (item.logoUrl || '').trim(),
      buttonText: (item.buttonText || 'OPEN').trim(),
      actionType: item.actionType || 'chat',
      actionValue: (item.actionValue || '').trim(),
      enabled: item.enabled ?? true,
      displayOrder: Number(item.displayOrder) || 1,
      createdAt: prevData.createdAt || item.createdAt || now,
      updatedAt: now
    };

    await setDoc(docRef, payload, { merge: true });
    await logAdminAction(
      prevSnap.exists() ? 'UPDATE_SUPPORT_ITEM' : 'CREATE_SUPPORT_ITEM',
      path,
      id,
      `${prevSnap.exists() ? 'Updated' : 'Created'} support item: ${payload.title}`,
      prevData,
      payload as unknown as Record<string, unknown>
    );
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${path}/${id}`);
  }
}

export async function toggleSupportItemEnabled(id: string, enabled: boolean): Promise<void> {
  requireAuthenticatedAdmin('toggling support item');
  const path = 'supportItems';
  const docRef = doc(db, path, id);
  try {
    const prevSnap = await getDoc(docRef);
    const prevData = prevSnap.exists() ? prevSnap.data() : {};
    await updateDoc(docRef, { enabled, updatedAt: new Date().toISOString() });
    await logAdminAction('TOGGLE_SUPPORT_ITEM', path, id, `${enabled ? 'Enabled' : 'Disabled'} support item`, prevData, { enabled });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${path}/${id}`);
  }
}

export async function deleteSupportItem(id: string): Promise<void> {
  requireAuthenticatedAdmin('deleting support item');
  const path = 'supportItems';
  const docRef = doc(db, path, id);
  try {
    const snap = await getDoc(docRef);
    const prevData = snap.exists() ? snap.data() : {};
    await deleteDoc(docRef);
    await logAdminAction('DELETE_SUPPORT_ITEM', path, id, `Deleted support item: ${prevData.title || id}`, prevData, {});
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${path}/${id}`);
  }
}

export async function reorderSupportItems(orderedIds: string[]): Promise<void> {
  requireAuthenticatedAdmin('reordering support items');
  const path = 'supportItems';
  const batch = writeBatch(db);
  const now = new Date().toISOString();

  orderedIds.forEach((id, index) => {
    batch.update(doc(db, path, id), {
      displayOrder: index + 1,
      updatedAt: now
    });
  });

  try {
    await batch.commit();
    await logAdminAction('REORDER_SUPPORT_ITEMS', path, 'all', `Reordered ${orderedIds.length} support items`);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================================
// DYNAMIC OFFICIAL SOCIAL CHANNELS (socialChannels)
// ============================================================================

export async function fetchSocialChannels(): Promise<SocialChannel[]> {
  const path = 'socialChannels';
  try {
    const snap = await getDocs(collection(db, path));
    const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as SocialChannel));
    return list.sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

export function subscribeToSocialChannels(
  onUpdate: (channels: SocialChannel[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = 'socialChannels';
  return onSnapshot(
    collection(db, path),
    (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as SocialChannel));
      list.sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));
      onUpdate(list);
    },
    (err) => {
      console.warn('Real-time socialChannels sync error:', err);
      if (onError) onError(err);
    }
  );
}

export async function saveSocialChannel(channel: Partial<SocialChannel>): Promise<string> {
  requireAuthenticatedAdmin('saving social channel');
  const path = 'socialChannels';
  const id = channel.id || `soc_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  const docRef = doc(db, path, id);
  const now = new Date().toISOString();

  try {
    const prevSnap = await getDoc(docRef);
    const prevData = prevSnap.exists() ? prevSnap.data() : {};

    const payload: SocialChannel = {
      id,
      name: (channel.name || 'Social Channel').trim(),
      description: (channel.description || '').trim(),
      platform: channel.platform || 'telegram',
      icon: channel.icon || channel.platform || 'telegram',
      logoUrl: (channel.logoUrl || '').trim(),
      buttonText: (channel.buttonText || 'JOIN').trim(),
      url: (channel.url || '').trim(),
      enabled: channel.enabled ?? true,
      displayOrder: Number(channel.displayOrder) || 1,
      createdAt: prevData.createdAt || channel.createdAt || now,
      updatedAt: now
    };

    await setDoc(docRef, payload, { merge: true });
    await logAdminAction(
      prevSnap.exists() ? 'UPDATE_SOCIAL_CHANNEL' : 'CREATE_SOCIAL_CHANNEL',
      path,
      id,
      `${prevSnap.exists() ? 'Updated' : 'Created'} social channel: ${payload.name}`,
      prevData,
      payload as unknown as Record<string, unknown>
    );
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${path}/${id}`);
    throw error;
  }
}

export async function toggleSocialChannelEnabled(id: string, enabled: boolean): Promise<void> {
  requireAuthenticatedAdmin('toggling social channel');
  const path = 'socialChannels';
  const docRef = doc(db, path, id);
  try {
    const prevSnap = await getDoc(docRef);
    const prevData = prevSnap.exists() ? prevSnap.data() : {};
    await updateDoc(docRef, { enabled, updatedAt: new Date().toISOString() });
    await logAdminAction('TOGGLE_SOCIAL_CHANNEL', path, id, `${enabled ? 'Enabled' : 'Disabled'} social channel`, prevData, { enabled });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${path}/${id}`);
    throw error;
  }
}

export async function deleteSocialChannel(id: string): Promise<void> {
  requireAuthenticatedAdmin('deleting social channel');
  const path = 'socialChannels';
  const docRef = doc(db, path, id);
  try {
    const snap = await getDoc(docRef);
    const prevData = snap.exists() ? snap.data() : {};
    await deleteDoc(docRef);
    await logAdminAction('DELETE_SOCIAL_CHANNEL', path, id, `Deleted social channel: ${prevData.name || id}`, prevData, {});
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${path}/${id}`);
    throw error;
  }
}

export async function reorderSocialChannels(orderedIds: string[]): Promise<void> {
  requireAuthenticatedAdmin('reordering social channels');
  const path = 'socialChannels';
  const batch = writeBatch(db);
  const now = new Date().toISOString();

  orderedIds.forEach((id, index) => {
    batch.update(doc(db, path, id), {
      displayOrder: index + 1,
      updatedAt: now
    });
  });

  try {
    await batch.commit();
    await logAdminAction('REORDER_SOCIAL_CHANNELS', path, 'all', `Reordered ${orderedIds.length} social channels`);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

// ============================================================================
// DYNAMIC LEGAL & POLICIES (legalPolicies)
// ============================================================================

export async function fetchLegalPolicies(): Promise<LegalPolicy[]> {
  const path = 'legalPolicies';
  try {
    const snap = await getDocs(collection(db, path));
    const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as LegalPolicy));
    return list.sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

export function subscribeToLegalPolicies(
  onUpdate: (policies: LegalPolicy[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = 'legalPolicies';
  return onSnapshot(
    collection(db, path),
    (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as LegalPolicy));
      list.sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));
      onUpdate(list);
    },
    (err) => {
      console.warn('Real-time legalPolicies sync error:', err);
      if (onError) onError(err);
    }
  );
}

export async function saveLegalPolicy(policy: Partial<LegalPolicy>): Promise<string> {
  requireAuthenticatedAdmin('saving legal policy');
  const path = 'legalPolicies';
  const id = policy.id || `pol_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  const docRef = doc(db, path, id);
  const now = new Date().toISOString();

  try {
    const prevSnap = await getDoc(docRef);
    const prevData = prevSnap.exists() ? prevSnap.data() : {};

    const payload: LegalPolicy = {
      id,
      title: (policy.title || 'Policy Document').trim(),
      description: (policy.description || '').trim(),
      icon: policy.icon || 'fair_play',
      logoUrl: (policy.logoUrl || '').trim(),
      content: policy.content || '',
      enabled: policy.enabled ?? true,
      displayOrder: Number(policy.displayOrder) || 1,
      lastUpdatedDate: policy.lastUpdatedDate || new Date().toISOString().split('T')[0],
      createdAt: prevData.createdAt || policy.createdAt || now,
      updatedAt: now
    };

    await setDoc(docRef, payload, { merge: true });
    await logAdminAction(
      prevSnap.exists() ? 'UPDATE_LEGAL_POLICY' : 'CREATE_LEGAL_POLICY',
      path,
      id,
      `${prevSnap.exists() ? 'Updated' : 'Created'} legal policy: ${payload.title}`,
      prevData,
      payload as unknown as Record<string, unknown>
    );
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${path}/${id}`);
    throw error;
  }
}

export async function toggleLegalPolicyEnabled(id: string, enabled: boolean): Promise<void> {
  requireAuthenticatedAdmin('toggling legal policy');
  const path = 'legalPolicies';
  const docRef = doc(db, path, id);
  try {
    const prevSnap = await getDoc(docRef);
    const prevData = prevSnap.exists() ? prevSnap.data() : {};
    await updateDoc(docRef, { enabled, updatedAt: new Date().toISOString() });
    await logAdminAction('TOGGLE_LEGAL_POLICY', path, id, `${enabled ? 'Enabled' : 'Disabled'} legal policy`, prevData, { enabled });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${path}/${id}`);
    throw error;
  }
}

export async function deleteLegalPolicy(id: string): Promise<void> {
  requireAuthenticatedAdmin('deleting legal policy');
  const path = 'legalPolicies';
  const docRef = doc(db, path, id);
  try {
    const snap = await getDoc(docRef);
    const prevData = snap.exists() ? snap.data() : {};
    await deleteDoc(docRef);
    await logAdminAction('DELETE_LEGAL_POLICY', path, id, `Deleted legal policy: ${prevData.title || id}`, prevData, {});
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${path}/${id}`);
    throw error;
  }
}

export async function reorderLegalPolicies(orderedIds: string[]): Promise<void> {
  requireAuthenticatedAdmin('reordering legal policies');
  const path = 'legalPolicies';
  const batch = writeBatch(db);
  const now = new Date().toISOString();

  orderedIds.forEach((id, index) => {
    batch.update(doc(db, path, id), {
      displayOrder: index + 1,
      updatedAt: now
    });
  });

  try {
    await batch.commit();
    await logAdminAction('REORDER_LEGAL_POLICIES', path, 'all', `Reordered ${orderedIds.length} legal policies`);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

// ============================================================================
// 1-CLICK OFFICIAL CONTENT SEEDING (supportItems, socialChannels, legalPolicies)
// ============================================================================

export async function seedOfficialContent(): Promise<void> {
  requireAuthenticatedAdmin('seeding official customer support and legal content');
  const batch = writeBatch(db);
  const now = new Date().toISOString();
  const today = new Date().toISOString().split('T')[0];

  // 1. Official Support Items
  const supportItemsList: SupportItem[] = [
    {
      id: 'sup_live_chat',
      title: '24/7 Live Support Chat',
      description: 'Instant responses from our esports support team for match queries & room issues.',
      icon: 'headset',
      buttonText: 'ONLINE',
      actionType: 'chat',
      actionValue: 'https://support.moinbattle.com/live-chat',
      enabled: true,
      displayOrder: 1,
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'sup_tickets',
      title: 'Support Tickets Desk',
      description: 'Submit formal inquiries, payment verifications and report rule violations with real-time status.',
      icon: 'ticket',
      buttonText: 'CREATE',
      actionType: 'ticket',
      actionValue: 'support_ticket_screen',
      enabled: true,
      displayOrder: 2,
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'sup_whatsapp',
      title: 'WhatsApp Official Helpline',
      description: 'Instant direct chat on WhatsApp with our community operators for fast resolution.',
      icon: 'message-circle',
      buttonText: 'CHAT',
      actionType: 'whatsapp',
      actionValue: '919511000000',
      enabled: true,
      displayOrder: 3,
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'sup_email',
      title: 'Official Support Email',
      description: 'Send partnership queries, grievance notices, or document verifications to our official inbox.',
      icon: 'mail',
      buttonText: 'EMAIL',
      actionType: 'email',
      actionValue: 'support@moinbattle.com',
      enabled: true,
      displayOrder: 4,
      createdAt: now,
      updatedAt: now
    }
  ];

  // 2. Official Social Channels
  const socialChannelsList: SocialChannel[] = [
    {
      id: 'soc_telegram',
      name: 'Telegram Official Channel',
      description: 'Daily custom room ID/pass alerts, tournament schedule updates, and exclusive cash giveaways.',
      platform: 'telegram',
      icon: 'send',
      buttonText: 'JOIN',
      url: 'https://t.me/moinbattle',
      enabled: true,
      displayOrder: 1,
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'soc_youtube',
      name: 'YouTube Gaming Channel',
      description: 'Live tournament live streams, tournament highlights, epic clutch moments & pro tutorials.',
      platform: 'youtube',
      icon: 'video',
      buttonText: 'WATCH',
      url: 'https://youtube.com/@moinbattle',
      enabled: true,
      displayOrder: 2,
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'soc_instagram',
      name: 'Instagram Official Page',
      description: 'Tournament winners podiums, daily leaderboards, upcoming championship banners & stories.',
      platform: 'instagram',
      icon: 'camera',
      buttonText: 'FOLLOW',
      url: 'https://instagram.com/moinbattle',
      enabled: true,
      displayOrder: 3,
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'soc_discord',
      name: 'Discord Esports Community',
      description: 'Find squad mates, voice chat with pro players during matches, and participate in community scrums.',
      platform: 'discord',
      icon: 'users',
      buttonText: 'JOIN',
      url: 'https://discord.gg/moinbattle',
      enabled: true,
      displayOrder: 4,
      createdAt: now,
      updatedAt: now
    }
  ];

  // 3. Official Legal & Policies
  const legalPoliciesList: LegalPolicy[] = [
    {
      id: 'pol_fair_play',
      title: 'Fair Play & Anti-Cheat Rules',
      description: 'Zero-tolerance policy against hacking, mod apks, config files, emulators, and teaming.',
      icon: 'shield-alert',
      content: `# FAIR PLAY & ANTI-CHEAT PROTOCOL

MOIN BATTLE enforces an absolute zero-tolerance standard for competitive Free Fire integrity. Every participant agrees to strictly adhere to the following rules:

### 1. PROHIBITED SOFTWARE & MODIFICATIONS
- **Third-Party Applications**: Any usage of aimbots, speed hacks, antenna scripts, auto-headshot configs, ESP overlays, or modified APKs is strictly prohibited.
- **Root/Jailbreak Bypass Tools**: Usage of memory-injection tools or virtual spaces designed to conceal unauthorized scripts results in an **immediate permanent account ban**.

### 2. DEVICE & CLIENT RESTRICTIONS
- **Mobile Devices Only**: All tournaments are strictly restricted to handheld mobile devices (Android / iOS).
- **Emulator Policy**: Emulators (BlueStacks, LDPlayer, Nox, MSI App Player, etc.) are strictly disallowed in competitive mobile brackets unless explicitly designated as an "Emulator Tournament".

### 3. TEAMING & COLLUSION
- Any intentional coordination, sharing of loot, or failure to engage opponents between distinct teams/players constitutes illegal teaming.
- Both offending parties are instantly disqualified with 100% forfeiture of entry fees and prizes.

### 4. EVIDENCE & PENALTIES
- Players must maintain screen recording upon administrative request in high-stakes matches.
- Offending Free Fire UIDs are reported to Garena and blacklisted across the MOIN BATTLE Esports platform permanently.`,
      enabled: true,
      displayOrder: 1,
      lastUpdatedDate: today,
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'pol_terms',
      title: 'Terms & Conditions',
      description: 'Official tournament rules, eligibility criteria, user account obligations, and prize payouts.',
      icon: 'file-text',
      content: `# TERMS AND CONDITIONS

Please review these terms before entering any tournament on the MOIN BATTLE Esports platform.

### 1. ELIGIBILITY
- Users must be at least 18 years of age (or have verified parental/guardian permission).
- Participants must hold an active, valid Free Fire account with their registered in-game name and UID matching their registration details.

### 2. ROOM ENTRY & TIMING
- Custom Room IDs and Passwords are released exactly **15 minutes before the match start time**.
- Players must join the designated room within 10 minutes of credentials release.
- Entering the wrong slot or sharing credentials with unregistered players results in immediate kick and slot forfeiture.

### 3. WALLET BALANCES & USAGE
- **Main Balance**: Used for entering paid tournament brackets and cash matches.
- **Winning Balance**: Earned through match bounties and prizes; 100% withdrawable to verified UPI or bank accounts.
- **Bonus Balance**: Promotional credits that can be partially applied to designated tournament entry fees.

### 4. PRIZE DISTRIBUTION
- All kill bounties and position prizes are calculated from verified room screenshots and server logs.
- Winnings are credited to the user's Winning Wallet within **15 to 45 minutes** following match completion.`,
      enabled: true,
      displayOrder: 2,
      lastUpdatedDate: today,
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'pol_refund',
      title: 'Refund & Cancellation Policy',
      description: 'Clear conditions for automated match cancellation refunds, network drops, and dispute redressal.',
      icon: 'refresh-ccw',
      content: `# REFUND & CANCELLATION POLICY

MOIN BATTLE provides clear, fair, and transparent financial safeguards for all esports participants.

### 1. TOURNAMENT CANCELLATION
- If a tournament is cancelled by administration due to technical outages, server maintenance, or room bugs, **100% of the entry fee is automatically refunded** back to each player's source balance.
- Refund credits are processed atomically within 5 minutes of tournament cancellation.

### 2. UNFILLED SLOTS / MATCH ABORT
- If a tournament fails to meet minimum required slot thresholds before deadline, the match is cancelled and full refunds are issued instantly.

### 3. PLAYER NO-SHOW OR DISCONNECTION
- If a player fails to enter the custom room after credentials have been released, or suffers local device/ISP connectivity failure, entry fees **cannot be refunded**.
- Registered slots hold dedicated server room positions that cannot be reallocated after room lock.

### 4. DISPUTE ESCALATION
- In the event of room discrepancies or erroneous kill attribution, players must open a **Support Ticket** within **3 hours** of match conclusion with screenshot/video proof.`,
      enabled: true,
      displayOrder: 3,
      lastUpdatedDate: today,
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'pol_responsible_gaming',
      title: '18+ Responsible Gaming Notice',
      description: 'Financial prudence guidelines, self-exclusion settings, and healthy competitive play.',
      icon: 'alert-triangle',
      content: `# RESPONSIBLE GAMING & 18+ NOTICE

MOIN BATTLE promotes a healthy, balanced, and sustainable esports entertainment ecosystem.

### 1. AGE REQUIREMENT (18+)
- Participation in cash-entry tournaments is strictly restricted to individuals who are 18 years of age or older residing in jurisdictions where skill-based gaming is legally permissible.

### 2. SKILL-BASED COMPETITION
- Free Fire tournaments on MOIN BATTLE are games of pure skill, requiring strategic tactical acumen, precision aiming, quick reflexes, and team coordination.
- These contests do not involve games of chance.

### 3. FINANCIAL DISCIPLINE & LIMITS
- Only wager amounts that you are comfortable allocating toward esports entertainment.
- Never borrow money or attempt to chase previous tournament losses.
- Players may request cooling-off limits or voluntary account suspension via Support at any time.`,
      enabled: true,
      displayOrder: 4,
      lastUpdatedDate: today,
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'pol_contact_desk',
      title: 'Help & Support Contact Desk',
      description: 'Official corporate communication channels, grievance officer information, and turnaround times.',
      icon: 'phone',
      content: `# HELP & SUPPORT CONTACT DESK

Our dedicated esports operations team is available around the clock to support players with match logistics, wallet transactions, and technical resolutions.

### PRIMARY CHANNELS
- **Live In-App Chat**: Available 24/7 inside the app via the Customer Support section.
- **Official Email**: support@moinbattle.com (Average response time: under 2 hours).
- **WhatsApp Helpline**: +91 95110 00000 (Operates 09:00 AM – 11:00 PM IST daily).

### ESCALATION & GRIEVANCE REDRESSAL
- **Grievance Officer**: Grievance Officer, MOIN BATTLE Esports Operations.
- **Email**: grievance@moinbattle.com
- **Response Timeline**: All formal dispute tickets receive an initial human assessment within 24 hours and resolution within 48 hours.`,
      enabled: true,
      displayOrder: 5,
      lastUpdatedDate: today,
      createdAt: now,
      updatedAt: now
    }
  ];

  // Write support items
  supportItemsList.forEach(item => {
    batch.set(doc(db, 'supportItems', item.id), item);
  });

  // Write social channels
  socialChannelsList.forEach(ch => {
    batch.set(doc(db, 'socialChannels', ch.id), ch);
  });

  // Write legal policies
  legalPoliciesList.forEach(pol => {
    batch.set(doc(db, 'legalPolicies', pol.id), pol);
  });

  try {
    await batch.commit();
    await logAdminAction(
      'SEED_OFFICIAL_CONTENT',
      'content',
      'all',
      'Seeded official Customer Support items, Social Channels, and Legal Policies into Firestore'
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'content');
    throw error;
  }
}

// =========================================================================
// ----------------- PROMO CODE MANAGEMENT & ATOMIC REDEMPTION ------------
// =========================================================================

export type PromoErrorCode =
  | 'INVALID_PROMO_CODE'
  | 'PROMO_CODE_EXPIRED'
  | 'PROMO_CODE_NOT_ACTIVE'
  | 'USAGE_LIMIT_REACHED'
  | 'ALREADY_REDEEMED'
  | 'MINIMUM_DEPOSIT_REQUIRED'
  | 'NETWORK_ERROR'
  | 'SERVER_TEMPORARILY_UNAVAILABLE';

/**
 * Normalizes promo code string: trims, converts to uppercase, removes internal whitespace.
 */
export function normalizePromoCodeString(rawCode: string): string {
  return String(rawCode ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

/**
 * Validates promo code format: letters, numbers, and hyphens/underscores only.
 */
export function isValidPromoCodeFormat(code: string): boolean {
  const normalized = normalizePromoCodeString(code);
  return /^[A-Z0-9_-]{3,40}$/.test(normalized);
}

/**
 * Parses Firestore Timestamps, epoch numbers, ISO strings, and YYYY-MM-DD strings into milliseconds.
 */
export function parsePromoTimestampMs(val: unknown, isEndOfDayDateOnly: boolean = false): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val < 1e11 ? val * 1000 : val;
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, any>;
    if (typeof obj.toDate === 'function') {
      const d = obj.toDate();
      return d instanceof Date && !isNaN(d.getTime()) ? d.getTime() : null;
    }
    const secs = obj.seconds ?? obj._seconds;
    if (typeof secs === 'number' && Number.isFinite(secs)) {
      return secs * 1000;
    }
  }
  const str = String(val).trim();
  if (!str) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const iso = isEndOfDayDateOnly ? `${str}T23:59:59.999Z` : `${str}T00:00:00.000Z`;
    const ms = new Date(iso).getTime();
    return isNaN(ms) ? null : ms;
  }
  const ms = new Date(str).getTime();
  return isNaN(ms) ? null : ms;
}

function resolvePromoEnabledStatus(raw: Record<string, any>): boolean {
  const checkBool = (v: unknown): boolean | null => {
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v !== 0;
    if (typeof v === 'string') {
      const s = v.trim().toLowerCase();
      if (s === 'true' || s === '1' || s === 'yes' || s === 'enabled' || s === 'active') return true;
      if (s === 'false' || s === '0' || s === 'no' || s === 'disabled' || s === 'inactive') return false;
    }
    return null;
  };

  const statusStr = String(raw.status ?? '').trim().toLowerCase();
  if (statusStr === 'disabled' || statusStr === 'inactive' || statusStr === 'paused') {
    return false;
  }

  const enabledFlag = checkBool(raw.enabled);
  const activeFlag = checkBool(raw.active);
  const isActiveFlag = checkBool(raw.isActive);

  if (enabledFlag === false || activeFlag === false || isActiveFlag === false) {
    return false;
  }
  return true;
}

function resolvePromoBalanceType(raw: Record<string, any>): PromoBalanceType {
  const candidate = String(raw.balanceType || raw.walletType || raw.rewardType || 'bonus')
    .trim()
    .toLowerCase();
  if (candidate === 'main' || candidate === 'cash' || candidate === 'deposit' || candidate === 'main_balance') {
    return 'main';
  }
  if (candidate === 'winning' || candidate === 'winnings' || candidate === 'winning_balance') {
    return 'winning';
  }
  return 'bonus';
}

function resolvePositivePromoAmount(...candidates: unknown[]): number {
  for (const c of candidates) {
    if (c !== undefined && c !== null && c !== '') {
      const n = Number(c);
      if (Number.isFinite(n) && n > 0) return n;
    }
  }
  return 0;
}

/**
 * Backward-compatible mapping from raw Firestore document in `promoCodes` to PromoCode object.
 * Supports all existing Admin-created fields without assuming every field is populated.
 */
export function normalizePromoCodeDoc(id: string, raw: Record<string, any> = {}): PromoCode {
  // Always derive canonical code from `raw.code` first so edits to `code` are never overridden by stale `normalizedCode`
  const canonicalCode = normalizePromoCodeString(raw.code || raw.promoCode || raw.normalizedCode || id);
  const code = canonicalCode;
  const normalizedCode = canonicalCode;

  const rewardAmount = resolvePositivePromoAmount(
    raw.rewardAmount,
    raw.amount,
    raw.reward,
    raw.value,
    raw.bonusAmount
  );
  const balanceType: PromoBalanceType = resolvePromoBalanceType(raw);
  const eligibility: PromoEligibility =
    raw.eligibility === 'new' ? 'new' : raw.eligibility === 'existing' ? 'existing' : 'all';

  const rawMaxUses = raw.maxRedemptions ?? raw.maxUses ?? raw.maxUsers ?? raw.usageLimit ?? raw.totalLimit;
  const maxRedemptions =
    rawMaxUses !== undefined && rawMaxUses !== null && rawMaxUses !== ''
      ? Math.max(0, Number(rawMaxUses) || 0)
      : 100;

  const redemptionCount = Math.max(0, Number(raw.redemptionCount ?? raw.usedCount ?? raw.totalUsed ?? 0) || 0);
  const maxUsesPerUser = Math.max(1, Number(raw.maxUsesPerUser ?? raw.perUserLimit ?? raw.userLimit ?? 1) || 1);
  const minimumDeposit = Math.max(0, Number(raw.minimumDeposit ?? raw.minRequirement ?? raw.minDeposit ?? 0) || 0);
  const enabled = resolvePromoEnabledStatus(raw);

  const startMs = parsePromoTimestampMs(raw.startAt ?? raw.startDate, false);
  const expiryMs = parsePromoTimestampMs(raw.expiresAt ?? raw.expiryDate, true);

  // Never fallback startAt to `new Date().toISOString()` on the fly when missing, as that causes clock-skew rejection
  const createdMs = parsePromoTimestampMs(raw.createdAt, false);
  const startAtIso =
    startMs !== null
      ? new Date(startMs).toISOString()
      : createdMs !== null
      ? new Date(createdMs).toISOString()
      : new Date(0).toISOString();

  const expiresAtIso =
    expiryMs !== null
      ? new Date(expiryMs).toISOString()
      : new Date(Date.now() + 86400000 * 365).toISOString();

  return {
    id,
    code,
    normalizedCode,
    rewardType: 'fixed_amount',
    rewardAmount,
    balanceType,
    maxRedemptions,
    redemptionCount,
    maxUsesPerUser,
    minimumDeposit,
    eligibility,
    startAt: startAtIso,
    expiresAt: expiresAtIso,
    enabled,
    description: String(raw.description || ''),
    createdAt: createdMs !== null ? new Date(createdMs).toISOString() : new Date().toISOString(),
    updatedAt: String(raw.updatedAt || new Date().toISOString()),
    createdBy: String(raw.createdBy || 'admin')
  };
}

/**
 * Normalizes raw Firestore document to PromoRedemption object.
 */
export function normalizePromoRedemptionDoc(id: string, raw: Record<string, any> = {}): PromoRedemption {
  let extractedCode = normalizePromoCodeString(
    raw.code || raw.promoCode || raw.couponCode || raw.promo_code || ''
  );
  if (!extractedCode) {
    const refText = String(raw.reference || raw.description || raw.title || '');
    const m = refText.match(/promo\s*(?:code)?\s*[:\-]\s*([A-Za-z0-9_-]{3,40})/i);
    if (m?.[1]) {
      extractedCode = normalizePromoCodeString(m[1]);
    }
  }

  let extractedPromoId = String(raw.promoCodeId || raw.codeId || raw.relatedId || '').trim();
  let extractedUserId = String(
    raw.userId || raw.uid || raw.user_id || raw.playerUid || raw.playerId || ''
  ).trim();

  if ((!extractedUserId || !extractedPromoId) && id.startsWith('redempt_')) {
    const rest = id.slice('redempt_'.length);
    const lastUnderscore = rest.lastIndexOf('_');
    if (lastUnderscore > 0) {
      if (!extractedPromoId) extractedPromoId = rest.slice(0, lastUnderscore);
      if (!extractedUserId) extractedUserId = rest.slice(lastUnderscore + 1);
    }
  }

  const redeemedMs =
    parsePromoTimestampMs(raw.redeemedAt ?? raw.claimedAt ?? raw.timestamp ?? raw.createdAt ?? raw.updatedAt) ??
    Date.now();

  return {
    id,
    promoCodeId: extractedPromoId,
    code: extractedCode,
    userId: extractedUserId,
    userName: raw.userName || raw.playerName || raw.fullName || raw.name || undefined,
    userEmail: raw.userEmail || raw.email || undefined,
    freeFireName: raw.freeFireName || raw.ffName || raw.ign || undefined,
    freeFireUid: raw.freeFireUid || raw.ffUid || undefined,
    rewardAmount: Number(raw.rewardAmount ?? raw.amount ?? raw.reward ?? raw.bonusAmount ?? 0),
    balanceType: resolvePromoBalanceType(raw),
    transactionId: String(raw.transactionId || raw.txnId || raw.txId || (id.startsWith('txn_') ? id : '') || id).trim(),
    status: raw.status === 'failed' ? 'failed' : raw.status === 'reversed' ? 'reversed' : 'successful',
    redeemedAt: new Date(redeemedMs).toISOString()
  };
}

const healedPromoDocIds = new Set<string>();

function isCurrentAuthUserAdmin(): boolean {
  const u = auth.currentUser;
  if (!u || !u.email || u.emailVerified !== true) return false;
  const email = u.email.trim().toLowerCase();
  const uid = u.uid.trim();
  return (
    (uid === 'I0ZkTa5p4cgCTzpOV1tOyHLdVm82' && email === 'moinbattlehelp@gmail.com') ||
    (uid === 'gVAbMBMPTDTVBdcCNOSxNnsNe' && email === 'allgaming95110@gmail.com')
  );
}

function autoHealPromoCodeDocFieldsIfNeeded(docId: string, raw: Record<string, any> = {}): void {
  if (!isCurrentAuthUserAdmin() || healedPromoDocIds.has(docId)) return;
  const canonicalCode = normalizePromoCodeString(raw.code || raw.promoCode || raw.normalizedCode || docId);
  if (!canonicalCode) return;

  const rawCodeField = typeof raw.code === 'string' ? raw.code.trim() : '';
  const rawNormalizedField = typeof raw.normalizedCode === 'string' ? raw.normalizedCode.trim() : '';

  if (
    rawCodeField !== canonicalCode ||
    rawNormalizedField !== canonicalCode ||
    raw.amount === undefined ||
    raw.rewardAmount === undefined ||
    raw.maxUses === undefined ||
    raw.maxRedemptions === undefined ||
    raw.usedCount === undefined ||
    raw.redemptionCount === undefined ||
    raw.perUserLimit === undefined ||
    raw.maxUsesPerUser === undefined ||
    raw.active === undefined ||
    raw.enabled === undefined ||
    raw.isActive === undefined
  ) {
    healedPromoDocIds.add(docId);
    const normalized = normalizePromoCodeDoc(docId, raw);
    const patch: Record<string, any> = {
      code: canonicalCode,
      normalizedCode: canonicalCode,
      rewardAmount: normalized.rewardAmount,
      amount: normalized.rewardAmount,
      balanceType: normalized.balanceType,
      rewardType: raw.rewardType || 'fixed_amount',
      maxRedemptions: normalized.maxRedemptions,
      maxUses: normalized.maxRedemptions,
      redemptionCount: normalized.redemptionCount,
      usedCount: normalized.redemptionCount,
      maxUsesPerUser: normalized.maxUsesPerUser,
      perUserLimit: normalized.maxUsesPerUser,
      minimumDeposit: normalized.minimumDeposit,
      minRequirement: normalized.minimumDeposit,
      startAt: normalized.startAt,
      startDate: normalized.startAt,
      expiresAt: normalized.expiresAt,
      expiryDate: normalized.expiresAt,
      enabled: normalized.enabled,
      active: normalized.enabled,
      isActive: normalized.enabled,
      status: normalized.enabled ? 'active' : 'disabled'
    };
    void updateDoc(doc(db, 'promoCodes', docId), patch).catch(() => {});
  }
}

/**
 * Real-time listener for all Promo Codes in `(default)` Firestore database `promoCodes` collection.
 */
export function subscribeToPromoCodes(
  onData: (codes: PromoCode[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = 'promoCodes';
  const colRef = collection(db, path);

  const unsubscribe = onSnapshot(
    colRef,
    (snapshot) => {
      const list = snapshot.docs.map((docSnap) => {
        const raw = docSnap.data();
        autoHealPromoCodeDocFieldsIfNeeded(docSnap.id, raw);
        return normalizePromoCodeDoc(docSnap.id, raw);
      });
      list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      onData(list);
    },
    (error) => {
      console.warn('[subscribeToPromoCodes warning]:', error);
      if (onError) {
        onError(error);
      } else {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    }
  );

  return unsubscribe;
}

/**
 * Fetches all promo codes once from `promoCodes`.
 */
export async function fetchPromoCodes(): Promise<PromoCode[]> {
  const path = 'promoCodes';
  try {
    const snap = await getDocs(collection(db, path));
    const list = snap.docs.map((docSnap) => {
      const raw = docSnap.data();
      autoHealPromoCodeDocFieldsIfNeeded(docSnap.id, raw);
      return normalizePromoCodeDoc(docSnap.id, raw);
    });
    return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

/**
 * Locates a Promo Code document in `promoCodes` without assuming document ID equals promo code.
 * Handles lowercase/uppercase input, spaces, and legacy out-of-sync `normalizedCode` fields.
 */
export async function findPromoCodeDocumentInFirestore(rawCode: string): Promise<{
  id: string;
  ref: ReturnType<typeof doc>;
  rawData: Record<string, any>;
  promo: PromoCode;
} | null> {
  const normalized = normalizePromoCodeString(rawCode);
  if (!normalized) return null;

  // 1. Check queries (`normalizedCode == normalized`, `code == normalized`) and direct doc ID in parallel
  const [normSnap, codeSnap, directDocSnap] = await Promise.all([
    getDocs(query(collection(db, 'promoCodes'), where('normalizedCode', '==', normalized), limit(5))).catch(() => null),
    getDocs(query(collection(db, 'promoCodes'), where('code', '==', normalized), limit(5))).catch(() => null),
    getDoc(doc(db, 'promoCodes', normalized)).catch(() => null)
  ]);

  const candidatesMap = new Map<string, Record<string, any>>();

  if (directDocSnap && directDocSnap.exists()) {
    candidatesMap.set(directDocSnap.id, directDocSnap.data());
  }
  if (codeSnap && !codeSnap.empty) {
    codeSnap.docs.forEach((d) => candidatesMap.set(d.id, d.data()));
  }
  if (normSnap && !normSnap.empty) {
    normSnap.docs.forEach((d) => candidatesMap.set(d.id, d.data()));
  }

  // 2. Fallback: scan `promoCodes` collection for case-insensitive / trimmed match
  if (candidatesMap.size === 0) {
    const allSnap = await getDocs(collection(db, 'promoCodes'));
    for (const d of allSnap.docs) {
      const data = d.data();
      const codeNorm = normalizePromoCodeString(data.code || data.promoCode || '');
      const normField = normalizePromoCodeString(data.normalizedCode || '');
      const idNorm = normalizePromoCodeString(d.id);
      if (codeNorm === normalized || normField === normalized || idNorm === normalized) {
        candidatesMap.set(d.id, data);
      }
    }
  }

  if (candidatesMap.size === 0) return null;

  const matches = Array.from(candidatesMap.entries()).map(([docId, rawData]) => {
    autoHealPromoCodeDocFieldsIfNeeded(docId, rawData);
    return {
      id: docId,
      ref: doc(db, 'promoCodes', docId),
      rawData,
      promo: normalizePromoCodeDoc(docId, rawData)
    };
  });

  // Prefer exact `code` match first, then enabled status
  matches.sort((a, b) => {
    const aExact = a.promo.code === normalized ? 1 : 0;
    const bExact = b.promo.code === normalized ? 1 : 0;
    if (aExact !== bExact) return bExact - aExact;
    return (b.promo.enabled ? 1 : 0) - (a.promo.enabled ? 1 : 0);
  });
  return matches[0];
}

/**
 * Creates a new Promo Code with unique code enforcement in `promoCodes`.
 */
export async function createPromoCode(
  promo: Omit<PromoCode, 'id' | 'createdAt' | 'updatedAt' | 'redemptionCount' | 'normalizedCode'>
): Promise<string> {
  const path = 'promoCodes';
  const currentUser = requireAuthenticatedAdmin('creating promo code');
  await currentUser.getIdToken();
  const normalized = normalizePromoCodeString(promo.code);

  if (!isValidPromoCodeFormat(normalized)) {
    throw new Error('Promo code must be 3-40 characters long and contain only letters, numbers, hyphens, and underscores.');
  }

  if (promo.rewardAmount <= 0) {
    throw new Error('Reward amount must be greater than 0.');
  }

  if (promo.maxRedemptions <= 0) {
    throw new Error('Maximum total users must be greater than 0.');
  }

  // Check unique code across collection (without assuming document ID equals code)
  const existingMatch = await findPromoCodeDocumentInFirestore(normalized);
  if (existingMatch) {
    throw new Error(`Promo code "${normalized}" already exists. Please choose a unique code.`);
  }

  const promoId = 'promo_' + normalized.replace(/[^A-Z0-9]/g, '_') + '_' + Date.now();
  const nowIso = new Date().toISOString();
  const isEnabled = promo.enabled !== false;
  const maxRedemptions = Math.max(1, Number(promo.maxRedemptions));
  const maxUsesPerUser = Math.max(1, Number(promo.maxUsesPerUser || 1));
  const minimumDeposit = Math.max(0, Number(promo.minimumDeposit || 0));

  const parsedStartMs = parsePromoTimestampMs(promo.startAt, false);
  const startAt = parsedStartMs !== null ? new Date(parsedStartMs).toISOString() : nowIso;

  const parsedExpiryMs = parsePromoTimestampMs(promo.expiresAt, true);
  const expiresAt =
    parsedExpiryMs !== null
      ? new Date(parsedExpiryMs).toISOString()
      : new Date(Date.now() + 86400000 * 30).toISOString();

  const firestoreData: Record<string, any> = {
    id: promoId,
    code: normalized,
    normalizedCode: normalized,
    rewardType: 'fixed_amount',
    rewardAmount: Number(promo.rewardAmount),
    amount: Number(promo.rewardAmount),
    balanceType: promo.balanceType || 'bonus',
    maxRedemptions,
    maxUses: maxRedemptions,
    redemptionCount: 0,
    usedCount: 0,
    maxUsesPerUser,
    perUserLimit: maxUsesPerUser,
    minimumDeposit,
    minRequirement: minimumDeposit,
    eligibility: promo.eligibility || 'all',
    startAt,
    startDate: startAt,
    expiresAt,
    expiryDate: expiresAt,
    enabled: isEnabled,
    isActive: isEnabled,
    active: isEnabled,
    status: isEnabled ? 'active' : 'disabled',
    description: promo.description || '',
    redeemedBy: [],
    usedBy: [],
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy: currentUser.email || currentUser.uid
  };

  try {
    await setDoc(doc(db, path, promoId), firestoreData);
    await logAdminAction(
      'CREATE_PROMO_CODE',
      'promoCodes',
      promoId,
      `Created promo code: ${normalized} (₹${promo.rewardAmount} ${promo.balanceType})`,
      {},
      firestoreData
    );
    return promoId;
  } catch (error) {
    console.error('[PromoCodeCreateError] Failed to create promo code:', { normalized, error });
    handleFirestoreError(error, OperationType.CREATE, `${path}/${promoId}`);
  }
}

/**
 * Updates an existing Promo Code and keeps all backward-compatible fields synchronized.
 */
export async function updatePromoCode(
  promoId: string,
  updates: Partial<Omit<PromoCode, 'id' | 'createdAt' | 'normalizedCode'>>
): Promise<void> {
  requireAuthenticatedAdmin('updating promo code');
  const path = 'promoCodes';
  const promoRef = doc(db, path, promoId);
  const nowIso = new Date().toISOString();

  try {
    const snap = await getDoc(promoRef);
    if (!snap.exists()) {
      throw new Error('Promo code not found.');
    }
    const prevData = snap.data();

    const payload: Record<string, any> = {
      ...updates,
      updatedAt: nowIso
    };

    const resolvedCode = normalizePromoCodeString(updates.code || prevData.code || prevData.normalizedCode || promoId);
    if (!isValidPromoCodeFormat(resolvedCode)) {
      throw new Error('Promo code must be 3-40 characters long and contain only letters, numbers, hyphens, and underscores.');
    }
    payload.code = resolvedCode;
    payload.normalizedCode = resolvedCode;

    if (updates.rewardAmount !== undefined) {
      payload.rewardAmount = Number(updates.rewardAmount);
      payload.amount = Number(updates.rewardAmount);
    }
    if (updates.maxRedemptions !== undefined) {
      payload.maxRedemptions = Math.max(1, Number(updates.maxRedemptions));
      payload.maxUses = Math.max(1, Number(updates.maxRedemptions));
    }
    if (updates.maxUsesPerUser !== undefined) {
      payload.maxUsesPerUser = Math.max(1, Number(updates.maxUsesPerUser));
      payload.perUserLimit = Math.max(1, Number(updates.maxUsesPerUser));
    }
    if (updates.minimumDeposit !== undefined) {
      payload.minimumDeposit = Math.max(0, Number(updates.minimumDeposit));
      payload.minRequirement = Math.max(0, Number(updates.minimumDeposit));
    }
    if (updates.startAt !== undefined) {
      const startMs = parsePromoTimestampMs(updates.startAt, false);
      const startIso = startMs !== null ? new Date(startMs).toISOString() : updates.startAt;
      payload.startAt = startIso;
      payload.startDate = startIso;
    }
    if (updates.expiresAt !== undefined) {
      const expMs = parsePromoTimestampMs(updates.expiresAt, true);
      const expIso = expMs !== null ? new Date(expMs).toISOString() : updates.expiresAt;
      payload.expiresAt = expIso;
      payload.expiryDate = expIso;
    }
    if (updates.enabled !== undefined) {
      payload.enabled = Boolean(updates.enabled);
      payload.isActive = Boolean(updates.enabled);
      payload.active = Boolean(updates.enabled);
      payload.status = updates.enabled ? 'active' : 'disabled';
    }

    await updateDoc(promoRef, payload);
    await logAdminAction(
      'UPDATE_PROMO_CODE',
      'promoCodes',
      promoId,
      `Updated promo code: ${resolvedCode}`,
      prevData,
      payload
    );
  } catch (error) {
    console.error('[PromoCodeUpdateError] Failed to update promo code:', { promoId, error });
    handleFirestoreError(error, OperationType.UPDATE, `${path}/${promoId}`);
  }
}

/**
 * Toggles Promo Code active status (Enable / Disable).
 */
export async function togglePromoCodeStatus(promoId: string, enabled: boolean): Promise<void> {
  requireAuthenticatedAdmin('toggling promo code status');
  const path = 'promoCodes';
  const promoRef = doc(db, path, promoId);
  const nowIso = new Date().toISOString();

  try {
    await updateDoc(promoRef, {
      enabled,
      isActive: enabled,
      active: enabled,
      status: enabled ? 'active' : 'disabled',
      updatedAt: nowIso
    });
    await logAdminAction(
      enabled ? 'ENABLE_PROMO_CODE' : 'DISABLE_PROMO_CODE',
      'promoCodes',
      promoId,
      `Promo code ${enabled ? 'enabled' : 'disabled'}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${path}/${promoId}`);
  }
}

/**
 * Deletes a Promo Code document.
 */
export async function deletePromoCode(promoId: string): Promise<void> {
  requireAuthenticatedAdmin('deleting promo code');
  const path = 'promoCodes';
  const promoRef = doc(db, path, promoId);

  try {
    const snap = await getDoc(promoRef);
    const prevData = snap.exists() ? snap.data() : {};
    await deleteDoc(promoRef);
    await logAdminAction(
      'DELETE_PROMO_CODE',
      'promoCodes',
      promoId,
      `Deleted promo code: ${prevData.code || promoId}`,
      prevData,
      {}
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${path}/${promoId}`);
  }
}

/**
 * Bulk generates unique promo codes.
 */
export async function bulkGeneratePromoCodes(params: {
  prefix: string;
  count: number;
  rewardAmount: number;
  balanceType: PromoBalanceType;
  maxRedemptions: number;
  expiresAt: string;
  startAt?: string;
  maxUsesPerUser?: number;
  minimumDeposit?: number;
  eligibility?: PromoEligibility;
  description?: string;
}): Promise<string[]> {
  const path = 'promoCodes';
  const currentUser = requireAuthenticatedAdmin('bulk generating promo codes');
  const cleanPrefix = normalizePromoCodeString(params.prefix || 'MOIN');
  const nowIso = new Date().toISOString();
  const parsedStartMs = parsePromoTimestampMs(params.startAt, false);
  const startAt = parsedStartMs !== null ? new Date(parsedStartMs).toISOString() : nowIso;
  const parsedExpiryMs = parsePromoTimestampMs(params.expiresAt, true);
  const expiresAt =
    parsedExpiryMs !== null ? new Date(parsedExpiryMs).toISOString() : params.expiresAt;

  if (params.count < 1 || params.count > 500) {
    throw new Error('Can generate between 1 and 500 codes at once.');
  }

  // Fetch all existing normalized codes to guarantee uniqueness
  const existingCodesSet = new Set<string>();
  try {
    const snap = await getDocs(collection(db, path));
    snap.docs.forEach((d) => {
      const c = normalizePromoCodeString(d.data().code || d.data().normalizedCode || d.id);
      if (c) existingCodesSet.add(c);
    });
  } catch (e) {
    console.warn('Could not read existing codes for bulk check:', e);
  }

  const generatedCodes: string[] = [];
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  const batch = writeBatch(db);
  const maxRedemptions = Math.max(1, Number(params.maxRedemptions || 1));
  const maxUsesPerUser = Math.max(1, Number(params.maxUsesPerUser || 1));
  const minimumDeposit = Math.max(0, Number(params.minimumDeposit || 0));

  for (let i = 0; i < params.count; i++) {
    let uniqueCode = '';
    let attempts = 0;

    while (attempts < 50) {
      let randPart = '';
      for (let c = 0; c < 4; c++) {
        randPart += chars.charAt(Math.floor(Math.random() * chars.length));
      }
      uniqueCode = `${cleanPrefix}-${randPart}`;
      if (!existingCodesSet.has(uniqueCode)) {
        existingCodesSet.add(uniqueCode);
        break;
      }
      attempts++;
    }

    if (!uniqueCode) {
      uniqueCode = `${cleanPrefix}-${Date.now().toString(36).toUpperCase()}${i}`;
    }

    const docId = `promo_${uniqueCode.replace(/[^A-Z0-9]/g, '_')}_${Date.now()}`;
    generatedCodes.push(uniqueCode);

    const data: Record<string, any> = {
      id: docId,
      code: uniqueCode,
      normalizedCode: uniqueCode,
      rewardType: 'fixed_amount',
      rewardAmount: Number(params.rewardAmount),
      amount: Number(params.rewardAmount),
      balanceType: params.balanceType || 'bonus',
      maxRedemptions,
      maxUses: maxRedemptions,
      redemptionCount: 0,
      usedCount: 0,
      maxUsesPerUser,
      perUserLimit: maxUsesPerUser,
      minimumDeposit,
      minRequirement: minimumDeposit,
      eligibility: params.eligibility || 'all',
      startAt,
      startDate: startAt,
      expiresAt,
      expiryDate: expiresAt,
      enabled: true,
      isActive: true,
      active: true,
      status: 'active',
      description: params.description || `Bulk generated under prefix ${cleanPrefix}`,
      redeemedBy: [],
      usedBy: [],
      createdAt: nowIso,
      updatedAt: nowIso,
      createdBy: currentUser?.email || 'admin'
    };

    batch.set(doc(db, path, docId), data);
  }

  try {
    await batch.commit();
    await logAdminAction(
      'BULK_GENERATE_PROMO_CODES',
      'promoCodes',
      'bulk',
      `Generated ${generatedCodes.length} codes with prefix: ${cleanPrefix} (₹${params.rewardAmount} each)`
    );
    return generatedCodes;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

/**
 * Fetches redemption history records across all redemption, claim, promo-transaction,
 * and promoCodes.redeemedBy/usedBy sources without failing if optional collections are restricted.
 */
export async function fetchPromoRedemptions(promoCodeId?: string): Promise<PromoRedemption[]> {
  if (!auth.currentUser) return [];

  const promoById = new Map<string, { raw: Record<string, any>; promo: PromoCode }>();
  const promoByCode = new Map<string, { raw: Record<string, any>; promo: PromoCode }>();

  // 1. Load promoCodes catalog to resolve missing codes/amounts and inspect redeemedBy/usedBy arrays
  const promoDocsSnap = await getDocs(collection(db, 'promoCodes')).catch(() => null);
  if (promoDocsSnap) {
    promoDocsSnap.docs.forEach((d) => {
      const raw = d.data() || {};
      const promo = normalizePromoCodeDoc(d.id, raw);
      promoById.set(d.id, { raw, promo });
      if (promo.code) promoByCode.set(promo.code, { raw, promo });
      if (promo.normalizedCode) promoByCode.set(promo.normalizedCode, { raw, promo });
    });
  }

  const targetPromoEntry = promoCodeId ? promoById.get(promoCodeId) : undefined;
  const targetNormalizedCode = targetPromoEntry?.promo.code || (promoCodeId ? normalizePromoCodeString(promoCodeId) : '');

  const isPromoTransaction = (raw: Record<string, any>): boolean => {
    const src = String(raw.source || raw.category || '').toLowerCase();
    const typ = String(raw.type || raw.transactionType || '').toLowerCase();
    const ref = String(raw.reference || raw.description || '').toLowerCase();
    return (
      src === 'promo_code' ||
      src === 'promo' ||
      typ === 'promo_reward' ||
      typ.includes('promo') ||
      ref.includes('promo') ||
      Boolean(raw.promoCode || raw.promoCodeId)
    );
  };

  // 2. Query all direct redemption/claim/usage/transaction collections in parallel (permission-resilient)
  const directCollections = [
    'promoRedemptions',
    'promo_redemptions',
    'promoClaims',
    'promo_claims',
    'redeemedPromoCodes',
    'promoUserUsage'
  ];
  const txnCollections = ['transactions', 'walletTransactions', 'wallet_transactions'];

  const [directSnaps, txnSnaps, subColRecords] = await Promise.all([
    Promise.all(directCollections.map((colName) => getDocs(collection(db, colName)).catch(() => null))),
    Promise.all(txnCollections.map((colName) => getDocs(collection(db, colName)).catch(() => null))),
    Promise.all(
      Array.from(promoById.keys())
        .slice(0, 60)
        .map(async (pid) => {
          const [subRed, subClaims] = await Promise.all([
            getDocs(collection(db, 'promoCodes', pid, 'redemptions')).catch(() => null),
            getDocs(collection(db, 'promoCodes', pid, 'claims')).catch(() => null)
          ]);
          const rows: Array<{ id: string; raw: Record<string, any>; priority: number }> = [];
          subRed?.docs.forEach((d) =>
            rows.push({ id: `${pid}_${d.id}`, raw: { promoCodeId: pid, ...(d.data() || {}) }, priority: 3 })
          );
          subClaims?.docs.forEach((d) =>
            rows.push({ id: `${pid}_${d.id}`, raw: { promoCodeId: pid, ...(d.data() || {}) }, priority: 3 })
          );
          return rows;
        })
    )
  ]);

  const deduped = new Map<string, { item: PromoRedemption; priority: number }>();
  const coveredPairs = new Set<string>();

  const registerRecord = (id: string, raw: Record<string, any>, priority: number) => {
    const normalized = normalizePromoRedemptionDoc(id, raw);
    const catalogMatch =
      (normalized.promoCodeId && promoById.get(normalized.promoCodeId)) ||
      (normalized.code && promoByCode.get(normalized.code)) ||
      undefined;

    if (catalogMatch) {
      if (!normalized.promoCodeId) normalized.promoCodeId = catalogMatch.promo.id;
      if (!normalized.code) normalized.code = catalogMatch.promo.code;
      if (!normalized.rewardAmount || normalized.rewardAmount <= 0) {
        normalized.rewardAmount = catalogMatch.promo.rewardAmount;
      }
      if (!raw.balanceType && !raw.walletType) {
        normalized.balanceType = catalogMatch.promo.balanceType;
      }
    }

    if (!normalized.userId && !normalized.code && !normalized.promoCodeId) return;

    const codeKey = normalized.code || normalized.promoCodeId || 'UNKNOWN';
    if (normalized.userId) {
      coveredPairs.add(`${codeKey}__${normalized.userId}`);
      if (normalized.promoCodeId) coveredPairs.add(`${normalized.promoCodeId}__${normalized.userId}`);
    }

    const useNo = Number(raw.useNumber || raw.usedCount || 1) || 1;
    const dedupeKey =
      normalized.transactionId &&
      normalized.transactionId !== '—' &&
      normalized.transactionId !== id &&
      normalized.transactionId.startsWith('txn_')
        ? `txn:${normalized.transactionId}`
        : `pair:${codeKey}:${normalized.userId || id}:${useNo}`;

    const existing = deduped.get(dedupeKey);
    if (!existing || priority >= existing.priority) {
      const merged: PromoRedemption = existing
        ? {
            ...existing.item,
            ...normalized,
            userName: normalized.userName || existing.item.userName,
            userEmail: normalized.userEmail || existing.item.userEmail,
            freeFireName: normalized.freeFireName || existing.item.freeFireName,
            freeFireUid: normalized.freeFireUid || existing.item.freeFireUid,
            code: normalized.code || existing.item.code,
            promoCodeId: normalized.promoCodeId || existing.item.promoCodeId,
            rewardAmount: normalized.rewardAmount > 0 ? normalized.rewardAmount : existing.item.rewardAmount,
            transactionId:
              normalized.transactionId && normalized.transactionId !== id
                ? normalized.transactionId
                : existing.item.transactionId
          }
        : normalized;
      deduped.set(dedupeKey, { item: merged, priority });
    }
  };

  directSnaps.forEach((snap, idx) => {
    if (!snap) return;
    // Give promoRedemptions highest priority (4), claims/others (3), promoUserUsage (2)
    const priority = idx === 0 ? 4 : idx === 5 ? 2 : 3;
    snap.docs.forEach((d) => registerRecord(d.id, d.data() || {}, priority));
  });

  subColRecords.flat().forEach((row) => registerRecord(row.id, row.raw, row.priority));

  txnSnaps.forEach((snap) => {
    if (!snap) return;
    snap.docs.forEach((d) => {
      const raw = d.data() || {};
      if (!isPromoTransaction(raw)) return;
      registerRecord(d.id, { ...raw, transactionId: raw.transactionId || d.id }, 3);
    });
  });

  // 3. Last-mile fallback from promoCodes.redeemedBy / usedBy / claimedBy arrays
  promoById.forEach(({ raw, promo }) => {
    const uidPool = [
      ...(Array.isArray(raw.redeemedBy) ? raw.redeemedBy : []),
      ...(Array.isArray(raw.usedBy) ? raw.usedBy : []),
      ...(Array.isArray(raw.claimedBy) ? raw.claimedBy : []),
      ...(Array.isArray(raw.redeemedUsers) ? raw.redeemedUsers : []),
      ...(Array.isArray(raw.claimedUsers) ? raw.claimedUsers : [])
    ];
    uidPool.forEach((entry) => {
      const uid =
        typeof entry === 'string'
          ? entry.trim()
          : typeof entry === 'object' && entry !== null
          ? String((entry as any).userId || (entry as any).uid || '').trim()
          : '';
      if (!uid) return;
      if (coveredPairs.has(`${promo.code}__${uid}`) || coveredPairs.has(`${promo.id}__${uid}`)) {
        return;
      }
      registerRecord(
        `code_${promo.id}_${uid}`,
        {
          promoCodeId: promo.id,
          code: promo.code,
          userId: uid,
          rewardAmount: promo.rewardAmount,
          balanceType: promo.balanceType,
          transactionId: '—',
          status: 'successful',
          redeemedAt: raw.lastRedeemedAt || raw.updatedAt || raw.createdAt || new Date().toISOString()
        },
        1
      );
    });
  });

  let results = Array.from(deduped.values()).map((entry) => entry.item);

  if (promoCodeId) {
    results = results.filter(
      (r) =>
        r.promoCodeId === promoCodeId ||
        (targetNormalizedCode && normalizePromoCodeString(r.code) === targetNormalizedCode)
    );
  }

  return results.sort((a, b) => new Date(b.redeemedAt).getTime() - new Date(a.redeemedAt).getTime());
}

/**
 * Real-time listener for redemption history across all supported collections.
 */
export function subscribeToPromoRedemptions(
  onData: (redemptions: PromoRedemption[]) => void,
  promoCodeId?: string,
  _onError?: (err: Error) => void
): () => void {
  if (!auth.currentUser) {
    onData([]);
    return () => {};
  }

  let disposed = false;
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;

  const triggerSync = () => {
    if (disposed) return;
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      void fetchPromoRedemptions(promoCodeId)
        .then((list) => {
          if (!disposed) onData(list);
        })
        .catch(() => {
          // Non-fatal; partial sources still preserved
        });
    }, 120);
  };

  // Immediate initial fetch
  void fetchPromoRedemptions(promoCodeId)
    .then((list) => {
      if (!disposed) onData(list);
    })
    .catch(() => {});

  // Watch key collections so User App & Admin Web redemptions appear in real time
  const watchedCollections = ['promoRedemptions', 'promo_redemptions', 'promoCodes', 'transactions'];
  const unsubs = watchedCollections.map((colName) =>
    onSnapshot(
      collection(db, colName),
      () => triggerSync(),
      () => {
        // Ignore individual collection permission errors; remaining collections keep working
      }
    )
  );

  return () => {
    disposed = true;
    if (refreshTimer) clearTimeout(refreshTimer);
    unsubs.forEach((unsub) => unsub());
  };
}

const CANONICAL_PROMO_ERROR_MESSAGES = new Set<string>([
  'Invalid Promo Code',
  'Promo Code Expired',
  'Promo Code Not Active',
  'Usage Limit Reached',
  'Already Redeemed',
  'Minimum Deposit Required',
  'Network Error',
  'Server Temporarily Unavailable'
]);

export function mapToCanonicalPromoErrorMessage(err: unknown): string {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'Network Error';
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  if (CANONICAL_PROMO_ERROR_MESSAGES.has(msg)) {
    return msg;
  }
  const lower = msg.toLowerCase();
  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network error') ||
    lower.includes('client is offline') ||
    lower.includes('internet')
  ) {
    return 'Network Error';
  }
  if (lower.includes('already redeemed') || lower.includes('per-user limit') || lower.includes('already claimed')) {
    return 'Already Redeemed';
  }
  if (lower.includes('expired')) {
    return 'Promo Code Expired';
  }
  if (lower.includes('not active') || lower.includes('disabled') || lower.includes('starts on')) {
    return 'Promo Code Not Active';
  }
  if (lower.includes('usage limit') || lower.includes('maximum total redemptions') || lower.includes('fully used')) {
    return 'Usage Limit Reached';
  }
  if (lower.includes('minimum') && lower.includes('deposit')) {
    return 'Minimum Deposit Required';
  }
  if (
    lower.includes('does not exist') ||
    lower.includes('no longer exists') ||
    lower.includes('invalid promo code') ||
    lower.includes('enter a valid promo code')
  ) {
    return 'Invalid Promo Code';
  }
  return 'Server Temporarily Unavailable';
}

/**
 * Validates a Promo Code for a user without redeeming it, returning exact canonical error messages.
 */
export async function validatePromoCodeForUser(params: {
  code: string;
  userId: string;
}): Promise<{
  valid: boolean;
  promoCodeId?: string;
  code?: string;
  normalizedCode?: string;
  rewardAmount?: number;
  balanceType?: PromoBalanceType;
  errorCode?: PromoErrorCode;
  message: string;
}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      valid: false,
      errorCode: 'NETWORK_ERROR',
      message: 'Network Error'
    };
  }

  const normalized = normalizePromoCodeString(params.code);
  if (!normalized || !isValidPromoCodeFormat(normalized)) {
    return {
      valid: false,
      errorCode: 'INVALID_PROMO_CODE',
      message: 'Invalid Promo Code'
    };
  }

  // 1. Try trusted backend validation endpoint first when running in browser
  try {
    const token = await auth.currentUser?.getIdToken().catch(() => undefined);
    if (typeof window !== 'undefined') {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const resp = await fetch('/api/promo-codes/validate', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          code: normalized,
          userId: params.userId
        })
      });
      const payload = await resp.json().catch(() => ({}));
      if (resp.ok && payload.valid) {
        return {
          valid: true,
          promoCodeId: payload.promoCodeId,
          code: payload.code,
          normalizedCode: payload.normalizedCode || payload.code || normalized,
          rewardAmount: Number(payload.rewardAmount || 0),
          balanceType: payload.balanceType || 'bonus',
          message: payload.message || `Valid Promo Code! ₹${payload.rewardAmount} (${payload.balanceType})`
        };
      }
      if (resp.status === 400 || resp.status === 404 || resp.status === 409) {
        return {
          valid: false,
          errorCode: (payload.errorCode as PromoErrorCode) || 'INVALID_PROMO_CODE',
          message: payload.error || payload.message || 'Invalid Promo Code'
        };
      }
      if (resp.status >= 500) {
        return {
          valid: false,
          errorCode: 'SERVER_TEMPORARILY_UNAVAILABLE',
          message: 'Server Temporarily Unavailable'
        };
      }
    }
  } catch {
    // Fall back to direct Firestore validation
  }

  // 2. Direct Firestore validation against `promoCodes` in `(default)` database
  const match = await findPromoCodeDocumentInFirestore(normalized);
  if (!match) {
    return {
      valid: false,
      errorCode: 'INVALID_PROMO_CODE',
      message: 'Invalid Promo Code'
    };
  }

  const { id: promoId, rawData, promo: promoData } = match;
  const nowMs = Date.now();

  if (!promoData.enabled) {
    return {
      valid: false,
      promoCodeId: promoId,
      code: promoData.code,
      normalizedCode: promoData.normalizedCode,
      errorCode: 'PROMO_CODE_NOT_ACTIVE',
      message: 'Promo Code Not Active'
    };
  }

  const startMs = parsePromoTimestampMs(rawData.startAt ?? rawData.startDate, false) ?? 0;
  const expiryMs = parsePromoTimestampMs(rawData.expiresAt ?? rawData.expiryDate, true) ?? Infinity;

  if (startMs > 0 && nowMs + 60000 < startMs) {
    return {
      valid: false,
      promoCodeId: promoId,
      code: promoData.code,
      normalizedCode: promoData.normalizedCode,
      errorCode: 'PROMO_CODE_NOT_ACTIVE',
      message: 'Promo Code Not Active'
    };
  }
  if (nowMs > expiryMs) {
    return {
      valid: false,
      promoCodeId: promoId,
      code: promoData.code,
      normalizedCode: promoData.normalizedCode,
      errorCode: 'PROMO_CODE_EXPIRED',
      message: 'Promo Code Expired'
    };
  }

  const baseRedemptionRef = doc(db, 'promoRedemptions', `redempt_${promoId}_${params.userId}`);
  const userUsageRef = doc(db, 'promoUserUsage', `${promoId}_${params.userId}`);
  const walletRef = doc(db, 'wallets', params.userId);

  const [redemptionSnap, usageSnap, walletSnap] = await Promise.all([
    getDoc(baseRedemptionRef).catch(() => null),
    getDoc(userUsageRef).catch(() => null),
    getDoc(walletRef).catch(() => null)
  ]);

  const countFromRedemption =
    redemptionSnap && redemptionSnap.exists() && redemptionSnap.data()?.status !== 'failed'
      ? Math.max(1, Number(redemptionSnap.data()?.useNumber || 1))
      : 0;
  const countFromUsage =
    usageSnap && usageSnap.exists() ? Math.max(0, Number(usageSnap.data()?.usedCount || 0)) : 0;
  const inRedeemedBy =
    (Array.isArray(rawData.redeemedBy) && rawData.redeemedBy.includes(params.userId)) ||
    (Array.isArray(rawData.usedBy) && rawData.usedBy.includes(params.userId))
      ? 1
      : 0;

  const priorUses = Math.max(countFromRedemption, countFromUsage, inRedeemedBy);
  if (priorUses >= promoData.maxUsesPerUser) {
    return {
      valid: false,
      promoCodeId: promoId,
      code: promoData.code,
      normalizedCode: promoData.normalizedCode,
      errorCode: 'ALREADY_REDEEMED',
      message: 'Already Redeemed'
    };
  }

  if (promoData.maxRedemptions > 0 && promoData.redemptionCount >= promoData.maxRedemptions) {
    return {
      valid: false,
      promoCodeId: promoId,
      code: promoData.code,
      normalizedCode: promoData.normalizedCode,
      errorCode: 'USAGE_LIMIT_REACHED',
      message: 'Usage Limit Reached'
    };
  }

  if (!promoData.rewardAmount || promoData.rewardAmount <= 0) {
    return {
      valid: false,
      promoCodeId: promoId,
      code: promoData.code,
      normalizedCode: promoData.normalizedCode,
      errorCode: 'PROMO_CODE_NOT_ACTIVE',
      message: 'Promo Code Not Active'
    };
  }

  if (promoData.minimumDeposit > 0) {
    const userDeposited = Number(walletSnap?.exists() ? walletSnap.data()?.totalDeposits || 0 : 0);
    if (userDeposited < promoData.minimumDeposit) {
      return {
        valid: false,
        promoCodeId: promoId,
        code: promoData.code,
        normalizedCode: promoData.normalizedCode,
        errorCode: 'MINIMUM_DEPOSIT_REQUIRED',
        message: 'Minimum Deposit Required'
      };
    }
  }

  return {
    valid: true,
    promoCodeId: promoId,
    code: promoData.code,
    normalizedCode: promoData.normalizedCode,
    rewardAmount: promoData.rewardAmount,
    balanceType: promoData.balanceType,
    message: `Valid Promo Code! ₹${promoData.rewardAmount} will be credited to ${promoData.balanceType} balance.`
  };
}

/**
 * ATOMIC PROMO CODE REDEMPTION ENGINE
 * 1. Executes via trusted server endpoint `/api/promo-codes/redeem` when available.
 * 2. Falls back to atomic Firestore `runTransaction` on `(default)` database:
 *    - PHASE 1: Read ALL required documents first (promoRef, baseRedemptionRef, userUsageRef, walletRef, userRef).
 *    - PHASE 2: Validate all constraints with exact canonical error messages.
 *    - PHASE 3: Execute ALL writes atomically after all reads are finished.
 */
export async function redeemPromoCode(params: {
  code: string;
  userId: string;
  userName?: string;
  userEmail?: string;
  freeFireName?: string;
  freeFireUid?: string;
  idempotencyKey?: string;
}): Promise<{
  success: boolean;
  rewardAmount: number;
  balanceType: PromoBalanceType;
  transactionId: string;
  previousBalance?: number;
  newBalance?: number;
  redemptionCount?: number;
  message: string;
}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Network Error');
  }

  const normalized = normalizePromoCodeString(params.code);
  if (!normalized || !isValidPromoCodeFormat(normalized)) {
    throw new Error('Invalid Promo Code');
  }

  if (!params.userId || params.userId === '—') {
    throw new Error('Invalid User ID provided for redemption.');
  }

  // 1. Trusted backend redemption first (enforces server validation, atomic reward read, idempotency)
  try {
    const token = await auth.currentUser?.getIdToken().catch(() => undefined);
    if (token) {
      const resp = await fetch('/api/promo-codes/redeem', {
        method: 'POST',
        credentials: 'include',
        headers: buildAdminApiHeaders(token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          code: normalized,
          userId: params.userId,
          userName: params.userName,
          userEmail: params.userEmail,
          freeFireName: params.freeFireName,
          freeFireUid: params.freeFireUid,
          idempotencyKey: params.idempotencyKey
        })
      });

      const payload = await resp.json().catch(() => ({}));
      if (resp.ok && (payload.ok || payload.success)) {
        void logAdminAction(
          'REDEEM_PROMO_CODE',
          'promoCodes',
          payload.promoCodeId || normalized,
          `Redeemed ${payload.code || normalized} for user ${params.userId}: +₹${payload.rewardAmount} (${payload.balanceType})`
        );
        return {
          success: true,
          rewardAmount: Number(payload.rewardAmount),
          balanceType: (payload.balanceType as PromoBalanceType) || 'bonus',
          transactionId: String(payload.transactionId || ''),
          previousBalance: payload.previousBalance !== undefined ? Number(payload.previousBalance) : undefined,
          newBalance: payload.newBalance !== undefined ? Number(payload.newBalance) : undefined,
          redemptionCount: payload.redemptionCount !== undefined ? Number(payload.redemptionCount) : undefined,
          message:
            payload.message ||
            `Promo code "${payload.code || normalized}" successfully redeemed! ₹${payload.rewardAmount} credited to ${payload.balanceType} balance.`
        };
      }

      if (resp.status === 400 || resp.status === 404 || resp.status === 409) {
        throw new Error(payload.error || payload.message || 'Invalid Promo Code');
      }
    }
  } catch (serverErr) {
    if (serverErr instanceof Error && CANONICAL_PROMO_ERROR_MESSAGES.has(serverErr.message)) {
      throw serverErr;
    }
  }

  // 2. Locate the Promo Code document in `promoCodes` without assuming document ID equals promo code
  let matchedPromo: Awaited<ReturnType<typeof findPromoCodeDocumentInFirestore>> = null;
  try {
    matchedPromo = await findPromoCodeDocumentInFirestore(normalized);
  } catch (lookupErr) {
    throw new Error(mapToCanonicalPromoErrorMessage(lookupErr));
  }

  if (!matchedPromo) {
    throw new Error('Invalid Promo Code');
  }

  const promoId = matchedPromo.id;
  const promoRef = matchedPromo.ref;
  const walletRef = doc(db, 'wallets', params.userId);
  const userRef = doc(db, 'users', params.userId);

  const baseRedemptionId = `redempt_${promoId}_${params.userId}`;
  const baseRedemptionRef = doc(db, 'promoRedemptions', baseRedemptionId);
  const userUsageRef = doc(db, 'promoUserUsage', `${promoId}_${params.userId}`);

  let finalReward = 0;
  let finalBalanceType: PromoBalanceType = 'bonus';
  let finalPrevBal = 0;
  let finalNewBal = 0;
  let finalNextTotalUsed = 0;
  let finalTxnId = '';
  let finalTxnRecord: Record<string, any> | null = null;
  let finalUserUpdate: Record<string, any> | null = null;
  let finalUsageRecord: Record<string, any> | null = null;

  try {
    await runTransaction(db, async (transaction) => {
      // ==========================================================
      // PHASE 1: ALL TRANSACTION READS FIRST (NEVER WRITE -> READ)
      // ==========================================================
      const [
        livePromoSnap,
        existingRedemptionSnap,
        existingUsageSnap,
        walletSnap,
        userSnap
      ] = await Promise.all([
        transaction.get(promoRef),
        transaction.get(baseRedemptionRef),
        transaction.get(userUsageRef),
        transaction.get(walletRef),
        transaction.get(userRef)
      ]);

      // ==========================================================
      // PHASE 2: VALIDATE ALL CONSTRAINTS
      // ==========================================================
      if (!livePromoSnap.exists()) {
        throw new Error('Invalid Promo Code');
      }

      const rawPromo = livePromoSnap.data() || {};
      const promoData = normalizePromoCodeDoc(livePromoSnap.id, rawPromo);
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      // 1. Validate Enabled status
      if (!promoData.enabled) {
        throw new Error('Promo Code Not Active');
      }

      // 2. Validate Start & Expiry Dates
      const startMs = parsePromoTimestampMs(rawPromo.startAt ?? rawPromo.startDate, false) ?? 0;
      const expiryMs = parsePromoTimestampMs(rawPromo.expiresAt ?? rawPromo.expiryDate, true) ?? Infinity;

      if (startMs > 0 && nowMs + 60000 < startMs) {
        throw new Error('Promo Code Not Active');
      }

      if (nowMs > expiryMs) {
        throw new Error('Promo Code Expired');
      }

      // 3. Validate Per-User Redemption Limit (prevents duplicate redemption)
      const perUserLimit = Math.max(1, Number(promoData.maxUsesPerUser || 1));
      const countFromRedemption =
        existingRedemptionSnap.exists() && existingRedemptionSnap.data()?.status !== 'failed'
          ? Math.max(1, Number(existingRedemptionSnap.data()?.useNumber || 1))
          : 0;
      const countFromUsage = existingUsageSnap.exists()
        ? Math.max(0, Number(existingUsageSnap.data()?.usedCount || 0))
        : 0;
      const inRedeemedBy =
        (Array.isArray(rawPromo.redeemedBy) && rawPromo.redeemedBy.includes(params.userId)) ||
        (Array.isArray(rawPromo.usedBy) && rawPromo.usedBy.includes(params.userId))
          ? 1
          : 0;

      const priorUses = Math.max(countFromRedemption, countFromUsage, inRedeemedBy);
      if (priorUses >= perUserLimit) {
        throw new Error('Already Redeemed');
      }

      // 4. Validate Total Redemption Quota
      const currentTotalUsed = Math.max(0, Number(promoData.redemptionCount || 0));
      if (promoData.maxRedemptions > 0 && currentTotalUsed >= promoData.maxRedemptions) {
        throw new Error('Usage Limit Reached');
      }

      // 5. Validate Reward Amount from trusted Firestore data
      if (!promoData.rewardAmount || promoData.rewardAmount <= 0) {
        throw new Error('Promo Code Not Active');
      }

      // 6. Prepare Wallet & Validate Minimum Deposit Requirement
      const currentWallet: Wallet = !walletSnap.exists()
        ? {
            userId: params.userId,
            mainBalance: 0,
            bonusBalance: 0,
            winningBalance: 0,
            totalDeposits: 0,
            totalWithdrawals: 0,
            updatedAt: nowIso
          }
        : (walletSnap.data() as Wallet);

      if (promoData.minimumDeposit > 0) {
        const userDeposited = Number(currentWallet.totalDeposits || 0);
        if (userDeposited < promoData.minimumDeposit) {
          throw new Error('Minimum Deposit Required');
        }
      }

      // 7. Calculate New Wallet Balance
      finalReward = promoData.rewardAmount;
      finalBalanceType = promoData.balanceType;

      const targetField =
        promoData.balanceType === 'main'
          ? 'mainBalance'
          : promoData.balanceType === 'winning'
          ? 'winningBalance'
          : 'bonusBalance';

      const prevBal = Math.max(0, Number(currentWallet[targetField] || 0));
      const newBal = prevBal + promoData.rewardAmount;
      finalPrevBal = prevBal;
      finalNewBal = newBal;

      const updatedWallet: Wallet = {
        ...currentWallet,
        userId: params.userId,
        mainBalance: Number(currentWallet.mainBalance || 0),
        bonusBalance: Number(currentWallet.bonusBalance || 0),
        winningBalance: Number(currentWallet.winningBalance || 0),
        totalDeposits: Number(currentWallet.totalDeposits || 0),
        totalWithdrawals: Number(currentWallet.totalWithdrawals || 0),
        [targetField]: newBal,
        updatedAt: nowIso
      };

      const nextTotalUsed = currentTotalUsed + 1;
      const nextUserUses = priorUses + 1;
      finalNextTotalUsed = nextTotalUsed;

      const safePromoId = promoId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const safeUid = params.userId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const txnId = `txn_promo_${safePromoId}_${safeUid}_${nextUserUses}`;
      finalTxnId = txnId;
      const txnRef = doc(db, 'transactions', txnId);

      const userData = userSnap.exists() ? (userSnap.data() || {}) : {};
      const resolvedUserName =
        params.userName || userData.fullName || userData.userName || userData.freeFireName || '';
      const resolvedEmail = params.userEmail || userData.email || '';
      const resolvedFfName = params.freeFireName || userData.freeFireName || userData.ffName || '';
      const resolvedFfUid = params.freeFireUid || userData.freeFireUid || userData.ffUid || '';

      // ==========================================================
      // PHASE 3: ALL TRANSACTION WRITES AFTER ALL READS
      // ==========================================================
      // WRITE 1: Update wallet
      transaction.set(walletRef, updatedWallet, { merge: true });

      if (userSnap.exists()) {
        const userUpdate: Record<string, any> = {
          [targetField]: newBal,
          updatedAt: nowIso
        };
        if (userData.walletBalance !== undefined) {
          userUpdate.walletBalance =
            Number(updatedWallet.mainBalance || 0) +
            Number(updatedWallet.bonusBalance || 0) +
            Number(updatedWallet.winningBalance || 0);
        }
        finalUserUpdate = userUpdate;
      }

      // WRITE 2: Canonical Ledger Transaction Record
      const txnRecord = {
        id: txnId,
        transactionId: txnId,
        userId: params.userId,
        userEmail: resolvedEmail,
        amount: promoData.rewardAmount,
        walletType: promoData.balanceType,
        transactionType: 'Promo Code Reward',
        type: 'promo_reward',
        source: 'promo_code',
        previousBalance: prevBal,
        newBalance: newBal,
        status: 'successful',
        reference: `Promo Code: ${promoData.code}`,
        relatedId: promoData.id,
        promoCode: promoData.code,
        promoCodeId: promoData.id,
        createdBy: 'promo_system',
        createdAt: nowIso,
        timestamp: nowIso
      };
      finalTxnRecord = txnRecord;
      transaction.set(txnRef, txnRecord);

      // WRITE 3: Increment redemptionCount & usedCount on Promo Code + keep canonical code synced
      const prevRedeemedBy = Array.isArray(rawPromo.redeemedBy) ? rawPromo.redeemedBy.map(String) : [];
      const updatedRedeemedBy = prevRedeemedBy.includes(params.userId)
        ? prevRedeemedBy
        : [...prevRedeemedBy, params.userId];

      transaction.update(promoRef, {
        redemptionCount: nextTotalUsed,
        usedCount: nextTotalUsed,
        lastRedeemedAt: nowIso,
        lastRedeemedBy: params.userId,
        redeemedBy: updatedRedeemedBy,
        usedBy: updatedRedeemedBy,
        updatedAt: nowIso
      });

      finalUsageRecord = {
        id: `${promoId}_${params.userId}`,
        promoCodeId: promoData.id,
        code: promoData.code,
        userId: params.userId,
        usedCount: nextUserUses,
        redemptionCount: nextUserUses,
        lastRedeemedAt: nowIso,
        updatedAt: nowIso
      };
      transaction.set(userUsageRef, finalUsageRecord, { merge: true });

      // WRITE 4: Save Redemption Record in promoRedemptions
      const redemptionTargetRef =
        nextUserUses === 1
          ? baseRedemptionRef
          : doc(db, 'promoRedemptions', `${baseRedemptionId}_${nextUserUses}`);

      transaction.set(redemptionTargetRef, {
        id: redemptionTargetRef.id,
        promoCodeId: promoData.id,
        code: promoData.code,
        userId: params.userId,
        userName: resolvedUserName,
        userEmail: resolvedEmail,
        freeFireName: resolvedFfName,
        freeFireUid: resolvedFfUid,
        rewardAmount: promoData.rewardAmount,
        amount: promoData.rewardAmount,
        balanceType: promoData.balanceType,
        transactionId: txnId,
        useNumber: nextUserUses,
        status: 'successful',
        redeemedAt: nowIso
      });

      // WRITE 5: In-app user notification
      const notifId = `notif_promo_${safePromoId}_${safeUid}_${nextUserUses}`;
      const notifRef = doc(db, 'notifications', notifId);
      transaction.set(notifRef, {
        id: notifId,
        userId: params.userId,
        title: 'Promo Code Redeemed! 🎉',
        message: `Congratulations! ₹${promoData.rewardAmount} has been credited to your ${promoData.balanceType} balance via promo code ${promoData.code}.`,
        type: 'promo_code_redeemed',
        amount: promoData.rewardAmount,
        promoCode: promoData.code,
        createdAt: nowIso,
        isRead: false
      });
    });

    // Background mirror syncs outside transaction
    const bgTasks: Promise<unknown>[] = [];
    if (finalUserUpdate) {
      bgTasks.push(updateDoc(userRef, finalUserUpdate).catch(() => {}));
    }
    if (finalTxnRecord && finalTxnId) {
      bgTasks.push(setDoc(doc(db, 'walletTransactions', finalTxnId), finalTxnRecord).catch(() => {}));
      bgTasks.push(setDoc(doc(db, 'wallet_transactions', finalTxnId), finalTxnRecord).catch(() => {}));
    }
    bgTasks.push(
      logAdminAction(
        'REDEEM_PROMO_CODE',
        'promoCodes',
        promoId,
        `Redeemed ${normalized} for user ${params.userId}: +₹${finalReward} (${finalBalanceType})`
      )
    );
    void Promise.all(bgTasks);

    return {
      success: true,
      rewardAmount: finalReward,
      balanceType: finalBalanceType,
      transactionId: finalTxnId,
      previousBalance: finalPrevBal,
      newBalance: finalNewBal,
      redemptionCount: finalNextTotalUsed,
      message: `Promo code "${normalized}" successfully redeemed! ₹${finalReward} credited to ${finalBalanceType} balance.`
    };
  } catch (error) {
    console.error('[PromoRedemptionError] Failed to redeem promo code:', {
      code: normalized,
      userId: params.userId,
      error
    });
    const canonicalMsg = mapToCanonicalPromoErrorMessage(error);
    throw new Error(canonicalMsg);
  }
}

// =========================================================================
// BANNER MANAGEMENT (HOME SCREEN CAROUSEL & TOURNAMENT SLIDER - `banners`)
// =========================================================================

function normalizeSlideBannerDoc(id: string, raw: any): SlideBanner {
  const resolvedLinkUrl =
    typeof raw.linkUrl === 'string' && raw.linkUrl.trim()
      ? raw.linkUrl.trim()
      : raw.targetType === 'external_url' && typeof raw.targetValue === 'string'
      ? raw.targetValue.trim()
      : '';

  const resolvedTargetType: SlideBannerTargetType = ['none', 'tournament', 'mode', 'external_url'].includes(
    raw.targetType
  )
    ? (raw.targetType as SlideBannerTargetType)
    : resolvedLinkUrl
    ? 'external_url'
    : 'none';

  const resolvedTargetValue =
    typeof raw.targetValue === 'string' && raw.targetValue.trim()
      ? raw.targetValue.trim()
      : resolvedLinkUrl;

  return {
    id,
    bannerId: String(raw.bannerId || id),
    title: typeof raw.title === 'string' ? raw.title : typeof raw.name === 'string' ? raw.name : '',
    subtitle:
      typeof raw.subtitle === 'string'
        ? raw.subtitle
        : typeof raw.description === 'string'
        ? raw.description
        : '',
    badgeText:
      typeof raw.badgeText === 'string'
        ? raw.badgeText
        : typeof raw.badge === 'string'
        ? raw.badge
        : '',
    buttonText:
      typeof raw.buttonText === 'string'
        ? raw.buttonText
        : typeof raw.ctaText === 'string'
        ? raw.ctaText
        : '',
    linkUrl: resolvedLinkUrl,
    imageUrl: String(raw.imageUrl || raw.image || raw.bannerUrl || ''),
    targetType: resolvedTargetType,
    targetValue: resolvedTargetValue,
    targetLabel: typeof raw.targetLabel === 'string' ? raw.targetLabel : '',
    displayOrder: Number(raw.displayOrder ?? raw.order ?? 1),
    isActive: raw.isActive !== false && raw.active !== false && raw.enabled !== false,
    createdBy: raw.createdBy || 'admin',
    createdAt: parseFirestoreTimestamp(raw.createdAt),
    updatedAt: parseFirestoreTimestamp(raw.updatedAt || raw.createdAt),
  };
}

export async function uploadBannerImageToStorage(file: File): Promise<string> {
  requireAuthenticatedAdmin('uploading banner image');
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const filePath = `banners/banner_${Date.now()}_${safeName}`;
  const fileRef = storageRef(storage, filePath);
  const snapshot = await uploadBytes(fileRef, file, {
    contentType: file.type || 'image/jpeg'
  });
  return await getDownloadURL(snapshot.ref);
}

function sortBannersList(list: SlideBanner[]): SlideBanner[] {
  return [...list].sort(
    (a, b) =>
      (a.displayOrder || 1) - (b.displayOrder || 1) ||
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

async function readAppSettingsBannersFallback(): Promise<{
  banners: SlideBanner[];
  deletedIds: Set<string>;
}> {
  const byId = new Map<string, SlideBanner>();
  const deletedIds = new Set<string>();

  try {
    const indexSnap =
      (await getDoc(doc(db, 'appSettings', 'banners')).catch(() => null)) ||
      (await getDoc(doc(db, 'settings', 'banners')).catch(() => null));

    if (indexSnap && indexSnap.exists()) {
      const data = indexSnap.data() || {};
      if (Array.isArray(data.deletedIds)) {
        data.deletedIds.forEach((id: unknown) => {
          if (typeof id === 'string' && id) deletedIds.add(id);
        });
      }

      if (Array.isArray(data.banners)) {
        data.banners.forEach((raw: any) => {
          const id = String(raw?.id || raw?.bannerId || '').trim();
          if (id && !deletedIds.has(id)) {
            byId.set(id, normalizeSlideBannerDoc(id, raw));
          }
        });
      }

      if (data.items && typeof data.items === 'object') {
        Object.entries(data.items).forEach(([k, raw]: [string, any]) => {
          const id = String(raw?.id || raw?.bannerId || k || '').trim();
          if (id && !deletedIds.has(id) && raw && typeof raw === 'object') {
            byId.set(id, normalizeSlideBannerDoc(id, raw));
          }
        });
      }

      const bannerIds: string[] = Array.isArray(data.bannerIds)
        ? data.bannerIds.map((x: unknown) => String(x || '').trim()).filter(Boolean)
        : [];

      const missingIds = bannerIds.filter((id) => !deletedIds.has(id) && (!byId.has(id) || !byId.get(id)?.imageUrl));
      if (missingIds.length > 0) {
        const docSnaps = await Promise.all(
          missingIds.map((id) => getDoc(doc(db, 'appSettings', `banner_${id}`)).catch(() => null))
        );
        docSnaps.forEach((dSnap, idx) => {
          if (dSnap && dSnap.exists()) {
            const bId = missingIds[idx];
            byId.set(bId, normalizeSlideBannerDoc(bId, dSnap.data()));
          }
        });
      }
    }
  } catch {
    // Ignore fallback read errors
  }

  return {
    banners: sortBannersList(Array.from(byId.values())),
    deletedIds
  };
}

async function writeAppSettingsBannerFallback(
  bannerId: string,
  bannerPayload: Record<string, any>
): Promise<boolean> {
  const nowIso = new Date().toISOString();
  const serializableBanner: Record<string, any> = { ...bannerPayload };
  delete serializableBanner.serverUpdatedAt;
  serializableBanner.updatedAt = nowIso;

  let wroteAny = false;

  // 1. Save individual banner doc in appSettings/banner_{id} and settings/banner_{id}
  try {
    await setDoc(doc(db, 'appSettings', `banner_${bannerId}`), serializableBanner, { merge: true });
    wroteAny = true;
  } catch {
    // Ignore if restricted
  }
  await setDoc(doc(db, 'settings', `banner_${bannerId}`), serializableBanner, { merge: true }).catch(() => {});

  // 2. Update master index in appSettings/banners & settings/banners
  try {
    const indexRef = doc(db, 'appSettings', 'banners');
    const indexSnap = await getDoc(indexRef).catch(() => null);
    const indexData = indexSnap?.exists() ? indexSnap.data() || {} : {};

    const existingIds = new Set<string>(
      Array.isArray(indexData.bannerIds) ? indexData.bannerIds.map(String) : []
    );
    existingIds.add(bannerId);

    const deletedIds = new Set<string>(
      Array.isArray(indexData.deletedIds) ? indexData.deletedIds.map(String) : []
    );
    deletedIds.delete(bannerId);

    const existingList: Record<string, any>[] = Array.isArray(indexData.banners)
      ? indexData.banners.filter((b: any) => String(b?.id || b?.bannerId) !== bannerId && !deletedIds.has(String(b?.id || b?.bannerId)))
      : [];

    existingList.push(serializableBanner);
    existingList.sort((a, b) => (Number(a.displayOrder) || 1) - (Number(b.displayOrder) || 1));

    // Check serialized byte size so we never exceed Firestore's 1MB document limit
    const estimatedBytes = JSON.stringify(existingList).length;
    const indexPayload: Record<string, any> = {
      bannerIds: Array.from(existingIds),
      deletedIds: Array.from(deletedIds),
      updatedAt: nowIso
    };
    if (estimatedBytes < 750000) {
      indexPayload.banners = existingList;
    }

    await setDoc(indexRef, indexPayload);
    await setDoc(doc(db, 'settings', 'banners'), indexPayload).catch(() => {});
    wroteAny = true;
  } catch {
    // Ignore if restricted
  }

  return wroteAny;
}

export async function fetchSlideBanners(): Promise<SlideBanner[]> {
  const path = 'banners';
  const [primarySnap, legacySnap, fallbackData] = await Promise.all([
    getDocs(collection(db, path)).catch(() => null),
    getDocs(collection(db, 'slideBanners')).catch(() => null),
    readAppSettingsBannersFallback()
  ]);

  const byId = new Map<string, SlideBanner>();
  const deletedIds = fallbackData.deletedIds;

  fallbackData.banners.forEach((b) => {
    if (!deletedIds.has(b.id)) byId.set(b.id, b);
  });

  if (legacySnap) {
    legacySnap.docs.forEach((d) => {
      if (!deletedIds.has(d.id)) {
        byId.set(d.id, normalizeSlideBannerDoc(d.id, d.data()));
      }
    });
  }
  if (primarySnap) {
    primarySnap.docs.forEach((d) => {
      if (!deletedIds.has(d.id)) {
        byId.set(d.id, normalizeSlideBannerDoc(d.id, d.data()));
      }
    });
  }

  return sortBannersList(Array.from(byId.values()));
}

export function subscribeToSlideBanners(
  onData: (banners: SlideBanner[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const primaryPath = 'banners';
  const legacyPath = 'slideBanners';
  const primaryMap = new Map<string, SlideBanner>();
  const legacyMap = new Map<string, SlideBanner>();
  const fallbackMap = new Map<string, SlideBanner>();
  let deletedSet = new Set<string>();

  const emitMerged = () => {
    const merged = new Map<string, SlideBanner>();
    fallbackMap.forEach((v, k) => {
      if (!deletedSet.has(k)) merged.set(k, v);
    });
    legacyMap.forEach((v, k) => {
      if (!deletedSet.has(k)) merged.set(k, v);
    });
    primaryMap.forEach((v, k) => {
      if (!deletedSet.has(k)) merged.set(k, v);
    });
    onData(sortBannersList(Array.from(merged.values())));
  };

  const refreshFallback = async () => {
    const fb = await readAppSettingsBannersFallback();
    fallbackMap.clear();
    deletedSet = fb.deletedIds;
    fb.banners.forEach((b) => fallbackMap.set(b.id, b));
    emitMerged();
  };

  refreshFallback();

  const unsubPrimary = onSnapshot(
    collection(db, primaryPath),
    (snap) => {
      primaryMap.clear();
      snap.docs.forEach((d) => primaryMap.set(d.id, normalizeSlideBannerDoc(d.id, d.data())));
      emitMerged();
    },
    (error) => {
      // Silently fallback to appSettings/banners without failing UI
      refreshFallback();
      if (onError && !isFirestorePermissionError(error)) onError(error);
    }
  );

  const unsubLegacy = onSnapshot(
    collection(db, legacyPath),
    (snap) => {
      legacyMap.clear();
      snap.docs.forEach((d) => legacyMap.set(d.id, normalizeSlideBannerDoc(d.id, d.data())));
      emitMerged();
    },
    () => {
      // Ignore legacy fallback errors
    }
  );

  const unsubAppSettingsIndex = onSnapshot(
    doc(db, 'appSettings', 'banners'),
    () => {
      refreshFallback();
    },
    () => {
      // Ignore if appSettings/banners listener fails
    }
  );

  return () => {
    unsubPrimary();
    unsubLegacy();
    unsubAppSettingsIndex();
  };
}

export async function saveSlideBanner(
  banner: Omit<SlideBanner, 'id' | 'bannerId' | 'createdAt' | 'updatedAt' | 'title' | 'displayOrder'> & {
    id?: string;
    title?: string;
    displayOrder?: number | null;
  }
): Promise<string> {
  const currentUser = requireAuthenticatedAdmin('saving banner');
  const path = 'banners';
  const bannerId = banner.id || `banner_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  const nowIso = new Date().toISOString();

  const existingSnap = banner.id
    ? (await getDoc(doc(db, path, bannerId)).catch(() => null)) ||
      (await getDoc(doc(db, 'slideBanners', bannerId)).catch(() => null)) ||
      (await getDoc(doc(db, 'appSettings', `banner_${bannerId}`)).catch(() => null))
    : null;
  const existingData = existingSnap?.exists() ? existingSnap.data() : null;

  // If displayOrder is empty or not provided, automatically assign the next available order
  let resolvedDisplayOrder = Number(banner.displayOrder);
  if (!resolvedDisplayOrder || isNaN(resolvedDisplayOrder) || resolvedDisplayOrder < 1) {
    try {
      const currentBanners = await fetchSlideBanners();
      const maxOrder = currentBanners.reduce((max, b) => Math.max(max, Number(b.displayOrder) || 0), 0);
      resolvedDisplayOrder = maxOrder + 1;
    } catch {
      resolvedDisplayOrder = 1;
    }
  }

  const cleanLinkUrl = (
    banner.linkUrl ||
    (banner.targetType === 'external_url' ? banner.targetValue : '') ||
    ''
  ).trim();
  const cleanTargetType: SlideBannerTargetType =
    banner.targetType && banner.targetType !== 'none'
      ? banner.targetType
      : cleanLinkUrl
      ? 'external_url'
      : 'none';
  const cleanTargetValue =
    (banner.targetValue || '').trim() || (cleanTargetType === 'external_url' ? cleanLinkUrl : '');

  const cleanTitle = (banner.title ?? '').trim();

  const payload: Record<string, any> = {
    id: bannerId,
    bannerId,
    imageUrl: banner.imageUrl.trim(),
    title: cleanTitle,
    subtitle: (banner.subtitle ?? '').trim(),
    buttonText: (banner.buttonText ?? '').trim(),
    linkUrl: cleanLinkUrl,
    isActive: banner.isActive !== false,
    displayOrder: resolvedDisplayOrder,
    createdAt: existingData?.createdAt || nowIso,
    updatedAt: nowIso,
    badgeText: (banner.badgeText ?? '').trim(),
    targetType: cleanTargetType,
    targetValue: cleanTargetValue,
    targetLabel: (banner.targetLabel ?? '').trim() || cleanLinkUrl,
    tournamentId: cleanTargetType === 'tournament' ? cleanTargetValue : '',
    order: resolvedDisplayOrder,
    active: banner.isActive !== false,
    enabled: banner.isActive !== false,
    createdBy: existingData?.createdBy || currentUser.email || 'admin',
    serverUpdatedAt: serverTimestamp(),
  };

  let primaryWrote = false;
  let primaryErr: unknown = null;

  try {
    await setDoc(doc(db, path, bannerId), payload, { merge: true });
    primaryWrote = true;
  } catch (err) {
    primaryErr = err;
  }

  try {
    await setDoc(doc(db, 'slideBanners', bannerId), payload, { merge: true });
    primaryWrote = true;
  } catch {
    // Ignore secondary collection error
  }

  const fallbackWrote = await writeAppSettingsBannerFallback(bannerId, payload);

  if (!primaryWrote && !fallbackWrote) {
    handleFirestoreError(primaryErr || new Error('Failed to save banner'), OperationType.WRITE, `${path}/${bannerId}`);
  }

  await logAdminAction(
    banner.id ? 'UPDATE_BANNER' : 'CREATE_BANNER',
    path,
    bannerId,
    `${banner.id ? 'Updated' : 'Created'} banner: ${payload.title || 'Image-Only Banner'} (Order #${resolvedDisplayOrder})`,
    existingData || {},
    payload
  );
  return bannerId;
}

export async function toggleSlideBannerStatus(bannerId: string, isActive: boolean): Promise<void> {
  requireAuthenticatedAdmin('updating banner status');
  const path = 'banners';
  const nowIso = new Date().toISOString();
  const updates: Record<string, any> = {
    isActive,
    active: isActive,
    enabled: isActive,
    updatedAt: nowIso,
    serverUpdatedAt: serverTimestamp(),
  };

  let wroteAny = false;
  let lastErr: unknown = null;

  try {
    await setDoc(doc(db, path, bannerId), updates, { merge: true });
    wroteAny = true;
  } catch (err) {
    lastErr = err;
  }

  await setDoc(doc(db, 'slideBanners', bannerId), updates, { merge: true })
    .then(() => {
      wroteAny = true;
    })
    .catch(() => {});

  const fallbackSnap = await getDoc(doc(db, 'appSettings', `banner_${bannerId}`)).catch(() => null);
  const existingBanner = fallbackSnap?.exists()
    ? fallbackSnap.data()
    : (await fetchSlideBanners()).find((b) => b.id === bannerId) || { id: bannerId, bannerId };

  const fallbackOk = await writeAppSettingsBannerFallback(bannerId, {
    ...existingBanner,
    isActive,
    active: isActive,
    enabled: isActive,
    updatedAt: nowIso
  });

  if (!wroteAny && !fallbackOk) {
    handleFirestoreError(lastErr || new Error('Failed to update banner status'), OperationType.UPDATE, `${path}/${bannerId}`);
  }

  await logAdminAction('TOGGLE_BANNER', path, bannerId, `Set banner active=${isActive}`);
}

export async function reorderSlideBanner(bannerId: string, displayOrder: number): Promise<void> {
  requireAuthenticatedAdmin('reordering banner');
  const path = 'banners';
  const safeOrder = Math.max(1, Number(displayOrder) || 1);
  const nowIso = new Date().toISOString();
  const updates: Record<string, any> = {
    displayOrder: safeOrder,
    order: safeOrder,
    updatedAt: nowIso,
    serverUpdatedAt: serverTimestamp(),
  };

  let wroteAny = false;
  let lastErr: unknown = null;

  try {
    await setDoc(doc(db, path, bannerId), updates, { merge: true });
    wroteAny = true;
  } catch (err) {
    lastErr = err;
  }

  await setDoc(doc(db, 'slideBanners', bannerId), updates, { merge: true })
    .then(() => {
      wroteAny = true;
    })
    .catch(() => {});

  const fallbackSnap = await getDoc(doc(db, 'appSettings', `banner_${bannerId}`)).catch(() => null);
  const existingBanner = fallbackSnap?.exists()
    ? fallbackSnap.data()
    : (await fetchSlideBanners()).find((b) => b.id === bannerId) || { id: bannerId, bannerId };

  const fallbackOk = await writeAppSettingsBannerFallback(bannerId, {
    ...existingBanner,
    displayOrder: safeOrder,
    order: safeOrder,
    updatedAt: nowIso
  });

  if (!wroteAny && !fallbackOk) {
    handleFirestoreError(lastErr || new Error('Failed to reorder banner'), OperationType.UPDATE, `${path}/${bannerId}`);
  }
}

export async function deleteSlideBanner(bannerId: string): Promise<void> {
  requireAuthenticatedAdmin('deleting banner');
  const path = 'banners';
  const nowIso = new Date().toISOString();

  let deletedAny = false;
  let lastErr: unknown = null;

  try {
    await deleteDoc(doc(db, path, bannerId));
    deletedAny = true;
  } catch (err) {
    lastErr = err;
  }

  await deleteDoc(doc(db, 'slideBanners', bannerId))
    .then(() => {
      deletedAny = true;
    })
    .catch(() => {});

  await deleteDoc(doc(db, 'appSettings', `banner_${bannerId}`))
    .then(() => {
      deletedAny = true;
    })
    .catch(() => {});
  await deleteDoc(doc(db, 'settings', `banner_${bannerId}`)).catch(() => {});

  try {
    const indexRef = doc(db, 'appSettings', 'banners');
    const indexSnap = await getDoc(indexRef).catch(() => null);
    const indexData = indexSnap?.exists() ? indexSnap.data() || {} : {};
    const bannerIds = Array.isArray(indexData.bannerIds)
      ? indexData.bannerIds.map(String).filter((id: string) => id !== bannerId)
      : [];
    const deletedIds = new Set<string>(
      Array.isArray(indexData.deletedIds) ? indexData.deletedIds.map(String) : []
    );
    deletedIds.add(bannerId);
    const banners = Array.isArray(indexData.banners)
      ? indexData.banners.filter((b: any) => String(b?.id || b?.bannerId) !== bannerId)
      : [];

    const payload = {
      bannerIds,
      deletedIds: Array.from(deletedIds),
      banners,
      updatedAt: nowIso
    };
    await setDoc(indexRef, payload);
    await setDoc(doc(db, 'settings', 'banners'), payload).catch(() => {});
    deletedAny = true;
  } catch {
    // Ignore fallback index update error
  }

  if (!deletedAny) {
    handleFirestoreError(lastErr || new Error('Failed to delete banner'), OperationType.DELETE, `${path}/${bannerId}`);
  }

  await logAdminAction('DELETE_BANNER', path, bannerId, `Deleted banner: ${bannerId}`, {}, {});
}

// =========================================================================
// TELEGRAM CHANNEL SETTINGS & MULTIPLE PROMO CODE ANNOUNCEMENTS
// =========================================================================

function normalizeTelegramPromoAnnouncement(id: string, raw: any, indexFallback: number = 1): TelegramPromoAnnouncement {
  const nowIso = new Date().toISOString();
  const cleanId = String(raw?.id || raw?.announcementId || id || `promo_ann_${Date.now()}_${indexFallback}`).trim();
  const rawMessage =
    typeof raw?.message === 'string'
      ? raw.message
      : typeof raw?.text === 'string'
      ? raw.text
      : typeof raw?.title === 'string'
      ? raw.title
      : '';
  const isActive =
    raw?.isActive !== undefined
      ? Boolean(raw.isActive)
      : raw?.active !== undefined
      ? Boolean(raw.active)
      : raw?.enabled !== undefined
      ? Boolean(raw.enabled)
      : raw?.status
      ? String(raw.status).toLowerCase() === 'active'
      : true;
  const parsedOrder = Number(raw?.displayOrder ?? raw?.order ?? indexFallback);
  const displayOrder = !Number.isNaN(parsedOrder) && parsedOrder >= 1 ? parsedOrder : indexFallback;
  const createdAt = raw?.createdAt ? parseFirestoreTimestamp(raw.createdAt) : nowIso;
  const updatedAt = raw?.updatedAt ? parseFirestoreTimestamp(raw.updatedAt) : createdAt;

  return {
    id: cleanId,
    announcementId: cleanId,
    message: rawMessage.trim(),
    isActive,
    active: isActive,
    enabled: isActive,
    status: isActive ? 'active' : 'inactive',
    displayOrder,
    order: displayOrder,
    createdAt,
    updatedAt
  };
}

function sortTelegramPromoAnnouncements(list: TelegramPromoAnnouncement[]): TelegramPromoAnnouncement[] {
  return [...list].sort(
    (a, b) =>
      (a.displayOrder || 1) - (b.displayOrder || 1) ||
      new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );
}

function normalizeTelegramPromoSettingsDoc(
  rawDoc: Record<string, any> | null,
  collectionAnnouncements?: TelegramPromoAnnouncement[]
): TelegramPromoSettings {
  const raw = rawDoc || {};
  const promotionEnabled =
    raw.promotionEnabled !== undefined
      ? Boolean(raw.promotionEnabled)
      : raw.isActive !== undefined
      ? Boolean(raw.isActive)
      : raw.active !== undefined
      ? Boolean(raw.active)
      : raw.enabled !== undefined
      ? Boolean(raw.enabled)
      : raw.promotionStatus !== undefined
      ? Boolean(raw.promotionStatus)
      : false;

  const channelName = String(
    raw.channelName ?? raw.telegramChannelName ?? raw.name ?? raw.title ?? ''
  ).trim();

  const channelLink = String(
    raw.channelLink ?? raw.telegramChannelLink ?? raw.telegramUrl ?? raw.url ?? raw.link ?? ''
  ).trim();

  const deletedIds = new Set<string>(
    Array.isArray(raw.deletedAnnouncementIds)
      ? raw.deletedAnnouncementIds.map((x: unknown) => String(x || '').trim()).filter(Boolean)
      : []
  );

  const byId = new Map<string, TelegramPromoAnnouncement>();

  if (Array.isArray(raw.announcements)) {
    raw.announcements.forEach((item: any, idx: number) => {
      const normalized = normalizeTelegramPromoAnnouncement(
        String(item?.id || item?.announcementId || `promo_ann_${idx + 1}`),
        item,
        idx + 1
      );
      if (normalized.message && !deletedIds.has(normalized.id)) {
        byId.set(normalized.id, normalized);
      }
    });
  }

  if (Array.isArray(collectionAnnouncements) && collectionAnnouncements.length > 0) {
    collectionAnnouncements.forEach((ann) => {
      if (ann.message && !deletedIds.has(ann.id)) {
        const existing = byId.get(ann.id);
        if (!existing || new Date(ann.updatedAt).getTime() >= new Date(existing.updatedAt).getTime()) {
          byId.set(ann.id, ann);
        }
      }
    });
  }

  const announcements = sortTelegramPromoAnnouncements(Array.from(byId.values()));
  const activeAnnouncements = announcements.filter((a) => a.isActive);
  const updatedAt = raw.updatedAt ? parseFirestoreTimestamp(raw.updatedAt) : new Date().toISOString();
  const updatedBy = String(raw.updatedBy || 'admin');

  return {
    promotionEnabled,
    isActive: promotionEnabled,
    active: promotionEnabled,
    enabled: promotionEnabled,
    channelName,
    telegramChannelName: channelName,
    channelLink,
    telegramChannelLink: channelLink,
    telegramUrl: channelLink,
    announcements,
    activeAnnouncements,
    updatedAt,
    updatedBy
  };
}

export async function fetchTelegramPromoSettings(): Promise<TelegramPromoSettings> {
  const [appSettingsSnap, settingsSnap, dedicatedSnap, annColSnap] = await Promise.all([
    getDoc(doc(db, 'appSettings', 'telegramPromo')).catch(() => null),
    getDoc(doc(db, 'settings', 'telegramPromo')).catch(() => null),
    getDoc(doc(db, 'telegramPromoSettings', 'config')).catch(() => null),
    getDocs(collection(db, 'promoAnnouncements')).catch(() => null)
  ]);

  const rawDoc =
    (appSettingsSnap?.exists() ? appSettingsSnap.data() : null) ||
    (settingsSnap?.exists() ? settingsSnap.data() : null) ||
    (dedicatedSnap?.exists() ? dedicatedSnap.data() : null) ||
    null;

  const colAnnouncements: TelegramPromoAnnouncement[] = annColSnap
    ? annColSnap.docs.map((d, idx) => normalizeTelegramPromoAnnouncement(d.id, d.data(), idx + 1))
    : [];

  return normalizeTelegramPromoSettingsDoc(rawDoc, colAnnouncements);
}

export function subscribeToTelegramPromoSettings(
  onData: (settings: TelegramPromoSettings) => void,
  onError?: (err: unknown) => void
): () => void {
  let latestDocData: Record<string, any> | null = null;
  let fallbackDocData: Record<string, any> | null = null;
  let latestColAnnouncements: TelegramPromoAnnouncement[] = [];

  const emitMerged = () => {
    const mergedDoc = latestDocData || fallbackDocData;
    onData(normalizeTelegramPromoSettingsDoc(mergedDoc, latestColAnnouncements));
  };

  fetchTelegramPromoSettings()
    .then((initial) => onData(initial))
    .catch(() => {});

  const unsubAppSettings = onSnapshot(
    doc(db, 'appSettings', 'telegramPromo'),
    (snap) => {
      if (snap.exists()) {
        latestDocData = snap.data() || null;
      }
      emitMerged();
    },
    (err) => {
      if (onError && !isFirestorePermissionError(err)) onError(err);
    }
  );

  const unsubSettings = onSnapshot(
    doc(db, 'settings', 'telegramPromo'),
    (snap) => {
      if (snap.exists()) {
        fallbackDocData = snap.data() || null;
      }
      emitMerged();
    },
    () => {}
  );

  const unsubAnnouncements = onSnapshot(
    collection(db, 'promoAnnouncements'),
    (snap) => {
      latestColAnnouncements = snap.docs.map((d, idx) =>
        normalizeTelegramPromoAnnouncement(d.id, d.data(), idx + 1)
      );
      emitMerged();
    },
    () => {}
  );

  return () => {
    unsubAppSettings();
    unsubSettings();
    unsubAnnouncements();
  };
}

export async function saveTelegramPromoSettings(params: {
  promotionEnabled: boolean;
  channelName: string;
  channelLink: string;
  announcements?: TelegramPromoAnnouncement[];
  deletedAnnouncementIds?: string[];
}): Promise<TelegramPromoSettings> {
  const currentUser = requireAuthenticatedAdmin('saving Telegram promo settings');
  const nowIso = new Date().toISOString();

  const current = await fetchTelegramPromoSettings();
  const rawAnnouncements = params.announcements !== undefined ? params.announcements : current.announcements;

  const existingSnap = await getDoc(doc(db, 'appSettings', 'telegramPromo')).catch(() => null);
  const existingDeleted: string[] = Array.isArray(existingSnap?.data()?.deletedAnnouncementIds)
    ? existingSnap!.data()!.deletedAnnouncementIds.map(String)
    : [];
  const mergedDeletedSet = new Set<string>([
    ...existingDeleted,
    ...(params.deletedAnnouncementIds || [])
  ]);

  const normalizedList = sortTelegramPromoAnnouncements(
    rawAnnouncements
      .filter((a) => a && typeof a.message === 'string' && a.message.trim().length > 0)
      .map((a, idx) => {
        const cleanId = String(a.id || a.announcementId || `promo_ann_${Date.now()}_${idx + 1}`).trim();
        mergedDeletedSet.delete(cleanId);
        return normalizeTelegramPromoAnnouncement(cleanId, a, idx + 1);
      })
  );

  const activeList = normalizedList.filter((a) => a.isActive);
  const cleanChannelName = (params.channelName ?? '').trim();
  const cleanChannelLink = (params.channelLink ?? '').trim();
  const promotionEnabled = Boolean(params.promotionEnabled);

  const payload: Record<string, any> = {
    promotionEnabled,
    promotionStatus: promotionEnabled,
    isActive: promotionEnabled,
    active: promotionEnabled,
    enabled: promotionEnabled,
    channelName: cleanChannelName,
    telegramChannelName: cleanChannelName,
    name: cleanChannelName,
    channelLink: cleanChannelLink,
    telegramChannelLink: cleanChannelLink,
    telegramUrl: cleanChannelLink,
    url: cleanChannelLink,
    link: cleanChannelLink,
    announcements: normalizedList,
    activeAnnouncements: activeList,
    deletedAnnouncementIds: Array.from(mergedDeletedSet),
    updatedAt: nowIso,
    updatedBy: currentUser.email || 'admin'
  };

  let wrotePrimary = false;
  let lastError: unknown = null;

  try {
    await setDoc(doc(db, 'appSettings', 'telegramPromo'), payload);
    wrotePrimary = true;
  } catch (err) {
    lastError = err;
  }

  await Promise.all([
    setDoc(doc(db, 'settings', 'telegramPromo'), payload).catch(() => {}),
    setDoc(doc(db, 'telegramPromoSettings', 'config'), payload).catch(() => {}),
    setDoc(doc(db, 'telegram_promo_settings', 'config'), payload).catch(() => {}),
    setDoc(doc(db, 'app_config', 'telegramPromo'), payload).catch(() => {}),
    setDoc(doc(db, 'config', 'telegramPromo'), payload).catch(() => {})
  ]);

  // Sync individual documents in promoAnnouncements and promo_announcements collections
  await Promise.all(
    normalizedList.map(async (ann) => {
      const annDoc = {
        ...ann,
        text: ann.message,
        title: ann.message,
        channelName: cleanChannelName,
        channelLink: cleanChannelLink,
        promotionEnabled
      };
      await setDoc(doc(db, 'promoAnnouncements', ann.id), annDoc, { merge: true }).catch(() => {});
      await setDoc(doc(db, 'promo_announcements', ann.id), annDoc, { merge: true }).catch(() => {});
    })
  );

  if (!wrotePrimary && lastError) {
    handleFirestoreError(lastError, OperationType.WRITE, 'appSettings/telegramPromo');
  }

  await logAdminAction(
    'UPDATE_TELEGRAM_PROMO_SETTINGS',
    'appSettings',
    'telegramPromo',
    `Updated Telegram Channel Settings (${promotionEnabled ? 'ON' : 'OFF'}, ${normalizedList.length} announcements)`
  );

  return normalizeTelegramPromoSettingsDoc(payload, normalizedList);
}

export async function toggleTelegramPromotionMasterStatus(
  promotionEnabled: boolean
): Promise<TelegramPromoSettings> {
  const current = await fetchTelegramPromoSettings();
  return await saveTelegramPromoSettings({
    promotionEnabled,
    channelName: current.channelName,
    channelLink: current.channelLink,
    announcements: current.announcements
  });
}

export async function addTelegramPromoAnnouncement(params: {
  message: string;
  isActive?: boolean;
  displayOrder?: number;
}): Promise<TelegramPromoSettings> {
  requireAuthenticatedAdmin('adding promo announcement');
  const cleanMessage = (params.message || '').trim();
  if (!cleanMessage) {
    throw new Error('Announcement message cannot be empty.');
  }

  const current = await fetchTelegramPromoSettings();
  const nowIso = new Date().toISOString();
  const maxOrder = current.announcements.reduce(
    (max, a) => Math.max(max, Number(a.displayOrder) || 0),
    0
  );
  const resolvedOrder =
    params.displayOrder && Number(params.displayOrder) >= 1
      ? Number(params.displayOrder)
      : maxOrder + 1;
  const isActive = params.isActive !== false;
  const newId = `promo_ann_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;

  const newAnnouncement: TelegramPromoAnnouncement = {
    id: newId,
    announcementId: newId,
    message: cleanMessage,
    isActive,
    active: isActive,
    enabled: isActive,
    status: isActive ? 'active' : 'inactive',
    displayOrder: resolvedOrder,
    order: resolvedOrder,
    createdAt: nowIso,
    updatedAt: nowIso
  };

  return await saveTelegramPromoSettings({
    promotionEnabled: current.promotionEnabled,
    channelName: current.channelName,
    channelLink: current.channelLink,
    announcements: [...current.announcements, newAnnouncement]
  });
}

export async function updateTelegramPromoAnnouncement(
  announcementId: string,
  updates: {
    message?: string;
    isActive?: boolean;
    displayOrder?: number;
  }
): Promise<TelegramPromoSettings> {
  requireAuthenticatedAdmin('updating promo announcement');
  const current = await fetchTelegramPromoSettings();
  const nowIso = new Date().toISOString();

  const targetExists = current.announcements.some((a) => a.id === announcementId);
  if (!targetExists) {
    throw new Error('Announcement not found.');
  }

  const updatedList = current.announcements.map((ann) => {
    if (ann.id !== announcementId) return ann;
    const nextMessage = updates.message !== undefined ? updates.message.trim() : ann.message;
    if (!nextMessage) {
      throw new Error('Announcement message cannot be empty.');
    }
    const nextActive = updates.isActive !== undefined ? Boolean(updates.isActive) : ann.isActive;
    const nextOrder =
      updates.displayOrder !== undefined && Number(updates.displayOrder) >= 1
        ? Number(updates.displayOrder)
        : ann.displayOrder;

    return {
      ...ann,
      message: nextMessage,
      isActive: nextActive,
      active: nextActive,
      enabled: nextActive,
      status: (nextActive ? 'active' : 'inactive') as 'active' | 'inactive',
      displayOrder: nextOrder,
      order: nextOrder,
      updatedAt: nowIso
    };
  });

  return await saveTelegramPromoSettings({
    promotionEnabled: current.promotionEnabled,
    channelName: current.channelName,
    channelLink: current.channelLink,
    announcements: updatedList
  });
}

export async function toggleTelegramPromoAnnouncementStatus(
  announcementId: string,
  isActive: boolean
): Promise<TelegramPromoSettings> {
  return await updateTelegramPromoAnnouncement(announcementId, { isActive });
}

export async function deleteTelegramPromoAnnouncement(
  announcementId: string
): Promise<TelegramPromoSettings> {
  requireAuthenticatedAdmin('deleting promo announcement');
  const current = await fetchTelegramPromoSettings();
  const remaining = current.announcements.filter((a) => a.id !== announcementId);

  await Promise.all([
    deleteDoc(doc(db, 'promoAnnouncements', announcementId)).catch(() => {}),
    deleteDoc(doc(db, 'promo_announcements', announcementId)).catch(() => {})
  ]);

  return await saveTelegramPromoSettings({
    promotionEnabled: current.promotionEnabled,
    channelName: current.channelName,
    channelLink: current.channelLink,
    announcements: remaining,
    deletedAnnouncementIds: [announcementId]
  });
}

// =========================================================================
// GOOGLE ADMOB MONETIZATION & AD UNIT MANAGEMENT
// =========================================================================

export const GOOGLE_TEST_ADMOB_IDS = {
  admobAppId: 'ca-app-pub-3940256099942544~3347511713',
  bannerAdUnitId: 'ca-app-pub-3940256099942544/6300978111',
  interstitialAdUnitId: 'ca-app-pub-3940256099942544/1033173712',
  rewardedAdUnitId: 'ca-app-pub-3940256099942544/5224354917',
  nativeAdUnitId: 'ca-app-pub-3940256099942544/2247696110',
  appOpenAdUnitId: 'ca-app-pub-3940256099942544/9257395921'
} as const;

export const DEFAULT_ADMOB_SETTINGS: AdMobSettings = {
  adsEnabled: false,
  testMode: true,
  admobAppId: '',
  publisherId: '',

  bannerEnabled: true,
  bannerAdUnitId: '',
  bannerPosition: 'bottom',

  interstitialEnabled: true,
  interstitialAdUnitId: '',
  interstitialIntervalSeconds: 60,
  interstitialClickInterval: 3,

  rewardedEnabled: true,
  rewardedAdUnitId: '',
  rewardedBonusAmount: 2,
  dailyRewardedLimit: 5,

  nativeEnabled: false,
  nativeAdUnitId: '',
  nativeAdFrequency: 4,

  appOpenEnabled: false,
  appOpenAdUnitId: '',
  appOpenCooldownMinutes: 30,

  showOnHome: true,
  showOnTournamentDetails: true,
  showInterstitialOnJoin: true,
  showOnWallet: false,
  showNativeInList: false,
  showRewardedForEarn: true,

  updatedAt: '',
  updatedBy: ''
};

function normalizeAdMobSettingsDoc(raw?: Record<string, any> | null): AdMobSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_ADMOB_SETTINGS };
  }

  const num = (val: unknown, fallback: number, min = 0, max = 100000): number => {
    const parsed = Number(val);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
  };

  const bool = (val: unknown, fallback: boolean): boolean => {
    if (typeof val === 'boolean') return val;
    if (val === 'true' || val === 1) return true;
    if (val === 'false' || val === 0) return false;
    return fallback;
  };

  const str = (val: unknown, fallback = ''): string =>
    typeof val === 'string' ? val.trim() : fallback;

  const rawPos = str(raw.bannerPosition ?? raw.banner_position, 'bottom').toLowerCase();
  const bannerPosition = rawPos === 'top' ? 'top' : 'bottom';

  return {
    adsEnabled: bool(raw.adsEnabled ?? raw.ads_enabled ?? raw.enabled ?? raw.isActive, DEFAULT_ADMOB_SETTINGS.adsEnabled),
    testMode: bool(raw.testMode ?? raw.test_mode ?? raw.isTestingMode, DEFAULT_ADMOB_SETTINGS.testMode),
    admobAppId: str(raw.admobAppId ?? raw.appId ?? raw.app_id ?? raw.admob_app_id),
    publisherId: str(raw.publisherId ?? raw.publisher_id),

    bannerEnabled: bool(raw.bannerEnabled ?? raw.banner_enabled, DEFAULT_ADMOB_SETTINGS.bannerEnabled),
    bannerAdUnitId: str(raw.bannerAdUnitId ?? raw.bannerId ?? raw.banner_id ?? raw.banner_ad_unit_id),
    bannerPosition,

    interstitialEnabled: bool(raw.interstitialEnabled ?? raw.interstitial_enabled, DEFAULT_ADMOB_SETTINGS.interstitialEnabled),
    interstitialAdUnitId: str(raw.interstitialAdUnitId ?? raw.interstitialId ?? raw.interstitial_id ?? raw.interstitial_ad_unit_id),
    interstitialIntervalSeconds: num(
      raw.interstitialIntervalSeconds ?? raw.interstitial_interval_seconds ?? raw.interstitialCooldownSeconds,
      DEFAULT_ADMOB_SETTINGS.interstitialIntervalSeconds,
      0,
      3600
    ),
    interstitialClickInterval: num(
      raw.interstitialClickInterval ?? raw.interstitial_click_interval,
      DEFAULT_ADMOB_SETTINGS.interstitialClickInterval,
      1,
      50
    ),

    rewardedEnabled: bool(raw.rewardedEnabled ?? raw.rewarded_enabled, DEFAULT_ADMOB_SETTINGS.rewardedEnabled),
    rewardedAdUnitId: str(raw.rewardedAdUnitId ?? raw.rewardedId ?? raw.rewarded_id ?? raw.rewarded_ad_unit_id),
    rewardedBonusAmount: num(
      raw.rewardedBonusAmount ?? raw.rewarded_bonus_amount,
      DEFAULT_ADMOB_SETTINGS.rewardedBonusAmount,
      0,
      500
    ),
    dailyRewardedLimit: num(
      raw.dailyRewardedLimit ?? raw.daily_rewarded_limit,
      DEFAULT_ADMOB_SETTINGS.dailyRewardedLimit,
      0,
      100
    ),

    nativeEnabled: bool(raw.nativeEnabled ?? raw.native_enabled, DEFAULT_ADMOB_SETTINGS.nativeEnabled),
    nativeAdUnitId: str(raw.nativeAdUnitId ?? raw.nativeId ?? raw.native_id ?? raw.native_ad_unit_id),
    nativeAdFrequency: num(
      raw.nativeAdFrequency ?? raw.native_ad_frequency,
      DEFAULT_ADMOB_SETTINGS.nativeAdFrequency,
      1,
      50
    ),

    appOpenEnabled: bool(raw.appOpenEnabled ?? raw.app_open_enabled, DEFAULT_ADMOB_SETTINGS.appOpenEnabled),
    appOpenAdUnitId: str(raw.appOpenAdUnitId ?? raw.appOpenId ?? raw.app_open_id ?? raw.app_open_ad_unit_id),
    appOpenCooldownMinutes: num(
      raw.appOpenCooldownMinutes ?? raw.app_open_cooldown_minutes,
      DEFAULT_ADMOB_SETTINGS.appOpenCooldownMinutes,
      0,
      1440
    ),

    showOnHome: bool(raw.showOnHome ?? raw.show_on_home, DEFAULT_ADMOB_SETTINGS.showOnHome),
    showOnTournamentDetails: bool(raw.showOnTournamentDetails ?? raw.show_on_tournament_details, DEFAULT_ADMOB_SETTINGS.showOnTournamentDetails),
    showInterstitialOnJoin: bool(raw.showInterstitialOnJoin ?? raw.show_interstitial_on_join, DEFAULT_ADMOB_SETTINGS.showInterstitialOnJoin),
    showOnWallet: bool(raw.showOnWallet ?? raw.show_on_wallet, DEFAULT_ADMOB_SETTINGS.showOnWallet),
    showNativeInList: bool(raw.showNativeInList ?? raw.show_native_in_list, DEFAULT_ADMOB_SETTINGS.showNativeInList),
    showRewardedForEarn: bool(raw.showRewardedForEarn ?? raw.show_rewarded_for_earn, DEFAULT_ADMOB_SETTINGS.showRewardedForEarn),

    updatedAt:
      typeof raw.updatedAt === 'string'
        ? raw.updatedAt
        : typeof raw.updatedAt?.toDate === 'function'
          ? raw.updatedAt.toDate().toISOString()
          : '',
    updatedBy: str(raw.updatedBy)
  };
}

export async function fetchAdMobSettings(): Promise<AdMobSettings> {
  const [appSettingsSnap, settingsSnap, admobSnap, admobSnakeSnap] = await Promise.all([
    getDoc(doc(db, 'appSettings', 'admob')).catch(() => null),
    getDoc(doc(db, 'settings', 'admob')).catch(() => null),
    getDoc(doc(db, 'admobConfig', 'config')).catch(() => null),
    getDoc(doc(db, 'admob_config', 'config')).catch(() => null)
  ]);

  const rawDoc =
    (appSettingsSnap?.exists() ? appSettingsSnap.data() : null) ||
    (admobSnap?.exists() ? admobSnap.data() : null) ||
    (settingsSnap?.exists() ? settingsSnap.data() : null) ||
    (admobSnakeSnap?.exists() ? admobSnakeSnap.data() : null) ||
    null;

  return normalizeAdMobSettingsDoc(rawDoc);
}

export function subscribeToAdMobSettings(
  onData: (settings: AdMobSettings) => void,
  onError?: (err: unknown) => void
): () => void {
  fetchAdMobSettings()
    .then((initial) => onData(initial))
    .catch(() => {});

  const unsubPrimary = onSnapshot(
    doc(db, 'appSettings', 'admob'),
    (snap) => {
      if (snap.exists()) {
        onData(normalizeAdMobSettingsDoc(snap.data()));
      }
    },
    (err) => {
      if (onError && !isFirestorePermissionError(err)) onError(err);
    }
  );

  const unsubDedicated = onSnapshot(
    doc(db, 'admobConfig', 'config'),
    (snap) => {
      if (snap.exists()) {
        onData(normalizeAdMobSettingsDoc(snap.data()));
      }
    },
    () => {}
  );

  return () => {
    unsubPrimary();
    unsubDedicated();
  };
}

export async function saveAdMobSettings(input: Partial<AdMobSettings>): Promise<AdMobSettings> {
  const currentUser = requireAuthenticatedAdmin('saving AdMob settings');
  const nowIso = new Date().toISOString();

  const clean = normalizeAdMobSettingsDoc({
    ...DEFAULT_ADMOB_SETTINGS,
    ...input,
    updatedAt: nowIso,
    updatedBy: currentUser.email || 'admin'
  });

  // Resolve effective IDs so Android client can either read raw IDs or pre-resolved test/live IDs
  const effectiveAppId = clean.testMode ? GOOGLE_TEST_ADMOB_IDS.admobAppId : clean.admobAppId;
  const effectiveBannerId = clean.testMode ? GOOGLE_TEST_ADMOB_IDS.bannerAdUnitId : clean.bannerAdUnitId;
  const effectiveInterstitialId = clean.testMode ? GOOGLE_TEST_ADMOB_IDS.interstitialAdUnitId : clean.interstitialAdUnitId;
  const effectiveRewardedId = clean.testMode ? GOOGLE_TEST_ADMOB_IDS.rewardedAdUnitId : clean.rewardedAdUnitId;
  const effectiveNativeId = clean.testMode ? GOOGLE_TEST_ADMOB_IDS.nativeAdUnitId : clean.nativeAdUnitId;
  const effectiveAppOpenId = clean.testMode ? GOOGLE_TEST_ADMOB_IDS.appOpenAdUnitId : clean.appOpenAdUnitId;

  const payload: Record<string, any> = {
    ...clean,
    // Dual camelCase + snake_case aliases for full Android User App compatibility
    ads_enabled: clean.adsEnabled,
    enabled: clean.adsEnabled,
    isActive: clean.adsEnabled,
    test_mode: clean.testMode,
    isTestingMode: clean.testMode,
    appId: clean.admobAppId,
    app_id: clean.admobAppId,
    admob_app_id: clean.admobAppId,
    publisher_id: clean.publisherId,

    banner_enabled: clean.bannerEnabled,
    bannerId: clean.bannerAdUnitId,
    banner_id: clean.bannerAdUnitId,
    banner_ad_unit_id: clean.bannerAdUnitId,
    banner_position: clean.bannerPosition,

    interstitial_enabled: clean.interstitialEnabled,
    interstitialId: clean.interstitialAdUnitId,
    interstitial_id: clean.interstitialAdUnitId,
    interstitial_ad_unit_id: clean.interstitialAdUnitId,
    interstitial_interval_seconds: clean.interstitialIntervalSeconds,
    interstitial_click_interval: clean.interstitialClickInterval,

    rewarded_enabled: clean.rewardedEnabled,
    rewardedId: clean.rewardedAdUnitId,
    rewarded_id: clean.rewardedAdUnitId,
    rewarded_ad_unit_id: clean.rewardedAdUnitId,
    rewarded_bonus_amount: clean.rewardedBonusAmount,
    daily_rewarded_limit: clean.dailyRewardedLimit,

    native_enabled: clean.nativeEnabled,
    nativeId: clean.nativeAdUnitId,
    native_id: clean.nativeAdUnitId,
    native_ad_unit_id: clean.nativeAdUnitId,
    native_ad_frequency: clean.nativeAdFrequency,

    app_open_enabled: clean.appOpenEnabled,
    appOpenId: clean.appOpenAdUnitId,
    app_open_id: clean.appOpenAdUnitId,
    app_open_ad_unit_id: clean.appOpenAdUnitId,
    app_open_cooldown_minutes: clean.appOpenCooldownMinutes,

    show_on_home: clean.showOnHome,
    show_on_tournament_details: clean.showOnTournamentDetails,
    show_interstitial_on_join: clean.showInterstitialOnJoin,
    show_on_wallet: clean.showOnWallet,
    show_native_in_list: clean.showNativeInList,
    show_rewarded_for_earn: clean.showRewardedForEarn,

    // Pre-resolved active unit IDs (automatically switch between Test & Live)
    effectiveAppId,
    effectiveBannerId,
    effectiveInterstitialId,
    effectiveRewardedId,
    effectiveNativeId,
    effectiveAppOpenId,

    updatedAt: nowIso,
    updatedBy: currentUser.email || 'admin'
  };

  let wrotePrimary = false;
  let lastError: unknown = null;

  try {
    await setDoc(doc(db, 'appSettings', 'admob'), payload);
    wrotePrimary = true;
  } catch (err) {
    lastError = err;
  }

  await Promise.all([
    setDoc(doc(db, 'settings', 'admob'), payload).catch(() => {}),
    setDoc(doc(db, 'admobConfig', 'config'), payload).catch(() => {}),
    setDoc(doc(db, 'admob_config', 'config'), payload).catch(() => {}),
    setDoc(doc(db, 'app_config', 'admob'), payload).catch(() => {}),
    setDoc(doc(db, 'config', 'admob'), payload).catch(() => {})
  ]);

  if (!wrotePrimary && lastError) {
    handleFirestoreError(lastError, OperationType.WRITE, 'appSettings/admob');
  }

  await logAdminAction(
    'UPDATE_ADMOB_SETTINGS',
    'appSettings',
    'admob',
    `Updated AdMob Settings (Master: ${clean.adsEnabled ? 'ON' : 'OFF'}, Mode: ${clean.testMode ? 'TEST' : 'LIVE'})`
  );

  return clean;
}


