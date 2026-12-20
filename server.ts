import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  getManualUpiServerConfig,
  saveManualUpiServerConfig,
  getPaymentGatewayStateServer,
  setActivePaymentGatewayServer,
  parseActivePaymentGateway,
  approveManualUpiDepositServer,
  rejectManualUpiDepositServer
} from './src/services/manualUpiService';
import {
  getLumoupiAdminConfigServer,
  saveLumoupiAdminConfigServer,
  testLumoupiConnectionServer,
  createLumoupiPaymentOrderServer,
  verifyLumoupiPaymentServer,
  handleLumoupiWebhookServer
} from './src/services/lumoupiService';
import {
  getPayuAdminConfigServer,
  savePayuAdminConfigServer,
  testPayuConnectionServer,
  createPayuOrderServer,
  verifyPayuPaymentServer,
  handlePayuCallbackOrWebhookServer
} from './src/services/payuService';
import {
  getRazorpayAdminConfigServer,
  saveRazorpayAdminConfigServer,
  testRazorpayConnectionServer,
  createRazorpayOrderServer,
  verifyRazorpayPaymentServer,
  handleRazorpayWebhookServer
} from './src/services/razorpayService';
import {
  getCashfreeAdminConfigServer,
  saveCashfreeAdminConfigServer,
  testCashfreeConnectionServer,
  createCashfreeOrderServer,
  verifyCashfreePaymentServer,
  handleCashfreeWebhookServer
} from './src/services/cashfreeService';
import { readDocGatewayServer } from './src/services/gatewayCreditHelper';
import { db } from './src/firebase/config';
import { doc, setDoc, getDoc, getDocs, collection, runTransaction, deleteField } from 'firebase/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import firebaseConfig from './firebase-applet-config.json';
import {
  getSharedAdminAuth,
  getSharedAdminMessaging,
  getSharedAdminFirestore,
  configuredFirestoreDbId,
  getAdminRuntimeDiagnostics
} from './src/server/firebaseAdmin';
import {
  hashTwoStepSecret,
  verifyTwoStepAgainstCandidates,
  getEnvTwoStepSecrets,
  setCachedGlobalTwoStepHash,
  getCachedGlobalTwoStepHash,
  setCachedStaffTwoStepHash,
  getCachedStaffTwoStepHash,
  getServerLockoutStatus,
  recordFailedTwoStepAttempt,
  clearLockoutState,
  issueAdminTwoStepSession,
  verifyAdminTwoStepToken,
  revokeAdminTwoStepSessionById,
  extractTwoStepSessionToken,
  setTwoStepSessionCookie,
  clearTwoStepSessionCookie,
  getAdminSessionTtlMinutes,
  getClientIp,
  isApprovedOrigin,
  validateCsrfProtection,
  sanitizeRequestObject,
  isSafeHttpUrl,
  securityHeadersMiddleware,
  recordServerSecurityAudit,
  getRecentServerSecurityAudits,
  hasAdminFinancialPermission,
  type SecurityAuditEvent
} from './src/server/adminSecurity';

const adminAuth = getSharedAdminAuth();
const adminMessaging = getSharedAdminMessaging();
const configuredDbId = configuredFirestoreDbId;
const adminDb = getSharedAdminFirestore();

const PRIMARY_ADMIN = {
  uid: 'I0ZkTa5p4cgCTzpOV1tOyHLdVm82',
  email: 'moinbattlehelp@gmail.com',
  tier: 'primary' as const,
  label: 'Primary Admin'
};

const SECONDARY_ADMIN = {
  uid: 'gVAbMBMPTDTVBdcCNOSxNnsNe',
  email: 'allgaming95110@gmail.com',
  tier: 'secondary' as const,
  label: 'Secondary Admin'
};

const AUTHORIZED_ADMINS = [PRIMARY_ADMIN, SECONDARY_ADMIN] as const;

const ALLOWLISTED_SUPER_ADMIN_UIDS = new Set<string>(AUTHORIZED_ADMINS.map((a) => a.uid));
const ALLOWLISTED_SUPER_ADMIN_EMAILS = new Set<string>(AUTHORIZED_ADMINS.map((a) => a.email));

function getAuthorizedAdminEntry(
  uid?: string | null,
  email?: string | null,
  emailVerified: boolean = false
) {
  if (!uid || !email || emailVerified !== true) return null;
  const cleanUid = String(uid).trim();
  const cleanEmail = String(email).trim().toLowerCase();
  return AUTHORIZED_ADMINS.find((a) => a.uid === cleanUid && a.email === cleanEmail) || null;
}

const FIRESTORE_REST_BASE_SERVER = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${configuredDbId || '(default)'}/documents`;

function fromRestValueServer(val: any): any {
  if (!val || typeof val !== 'object') return undefined;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('stringValue' in val) return String(val.stringValue);
  if ('timestampValue' in val) return String(val.timestampValue);
  if ('arrayValue' in val) {
    return Array.isArray(val.arrayValue?.values)
      ? val.arrayValue.values.map((v: any) => fromRestValueServer(v))
      : [];
  }
  if ('mapValue' in val) {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val.mapValue?.fields || {})) {
      out[k] = fromRestValueServer(v);
    }
    return out;
  }
  return undefined;
}

function toRestValueServer(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toRestValueServer(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) fields[k] = toRestValueServer(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function fromRestDocServer(docJson: any): Record<string, any> | null {
  if (!docJson || !docJson.fields) return null;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(docJson.fields)) {
    out[k] = fromRestValueServer(v);
  }
  return out;
}

// Circuit-breaker: once adminDb fails with PERMISSION_DENIED in preview, skip gRPC immediately
let adminSdkServerDisabled = false;

type DetailedDocReadResult = {
  status: 'found' | 'not_found' | 'quota_exceeded' | 'permission_denied' | 'error';
  data: Record<string, any> | null;
  httpStatus?: number;
  errorCode?: string;
};

function classifyAdminSdkError(err: unknown): DetailedDocReadResult['status'] {
  const code = (err as { code?: unknown })?.code;
  const msg = err instanceof Error ? err.message : String(err || '');
  if (code === 8 || code === 'resource-exhausted' || /RESOURCE_EXHAUSTED|Quota exceeded/i.test(msg)) {
    return 'quota_exceeded';
  }
  if (code === 7 || code === 'permission-denied' || /PERMISSION_DENIED/i.test(msg)) {
    return 'permission_denied';
  }
  return 'error';
}

async function readDocDetailedWithAdminOrToken(
  colPath: string,
  docId: string,
  bearerToken?: string
): Promise<DetailedDocReadResult> {
  const canUseServiceAccount =
    getAdminRuntimeDiagnostics().adminCredentialsMode === 'service_account' &&
    !adminSdkServerDisabled;

  if (canUseServiceAccount) {
    try {
      const snap = await adminDb.doc(`${colPath}/${docId}`).get();
      return snap.exists
        ? { status: 'found', data: snap.data() || null }
        : { status: 'not_found', data: null };
    } catch (err) {
      const status = classifyAdminSdkError(err);
      if (status === 'quota_exceeded') {
        return { status: 'quota_exceeded', data: null, errorCode: 'RESOURCE_EXHAUSTED' };
      }
      if (status === 'permission_denied') {
        adminSdkServerDisabled = true;
      }
      // Fall through to caller bearer token REST lookup if available
      if (!bearerToken) {
        return {
          status,
          data: null,
          errorCode: err instanceof Error ? err.name : 'ADMIN_SDK_ERROR'
        };
      }
    }
  }

  if (!bearerToken) {
    return { status: 'error', data: null, errorCode: 'NO_CREDENTIALS' };
  }

  try {
    const encodedPath = `${colPath}/${docId}`
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    const resp = await fetch(`${FIRESTORE_REST_BASE_SERVER}/${encodedPath}`, {
      headers: { Authorization: `Bearer ${bearerToken}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(5000)
    });
    if (resp.status === 404) {
      return { status: 'not_found', data: null, httpStatus: 404 };
    }
    if (resp.status === 429) {
      return { status: 'quota_exceeded', data: null, httpStatus: 429, errorCode: 'HTTP_429' };
    }
    if (resp.status === 403) {
      return { status: 'permission_denied', data: null, httpStatus: 403, errorCode: 'HTTP_403' };
    }
    if (!resp.ok) {
      return { status: 'error', data: null, httpStatus: resp.status, errorCode: `HTTP_${resp.status}` };
    }
    const json = await resp.json();
    return { status: 'found', data: fromRestDocServer(json), httpStatus: 200 };
  } catch (err) {
    const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return {
      status: 'error',
      data: null,
      errorCode: isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR'
    };
  }
}

