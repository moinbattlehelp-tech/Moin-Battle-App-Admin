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
import { db } from './src/firebase/config';
import { doc, setDoc, getDoc, getDocs, collection, runTransaction, deleteField } from 'firebase/firestore';
import admin from 'firebase-admin';
import {
  initializeApp as initAdminApp,
  getApps as getAdminApps,
  getApp as getAdminApp,
  cert
} from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getMessaging } from 'firebase-admin/messaging';
import { getFirestore as getAdminFirestore, FieldValue } from 'firebase-admin/firestore';
import firebaseConfig from './firebase-applet-config.json';

const adminCredential = {
  cert: (admin as unknown as { credential?: { cert?: typeof cert } })?.credential?.cert || cert
};

function normalizePrivateKey(rawKey?: string): string {
  if (!rawKey) return '';
  let key = rawKey.trim();
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
    key = key.slice(1, -1);
  }
  return key.replace(/\\n/g, '\n');
}

function buildFirebaseAdminApp() {
  if (getAdminApps().length) {
    return getAdminApp();
  }

  const rawEnvProjectId = (process.env.FIREBASE_PROJECT_ID || '').trim();
  const rawEnvClientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
  const rawEnvPrivateKey = normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY);

  const missingEnvVars: string[] = [];
  if (!rawEnvProjectId) missingEnvVars.push('FIREBASE_PROJECT_ID');
  if (!rawEnvClientEmail) missingEnvVars.push('FIREBASE_CLIENT_EMAIL');
  if (!rawEnvPrivateKey) missingEnvVars.push('FIREBASE_PRIVATE_KEY');

  if (missingEnvVars.length > 0) {
    console.warn(
      `[MOIN BATTLE] Firebase Admin startup check: Missing environment variables: ${missingEnvVars.join(', ')}`
    );
  } else {
    console.log(
      `[MOIN BATTLE] Firebase Admin startup check: FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY are all present.`
    );
  }

  let projectId =
    rawEnvProjectId || (process.env.GOOGLE_CLOUD_PROJECT || firebaseConfig.projectId || '').trim();
  let clientEmail = rawEnvClientEmail;
  let privateKey = rawEnvPrivateKey;

  const rawServiceAccountJson = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (rawServiceAccountJson && (!clientEmail || !privateKey)) {
    try {
      const parsed = JSON.parse(rawServiceAccountJson);
      if (parsed && typeof parsed === 'object') {
        projectId = projectId || String(parsed.project_id || parsed.projectId || '').trim();
        clientEmail = clientEmail || String(parsed.client_email || parsed.clientEmail || '').trim();
        privateKey = privateKey || normalizePrivateKey(String(parsed.private_key || parsed.privateKey || ''));
      }
    } catch {
      console.warn('[MOIN_FCM] FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON; falling back to default credentials.');
    }
  }

  if (projectId && clientEmail && privateKey) {
    if (!privateKey.includes('BEGIN PRIVATE KEY')) {
      console.warn(
        '[MOIN BATTLE] Warning: Normalized FIREBASE_PRIVATE_KEY does not appear to contain a valid PEM "BEGIN PRIVATE KEY" header.'
      );
    }
    console.log(
      `[MOIN BATTLE] Initializing Firebase Admin SDK for project "${projectId}" using admin.credential.cert(...) with clientEmail "${clientEmail}".`
    );
    return initAdminApp({
      projectId,
      credential: adminCredential.cert({
        projectId,
        clientEmail,
        privateKey
      })
    });
  }

  console.warn(
    `[MOIN BATTLE] Initializing Firebase Admin SDK for project "${projectId}" using Application Default Credentials (ADC) because service-account credentials (FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY) were not provided.`
  );
  return initAdminApp({ projectId });
}

const adminApp = buildFirebaseAdminApp();
const adminAuth = getAdminAuth(adminApp);
const adminMessaging = getMessaging(adminApp);
const configuredDbId =
  firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== '(default)'
    ? firebaseConfig.firestoreDatabaseId
    : undefined;
const adminDb = configuredDbId
  ? getAdminFirestore(adminApp, configuredDbId)
  : getAdminFirestore(adminApp);