async function readDocWithAdminOrToken(
  colPath: string,
  docId: string,
  bearerToken?: string
): Promise<Record<string, any> | null> {
  if (!bearerToken && !adminSdkServerDisabled) {
    try {
      const snap = await adminDb.doc(`${colPath}/${docId}`).get();
      return snap.exists ? (snap.data() || null) : null;
    } catch {
      adminSdkServerDisabled = true;
      return null;
    }
  }
  if (!bearerToken) return null;
  try {
    const encodedPath = `${colPath}/${docId}`
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    const resp = await fetch(`${FIRESTORE_REST_BASE_SERVER}/${encodedPath}`, {
      headers: { Authorization: `Bearer ${bearerToken}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(5000)
    });
    if (resp.status === 404 || !resp.ok) return null;
    const json = await resp.json();
    return fromRestDocServer(json);
  } catch {
    return null;
  }
}

async function writeDocWithAdminOrToken(
  colPath: string,
  docId: string,
  data: Record<string, unknown>,
  bearerToken?: string
): Promise<void> {
  const cleanData: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) cleanData[k] = v;
  }
  if (!bearerToken && !adminSdkServerDisabled) {
    try {
      await adminDb.doc(`${colPath}/${docId}`).set(cleanData, { merge: true });
      return;
    } catch (adminErr) {
      adminSdkServerDisabled = true;
      throw adminErr;
    }
  }
  if (!bearerToken) {
    throw new Error(`Firestore write requires bearerToken for ${colPath}/${docId}`);
  }
  const encodedPath = `${colPath}/${docId}`
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const maskParams = Object.keys(cleanData)
    .map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`)
    .join('&');
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(cleanData)) {
    fields[k] = toRestValueServer(v);
  }
  const resp = await fetch(`${FIRESTORE_REST_BASE_SERVER}/${encodedPath}?${maskParams}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${bearerToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({ fields }),
    signal: AbortSignal.timeout(5000)
  });
  if (!resp.ok) {
    throw new Error(`Firestore write denied or failed for ${colPath}/${docId} (HTTP ${resp.status})`);
  }
}

async function queryCollectionByUserIdServer(
  colName: string,
  targetUserId: string,
  bearerToken?: string
): Promise<Array<Record<string, any>>> {
  const results: Array<Record<string, any>> = [];
  const seenIds = new Set<string>();
  const userFields = ['userId', 'uid'];

  await Promise.all(
    userFields.map(async (field) => {
      if (!bearerToken && !adminSdkServerDisabled) {
        try {
          const snap = await adminDb.collection(colName).where(field, '==', targetUserId).limit(200).get();
          snap.docs.forEach((d) => {
            if (!seenIds.has(d.id)) {
              seenIds.add(d.id);
              results.push({ id: d.id, ...(d.data() || {}) });
            }
          });
          return;
        } catch {
          adminSdkServerDisabled = true;
        }
      }
      if (!bearerToken) return;
      try {
        const resp = await fetch(`${FIRESTORE_REST_BASE_SERVER}:runQuery`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${bearerToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json'
          },
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: colName }],
              where: {
                fieldFilter: {
                  field: { fieldPath: field },
                  op: 'EQUAL',
                  value: { stringValue: targetUserId }
                }
              },
              limit: 200
            }
          })
        });
        if (!resp.ok) return;
        const rows = await resp.json();
        if (Array.isArray(rows)) {
          for (const row of rows) {
            if (!row?.document?.name) continue;
            const id = String(row.document.name).split('/').pop() || '';
            if (id && !seenIds.has(id)) {
              seenIds.add(id);
              const parsed = fromRestDocServer(row.document);
              if (parsed) results.push({ id, ...parsed });
            }
          }
        }
      } catch {
        // Non-fatal
      }
    })
  );
  return results;
}

type CachedStaffVerification =
  | {
      status: 'found';
      email: string;
      name: string;
      role: 'admin' | 'staff';
      permissions: string[];
      isDisabled: boolean;
      staffDoc: Record<string, any>;
      expiresAtMs: number;
    }
  | {
      status: 'not_found';
      email: string;
      expiresAtMs: number;
    };

const STAFF_CACHE_FOUND_TTL_MS = 30_000;
const STAFF_CACHE_NOT_FOUND_TTL_MS = 15_000;
const MISSING_TWO_STEP_SECRET_TTL_MS = 30_000;
const MAX_AUTH_CACHE_ENTRIES = 500;

const staffVerificationCache = new Map<string, CachedStaffVerification>();
const missingTwoStepSecretCache = new Map<string, number>();

function pruneMapIfLarge<T>(map: Map<string, T>, isExpired: (v: T, now: number) => boolean) {
  if (map.size <= MAX_AUTH_CACHE_ENTRIES) return;
  const now = Date.now();
  for (const [k, v] of map.entries()) {
    if (isExpired(v, now)) map.delete(k);
  }
  if (map.size > MAX_AUTH_CACHE_ENTRIES) {
    const excess = map.size - MAX_AUTH_CACHE_ENTRIES;
    let removed = 0;
    for (const k of map.keys()) {
      map.delete(k);
      if (++removed >= excess) break;
    }
  }
}

function getCachedStaffVerification(uid: string, email: string): CachedStaffVerification | null {
  const entry = staffVerificationCache.get(uid);
  if (!entry) return null;
  if (Date.now() > entry.expiresAtMs) {
    staffVerificationCache.delete(uid);
    return null;
  }
  if (entry.email !== email) return null;
  return entry;
}

function setCachedStaffVerification(uid: string, entry: CachedStaffVerification) {
  staffVerificationCache.set(uid, entry);
  pruneMapIfLarge(staffVerificationCache, (v, now) => now > v.expiresAtMs);
}

function isTwoStepSecretMissingCached(key: string): boolean {
  const expiresAt = missingTwoStepSecretCache.get(key);
  if (!expiresAt) return false;
  if (Date.now() > expiresAt) {
    missingTwoStepSecretCache.delete(key);
    return false;
  }
  return true;
}

function setTwoStepSecretMissingCached(key: string) {
  missingTwoStepSecretCache.set(key, Date.now() + MISSING_TWO_STEP_SECRET_TTL_MS);
  pruneMapIfLarge(missingTwoStepSecretCache, (expiresAt, now) => now > expiresAt);
}

async function verifyAdminBearerToken(req: any): Promise<{
  authorized: boolean;
  isSuperAdmin: boolean;
  uid: string;
  email: string;
  name: string;
  role: string;
  adminTier?: 'primary' | 'secondary';
  permissions: string[];
  authTime?: number;
  staffDoc?: Record<string, any> | null;
  authFailureReason?:
    | 'MISSING_TOKEN'
    | 'TOKEN_INVALID'
    | 'ACCOUNT_DISABLED'
    | 'NOT_ALLOWLISTED'
    | 'FIRESTORE_QUOTA_EXCEEDED'
    | 'STAFF_LOOKUP_FAILED';
}> {
  const authHeader = String(req.headers?.authorization || '');
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return {
      authorized: false,
      isSuperAdmin: false,
      uid: '',
      email: '',
      name: '',
      role: '',
      permissions: [],
      authFailureReason: 'MISSING_TOKEN'
    };
  }

  let decoded: any;
  try {
    decoded = await adminAuth.verifyIdToken(token);
  } catch (verifyErr: any) {
    const errCode = String(verifyErr?.code || 'unknown');
    const errMsg = verifyErr instanceof Error ? verifyErr.message : String(verifyErr || '');
    console.warn('[AdminAuth] verifyIdToken failed:', errCode, errMsg.slice(0, 180));
    return {
      authorized: false,
      isSuperAdmin: false,
      uid: '',
      email: '',
      name: '',
      role: '',
      permissions: [],
      authFailureReason: 'TOKEN_INVALID'
    };
  }
  const uid = String(decoded.uid || '').trim();
  const email = String(decoded.email || '').trim().toLowerCase();
  const emailVerified = decoded.email_verified === true;
  const name = decoded.name || (email ? email.split('@')[0] : 'Administrator');
  const authTime = typeof decoded.auth_time === 'number' ? decoded.auth_time : undefined;

  const matchedAdmin = getAuthorizedAdminEntry(uid, email, emailVerified);

  // 1. Strict Super Admin authorization: ONLY the exact Primary Admin and Secondary Admin UID + verified email pairs
  if (matchedAdmin) {
    return {
      authorized: true,
      isSuperAdmin: true,
      uid,
      email,
      name,
      role: 'super_admin',
      adminTier: matchedAdmin.tier,
      permissions: ['all'],
      authTime
    };
  }

  // 2. Provisioned Staff authorization: must have verified Google email AND matching active record in adminUsers/{uid} (or admins/{uid} only if not found)
  if (uid && email && emailVerified) {
    const cached = getCachedStaffVerification(uid, email);
    if (cached) {
      if (cached.status === 'not_found') {
        return {
          authorized: false,
          isSuperAdmin: false,
          uid,
          email,
          name,
          role: '',
          permissions: [],
          authTime,
          authFailureReason: 'NOT_ALLOWLISTED'
        };
      }
      if (cached.isDisabled) {
        return {
          authorized: false,
          isSuperAdmin: false,
          uid,
          email,
          name: cached.name || name,
          role: '',
          permissions: [],
          authTime,
          authFailureReason: 'ACCOUNT_DISABLED'
        };
      }
      return {
        authorized: true,
        isSuperAdmin: false,
        uid,
        email,
        name: cached.name || name,
        role: cached.role,
        permissions: [...cached.permissions],
        authTime,
        staffDoc: cached.staffDoc
      };
    }

    try {
      const pickEmail = (d: Record<string, any> | null): string => {
        if (!d) return '';
        for (const k of ['email', 'userEmail', 'adminEmail', 'staffEmail']) {
          const v = String(d[k] || '').trim().toLowerCase();
          if (v) return v;
        }
        return '';
      };

      const isDocDisabled = (d: Record<string, any> | null): boolean => {
        if (!d) return false;
        const status = String(d.status || 'active').trim().toLowerCase();
        return (
          d.active === false ||
          d.isActive === false ||
          ['inactive', 'disabled', 'revoked', 'blocked', 'suspended'].includes(status)
        );
      };

      const authorizeOrRejectDoc = (
        doc: Record<string, any>,
        sourceCollection: 'adminUsers' | 'admins'
      ) => {
        const disabled = isDocDisabled(doc);
        const resolvedName = String(doc.name || doc.displayName || name);
        const perms = new Set<string>();
        if (Array.isArray(doc.permissions)) {
          doc.permissions.forEach((p: unknown) => {
            if (typeof p === 'string' && p.trim().length > 0) {
              perms.add(p.trim());
            }
          });
        }
        const rawRole = String(doc.role || 'staff').trim().toLowerCase();
        const safeRole: 'admin' | 'staff' = rawRole === 'admin' ? 'admin' : 'staff';
        const permList = Array.from(perms);

        setCachedStaffVerification(uid, {
          status: 'found',
          email,
          name: resolvedName,
          role: safeRole,
          permissions: permList,
          isDisabled: disabled,
          staffDoc: doc,
          expiresAtMs: Date.now() + STAFF_CACHE_FOUND_TTL_MS
        });

        if (disabled) {
          console.warn('[AdminAuth] Staff login blocked (disabled):', {
            uid,
            emailVerified,
            sourceCollection
          });
          return {
            authorized: false,
            isSuperAdmin: false,
            uid,
            email,
            name: resolvedName,
            role: '',
            permissions: [],
            authTime,
            authFailureReason: 'ACCOUNT_DISABLED' as const
          };
        }

        console.log('[AdminAuth] Staff login authorized:', {
          uid,
          role: safeRole,
          permissionsCount: permList.length,
          sourceCollection
        });

        return {
          authorized: true,
          isSuperAdmin: false,
          uid,
          email,
          name: resolvedName,
          role: safeRole,
          permissions: permList,
          authTime,
          staffDoc: doc
        };
      };

      // Lookup exact UID doc in adminUsers/{uid} FIRST (1 read in the common path)
      const adminUserRes = await readDocDetailedWithAdminOrToken('adminUsers', uid, token);
      if (adminUserRes.status === 'quota_exceeded') {
        console.warn('[AdminAuth] Staff lookup hit Firestore quota on adminUsers/{uid}:', { uid });
        return {
          authorized: false,
          isSuperAdmin: false,
          uid,
          email,
          name,
          role: '',
          permissions: [],
          authTime,
          authFailureReason: 'FIRESTORE_QUOTA_EXCEEDED'
        };
      }

      const adminUserDoc = adminUserRes.status === 'found' ? adminUserRes.data : null;
      if (adminUserDoc && pickEmail(adminUserDoc) === email) {
        return authorizeOrRejectDoc(adminUserDoc, 'adminUsers');
      }

      // Only fall back to exact UID lookup in admins/{uid} if adminUsers/{uid} did not authorize
      const legacyAdminRes = await readDocDetailedWithAdminOrToken('admins', uid, token);
      if (legacyAdminRes.status === 'quota_exceeded') {
        console.warn('[AdminAuth] Staff lookup hit Firestore quota on admins/{uid}:', { uid });
        return {
          authorized: false,
          isSuperAdmin: false,
          uid,
          email,
          name,
          role: '',
          permissions: [],
          authTime,
          authFailureReason: 'FIRESTORE_QUOTA_EXCEEDED'
        };
      }

      const legacyAdminDoc = legacyAdminRes.status === 'found' ? legacyAdminRes.data : null;
      if (legacyAdminDoc && pickEmail(legacyAdminDoc) === email) {
        return authorizeOrRejectDoc(legacyAdminDoc, 'admins');
      }

      const sawLookupFailure =
        adminUserRes.status === 'error' ||
        legacyAdminRes.status === 'error' ||
        adminUserRes.status === 'permission_denied' ||
        legacyAdminRes.status === 'permission_denied';

      console.warn('[AdminAuth] Staff lookup did not authorize:', {
        uid,
        emailVerified,
        adminUsersStatus: adminUserRes.status,
        adminsStatus: legacyAdminRes.status,
        adminUsersHttp: adminUserRes.httpStatus || null,
        adminsHttp: legacyAdminRes.httpStatus || null,
        sawLookupFailure
      });

      if (sawLookupFailure) {
        return {
          authorized: false,
          isSuperAdmin: false,
          uid,
          email,
          name,
          role: '',
          permissions: [],
          authTime,
          authFailureReason: 'STAFF_LOOKUP_FAILED'
        };
      }

      // Only cache genuine not_found / non-matching docs (never cache errors or quota exhaustion)
      setCachedStaffVerification(uid, {
        status: 'not_found',
        email,
        expiresAtMs: Date.now() + STAFF_CACHE_NOT_FOUND_TTL_MS
      });
    } catch (staffErr) {
      console.warn(
        '[AdminAuth] Staff directory lookup exception:',
        staffErr instanceof Error ? staffErr.message : String(staffErr)
      );
      return {
        authorized: false,
        isSuperAdmin: false,
        uid,
        email,
        name,
        role: '',
        permissions: [],
        authTime,
        authFailureReason: 'STAFF_LOOKUP_FAILED'
      };
    }
  } else {
    console.warn('[AdminAuth] Non-super-admin identity missing verified email:', {
      uidPresent: Boolean(uid),
      emailPresent: Boolean(email),
      emailVerified
    });
  }

  return {
    authorized: false,
    isSuperAdmin: false,
    uid,
    email,
    name,
    role: '',
    permissions: [],
    authTime,
    authFailureReason: 'NOT_ALLOWLISTED'
  };
}

function hasServerPrivacyPermission(
  verification: { authorized: boolean; isSuperAdmin: boolean; permissions: string[] },
  required: 'privacy_view' | 'privacy_process' | 'privacy_export' | 'privacy_delete'
): boolean {
  if (!verification.authorized) return false;
  if (verification.isSuperAdmin || verification.permissions.includes('all')) return true;
  if (verification.permissions.includes(required)) return true;
  if (
    required === 'privacy_view' &&
    (verification.permissions.includes('privacy_process') ||
      verification.permissions.includes('privacy_export') ||
      verification.permissions.includes('privacy_delete'))
  ) {
    return true;
  }
  return false;
}

// In-memory sliding-window rate limiter for sensitive admin/payment/privacy endpoints
const rateLimitBuckets = new Map<string, number[]>();

function createRateLimiter(options: { windowMs: number; max: number; scope: string }) {
  return (req: any, res: any, next: any) => {
    const now = Date.now();
    const ip = String(req.headers['x-forwarded-for'] || req.ip || 'unknown').split(',')[0].trim();
    // Key strictly by scope + client IP so rotating forged Authorization headers cannot bypass rate limits
    const key = `${options.scope}:${ip}`;

    const timestamps = (rateLimitBuckets.get(key) || []).filter((ts) => now - ts < options.windowMs);
    if (timestamps.length >= options.max) {
      const retryAfterSec = Math.max(1, Math.ceil((options.windowMs - (now - timestamps[0])) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        status: 'RATE_LIMITED',
        message: `Too many requests for ${options.scope}. Please retry in ${retryAfterSec}s.`
      });
    }
    timestamps.push(now);
    rateLimitBuckets.set(key, timestamps);
    if (rateLimitBuckets.size > 5000) {
      for (const [k, v] of rateLimitBuckets.entries()) {
        if (v.length === 0 || now - v[v.length - 1] > options.windowMs) {
          rateLimitBuckets.delete(k);
        }
      }
    }
    return next();
  };
}

// Temporary protected DPDP export download store (short-lived, admin-bound, single-server memory)
interface ProtectedExportEntry {
  token: string;
  adminUid: string;
  requestId: string;
  targetUserId: string;
  filename: string;
  payloadJson: string;
  expiresAtMs: number;
  downloadCount: number;
}
const protectedPrivacyExports = new Map<string, ProtectedExportEntry>();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function createExpressApp(options?: { mountFrontend?: boolean }) {
  const app = express();
  const mountFrontend = options?.mountFrontend !== false;
  const PORT = parseInt(process.env.PORT || '3000', 10);

  app.set('trust proxy', 1);
  app.use(securityHeadersMiddleware);

  // Strict CORS: exact configured origins, same-origin host match, or non-browser requests without Origin header
  app.use((req, res, next) => {
    return cors({
      origin: (origin, callback) => {
        if (isApprovedOrigin(origin, req)) {
          return callback(null, true);
        }
        return callback(null, false);
      },
      credentials: true,
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'X-Requested-With',
        'X-Admin-2FA-Session',
        'X-CSRF-Token'
      ]
    })(req, res, next);
  });

  // Apply sliding-window rate limits to sensitive API namespaces
  app.use('/api/admin/two-step', createRateLimiter({ windowMs: 60_000, max: 15, scope: 'admin_two_step' }));
  app.use('/api/privacy', createRateLimiter({ windowMs: 60_000, max: 60, scope: 'privacy_api' }));
  app.use('/api/payments', createRateLimiter({ windowMs: 60_000, max: 60, scope: 'payments_api' }));
  app.use('/api/webhooks', createRateLimiter({ windowMs: 60_000, max: 120, scope: 'webhooks_api' }));
  app.use('/api/deposits', createRateLimiter({ windowMs: 60_000, max: 45, scope: 'deposits_api' }));
  app.use('/api/withdrawals', createRateLimiter({ windowMs: 60_000, max: 45, scope: 'withdrawals_api' }));
  app.use('/api/wallet', createRateLimiter({ windowMs: 60_000, max: 40, scope: 'wallet_api' }));
  app.use('/api/promo', createRateLimiter({ windowMs: 60_000, max: 20, scope: 'promo_api' }));
  app.use('/api/promo-codes', createRateLimiter({ windowMs: 60_000, max: 20, scope: 'promo_api' }));
  app.use('/api/promocodes', createRateLimiter({ windowMs: 60_000, max: 20, scope: 'promo_api' }));
  app.use('/api/admin', createRateLimiter({ windowMs: 60_000, max: 90, scope: 'admin_api' }));
  app.use('/api/notifications/send-fcm', createRateLimiter({ windowMs: 60_000, max: 30, scope: 'fcm_push' }));

  // Capture RAW body bytes for cryptographic webhook signature verification
  app.use(express.json({
    limit: '5mb',
    verify: (req: any, _res, buf) => {
      req.rawBody = buf;
    }
  }));

  app.use(express.urlencoded({
    extended: true,
    limit: '5mb',
    verify: (req: any, _res, buf) => {
      req.rawBody = buf;
    }
  }));

  // Block prototype pollution keys across all parsed request payloads
  app.use((req: any, _res, next) => {
    if (req.body && typeof req.body === 'object') {
      req.body = sanitizeRequestObject(req.body);
    }
    return next();
  });

  function extractBearerToken(req: any): string {
    const authHeader = String(req.headers?.authorization || '');
    return authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  }

  async function persistSecurityAuditToFirestore(
    event: SecurityAuditEvent,
    bearerToken?: string
  ): Promise<void> {
    try {
      await writeDocWithAdminOrToken(
        'auditLogs',
        event.id,
        {
          adminUid: event.adminUid,
          adminEmail: event.adminEmail,
          action: event.action,
          recordId: event.recordId,
          status: event.status,
          ip: event.ip,
          userAgent: event.userAgent,
          detail: event.detail,
          timestamp: event.timestamp,
          source: 'server_security'
        },
        bearerToken
      );
    } catch {
      // Non-fatal fallback; event remains in server security audit ring buffer
    }
  }

  async function resolveAdminTwoStepCandidates(
    uid: string,
    isSuperAdmin: boolean,
    bearerToken?: string,
    prefetchedAdminDoc?: Record<string, any> | null
  ): Promise<{ candidates: string[]; setupRequired: boolean }> {
    const candidates: string[] = [];
    let quotaHit = false;

    // 1. Environment-managed secrets (primary + previous for zero-downtime secret rotation)
    const envSecrets = getEnvTwoStepSecrets();
    for (const secret of envSecrets) {
      candidates.push(secret);
    }

    // 2. Per-admin hashed secret (server cache or Firestore adminSecuritySecrets/{uid})
    let staffHash = getCachedStaffTwoStepHash(uid);
    if (!staffHash && !isTwoStepSecretMissingCached(uid)) {
      const staffSecretRes = await readDocDetailedWithAdminOrToken('adminSecuritySecrets', uid, bearerToken).catch(
        () => ({ status: 'error' as const, data: null })
      );
      if (staffSecretRes.status === 'found' && staffSecretRes.data?.codeHash && String(staffSecretRes.data.codeHash).startsWith('scrypt:')) {
        staffHash = String(staffSecretRes.data.codeHash);
        setCachedStaffTwoStepHash(uid, staffHash);
        missingTwoStepSecretCache.delete(uid);
      } else if (staffSecretRes.status === 'not_found') {
        setTwoStepSecretMissingCached(uid);
      } else if (staffSecretRes.status === 'quota_exceeded') {
        quotaHit = true;
      }
    }
    if (staffHash) {
      candidates.push(staffHash);
    }

    // 3. Global hashed secret (for Super Admins or staff without an individual hash)
    if (!quotaHit && (isSuperAdmin || !staffHash)) {
      let globalHash = getCachedGlobalTwoStepHash();
      if (!globalHash && !isTwoStepSecretMissingCached('global')) {
        const globalSecretRes = await readDocDetailedWithAdminOrToken('adminSecuritySecrets', 'global', bearerToken).catch(
          () => ({ status: 'error' as const, data: null })
        );
        if (globalSecretRes.status === 'found' && globalSecretRes.data?.codeHash && String(globalSecretRes.data.codeHash).startsWith('scrypt:')) {
          globalHash = String(globalSecretRes.data.codeHash);
          setCachedGlobalTwoStepHash(globalHash);
          missingTwoStepSecretCache.delete('global');
        } else if (globalSecretRes.status === 'not_found') {
          setTwoStepSecretMissingCached('global');
        } else if (globalSecretRes.status === 'quota_exceeded') {
          quotaHit = true;
        }
      }
      if (globalHash) {
        candidates.push(globalHash);
      }
    }

    // 4. Legacy hashed field in adminUsers/{uid} or admins/{uid} (reuse prefetched doc to avoid duplicate reads)
    if (!staffHash) {
      if (prefetchedAdminDoc !== undefined) {
        const docHash = String(prefetchedAdminDoc?.twoStepCodeHash || '').trim();
        if (docHash.startsWith('scrypt:')) {
          candidates.push(docHash);
          setCachedStaffTwoStepHash(uid, docHash);
        }
      } else if (!quotaHit) {
        const adminUserRes = await readDocDetailedWithAdminOrToken('adminUsers', uid, bearerToken).catch(
          () => ({ status: 'error' as const, data: null })
        );
        let docHash =
          adminUserRes.status === 'found' ? String(adminUserRes.data?.twoStepCodeHash || '').trim() : '';
        if (!docHash && adminUserRes.status !== 'quota_exceeded') {
          const legacyAdminRes = await readDocDetailedWithAdminOrToken('admins', uid, bearerToken).catch(
            () => ({ status: 'error' as const, data: null })
          );
          if (legacyAdminRes.status === 'found') {
            docHash = String(legacyAdminRes.data?.twoStepCodeHash || '').trim();
          }
        }
        if (docHash.startsWith('scrypt:')) {
          candidates.push(docHash);
          setCachedStaffTwoStepHash(uid, docHash);
        }
      }
    }

    return {
      candidates,
      setupRequired: candidates.length === 0
    };
  }

  function requireVerifiedTwoStepSession(
    req: any,
    res: any,
    verification: {
      authorized: boolean;
      isSuperAdmin: boolean;
      uid: string;
      email: string;
      permissions: string[];
    },
    options?: {
      financialScope?: 'deposits' | 'withdrawals' | 'wallet' | 'gateway' | 'staff' | 'notifications';
    }
  ) {
    const bearerToken = extractBearerToken(req);
    const { token, source } = extractTwoStepSessionToken(req);
    const check = verifyAdminTwoStepToken(token, verification.uid);

    if (!check.valid) {
      recordServerSecurityAudit({
        adminUid: verification.uid,
        adminEmail: verification.email,
        action: 'SECURITY_UNVERIFIED_SESSION_BLOCKED',
        recordId: String(req.path || 'api'),
        status: 'failure',
        req,
        detail: `Blocked ${req.method} ${req.path}: ${check.reason}`,
        persistFn: (ev) => persistSecurityAuditToFirestore(ev, bearerToken)
      });
      res.status(403).json({
        ok: false,
        status: 'FORBIDDEN',
        errorCode: 'TWO_STEP_SESSION_REQUIRED',
        reason: check.reason,
        message: 'Server-verified 2-Step Verification session is required. Please verify your 2-Step code.'
      });
      return null;
    }

    const csrfCheck = validateCsrfProtection(req, check.session, source);
    if (!csrfCheck.ok) {
      recordServerSecurityAudit({
        adminUid: verification.uid,
        adminEmail: verification.email,
        action: 'SECURITY_CSRF_BLOCKED',
        recordId: String(req.path || 'api'),
        status: 'failure',
        req,
        detail: `Blocked ${req.method} ${req.path}: ${csrfCheck.reason}`,
        persistFn: (ev) => persistSecurityAuditToFirestore(ev, bearerToken)
      });
      res.status(403).json({
        ok: false,
        status: 'FORBIDDEN',
        errorCode: 'CSRF_VALIDATION_FAILED',
        reason: csrfCheck.reason,
        message: 'CSRF security validation failed. Refresh the page and try again.'
      });
      return null;
    }

    if (options?.financialScope && !hasAdminFinancialPermission(verification, options.financialScope)) {
      recordServerSecurityAudit({
        adminUid: verification.uid,
        adminEmail: verification.email,
        action: 'SECURITY_PRIVILEGE_DENIED',
        recordId: String(req.path || 'api'),
        status: 'failure',
        req,
        detail: `Blocked ${req.method} ${req.path}: missing ${options.financialScope} permission`,
        persistFn: (ev) => persistSecurityAuditToFirestore(ev, bearerToken)
      });
      res.status(403).json({
        ok: false,
        status: 'FORBIDDEN',
        errorCode: 'INSUFFICIENT_PERMISSION',
        message: `Insufficient privileges for ${options.financialScope} operation.`
      });
      return null;
    }

    return check.session;
  }

  // ----------------- MANUAL UPI PAYMENT HEALTH & PUBLIC SAFE CONFIG -----------------
  app.get('/api/payments/manual-upi/config', async (req: any, res) => {
    try {
      const callerIdToken = extractBearerToken(req) || undefined;
      const config = await getManualUpiServerConfig(callerIdToken);
      const resolvedName = config.merchantName || config.accountName || config.upiName;
      const resolvedInstructions = config.paymentInstructions || config.instructions || '';
      const resolvedSupport = config.supportEmail || config.supportContact || '';
      return res.status(200).json({
        status: 'SUCCESS',
        provider: 'MANUAL_UPI',
        paymentMethod: 'MANUAL UPI',
        activePaymentGateway: config.activePaymentGateway,
        manualUpiEnabled: config.manualUpiEnabled,
        enabled: config.manualUpiEnabled,
        enableManualDeposit: config.manualUpiEnabled,
        upiId: config.upiId,
        upiName: resolvedName,
        accountName: resolvedName,
        merchantName: resolvedName,
        qrCodeUrl: config.qrCodeUrl,
        qrImageUrl: config.qrCodeUrl,
        upiQrUrl: config.qrCodeUrl,
        minDeposit: config.minDeposit,
        maxDeposit: config.maxDeposit,
        paymentInstructions: resolvedInstructions,
        instructions: resolvedInstructions,
        supportEmail: resolvedSupport,
        supportContact: resolvedSupport,
        updatedAt: config.updatedAt,
        updatedBy: config.updatedBy,
        syncDiagnostics: config.syncDiagnostics
      });
    } catch (err) {
      return res.status(500).json({
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to load Manual UPI configuration'
      });
    }
  });

  // ----------------- SERVER-AUTHORITATIVE ATOMIC DEPOSIT APPROVAL & REJECTION -----------------
  app.post(['/api/deposits/:depositId/approve', '/api/deposits/approve'], async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(403).json({
          ok: false,
          status: 'FORBIDDEN',
          message: 'Unauthorized admin request.'
        });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'deposits'
      });
      if (!verifiedSession) return;

      const depositId = String(req.params?.depositId || req.body?.depositId || '').trim();
      const adminRemark = String(req.body?.adminRemark ?? req.body?.remark ?? '').trim();
      const callerIdToken = extractBearerToken(req);

      const result = await approveManualUpiDepositServer({
        depositId,
        adminUid: verification.uid,
        adminEmail: verification.email || verification.uid,
        adminRemark,
        callerIdToken
      });

      recordServerSecurityAudit({
        adminUid: verification.uid,
        adminEmail: verification.email,
        action: 'DEPOSIT_APPROVE_ATTEMPT',
        recordId: depositId,
        status: result.ok ? 'success' : 'failure',
        req,
        detail: `Deposit ${depositId} approve result: ${result.status}`,
        persistFn: (ev) => persistSecurityAuditToFirestore(ev, callerIdToken)
      });

      return res.status(result.statusCode).json(result);
    } catch (err) {
      console.error('[ManualUPI Approve] Error:', err instanceof Error ? err.message : err);
      return res.status(500).json({
        ok: false,
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to approve deposit right now.'
      });
    }
  });

  app.post(['/api/deposits/:depositId/reject', '/api/deposits/reject'], async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(403).json({
          ok: false,
          status: 'FORBIDDEN',
          message: 'Unauthorized admin request.'
        });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'deposits'
      });
      if (!verifiedSession) return;

      const depositId = String(req.params?.depositId || req.body?.depositId || '').trim();
      const rejectionReason = String(
        req.body?.rejectionReason ?? req.body?.reason ?? ''
      ).trim();
      const callerIdToken = extractBearerToken(req);

      const result = await rejectManualUpiDepositServer({
        depositId,
        adminUid: verification.uid,
        adminEmail: verification.email || verification.uid,
        rejectionReason,
        callerIdToken
      });

      recordServerSecurityAudit({
        adminUid: verification.uid,
        adminEmail: verification.email,
        action: 'DEPOSIT_REJECT_ATTEMPT',
        recordId: depositId,
        status: result.ok ? 'success' : 'failure',
        req,
        detail: `Deposit ${depositId} reject result: ${result.status}`,
        persistFn: (ev) => persistSecurityAuditToFirestore(ev, callerIdToken)
      });

      return res.status(result.statusCode).json(result);
    } catch (err) {
      console.error('[ManualUPI Reject] Error:', err instanceof Error ? err.message : err);
      return res.status(500).json({
        ok: false,
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to reject deposit right now.'
      });
    }
  });

  // ----------------- AUTHORIZED WALLET METADATA SYNC (FOR ANDROID USER APP) -----------------
  app.post(['/api/wallet/sync-metadata', '/api/wallet/sync'], async (req: any, res) => {
    const callerIdToken = extractBearerToken(req);
    if (!callerIdToken) {
      return res.status(401).json({ status: 'UNAUTHORIZED', message: 'Firebase ID token is required' });
    }

    let decodedUid = '';
    let isAuthorizedAdmin = false;
    try {
      const decoded = await adminAuth.verifyIdToken(callerIdToken);
      decodedUid = decoded.uid;
      const adminCheck = await verifyAdminBearerToken(req).catch(() => ({ authorized: false }));
      isAuthorizedAdmin = Boolean(adminCheck.authorized);
    } catch {
      return res.status(401).json({ status: 'UNAUTHORIZED', message: 'Invalid or expired Firebase ID token' });
    }

    const { userId, upiId, phone, displayName, email, fcmToken } = req.body || {};
    const cleanUid = String(userId || decodedUid).trim();
    if (!cleanUid) {
      return res.status(400).json({ status: 'ERROR', message: 'User ID (userId) is required' });
    }
    if (!isAuthorizedAdmin && cleanUid !== decodedUid) {
      return res.status(403).json({ status: 'FORBIDDEN', message: 'Cannot sync metadata for another user' });
    }

    try {
      const nowIso = new Date().toISOString();
      const payload: Record<string, any> = {
        userId: cleanUid,
        updatedAt: nowIso
      };
      if (upiId) payload.upiId = String(upiId).trim();
      if (phone) payload.phone = String(phone).trim();
      if (displayName) payload.displayName = String(displayName).trim();
      if (email) payload.email = String(email).trim();
      if (fcmToken) payload.fcmToken = String(fcmToken).trim();

      try {
        await adminDb.collection('wallets').doc(cleanUid).set(payload, { merge: true });
      } catch {
        const walletRef = doc(db, 'wallets', cleanUid);
        await runTransaction(db, async (transaction) => {
          await transaction.get(walletRef);
          transaction.set(walletRef, payload, { merge: true });
        });
      }

      return res.status(200).json({
        status: 'SUCCESS',
        message: 'Wallet metadata synchronized successfully',
        userId: cleanUid
      });
    } catch (err) {
      console.error('[Wallet API] Failed to sync wallet metadata:', err instanceof Error ? err.message : err);
      return res.status(500).json({ status: 'ERROR', message: 'Failed to synchronize wallet metadata' });
    }
  });

  // Short-window duplicate deposit guard (prevents rapid double-submit & automated spam)
  const recentDepositSubmissions = new Map<string, number>();

  // ----------------- AUTHORIZED DEPOSIT REQUEST INITIATION (FOR ANDROID USER APP) -----------------
  app.post(['/api/wallet/deposit-request', '/api/deposits/create'], async (req: any, res) => {
    const callerIdToken = extractBearerToken(req);
    if (!callerIdToken) {
      return res.status(401).json({ status: 'UNAUTHORIZED', message: 'Firebase ID token is required' });
    }

    let decodedUid = '';
    let isAuthorizedAdmin = false;
    try {
      const decoded = await adminAuth.verifyIdToken(callerIdToken);
      if (decoded.firebase?.sign_in_provider === 'anonymous') {
        return res.status(403).json({
          status: 'FORBIDDEN',
          message: 'Anonymous accounts cannot submit financial deposit requests. Please sign in.'
        });
      }
      decodedUid = decoded.uid;
      const adminCheck = await verifyAdminBearerToken(req).catch(() => ({ authorized: false }));
      isAuthorizedAdmin = Boolean(adminCheck.authorized);
    } catch {
      return res.status(401).json({ status: 'UNAUTHORIZED', message: 'Invalid or expired Firebase ID token' });
    }

    const { userId, amount, utrNumber, customerEmail, customerPhone, screenshotUrl } = req.body || {};
    const cleanUid = String(userId || decodedUid).trim();
    const numericAmount = Number(amount);
    if (!cleanUid || !Number.isFinite(numericAmount) || numericAmount <= 0 || numericAmount > 500000) {
      return res.status(400).json({ status: 'ERROR', message: 'Valid userId and positive amount are required' });
    }
    if (!isAuthorizedAdmin && cleanUid !== decodedUid) {
      return res.status(403).json({ status: 'FORBIDDEN', message: 'Cannot create deposit request for another user' });
    }

    const cleanUtr = utrNumber ? String(utrNumber).trim() : 'PENDING_PAYMENT';
    const normalizedUtr = cleanUtr.toLowerCase().replace(/[^a-z0-9]/g, '');
    const nowMs = Date.now();
    const dedupKey = `${cleanUid}:${numericAmount}:${normalizedUtr}`;
    const lastSubMs = recentDepositSubmissions.get(dedupKey) || 0;
    if (nowMs - lastSubMs < 60_000) {
      return res.status(429).json({
        status: 'DUPLICATE_REQUEST',
        message: 'A matching deposit request was just submitted. Please wait before submitting again.'
      });
    }

    // Duplicate UTR guard (reject if UTR was already used in paymentIdempotency)
    if (normalizedUtr && normalizedUtr !== 'pendingpayment' && normalizedUtr.length >= 6) {
      const existingUtrLock = await readDocWithAdminOrToken(
        'paymentIdempotency',
        `utr_${normalizedUtr}`,
        callerIdToken
      ).catch(() => null);
      if (existingUtrLock) {
        return res.status(409).json({
          status: 'DUPLICATE_UTR',
          message: `UTR "${cleanUtr}" has already been verified and credited. Duplicate submissions are not permitted.`
        });
      }
    }

    recentDepositSubmissions.set(dedupKey, nowMs);
    if (recentDepositSubmissions.size > 2000) {
      for (const [k, ts] of recentDepositSubmissions.entries()) {
        if (nowMs - ts > 120_000) recentDepositSubmissions.delete(k);
      }
    }

    try {
      const nowIso = new Date().toISOString();
      const depositId = `dep_req_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const depositPayload = {
        id: depositId,
        requestId: depositId,
        userId: cleanUid,
        amount: numericAmount,
        utrNumber: cleanUtr,
        paymentMethod: 'MANUAL UPI',
        screenshotUrl: screenshotUrl ? String(screenshotUrl).trim() : '',
        balanceCredited: false,
        customerEmail: customerEmail ? String(customerEmail).trim() : '',
        customerPhone: customerPhone ? String(customerPhone).trim() : '',
        status: 'pending',
        approvalStatus: 'PENDING',
        createdAt: nowIso,
        updatedAt: nowIso
      };

      await writeDocWithAdminOrToken('deposits', depositId, depositPayload, callerIdToken);

      return res.status(200).json({
        status: 'SUCCESS',
        depositId,
        amount: numericAmount,
        statusText: 'pending',
        message: 'Deposit request recorded. Awaiting payment verification.'
      });
    } catch (err) {
      console.error('[Wallet API] Failed to create deposit request:', err instanceof Error ? err.message : err);
      return res.status(500).json({ status: 'ERROR', message: 'Failed to record deposit request' });
    }
  });

  // ----------------- SERVER-AUTHORITATIVE SINGLE-TRANSACTION WITHDRAWAL STATUS UPDATE -----------------
  const activeWithdrawalLocks = new Set<string>();

  app.post(['/api/withdrawals/:withdrawalId/status', '/api/withdrawals/status'], async (req: any, res) => {
    const withdrawalId = String(req.params?.withdrawalId || req.body?.withdrawalId || '').trim();
    if (!withdrawalId) {
      return res.status(400).json({ ok: false, status: 'ERROR', message: 'Withdrawal ID is required.' });
    }

    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(403).json({ ok: false, status: 'FORBIDDEN', message: 'Unauthorized admin request.' });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'withdrawals'
      });
      if (!verifiedSession) return;

      const newStatus = String(req.body?.status || '').trim().toLowerCase() as 'processing' | 'paid' | 'rejected';
      const paymentRefOrReason = String(req.body?.paymentRefOrReason || '').trim();

      if (!['processing', 'paid', 'rejected'].includes(newStatus)) {
        return res.status(400).json({ ok: false, status: 'ERROR', message: 'Invalid withdrawal status.' });
      }
      if (newStatus === 'paid' && !paymentRefOrReason) {
        return res.status(400).json({
          ok: false,
          status: 'ERROR',
          message: 'Payment Reference / UTR number is strictly required to mark payout as Paid.'
        });
      }
      if (newStatus === 'rejected' && !paymentRefOrReason) {
        return res.status(400).json({
          ok: false,
          status: 'ERROR',
          message: 'A clear rejection reason is required before refunding winning balance.'
        });
      }

      if (activeWithdrawalLocks.has(withdrawalId)) {
        return res.status(409).json({
          ok: false,
          status: 'ALREADY_PROCESSING',
          message: 'This withdrawal is already being processed. Please wait.'
        });
      }
      activeWithdrawalLocks.add(withdrawalId);

      try {
        const callerToken = extractBearerToken(req);
        const adminEmail = verification.email || verification.uid;
        const nowIso = new Date().toISOString();

        // 1. Locate withdrawal across known collections
        const wdCollections = ['withdrawals', 'withdrawalRequests', 'withdrawal_requests'];
        let resolvedCol = 'withdrawals';
        let wdData: Record<string, any> | null = null;
        for (const col of wdCollections) {
          const found = await readDocWithAdminOrToken(col, withdrawalId, callerToken);
          if (found) {
            resolvedCol = col;
            wdData = found;
            break;
          }
        }
        if (!wdData) {
          return res.status(404).json({ ok: false, status: 'NOT_FOUND', message: 'Withdrawal request not found.' });
        }

        const currentStatusRaw = String(wdData.status || 'pending').toLowerCase().trim();
        const isAlreadyPaid =
          currentStatusRaw === 'paid' ||
          currentStatusRaw === 'approved' ||
          currentStatusRaw === 'completed' ||
          currentStatusRaw === 'success' ||
          wdData.payoutProcessed === true;
        const isAlreadyRejected =
          currentStatusRaw === 'rejected' ||
          currentStatusRaw === 'failed' ||
          currentStatusRaw === 'cancelled' ||
          wdData.refundProcessed === true;

        if (isAlreadyPaid || isAlreadyRejected) {
          return res.status(409).json({
            ok: false,
            status: 'ALREADY_FINALIZED',
            message: `This withdrawal request has already been ${isAlreadyPaid ? 'marked as PAID' : 'REJECTED and refunded'}. Duplicate actions are blocked.`
          });
        }

        const targetUserId = String(wdData.userId || wdData.uid || '').trim();
        const amount = Number(wdData.amount || 0);
        if (!targetUserId || !Number.isFinite(amount) || amount <= 0) {
          return res.status(400).json({
            ok: false,
            status: 'INVALID_WITHDRAWAL',
            message: 'Invalid withdrawal record (missing userId or positive amount).'
          });
        }

        // 2. Locate the SINGLE existing withdrawal transaction so we update it in-place (NEVER create a duplicate)
        const existingTxnIds = new Set<string>();
        const directFields = ['transactionId', 'txnId', 'ledgerId', 'walletTransactionId'];
        for (const f of directFields) {
          const val = String(wdData[f] || '').trim();
          if (val) existingTxnIds.add(val);
        }

        const userTxns = await queryCollectionByUserIdServer('transactions', targetUserId, callerToken);
        for (const t of userTxns) {
          const relId = String(t.relatedId || t.withdrawalId || t.requestId || '').trim();
          const typeStr = String(t.transactionType || t.type || '').toLowerCase();
          if (relId === withdrawalId) {
            existingTxnIds.add(String(t.id));
          } else if (
            existingTxnIds.size === 0 &&
            typeStr.includes('withdraw') &&
            Math.abs(Number(t.amount || 0) - amount) < 0.01 &&
            ['pending', 'processing', 'initiated'].includes(String(t.status || 'pending').toLowerCase())
          ) {
            const wdCreatedMs = Date.parse(String(wdData.createdAt || '')) || 0;
            const txnCreatedMs = Date.parse(String(t.createdAt || t.timestamp || '')) || 0;
            if (!wdCreatedMs || !txnCreatedMs || Math.abs(wdCreatedMs - txnCreatedMs) < 10 * 60 * 1000) {
              existingTxnIds.add(String(t.id));
            }
          }
        }

        const safeId = withdrawalId.replace(/[^a-zA-Z0-9_-]/g, '_');
        const primaryTxnId =
          Array.from(existingTxnIds)[0] ||
          (await readDocWithAdminOrToken('transactions', `txn_wd_${safeId}`, callerToken) ? `txn_wd_${safeId}` : `txn_wd_${safeId}`);
        const allTxnIdsToUpdate = Array.from(new Set([primaryTxnId, ...Array.from(existingTxnIds)]));

        // 3. Read wallet & user docs
        const [walletData, userData] = await Promise.all([
          readDocWithAdminOrToken('wallets', targetUserId, callerToken),
          readDocWithAdminOrToken('users', targetUserId, callerToken)
        ]);

        const prevWin = Number(walletData?.winningBalance ?? userData?.winningBalance ?? 0);
        const prevMain = Number(walletData?.mainBalance ?? userData?.mainBalance ?? 0);
        const prevBonus = Number(walletData?.bonusBalance ?? userData?.bonusBalance ?? 0);
        const prevTotalWithdrawals = Number(walletData?.totalWithdrawals ?? 0);

        const docPathPrefix = `projects/${firebaseConfig.projectId}/databases/${configuredDbId || '(default)'}/documents`;
        const buildUpdateWrite = (col: string, docId: string, fieldsObj: Record<string, unknown>, precondition?: Record<string, unknown>) => {
          const clean: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(fieldsObj)) {
            if (v !== undefined) clean[k] = v;
          }
          const restFields: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(clean)) {
            restFields[k] = toRestValueServer(v);
          }
          return {
            update: {
              name: `${docPathPrefix}/${col}/${docId}`,
              fields: restFields
            },
            updateMask: { fieldPaths: Object.keys(clean) },
            ...(precondition ? { currentDocument: precondition } : {})
          };
        };

        const writes: any[] = [];

        // Atomic idempotency lock for terminal statuses (paid / rejected) — guarantees exactly-once execution
        if (newStatus === 'paid' || newStatus === 'rejected') {
          writes.push(
            buildUpdateWrite(
              'paymentIdempotency',
              `wd_${safeId}`,
              {
                id: `wd_${safeId}`,
                type: 'withdrawal_finalization',
                withdrawalId,
                userId: targetUserId,
                finalStatus: newStatus,
                amount,
                transactionId: primaryTxnId,
                processedBy: adminEmail,
                processedAt: nowIso
              },
              { exists: false }
            )
          );
        }

        // Withdrawal document update
        const wdUpdates: Record<string, unknown> = {
          status: newStatus,
          reviewedBy: adminEmail,
          reviewedAt: nowIso,
          updatedAt: nowIso,
          transactionId: primaryTxnId
        };
        if (newStatus === 'paid') {
          wdUpdates.paymentReference = paymentRefOrReason;
          wdUpdates.payoutProcessed = true;
          wdUpdates.paidAt = nowIso;
          wdUpdates.paidBy = adminEmail;
        } else if (newStatus === 'rejected') {
          wdUpdates.rejectionReason = paymentRefOrReason;
          wdUpdates.refundProcessed = true;
          wdUpdates.rejectedAt = nowIso;
          wdUpdates.rejectedBy = adminEmail;
        }
        writes.push(buildUpdateWrite(resolvedCol, withdrawalId, wdUpdates));

        // Update wallet & user profile atomically
        if (newStatus === 'paid') {
          writes.push(
            buildUpdateWrite('wallets', targetUserId, {
              totalWithdrawals: prevTotalWithdrawals + amount,
              updatedAt: nowIso
            })
          );
        } else if (newStatus === 'rejected') {
          const refundedWin = prevWin + amount;
          writes.push(
            buildUpdateWrite('wallets', targetUserId, {
              userId: targetUserId,
              winningBalance: refundedWin,
              updatedAt: nowIso
            })
          );
          if (userData) {
            writes.push(
              buildUpdateWrite('users', targetUserId, {
                winningBalance: refundedWin,
                walletBalance: prevMain + refundedWin + prevBonus,
                updatedAt: nowIso
              })
            );
          }
        }

        // Update the EXISTING withdrawal transaction in-place (ZERO duplicate records!)
        for (const tid of allTxnIdsToUpdate) {
          if (newStatus === 'paid') {
            writes.push(
              buildUpdateWrite('transactions', tid, {
                id: tid,
                userId: targetUserId,
                userEmail: String(wdData.userEmail || userData?.email || ''),
                transactionType: 'Withdrawal',
                type: 'withdrawal',
                amount,
                walletType: 'winning',
                status: 'successful',
                withdrawalStatus: 'paid',
                paymentReference: paymentRefOrReason,
                reference: `Withdrawal Paid (Ref: ${paymentRefOrReason})`,
                relatedId: withdrawalId,
                withdrawalId,
                updatedAt: nowIso,
                completedAt: nowIso,
                processedBy: adminEmail
              })
            );
          } else if (newStatus === 'rejected') {
            writes.push(
              buildUpdateWrite('transactions', tid, {
                id: tid,
                userId: targetUserId,
                userEmail: String(wdData.userEmail || userData?.email || ''),
                transactionType: 'Withdrawal',
                type: 'withdrawal',
                amount,
                walletType: 'winning',
                status: 'failed',
                withdrawalStatus: 'rejected',
                refunded: true,
                refundedAmount: amount,
                previousBalance: prevWin,
                newBalance: prevWin + amount,
                rejectionReason: paymentRefOrReason,
                reference: `Withdrawal Rejected & Refunded: ${paymentRefOrReason}`,
                relatedId: withdrawalId,
                withdrawalId,
                updatedAt: nowIso,
                rejectedAt: nowIso,
                processedBy: adminEmail
              })
            );
          } else {
            writes.push(
              buildUpdateWrite('transactions', tid, {
                id: tid,
                userId: targetUserId,
                status: 'pending',
                withdrawalStatus: 'processing',
                reference: 'Withdrawal In Processing',
                relatedId: withdrawalId,
                withdrawalId,
                updatedAt: nowIso
              })
            );
          }
        }

        // Deterministic notification to user (cannot duplicate)
        if (newStatus === 'paid') {
          const notifId = `notif_wd_paid_${safeId}`;
          writes.push(
            buildUpdateWrite('notifications', notifId, {
              id: notifId,
              userId: targetUserId,
              title: 'Withdrawal Paid',
              message: `Your withdrawal of ₹${amount} has been paid. Ref/UTR: ${paymentRefOrReason}`,
              type: 'withdrawal_paid',
              amount,
              withdrawalId,
              isPublished: true,
              isActive: true,
              status: 'published',
              read: false,
              isRead: false,
              createdAt: nowIso
            })
          );
        } else if (newStatus === 'rejected') {
          const notifId = `notif_wd_rej_${safeId}`;
          writes.push(
            buildUpdateWrite('notifications', notifId, {
              id: notifId,
              userId: targetUserId,
              title: 'Withdrawal Rejected & Refunded',
              message: `Your withdrawal of ₹${amount} was rejected (${paymentRefOrReason}). ₹${amount} has been refunded to your Winning Balance.`,
              type: 'withdrawal_rejected',
              amount,
              withdrawalId,
              isPublished: true,
              isActive: true,
              status: 'published',
              read: false,
              isRead: false,
              createdAt: nowIso
            })
          );
        }

        // Commit atomically via Firestore REST :commit with caller's verified Admin ID token
        const commitResp = await fetch(`${FIRESTORE_REST_BASE_SERVER}:commit`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${callerToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json'
          },
          body: JSON.stringify({ writes })
        });

        if (!commitResp.ok) {
          const errText = await commitResp.text().catch(() => '');
          if (commitResp.status === 409 || /ALREADY_EXISTS|FAILED_PRECONDITION/i.test(errText)) {
            return res.status(409).json({
              ok: false,
              status: 'ALREADY_FINALIZED',
              message: 'This withdrawal was already finalized atomically. Duplicate action blocked.'
            });
          }
          throw new Error(`Atomic withdrawal commit failed (HTTP ${commitResp.status}): ${errText.slice(0, 200)}`);
        }

        // Best-effort mirror update to walletTransactions / wallet_transactions (in-place, same txn ID)
        if (newStatus === 'paid' || newStatus === 'rejected') {
          const mirrorPayload =
            newStatus === 'paid'
              ? {
                  status: 'successful',
                  withdrawalStatus: 'paid',
                  paymentReference: paymentRefOrReason,
                  reference: `Withdrawal Paid (Ref: ${paymentRefOrReason})`,
                  updatedAt: nowIso
                }
              : {
                  status: 'failed',
                  withdrawalStatus: 'rejected',
                  refunded: true,
                  rejectionReason: paymentRefOrReason,
                  reference: `Withdrawal Rejected & Refunded: ${paymentRefOrReason}`,
                  updatedAt: nowIso
                };
          void Promise.all(
            ['walletTransactions', 'wallet_transactions'].map((mCol) =>
              readDocWithAdminOrToken(mCol, primaryTxnId, callerToken).then((exists) => {
                if (exists) {
                  return writeDocWithAdminOrToken(mCol, primaryTxnId, mirrorPayload, callerToken).catch(() => {});
                }
              })
            )
          );
        }

        return res.status(200).json({
          ok: true,
          status: 'SUCCESS',
          withdrawalId,
          collection: resolvedCol,
          previousStatus: currentStatusRaw,
          newStatus,
          transactionId: primaryTxnId,
          message:
            newStatus === 'paid'
              ? `Withdrawal ₹${amount} marked PAID (1 transaction updated in-place).`
              : newStatus === 'rejected'
              ? `Withdrawal ₹${amount} rejected & refunded atomically (1 transaction updated in-place).`
              : 'Withdrawal marked as In Processing.'
        });
      } finally {
        activeWithdrawalLocks.delete(withdrawalId);
      }
    } catch (err) {
      console.error('[Withdrawal Status API] Error:', err instanceof Error ? err.message : err);
      return res.status(500).json({
        ok: false,
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to update withdrawal status.'
      });
    }
  });

  // ----------------- SERVER-SIDE ADMIN SESSION VERIFICATION & ALLOWLIST -----------------
  app.post('/api/admin/verify-session', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      const bearerToken = extractBearerToken(req);
      if (!verification.authorized) {
        const isTokenProblem =
          verification.authFailureReason === 'TOKEN_INVALID' ||
          verification.authFailureReason === 'MISSING_TOKEN';
        const isBackendUnavailable =
          verification.authFailureReason === 'FIRESTORE_QUOTA_EXCEEDED' ||
          verification.authFailureReason === 'STAFF_LOOKUP_FAILED';
        recordServerSecurityAudit({
          adminUid: verification.uid || 'anonymous',
          adminEmail: verification.email || '',
          action: 'ADMIN_LOGIN_FAILED',
          recordId: 'verify-session',
          status: 'failure',
          req,
          detail: isTokenProblem
            ? `Token verification failed (${verification.authFailureReason}).`
            : isBackendUnavailable
              ? `Staff verification temporarily unavailable (${verification.authFailureReason}).`
              : `Unauthorized Google account attempted admin login (${verification.authFailureReason || 'NOT_ALLOWLISTED'}).`,
          ...(isBackendUnavailable
            ? {}
            : { persistFn: (ev) => persistSecurityAuditToFirestore(ev, bearerToken) })
        });
        if (isTokenProblem) {
          return res.status(401).json({
            authorized: false,
            errorCode: verification.authFailureReason,
            message: 'Session token could not be verified or has expired. Please try signing in again.'
          });
        }
        if (verification.authFailureReason === 'FIRESTORE_QUOTA_EXCEEDED') {
          return res.status(503).json({
            authorized: false,
            errorCode: 'FIRESTORE_QUOTA_EXCEEDED',
            message:
              'Staff login is temporarily unavailable because the Firestore daily quota has been reached. Please try again later.'
          });
        }
        if (verification.authFailureReason === 'STAFF_LOOKUP_FAILED') {
          return res.status(503).json({
            authorized: false,
            errorCode: 'STAFF_LOOKUP_FAILED',
            message:
              'Unable to verify your staff account from Firestore right now. Please try again shortly.'
          });
        }
        console.warn(
          `[AdminAuth] verify-session rejected: reason=${verification.authFailureReason || 'NOT_ALLOWLISTED'} uidListed=${ALLOWLISTED_SUPER_ADMIN_UIDS.has(verification.uid)} emailListed=${ALLOWLISTED_SUPER_ADMIN_EMAILS.has(verification.email)}`
        );
        return res.status(403).json({
          authorized: false,
          errorCode: verification.authFailureReason || 'NOT_ALLOWLISTED',
          message:
            verification.authFailureReason === 'ACCOUNT_DISABLED'
              ? 'This Admin account has been disabled. Contact a Super Admin.'
              : 'Access Denied. This Google account is not in the authorized Admin allowlist or active staff directory.'
        });
      }

      const { token } = extractTwoStepSessionToken(req);
      const twoStepCheck = verifyAdminTwoStepToken(token, verification.uid);
      const lockout = getServerLockoutStatus(verification.uid, getClientIp(req));
      const { setupRequired } = await resolveAdminTwoStepCandidates(
        verification.uid,
        verification.isSuperAdmin,
        bearerToken,
        verification.isSuperAdmin ? undefined : (verification.staffDoc ?? null)
      );

      recordServerSecurityAudit({
        adminUid: verification.uid,
        adminEmail: verification.email,
        action: 'ADMIN_LOGIN_SUCCESS',
        recordId: 'verify-session',
        status: 'success',
        req,
        detail: `Admin identity verified (role=${verification.role}, twoStepVerified=${twoStepCheck.valid})`,
        persistFn: (ev) => persistSecurityAuditToFirestore(ev, bearerToken)
      });

      return res.status(200).json({
        authorized: true,
        isSuperAdmin: verification.isSuperAdmin,
        uid: verification.uid,
        email: verification.email,
        name: verification.name,
        role: verification.role,
        adminTier: verification.adminTier,
        permissions: verification.permissions,
        twoStepVerified: twoStepCheck.valid,
        twoStepSetupRequired: setupRequired,
        twoStepLocked: lockout.locked,
        twoStepFailedAttempts: lockout.failedAttempts,
        twoStepRemainingSeconds: lockout.remainingSeconds,
        ...(twoStepCheck.valid
          ? {
              sessionToken: token,
              csrfToken: twoStepCheck.session.csrf,
              expiresAt: twoStepCheck.session.exp
            }
          : {})
      });
    } catch (err) {
      const errName = err instanceof Error ? err.name : 'Error';
      const errMsg = err instanceof Error ? err.message : String(err);
      console.error('[AdminAuth] /api/admin/verify-session error:', errName, errMsg);
      return res.status(500).json({
        authorized: false,
        errorCode: 'VERIFY_SESSION_ERROR',
        errorName: errName,
        message: `Admin verification server error (${errName}). Check server logs or /api/health for details.`
      });
    }
  });

  // ----------------- SERVER-SIDE TWO-STEP VERIFICATION & SESSION LIFECYCLE -----------------
  app.get('/api/admin/two-step/status', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(403).json({
          ok: false,
          verified: false,
          message: 'Unauthorized admin request.'
        });
      }
      const bearerToken = extractBearerToken(req);
      const ip = getClientIp(req);
      const lockout = getServerLockoutStatus(verification.uid, ip);
      const { setupRequired } = await resolveAdminTwoStepCandidates(
        verification.uid,
        verification.isSuperAdmin,
        bearerToken,
        verification.isSuperAdmin ? undefined : (verification.staffDoc ?? null)
      );
      const { token } = extractTwoStepSessionToken(req);
      const sessionCheck = verifyAdminTwoStepToken(token, verification.uid);

      return res.status(200).json({
        ok: true,
        verified: sessionCheck.valid,
        setupRequired,
        locked: lockout.locked,
        failedAttempts: lockout.failedAttempts,
        remainingSeconds: lockout.remainingSeconds,
        sessionTtlMinutes: getAdminSessionTtlMinutes(),
        ...(sessionCheck.valid
          ? {
              sessionToken: token,
              csrfToken: sessionCheck.session.csrf,
              expiresAt: sessionCheck.session.exp
            }
          : {})
      });
    } catch {
      return res.status(401).json({ ok: false, verified: false, message: 'Invalid or expired Firebase ID token.' });
    }
  });

  app.post('/api/admin/two-step/refresh', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        const isTokenProblem =
          verification.authFailureReason === 'TOKEN_INVALID' ||
          verification.authFailureReason === 'MISSING_TOKEN';
        const isBackendUnavailable =
          verification.authFailureReason === 'FIRESTORE_QUOTA_EXCEEDED' ||
          verification.authFailureReason === 'STAFF_LOOKUP_FAILED';
        return res.status(isTokenProblem ? 401 : isBackendUnavailable ? 503 : 403).json({
          ok: false,
          verified: false,
          errorCode: verification.authFailureReason || 'UNAUTHORIZED',
          message: isBackendUnavailable
            ? 'Unable to refresh session right now because Firestore is temporarily unavailable.'
            : 'Unauthorized admin session refresh request.'
        });
      }

      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification);
      if (!verifiedSession) return;

      const issued = issueAdminTwoStepSession({
        uid: verification.uid,
        email: verification.email,
        role: verification.role,
        ip: getClientIp(req)
      });
      setTwoStepSessionCookie(req, res, issued.token);

      return res.status(200).json({
        ok: true,
        verified: true,
        sessionToken: issued.token,
        csrfToken: issued.session.csrf,
        expiresAt: issued.session.exp,
        sessionTtlMinutes: getAdminSessionTtlMinutes()
      });
    } catch {
      return res.status(500).json({
        ok: false,
        verified: false,
        message: 'Unable to refresh 2-Step Verification session right now.'
      });
    }
  });

  app.post('/api/admin/two-step/setup', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized || !verification.isSuperAdmin) {
        return res.status(403).json({
          ok: false,
          message: 'Only an authorized Super Admin can initialize the Two-Step Verification secret.'
        });
      }

      const bearerToken = extractBearerToken(req);
      const { setupRequired } = await resolveAdminTwoStepCandidates(
        verification.uid,
        verification.isSuperAdmin,
        bearerToken
      );

      if (!setupRequired) {
        return res.status(409).json({
          ok: false,
          errorCode: 'ALREADY_CONFIGURED',
          message: 'Two-Step Verification secret is already configured. Use the rotation endpoint instead.'
        });
      }

      const rawCode = String(req.body?.code || '').trim();
      if (rawCode.length < 6 || rawCode.length > 128) {
        return res.status(400).json({
          ok: false,
          message: 'Two-Step Verification secret must be between 6 and 128 characters.'
        });
      }

      const codeHash = hashTwoStepSecret(rawCode);
      const nowIso = new Date().toISOString();
      try {
        await writeDocWithAdminOrToken(
          'adminSecuritySecrets',
          'global',
          {
            codeHash,
            configuredByUid: verification.uid,
            configuredByEmail: verification.email,
            updatedAt: nowIso
          },
          bearerToken
        );
      } catch (secretErr: any) {
        const msg = secretErr instanceof Error ? secretErr.message : String(secretErr || '');
        if (!msg.includes('HTTP 403') && !msg.includes('PERMISSION_DENIED')) {
          throw secretErr;
        }
        await Promise.all([
          writeDocWithAdminOrToken(
            'admins',
            verification.uid,
            { twoStepCodeHash: codeHash, updatedAt: nowIso },
            bearerToken
          ),
          writeDocWithAdminOrToken(
            'adminUsers',
            verification.uid,
            { twoStepCodeHash: codeHash, updatedAt: nowIso },
            bearerToken
          ).catch(() => {})
        ]);
      }
      setCachedGlobalTwoStepHash(codeHash);
      missingTwoStepSecretCache.delete('global');

      const ip = getClientIp(req);
      clearLockoutState(verification.uid, ip);
      const issued = issueAdminTwoStepSession({
        uid: verification.uid,
        email: verification.email,
        role: verification.role,
        ip
      });
      setTwoStepSessionCookie(req, res, issued.token);

      recordServerSecurityAudit({
        adminUid: verification.uid,
        adminEmail: verification.email,
        action: 'TWO_STEP_SETUP_CLAIMED',
        recordId: 'adminSecuritySecrets/global',
        status: 'success',
        req,
        detail: 'Initial Two-Step Verification secret initialized as scrypt hash and session issued.',
        persistFn: (ev) => persistSecurityAuditToFirestore(ev, bearerToken)
      });

      return res.status(200).json({
        ok: true,
        verified: true,
        sessionToken: issued.token,
        csrfToken: issued.session.csrf,
        expiresAt: issued.session.exp,
        message: 'Two-Step Verification secret initialized securely.'
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to initialize Two-Step Verification secret.'
      });
    }
  });

  app.post('/api/admin/two-step/verify', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(403).json({
          ok: false,
          verified: false,
          message: 'Access Denied. Authorized Admin account required.'
        });
      }

      const bearerToken = extractBearerToken(req);
      const ip = getClientIp(req);
      const lockout = getServerLockoutStatus(verification.uid, ip);
      if (lockout.locked) {
        recordServerSecurityAudit({
          adminUid: verification.uid,
          adminEmail: verification.email,
          action: 'TWO_STEP_VERIFY_LOCKED',
          recordId: verification.uid,
          status: 'failure',
          req,
          detail: `Blocked during server lockout (${lockout.remainingSeconds}s remaining).`,
          persistFn: (ev) => persistSecurityAuditToFirestore(ev, bearerToken)
        });
        return res.status(429).json({
          ok: false,
          verified: false,
          locked: true,
          failedAttempts: lockout.failedAttempts,
          remainingSeconds: lockout.remainingSeconds,
          message: `2-Step Verification is locked due to wrong attempts. Please wait ${lockout.remainingSeconds} seconds.`
        });
      }

      const { candidates, setupRequired } = await resolveAdminTwoStepCandidates(
        verification.uid,
        verification.isSuperAdmin,
        bearerToken,
        verification.isSuperAdmin ? undefined : (verification.staffDoc ?? null)
      );

      if (setupRequired) {
        return res.status(409).json({
          ok: false,
          verified: false,
          setupRequired: true,
          message: 'Server Two-Step Verification secret is not configured yet. A Super Admin must configure it first.'
        });
      }

      const submittedCode = String(req.body?.code || '').trim();
      const matched = verifyTwoStepAgainstCandidates(submittedCode, candidates);

      if (!matched) {
        const nextLockout = recordFailedTwoStepAttempt(verification.uid, ip);
        recordServerSecurityAudit({
          adminUid: verification.uid,
          adminEmail: verification.email,
          action: 'TWO_STEP_VERIFY_FAILED',
          recordId: verification.uid,
          status: 'failure',
          req,
          detail: `Invalid 2-step code attempt #${nextLockout.failedAttempts} (locked=${nextLockout.locked}).`,
          persistFn: (ev) => persistSecurityAuditToFirestore(ev, bearerToken)
        });
        return res.status(nextLockout.locked ? 429 : 401).json({
          ok: false,
          verified: false,
          locked: nextLockout.locked,
          failedAttempts: nextLockout.failedAttempts,
          remainingSeconds: nextLockout.remainingSeconds,
          message: nextLockout.locked
            ? `Too many incorrect attempts (${nextLockout.failedAttempts}). Please wait ${nextLockout.remainingSeconds} seconds.`
            : 'Invalid Code. Try Again.'
        });
      }

      clearLockoutState(verification.uid, ip);
      const prevExtract = extractTwoStepSessionToken(req);
      let prevSid: string | undefined;
      if (prevExtract.token) {
        const prevCheck = verifyAdminTwoStepToken(prevExtract.token, verification.uid);
        if (prevCheck.valid) prevSid = prevCheck.session.sid;
      }

      const issued = issueAdminTwoStepSession({
        uid: verification.uid,
        email: verification.email,
        role: verification.role,
        ip,
        previousSessionId: prevSid
      });
      setTwoStepSessionCookie(req, res, issued.token);

      recordServerSecurityAudit({
        adminUid: verification.uid,
        adminEmail: verification.email,
        action: 'TWO_STEP_VERIFY_SUCCESS',
        recordId: issued.session.sid,
        status: 'success',
        req,
        detail: `Server-side 2-step verification succeeded; short-lived signed session issued.`,
        persistFn: (ev) => persistSecurityAuditToFirestore(ev, bearerToken)
      });

      return res.status(200).json({
        ok: true,
        verified: true,
        failedAttempts: 0,
        remainingSeconds: 0,
        sessionToken: issued.token,
        csrfToken: issued.session.csrf,
        expiresAt: issued.session.exp
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        verified: false,
        message: err instanceof Error ? err.message : 'Unable to verify 2-Step code.'
      });
    }
  });

  app.post('/api/admin/two-step/rotate', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized || !verification.isSuperAdmin) {
        return res.status(403).json({
          ok: false,
          message: 'Only authorized Super Admins can rotate the Two-Step Verification secret.'
        });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'staff'
      });
      if (!verifiedSession) return;

      const currentCode = String(req.body?.currentCode || '').trim();
      const newCode = String(req.body?.newCode || '').trim();
      if (newCode.length < 6 || newCode.length > 128) {
        return res.status(400).json({
          ok: false,
          message: 'New Two-Step Verification secret must be between 6 and 128 characters.'
        });
      }

      const bearerToken = extractBearerToken(req);
      const { candidates } = await resolveAdminTwoStepCandidates(
        verification.uid,
        verification.isSuperAdmin,
        bearerToken
      );
      if (!verifyTwoStepAgainstCandidates(currentCode, candidates)) {
        return res.status(401).json({
          ok: false,
          message: 'Current Two-Step Verification code is invalid.'
        });
      }

      const newHash = hashTwoStepSecret(newCode);
      const nowIso = new Date().toISOString();
      try {
        await writeDocWithAdminOrToken(
          'adminSecuritySecrets',
          'global',
          {
            codeHash: newHash,
            rotatedByUid: verification.uid,
            rotatedByEmail: verification.email,
            updatedAt: nowIso
          },
          bearerToken
        );
      } catch (secretErr: any) {
        const msg = secretErr instanceof Error ? secretErr.message : String(secretErr || '');
        if (!msg.includes('HTTP 403') && !msg.includes('PERMISSION_DENIED')) {
          throw secretErr;
        }
        await Promise.all([
          writeDocWithAdminOrToken(
            'admins',
            verification.uid,
            { twoStepCodeHash: newHash, updatedAt: nowIso },
            bearerToken
          ),
          writeDocWithAdminOrToken(
            'adminUsers',
            verification.uid,
            { twoStepCodeHash: newHash, updatedAt: nowIso },
            bearerToken
          ).catch(() => {})
        ]);
      }
      setCachedGlobalTwoStepHash(newHash);
      missingTwoStepSecretCache.delete('global');

      recordServerSecurityAudit({
        adminUid: verification.uid,
        adminEmail: verification.email,
        action: 'TWO_STEP_SECRET_ROTATED',
        recordId: 'adminSecuritySecrets/global',
        status: 'success',
        req,
        detail: 'Global Two-Step Verification secret rotated by Super Admin.',
        persistFn: (ev) => persistSecurityAuditToFirestore(ev, bearerToken)
      });

      return res.status(200).json({
        ok: true,
        message: 'Two-Step Verification secret rotated securely.'
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to rotate Two-Step Verification secret.'
      });
    }
  });

  app.post('/api/admin/two-step/logout', async (req: any, res) => {
    try {
      const bearerToken = extractBearerToken(req);
      const { token } = extractTwoStepSessionToken(req);
      let revokedUid = 'anonymous';
      let revokedEmail = '';

      if (bearerToken) {
        const verification = await verifyAdminBearerToken(req).catch(() => null);
        if (verification?.uid) {
          revokedUid = verification.uid;
          revokedEmail = verification.email || '';
          const check = verifyAdminTwoStepToken(token, verification.uid);
          if (check.valid) {
            revokeAdminTwoStepSessionById(check.session.sid);
          }
        }
      }
      // Best-effort revoke by parsing sid from token even if Firebase ID token expired
      if (token && token.includes('.')) {
        try {
          const parsed = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'));
          if (parsed?.sid) {
            revokeAdminTwoStepSessionById(String(parsed.sid));
          }
        } catch {
          // ignore malformed token during logout
        }
      }

      clearTwoStepSessionCookie(req, res);

      recordServerSecurityAudit({
        adminUid: revokedUid,
        adminEmail: revokedEmail,
        action: 'ADMIN_SESSION_REVOKED',
        recordId: 'two-step-logout',
        status: 'success',
        req,
        detail: 'Admin Two-Step verification session revoked and cookie cleared.',
        persistFn: (ev) => persistSecurityAuditToFirestore(ev, bearerToken || undefined)
      });

      return res.status(200).json({ ok: true, message: 'Admin session revoked.' });
    } catch {
      clearTwoStepSessionCookie(req, res);
      return res.status(200).json({ ok: true, message: 'Admin session cleared.' });
    }
  });

  app.post('/api/admin/staff/:uid/two-step', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized || !verification.isSuperAdmin) {
        return res.status(403).json({
          ok: false,
          message: 'Only authorized Super Admins can assign staff Two-Step Verification secrets.'
        });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'staff'
      });
      if (!verifiedSession) return;

      const targetUid = String(req.params?.uid || '').trim();
      const plainCode = String(req.body?.code || '').trim();
      if (!targetUid || !/^[a-zA-Z0-9_-]{4,128}$/.test(targetUid)) {
        return res.status(400).json({ ok: false, message: 'Valid target staff Firebase UID is required.' });
      }
      if (plainCode.length < 6 || plainCode.length > 128) {
        return res.status(400).json({
          ok: false,
          message: 'Staff 2-Step Verification code must be between 6 and 128 characters.'
        });
      }

      const bearerToken = extractBearerToken(req);
      const codeHash = hashTwoStepSecret(plainCode);
      const nowIso = new Date().toISOString();
      try {
        await writeDocWithAdminOrToken(
          'adminSecuritySecrets',
          targetUid,
          {
            codeHash,
            targetUid,
            updatedByUid: verification.uid,
            updatedByEmail: verification.email,
            updatedAt: nowIso
          },
          bearerToken
        );
      } catch (secretErr: any) {
        const msg = secretErr instanceof Error ? secretErr.message : String(secretErr || '');
        if (!msg.includes('HTTP 403') && !msg.includes('PERMISSION_DENIED')) {
          throw secretErr;
        }
        await Promise.all([
          writeDocWithAdminOrToken(
            'admins',
            targetUid,
            { twoStepCodeHash: codeHash, updatedAt: nowIso },
            bearerToken
          ),
          writeDocWithAdminOrToken(
            'adminUsers',
            targetUid,
            { twoStepCodeHash: codeHash, updatedAt: nowIso },
            bearerToken
          ).catch(() => {})
        ]);
      }
      setCachedStaffTwoStepHash(targetUid, codeHash);
      missingTwoStepSecretCache.delete(targetUid);
      staffVerificationCache.delete(targetUid);

      recordServerSecurityAudit({
        adminUid: verification.uid,
        adminEmail: verification.email,
        action: 'ADMIN_PERMISSION_UPDATED',
        recordId: targetUid,
        status: 'success',
        req,
        detail: `Updated hashed 2-Step Verification secret for staff UID ${targetUid}.`,
        persistFn: (ev) => persistSecurityAuditToFirestore(ev, bearerToken)
      });

      return res.status(200).json({
        ok: true,
        targetUid,
        message: 'Staff 2-Step Verification secret hashed and saved securely on server.'
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to save staff 2-Step Verification secret.'
      });
    }
  });

  // Super-Admin-only Staff Auth Inspection & Password Reset Link Generator (never deletes/recreates UID, never fakes "Email Sent")
  app.post('/api/admin/staff/:uid/auth-recovery', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized || !verification.isSuperAdmin) {
        return res.status(403).json({
          ok: false,
          errorCode: 'FORBIDDEN',
          message: 'Only authorized Super Admins can inspect or recover staff accounts.'
        });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'staff'
      });
      if (!verifiedSession) return;

      const targetUid = String(req.params?.uid || '').trim();
      if (!targetUid || !/^[a-zA-Z0-9_-]{4,128}$/.test(targetUid)) {
        return res.status(400).json({
          ok: false,
          errorCode: 'INVALID_UID',
          message: 'Valid target staff Firebase UID is required.'
        });
      }

      if (AUTHORIZED_ADMINS.some((a) => a.uid === targetUid)) {
        return res.status(403).json({
          ok: false,
          errorCode: 'SUPER_ADMIN_PROTECTED',
          message: 'Super Admin accounts cannot be modified through staff recovery.'
        });
      }

      const mode = req.body?.mode === 'generate_reset_link' ? 'generate_reset_link' : 'inspect';
      const bearerToken = extractBearerToken(req);
      const adminDiag = getAdminRuntimeDiagnostics();

      if (adminDiag.adminCredentialsMode === 'adc_fallback_after_cert_error') {
        const reasonTag = adminDiag.adminCredentialReason
          ? ` [${adminDiag.adminCredentialReason}]`
          : '';
        return res.status(503).json({
          ok: false,
          errorCode: 'ADMIN_SDK_CERT_INVALID',
          credentialReason: adminDiag.adminCredentialReason || 'cert_init_failed',
          message: `Firebase Admin service account credentials failed to initialize in this environment${reasonTag}. Check FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY, or inspect this UID directly in Firebase Console → Authentication → Users.`
        });
      }

      const isAuthIamOrCredentialError = (err: any, fbCode: string): boolean => {
        const msg = String(err?.message || '').toLowerCase();
        return (
          fbCode === 'auth/insufficient-permission' ||
          fbCode === 'auth/internal-error' ||
          fbCode.includes('credential') ||
          msg.includes('credential') ||
          msg.includes('permission_denied') ||
          msg.includes('insufficient permission') ||
          msg.includes('forbidden') ||
          msg.includes('unable to detect a project id') ||
          msg.includes('iam')
        );
      };

      let userRecord;
      try {
        userRecord = await adminAuth.getUser(targetUid);
      } catch (lookupErr: any) {
        const fbCode = String(lookupErr?.code || lookupErr?.errorInfo?.code || '');
        if (fbCode === 'auth/user-not-found') {
          return res.status(404).json({
            ok: false,
            errorCode: 'AUTH_USER_NOT_FOUND',
            message: 'No Firebase Authentication account exists for this staff UID.'
          });
        }
        if (isAuthIamOrCredentialError(lookupErr, fbCode)) {
          return res.status(503).json({
            ok: false,
            errorCode: 'ADMIN_SDK_IAM_REQUIRED',
            message:
              adminDiag.adminCredentialsMode === 'service_account'
                ? 'Firebase Auth Admin lookup failed due to missing IAM permissions on the service account (grant Firebase Authentication Admin / roles/firebaseauth.admin), or inspect this UID in Firebase Console → Authentication → Users.'
                : 'Firebase Admin SDK credentials with Auth Admin permission are not configured in this environment. Use your deployed Vercel Admin site with valid service account env vars, or inspect this UID in Firebase Console → Authentication → Users.'
          });
        }
        console.warn('[AdminAuthRecovery] getUser failed:', {
          targetUid,
          code: fbCode || 'unknown',
          credentialsMode: adminDiag.adminCredentialsMode
        });
        return res.status(502).json({
          ok: false,
          errorCode: fbCode || 'AUTH_LOOKUP_FAILED',
          message: `Failed to inspect Firebase Authentication record (${fbCode || 'network/server error'}).`
        });
      }

      const providers = Array.isArray(userRecord.providerData)
        ? userRecord.providerData.map((p) => String(p.providerId || '')).filter(Boolean)
        : [];
      const hasPasswordProvider = providers.includes('password');
      const hasGoogleProvider = providers.includes('google.com');
      const targetEmail = String(userRecord.email || '').trim().toLowerCase();

      const accountInfo = {
        uid: userRecord.uid,
        email: targetEmail,
        emailVerified: Boolean(userRecord.emailVerified),
        disabled: Boolean(userRecord.disabled),
        providers,
        hasPasswordProvider,
        hasGoogleProvider,
        lastSignInTime: userRecord.metadata?.lastSignInTime || null
      };

      if (mode === 'inspect') {
        return res.status(200).json({
          ok: true,
          mode: 'inspect',
          emailDispatched: false,
          account: accountInfo
        });
      }

      if (!targetEmail) {
        return res.status(400).json({
          ok: false,
          errorCode: 'MISSING_EMAIL',
          message: 'This Firebase Auth account does not have an email address attached.'
        });
      }
      if (userRecord.disabled) {
        return res.status(409).json({
          ok: false,
          errorCode: 'ACCOUNT_DISABLED',
          message: 'This Firebase Auth account is disabled. Re-enable it before generating a password reset link.'
        });
      }

      let resetLink = '';
      try {
        resetLink = await adminAuth.generatePasswordResetLink(targetEmail, {
          url: `https://${String(firebaseConfig.authDomain || 'moinbattle.firebaseapp.com')}`
        });
      } catch (resetErr: any) {
        const fbCode = String(resetErr?.code || resetErr?.errorInfo?.code || '');
        if (fbCode === 'auth/operation-not-allowed') {
          return res.status(400).json({
            ok: false,
            errorCode: 'PASSWORD_PROVIDER_DISABLED',
            message: 'Email/Password sign-in is disabled in Firebase Console for this project.'
          });
        }
        if (fbCode === 'auth/too-many-requests') {
          return res.status(429).json({
            ok: false,
            errorCode: 'TOO_MANY_REQUESTS',
            message: 'Too many password reset requests. Please wait a few minutes and try again.'
          });
        }
        if (fbCode === 'auth/invalid-email' || fbCode === 'auth/user-not-found') {
          return res.status(400).json({
            ok: false,
            errorCode: fbCode.toUpperCase().replace('/', '_'),
            message: 'Firebase Authentication rejected the email address for password reset.'
          });
        }
        if (isAuthIamOrCredentialError(resetErr, fbCode)) {
          return res.status(503).json({
            ok: false,
            errorCode: 'ADMIN_SDK_IAM_REQUIRED',
            message:
              'Firebase Admin SDK credentials lack permission to generate password reset links in this environment (requires roles/firebaseauth.admin). No email was sent.'
          });
        }
        console.warn('[AdminAuthRecovery] generatePasswordResetLink failed:', {
          targetUid,
          code: fbCode || 'unknown',
          credentialsMode: adminDiag.adminCredentialsMode
        });
        return res.status(502).json({
          ok: false,
          errorCode: fbCode || 'RESET_LINK_FAILED',
          message: `Failed to generate a real password reset link (${fbCode || 'server error'}). No email was sent.`
        });
      }

      // Audit without logging the sensitive reset link itself
      recordServerSecurityAudit({
        adminUid: verification.uid,
        adminEmail: verification.email,
        action: 'ADMIN_PERMISSION_UPDATED',
        recordId: targetUid,
        status: 'success',
        req,
        detail: `Generated one-time password reset link for existing staff UID ${targetUid} (emailDispatched: false).`,
        persistFn: (ev) => persistSecurityAuditToFirestore(ev, bearerToken)
      });

      return res.status(200).json({
        ok: true,
        mode: 'generate_reset_link',
        emailDispatched: false,
        account: accountInfo,
        resetLink,
        message: hasPasswordProvider
          ? 'Real password reset link generated for this existing UID. No email was sent by this server — share it privately with the staff member.'
          : 'This account is currently Google-only (no password provider linked). Opening this reset link lets the staff member set a password on the exact same UID without losing data.'
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        errorCode: 'RECOVERY_SERVER_ERROR',
        message: err instanceof Error ? err.message : 'Unable to process staff auth recovery request.'
      });
    }
  });

  app.get('/api/admin/security/audit-logs', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized || !verification.isSuperAdmin) {
        return res.status(403).json({
          ok: false,
          message: 'Only authorized Super Admins can inspect security audit logs.'
        });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'staff'
      });
      if (!verifiedSession) return;

      const limit = parseInt(String(req.query?.limit || '100'), 10);
      return res.status(200).json({
        ok: true,
        events: getRecentServerSecurityAudits(Number.isFinite(limit) ? limit : 100)
      });
    } catch {
      return res.status(401).json({ ok: false, message: 'Unauthorized request.' });
    }
  });

  // Server-authoritative wallet balance adjustment (requires verified 2SV session + wallet scope)
  app.post('/api/admin/wallet/adjust', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(403).json({ ok: false, message: 'Unauthorized admin request.' });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'wallet'
      });
      if (!verifiedSession) return;

      const targetUid = String(req.body?.userId || '').trim();
      const bucket = String(req.body?.bucket || 'mainBalance').trim();
      const delta = Number(req.body?.amount);
      const reason = String(req.body?.reason || '').trim().slice(0, 300);

      if (!targetUid || !/^[a-zA-Z0-9_-]{4,128}$/.test(targetUid)) {
        return res.status(400).json({ ok: false, message: 'Valid target userId is required.' });
      }
      if (!['mainBalance', 'winningBalance', 'bonusBalance'].includes(bucket)) {
        return res.status(400).json({ ok: false, message: 'Invalid wallet balance bucket.' });
      }
      if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 500000) {
        return res.status(400).json({ ok: false, message: 'Adjustment amount must be a non-zero number within safe limits.' });
      }
      if (!reason) {
        return res.status(400).json({ ok: false, message: 'Audit reason is required for wallet adjustments.' });
      }

      const bearerToken = extractBearerToken(req);
      const walletDoc = (await readDocWithAdminOrToken('wallets', targetUid, bearerToken)) || {
        userId: targetUid,
        mainBalance: 0,
        winningBalance: 0,
        bonusBalance: 0
      };
      const prevVal = Number(walletDoc[bucket] || 0);
      const nextVal = Math.round((prevVal + delta) * 100) / 100;
      if (nextVal < 0) {
        return res.status(400).json({ ok: false, message: `Insufficient ${bucket} for debit adjustment.` });
      }

      const nowIso = new Date().toISOString();
      await writeDocWithAdminOrToken(
        'wallets',
        targetUid,
        {
          [bucket]: nextVal,
          updatedAt: nowIso
        },
        bearerToken
      );

      const txId = `adm_adj_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      await writeDocWithAdminOrToken(
        'transactions',
        txId,
        {
          id: txId,
          userId: targetUid,
          type: delta > 0 ? 'credit' : 'debit',
          amount: Math.abs(delta),
          walletBucket: bucket,
          status: 'completed',
          description: reason,
          adminUid: verification.uid,
          adminEmail: verification.email,
          createdAt: nowIso
        },
        bearerToken
      );

      recordServerSecurityAudit({
        adminUid: verification.uid,
        adminEmail: verification.email,
        action: 'WALLET_ADJUSTED_SERVER',
        recordId: targetUid,
        status: 'success',
        req,
        detail: `Adjusted ${bucket} by ${delta} (prev=${prevVal}, next=${nextVal}). Reason: ${reason}`,
        persistFn: (ev) => persistSecurityAuditToFirestore(ev, bearerToken)
      });

      return res.status(200).json({
        ok: true,
        userId: targetUid,
        bucket,
        previousBalance: prevVal,
        newBalance: nextVal,
        transactionId: txId
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to adjust wallet balance.'
      });
    }
  });

  // ----------------- ADMIN LIVE USER ACTIVITY (FIREBASE AUTH + FCM + APP COLLECTIONS) -----------------
  app.get('/api/admin/users-activity', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(403).json({
          status: 'FORBIDDEN',
          message: 'Unauthorized admin request.'
        });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification);
      if (!verifiedSession) return;

      const toIso = (raw: any): string => {
        if (!raw) return '';
        if (typeof raw === 'string') return raw;
        if (typeof raw === 'number' && Number.isFinite(raw)) {
          return new Date(raw < 1e12 ? raw * 1000 : raw).toISOString();
        }
        if (typeof raw?.toDate === 'function') {
          return raw.toDate().toISOString();
        }
        if (typeof raw?.seconds === 'number') {
          return new Date(raw.seconds * 1000).toISOString();
        }
        if (typeof raw?._seconds === 'number') {
          return new Date(raw._seconds * 1000).toISOString();
        }
        return '';
      };

      const toMs = (raw: any): number => {
        if (!raw) return 0;
        if (typeof raw === 'number' && Number.isFinite(raw)) return raw < 1e12 ? raw * 1000 : raw;
        if (typeof raw?.toMillis === 'function') return raw.toMillis();
        if (typeof raw?.seconds === 'number') return raw.seconds * 1000;
        if (typeof raw?._seconds === 'number') return raw._seconds * 1000;
        if (typeof raw === 'string') {
          const parsed = Date.parse(raw);
          return Number.isNaN(parsed) ? 0 : parsed;
        }
        return 0;
      };

      // 1. Firebase Auth metadata (lastRefreshTime updates automatically whenever a user opens the Android app!)
      const authUsers: Array<{
        uid: string;
        email: string;
        displayName: string;
        phoneNumber: string;
        lastSignInTime: string;
        lastRefreshTime: string;
        creationTime: string;
      }> = [];
      let authAvailable = false;

      try {
        let nextPageToken: string | undefined = undefined;
        let pages = 0;
        do {
          const listResult = await adminAuth.listUsers(1000, nextPageToken);
          authAvailable = true;
          for (const u of listResult.users) {
            authUsers.push({
              uid: u.uid,
              email: (u.email || '').trim(),
              displayName: (u.displayName || '').trim(),
              phoneNumber: (u.phoneNumber || '').trim(),
              lastSignInTime: u.metadata?.lastSignInTime || '',
              lastRefreshTime: u.metadata?.lastRefreshTime || '',
              creationTime: u.metadata?.creationTime || ''
            });
          }
          nextPageToken = listResult.pageToken;
          pages += 1;
        } while (nextPageToken && pages < 10);
      } catch {
        // Admin SDK IAM not configured in preview; client fallback handles Firestore collections
      }

      // 2. Collect latest timestamps from fcmTokens subcollections & auxiliary app collections
      const activityByUid: Record<string, { ms: number; iso: string; source: string }> = {};
      const bump = (uid: string | undefined, rawTs: any, source: string) => {
        const cleanUid = String(uid || '').trim();
        const ms = toMs(rawTs);
        if (!cleanUid || ms <= 0) return;
        const prev = activityByUid[cleanUid];
        if (!prev || ms > prev.ms) {
          activityByUid[cleanUid] = { ms, iso: toIso(rawTs) || new Date(ms).toISOString(), source };
        }
      };

      try {
        const fcmSnap = await adminDb.collectionGroup('fcmTokens').get();
        fcmSnap.docs.forEach((docSnap) => {
          const parentUserDoc = docSnap.ref.parent.parent;
          const uid = parentUserDoc?.id || String(docSnap.data()?.userId || docSnap.data()?.uid || '');
          const d = docSnap.data() || {};
          bump(uid, d.updatedAt, 'App Device Sync');
          bump(uid, d.lastUsedAt, 'App Device Sync');
          bump(uid, d.lastActiveAt, 'App Device Sync');
          bump(uid, d.timestamp, 'App Device Sync');
          bump(uid, d.createdAt, 'App Device Sync');
        });
      } catch {
        // Ignore if Admin SDK lacks ADC
      }

      const auxCollections: Array<{ col: string; source: string; fields: string[] }> = [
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
          col: 'supportTickets',
          source: 'Support Ticket',
          fields: ['updatedAt', 'createdAt']
        }
      ];

      await Promise.all(
        auxCollections.map(async ({ col, source, fields }) => {
          try {
            const snap = await adminDb.collection(col).get();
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
            // Non-fatal
          }
        })
      );

      return res.status(200).json({
        status: 'SUCCESS',
        authAvailable,
        authUsers,
        activityByUid,
        fetchedAt: new Date().toISOString()
      });
    } catch (err) {
      return res.status(500).json({
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to fetch user activity.'
      });
    }
  });

  // ----------------- AUTHORITATIVE PAYMENT GATEWAY CONTROL -----------------
  app.get('/api/payments/gateway/state', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(403).json({ status: 'FORBIDDEN', message: 'Unauthorized admin request' });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification);
      if (!verifiedSession) return;

      const callerIdToken = extractBearerToken(req);
      const state = await getPaymentGatewayStateServer(callerIdToken);
      return res.status(200).json({
        status: 'SUCCESS',
        ...state
      });
    } catch (err) {
      return res.status(500).json({
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to load payment gateway state'
      });
    }
  });

  app.post('/api/payments/gateway/active', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(403).json({ status: 'FORBIDDEN', message: 'Unauthorized admin request' });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'gateway'
      });
      if (!verifiedSession) return;

      const targetGateway = parseActivePaymentGateway(req.body?.activePaymentGateway);
      if (!targetGateway) {
        return res.status(400).json({
          status: 'ERROR',
          errorCode: 'INVALID_GATEWAY',
          httpStatus: 400,
          message: 'activePaymentGateway must be "manual_upi", "lumoupi", "payu", "razorpay", "cashfree", or "none".',
          detail: 'Received unsupported activePaymentGateway value.'
        });
      }

      const callerIdToken = extractBearerToken(req);
      const saved = await setActivePaymentGatewayServer(
        targetGateway,
        verification.email || verification.uid,
        callerIdToken
      );

      recordServerSecurityAudit({
        adminUid: verification.uid,
        adminEmail: verification.email,
        action: 'PAYMENT_GATEWAY_SWITCHED',
        recordId: targetGateway,
        status: 'success',
        req,
        detail: `Active payment gateway switched to ${targetGateway}.`,
        persistFn: (ev) => persistSecurityAuditToFirestore(ev, callerIdToken)
      });

      return res.status(200).json({
        status: 'SUCCESS',
        ...saved
      });
    } catch (err) {
      const errObj = err as any;
      const statusCode =
        typeof errObj?.httpStatus === 'number' && errObj.httpStatus >= 400 && errObj.httpStatus < 600
          ? errObj.httpStatus
          : 500;
      const message = err instanceof Error ? err.message : 'Failed to switch active payment gateway';
      return res.status(statusCode).json({
        status: 'ERROR',
        errorCode: errObj?.errorCode || 'GATEWAY_SWITCH_ERROR',
        httpStatus: statusCode,
        message,
        detail: errObj?.detail || message
      });
    }
  });

  app.post('/api/payments/manual-upi/config', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(401).json({
          status: 'UNAUTHORIZED',
          errorCode: 'AUTH_REQUIRED',
          httpStatus: 401,
          message: 'Authentication required or session expired. Please sign in again as Super Admin.',
          detail: 'Bearer ID token missing, invalid, or not mapped to an active admin account.'
        });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'gateway'
      });
      if (!verifiedSession) return;

      const {
        upiId,
        upiName,
        accountName,
        merchantName,
        qrCodeUrl,
        qrImages,
        paymentInstructions,
        instructions,
        supportEmail,
        supportContact,
        minDeposit,
        maxDeposit,
        enabled,
        enableManualDeposit
      } = req.body || {};

      const resolvedName = merchantName ?? accountName ?? upiName;
      const resolvedInstructions = paymentInstructions ?? instructions;
      const resolvedSupport = supportEmail ?? supportContact;

      const callerIdToken = extractBearerToken(req);
      const saved = await saveManualUpiServerConfig(
        {
          upiId,
          upiName: resolvedName,
          accountName: resolvedName,
          merchantName: resolvedName,
          qrCodeUrl,
          ...(Array.isArray(qrImages) ? { qrImages } : {}),
          paymentInstructions: resolvedInstructions,
          instructions: resolvedInstructions,
          supportEmail: resolvedSupport,
          supportContact: resolvedSupport,
          minDeposit,
          maxDeposit,
          enabled: typeof enabled === 'boolean' ? enabled : enableManualDeposit,
          enableManualDeposit: typeof enableManualDeposit === 'boolean' ? enableManualDeposit : enabled
        },
        verification.email || verification.uid,
        callerIdToken
      );

      return res.status(200).json({
        status: 'SUCCESS',
        provider: 'MANUAL_UPI',
        ...saved
      });
    } catch (err) {
      const errObj = err as any;
      const rawMessage = err instanceof Error ? err.message : 'Failed to save Manual UPI settings';
      let statusCode =
        typeof errObj?.httpStatus === 'number' && errObj.httpStatus >= 400 && errObj.httpStatus < 600
          ? errObj.httpStatus
          : 500;
      if (statusCode === 500 && /HTTP 403|PERMISSION_DENIED/i.test(rawMessage)) {
        statusCode = 403;
      } else if (statusCode === 500 && /required|must be|cannot be|invalid/i.test(rawMessage)) {
        statusCode = 400;
      }
      const errorCode =
        errObj?.errorCode ||
        (statusCode === 403
          ? 'FIRESTORE_PERMISSION_DENIED'
          : statusCode === 400
          ? 'VALIDATION_ERROR'
          : 'MANUAL_UPI_SAVE_ERROR');

      console.error('[POST /api/payments/manual-upi/config] Failed:', {
        statusCode,
        errorCode,
        message: rawMessage
      });

      return res.status(statusCode).json({
        status: 'ERROR',
        errorCode,
        httpStatus: statusCode,
        message: rawMessage,
        detail: errObj?.detail || rawMessage
      });
    }
  });

  // ----------------- LUMOUPI UPI PAYMENT GATEWAY (OFFICIAL API: https://lumoupi.online/api/v1) -----------------
  app.get('/api/payments/lumoupi/config', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(401).json({
          status: 'UNAUTHORIZED',
          message: 'Unauthorized admin request.'
        });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'deposits'
      });
      if (!verifiedSession) return;

      const callerIdToken = extractBearerToken(req);
      const config = await getLumoupiAdminConfigServer(callerIdToken);
      return res.status(200).json({
        status: 'SUCCESS',
        provider: 'LUMOUPI',
        ...config
      });
    } catch (err) {
      return res.status(500).json({
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to load Lumoupi UPI configuration.'
      });
    }
  });

  app.post('/api/payments/lumoupi/config', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(401).json({
          status: 'UNAUTHORIZED',
          message: 'Authentication required. Please sign in again as Super Admin.'
        });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'gateway'
      });
      if (!verifiedSession) return;

      const {
        merchantId,
        publicKey,
        secretKey,
        redirectUrl,
        minDeposit,
        maxDeposit,
        enabled
      } = req.body || {};

      if (redirectUrl && !isSafeHttpUrl(String(redirectUrl))) {
        return res.status(400).json({
          status: 'ERROR',
          errorCode: 'INVALID_REDIRECT_URL',
          message: 'Redirect URL must be a valid HTTPS URL.'
        });
      }

      const callerIdToken = extractBearerToken(req);
      const saved = await saveLumoupiAdminConfigServer(
        {
          merchantId,
          publicKey,
          secretKey,
          redirectUrl,
          minDeposit,
          maxDeposit,
          enabled: typeof enabled === 'boolean' ? enabled : undefined
        },
        verification.email || verification.uid,
        callerIdToken
      );

      recordServerSecurityAudit({
        adminUid: verification.uid,
        adminEmail: verification.email,
        action: 'LUMOUPI_CONFIG_UPDATED',
        recordId: 'lumoupi_config',
        status: 'success',
        req,
        detail: `Lumoupi configuration updated (enabled=${saved.enabled}).`,
        persistFn: (ev) => persistSecurityAuditToFirestore(ev, callerIdToken)
      });

      return res.status(200).json({
        status: 'SUCCESS',
        provider: 'LUMOUPI',
        ...saved
      });
    } catch (err) {
      const errObj = err as any;
      const statusCode =
        typeof errObj?.httpStatus === 'number' && errObj.httpStatus >= 400 && errObj.httpStatus < 600
          ? errObj.httpStatus
          : 500;
      const message = err instanceof Error ? err.message : 'Failed to save Lumoupi configuration.';
      return res.status(statusCode).json({
        status: 'ERROR',
        errorCode: errObj?.errorCode || 'LUMOUPI_SAVE_ERROR',
        message
      });
    }
  });

  app.post('/api/payments/lumoupi/test', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(401).json({
          status: 'UNAUTHORIZED',
          message: 'Authentication required.'
        });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'gateway'
      });
      if (!verifiedSession) return;

      const callerIdToken = extractBearerToken(req);
      const result = await testLumoupiConnectionServer(
        {
          publicKey: req.body?.publicKey,
          secretKey: req.body?.secretKey
        },
        verification.email || verification.uid,
        callerIdToken
      );

      return res.status(200).json({
        status: result.connected ? 'SUCCESS' : 'ERROR',
        ...result
      });
    } catch (err) {
      return res.status(500).json({
        status: 'ERROR',
        connected: false,
        connectionStatus: 'error',
        message: err instanceof Error ? err.message : 'Lumoupi API connection test failed.'
      });
    }
  });

  app.post('/api/payments/lumoupi/create-order', async (req: any, res) => {
    const callerIdToken = extractBearerToken(req);
    if (!callerIdToken) {
      return res.status(401).json({ status: 'UNAUTHORIZED', message: 'Firebase ID token is required.' });
    }

    let decodedUid = '';
    let decodedEmail = '';
    let decodedName = '';
    let isAuthorizedAdmin = false;
    try {
      const decoded = await adminAuth.verifyIdToken(callerIdToken);
      if (decoded.firebase?.sign_in_provider === 'anonymous') {
        return res.status(403).json({
          status: 'FORBIDDEN',
          message: 'Anonymous accounts cannot initiate payment orders.'
        });
      }
      decodedUid = decoded.uid;
      decodedEmail = String(decoded.email || '');
      decodedName = String(decoded.name || '');
      const adminCheck = await verifyAdminBearerToken(req).catch(() => ({ authorized: false }));
      isAuthorizedAdmin = Boolean(adminCheck.authorized);
    } catch {
      return res.status(401).json({ status: 'UNAUTHORIZED', message: 'Invalid or expired Firebase ID token.' });
    }

    const requestedUid = String(req.body?.userId || decodedUid).trim();
    if (!isAuthorizedAdmin && requestedUid !== decodedUid) {
      return res.status(403).json({
        status: 'FORBIDDEN',
        message: 'Cannot create a payment order for another user.'
      });
    }

    const cleanRedirectUrl = req.body?.redirectUrl ? String(req.body.redirectUrl).trim() : undefined;
    if (cleanRedirectUrl && !isSafeHttpUrl(cleanRedirectUrl)) {
      return res.status(400).json({
        ok: false,
        status: 'ERROR',
        message: 'Invalid redirectUrl. Only HTTPS URLs are allowed.'
      });
    }

    try {
      const result = await createLumoupiPaymentOrderServer({
        userId: requestedUid,
        userEmail: String(req.body?.userEmail || decodedEmail).trim(),
        userName: String(req.body?.userName || decodedName).trim(),
        customerMobile: String(req.body?.customerMobile || req.body?.phone || '').trim(),
        amount: Number(req.body?.amount),
        redirectUrl: cleanRedirectUrl,
        callerIdToken: isAuthorizedAdmin ? callerIdToken : undefined,
        isAdminCaller: isAuthorizedAdmin
      });

      return res.status(result.statusCode).json(result);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to create Lumoupi payment order.'
      });
    }
  });

  app.post('/api/payments/lumoupi/verify', async (req: any, res) => {
    const callerIdToken = extractBearerToken(req);
    if (!callerIdToken) {
      return res.status(401).json({ ok: false, status: 'UNAUTHORIZED', message: 'Firebase ID token is required.' });
    }

    let actor = '';
    let isAuthorizedAdmin = false;
    try {
      const adminCheck = await verifyAdminBearerToken(req);
      if (adminCheck.authorized) {
        const verifiedSession = requireVerifiedTwoStepSession(req, res, adminCheck, {
          financialScope: 'deposits'
        });
        if (!verifiedSession) return;
        isAuthorizedAdmin = true;
        actor = adminCheck.email || adminCheck.uid;
      } else {
        const decoded = await adminAuth.verifyIdToken(callerIdToken);
        actor = decoded.email || decoded.uid;
      }
    } catch {
      return res.status(401).json({ ok: false, status: 'UNAUTHORIZED', message: 'Invalid or expired Firebase ID token.' });
    }

    const orderId = String(req.body?.orderId || req.body?.order_id || '').trim();
    const utr = String(req.body?.utr || req.body?.utrNumber || '').trim();
    if (!orderId) {
      return res.status(400).json({ ok: false, status: 'ERROR', message: 'orderId is required.' });
    }

    try {
      const result = await verifyLumoupiPaymentServer({
        orderId,
        utr: utr || undefined,
        verifiedBy: actor,
        verificationSource: 'lumoupi_api_verify',
        callerIdToken: isAuthorizedAdmin ? callerIdToken : undefined
      });
      return res.status(result.statusCode).json(result);
    } catch (err) {
      console.error('[Lumoupi Verify] Error:', err instanceof Error ? err.message : err);
      return res.status(500).json({
        ok: false,
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to verify Lumoupi payment right now.'
      });
    }
  });

  app.post('/api/webhooks/lumoupi', async (req: any, res) => {
    try {
      const rawBody: Buffer | string = req.rawBody || JSON.stringify(req.body || {});
      const signatureHeader = String(
        req.headers['x-lumoupi-signature'] || req.headers['X-Lumoupi-Signature'] || ''
      ).trim();

      const result = await handleLumoupiWebhookServer({
        rawBody,
        signatureHeader,
        body: req.body || {}
      });

      return res.status(result.statusCode).json(result);
    } catch (err) {
      console.error('[Lumoupi Webhook] Error:', err instanceof Error ? err.message : err);
      return res.status(500).json({
        ok: false,
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Webhook processing failed.'
      });
    }
  });

  // Helper to verify User or Admin Firebase ID token for order creation / payment verification
  async function authenticateGatewayCaller(req: any, res: any, options?: { allowUserSelf?: boolean }) {
    const callerIdToken = extractBearerToken(req);
    if (!callerIdToken) {
      res.status(401).json({ ok: false, status: 'UNAUTHORIZED', message: 'Firebase ID token is required.' });
      return null;
    }
    try {
      const adminCheck = await verifyAdminBearerToken(req).catch(() => ({ authorized: false } as any));
      if (adminCheck.authorized) {
        const verifiedSession = requireVerifiedTwoStepSession(req, res, adminCheck, {
          financialScope: 'deposits'
        });
        if (!verifiedSession) return null;
        return {
          uid: String(adminCheck.uid || ''),
          email: String(adminCheck.email || ''),
          name: '',
          isAuthorizedAdmin: true,
          callerIdToken
        };
      }

      const decoded = await adminAuth.verifyIdToken(callerIdToken);
      if (decoded.firebase?.sign_in_provider === 'anonymous') {
        res.status(403).json({
          ok: false,
          status: 'FORBIDDEN',
          message: 'Anonymous accounts cannot perform payment actions.'
        });
        return null;
      }

      if (options?.allowUserSelf === false) {
        res.status(403).json({ ok: false, status: 'FORBIDDEN', message: 'Admin authorization required.' });
        return null;
      }

      return {
        uid: decoded.uid,
        email: String(decoded.email || ''),
        name: String(decoded.name || ''),
        isAuthorizedAdmin: false,
        callerIdToken
      };
    } catch {
      res.status(401).json({ ok: false, status: 'UNAUTHORIZED', message: 'Invalid or expired Firebase ID token.' });
      return null;
    }
  }

  // ----------------- PAYU PAYMENT GATEWAY (https://docs.payu.in/) -----------------
  app.get('/api/payments/payu/config', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(401).json({ status: 'UNAUTHORIZED', message: 'Unauthorized admin request.' });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'deposits'
      });
      if (!verifiedSession) return;

      const callerIdToken = extractBearerToken(req);
      const config = await getPayuAdminConfigServer(callerIdToken);
      return res.status(200).json({ status: 'SUCCESS', provider: 'PAYU', ...config });
    } catch (err) {
      return res.status(500).json({
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to load PayU configuration.'
      });
    }
  });

  app.post('/api/payments/payu/config', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(401).json({ status: 'UNAUTHORIZED', message: 'Authentication required.' });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'gateway'
      });
      if (!verifiedSession) return;

      const { environment, merchantKey, merchantId, salt, secretKey, redirectUrl, minDeposit, maxDeposit, enabled } =
        req.body || {};

      if (redirectUrl && !isSafeHttpUrl(String(redirectUrl))) {
        return res.status(400).json({
          status: 'ERROR',
          errorCode: 'INVALID_REDIRECT_URL',
          message: 'Redirect URL must be a valid HTTPS URL.'
        });
      }

      const callerIdToken = extractBearerToken(req);
      const saved = await savePayuAdminConfigServer(
        {
          environment,
          merchantKey,
          merchantId,
          salt: salt ?? secretKey,
          redirectUrl,
          minDeposit,
          maxDeposit,
          enabled: typeof enabled === 'boolean' ? enabled : undefined
        },
        verification.email || verification.uid,
        callerIdToken
      );

      recordServerSecurityAudit({
        adminUid: verification.uid,
        adminEmail: verification.email,
        action: 'PAYU_CONFIG_UPDATED',
        recordId: 'payu_config',
        status: 'success',
        req,
        detail: `PayU config updated (env=${saved.environment}, enabled=${saved.enabled}).`,
        persistFn: (ev) => persistSecurityAuditToFirestore(ev, callerIdToken)
      });

      return res.status(200).json({ status: 'SUCCESS', provider: 'PAYU', ...saved });
    } catch (err) {
      const errObj = err as any;
      const statusCode =
        typeof errObj?.httpStatus === 'number' && errObj.httpStatus >= 400 && errObj.httpStatus < 600
          ? errObj.httpStatus
          : 500;
      return res.status(statusCode).json({
        status: 'ERROR',
        errorCode: errObj?.errorCode || 'PAYU_SAVE_ERROR',
        message: err instanceof Error ? err.message : 'Failed to save PayU configuration.'
      });
    }
  });

  app.post('/api/payments/payu/test', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(401).json({ status: 'UNAUTHORIZED', message: 'Authentication required.' });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'gateway'
      });
      if (!verifiedSession) return;

      const callerIdToken = extractBearerToken(req);
      const result = await testPayuConnectionServer(
        {
          environment: req.body?.environment,
          merchantKey: req.body?.merchantKey,
          salt: req.body?.salt ?? req.body?.secretKey
        },
        verification.email || verification.uid,
        callerIdToken
      );
      return res.status(200).json({ status: result.connected ? 'SUCCESS' : 'ERROR', ...result });
    } catch (err) {
      return res.status(500).json({
        status: 'ERROR',
        connected: false,
        connectionStatus: 'error',
        message: err instanceof Error ? err.message : 'PayU connection test failed.'
      });
    }
  });

  app.post('/api/payments/payu/create-order', async (req: any, res) => {
    const caller = await authenticateGatewayCaller(req, res);
    if (!caller) return;

    const requestedUid = String(req.body?.userId || caller.uid).trim();
    if (!caller.isAuthorizedAdmin && requestedUid !== caller.uid) {
      return res.status(403).json({ status: 'FORBIDDEN', message: 'Cannot create an order for another user.' });
    }
    try {
      const result = await createPayuOrderServer({
        userId: requestedUid,
        userEmail: String(req.body?.userEmail || caller.email).trim(),
        userName: String(req.body?.userName || caller.name).trim(),
        customerMobile: String(req.body?.customerMobile || req.body?.phone || '').trim(),
        amount: Number(req.body?.amount),
        redirectUrl: req.body?.redirectUrl,
        surl: req.body?.surl,
        furl: req.body?.furl,
        callerIdToken: caller.isAuthorizedAdmin ? caller.callerIdToken : undefined
      });
      return res.status(result.statusCode).json(result);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to create PayU payment order.'
      });
    }
  });

  app.post('/api/payments/payu/verify', async (req: any, res) => {
    const caller = await authenticateGatewayCaller(req, res);
    if (!caller) return;

    const orderId = String(req.body?.orderId || req.body?.txnid || '').trim();
    if (!orderId) {
      return res.status(400).json({ ok: false, status: 'ERROR', message: 'orderId / txnid is required.' });
    }
    try {
      const result = await verifyPayuPaymentServer({
        orderId,
        verifiedBy: caller.email || caller.uid,
        verificationSource: 'payu_verify_api',
        callbackPayload: req.body?.callbackPayload,
        callerIdToken: caller.isAuthorizedAdmin ? caller.callerIdToken : undefined
      });
      return res.status(result.statusCode).json(result);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to verify PayU payment.'
      });
    }
  });

  app.post('/api/payments/payu/callback', async (req: any, res) => {
    try {
      const result = await handlePayuCallbackOrWebhookServer({
        body: req.body || {},
        source: 'payu_callback'
      });
      return res.status(result.statusCode).json(result);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'PayU callback verification failed.'
      });
    }
  });

  app.post('/api/webhooks/payu', async (req: any, res) => {
    try {
      const result = await handlePayuCallbackOrWebhookServer({
        body: req.body || {},
        source: 'payu_webhook'
      });
      return res.status(result.statusCode).json(result);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'PayU webhook failed.'
      });
    }
  });

  // ----------------- RAZORPAY PAYMENT GATEWAY (https://razorpay.com/docs/api/) -----------------
  app.get('/api/payments/razorpay/config', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(401).json({ status: 'UNAUTHORIZED', message: 'Unauthorized admin request.' });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'deposits'
      });
      if (!verifiedSession) return;

      const callerIdToken = extractBearerToken(req);
      const config = await getRazorpayAdminConfigServer(callerIdToken);
      return res.status(200).json({ status: 'SUCCESS', provider: 'RAZORPAY', ...config });
    } catch (err) {
      return res.status(500).json({
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to load Razorpay configuration.'
      });
    }
  });

  app.post('/api/payments/razorpay/config', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(401).json({ status: 'UNAUTHORIZED', message: 'Authentication required.' });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'gateway'
      });
      if (!verifiedSession) return;

      const { environment, keyId, keySecret, secretKey, webhookSecret, redirectUrl, minDeposit, maxDeposit, enabled } =
        req.body || {};

      if (redirectUrl && !isSafeHttpUrl(String(redirectUrl))) {
        return res.status(400).json({
          status: 'ERROR',
          errorCode: 'INVALID_REDIRECT_URL',
          message: 'Redirect URL must be a valid HTTPS URL.'
        });
      }

      const callerIdToken = extractBearerToken(req);
      const saved = await saveRazorpayAdminConfigServer(
        {
          environment,
          keyId,
          keySecret: keySecret ?? secretKey,
          webhookSecret,
          redirectUrl,
          minDeposit,
          maxDeposit,
          enabled: typeof enabled === 'boolean' ? enabled : undefined
        },
        verification.email || verification.uid,
        callerIdToken
      );

      recordServerSecurityAudit({
        adminUid: verification.uid,
        adminEmail: verification.email,
        action: 'RAZORPAY_CONFIG_UPDATED',
        recordId: 'razorpay_config',
        status: 'success',
        req,
        detail: `Razorpay config updated (env=${saved.environment}, enabled=${saved.enabled}).`,
        persistFn: (ev) => persistSecurityAuditToFirestore(ev, callerIdToken)
      });

      return res.status(200).json({ status: 'SUCCESS', provider: 'RAZORPAY', ...saved });
    } catch (err) {
      const errObj = err as any;
      const statusCode =
        typeof errObj?.httpStatus === 'number' && errObj.httpStatus >= 400 && errObj.httpStatus < 600
          ? errObj.httpStatus
          : 500;
      return res.status(statusCode).json({
        status: 'ERROR',
        errorCode: errObj?.errorCode || 'RAZORPAY_SAVE_ERROR',
        message: err instanceof Error ? err.message : 'Failed to save Razorpay configuration.'
      });
    }
  });

  app.post('/api/payments/razorpay/test', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(401).json({ status: 'UNAUTHORIZED', message: 'Authentication required.' });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'gateway'
      });
      if (!verifiedSession) return;

      const callerIdToken = extractBearerToken(req);
      const result = await testRazorpayConnectionServer(
        {
          keyId: req.body?.keyId,
          keySecret: req.body?.keySecret ?? req.body?.secretKey
        },
        verification.email || verification.uid,
        callerIdToken
      );
      return res.status(200).json({ status: result.connected ? 'SUCCESS' : 'ERROR', ...result });
    } catch (err) {
      return res.status(500).json({
        status: 'ERROR',
        connected: false,
        connectionStatus: 'error',
        message: err instanceof Error ? err.message : 'Razorpay connection test failed.'
      });
    }
  });

  app.post('/api/payments/razorpay/create-order', async (req: any, res) => {
    const caller = await authenticateGatewayCaller(req, res);
    if (!caller) return;

    const requestedUid = String(req.body?.userId || caller.uid).trim();
    if (!caller.isAuthorizedAdmin && requestedUid !== caller.uid) {
      return res.status(403).json({ status: 'FORBIDDEN', message: 'Cannot create an order for another user.' });
    }
    try {
      const result = await createRazorpayOrderServer({
        userId: requestedUid,
        userEmail: String(req.body?.userEmail || caller.email).trim(),
        userName: String(req.body?.userName || caller.name).trim(),
        customerMobile: String(req.body?.customerMobile || req.body?.phone || '').trim(),
        amount: Number(req.body?.amount),
        redirectUrl: req.body?.redirectUrl,
        callerIdToken: caller.isAuthorizedAdmin ? caller.callerIdToken : undefined
      });
      return res.status(result.statusCode).json(result);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to create Razorpay payment order.'
      });
    }
  });

  app.post('/api/payments/razorpay/verify', async (req: any, res) => {
    const caller = await authenticateGatewayCaller(req, res);
    if (!caller) return;

    const orderId = String(req.body?.orderId || '').trim();
    if (!orderId) {
      return res.status(400).json({ ok: false, status: 'ERROR', message: 'orderId is required.' });
    }
    try {
      const result = await verifyRazorpayPaymentServer({
        orderId,
        razorpayOrderId: req.body?.razorpayOrderId || req.body?.razorpay_order_id,
        razorpayPaymentId: req.body?.razorpayPaymentId || req.body?.razorpay_payment_id,
        razorpaySignature: req.body?.razorpaySignature || req.body?.razorpay_signature,
        verifiedBy: caller.email || caller.uid,
        verificationSource: 'razorpay_api_verify',
        callerIdToken: caller.isAuthorizedAdmin ? caller.callerIdToken : undefined
      });
      return res.status(result.statusCode).json(result);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to verify Razorpay payment.'
      });
    }
  });

  app.post('/api/webhooks/razorpay', async (req: any, res) => {
    try {
      const rawBody: Buffer | string = req.rawBody || JSON.stringify(req.body || {});
      const signatureHeader = String(
        req.headers['x-razorpay-signature'] || req.headers['X-Razorpay-Signature'] || ''
      ).trim();

      const result = await handleRazorpayWebhookServer({
        rawBody,
        signatureHeader,
        body: req.body || {}
      });
      return res.status(result.statusCode).json(result);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Razorpay webhook failed.'
      });
    }
  });

  // ----------------- CASHFREE PAYMENT GATEWAY (https://www.cashfree.com/docs/) -----------------
  app.get('/api/payments/cashfree/config', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(401).json({ status: 'UNAUTHORIZED', message: 'Unauthorized admin request.' });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'deposits'
      });
      if (!verifiedSession) return;

      const callerIdToken = extractBearerToken(req);
      const config = await getCashfreeAdminConfigServer(callerIdToken);
      return res.status(200).json({ status: 'SUCCESS', provider: 'CASHFREE', ...config });
    } catch (err) {
      return res.status(500).json({
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to load Cashfree configuration.'
      });
    }
  });

  app.post('/api/payments/cashfree/config', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(401).json({ status: 'UNAUTHORIZED', message: 'Authentication required.' });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'gateway'
      });
      if (!verifiedSession) return;

      const { environment, appId, secretKey, webhookSecret, redirectUrl, minDeposit, maxDeposit, enabled } =
        req.body || {};

      if (redirectUrl && !isSafeHttpUrl(String(redirectUrl))) {
        return res.status(400).json({
          status: 'ERROR',
          errorCode: 'INVALID_REDIRECT_URL',
          message: 'Redirect URL must be a valid HTTPS URL.'
        });
      }

      const callerIdToken = extractBearerToken(req);
      const saved = await saveCashfreeAdminConfigServer(
        {
          environment,
          appId,
          secretKey,
          webhookSecret,
          redirectUrl,
          minDeposit,
          maxDeposit,
          enabled: typeof enabled === 'boolean' ? enabled : undefined
        },
        verification.email || verification.uid,
        callerIdToken
      );

      recordServerSecurityAudit({
        adminUid: verification.uid,
        adminEmail: verification.email,
        action: 'CASHFREE_CONFIG_UPDATED',
        recordId: 'cashfree_config',
        status: 'success',
        req,
        detail: `Cashfree config updated (env=${saved.environment}, enabled=${saved.enabled}).`,
        persistFn: (ev) => persistSecurityAuditToFirestore(ev, callerIdToken)
      });

      return res.status(200).json({ status: 'SUCCESS', provider: 'CASHFREE', ...saved });
    } catch (err) {
      const errObj = err as any;
      const statusCode =
        typeof errObj?.httpStatus === 'number' && errObj.httpStatus >= 400 && errObj.httpStatus < 600
          ? errObj.httpStatus
          : 500;
      return res.status(statusCode).json({
        status: 'ERROR',
        errorCode: errObj?.errorCode || 'CASHFREE_SAVE_ERROR',
        message: err instanceof Error ? err.message : 'Failed to save Cashfree configuration.'
      });
    }
  });

  app.post('/api/payments/cashfree/test', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(401).json({ status: 'UNAUTHORIZED', message: 'Authentication required.' });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'gateway'
      });
      if (!verifiedSession) return;

      const callerIdToken = extractBearerToken(req);
      const result = await testCashfreeConnectionServer(
        {
          environment: req.body?.environment,
          appId: req.body?.appId,
          secretKey: req.body?.secretKey
        },
        verification.email || verification.uid,
        callerIdToken
      );
      return res.status(200).json({ status: result.connected ? 'SUCCESS' : 'ERROR', ...result });
    } catch (err) {
      return res.status(500).json({
        status: 'ERROR',
        connected: false,
        connectionStatus: 'error',
        message: err instanceof Error ? err.message : 'Cashfree connection test failed.'
      });
    }
  });

  app.post('/api/payments/cashfree/create-order', async (req: any, res) => {
    const caller = await authenticateGatewayCaller(req, res);
    if (!caller) return;

    const requestedUid = String(req.body?.userId || caller.uid).trim();
    if (!caller.isAuthorizedAdmin && requestedUid !== caller.uid) {
      return res.status(403).json({ status: 'FORBIDDEN', message: 'Cannot create an order for another user.' });
    }
    try {
      const result = await createCashfreeOrderServer({
        userId: requestedUid,
        userEmail: String(req.body?.userEmail || caller.email).trim(),
        userName: String(req.body?.userName || caller.name).trim(),
        customerMobile: String(req.body?.customerMobile || req.body?.phone || '').trim(),
        amount: Number(req.body?.amount),
        redirectUrl: req.body?.redirectUrl,
        notifyUrl: req.body?.notifyUrl,
        callerIdToken: caller.isAuthorizedAdmin ? caller.callerIdToken : undefined
      });
      return res.status(result.statusCode).json(result);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to create Cashfree payment session.'
      });
    }
  });

  app.post('/api/payments/cashfree/verify', async (req: any, res) => {
    const caller = await authenticateGatewayCaller(req, res);
    if (!caller) return;

    const orderId = String(req.body?.orderId || req.body?.order_id || '').trim();
    if (!orderId) {
      return res.status(400).json({ ok: false, status: 'ERROR', message: 'orderId is required.' });
    }
    try {
      const result = await verifyCashfreePaymentServer({
        orderId,
        verifiedBy: caller.email || caller.uid,
        verificationSource: 'cashfree_api_verify',
        callerIdToken: caller.isAuthorizedAdmin ? caller.callerIdToken : undefined
      });
      return res.status(result.statusCode).json(result);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to verify Cashfree payment.'
      });
    }
  });

  app.post('/api/webhooks/cashfree', async (req: any, res) => {
    try {
      const rawBody: Buffer | string = req.rawBody || JSON.stringify(req.body || {});
      const signatureHeader = String(
        req.headers['x-webhook-signature'] || req.headers['X-Webhook-Signature'] || ''
      ).trim();
      const timestamp = String(
        req.headers['x-webhook-timestamp'] || req.headers['X-Webhook-Timestamp'] || ''
      ).trim();

      const result = await handleCashfreeWebhookServer({
        timestamp,
        rawBody,
        signatureHeader,
        body: req.body || {}
      });
      return res.status(result.statusCode).json(result);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Cashfree webhook failed.'
      });
    }
  });

  // ----------------- UNIFIED MULTI-GATEWAY USER DEPOSIT ROUTER -----------------
  app.post('/api/payments/deposit/create-order', async (req: any, res) => {
    const caller = await authenticateGatewayCaller(req, res);
    if (!caller) return;

    const requestedUid = String(req.body?.userId || caller.uid).trim();
    if (!caller.isAuthorizedAdmin && requestedUid !== caller.uid) {
      return res.status(403).json({ status: 'FORBIDDEN', message: 'Cannot create a deposit for another user.' });
    }

    try {
      const gatewayState = await getPaymentGatewayStateServer(
        caller.isAuthorizedAdmin ? caller.callerIdToken : undefined
      );
      const active = gatewayState.activePaymentGateway;
      const common = {
        userId: requestedUid,
        userEmail: String(req.body?.userEmail || caller.email).trim(),
        userName: String(req.body?.userName || caller.name).trim(),
        customerMobile: String(req.body?.customerMobile || req.body?.phone || '').trim(),
        amount: Number(req.body?.amount),
        redirectUrl: req.body?.redirectUrl,
        callerIdToken: caller.isAuthorizedAdmin ? caller.callerIdToken : undefined
      };

      if (active === 'lumoupi') {
        const out = await createLumoupiPaymentOrderServer({ ...common, isAdminCaller: caller.isAuthorizedAdmin });
        return res.status(out.statusCode).json({ provider: 'LUMOUPI', activePaymentGateway: active, ...out });
      }
      if (active === 'payu') {
        const out = await createPayuOrderServer({ ...common, surl: req.body?.surl, furl: req.body?.furl });
        return res.status(out.statusCode).json({ activePaymentGateway: active, ...out });
      }
      if (active === 'razorpay') {
        const out = await createRazorpayOrderServer(common);
        return res.status(out.statusCode).json({ activePaymentGateway: active, ...out });
      }
      if (active === 'cashfree') {
        const out = await createCashfreeOrderServer({ ...common, notifyUrl: req.body?.notifyUrl });
        return res.status(out.statusCode).json({ activePaymentGateway: active, ...out });
      }
      if (active === 'manual_upi') {
        const manualCfg = await getManualUpiServerConfig(common.callerIdToken);
        return res.status(200).json({
          ok: true,
          activePaymentGateway: 'manual_upi',
          provider: 'MANUAL_UPI',
          minDeposit: manualCfg.minDeposit,
          maxDeposit: manualCfg.maxDeposit,
          upiId: manualCfg.upiId,
          upiName: manualCfg.upiName,
          qrCodeUrl: manualCfg.qrCodeUrl,
          message: 'Manual UPI is currently active. Submit UTR/screenshot deposit request.'
        });
      }
      return res.status(403).json({
        ok: false,
        activePaymentGateway: 'none',
        message: 'All deposit gateways are currently paused.'
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to initiate deposit order.'
      });
    }
  });

  // Always verifies using the order's ORIGINAL stored gateway so pending transactions preserve their gateway!
  app.post('/api/payments/deposit/verify', async (req: any, res) => {
    const caller = await authenticateGatewayCaller(req, res);
    if (!caller) return;

    const orderId = String(req.body?.orderId || req.body?.order_id || req.body?.txnid || '').trim();
    if (!orderId) {
      return res.status(400).json({ ok: false, message: 'orderId is required.' });
    }

    try {
      const tokenOpt = caller.isAuthorizedAdmin ? caller.callerIdToken : undefined;
      const orderDoc = await readDocGatewayServer('paymentOrders', orderId, tokenOpt);
      if (!orderDoc) {
        return res.status(404).json({ ok: false, message: `Order "${orderId}" was not found.` });
      }
      const orderOwner = String(orderDoc.userId || orderDoc.uid || '').trim();
      if (!caller.isAuthorizedAdmin && orderOwner !== caller.uid) {
        return res.status(403).json({ ok: false, message: 'Cannot verify another user payment order.' });
      }

      const provider = String(orderDoc.provider || '').toUpperCase().trim();
      const verifiedBy = caller.email || caller.uid;

      if (provider === 'PAYU') {
        const out = await verifyPayuPaymentServer({
          orderId,
          verifiedBy,
          verificationSource: 'payu_verify_api',
          callbackPayload: req.body?.callbackPayload,
          callerIdToken: tokenOpt
        });
        return res.status(out.statusCode).json({ provider: 'PAYU', ...out });
      }
      if (provider === 'RAZORPAY') {
        const out = await verifyRazorpayPaymentServer({
          orderId,
          razorpayOrderId: req.body?.razorpayOrderId || req.body?.razorpay_order_id,
          razorpayPaymentId: req.body?.razorpayPaymentId || req.body?.razorpay_payment_id,
          razorpaySignature: req.body?.razorpaySignature || req.body?.razorpay_signature,
          verifiedBy,
          verificationSource: 'razorpay_api_verify',
          callerIdToken: tokenOpt
        });
        return res.status(out.statusCode).json({ provider: 'RAZORPAY', ...out });
      }
      if (provider === 'CASHFREE') {
        const out = await verifyCashfreePaymentServer({
          orderId,
          verifiedBy,
          verificationSource: 'cashfree_api_verify',
          callerIdToken: tokenOpt
        });
        return res.status(out.statusCode).json({ provider: 'CASHFREE', ...out });
      }
      if (provider === 'LUMOUPI') {
        const out = await verifyLumoupiPaymentServer({
          orderId,
          utr: req.body?.utr ? String(req.body.utr) : undefined,
          verifiedBy,
          verificationSource: 'lumoupi_api_verify',
          callerIdToken: tokenOpt
        });
        return res.status(out.statusCode).json({ provider: 'LUMOUPI', ...out });
      }

      return res.status(400).json({
        ok: false,
        message: `Unsupported or manual order provider "${provider || 'UNKNOWN'}".`
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to verify deposit order.'
      });
    }
  });

  // ----------------- FIREBASE CLOUD MESSAGING (FCM) PUSH NOTIFICATIONS -----------------
  interface FcmTokenOrigin {
    userId: string;
    tokenId?: string;
    source: 'subcollection' | 'user_doc' | 'wallet_doc' | 'client_hint';
  }

  function isValidFcmTokenString(raw: unknown): raw is string {
    if (typeof raw !== 'string') return false;
    const trimmed = raw.trim();
    return trimmed.length >= 20 && !trimmed.includes(' ');
  }

  /**
   * Reusable server function: getUserFcmTokens(userIds: string[])
   * Retrieves active tokens for the given userIds from:
   * 1. users/{uid}/fcmTokens/{tokenId} (preferred subcollection with { token, platform, active, updatedAt })
   * 2. users/{uid} document (fcmTokens array or fcmToken/pushToken/deviceToken fields)
   * 3. wallets/{uid} document (fcmToken field)
   * Removes duplicates, ignores empty/invalid/inactive tokens, and supports multiple devices per user.
   */
  async function getUserFcmTokens(
    userIds: string[],
    clientTokenHints?: Array<{
      userId?: string;
      uid?: string;
      token: string;
      tokenId?: string;
      docPath?: string;
      source?: string;
    }>
  ): Promise<{
    tokens: string[];
    tokenOrigins: Map<string, FcmTokenOrigin[]>;
  }> {
    const uniqueUserIds = Array.from(
      new Set(
        (userIds || [])
          .map((u) => (typeof u === 'string' ? u.trim() : ''))
          .filter(Boolean)
      )
    );

    const tokenOrigins = new Map<string, FcmTokenOrigin[]>();
    const addToken = (rawToken: unknown, origin: FcmTokenOrigin) => {
      if (!isValidFcmTokenString(rawToken)) return;
      const cleanToken = rawToken.trim();
      const existing = tokenOrigins.get(cleanToken) || [];
      if (!existing.some((e) => e.userId === origin.userId && e.tokenId === origin.tokenId && e.source === origin.source)) {
        existing.push(origin);
      }
      tokenOrigins.set(cleanToken, existing);
    };

    const extractFromUserDocData = (uid: string, data: Record<string, any> | undefined | null) => {
      if (!data) return;
      if (Array.isArray(data.fcmTokens)) {
        for (const item of data.fcmTokens) {
          if (typeof item === 'string') {
            addToken(item, { userId: uid, source: 'user_doc' });
          } else if (item && typeof item === 'object') {
            if (item.active !== false && item.isActive !== false && item.enabled !== false) {
              const candidate = item.token || item.fcmToken;
              if (isValidFcmTokenString(candidate)) {
                addToken(candidate, { userId: uid, tokenId: item.tokenId || item.id, source: 'user_doc' });
              }
            }
          }
        }
      } else if (data.fcmTokens && typeof data.fcmTokens === 'object') {
        for (const [k, val] of Object.entries(data.fcmTokens)) {
          if (typeof val === 'string') {
            addToken(val, { userId: uid, tokenId: k, source: 'user_doc' });
          } else if (val && typeof val === 'object' && (val as any).active !== false && (val as any).isActive !== false) {
            addToken((val as any).token || (val as any).fcmToken || k, { userId: uid, tokenId: k, source: 'user_doc' });
          }
        }
      }

      const singleFields = [data.fcmToken, data.pushToken, data.deviceToken, data.messagingToken, data.androidFcmToken];
      for (const candidate of singleFields) {
        if (isValidFcmTokenString(candidate)) {
          addToken(candidate, { userId: uid, source: 'user_doc' });
        }
      }
    };

    const USER_CHUNK_SIZE = 25;
    for (let i = 0; i < uniqueUserIds.length; i += USER_CHUNK_SIZE) {
      const slice = uniqueUserIds.slice(i, i + USER_CHUNK_SIZE);
      await Promise.all(
        slice.map(async (uid) => {
          let readViaAdminSdk = false;

          try {
            const [subSnap, userSnap, walletSnap] = await Promise.all([
              adminDb.collection('users').doc(uid).collection('fcmTokens').get(),
              adminDb.collection('users').doc(uid).get(),
              adminDb.collection('wallets').doc(uid).get()
            ]);
            readViaAdminSdk = true;

            subSnap.docs.forEach((tDoc) => {
              const tData = tDoc.data() || {};
              if (tData.active === false || tData.isActive === false || tData.enabled === false) return;
              const tok = tData.token || tData.fcmToken || tData.registrationToken || tDoc.id;
              addToken(tok, { userId: uid, tokenId: tDoc.id, source: 'subcollection' });
            });

            if (userSnap.exists) {
              extractFromUserDocData(uid, userSnap.data());
            }
            if (walletSnap.exists) {
              const wData = walletSnap.data();
              if (wData && isValidFcmTokenString(wData.fcmToken)) {
                addToken(wData.fcmToken, { userId: uid, source: 'wallet_doc' });
              }
            }
          } catch {
            // Fallback to client Firestore SDK if Admin SDK lacks ADC in local preview
          }

          if (!readViaAdminSdk) {
            try {
              const [subSnap, userSnap, walletSnap] = await Promise.all([
                getDocs(collection(db, 'users', uid, 'fcmTokens')).catch(() => null),
                getDoc(doc(db, 'users', uid)).catch(() => null),
                getDoc(doc(db, 'wallets', uid)).catch(() => null)
              ]);

              if (subSnap) {
                subSnap.docs.forEach((tDoc) => {
                  const tData = tDoc.data() || {};
                  if (tData.active === false || tData.isActive === false || tData.enabled === false) return;
                  const tok = tData.token || tData.fcmToken || tData.registrationToken || tDoc.id;
                  addToken(tok, { userId: uid, tokenId: tDoc.id, source: 'subcollection' });
                });
              }
              if (userSnap && userSnap.exists()) {
                extractFromUserDocData(uid, userSnap.data());
              }
              if (walletSnap && walletSnap.exists()) {
                const wData = walletSnap.data();
                if (wData && isValidFcmTokenString(wData.fcmToken)) {
                  addToken(wData.fcmToken, { userId: uid, source: 'wallet_doc' });
                }
              }
            } catch {
              // ignore individual user read error
            }
          }
        })
      );
    }

    if (Array.isArray(clientTokenHints)) {
      const allowedUidSet = new Set(uniqueUserIds);
      for (const hint of clientTokenHints) {
        if (!hint) continue;
        const rawUid = typeof hint.userId === 'string' ? hint.userId : typeof hint.uid === 'string' ? hint.uid : '';
        const cleanUid = rawUid.trim();
        if (!cleanUid || !allowedUidSet.has(cleanUid)) continue;

        let derivedTokenId = hint.tokenId;
        if (!derivedTokenId && typeof hint.docPath === 'string' && hint.docPath.startsWith(`users/${cleanUid}/fcmTokens/`)) {
          const segments = hint.docPath.split('/');
          if (segments.length === 4 && segments[3]) {
            derivedTokenId = segments[3];
          }
        }

        addToken(hint.token, {
          userId: cleanUid,
          tokenId: derivedTokenId,
          source: (hint.source as FcmTokenOrigin['source']) || (derivedTokenId ? 'subcollection' : 'client_hint')
        });
      }
    }

    return {
      tokens: Array.from(tokenOrigins.keys()),
      tokenOrigins
    };
  }

  /**
   * Only returns true for genuine client registration-token errors.
   * Server/IAM/credential errors (e.g., messaging/mismatched-credential,
   * messaging/authentication-error, messaging/invalid-argument, messaging/permission-denied)
   * MUST NOT deactivate the user's FCM token.
   */
  function isInvalidFcmTokenErrorCode(code?: string): boolean {
    if (!code) return false;
    return (
      code === 'messaging/registration-token-not-registered' ||
      code === 'messaging/invalid-registration-token'
    );
  }

  async function deactivateInvalidFcmTokens(
    invalidTokens: string[],
    tokenOrigins: Map<string, FcmTokenOrigin[]>
  ): Promise<Array<{ userId: string; uid: string; tokenId?: string; docPath?: string; source?: string; token: string }>> {
    const cleanedEntries: Array<{ userId: string; uid: string; tokenId?: string; docPath?: string; source?: string; token: string }> = [];
    const nowIso = new Date().toISOString();
    const invalidTokenSet = new Set(invalidTokens);
    const affectedUserIds = new Set<string>();

    for (const badToken of invalidTokens) {
      const origins = tokenOrigins.get(badToken) || [];
      for (const origin of origins) {
        affectedUserIds.add(origin.userId);
        const docPath = origin.tokenId ? `users/${origin.userId}/fcmTokens/${origin.tokenId}` : undefined;
        cleanedEntries.push({
          userId: origin.userId,
          uid: origin.userId,
          tokenId: origin.tokenId,
          docPath,
          source: origin.source,
          token: badToken
        });

        if (origin.tokenId) {
          try {
            await adminDb
              .collection('users')
              .doc(origin.userId)
              .collection('fcmTokens')
              .doc(origin.tokenId)
              .set({ active: false, isActive: false, invalidatedAt: nowIso }, { merge: true });
          } catch {
            try {
              await setDoc(
                doc(db, 'users', origin.userId, 'fcmTokens', origin.tokenId),
                { active: false, isActive: false, invalidatedAt: nowIso },
                { merge: true }
              );
            } catch {
              // Client Admin session will also clean up using returned invalidTokenEntries
            }
          }
        }
      }
    }

    // Also remove stale tokens from users/{uid} fields/arrays and wallets/{uid} so they are not re-sent
    const singleTokenFields = ['fcmToken', 'pushToken', 'deviceToken', 'messagingToken', 'androidFcmToken'];
    for (const uid of affectedUserIds) {
      try {
        const userRef = adminDb.collection('users').doc(uid);
        const userSnap = await userRef.get();
        if (userSnap.exists) {
          const uData = userSnap.data() || {};
          const updates: Record<string, any> = {};

          for (const field of singleTokenFields) {
            if (typeof uData[field] === 'string' && invalidTokenSet.has(uData[field].trim())) {
              updates[field] = FieldValue.delete();
            }
          }

          if (Array.isArray(uData.fcmTokens)) {
            const filtered = uData.fcmTokens.filter((item: any) => {
              if (typeof item === 'string') return !invalidTokenSet.has(item.trim());
              if (item && typeof item === 'object') {
                const candidate = String(item.token || item.fcmToken || '').trim();
                return !candidate || !invalidTokenSet.has(candidate);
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
              if (candidate && invalidTokenSet.has(candidate)) {
                delete nextMap[k];
                changed = true;
              }
            }
            if (changed) {
              updates.fcmTokens = nextMap;
            }
          }

          if (Object.keys(updates).length > 0) {
            await userRef.set(updates, { merge: true });
          }
        }

        const walletRef = adminDb.collection('wallets').doc(uid);
        const walletSnap = await walletRef.get();
        if (walletSnap.exists) {
          const wData = walletSnap.data() || {};
          if (typeof wData.fcmToken === 'string' && invalidTokenSet.has(wData.fcmToken.trim())) {
            await walletRef.set({ fcmToken: FieldValue.delete() }, { merge: true });
          }
        }
      } catch {
        // Fallback to client Firestore SDK (and client Admin session will also clean up via invalidTokenEntries)
        try {
          const userDocRef = doc(db, 'users', uid);
          const userSnap = await getDoc(userDocRef);
          if (userSnap.exists()) {
            const uData = userSnap.data() || {};
            const updates: Record<string, any> = {};
            for (const field of singleTokenFields) {
              if (typeof uData[field] === 'string' && invalidTokenSet.has(uData[field].trim())) {
                updates[field] = deleteField();
              }
            }
            if (Array.isArray(uData.fcmTokens)) {
              const filtered = uData.fcmTokens.filter((item: any) => {
                if (typeof item === 'string') return !invalidTokenSet.has(item.trim());
                if (item && typeof item === 'object') {
                  const candidate = String(item.token || item.fcmToken || '').trim();
                  return !candidate || !invalidTokenSet.has(candidate);
                }
                return true;
              });
              if (filtered.length !== uData.fcmTokens.length) {
                updates.fcmTokens = filtered;
              }
            }
            if (Object.keys(updates).length > 0) {
              await setDoc(userDocRef, updates, { merge: true });
            }
          }
        } catch {
          // Handled by client-assisted Admin cleanup
        }
      }
    }

    return cleanedEntries;
  }

  app.post('/api/notifications/send-fcm', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(403).json({
          status: 'FORBIDDEN',
          message: 'Access Denied. Only authenticated and authorized Admins can send FCM push notifications.'
        });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification, {
        financialScope: 'notifications'
      });
      if (!verifiedSession) return;

      const {
        userIds,
        userId,
        title,
        message,
        type,
        targetScreen,
        targetId,
        tournamentId,
        eventId,
        notificationId,
        clientTokenHints
      } = req.body || {};

      if (!Array.isArray(userIds)) {
        return res.status(400).json({
          status: 'ERROR',
          message: 'userIds must be an array of user UIDs.'
        });
      }

      const MAX_USER_BATCH_SIZE = 10000;
      if (userIds.length > MAX_USER_BATCH_SIZE) {
        return res.status(400).json({
          status: 'ERROR',
          message: `userIds batch size exceeds maximum limit of ${MAX_USER_BATCH_SIZE}.`
        });
      }

      const cleanTitle = typeof title === 'string' ? title.trim() : '';
      const cleanMessage = typeof message === 'string' ? message.trim() : '';

      if (!cleanTitle) {
        return res.status(400).json({
          status: 'ERROR',
          message: 'Notification title is required.'
        });
      }

      if (!cleanMessage) {
        return res.status(400).json({
          status: 'ERROR',
          message: 'Notification message is required.'
        });
      }

      const uniqueUserIds = Array.from(
        new Set(userIds.map((id: unknown) => (typeof id === 'string' ? id.trim() : '')).filter(Boolean))
      );

      console.log(`[MOIN_FCM] Sending notification`);
      console.log(`[MOIN_FCM] Target users: ${uniqueUserIds.length}`);

      if (uniqueUserIds.length === 0) {
        console.log(`[MOIN_FCM] Tokens found: 0 | sent: 0 | undelivered: 0 | invalid tokens: 0`);
        return res.status(200).json({
          sentCount: 0,
          failedCount: 0,
          invalidTokenCount: 0,
          targetUserCount: 0,
          tokensFound: 0
        });
      }

      const { tokens, tokenOrigins } = await getUserFcmTokens(uniqueUserIds, clientTokenHints);
      const safeTokenPreviews = tokens.map((t) => ({
        length: t.length,
        prefix: `${t.slice(0, 8)}...`
      }));
      console.log(
        `[MOIN_FCM] Tokens found: ${tokens.length} | token previews: ${JSON.stringify(safeTokenPreviews)}`
      );

      if (tokens.length === 0) {
        console.log(`[MOIN_FCM] Sent: 0 | undelivered: 0 | invalid tokens: 0`);
        return res.status(200).json({
          sentCount: 0,
          failedCount: 0,
          invalidTokenCount: 0,
          targetUserCount: uniqueUserIds.length,
          tokensFound: 0
        });
      }

      const rawType = typeof type === 'string' && type.trim() ? type.trim() : 'general';
      const resolvedTargetId = String(targetId ?? tournamentId ?? eventId ?? notificationId ?? '').trim();
      const resolvedTargetScreen =
        typeof targetScreen === 'string' && targetScreen.trim()
          ? targetScreen.trim()
          : rawType.toLowerCase() === 'tournament' || rawType.toLowerCase() === 'match'
          ? 'tournaments'
          : rawType.toLowerCase() === 'wallet' || rawType.toLowerCase() === 'reward'
          ? 'wallet'
          : 'notifications';
      const resolvedUserId =
        typeof userId === 'string' && userId.trim()
          ? userId.trim()
          : uniqueUserIds.length === 1
          ? uniqueUserIds[0]
          : 'all';

      const stringDataPayload: Record<string, string> = {
        notificationId: String(notificationId ?? ''),
        type: String(rawType ?? ''),
        targetScreen: String(resolvedTargetScreen ?? ''),
        targetId: String(resolvedTargetId ?? ''),
        userId: String(resolvedUserId || 'all')
      };

      const FCM_MULTICAST_LIMIT = 500;
      let sentCount = 0;
      let failedCount = 0;
      let realFailedCount = 0;
      const invalidTokens: string[] = [];
      const fcmErrors: Array<{
        code: string;
        message: string;
        httpStatus?: number | string;
        tokenPrefix?: string;
        tokenLength?: number;
      }> = [];

      for (let i = 0; i < tokens.length; i += FCM_MULTICAST_LIMIT) {
        const tokenChunk = tokens.slice(i, i + FCM_MULTICAST_LIMIT);
        try {
          const batchResponse = await adminMessaging.sendEachForMulticast({
            tokens: tokenChunk,
            notification: {
              title: cleanTitle,
              body: cleanMessage
            },
            data: stringDataPayload,
            android: {
              priority: 'high',
              notification: {
                channelId: 'moin_battle_room_alerts',
                icon: 'ic_stat_moin_battle'
              }
            }
          });

          sentCount += batchResponse.successCount;
          failedCount += batchResponse.failureCount;

          batchResponse.responses.forEach((resp, idx) => {
            if (!resp.success && resp.error) {
              const failedTok = tokenChunk[idx] || '';
              const errCode = String(resp.error.code || 'messaging/unknown-error');
              const errMessage = String(resp.error.message || 'Unknown FCM send failure');
              const rawErrObj = resp.error as unknown as Record<string, any>;
              const httpStatus =
                rawErrObj?.errorInfo?.httpStatus ||
                rawErrObj?.httpStatus ||
                rawErrObj?.status ||
                undefined;
              const tokPrefix = failedTok ? `${failedTok.slice(0, 8)}...` : 'unknown';

              if (failedTok && isInvalidFcmTokenErrorCode(errCode)) {
                invalidTokens.push(failedTok);
                console.info(
                  `[MOIN_FCM] Stale/unregistered token scheduled for deactivation (${errCode}, tokenPrefix=${tokPrefix}, tokenLength=${failedTok.length})`
                );
              } else {
                realFailedCount += 1;
                console.error('FCM SEND ERROR');
                console.error(`code: ${errCode}`);
                console.error(`message: ${errMessage}`);
                if (httpStatus !== undefined) {
                  console.error(`httpStatus: ${httpStatus}`);
                }
                console.error(
                  `tokens: attempted=${tokenChunk.length}, succeeded=${batchResponse.successCount}, failed=${batchResponse.failureCount}, tokenPrefix=${tokPrefix}, tokenLength=${failedTok.length}`
                );

                fcmErrors.push({
                  code: errCode,
                  message: errMessage,
                  ...(httpStatus !== undefined ? { httpStatus } : {}),
                  tokenPrefix: tokPrefix,
                  tokenLength: failedTok.length
                });
              }
            }
          });
        } catch (fcmChunkErr: unknown) {
          const rawErr = fcmChunkErr as Record<string, any>;
          const errCode = String(rawErr?.code || rawErr?.errorInfo?.code || 'messaging/internal-error');
          const errMsg = fcmChunkErr instanceof Error ? fcmChunkErr.message : String(fcmChunkErr);
          const httpStatus = rawErr?.httpStatus || rawErr?.status || undefined;

          console.error('FCM SEND ERROR');
          console.error(`code: ${errCode}`);
          console.error(`message: ${errMsg}`);
          if (httpStatus !== undefined) {
            console.error(`httpStatus: ${httpStatus}`);
          }
          console.error(
            `tokens: attempted=${tokenChunk.length}, succeeded=${sentCount}, failed=${failedCount + tokenChunk.length}`
          );

          fcmErrors.push({
            code: errCode,
            message: errMsg,
            ...(httpStatus !== undefined ? { httpStatus } : {})
          });

          failedCount += tokenChunk.length;
          realFailedCount += tokenChunk.length;
        }
      }

      const uniqueInvalidTokens = Array.from(new Set(invalidTokens));
      let invalidTokenEntries: Array<{ userId: string; uid: string; tokenId?: string; docPath?: string; source?: string; token: string }> = [];
      if (uniqueInvalidTokens.length > 0) {
        invalidTokenEntries = await deactivateInvalidFcmTokens(uniqueInvalidTokens, tokenOrigins);
      }

      let fcmErrorSummary: string | undefined;
      if (fcmErrors.length > 0) {
        const firstErr = fcmErrors[0];
        fcmErrorSummary = `[${firstErr.code}] ${firstErr.message}`;
      }

      if (realFailedCount > 0) {
        console.error(
          `[MOIN_FCM] Delivery summary — attempted: ${tokens.length}, sent: ${sentCount}, failed: ${realFailedCount}, invalid tokens deactivated: ${uniqueInvalidTokens.length}${
            fcmErrorSummary ? ` | error: ${fcmErrorSummary}` : ''
          }`
        );
      } else {
        console.log(
          `[MOIN_FCM] Delivery summary — attempted: ${tokens.length}, sent: ${sentCount}, undelivered: 0, invalid tokens deactivated: ${uniqueInvalidTokens.length}`
        );
      }

      return res.status(200).json({
        sentCount,
        failedCount: realFailedCount,
        invalidTokenCount: uniqueInvalidTokens.length,
        targetUserCount: uniqueUserIds.length,
        tokensFound: tokens.length,
        invalidTokenEntries,
        ...(fcmErrorSummary
          ? {
              fcmError: fcmErrorSummary,
              fcmErrorCode: fcmErrors[0].code,
              fcmErrors
            }
          : {})
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      console.error('[MOIN_FCM] Unexpected error in /api/notifications/send-fcm:', errMsg);
      return res.status(500).json({
        sentCount: 0,
        failedCount: 0,
        invalidTokenCount: 0,
        fcmError: errMsg
      });
    }
  });

  // ----------------- DPDP PRIVACY & DATA REQUEST TRUSTED BACKEND WORKFLOWS -----------------

  const PRIVACY_SENSITIVE_STRIP_KEYS = new Set([
    'password',
    'passwordHash',
    'salt',
    'secret',
    'apiToken',
    'privateKey',
    'serviceAccount',
    'adminNotes',
    'internalNotes',
    'fraudScore',
    'fraudRules',
    'twoStepCode',
    'refreshToken',
    'idToken'
  ]);

  function sanitizeForUserExport(obj: Record<string, any> | null | undefined): Record<string, any> | null {
    if (!obj || typeof obj !== 'object') return null;
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (PRIVACY_SENSITIVE_STRIP_KEYS.has(k)) continue;
      if (k.toLowerCase().includes('password') || k.toLowerCase().includes('secret') || k.toLowerCase().includes('privatekey')) {
        continue;
      }
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        if (typeof (v as any).toDate === 'function') {
          out[k] = (v as any).toDate().toISOString();
        } else {
          out[k] = sanitizeForUserExport(v);
        }
      } else {
        out[k] = v;
      }
    }
    return out;
  }

  const privacyAuditFallbackBuffer: Array<Record<string, any>> = [];

  async function writePrivacyAuditLogServer(
    params: {
      requestId: string;
      userId: string;
      adminId: string;
      adminEmail: string;
      action: string;
      reason?: string;
      metadata?: Record<string, unknown>;
    },
    bearerToken?: string
  ): Promise<string> {
    const logId = `paudit_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const safeMetadata = sanitizeForUserExport(params.metadata || {}) || {};
    const entry = {
      id: logId,
      logId,
      requestId: String(params.requestId || '—').slice(0, 128),
      userId: String(params.userId || '—').slice(0, 128),
      adminId: String(params.adminId || 'system').slice(0, 128),
      adminEmail: String(params.adminEmail || '').slice(0, 140),
      action: String(params.action || 'REQUEST_VIEWED').slice(0, 64),
      timestamp: new Date().toISOString(),
      reason: String(params.reason || '').slice(0, 500),
      metadata: safeMetadata
    };

    privacyAuditFallbackBuffer.unshift(entry);
    if (privacyAuditFallbackBuffer.length > 200) {
      privacyAuditFallbackBuffer.length = 200;
    }

    try {
      await writeDocWithAdminOrToken('privacyAuditLogs', logId, entry, bearerToken);
    } catch (writeErr: any) {
      const msg = writeErr instanceof Error ? writeErr.message : String(writeErr || '');
      if (!msg.includes('HTTP 403') && !msg.includes('PERMISSION_DENIED')) {
        throw writeErr;
      }
      // Fallback to appSettings/privacyAuditLogs_store when external rules omit privacyAuditLogs
      try {
        const existingStore = await readDocWithAdminOrToken('appSettings', 'privacyAuditLogs_store', bearerToken).catch(() => null);
        const existingItems = Array.isArray(existingStore?.items) ? existingStore.items : [];
        const updated = [entry, ...existingItems.filter((it: any) => it?.logId !== logId)].slice(0, 80);
        await writeDocWithAdminOrToken(
          'appSettings',
          'privacyAuditLogs_store',
          { items: updated, updatedAt: entry.timestamp },
          bearerToken
        ).catch(() => {});
      } catch {
        // Entry remains preserved in privacyAuditFallbackBuffer
      }
    }
    return logId;
  }

  // 1a. Fetch Privacy Audit Logs (supports direct collection, appSettings fallback store, and in-memory buffer)
  app.get('/api/privacy/audit', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!hasServerPrivacyPermission(verification, 'privacy_view')) {
        return res.status(403).json({ ok: false, message: 'Insufficient privacy_view permission.' });
      }
      const bearerToken = extractBearerToken(req);
      const merged = new Map<string, Record<string, any>>();

      const ingest = (raw: any, fallbackId?: string) => {
        if (!raw || typeof raw !== 'object') return;
        const id = String(raw.logId || raw.id || fallbackId || '').trim();
        if (!id) return;
        merged.set(id, { ...raw, id, logId: id });
      };

      for (const item of privacyAuditFallbackBuffer) {
        ingest(item);
      }

      const storeDoc = await readDocWithAdminOrToken('appSettings', 'privacyAuditLogs_store', bearerToken).catch(() => null);
      if (Array.isArray(storeDoc?.items)) {
        storeDoc.items.forEach((it: any, idx: number) => ingest(it, `pstore_${idx}`));
      }

      if (bearerToken) {
        try {
          const restResp = await fetch(`${FIRESTORE_REST_BASE_SERVER}/privacyAuditLogs?pageSize=200`, {
            headers: { Authorization: `Bearer ${bearerToken}`, Accept: 'application/json' }
          });
          if (restResp.ok) {
            const payload = await restResp.json().catch(() => ({}));
            const docs = Array.isArray(payload?.documents) ? payload.documents : [];
            for (const d of docs) {
              const docId = String(d?.name || '').split('/').pop() || '';
              const parsed = fromRestDocServer(d);
              if (parsed) ingest(parsed, docId);
            }
          }
        } catch {
          // Non-fatal when live rules omit privacyAuditLogs
        }
      }

      const logs = Array.from(merged.values()).sort(
        (a, b) => Date.parse(String(b.timestamp || b.createdAt || '')) - Date.parse(String(a.timestamp || a.createdAt || ''))
      );
      return res.status(200).json({ ok: true, logs });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to load privacy audit logs.'
      });
    }
  });

  // 1b. Record immutable Privacy Audit Log entry (e.g., REQUEST_VIEWED, CONSENT_VIEWED)
  app.post('/api/privacy/audit', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!hasServerPrivacyPermission(verification, 'privacy_view')) {
        return res.status(403).json({ ok: false, message: 'Insufficient privacy_view permission.' });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification);
      if (!verifiedSession) return;
      const allowedAuditActions = new Set([
        'REQUEST_CREATED',
        'REQUEST_VIEWED',
        'REQUEST_PROCESSING',
        'REQUEST_COMPLETED',
        'REQUEST_REJECTED',
        'DATA_EXPORTED',
        'CORRECTION_APPROVED',
        'CORRECTION_REJECTED',
        'CORRECTION_CLARIFICATION_REQUESTED',
        'DELETION_APPROVED',
        'DELETION_COMPLETED',
        'DELETION_REJECTED',
        'CONSENT_VIEWED',
        'RETENTION_UPDATED',
        'PRIVACY_CMS_UPDATED'
      ]);
      const action = String(req.body?.action || '').trim().toUpperCase();
      if (!allowedAuditActions.has(action)) {
        return res.status(400).json({ ok: false, message: 'Invalid privacy audit action.' });
      }
      const bearerToken = extractBearerToken(req);
      const logId = await writePrivacyAuditLogServer(
        {
          requestId: String(req.body?.requestId || '—'),
          userId: String(req.body?.userId || '—'),
          adminId: verification.uid,
          adminEmail: verification.email,
          action,
          reason: String(req.body?.reason || ''),
          metadata: typeof req.body?.metadata === 'object' ? req.body.metadata : {}
        },
        bearerToken
      );
      return res.status(200).json({ ok: true, logId });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to record privacy audit log.'
      });
    }
  });

  // 2. Update Data Request status (Mark Processing / Mark Completed / Reject / Request Clarification)
  app.post('/api/privacy/requests/:requestId/status', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!hasServerPrivacyPermission(verification, 'privacy_process')) {
        return res.status(403).json({ ok: false, message: 'Insufficient privacy_process permission.' });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification);
      if (!verifiedSession) return;

      const requestId = String(req.params.requestId || '').trim();
      if (!requestId || !/^[a-zA-Z0-9_-]{1,128}$/.test(requestId)) {
        return res.status(400).json({ ok: false, message: 'Invalid requestId.' });
      }

      const nextStatus = String(req.body?.status || '').trim().toLowerCase();
      if (!['processing', 'completed', 'rejected', 'clarification_requested'].includes(nextStatus)) {
        return res.status(400).json({ ok: false, message: 'Invalid status transition.' });
      }

      const reason = String(req.body?.reason || '').trim().slice(0, 500);
      const note = String(req.body?.note || '').trim().slice(0, 500);
      if ((nextStatus === 'rejected' || nextStatus === 'clarification_requested') && !reason && !note) {
        return res.status(400).json({ ok: false, message: 'A reason or clarification note is required.' });
      }

      const bearerToken = extractBearerToken(req);
      const existing = await readDocWithAdminOrToken('dataRequests', requestId, bearerToken);
      if (!existing) {
        return res.status(404).json({ ok: false, message: 'Data request not found.' });
      }

      const reqType = String(existing.requestType || existing.type || 'ACCESS').toUpperCase();
      // High-risk guard: DELETION completion can ONLY happen through the dedicated /delete workflow
      if (reqType === 'DELETION' && nextStatus === 'completed') {
        return res.status(403).json({
          ok: false,
          message: 'DELETION requests cannot be completed via generic status updates. Use the high-risk deletion workflow.'
        });
      }

      const nowIso = new Date().toISOString();
      const history = Array.isArray(existing.processingHistory) ? [...existing.processingHistory] : [];
      const auditAction =
        nextStatus === 'processing'
          ? 'REQUEST_PROCESSING'
          : nextStatus === 'completed'
          ? 'REQUEST_COMPLETED'
          : nextStatus === 'rejected'
          ? reqType === 'DELETION'
            ? 'DELETION_REJECTED'
            : reqType === 'CORRECTION'
            ? 'CORRECTION_REJECTED'
            : 'REQUEST_REJECTED'
          : nextStatus === 'clarification_requested'
          ? 'CORRECTION_CLARIFICATION_REQUESTED'
          : 'REQUEST_PROCESSING';

      history.push({
        action: auditAction,
        status: nextStatus,
        adminId: verification.uid,
        adminEmail: verification.email,
        timestamp: nowIso,
        note: note || undefined,
        reason: reason || undefined
      });

      const updatePayload: Record<string, unknown> = {
        status: nextStatus,
        assignedAdmin: verification.email || verification.name || verification.uid,
        assignedAdminUid: verification.uid,
        updatedAt: nowIso,
        processingHistory: history
      };
      if (nextStatus === 'completed') updatePayload.completedAt = nowIso;
      if (nextStatus === 'rejected') updatePayload.rejectionReason = reason || note;
      if (nextStatus === 'clarification_requested') updatePayload.clarificationNote = note || reason;

      await writeDocWithAdminOrToken('dataRequests', requestId, updatePayload, bearerToken);

      await writePrivacyAuditLogServer(
        {
          requestId,
          userId: String(existing.userId || existing.uid || ''),
          adminId: verification.uid,
          adminEmail: verification.email,
          action: auditAction,
          reason: reason || note || `Status updated to ${nextStatus}`,
          metadata: { requestType: reqType, previousStatus: existing.status, newStatus: nextStatus }
        },
        bearerToken
      );

      return res.status(200).json({
        ok: true,
        status: nextStatus,
        message: `Request ${requestId} updated to "${nextStatus}".`
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to update request status.'
      });
    }
  });

  // 3. Process DPDP Correction Request (Approve / Reject / Request Clarification)
  app.post('/api/privacy/requests/:requestId/correction', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!hasServerPrivacyPermission(verification, 'privacy_process')) {
        return res.status(403).json({ ok: false, message: 'Insufficient privacy_process permission.' });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification);
      if (!verifiedSession) return;

      const requestId = String(req.params.requestId || '').trim();
      if (!requestId || !/^[a-zA-Z0-9_-]{1,128}$/.test(requestId)) {
        return res.status(400).json({ ok: false, message: 'Invalid requestId.' });
      }

      const decision = String(req.body?.decision || '').trim().toLowerCase();
      if (!['approve', 'reject', 'clarify'].includes(decision)) {
        return res.status(400).json({ ok: false, message: 'decision must be approve, reject, or clarify.' });
      }
      const reason = String(req.body?.reason || '').trim().slice(0, 500);
      if (!reason) {
        return res.status(400).json({ ok: false, message: 'A review reason / note is required for audit compliance.' });
      }

      const bearerToken = extractBearerToken(req);
      const existing = await readDocWithAdminOrToken('dataRequests', requestId, bearerToken);
      if (!existing) {
        return res.status(404).json({ ok: false, message: 'Correction request not found.' });
      }

      const targetUserId = String(existing.userId || existing.uid || '').trim();
      const nowIso = new Date().toISOString();
      const history = Array.isArray(existing.processingHistory) ? [...existing.processingHistory] : [];

      if (decision === 'approve') {
        const allowedCorrectionFields = new Set([
          'fullName',
          'freeFireName',
          'freeFireUid',
          'phone',
          'userName'
        ]);
        const fieldName = String(req.body?.correctionField || existing.correctionField || '').trim();
        const requestedVal = String(req.body?.requestedValue ?? existing.requestedValue ?? '').trim().slice(0, 120);

        if (fieldName && allowedCorrectionFields.has(fieldName) && requestedVal && targetUserId) {
          await writeDocWithAdminOrToken(
            'users',
            targetUserId,
            { [fieldName]: requestedVal, updatedAt: nowIso },
            bearerToken
          );
        }

        history.push({
          action: 'CORRECTION_APPROVED',
          status: 'completed',
          adminId: verification.uid,
          adminEmail: verification.email,
          timestamp: nowIso,
          reason
        });

        await writeDocWithAdminOrToken(
          'dataRequests',
          requestId,
          {
            status: 'completed',
            assignedAdmin: verification.email || verification.uid,
            assignedAdminUid: verification.uid,
            completedAt: nowIso,
            updatedAt: nowIso,
            processingHistory: history
          },
          bearerToken
        );

        await writePrivacyAuditLogServer(
          {
            requestId,
            userId: targetUserId,
            adminId: verification.uid,
            adminEmail: verification.email,
            action: 'CORRECTION_APPROVED',
            reason,
            metadata: { fieldCorrected: allowedCorrectionFields.has(fieldName) ? fieldName : 'manual_verified' }
          },
          bearerToken
        );

        return res.status(200).json({ ok: true, message: 'Correction approved, profile updated, and audit log recorded.' });
      }

      if (decision === 'reject') {
        history.push({
          action: 'CORRECTION_REJECTED',
          status: 'rejected',
          adminId: verification.uid,
          adminEmail: verification.email,
          timestamp: nowIso,
          reason
        });
        await writeDocWithAdminOrToken(
          'dataRequests',
          requestId,
          {
            status: 'rejected',
            rejectionReason: reason,
            assignedAdmin: verification.email || verification.uid,
            assignedAdminUid: verification.uid,
            updatedAt: nowIso,
            processingHistory: history
          },
          bearerToken
        );
        await writePrivacyAuditLogServer(
          {
            requestId,
            userId: targetUserId,
            adminId: verification.uid,
            adminEmail: verification.email,
            action: 'CORRECTION_REJECTED',
            reason
          },
          bearerToken
        );
        return res.status(200).json({ ok: true, message: 'Correction request rejected and logged.' });
      }

      // Request clarification
      history.push({
        action: 'CORRECTION_CLARIFICATION_REQUESTED',
        status: 'clarification_requested',
        adminId: verification.uid,
        adminEmail: verification.email,
        timestamp: nowIso,
        note: reason
      });
      await writeDocWithAdminOrToken(
        'dataRequests',
        requestId,
        {
          status: 'clarification_requested',
          clarificationNote: reason,
          assignedAdmin: verification.email || verification.uid,
          assignedAdminUid: verification.uid,
          updatedAt: nowIso,
          processingHistory: history
        },
        bearerToken
      );
      await writePrivacyAuditLogServer(
        {
          requestId,
          userId: targetUserId,
          adminId: verification.uid,
          adminEmail: verification.email,
          action: 'CORRECTION_CLARIFICATION_REQUESTED',
          reason
        },
        bearerToken
      );
      return res.status(200).json({ ok: true, message: 'Clarification requested and logged.' });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to process correction request.'
      });
    }
  });

  // 4. Trusted Backend User Data Export (ACCESS Request — scoped ONLY to targetUserId, zero secrets/admin notes)
  app.post('/api/privacy/export', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!hasServerPrivacyPermission(verification, 'privacy_export')) {
        return res.status(403).json({ ok: false, message: 'Insufficient privacy_export permission.' });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification);
      if (!verifiedSession) return;

      const requestId = String(req.body?.requestId || '').trim();
      const targetUserId = String(req.body?.userId || '').trim();
      const reason = String(req.body?.reason || 'DPDP Right to Access user data export').trim().slice(0, 500);

      if (!targetUserId || !/^[a-zA-Z0-9_-]{1,128}$/.test(targetUserId)) {
        return res.status(400).json({ ok: false, message: 'Valid target userId is required.' });
      }

      const bearerToken = extractBearerToken(req);

      // Verify request belongs to targetUserId when requestId is provided (prevents IDOR mismatch)
      let requestDoc: Record<string, any> | null = null;
      if (requestId) {
        requestDoc = await readDocWithAdminOrToken('dataRequests', requestId, bearerToken);
        if (requestDoc && String(requestDoc.userId || requestDoc.uid || '') !== targetUserId) {
          return res.status(400).json({
            ok: false,
            message: 'Request userId mismatch. Export aborted to prevent cross-user data leakage.'
          });
        }
      }

      const [
        userProfile,
        walletDoc,
        consentDoc,
        registrations,
        transactions,
        deposits,
        withdrawals,
        payments,
        supportTickets,
        userDataRequests
      ] = await Promise.all([
        readDocWithAdminOrToken('users', targetUserId, bearerToken),
        readDocWithAdminOrToken('wallets', targetUserId, bearerToken),
        readDocWithAdminOrToken('consents', targetUserId, bearerToken),
        queryCollectionByUserIdServer('registrations', targetUserId, bearerToken),
        queryCollectionByUserIdServer('transactions', targetUserId, bearerToken),
        queryCollectionByUserIdServer('deposits', targetUserId, bearerToken),
        queryCollectionByUserIdServer('withdrawals', targetUserId, bearerToken),
        queryCollectionByUserIdServer('paymentOrders', targetUserId, bearerToken),
        queryCollectionByUserIdServer('supportTickets', targetUserId, bearerToken),
        queryCollectionByUserIdServer('dataRequests', targetUserId, bearerToken)
      ]);

      // Strip all forbidden fields (passwords, private admin notes, fraud rules, service secrets, other users' data)
      const sanitizedTickets = supportTickets.map((t) => {
        const clean = sanitizeForUserExport(t) || {};
        if (Array.isArray(clean.replies)) {
          clean.replies = clean.replies.filter((r: any) => !r?.isInternal);
        }
        return clean;
      });

      const exportBundle = {
        schemaVersion: 'MOIN_BATTLE_DPDP_EXPORT_V1',
        exportedAt: new Date().toISOString(),
        requestId: requestId || null,
        grievanceContact: 'moinbattlehelp@gmail.com',
        dataSubjectUserId: targetUserId,
        notice:
          'This export contains personal data entitled to the user under DPDP. Passwords, internal admin notes, internal security/fraud rules, credentials, and other users data are strictly excluded.',
        profile: sanitizeForUserExport(userProfile),
        consentRecord: sanitizeForUserExport(consentDoc),
        walletSummary: walletDoc
          ? {
              userId: targetUserId,
              mainBalance: Number(walletDoc.mainBalance || 0),
              bonusBalance: Number(walletDoc.bonusBalance || 0),
              winningBalance: Number(walletDoc.winningBalance || 0),
              totalDeposits: Number(walletDoc.totalDeposits || 0),
              totalWithdrawals: Number(walletDoc.totalWithdrawals || 0),
              updatedAt: walletDoc.updatedAt || null
            }
          : null,
        tournamentRegistrations: registrations.map((r) => sanitizeForUserExport(r)),
        walletTransactions: transactions.map((t) => sanitizeForUserExport(t)),
        depositHistory: deposits.map((d) => sanitizeForUserExport(d)),
        withdrawalHistory: withdrawals.map((w) => sanitizeForUserExport(w)),
        paymentOrders: payments.map((p) => sanitizeForUserExport(p)),
        supportTickets: sanitizedTickets,
        privacyDataRequests: userDataRequests.map((dr) => ({
          requestId: dr.requestId || dr.id,
          requestType: dr.requestType || dr.type,
          status: dr.status,
          createdAt: dr.createdAt,
          updatedAt: dr.updatedAt,
          completedAt: dr.completedAt || null
        }))
      };

      const recordCounts = {
        profile: userProfile ? 1 : 0,
        consent: consentDoc ? 1 : 0,
        wallet: walletDoc ? 1 : 0,
        registrations: registrations.length,
        transactions: transactions.length,
        deposits: deposits.length,
        withdrawals: withdrawals.length,
        paymentOrders: payments.length,
        supportTickets: sanitizedTickets.length
      };

      // Purge expired temporary export entries
      const nowMs = Date.now();
      for (const [k, entry] of protectedPrivacyExports.entries()) {
        if (entry.expiresAtMs <= nowMs) protectedPrivacyExports.delete(k);
      }

      const exportToken = crypto.randomBytes(24).toString('hex');
      const ttlMs = 5 * 60 * 1000; // 5 minutes temporary protected download
      const expiresAtMs = nowMs + ttlMs;
      const filename = `moinbattle-dpdp-export-${targetUserId.slice(0, 12)}-${Date.now()}.json`;

      protectedPrivacyExports.set(exportToken, {
        token: exportToken,
        adminUid: verification.uid,
        requestId: requestId || 'DIRECT_EXPORT',
        targetUserId,
        filename,
        payloadJson: JSON.stringify(exportBundle, null, 2),
        expiresAtMs,
        downloadCount: 0
      });

      // Update request record with export timestamp & counts
      const nowIso = new Date().toISOString();
      if (requestId && requestDoc) {
        const history = Array.isArray(requestDoc.processingHistory) ? [...requestDoc.processingHistory] : [];
        history.push({
          action: 'DATA_EXPORTED',
          status: requestDoc.status === 'pending' ? 'processing' : requestDoc.status,
          adminId: verification.uid,
          adminEmail: verification.email,
          timestamp: nowIso,
          note: `Temporary protected export prepared (${Object.values(recordCounts).reduce((a, b) => a + b, 0)} records)`
        });
        await writeDocWithAdminOrToken(
          'dataRequests',
          requestId,
          {
            status: requestDoc.status === 'pending' ? 'processing' : requestDoc.status,
            assignedAdmin: verification.email || verification.uid,
            assignedAdminUid: verification.uid,
            exportGeneratedAt: nowIso,
            exportSummary: recordCounts,
            updatedAt: nowIso,
            processingHistory: history
          },
          bearerToken
        ).catch(() => {});
      }

      await writePrivacyAuditLogServer(
        {
          requestId: requestId || 'DIRECT_EXPORT',
          userId: targetUserId,
          adminId: verification.uid,
          adminEmail: verification.email,
          action: 'DATA_EXPORTED',
          reason,
          metadata: { recordCounts, expiresAt: new Date(expiresAtMs).toISOString() }
        },
        bearerToken
      );

      return res.status(200).json({
        ok: true,
        exportToken,
        expiresAt: new Date(expiresAtMs).toISOString(),
        downloadUrl: `/api/privacy/export/download/${exportToken}`,
        recordCounts,
        message: 'Secure user data export generated. Temporary protected download link valid for 5 minutes.'
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to generate user data export.'
      });
    }
  });

  // 5. Temporary Protected Download for Generated User Data Export (Admin-bound + TTL + privacy_export check)
  app.get('/api/privacy/export/download/:exportToken', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!hasServerPrivacyPermission(verification, 'privacy_export')) {
        return res.status(403).json({ ok: false, message: 'Insufficient privacy_export permission.' });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification);
      if (!verifiedSession) return;

      const tokenParam = String(req.params.exportToken || '').trim();
      const entry = protectedPrivacyExports.get(tokenParam);
      if (!entry) {
        return res.status(404).json({ ok: false, message: 'Export download token not found or already expired.' });
      }
      if (Date.now() > entry.expiresAtMs) {
        protectedPrivacyExports.delete(tokenParam);
        return res.status(410).json({ ok: false, message: 'Temporary export download link has expired. Generate a fresh export.' });
      }
      if (entry.adminUid !== verification.uid) {
        return res.status(403).json({
          ok: false,
          message: 'This temporary export link is bound to the administrator who generated it.'
        });
      }
      entry.downloadCount += 1;
      if (entry.downloadCount >= 3) {
        protectedPrivacyExports.delete(tokenParam);
      }

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${entry.filename}"`);
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.status(200).send(entry.payloadJson);
    } catch {
      return res.status(401).json({ ok: false, message: 'Authentication required to download privacy export.' });
    }
  });

  // 6. HIGH-RISK DPDP Account Deletion Workflow (Trusted Backend)
  app.post('/api/privacy/requests/:requestId/delete', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!hasServerPrivacyPermission(verification, 'privacy_delete')) {
        return res.status(403).json({
          ok: false,
          message: 'Forbidden: privacy_delete permission is strictly required for account deletion.'
        });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification);
      if (!verifiedSession) return;

      const requestId = String(req.params.requestId || '').trim();
      if (!requestId || !/^[a-zA-Z0-9_-]{1,128}$/.test(requestId)) {
        return res.status(400).json({ ok: false, message: 'Invalid requestId.' });
      }

      const {
        userId,
        confirmationPhrase,
        reason,
        acknowledgementAccepted,
        reAuthMethod,
        twoStepCode
      } = req.body || {};
      const targetUserId = String(userId || '').trim();
      const cleanReason = String(reason || '').trim().slice(0, 500);

      if (!targetUserId || !/^[a-zA-Z0-9_-]{1,128}$/.test(targetUserId)) {
        return res.status(400).json({ ok: false, message: 'Valid target userId is required.' });
      }
      if (ALLOWLISTED_SUPER_ADMIN_UIDS.has(targetUserId) || targetUserId === verification.uid) {
        return res.status(403).json({
          ok: false,
          message: 'Cannot execute DPDP deletion against your own session or a protected primary super admin UID.'
        });
      }
      if (acknowledgementAccepted !== true) {
        return res.status(400).json({
          ok: false,
          message: 'Retention and permanent deletion acknowledgement must be confirmed.'
        });
      }
      if (String(confirmationPhrase || '').trim() !== `DELETE ${targetUserId}`) {
        return res.status(400).json({
          ok: false,
          message: `Final confirmation phrase must match exactly: DELETE ${targetUserId}`
        });
      }

      const bearerToken = extractBearerToken(req);

      // Server-side re-authentication verification (zero hardcoded fallback codes):
      // Accepts either a fresh Firebase ID token auth_time (<= 10 min) OR timing-safe server 2-Step code verification
      const nowSec = Math.floor(Date.now() / 1000);
      const hasFreshAuthTime =
        typeof verification.authTime === 'number' && nowSec - verification.authTime <= 600;

      let verifiedTwoStepServer = false;
      const submittedCode = String(twoStepCode || '').trim();
      if (!hasFreshAuthTime && submittedCode.length > 0) {
        const { candidates } = await resolveAdminTwoStepCandidates(
          verification.uid,
          verification.isSuperAdmin,
          bearerToken
        );
        verifiedTwoStepServer = verifyTwoStepAgainstCandidates(submittedCode, candidates);
      }

      if (!hasFreshAuthTime && !verifiedTwoStepServer) {
        return res.status(403).json({
          ok: false,
          message:
            'Server re-authentication required: please re-authenticate with Google (within the last 10 minutes) or enter a valid Admin 2-Step Verification Code.'
        });
      }

      const existingReq = await readDocWithAdminOrToken('dataRequests', requestId, bearerToken);
      if (!existingReq) {
        return res.status(404).json({ ok: false, message: 'Deletion request not found.' });
      }
      if (String(existingReq.userId || existingReq.uid || '') !== targetUserId) {
        return res.status(400).json({ ok: false, message: 'Request userId does not match confirmation target.' });
      }
      if (String(existingReq.requestType || existingReq.type || '').toUpperCase() !== 'DELETION') {
        return res.status(400).json({ ok: false, message: 'Target request is not a DELETION request.' });
      }
      if (String(existingReq.status || '').toLowerCase() === 'completed') {
        return res.status(409).json({ ok: false, message: 'This deletion request has already been completed.' });
      }

      const nowIso = new Date().toISOString();

      // Log DELETION_APPROVED before executing erasure steps
      await writePrivacyAuditLogServer(
        {
          requestId,
          userId: targetUserId,
          adminId: verification.uid,
          adminEmail: verification.email,
          action: 'DELETION_APPROVED',
          reason: cleanReason || 'Verified DPDP account erasure request approved',
          metadata: {
            reAuthMethod: hasFreshAuthTime ? 'google_fresh_auth_time' : reAuthMethod || '2step_server_verified'
          }
        },
        bearerToken
      );

      // Step A: Disable account access & revoke sessions in Firebase Auth (when Admin SDK IAM is enabled)
      let authDisabled = false;
      let authStatusNote = 'Account marked deleted/blocked in Firestore.';
      try {
        await adminAuth.updateUser(targetUserId, { disabled: true });
        await adminAuth.revokeRefreshTokens(targetUserId);
        authDisabled = true;
        authStatusNote = 'Firebase Auth account disabled and refresh tokens revoked.';
      } catch {
        authStatusNote =
          'Firestore access disabled & personal profile erased. (Manual Firebase Console Auth disable may be required if Admin SDK IAM is not granted in this environment.)';
      }

      // Step B: Remove/anonymize eligible personal data (users/{uid}, profiles/{uid}, users/{uid}/fcmTokens)
      // Strictly preserves financial, fraud-prevention, legal, security & audit records per retention policy!
      const erasedCollections: string[] = [];
      const anonymizedProfileFields = {
        fullName: '[Deleted User]',
        userName: '[Deleted User]',
        email: `deleted_${targetUserId.slice(0, 8)}@erased.invalid`,
        phone: '',
        freeFireName: '[Removed]',
        freeFireUid: '',
        ffName: '[Removed]',
        ffUid: '',
        ign: '[Removed]',
        fcmToken: '',
        pushToken: '',
        deviceToken: '',
        accountStatus: 'blocked',
        dpdpErased: true,
        deletedAt: nowIso,
        deletedByRequestId: requestId,
        blockReason: 'Account erased under DPDP Deletion Request',
        updatedAt: nowIso
      };

      await writeDocWithAdminOrToken('users', targetUserId, anonymizedProfileFields, bearerToken);
      erasedCollections.push('users (personal profile fields anonymized & access disabled)');

      const existingProfileDoc = await readDocWithAdminOrToken('profiles', targetUserId, bearerToken);
      if (existingProfileDoc) {
        await writeDocWithAdminOrToken('profiles', targetUserId, anonymizedProfileFields, bearerToken).catch(() => {});
        erasedCollections.push('profiles (personal fields anonymized)');
      }

      // Clear FCM device tokens under users/{uid}/fcmTokens if Admin SDK has access
      try {
        const fcmDocs = await adminDb.collection('users').doc(targetUserId).collection('fcmTokens').get();
        if (!fcmDocs.empty) {
          const batch = adminDb.batch();
          fcmDocs.docs.forEach((d) => batch.delete(d.ref));
          await batch.commit();
          erasedCollections.push(`users/${targetUserId}/fcmTokens (${fcmDocs.size} device tokens removed)`);
        }
      } catch {
        // Non-fatal if Admin SDK lacks IAM
      }

      const retainedCategories = [
        'Payment Records (wallets, transactions, deposits, withdrawals, paymentOrders)',
        'Security & Audit Logs (auditLogs, privacyAuditLogs)',
        'Compliance Request Record (dataRequests)'
      ];

      const deletionSummary = {
        authDisabled,
        authStatusNote,
        erasedCollections,
        retainedCategories,
        processedAt: nowIso
      };

      const history = Array.isArray(existingReq.processingHistory) ? [...existingReq.processingHistory] : [];
      history.push({
        action: 'DELETION_COMPLETED',
        status: 'completed',
        adminId: verification.uid,
        adminEmail: verification.email,
        timestamp: nowIso,
        reason: cleanReason || 'DPDP deletion completed per retention policy'
      });

      await writeDocWithAdminOrToken(
        'dataRequests',
        requestId,
        {
          status: 'completed',
          assignedAdmin: verification.email || verification.uid,
          assignedAdminUid: verification.uid,
          completedAt: nowIso,
          updatedAt: nowIso,
          deletionSummary,
          processingHistory: history
        },
        bearerToken
      );

      await writePrivacyAuditLogServer(
        {
          requestId,
          userId: targetUserId,
          adminId: verification.uid,
          adminEmail: verification.email,
          action: 'DELETION_COMPLETED',
          reason: cleanReason || 'Eligible personal data removed; financial & security records retained per policy',
          metadata: {
            authDisabled,
            erasedCount: erasedCollections.length,
            retainedCount: retainedCategories.length
          }
        },
        bearerToken
      );

      return res.status(200).json({
        ok: true,
        message: 'DPDP account deletion workflow completed. Eligible personal data removed while required financial/security records were preserved.',
        deletionSummary
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to execute deletion workflow.'
      });
    }
  });

  // ============================================================================
  // PROMO CODE FETCHING, VALIDATION & ATOMIC IDEMPOTENT REDEMPTION API
  // Uses the exact same Firebase project (moinbattle) and (default) Firestore DB
  // ============================================================================

  const activePromoRedemptionLocks = new Set<string>();
  const processedPromoIdempotencyCache = new Map<string, Record<string, any>>();

  function normalizeServerPromoCode(rawCode: unknown): string {
    return String(rawCode ?? '')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '');
  }

  function parseServerPromoTimestampMs(val: unknown, isEndOfDayDateOnly: boolean = false): number | null {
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

  function resolveServerPromoEnabled(raw: Record<string, any>): boolean {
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

  function resolveServerPromoBalanceType(raw: Record<string, any>): 'bonus' | 'main' | 'winning' {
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

  function resolvePositiveNumberServer(...candidates: unknown[]): number {
    for (const c of candidates) {
      if (c !== undefined && c !== null && c !== '') {
        const n = Number(c);
        if (Number.isFinite(n) && n > 0) return n;
      }
    }
    return 0;
  }

  function normalizeServerPromoCodeDoc(docId: string, raw: Record<string, any> = {}) {
    // Derive canonical code from raw.code first so edits to `code` are never shadowed by stale `normalizedCode`
    const primaryCode = normalizeServerPromoCode(raw.code || raw.promoCode || raw.normalizedCode || docId);
    const altNormalized = normalizeServerPromoCode(raw.normalizedCode || primaryCode);
    const rewardAmount = resolvePositiveNumberServer(
      raw.rewardAmount,
      raw.amount,
      raw.reward,
      raw.value,
      raw.bonusAmount
    );
    const balanceType = resolveServerPromoBalanceType(raw);
    const rewardType = String(raw.rewardType || 'fixed_amount');

    const rawMaxUses = raw.maxRedemptions ?? raw.maxUses ?? raw.maxUsers ?? raw.usageLimit ?? raw.totalLimit;
    const maxRedemptions =
      rawMaxUses !== undefined && rawMaxUses !== null && rawMaxUses !== ''
        ? Math.max(0, Number(rawMaxUses) || 0)
        : 100;

    const redemptionCount = Math.max(
      0,
      Number(raw.redemptionCount ?? raw.usedCount ?? raw.totalUsed ?? 0) || 0
    );
    const maxUsesPerUser = Math.max(
      1,
      Number(raw.maxUsesPerUser ?? raw.perUserLimit ?? raw.userLimit ?? 1) || 1
    );
    const minimumDeposit = Math.max(
      0,
      Number(raw.minimumDeposit ?? raw.minRequirement ?? raw.minDeposit ?? 0) || 0
    );
    const enabled = resolveServerPromoEnabled(raw);

    const startRaw = raw.startAt ?? raw.startDate ?? null;
    const expiryRaw = raw.expiresAt ?? raw.expiryDate ?? null;
    const startMs = parseServerPromoTimestampMs(startRaw, false) ?? 0;
    const expiryMs = parseServerPromoTimestampMs(expiryRaw, true) ?? Infinity;

    const redeemedByList: string[] = [];
    for (const arrField of [raw.redeemedBy, raw.usedBy, raw.redeemedUsers, raw.claimedBy, raw.userIds]) {
      if (Array.isArray(arrField)) {
        for (const item of arrField) {
          const u = String(item || '').trim();
          if (u && !redeemedByList.includes(u)) redeemedByList.push(u);
        }
      }
    }

    return {
      id: docId,
      code: primaryCode,
      normalizedCode: primaryCode,
      legacyNormalizedCode: altNormalized,
      rewardType,
      rewardAmount,
      amount: rewardAmount,
      balanceType,
      maxRedemptions,
      maxUses: maxRedemptions,
      redemptionCount,
      usedCount: redemptionCount,
      maxUsesPerUser,
      perUserLimit: maxUsesPerUser,
      minimumDeposit,
      minRequirement: minimumDeposit,
      eligibility: raw.eligibility === 'new' ? 'new' : raw.eligibility === 'existing' ? 'existing' : 'all',
      startAt: startMs > 0 ? new Date(startMs).toISOString() : (String(raw.createdAt || new Date(0).toISOString())),
      startDate: startMs > 0 ? new Date(startMs).toISOString() : (String(raw.createdAt || new Date(0).toISOString())),
      expiresAt: Number.isFinite(expiryMs) ? new Date(expiryMs).toISOString() : '',
      expiryDate: Number.isFinite(expiryMs) ? new Date(expiryMs).toISOString() : '',
      startMs,
      expiryMs,
      enabled,
      active: enabled,
      isActive: enabled,
      status: enabled ? 'active' : 'disabled',
      description: String(raw.description || ''),
      redeemedBy: redeemedByList,
      rawDoc: raw
    };
  }

  async function listAllPromoCodeDocsServer(bearerToken?: string): Promise<Array<{ id: string; data: Record<string, any> }>> {
    // Prefer Firebase Admin SDK when credentials/ADC are configured on the server (no hardcoded passwords)
    try {
      const snap = await adminDb.collection('promoCodes').limit(300).get();
      if (snap && Array.isArray(snap.docs)) {
        return snap.docs.map((d) => ({ id: d.id, data: (d.data() || {}) as Record<string, any> }));
      }
    } catch {
      // Fallback to authenticated Firestore REST read using caller bearer token
    }

    const headers: Record<string, string> = { Accept: 'application/json' };
    if (bearerToken) {
      headers.Authorization = `Bearer ${bearerToken}`;
    }
    const resp = await fetch(`${FIRESTORE_REST_BASE_SERVER}/promoCodes?pageSize=300`, { headers });
    if (!resp.ok) {
      throw new Error(`Firestore promoCodes list failed with HTTP ${resp.status}`);
    }
    const json = await resp.json();
    const docs = Array.isArray(json.documents) ? json.documents : [];
    const results: Array<{ id: string; data: Record<string, any> }> = [];
    for (const d of docs) {
      if (!d?.name) continue;
      const id = String(d.name).split('/').pop() || '';
      const parsed = fromRestDocServer(d);
      if (id && parsed) {
        results.push({ id, data: parsed });
      }
    }
    return results;
  }

  async function findPromoCodeDocServer(
    rawInputCode: string,
    bearerToken?: string
  ): Promise<ReturnType<typeof normalizeServerPromoCodeDoc> | null> {
    const normalized = normalizeServerPromoCode(rawInputCode);
    if (!normalized) return null;

    // Fetch all documents from `promoCodes` in (default) database and match canonically
    // without assuming document ID equals promo code
    const allDocs = await listAllPromoCodeDocsServer(bearerToken);
    const matches: Array<ReturnType<typeof normalizeServerPromoCodeDoc>> = [];

    for (const item of allDocs) {
      const rawCodeNorm = normalizeServerPromoCode(item.data.code || item.data.promoCode);
      const rawNormalizedField = normalizeServerPromoCode(item.data.normalizedCode);
      const docIdNorm = normalizeServerPromoCode(item.id);

      if (
        rawCodeNorm === normalized ||
        rawNormalizedField === normalized ||
        docIdNorm === normalized
      ) {
        const mapped = normalizeServerPromoCodeDoc(item.id, item.data);
        matches.push(mapped);

        // Auto-heal stale normalizedCode in Firestore if `code` was updated but `normalizedCode` differed
        if (bearerToken && rawCodeNorm && rawNormalizedField !== rawCodeNorm) {
          void writeDocWithAdminOrToken(
            'promoCodes',
            item.id,
            {
              code: rawCodeNorm,
              normalizedCode: rawCodeNorm
            },
            bearerToken
          ).catch(() => {});
        }
      }
    }

    if (matches.length === 0) return null;

    // Prefer exact `code` match that is enabled & active
    matches.sort((a, b) => {
      const aExact = a.code === normalized ? 1 : 0;
      const bExact = b.code === normalized ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;
      const aEnabled = a.enabled ? 1 : 0;
      const bEnabled = b.enabled ? 1 : 0;
      return bEnabled - aEnabled;
    });

    return matches[0];
  }

  async function verifyAuthenticatedPromoCaller(req: any): Promise<{
    authenticated: boolean;
    uid: string;
    email: string;
    name: string;
    isAdmin: boolean;
    token: string;
  }> {
    const authHeader = String(req.headers?.authorization || '');
    const headerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const altToken = String(
      req.headers?.['x-firebase-token'] ||
        req.body?.idToken ||
        req.body?.firebaseIdToken ||
        req.body?.token ||
        ''
    ).trim();
    const token = headerToken || altToken;
    if (!token) {
      return { authenticated: false, uid: '', email: '', name: '', isAdmin: false, token: '' };
    }
    try {
      const decoded = await adminAuth.verifyIdToken(token);
      const uid = String(decoded.uid || '').trim();
      const email = String(decoded.email || '').trim().toLowerCase();
      const emailVerified = decoded.email_verified === true;
      const name = decoded.name || (email ? email.split('@')[0] : 'Player');
      const isAdminCaller = Boolean(getAuthorizedAdminEntry(uid, email, emailVerified));

      return {
        authenticated: true,
        uid,
        email,
        name,
        isAdmin: isAdminCaller,
        token
      };
    } catch {
      return { authenticated: false, uid: '', email: '', name: '', isAdmin: false, token: '' };
    }
  }

  async function getUserPromoPriorUsesServer(
    promo: ReturnType<typeof normalizeServerPromoCodeDoc>,
    targetUserId: string,
    bearerToken?: string
  ): Promise<number> {
    if (!targetUserId) return 0;
    const inRedeemedByArray = promo.redeemedBy.includes(targetUserId) ? 1 : 0;
    if (!bearerToken) {
      return inRedeemedByArray;
    }

    const baseRedemptionId = `redempt_${promo.id}_${targetUserId}`;
    const usageDocId = `${promo.id}_${targetUserId}`;

    const [baseRedemptionDoc, usageDoc, userRedemptions] = await Promise.all([
      readDocWithAdminOrToken('promoRedemptions', baseRedemptionId, bearerToken),
      readDocWithAdminOrToken('promoUserUsage', usageDocId, bearerToken),
      queryCollectionByUserIdServer('promoRedemptions', targetUserId, bearerToken)
    ]);

    let countFromBase = 0;
    if (baseRedemptionDoc && baseRedemptionDoc.status !== 'failed' && baseRedemptionDoc.status !== 'reversed') {
      countFromBase = Math.max(1, Number(baseRedemptionDoc.useNumber || baseRedemptionDoc.usedCount || 1));
    }

    let countFromUsage = 0;
    if (usageDoc) {
      countFromUsage = Math.max(0, Number(usageDoc.usedCount || usageDoc.redemptionCount || 0));
    }

    let countFromQuery = 0;
    for (const r of userRedemptions) {
      if (r.status === 'failed' || r.status === 'reversed') continue;
      const rPromoId = String(r.promoCodeId || r.codeId || '').trim();
      const rCode = normalizeServerPromoCode(r.code || r.promoCode);
      if (rPromoId === promo.id || (rCode && rCode === promo.code)) {
        countFromQuery += 1;
      }
    }

    return Math.max(countFromBase, countFromUsage, countFromQuery, inRedeemedByArray);
  }

  function validatePromoConstraintsServer(
    promo: ReturnType<typeof normalizeServerPromoCodeDoc>,
    priorUses: number,
    userTotalDeposits: number,
    nowMs: number
  ): { valid: true } | { valid: false; status: number; errorCode: string; message: string } {
    // 1. Check enabled/active status consistently
    if (!promo.enabled) {
      return {
        valid: false,
        status: 400,
        errorCode: 'PROMO_CODE_NOT_ACTIVE',
        message: 'Promo Code Not Active'
      };
    }

    // 2. Check start date (allow 60s clock-skew grace window for newly created codes)
    if (promo.startMs > 0 && nowMs + 60000 < promo.startMs) {
      return {
        valid: false,
        status: 400,
        errorCode: 'PROMO_CODE_NOT_ACTIVE',
        message: 'Promo Code Not Active'
      };
    }

    // 3. Check expiry date
    if (Number.isFinite(promo.expiryMs) && nowMs > promo.expiryMs) {
      return {
        valid: false,
        status: 400,
        errorCode: 'PROMO_CODE_EXPIRED',
        message: 'Promo Code Expired'
      };
    }

    // 4. Check per-user usage limit (Already Redeemed check before global usage limit so repeat clicks report Already Redeemed)
    if (priorUses >= promo.maxUsesPerUser) {
      return {
        valid: false,
        status: 409,
        errorCode: 'ALREADY_REDEEMED',
        message: 'Already Redeemed'
      };
    }

    // 5. Check maximum total usage limit
    if (promo.maxRedemptions > 0 && promo.redemptionCount >= promo.maxRedemptions) {
      return {
        valid: false,
        status: 400,
        errorCode: 'USAGE_LIMIT_REACHED',
        message: 'Usage Limit Reached'
      };
    }

    // 6. Check reward amount validity
    if (!promo.rewardAmount || promo.rewardAmount <= 0) {
      return {
        valid: false,
        status: 400,
        errorCode: 'PROMO_CODE_NOT_ACTIVE',
        message: 'Promo Code Not Active'
      };
    }

    // 7. Check minimum deposit requirement if configured
    if (promo.minimumDeposit > 0 && userTotalDeposits < promo.minimumDeposit) {
      return {
        valid: false,
        status: 400,
        errorCode: 'MINIMUM_DEPOSIT_REQUIRED',
        message: 'Minimum Deposit Required'
      };
    }

    return { valid: true };
  }

  // GET active promo codes from (default) Firestore database `promoCodes` collection
  const handleGetActivePromoCodes = async (req: any, res: any) => {
    try {
      const authHeader = String(req.headers?.authorization || '');
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
      const allDocs = await listAllPromoCodeDocsServer(bearerToken);
      const nowMs = Date.now();
      const codes = allDocs.map((item) => normalizeServerPromoCodeDoc(item.id, item.data));
      const activeCodes = codes.filter(
        (p) =>
          p.enabled &&
          (p.startMs <= 0 || nowMs + 60000 >= p.startMs) &&
          (!Number.isFinite(p.expiryMs) || nowMs <= p.expiryMs) &&
          (p.maxRedemptions <= 0 || p.redemptionCount < p.maxRedemptions)
      );
      return res.status(200).json({
        ok: true,
        projectId: firebaseConfig.projectId,
        databaseId: configuredDbId || '(default)',
        collection: 'promoCodes',
        totalCount: codes.length,
        activeCount: activeCodes.length,
        promoCodes: activeCodes
      });
    } catch (err) {
      return res.status(503).json({
        ok: false,
        errorCode: 'SERVER_TEMPORARILY_UNAVAILABLE',
        error: 'Server Temporarily Unavailable',
        message: 'Server Temporarily Unavailable',
        detail: err instanceof Error ? err.message : 'Unable to fetch promo codes.'
      });
    }
  };

  app.get('/api/promo-codes/active', handleGetActivePromoCodes);
  app.get('/api/promo/active', handleGetActivePromoCodes);
  app.get('/api/promocodes/active', handleGetActivePromoCodes);

  // POST validate promo code
  const handleValidatePromoCode = async (req: any, res: any) => {
    try {
      const caller = await verifyAuthenticatedPromoCaller(req);
      const rawCode = req.body?.code ?? req.body?.promoCode ?? '';
      const normalized = normalizeServerPromoCode(rawCode);
      if (!normalized || !/^[A-Z0-9_-]{3,40}$/.test(normalized)) {
        return res.status(404).json({
          ok: false,
          valid: false,
          errorCode: 'INVALID_PROMO_CODE',
          error: 'Invalid Promo Code',
          message: 'Invalid Promo Code'
        });
      }

      const requestedUserId = String(req.body?.userId || '').trim();
      const targetUserId = caller.authenticated
        ? caller.isAdmin && requestedUserId && requestedUserId !== '—'
          ? requestedUserId
          : caller.uid
        : requestedUserId;

      const promo = await findPromoCodeDocServer(normalized, caller.token || undefined);
      if (!promo) {
        return res.status(404).json({
          ok: false,
          valid: false,
          errorCode: 'INVALID_PROMO_CODE',
          error: 'Invalid Promo Code',
          message: 'Invalid Promo Code'
        });
      }

      const [priorUses, walletDoc] = await Promise.all([
        getUserPromoPriorUsesServer(promo, targetUserId, caller.token || undefined),
        caller.token && targetUserId
          ? readDocWithAdminOrToken('wallets', targetUserId, caller.token)
          : Promise.resolve(null)
      ]);

      const userTotalDeposits = walletDoc
        ? Math.max(0, Number(walletDoc?.totalDeposits || 0))
        : promo.minimumDeposit > 0 && !caller.token
        ? 0
        : 0;
      const validation = validatePromoConstraintsServer(promo, priorUses, userTotalDeposits, Date.now());

      if (!validation.valid) {
        return res.status(validation.status).json({
          ok: false,
          valid: false,
          errorCode: validation.errorCode,
          error: validation.message,
          message: validation.message,
          promoCode: promo.code
        });
      }

      return res.status(200).json({
        ok: true,
        valid: true,
        promoCodeId: promo.id,
        code: promo.code,
        normalizedCode: promo.normalizedCode,
        rewardAmount: promo.rewardAmount,
        amount: promo.rewardAmount,
        balanceType: promo.balanceType,
        rewardType: promo.rewardType,
        maxRedemptions: promo.maxRedemptions,
        redemptionCount: promo.redemptionCount,
        maxUsesPerUser: promo.maxUsesPerUser,
        minimumDeposit: promo.minimumDeposit,
        message: `Valid Promo Code! ₹${promo.rewardAmount} will be credited to your ${promo.balanceType} balance.`
      });
    } catch (err) {
      return res.status(503).json({
        ok: false,
        valid: false,
        errorCode: 'SERVER_TEMPORARILY_UNAVAILABLE',
        error: 'Server Temporarily Unavailable',
        message: 'Server Temporarily Unavailable',
        detail: err instanceof Error ? err.message : 'Unable to validate promo code.'
      });
    }
  };

  app.post('/api/promo-codes/validate', handleValidatePromoCode);
  app.post('/api/promo/validate', handleValidatePromoCode);
  app.post('/api/promocodes/validate', handleValidatePromoCode);

  // POST redeem promo code (Trusted server-side atomic & idempotent redemption)
  const handleRedeemPromoCode = async (req: any, res: any) => {
    let lockKey = '';
    try {
      const caller = await verifyAuthenticatedPromoCaller(req);
      if (!caller.authenticated) {
        return res.status(401).json({
          ok: false,
          success: false,
          errorCode: 'UNAUTHORIZED',
          error: 'Authentication required. Please sign in again.',
          message: 'Authentication required. Please sign in again.'
        });
      }

      const rawCode = req.body?.code ?? req.body?.promoCode ?? '';
      const normalized = normalizeServerPromoCode(rawCode);
      if (!normalized || !/^[A-Z0-9_-]{3,40}$/.test(normalized)) {
        return res.status(404).json({
          ok: false,
          success: false,
          errorCode: 'INVALID_PROMO_CODE',
          error: 'Invalid Promo Code',
          message: 'Invalid Promo Code'
        });
      }

      const requestedUserId = String(req.body?.userId || '').trim();
      const targetUserId =
        caller.isAdmin && requestedUserId && requestedUserId !== '—' ? requestedUserId : caller.uid;

      const idempotencyKey = String(req.body?.idempotencyKey || '').trim();
      if (idempotencyKey) {
        const cached = processedPromoIdempotencyCache.get(`${targetUserId}:${idempotencyKey}`);
        if (cached) {
          return res.status(200).json(cached);
        }
      }

      lockKey = `${normalized}:${targetUserId}`;
      if (activePromoRedemptionLocks.has(lockKey)) {
        return res.status(409).json({
          ok: false,
          success: false,
          errorCode: 'ALREADY_REDEEMED',
          error: 'Already Redeemed',
          message: 'Already Redeemed'
        });
      }
      activePromoRedemptionLocks.add(lockKey);

      const promo = await findPromoCodeDocServer(normalized, caller.token);
      if (!promo) {
        return res.status(404).json({
          ok: false,
          success: false,
          errorCode: 'INVALID_PROMO_CODE',
          error: 'Invalid Promo Code',
          message: 'Invalid Promo Code'
        });
      }

      const [priorUses, walletDoc, userDoc] = await Promise.all([
        getUserPromoPriorUsesServer(promo, targetUserId, caller.token),
        readDocWithAdminOrToken('wallets', targetUserId, caller.token),
        readDocWithAdminOrToken('users', targetUserId, caller.token)
      ]);

      const userTotalDeposits = Math.max(0, Number(walletDoc?.totalDeposits || 0));
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      const validation = validatePromoConstraintsServer(promo, priorUses, userTotalDeposits, nowMs);
      if (!validation.valid) {
        return res.status(validation.status).json({
          ok: false,
          success: false,
          errorCode: validation.errorCode,
          error: validation.message,
          message: validation.message
        });
      }

      const nextUserUses = priorUses + 1;
      const nextTotalUsed = promo.redemptionCount + 1;

      // Deterministic transaction & redemption IDs guarantee idempotency and prevent double credits
      const safePromoId = promo.id.replace(/[^a-zA-Z0-9_-]/g, '_');
      const safeUid = targetUserId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const deterministicTxnId = `txn_promo_${safePromoId}_${safeUid}_${nextUserUses}`;
      const redemptionDocId =
        nextUserUses === 1
          ? `redempt_${promo.id}_${targetUserId}`
          : `redempt_${promo.id}_${targetUserId}_${nextUserUses}`;
      const usageDocId = `${promo.id}_${targetUserId}`;

      // Double-check deterministic transaction doesn't already exist
      const existingTxnDoc = await readDocWithAdminOrToken('transactions', deterministicTxnId, caller.token);
      if (existingTxnDoc) {
        return res.status(409).json({
          ok: false,
          success: false,
          errorCode: 'ALREADY_REDEEMED',
          error: 'Already Redeemed',
          message: 'Already Redeemed'
        });
      }

      // Trusted server-side reward calculation (NEVER trusts client-supplied amount)
      const rewardAmount = promo.rewardAmount;
      const balanceType = promo.balanceType;
      const targetField =
        balanceType === 'main'
          ? 'mainBalance'
          : balanceType === 'winning'
          ? 'winningBalance'
          : 'bonusBalance';

      const currentWallet = walletDoc || {
        userId: targetUserId,
        mainBalance: 0,
        bonusBalance: 0,
        winningBalance: 0,
        totalDeposits: 0,
        totalWithdrawals: 0,
        updatedAt: nowIso
      };

      const prevBal = Math.max(0, Number(currentWallet[targetField] || 0));
      const newBal = prevBal + rewardAmount;

      const updatedWallet: Record<string, any> = {
        ...currentWallet,
        userId: targetUserId,
        mainBalance: Number(currentWallet.mainBalance || 0),
        bonusBalance: Number(currentWallet.bonusBalance || 0),
        winningBalance: Number(currentWallet.winningBalance || 0),
        totalDeposits: Number(currentWallet.totalDeposits || 0),
        totalWithdrawals: Number(currentWallet.totalWithdrawals || 0),
        [targetField]: newBal,
        updatedAt: nowIso
      };

      const resolvedUserName =
        String(req.body?.userName || userDoc?.fullName || userDoc?.userName || userDoc?.freeFireName || caller.name || '').trim();
      const resolvedEmail =
        String(req.body?.userEmail || userDoc?.email || caller.email || '').trim();
      const resolvedFfName =
        String(req.body?.freeFireName || userDoc?.freeFireName || userDoc?.ffName || '').trim();
      const resolvedFfUid =
        String(req.body?.freeFireUid || userDoc?.freeFireUid || userDoc?.ffUid || '').trim();

      const txnRecord: Record<string, any> = {
        id: deterministicTxnId,
        transactionId: deterministicTxnId,
        userId: targetUserId,
        userEmail: resolvedEmail,
        amount: rewardAmount,
        walletType: balanceType,
        transactionType: 'Promo Code Reward',
        type: 'promo_reward',
        source: 'promo_code',
        previousBalance: prevBal,
        newBalance: newBal,
        status: 'successful',
        reference: `Promo Code: ${promo.code}`,
        relatedId: promo.id,
        promoCode: promo.code,
        promoCodeId: promo.id,
        createdBy: 'promo_system',
        createdAt: nowIso,
        timestamp: nowIso
      };

      const redemptionRecord: Record<string, any> = {
        id: redemptionDocId,
        promoCodeId: promo.id,
        code: promo.code,
        userId: targetUserId,
        userName: resolvedUserName,
        userEmail: resolvedEmail,
        freeFireName: resolvedFfName,
        freeFireUid: resolvedFfUid,
        rewardAmount,
        amount: rewardAmount,
        balanceType,
        transactionId: deterministicTxnId,
        useNumber: nextUserUses,
        status: 'successful',
        redeemedAt: nowIso
      };

      const usageRecord: Record<string, any> = {
        id: usageDocId,
        promoCodeId: promo.id,
        code: promo.code,
        userId: targetUserId,
        usedCount: nextUserUses,
        redemptionCount: nextUserUses,
        lastRedeemedAt: nowIso,
        updatedAt: nowIso
      };

      const updatedRedeemedBy = promo.redeemedBy.includes(targetUserId)
        ? promo.redeemedBy
        : [...promo.redeemedBy, targetUserId];

      const promoUpdatePayload: Record<string, any> = {
        redemptionCount: nextTotalUsed,
        usedCount: nextTotalUsed,
        lastRedeemedAt: nowIso,
        lastRedeemedBy: targetUserId,
        redeemedBy: updatedRedeemedBy,
        usedBy: updatedRedeemedBy,
        updatedAt: nowIso
      };

      const notifId = `notif_promo_${safePromoId}_${safeUid}_${nextUserUses}`;
      const notifRecord: Record<string, any> = {
        id: notifId,
        userId: targetUserId,
        title: 'Promo Code Redeemed! 🎉',
        message: `Congratulations! ₹${rewardAmount} has been credited to your ${balanceType} balance via promo code ${promo.code}.`,
        type: 'promo_code_redeemed',
        amount: rewardAmount,
        promoCode: promo.code,
        createdAt: nowIso,
        isRead: false
      };

      // Execute core writes in parallel
      await Promise.all([
        writeDocWithAdminOrToken('promoRedemptions', redemptionDocId, redemptionRecord, caller.token),
        writeDocWithAdminOrToken('promoUserUsage', usageDocId, usageRecord, caller.token),
        writeDocWithAdminOrToken('wallets', targetUserId, updatedWallet, caller.token),
        writeDocWithAdminOrToken('transactions', deterministicTxnId, txnRecord, caller.token),
        writeDocWithAdminOrToken('promoCodes', promo.id, promoUpdatePayload, caller.token),
        writeDocWithAdminOrToken('notifications', notifId, notifRecord, caller.token)
      ]);

      // Background mirror syncs (users, walletTransactions, wallet_transactions)
      const bgTasks: Promise<unknown>[] = [
        writeDocWithAdminOrToken('walletTransactions', deterministicTxnId, txnRecord, caller.token).catch(() => {}),
        writeDocWithAdminOrToken('wallet_transactions', deterministicTxnId, txnRecord, caller.token).catch(() => {})
      ];
      if (userDoc) {
        const userUpdate: Record<string, any> = {
          [targetField]: newBal,
          updatedAt: nowIso
        };
        if (userDoc.walletBalance !== undefined) {
          userUpdate.walletBalance =
            Number(updatedWallet.mainBalance || 0) +
            Number(updatedWallet.bonusBalance || 0) +
            Number(updatedWallet.winningBalance || 0);
        }
        bgTasks.push(writeDocWithAdminOrToken('users', targetUserId, userUpdate, caller.token).catch(() => {}));
      }
      void Promise.all(bgTasks);

      const successPayload = {
        ok: true,
        success: true,
        promoCodeId: promo.id,
        code: promo.code,
        rewardAmount,
        balanceType,
        previousBalance: prevBal,
        newBalance: newBal,
        redemptionCount: nextTotalUsed,
        transactionId: deterministicTxnId,
        wallet: updatedWallet,
        message: `Promo code "${promo.code}" successfully redeemed! ₹${rewardAmount} credited to ${balanceType} balance.`
      };

      if (idempotencyKey) {
        processedPromoIdempotencyCache.set(`${targetUserId}:${idempotencyKey}`, successPayload);
      }

      return res.status(200).json(successPayload);
    } catch (err) {
      return res.status(503).json({
        ok: false,
        success: false,
        errorCode: 'SERVER_TEMPORARILY_UNAVAILABLE',
        error: 'Server Temporarily Unavailable',
        message: 'Server Temporarily Unavailable',
        detail: err instanceof Error ? err.message : 'Unable to redeem promo code.'
      });
    } finally {
      if (lockKey) {
        activePromoRedemptionLocks.delete(lockKey);
      }
    }
  };

  app.post('/api/promo-codes/redeem', handleRedeemPromoCode);
  app.post('/api/promo/redeem', handleRedeemPromoCode);
  app.post('/api/promocodes/redeem', handleRedeemPromoCode);

  // ----------------- SERVER-SIDE 15-MINUTE UPCOMING MATCH AUTOMATIC SCHEDULER -----------------
  interface ServerMatch15MinAlert {
    id: string;
    type: 'match_15min';
    title: string;
    message: string;
    tournamentId: string;
    tournamentName: string;
    scheduledStartTime: string;
    scheduledStartMs: number;
    read: boolean;
    createdAt: string;
    source: 'server_scheduler';
  }

  const triggeredMatch15MinAlerts = new Map<string, ServerMatch15MinAlert>();
  let lastMatchSchedulerRunIso = '';

  function parseTournamentStartIstMs(raw: Record<string, any>): { startMs: number | null; displayIst: string } {
    const matchDate = String(raw.matchDate || '').trim();
    const matchTime = String(raw.matchTime || '').trim();

    if (matchDate && /^\d{4}-\d{2}-\d{2}$/.test(matchDate) && matchTime) {
      // Support both 24h ("19:30") and 12h ("07:30 PM") IST match times
      const m12 = matchTime.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)$/i);
      let hh = 0;
      let mm = 0;
      if (m12) {
        hh = parseInt(m12[1], 10);
        mm = parseInt(m12[2], 10);
        const meridiem = m12[4].toUpperCase();
        if (meridiem === 'PM' && hh < 12) hh += 12;
        if (meridiem === 'AM' && hh === 12) hh = 0;
      } else {
        const m24 = matchTime.match(/^(\d{1,2}):(\d{2})/);
        if (!m24) return { startMs: null, displayIst: '' };
        hh = parseInt(m24[1], 10);
        mm = parseInt(m24[2], 10);
      }
      if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
        const hhStr = String(hh).padStart(2, '0');
        const mmStr = String(mm).padStart(2, '0');
        const isoWithIstOffset = `${matchDate}T${hhStr}:${mmStr}:00+05:30`;
        const parsedMs = Date.parse(isoWithIstOffset);
        if (!Number.isNaN(parsedMs)) {
          const displayIst = new Date(parsedMs).toLocaleString('en-IN', {
            timeZone: 'Asia/Kolkata',
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true
          }) + ' IST';
          return { startMs: parsedMs, displayIst };
        }
      }
    }

    const fallbackRaw = raw.startTime || raw.scheduledAt || raw.matchStartTime;
    if (fallbackRaw) {
      const ms = typeof fallbackRaw === 'number' ? (fallbackRaw < 1e12 ? fallbackRaw * 1000 : fallbackRaw) : Date.parse(String(fallbackRaw));
      if (!Number.isNaN(ms) && ms > 0) {
        const displayIst = new Date(ms).toLocaleString('en-IN', {
          timeZone: 'Asia/Kolkata',
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: true
        }) + ' IST';
        return { startMs: ms, displayIst };
      }
    }
    return { startMs: null, displayIst: '' };
  }

  let cachedSchedulerTournaments: Array<{ id: string; data: Record<string, any> }> = [];
  let cachedSchedulerTournamentsAt = 0;
  const SCHEDULER_TOURNAMENT_CACHE_TTL_MS = 5 * 60 * 1000;

  async function loadTournamentsForScheduler(forceRefresh = false): Promise<Array<{ id: string; data: Record<string, any> }>> {
    const now = Date.now();
    if (!forceRefresh && cachedSchedulerTournaments.length > 0 && now - cachedSchedulerTournamentsAt < SCHEDULER_TOURNAMENT_CACHE_TTL_MS) {
      return cachedSchedulerTournaments;
    }

    if (!adminSdkServerDisabled) {
      try {
        const snap = await adminDb.collection('tournaments').limit(100).get();
        cachedSchedulerTournaments = snap.docs.map((d) => ({ id: d.id, data: d.data() || {} }));
        cachedSchedulerTournamentsAt = now;
        return cachedSchedulerTournaments;
      } catch {
        adminSdkServerDisabled = true;
      }
    }
    // Public Firestore REST fallback (tournaments collection is public read)
    try {
      const resp = await fetch(`${FIRESTORE_REST_BASE_SERVER}/tournaments?pageSize=100`, {
        headers: { Accept: 'application/json' }
      });
      if (!resp.ok) return cachedSchedulerTournaments;
      const json = await resp.json();
      const docs = Array.isArray(json?.documents) ? json.documents : [];
      cachedSchedulerTournaments = docs
        .map((d: any) => {
          const id = String(d?.name || '').split('/').pop() || '';
          const parsed = fromRestDocServer(d) || {};
          return { id, data: parsed };
        })
        .filter((x: { id: string }) => Boolean(x.id));
      cachedSchedulerTournamentsAt = now;
      return cachedSchedulerTournaments;
    } catch {
      return cachedSchedulerTournaments;
    }
  }

  async function runUpcomingMatch15MinScheduler(): Promise<ServerMatch15MinAlert[]> {
    const nowMs = Date.now();
    lastMatchSchedulerRunIso = new Date(nowMs).toISOString();
    const docs = await loadTournamentsForScheduler();

    for (const { id, data } of docs) {
      if (data.isDeleted === true) continue;
      const statusNorm = String(data.tournamentStatus || data.status || 'upcoming').toLowerCase().trim();
      // Skip cancelled, completed, finished, draft, or already live matches
      if (
        statusNorm.includes('cancel') ||
        statusNorm.includes('complet') ||
        statusNorm.includes('finish') ||
        statusNorm.includes('end') ||
        statusNorm === 'draft' ||
        statusNorm === 'live' ||
        statusNorm === 'ongoing' ||
        statusNorm === 'started'
      ) {
        continue;
      }

      const { startMs, displayIst } = parseTournamentStartIstMs(data);
      if (!startMs) continue;

      const remainingMs = startMs - nowMs;
      // Trigger once when tournament enters the 15-minute window (0 < remaining <= 15.5 min)
      if (remainingMs > 0 && remainingMs <= 15.5 * 60 * 1000) {
        const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '_');
        const alertId = `admin_match_15m_${safeId}`;
        if (!triggeredMatch15MinAlerts.has(alertId)) {
          const tournamentName = String(data.tournamentName || data.name || data.title || `Match #${id}`).trim();
          const minsLeft = Math.max(1, Math.ceil(remainingMs / 60_000));
          const alert: ServerMatch15MinAlert = {
            id: alertId,
            type: 'match_15min',
            title: 'MATCH STARTING IN 15 MINUTES!',
            message: `${tournamentName} (ID: ${id}) starts at ${displayIst} (${minsLeft} min remaining). Release Room ID & Password now.`,
            tournamentId: id,
            tournamentName,
            scheduledStartTime: displayIst,
            scheduledStartMs: startMs,
            read: false,
            createdAt: new Date(nowMs).toISOString(),
            source: 'server_scheduler'
          };
          triggeredMatch15MinAlerts.set(alertId, alert);

          // Persist to Firestore adminNotifications/{alertId} if Admin SDK IAM is enabled (create-only for once-per-tournament guarantee)
          if (!adminSdkServerDisabled) {
            adminDb
              .collection('adminNotifications')
              .doc(alertId)
              .create(alert)
              .catch(() => {
                // Already exists or IAM unavailable — deterministic client sync handles persistence cleanly
              });
          }
          console.log(`[MOIN BATTLE 15-Min Scheduler] Triggered alert for "${tournamentName}" (${id}) starting at ${displayIst}`);
        }
      }
    }

    // Prune alerts for matches that started more than 4 hours ago from in-memory map
    for (const [k, a] of triggeredMatch15MinAlerts.entries()) {
      if (nowMs - a.scheduledStartMs > 4 * 60 * 60 * 1000) {
        triggeredMatch15MinAlerts.delete(k);
      }
    }

    return Array.from(triggeredMatch15MinAlerts.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  app.get('/api/admin/match-alerts', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(403).json({ status: 'FORBIDDEN', message: 'Unauthorized admin request.' });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification);
      if (!verifiedSession) return;

      const alerts = await runUpcomingMatch15MinScheduler();
      return res.status(200).json({
        status: 'SUCCESS',
        alerts,
        unreadCount: alerts.filter((a) => !a.read).length,
        lastCheckedAt: lastMatchSchedulerRunIso
      });
    } catch (err) {
      return res.status(500).json({
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to fetch match alerts.'
      });
    }
  });

  app.post('/api/admin/match-alerts/:alertId/read', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(403).json({ status: 'FORBIDDEN', message: 'Unauthorized admin request.' });
      }
      const verifiedSession = requireVerifiedTwoStepSession(req, res, verification);
      if (!verifiedSession) return;
      const alertId = String(req.params?.alertId || '').trim();
      if (!alertId) {
        return res.status(400).json({ status: 'ERROR', message: 'Alert ID is required.' });
      }
      const existing = triggeredMatch15MinAlerts.get(alertId);
      if (existing) {
        existing.read = true;
        triggeredMatch15MinAlerts.set(alertId, existing);
      }
      const callerToken = extractBearerToken(req);
      await writeDocWithAdminOrToken(
        'adminNotifications',
        alertId,
        {
          read: true,
          readAt: new Date().toISOString(),
          readBy: verification.email || verification.uid
        },
        callerToken
      ).catch(() => {});
      return res.status(200).json({ status: 'SUCCESS', alertId, read: true });
    } catch (err) {
      return res.status(500).json({
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to mark alert read.'
      });
    }
  });

  // Fast health endpoint for server readiness checks
  app.get('/api/health', (_req, res) => {
    return res.status(200).json({
      ok: true,
      status: 'healthy',
      service: 'moin-battle-admin-api',
      port: PORT,
      ...getAdminRuntimeDiagnostics()
    });
  });

  // ----------------- VITE FRONTEND SPA INTEGRATION -----------------
  if (mountFrontend) {
    if (process.env.NODE_ENV === 'production') {
      // In production, serve built frontend assets from dist
      const distPath = path.resolve(__dirname, 'dist');
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.resolve(distPath, 'index.html'));
      });
    } else {
      // Initialize Vite in background while opening port 3000 immediately so dev server readiness checks never time out
      let viteMiddlewareHandler: express.RequestHandler | null = null;
      const viteReadyPromise = import('vite')
        .then(({ createServer: createViteServer }) =>
          createViteServer({
            server: { middlewareMode: true },
            appType: 'spa',
          })
        )
        .then((vite) => {
          viteMiddlewareHandler = vite.middlewares;
          return vite;
        })
        .catch((err) => {
          console.error('[MOIN BATTLE] Vite dev middleware initialization failed:', err);
          throw err;
        });

      app.use(async (req, res, next) => {
        if (viteMiddlewareHandler) {
          return viteMiddlewareHandler(req, res, next);
        }
        try {
          const vite = await viteReadyPromise;
          return vite.middlewares(req, res, next);
        } catch (err) {
          return next(err);
        }
      });
    }
  } else {
    app.use('/api', (_req, res) => {
      return res.status(404).json({
        ok: false,
        errorCode: 'API_ROUTE_NOT_FOUND',
        message: 'API endpoint not found.'
      });
    });
  }

  return { app, PORT, runUpcomingMatch15MinScheduler };
}

async function startServer() {
  const { app, PORT, runUpcomingMatch15MinScheduler } = await createExpressApp({ mountFrontend: true });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[MOIN BATTLE] Server started on http://0.0.0.0:${PORT}`);
    console.log(`[MOIN BATTLE] Manual UPI Payment API active on /api/payments/manual-upi/config & /api/deposits/:depositId/(approve|reject)`);
    console.log(`[MOIN BATTLE] Atomic Withdrawal Status API active on POST /api/withdrawals/:withdrawalId/status`);
    console.log(`[MOIN BATTLE] 15-Min Upcoming Match Background Scheduler active (30s interval)`);
    console.log(`[MOIN BATTLE] FCM Push Endpoint listening on POST /api/notifications/send-fcm`);

    // Defer initial background scheduler slightly so startup HTTP checks get full priority
    const initialSchedulerTimer = setTimeout(() => {
      void runUpcomingMatch15MinScheduler().catch(() => {});
    }, 5000);
    if (typeof initialSchedulerTimer.unref === 'function') {
      initialSchedulerTimer.unref();
    }
    const matchSchedulerInterval = setInterval(() => {
      void runUpcomingMatch15MinScheduler().catch(() => {});
    }, 5 * 60 * 1000);
    if (typeof matchSchedulerInterval.unref === 'function') {
      matchSchedulerInterval.unref();
    }
  });
}

const isServerlessRuntime = Boolean(
  process.env.VERCEL ||
  process.env.NOW_REGION ||
  process.env.AWS_LAMBDA_FUNCTION_NAME
);

if (!isServerlessRuntime) {
  startServer().catch((err) => {
    console.error('[MOIN BATTLE] Failed to start server:', err);
    process.exit(1);
  });
}