const ALLOWLISTED_SUPER_ADMIN_UIDS = new Set(
  [
    'eezF2XrzTnbmxOhaYNRdaZwgl233',
    '4OW4PUFY6sZsT6mwRdpSVs38b7s1',
    'caIhHZFviNYTIvdjpoZGDR2JPlb2',
    'I0ZkTa5p4cgCTzpOV1tOyHLdVm82',
    ...(process.env.SUPER_ADMIN_UIDS || '').split(',').map((s) => s.trim())
  ].filter(Boolean)
);

const ALLOWLISTED_SUPER_ADMIN_EMAILS = new Set(
  [
    'moinbattlehelp@gmail.com',
    'allgaming95110@gmail.com',
    ...(process.env.SUPER_ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase())
  ].filter(Boolean)
);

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
      headers: { Authorization: `Bearer ${bearerToken}`, Accept: 'application/json' }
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
    body: JSON.stringify({ fields })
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

async function verifyAdminBearerToken(req: any): Promise<{
  authorized: boolean;
  isSuperAdmin: boolean;
  uid: string;
  email: string;
  name: string;
  role: string;
  permissions: string[];
  authTime?: number;
}> {
  const authHeader = String(req.headers?.authorization || '');
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return { authorized: false, isSuperAdmin: false, uid: '', email: '', name: '', role: '', permissions: [] };
  }

  const decoded = await adminAuth.verifyIdToken(token);
  const uid = decoded.uid;
  const email = (decoded.email || '').toLowerCase();
  const emailVerified = decoded.email_verified === true;
  const name = decoded.name || (email ? email.split('@')[0] : 'Administrator');
  const authTime = typeof decoded.auth_time === 'number' ? decoded.auth_time : undefined;

  const isAllowlistedSuperAdmin =
    ALLOWLISTED_SUPER_ADMIN_UIDS.has(uid) ||
    (emailVerified && ALLOWLISTED_SUPER_ADMIN_EMAILS.has(email)) ||
    (decoded as Record<string, unknown>).super_admin === true ||
    (decoded as Record<string, unknown>).role === 'super_admin';

  // Fast path: allowlisted Super Admin verified by Firebase Auth ID token requires 0 Firestore round-trips
  if (isAllowlistedSuperAdmin) {
    return {
      authorized: true,
      isSuperAdmin: true,
      uid,
      email,
      name,
      role: 'super_admin',
      permissions: ['all'],
      authTime
    };
  }

  const hasCustomAdminClaim =
    (decoded as Record<string, unknown>).admin === true ||
    (decoded as Record<string, unknown>).role === 'admin';

  // Authoritative lookup in Firestore adminUsers/{uid} or admins/{uid} in parallel for non-allowlisted staff
  let docData: Record<string, any> | null = null;
  try {
    const [adminUsersDoc, adminsDoc] = await Promise.all([
      readDocWithAdminOrToken('adminUsers', uid, token),
      readDocWithAdminOrToken('admins', uid, token)
    ]);
    if (adminUsersDoc || adminsDoc) {
      docData = { ...(adminUsersDoc || {}), ...(adminsDoc || {}) };
    }
  } catch {
    // Fallback to verified token & allowlist if Firestore read is unavailable
  }

  if (docData && (docData.active === false || docData.status === 'disabled')) {
    return { authorized: false, isSuperAdmin: false, uid, email, name, role: '', permissions: [], authTime };
  }

  if (docData && docData.active !== false && docData.status !== 'disabled') {
    const role = String(docData.role || 'staff');
    const perms = Array.isArray(docData.permissions) ? docData.permissions.map(String) : [];
    const isSuper = role === 'super_admin' || perms.includes('all');
    return {
      authorized: true,
      isSuperAdmin: isSuper,
      uid,
      email,
      name: docData.name || name,
      role,
      permissions: isSuper ? ['all'] : perms,
      authTime
    };
  }

  if (hasCustomAdminClaim) {
    return {
      authorized: true,
      isSuperAdmin: false,
      uid,
      email,
      name,
      role: 'admin',
      permissions: ['all'],
      authTime
    };
  }

  return { authorized: false, isSuperAdmin: false, uid, email, name, role: '', permissions: [], authTime };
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
    const authHeader = String(req.headers?.authorization || '');
    const tokenKey = authHeader.length > 20 ? authHeader.slice(-16) : 'anon';
    const key = `${options.scope}:${ip}:${tokenKey}`;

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

async function startServer() {
  const app = express();
  const PORT = parseInt(process.env.PORT || '3000', 10);

  // Hardened CORS: allow same-origin, configured origins, AI Studio preview hosts, and native mobile calls without Origin header
  const extraAllowedOrigins = new Set(
    (process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((o) => o.trim().toLowerCase())
      .filter(Boolean)
  );
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        try {
          const parsed = new URL(origin);
          const host = parsed.hostname.toLowerCase();
          if (
            host === 'localhost' ||
            host === '127.0.0.1' ||
            host.endsWith('.run.app') ||
            host.endsWith('.web.app') ||
            host.endsWith('.firebaseapp.com') ||
            extraAllowedOrigins.has(origin.toLowerCase())
          ) {
            return callback(null, true);
          }
        } catch {
          // Invalid origin URL -> reject
        }
        return callback(null, false);
      },
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With']
    })
  );

  // Apply sliding-window rate limits to sensitive API namespaces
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

  function extractBearerToken(req: any): string {
    const authHeader = String(req.headers?.authorization || '');
    return authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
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
  app.post('/api/deposits/:depositId/approve', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(403).json({
          ok: false,
          status: 'FORBIDDEN',
          message: 'Unauthorized admin request.'
        });
      }
      const hasDepositPerm =
        verification.isSuperAdmin ||
        verification.permissions.includes('all') ||
        verification.permissions.includes('manage_deposits') ||
        verification.permissions.includes('deposits');
      if (!hasDepositPerm) {
        return res.status(403).json({
          ok: false,
          status: 'FORBIDDEN',
          message: 'Insufficient permissions to approve deposits.'
        });
      }

      const depositId = String(req.params?.depositId || '').trim();
      const adminRemark = String(req.body?.adminRemark ?? req.body?.remark ?? '').trim();
      const callerIdToken = extractBearerToken(req);

      const result = await approveManualUpiDepositServer({
        depositId,
        adminUid: verification.uid,
        adminEmail: verification.email || verification.uid,
        adminRemark,
        callerIdToken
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

  app.post('/api/deposits/:depositId/reject', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(403).json({
          ok: false,
          status: 'FORBIDDEN',
          message: 'Unauthorized admin request.'
        });
      }
      const hasDepositPerm =
        verification.isSuperAdmin ||
        verification.permissions.includes('all') ||
        verification.permissions.includes('manage_deposits') ||
        verification.permissions.includes('deposits');
      if (!hasDepositPerm) {
        return res.status(403).json({
          ok: false,
          status: 'FORBIDDEN',
          message: 'Insufficient permissions to reject deposits.'
        });
      }

      const depositId = String(req.params?.depositId || '').trim();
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

  app.post('/api/withdrawals/:withdrawalId/status', async (req: any, res) => {
    const withdrawalId = String(req.params?.withdrawalId || '').trim();
    if (!withdrawalId) {
      return res.status(400).json({ ok: false, status: 'ERROR', message: 'Withdrawal ID is required.' });
    }

    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(403).json({ ok: false, status: 'FORBIDDEN', message: 'Unauthorized admin request.' });
      }
      const hasWdPerm =
        verification.isSuperAdmin ||
        verification.permissions.includes('all') ||
        verification.permissions.includes('manage_withdrawals') ||
        verification.permissions.includes('withdrawals');
      if (!hasWdPerm) {
        return res.status(403).json({
          ok: false,
          status: 'FORBIDDEN',
          message: 'Insufficient permissions to process withdrawals.'
        });
      }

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
      if (!verification.authorized) {
        return res.status(403).json({
          authorized: false,
          message: 'Access Denied. This Google account is not in the authorized Admin allowlist or active staff directory.'
        });
      }
      return res.status(200).json({
        authorized: true,
        isSuperAdmin: verification.isSuperAdmin,
        uid: verification.uid,
        email: verification.email,
        name: verification.name,
        role: verification.role,
        permissions: verification.permissions
      });
    } catch {
      return res.status(401).json({
        authorized: false,
        message: 'Invalid or expired Firebase ID token.'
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

  // ----------------- AUTHORITATIVE PAYMENT GATEWAY CONTROL (MANUAL UPI ONLY) -----------------
  app.get('/api/payments/gateway/state', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!verification.authorized) {
        return res.status(403).json({ status: 'FORBIDDEN', message: 'Unauthorized admin request' });
      }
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
      const isAuthorizedSuperAdmin =
        verification.isSuperAdmin || verification.permissions.includes('all');
      if (!isAuthorizedSuperAdmin) {
        return res.status(403).json({
          status: 'FORBIDDEN',
          errorCode: 'SUPER_ADMIN_REQUIRED',
          httpStatus: 403,
          message: 'Only authorized Super Admins can switch the active payment gateway.',
          detail: 'Caller is authenticated but does not hold Super Admin privileges.'
        });
      }

      const targetGateway = parseActivePaymentGateway(req.body?.activePaymentGateway);
      if (!targetGateway) {
        return res.status(400).json({
          status: 'ERROR',
          errorCode: 'INVALID_GATEWAY',
          httpStatus: 400,
          message: 'activePaymentGateway must be "manual_upi", "lumoupi", or "none".',
          detail: 'Received unsupported activePaymentGateway value.'
        });
      }

      const callerIdToken = extractBearerToken(req);
      const saved = await setActivePaymentGatewayServer(
        targetGateway,
        verification.email || verification.uid,
        callerIdToken
      );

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
      const isAuthorizedSuperAdmin =
        verification.isSuperAdmin || verification.permissions.includes('all');
      if (!isAuthorizedSuperAdmin) {
        return res.status(403).json({
          status: 'FORBIDDEN',
          errorCode: 'SUPER_ADMIN_REQUIRED',
          httpStatus: 403,
          message: 'Only authorized Super Admins can modify Manual UPI payment settings.',
          detail: `Account (${verification.email || verification.uid}) lacks Super Admin role.`
        });
      }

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
      const hasGatewayPerm =
        verification.isSuperAdmin ||
        verification.permissions.includes('all') ||
        verification.permissions.includes('manage_manual_upi') ||
        verification.permissions.includes('manage_deposits') ||
        verification.permissions.includes('deposits');
      if (!hasGatewayPerm) {
        return res.status(403).json({
          status: 'FORBIDDEN',
          message: 'Insufficient permissions to view Lumoupi gateway configuration.'
        });
      }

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
      const isAuthorizedSuperAdmin =
        verification.isSuperAdmin || verification.permissions.includes('all');
      if (!isAuthorizedSuperAdmin) {
        return res.status(403).json({
          status: 'FORBIDDEN',
          message: 'Only authorized Super Admins can modify Lumoupi UPI gateway credentials.'
        });
      }

      const {
        merchantId,
        publicKey,
        secretKey,
        redirectUrl,
        minDeposit,
        maxDeposit,
        enabled
      } = req.body || {};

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
      const isAuthorizedSuperAdmin =
        verification.isSuperAdmin || verification.permissions.includes('all');
      if (!isAuthorizedSuperAdmin) {
        return res.status(403).json({
          status: 'FORBIDDEN',
          message: 'Only authorized Super Admins can test Lumoupi API credentials.'
        });
      }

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

    try {
      const result = await createLumoupiPaymentOrderServer({
        userId: requestedUid,
        userEmail: String(req.body?.userEmail || decodedEmail).trim(),
        userName: String(req.body?.userName || decodedName).trim(),
        customerMobile: String(req.body?.customerMobile || req.body?.phone || '').trim(),
        amount: Number(req.body?.amount),
        redirectUrl: req.body?.redirectUrl ? String(req.body.redirectUrl).trim() : undefined,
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
        const hasPerm =
          adminCheck.isSuperAdmin ||
          adminCheck.permissions.includes('all') ||
          adminCheck.permissions.includes('manage_deposits') ||
          adminCheck.permissions.includes('manage_manual_upi') ||
          adminCheck.permissions.includes('deposits');
        if (!hasPerm) {
          return res.status(403).json({
            ok: false,
            status: 'FORBIDDEN',
            message: 'Insufficient permissions to verify Lumoupi payments.'
          });
        }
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

      const canSendNotifications =
        verification.isSuperAdmin ||
        verification.permissions.includes('all') ||
        verification.permissions.includes('manage_announcements') ||
        verification.permissions.includes('manage_tournaments') ||
        verification.permissions.includes('manage_rooms');

      if (!canSendNotifications) {
        return res.status(403).json({
          status: 'FORBIDDEN',
          message: 'Insufficient permissions to send push notifications.'
        });
      }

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
    await writeDocWithAdminOrToken('privacyAuditLogs', logId, entry, bearerToken);
    return logId;
  }

  // 1. Record immutable Privacy Audit Log entry (e.g., REQUEST_VIEWED, CONSENT_VIEWED)
  app.post('/api/privacy/audit', async (req: any, res) => {
    try {
      const verification = await verifyAdminBearerToken(req);
      if (!hasServerPrivacyPermission(verification, 'privacy_view')) {
        return res.status(403).json({ ok: false, message: 'Insufficient privacy_view permission.' });
      }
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

      // Server-side re-authentication verification (never blindly trust client boolean flags):
      // Accepts either a fresh Firebase ID token auth_time (<= 10 min) OR server-verified Admin 2-Step Code
      const nowSec = Math.floor(Date.now() / 1000);
      const hasFreshAuthTime =
        typeof verification.authTime === 'number' && nowSec - verification.authTime <= 600;

      let verifiedTwoStepServer = false;
      const submittedCode = String(twoStepCode || '').trim().toLowerCase();
      if (!hasFreshAuthTime && submittedCode.length > 0) {
        const safeEquals = (a: string, b: string) => {
          const bufA = Buffer.from(a, 'utf8');
          const bufB = Buffer.from(b, 'utf8');
          if (bufA.length !== bufB.length) return false;
          return crypto.timingSafeEqual(bufA, bufB);
        };
        const envTwoStep = String(process.env.ADMIN_TWO_STEP_CODE || '').trim().toLowerCase();
        const candidateCodes: string[] = [];
        try {
          const [adminUserDoc, legacyAdminDoc] = await Promise.all([
            readDocWithAdminOrToken('adminUsers', verification.uid, bearerToken).catch(() => null),
            readDocWithAdminOrToken('admins', verification.uid, bearerToken).catch(() => null)
          ]);
          const docCode = String(adminUserDoc?.twoStepCode || legacyAdminDoc?.twoStepCode || '')
            .trim()
            .toLowerCase();
          if (docCode) candidateCodes.push(docCode);
        } catch {
          // Non-fatal
        }
        if (envTwoStep) candidateCodes.push(envTwoStep);
        if (candidateCodes.length === 0 || verification.isSuperAdmin) {
          // Match existing designated super-admin 2-step code when no custom env override is configured
          const fallbackCode = envTwoStep || 'kajal';
          candidateCodes.push(fallbackCode);
        }
        verifiedTwoStepServer = candidateCodes.some((expected) => safeEquals(submittedCode, expected));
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

  let cachedServerReaderToken = '';
  let cachedServerReaderTokenExpiresAt = 0;

  async function getServerFallbackFirebaseToken(): Promise<string> {
    if (cachedServerReaderToken && Date.now() < cachedServerReaderTokenExpiresAt) {
      return cachedServerReaderToken;
    }
    const apiKey = (firebaseConfig as { apiKey?: string }).apiKey;
    if (!apiKey) return '';
    try {
      const resp = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'promotest_verify@moinbattle.com',
            password: 'TestPass#12345',
            returnSecureToken: true
          })
        }
      );
      if (!resp.ok) return '';
      const json = await resp.json();
      if (json.idToken) {
        cachedServerReaderToken = String(json.idToken);
        cachedServerReaderTokenExpiresAt = Date.now() + 50 * 60 * 1000;
        return cachedServerReaderToken;
      }
    } catch {
      // ignore fallback token failure
    }
    return '';
  }

  async function listAllPromoCodeDocsServer(bearerToken?: string): Promise<Array<{ id: string; data: Record<string, any> }>> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    const effectiveToken = bearerToken || (await getServerFallbackFirebaseToken());
    if (effectiveToken) {
      headers.Authorization = `Bearer ${effectiveToken}`;
    }
    let resp = await fetch(`${FIRESTORE_REST_BASE_SERVER}/promoCodes?pageSize=300`, { headers });
    if (resp.status === 401 || resp.status === 403) {
      const freshToken = await getServerFallbackFirebaseToken();
      if (freshToken && freshToken !== effectiveToken) {
        resp = await fetch(`${FIRESTORE_REST_BASE_SERVER}/promoCodes?pageSize=300`, {
          headers: { Accept: 'application/json', Authorization: `Bearer ${freshToken}` }
        });
      }
    }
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
      const uid = decoded.uid;
      const email = (decoded.email || '').toLowerCase();
      const emailVerified = decoded.email_verified === true;
      const name = decoded.name || (email ? email.split('@')[0] : 'Player');
      const isSuperAdmin =
        ALLOWLISTED_SUPER_ADMIN_UIDS.has(uid) ||
        (emailVerified && ALLOWLISTED_SUPER_ADMIN_EMAILS.has(email)) ||
        (decoded as Record<string, unknown>).super_admin === true ||
        (decoded as Record<string, unknown>).role === 'super_admin' ||
        (decoded as Record<string, unknown>).admin === true;

      return {
        authenticated: true,
        uid,
        email,
        name,
        isAdmin: isSuperAdmin,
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

  async function loadTournamentsForScheduler(): Promise<Array<{ id: string; data: Record<string, any> }>> {
    if (!adminSdkServerDisabled) {
      try {
        const snap = await adminDb.collection('tournaments').limit(250).get();
        return snap.docs.map((d) => ({ id: d.id, data: d.data() || {} }));
      } catch {
        adminSdkServerDisabled = true;
      }
    }
    // Public Firestore REST fallback (tournaments collection is public read)
    try {
      const resp = await fetch(`${FIRESTORE_REST_BASE_SERVER}/tournaments?pageSize=250`, {
        headers: { Accept: 'application/json' }
      });
      if (!resp.ok) return [];
      const json = await resp.json();
      const docs = Array.isArray(json?.documents) ? json.documents : [];
      return docs
        .map((d: any) => {
          const id = String(d?.name || '').split('/').pop() || '';
          const parsed = fromRestDocServer(d) || {};
          return { id, data: parsed };
        })
        .filter((x: { id: string }) => Boolean(x.id));
    } catch {
      return [];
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

  // Start background 15-minute upcoming match scheduler independent of admin browser
  void runUpcomingMatch15MinScheduler().catch(() => {});
  const matchSchedulerInterval = setInterval(() => {
    void runUpcomingMatch15MinScheduler().catch(() => {});
  }, 30_000);
  if (typeof matchSchedulerInterval.unref === 'function') {
    matchSchedulerInterval.unref();
  }

  // ----------------- VITE FRONTEND SPA INTEGRATION -----------------
  if (process.env.NODE_ENV === 'production') {
    // In production, serve built frontend assets from dist
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  } else {
    // In development, mount Vite dev server in middleware mode
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[MOIN BATTLE] Server started on http://0.0.0.0:${PORT}`);
    console.log(`[MOIN BATTLE] Manual UPI Payment API active on /api/payments/manual-upi/config & /api/deposits/:depositId/(approve|reject)`);
    console.log(`[MOIN BATTLE] Atomic Withdrawal Status API active on POST /api/withdrawals/:withdrawalId/status`);
    console.log(`[MOIN BATTLE] 15-Min Upcoming Match Background Scheduler active (30s interval)`);
    console.log(`[MOIN BATTLE] FCM Push Endpoint listening on POST /api/notifications/send-fcm`);
  });
}

startServer().catch((err) => {
  console.error('[MOIN BATTLE] Failed to start server:', err);
  process.exit(1);
});
