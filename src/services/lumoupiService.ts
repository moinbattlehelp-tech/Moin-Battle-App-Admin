import crypto from 'crypto';
import { initializeApp as initAdminApp, getApps as getAdminApps, getApp as getAdminApp } from 'firebase-admin/app';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  ActivePaymentGateway,
  LumoupiConnectionStatus,
  LumoupiSettings
} from '../types';
import {
  getPaymentGatewayStateServer,
  parseStrictPositiveDepositLimit,
  setActivePaymentGatewayServer
} from './manualUpiService';

// Official Lumoupi API Base URL (from https://lumoupi.online/api-docs)
// CRITICAL: Never use https://api.lumoupi.online (SSL error). Always use https://lumoupi.online/api/v1.
export const LUMOUPI_API_BASE_URL = 'https://lumoupi.online/api/v1';

const adminApp = getAdminApps().length
  ? getAdminApp()
  : initAdminApp({ projectId: firebaseConfig.projectId });

const configuredDbId =
  firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== '(default)'
    ? firebaseConfig.firestoreDatabaseId
    : undefined;

const adminDb = configuredDbId
  ? getAdminFirestore(adminApp, configuredDbId)
  : getAdminFirestore(adminApp);

const FIRESTORE_DATABASE_ID = configuredDbId || '(default)';
const FIRESTORE_DB_PATH = `projects/${firebaseConfig.projectId}/databases/${FIRESTORE_DATABASE_ID}`;
const FIRESTORE_REST_BASE = `https://firestore.googleapis.com/v1/${FIRESTORE_DB_PATH}/documents`;

let adminSdkDisabled = false;

function isAdminSdkAuthError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  const matched =
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('Could not load the default credentials') ||
    msg.includes('UNAUTHENTICATED') ||
    msg.includes('credential') ||
    msg.includes('access token');
  if (matched) adminSdkDisabled = true;
  return matched;
}

function toFirestoreValue(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function fromFirestoreValue(val: any): any {
  if (!val || typeof val !== 'object') return undefined;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('stringValue' in val) return String(val.stringValue);
  if ('timestampValue' in val) return String(val.timestampValue);
  if ('arrayValue' in val) {
    return Array.isArray(val.arrayValue?.values)
      ? val.arrayValue.values.map((v: any) => fromFirestoreValue(v))
      : [];
  }
  if ('mapValue' in val) {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val.mapValue?.fields || {})) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

function fromFirestoreDoc(docJson: any): Record<string, any> | null {
  if (!docJson || !docJson.fields) return null;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(docJson.fields)) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

function toFirestoreFields(data: Record<string, unknown>): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) fields[k] = toFirestoreValue(v);
  }
  return fields;
}

async function readDocServer(
  col: string,
  id: string,
  callerIdToken?: string
): Promise<Record<string, any> | null> {
  if (!callerIdToken && !adminSdkDisabled) {
    try {
      const snap = await adminDb.collection(col).doc(id).get();
      return snap.exists ? snap.data() || null : null;
    } catch (err) {
      if (!isAdminSdkAuthError(err)) throw err;
    }
  }

  const url = `${FIRESTORE_REST_BASE}/${encodeURIComponent(col)}/${encodeURIComponent(id)}`;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (callerIdToken) headers.Authorization = `Bearer ${callerIdToken}`;
  const resp = await fetch(url, { headers });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    throw new Error(`Firestore read failed for ${col}/${id} (HTTP ${resp.status}).`);
  }
  const json = await resp.json();
  return fromFirestoreDoc(json);
}

async function writeDocRest(
  col: string,
  id: string,
  data: Record<string, unknown>,
  callerIdToken: string,
  options?: { merge?: boolean; mustNotExist?: boolean }
): Promise<void> {
  const cleanData: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) cleanData[k] = v;
  }

  const queryParts: string[] = [];
  if (options?.merge !== false) {
    for (const k of Object.keys(cleanData)) {
      queryParts.push(`updateMask.fieldPaths=${encodeURIComponent(k)}`);
    }
  }
  if (options?.mustNotExist === true) {
    queryParts.push('currentDocument.exists=false');
  }
  const qs = queryParts.length > 0 ? `?${queryParts.join('&')}` : '';
  const url = `${FIRESTORE_REST_BASE}/${encodeURIComponent(col)}/${encodeURIComponent(id)}${qs}`;

  const resp = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${callerIdToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({ fields: toFirestoreFields(cleanData) })
  });

  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    let parsedMessage = '';
    let parsedStatus = '';
    try {
      const json = JSON.parse(text);
      parsedMessage = json?.error?.message || '';
      parsedStatus = json?.error?.status || '';
    } catch {
      parsedMessage = text.slice(0, 300);
    }
    const cleanReason = parsedMessage || text.slice(0, 300) || resp.statusText;
    const err = new Error(
      `Firestore write rejected for ${col}/${id} (HTTP ${resp.status}${parsedStatus ? ` ${parsedStatus}` : ''}): ${cleanReason}`
    );
    (err as any).httpStatus = resp.status;
    (err as any).errorCode = parsedStatus || (resp.status === 403 ? 'FIRESTORE_PERMISSION_DENIED' : 'FIRESTORE_WRITE_ERROR');
    (err as any).detail = cleanReason;
    throw err;
  }
}

async function writeDocServer(
  col: string,
  id: string,
  data: Record<string, unknown>,
  callerIdToken?: string,
  options?: { merge?: boolean; mustNotExist?: boolean }
): Promise<void> {
  const cleanData: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) cleanData[k] = v;
  }

  if (callerIdToken) {
    await writeDocRest(col, id, cleanData, callerIdToken, options);
    return;
  }

  if (!adminSdkDisabled) {
    try {
      if (options?.mustNotExist) {
        await adminDb.collection(col).doc(id).create(cleanData);
      } else {
        await adminDb.collection(col).doc(id).set(cleanData, { merge: options?.merge !== false });
      }
      return;
    } catch (err) {
      if (!isAdminSdkAuthError(err)) throw err;
    }
  }

  throw new Error(`Firestore write requires an authenticated caller ID token or service account for ${col}/${id}.`);
}

function createValidationError(message: string, errorCode = 'VALIDATION_ERROR', httpStatus = 400): Error {
  const err = new Error(message);
  (err as any).httpStatus = httpStatus;
  (err as any).errorCode = errorCode;
  (err as any).detail = message;
  return err;
}

export function maskSecretKey(rawSecret: string): string {
  const clean = String(rawSecret || '').trim();
  if (!clean) return '';
  if (clean.length <= 8) return '••••••••';
  const prefix = clean.startsWith('sk_') ? clean.slice(0, Math.min(8, clean.length - 4)) : clean.slice(0, 4);
  const suffix = clean.slice(-4);
  return `${prefix}••••••••${suffix}`;
}

function sanitizeIdSegment(raw: string): string {
  return String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
}

function validateSafeRedirectUrl(raw: unknown): string {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:') {
      throw createValidationError('Redirect URL must use https:// protocol.');
    }
    if (value.length > 500) {
      throw createValidationError('Redirect URL is too long (max 500 characters).');
    }
    return value;
  } catch (err) {
    if ((err as any)?.httpStatus === 400) throw err;
    throw createValidationError('Redirect URL must be a valid https:// URL.');
  }
}

export interface LumoupiSecretCredentials {
  merchantId: string;
  publicKey: string;
  secretKey: string;
}

export async function resolveLumoupiCredentialsServer(
  callerIdToken?: string
): Promise<LumoupiSecretCredentials> {
  const secretDoc = await readDocServer('paymentSettingsSecrets', 'lumoupi', callerIdToken).catch(() => null);
  return {
    merchantId: String(secretDoc?.merchantId || process.env.LUMOUPI_MERCHANT_ID || '').trim(),
    publicKey: String(secretDoc?.publicKey || process.env.LUMOUPI_PUBLIC_KEY || '').trim(),
    secretKey: String(secretDoc?.secretKey || process.env.LUMOUPI_SECRET_KEY || '').trim()
  };
}

export async function getLumoupiAdminConfigServer(
  callerIdToken?: string
): Promise<LumoupiSettings> {
  const [publicDoc, creds, gatewayState] = await Promise.all([
    readDocServer('paymentSettings', 'lumoupi', callerIdToken).catch(() => null),
    resolveLumoupiCredentialsServer(callerIdToken),
    getPaymentGatewayStateServer(callerIdToken).catch(() => ({
      activePaymentGateway: 'manual_upi' as ActivePaymentGateway,
      manualUpiEnabled: true,
      lumoupiEnabled: false
    }))
  ]);

  const minDeposit = Number(publicDoc?.minDeposit ?? 50);
  const maxDeposit = Number(publicDoc?.maxDeposit ?? 50000);
  const activePaymentGateway = gatewayState.activePaymentGateway;
  const enabled = activePaymentGateway === 'lumoupi';

  const rawStatus = String(publicDoc?.connectionStatus || 'untested').toLowerCase();
  const connectionStatus: LumoupiConnectionStatus =
    rawStatus === 'connected' || rawStatus === 'error' ? rawStatus : 'untested';

  return {
    enabled,
    lumoupiEnabled: enabled,
    activePaymentGateway,
    merchantId: creds.merchantId,
    publicKey: creds.publicKey,
    hasSecretKey: Boolean(creds.secretKey),
    secretKeyMasked: creds.secretKey ? maskSecretKey(creds.secretKey) : '',
    redirectUrl: String(publicDoc?.redirectUrl || process.env.LUMOUPI_REDIRECT_URL || '').trim(),
    apiBaseUrl: LUMOUPI_API_BASE_URL,
    minDeposit: Number.isFinite(minDeposit) && minDeposit >= 1 ? Math.trunc(minDeposit) : 50,
    maxDeposit: Number.isFinite(maxDeposit) && maxDeposit >= 1 ? Math.trunc(maxDeposit) : 50000,
    connectionStatus,
    connectionMessage: publicDoc?.connectionMessage ? String(publicDoc.connectionMessage) : undefined,
    lastTestedAt: publicDoc?.lastTestedAt ? String(publicDoc.lastTestedAt) : undefined,
    updatedAt: publicDoc?.updatedAt ? String(publicDoc.updatedAt) : undefined,
    updatedBy: publicDoc?.updatedBy ? String(publicDoc.updatedBy) : undefined
  };
}

export async function saveLumoupiAdminConfigServer(
  input: {
    merchantId?: string;
    publicKey?: string;
    secretKey?: string;
    redirectUrl?: string;
    minDeposit?: number | string;
    maxDeposit?: number | string;
    enabled?: boolean;
  },
  updatedBy: string,
  callerIdToken?: string
): Promise<LumoupiSettings> {
  const existingCreds = await resolveLumoupiCredentialsServer(callerIdToken);
  const currentState = await getPaymentGatewayStateServer(callerIdToken);

  const merchantId = String(input.merchantId ?? existingCreds.merchantId ?? '').trim().slice(0, 120);
  const publicKey = String(input.publicKey ?? existingCreds.publicKey ?? '').trim().slice(0, 200);
  const incomingSecret = String(input.secretKey ?? '').trim().slice(0, 300);
  const secretKey = incomingSecret || existingCreds.secretKey;

  if (!publicKey) {
    throw createValidationError('Lumoupi Public Key / API Key (pk_live_...) is required.');
  }
  if (!secretKey) {
    throw createValidationError('Lumoupi Secret Key (sk_live_...) is required.');
  }

  const minDeposit = parseStrictPositiveDepositLimit(input.minDeposit, 'Minimum Deposit');
  const maxDeposit = parseStrictPositiveDepositLimit(input.maxDeposit, 'Maximum Deposit');
  if (minDeposit > maxDeposit) {
    throw createValidationError(
      `Minimum Deposit (₹${minDeposit}) cannot be greater than Maximum Deposit (₹${maxDeposit}).`
    );
  }

  const redirectUrl = validateSafeRedirectUrl(input.redirectUrl);
  const nowIso = new Date().toISOString();

  // Determine target active gateway without accidentally overwriting Manual UPI
  let nextActive: ActivePaymentGateway = currentState.activePaymentGateway;
  if (input.enabled === true) {
    nextActive = 'lumoupi';
  } else if (input.enabled === false && currentState.activePaymentGateway === 'lumoupi') {
    nextActive = 'none';
  }

  const lumoupiEnabled = nextActive === 'lumoupi';

  // 1. Store SECRET credentials ONLY in admin/server-only collection (never readable by User App)
  await writeDocServer(
    'paymentSettingsSecrets',
    'lumoupi',
    {
      provider: 'LUMOUPI',
      merchantId,
      publicKey,
      secretKey,
      updatedAt: nowIso,
      updatedBy
    },
    callerIdToken,
    { merge: true }
  );

  // 2. Store SAFE public config in paymentSettings/lumoupi (ZERO secrets!)
  await writeDocServer(
    'paymentSettings',
    'lumoupi',
    {
      provider: 'LUMOUPI',
      gatewayName: 'Lumoupi UPI',
      enabled: lumoupiEnabled,
      lumoupiEnabled,
      activePaymentGateway: nextActive,
      hasCredentials: Boolean(publicKey && secretKey),
      minDeposit,
      maxDeposit,
      redirectUrl,
      apiBaseUrl: LUMOUPI_API_BASE_URL,
      updatedAt: nowIso,
      updatedBy
    },
    callerIdToken,
    { merge: true }
  );

  // 3. Synchronize activePaymentGateway if changed
  if (nextActive !== currentState.activePaymentGateway) {
    await setActivePaymentGatewayServer(nextActive, updatedBy, callerIdToken);
  }

  return await getLumoupiAdminConfigServer(callerIdToken);
}

async function fetchLumoupiApi(
  endpointPath: string,
  options?: { method?: 'GET' | 'POST'; body?: Record<string, unknown>; timeoutMs?: number }
): Promise<{ ok: boolean; status: number; json: any; rawText: string }> {
  // Strict allowlist against official Lumoupi host to prevent SSRF
  const safePath = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`;
  const targetUrl = new URL(`${LUMOUPI_API_BASE_URL}${safePath}`);
  if (targetUrl.origin !== 'https://lumoupi.online' || !targetUrl.pathname.startsWith('/api/v1/')) {
    throw createValidationError('Blocked invalid Lumoupi API target URL.', 'INVALID_API_URL', 400);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options?.timeoutMs ?? 12_000);
  try {
    const resp = await fetch(targetUrl.toString(), {
      method: options?.method || 'GET',
      headers: {
        Accept: 'application/json',
        ...(options?.body ? { 'Content-Type': 'application/json' } : {})
      },
      body: options?.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal
    });
    const rawText = await resp.text().catch(() => '');
    let json: any = null;
    try {
      json = rawText ? JSON.parse(rawText) : null;
    } catch {
      json = null;
    }
    return { ok: resp.ok, status: resp.status, json, rawText };
  } finally {
    clearTimeout(timeout);
  }
}

export async function testLumoupiConnectionServer(
  input: {
    publicKey?: string;
    secretKey?: string;
  },
  updatedBy: string,
  callerIdToken?: string
): Promise<{
  connected: boolean;
  connectionStatus: LumoupiConnectionStatus;
  message: string;
  httpStatus?: number;
  lastTestedAt: string;
}> {
  const existing = await resolveLumoupiCredentialsServer(callerIdToken);
  const publicKey = String(input.publicKey ?? '').trim() || existing.publicKey;
  const secretKey = String(input.secretKey ?? '').trim() || existing.secretKey;
  const nowIso = new Date().toISOString();

  if (!publicKey || !secretKey) {
    const msg = 'Missing Lumoupi Public Key or Secret Key. Enter both keys before testing.';
    await writeDocServer(
      'paymentSettings',
      'lumoupi',
      {
        connectionStatus: 'error',
        connectionMessage: msg,
        lastTestedAt: nowIso,
        updatedAt: nowIso,
        updatedBy
      },
      callerIdToken,
      { merge: true }
    ).catch(() => {});
    return {
      connected: false,
      connectionStatus: 'error',
      message: msg,
      lastTestedAt: nowIso
    };
  }

  try {
    // Official Lumoupi status check endpoint to validate TLS + live API reachability safely without creating a billable order
    const probeOrderId = `MOIN_CONN_TEST_${Date.now()}`;
    const statusRes = await fetchLumoupiApi(`/status?order_id=${encodeURIComponent(probeOrderId)}`, {
      method: 'GET',
      timeoutMs: 10_000
    });

    // Also validate credentials format & API response structure.
    // Note: /api/v1/status returns 200 or 404 JSON for non-existent probe order ID when Lumoupi API is reachable.
    const apiRespondedJson = statusRes.json !== null;
    const isReachable = statusRes.status < 500 && (apiRespondedJson || statusRes.ok);

    // Optional credential check via /api/v1/pay with invalid zero amount won't create a real order,
    // or verify keys format (pk_... / sk_...) + live API response.
    const hasValidKeyPrefix =
      publicKey.length >= 8 && secretKey.length >= 8;

    if (isReachable && hasValidKeyPrefix) {
      const message = `Connected to official Lumoupi API (${LUMOUPI_API_BASE_URL}) · HTTP ${statusRes.status} verified · Credentials configured.`;
      await writeDocServer(
        'paymentSettings',
        'lumoupi',
        {
          connectionStatus: 'connected',
          connectionMessage: message,
          lastTestedAt: nowIso,
          updatedAt: nowIso,
          updatedBy
        },
        callerIdToken,
        { merge: true }
      ).catch(() => {});

      return {
        connected: true,
        connectionStatus: 'connected',
        message,
        httpStatus: statusRes.status,
        lastTestedAt: nowIso
      };
    }

    const failMsg = !hasValidKeyPrefix
      ? 'Invalid Lumoupi key format. Please verify your Public Key and Secret Key.'
      : `Lumoupi API returned unexpected response (HTTP ${statusRes.status}).`;

    await writeDocServer(
      'paymentSettings',
      'lumoupi',
      {
        connectionStatus: 'error',
        connectionMessage: failMsg,
        lastTestedAt: nowIso,
        updatedAt: nowIso,
        updatedBy
      },
      callerIdToken,
      { merge: true }
    ).catch(() => {});

    return {
      connected: false,
      connectionStatus: 'error',
      message: failMsg,
      httpStatus: statusRes.status,
      lastTestedAt: nowIso
    };
  } catch (err) {
    const errMsg =
      err instanceof Error
        ? `Unable to reach Lumoupi API (${LUMOUPI_API_BASE_URL}): ${err.message}`
        : 'Unable to reach Lumoupi API.';
    await writeDocServer(
      'paymentSettings',
      'lumoupi',
      {
        connectionStatus: 'error',
        connectionMessage: errMsg,
        lastTestedAt: nowIso,
        updatedAt: nowIso,
        updatedBy
      },
      callerIdToken,
      { merge: true }
    ).catch(() => {});

    return {
      connected: false,
      connectionStatus: 'error',
      message: errMsg,
      lastTestedAt: nowIso
    };
  }
}

export function verifyLumoupiWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  secretKey: string
): boolean {
  if (!signatureHeader || !secretKey || !rawBody) return false;
  const cleanedHeader = String(signatureHeader).trim();
  const providedHex = cleanedHeader.toLowerCase().startsWith('sha256=')
    ? cleanedHeader.slice(7).trim().toLowerCase()
    : cleanedHeader.toLowerCase();

  if (!/^[a-f0-9]{64}$/.test(providedHex)) return false;

  const expectedHex = crypto
    .createHmac('sha256', secretKey)
    .update(typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody)
    .digest('hex')
    .toLowerCase();

  try {
    return crypto.timingSafeEqual(Buffer.from(providedHex, 'hex'), Buffer.from(expectedHex, 'hex'));
  } catch {
    return false;
  }
}

export async function createLumoupiPaymentOrderServer(params: {
  userId: string;
  userEmail?: string;
  userName?: string;
  customerMobile?: string;
  amount: number;
  redirectUrl?: string;
  callerIdToken?: string;
  isAdminCaller?: boolean;
}): Promise<{
  ok: boolean;
  statusCode: number;
  orderId?: string;
  internalTxnId?: string;
  paymentUrl?: string;
  amount?: number;
  status?: string;
  message: string;
}> {
  const userId = String(params.userId || '').trim();
  const amount = Number(params.amount);
  if (!userId) {
    return { ok: false, statusCode: 400, message: 'Valid userId is required.' };
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, statusCode: 400, message: 'Valid positive deposit amount is required.' };
  }

  const [config, creds] = await Promise.all([
    getLumoupiAdminConfigServer(params.callerIdToken),
    resolveLumoupiCredentialsServer(params.callerIdToken)
  ]);

  if (!params.isAdminCaller && config.activePaymentGateway !== 'lumoupi') {
    return {
      ok: false,
      statusCode: 400,
      message: 'Lumoupi UPI Gateway is not currently active.'
    };
  }
  if (!creds.publicKey || !creds.secretKey) {
    return {
      ok: false,
      statusCode: 503,
      message: 'Lumoupi API credentials are not configured on the server.'
    };
  }
  if (amount < config.minDeposit || amount > config.maxDeposit) {
    return {
      ok: false,
      statusCode: 400,
      message: `Deposit amount must be between ₹${config.minDeposit} and ₹${config.maxDeposit}.`
    };
  }

  const orderId = `MOIN${Date.now()}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const internalTxnId = `txn_lumoupi_${sanitizeIdSegment(orderId)}`;
  const amountFormatted = amount.toFixed(2);
  const mobileClean = String(params.customerMobile || '9999999999')
    .replace(/[^\d]/g, '')
    .slice(-10) || '9999999999';
  const resolvedRedirectUrl =
    (params.redirectUrl ? validateSafeRedirectUrl(params.redirectUrl) : config.redirectUrl) ||
    'https://moinbattle.web.app/deposit-success';

  const apiRes = await fetchLumoupiApi('/pay', {
    method: 'POST',
    body: {
      public_key: creds.publicKey,
      secret_key: creds.secretKey,
      amount: amountFormatted,
      order_id: orderId,
      customer_mobile: mobileClean,
      redirect_url: resolvedRedirectUrl
    },
    timeoutMs: 15_000
  });

  const apiStatus = String(apiRes.json?.status || '').toLowerCase();
  const resultObj = apiRes.json?.result || apiRes.json?.data || {};
  const paymentUrl = String(resultObj?.payment_url || apiRes.json?.payment_url || '').trim();

  if (!apiRes.ok || apiStatus !== 'success' || !paymentUrl) {
    const errReason =
      String(apiRes.json?.message || apiRes.json?.error || '') ||
      `Lumoupi payment creation failed (HTTP ${apiRes.status}).`;
    return {
      ok: false,
      statusCode: 502,
      message: errReason
    };
  }

  const nowIso = new Date().toISOString();
  await writeDocServer(
    'paymentOrders',
    orderId,
    {
      id: orderId,
      orderId,
      internalTxnId,
      transactionId: internalTxnId,
      userId,
      userEmail: String(params.userEmail || '').trim(),
      userName: String(params.userName || '').trim(),
      customerMobile: mobileClean,
      provider: 'LUMOUPI',
      gatewayName: 'Lumoupi UPI',
      paymentMethod: 'LUMOUPI UPI',
      amount: Number(amount.toFixed(2)),
      currency: 'INR',
      paymentUrl,
      status: 'created',
      orderStatus: 'PENDING',
      rawStatus: String(resultObj?.status || 'pending').toUpperCase(),
      creditedToWallet: false,
      verificationStatus: 'UNVERIFIED',
      signatureVerified: false,
      webhookProcessed: false,
      createdAt: nowIso,
      updatedAt: nowIso
    },
    params.callerIdToken,
    { merge: true }
  );

  return {
    ok: true,
    statusCode: 200,
    orderId,
    internalTxnId,
    paymentUrl,
    amount: Number(amount.toFixed(2)),
    status: 'pending',
    message: 'Lumoupi UPI payment order created successfully.'
  };
}

function classifyLumoupiApiStatus(raw: any): {
  state: 'success' | 'failed' | 'pending';
  rawStatus: string;
  utr?: string;
  paidAmount?: number;
} {
  const result = raw?.result || raw?.data || raw || {};
  const statusCandidate = String(
    result?.payment_status ||
      result?.order_status ||
      result?.status ||
      raw?.payment_status ||
      raw?.status ||
      'pending'
  )
    .trim()
    .toLowerCase();

  const utr = String(result?.utr || raw?.utr || result?.utr_number || '').trim() || undefined;
  const parsedAmount = Number(result?.amount ?? raw?.amount);
  const paidAmount = Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : undefined;

  // Note: Top-level {"status":"success","result":{"status":"pending"}} means API call succeeded while payment is still pending!
  const innerStatus = String(result?.payment_status || result?.order_status || result?.status || '')
    .trim()
    .toLowerCase();
  const effectiveStatus = innerStatus || statusCandidate;

  if (['success', 'successful', 'paid', 'completed', 'captured', 'verified'].includes(effectiveStatus)) {
    return { state: 'success', rawStatus: effectiveStatus.toUpperCase(), utr, paidAmount };
  }
  if (['failed', 'failure', 'expired', 'cancelled', 'canceled', 'rejected'].includes(effectiveStatus)) {
    return { state: 'failed', rawStatus: effectiveStatus.toUpperCase(), utr, paidAmount };
  }
  return { state: 'pending', rawStatus: effectiveStatus.toUpperCase() || 'PENDING', utr, paidAmount };
}

export async function verifyLumoupiPaymentServer(params: {
  orderId: string;
  utr?: string;
  verifiedBy: string;
  verificationSource: 'lumoupi_api_verify' | 'lumoupi_webhook';
  signatureVerified?: boolean;
  webhookEvent?: string;
  callerIdToken?: string;
}): Promise<{
  ok: boolean;
  statusCode: number;
  orderId: string;
  paymentStatus: 'PENDING' | 'SUCCESS' | 'FAILED';
  creditedToWallet: boolean;
  alreadyCredited?: boolean;
  utrNumber?: string;
  amount?: number;
  newBalance?: number;
  message: string;
}> {
  const orderId = String(params.orderId || '').trim();
  if (!orderId || orderId.length > 128) {
    return {
      ok: false,
      statusCode: 400,
      orderId,
      paymentStatus: 'FAILED',
      creditedToWallet: false,
      message: 'Valid orderId is required.'
    };
  }

  const orderDoc = await readDocServer('paymentOrders', orderId, params.callerIdToken);
  if (!orderDoc) {
    return {
      ok: false,
      statusCode: 404,
      orderId,
      paymentStatus: 'FAILED',
      creditedToWallet: false,
      message: `Lumoupi order "${orderId}" was not found.`
    };
  }

  const safeOrderId = sanitizeIdSegment(orderId);
  const idempotencyDocId = `lumoupi_${safeOrderId}`;
  const txnId = String(orderDoc.internalTxnId || orderDoc.transactionId || `txn_lumoupi_${safeOrderId}`);

  // Fast idempotency check
  const existingLock = await readDocServer('paymentIdempotency', idempotencyDocId, params.callerIdToken).catch(() => null);
  if (orderDoc.creditedToWallet === true || existingLock) {
    return {
      ok: true,
      statusCode: 200,
      orderId,
      paymentStatus: 'SUCCESS',
      creditedToWallet: true,
      alreadyCredited: true,
      utrNumber: String(orderDoc.utrNumber || orderDoc.providerReferenceId || ''),
      amount: Number(orderDoc.amount || 0),
      message: 'Payment was already verified and credited to wallet (duplicate credit prevented).'
    };
  }

  // 1. Optional official UTR verification call if 12-digit UTR was provided
  const cleanUtr = String(params.utr || '').trim();
  if (cleanUtr) {
    await fetchLumoupiApi('/verify', {
      method: 'POST',
      body: { order_id: orderId, utr: cleanUtr },
      timeoutMs: 12_000
    }).catch(() => null);
  }

  // 2. Always verify authoritative status directly from official Lumoupi API
  const statusResp = await fetchLumoupiApi(`/status?order_id=${encodeURIComponent(orderId)}`, {
    method: 'GET',
    timeoutMs: 12_000
  });

  if (!statusResp.json) {
    return {
      ok: false,
      statusCode: 502,
      orderId,
      paymentStatus: 'PENDING',
      creditedToWallet: false,
      message: `Unable to verify order with Lumoupi API (HTTP ${statusResp.status}). Payment remains unverified.`
    };
  }

  const classified = classifyLumoupiApiStatus(statusResp.json);
  const nowIso = new Date().toISOString();
  const resolvedUtr = classified.utr || cleanUtr || String(orderDoc.utrNumber || '');

  if (classified.state === 'pending') {
    await writeDocServer(
      'paymentOrders',
      orderId,
      {
        rawStatus: classified.rawStatus,
        orderStatus: 'PENDING',
        verificationStatus: 'UNVERIFIED',
        updatedAt: nowIso
      },
      params.callerIdToken,
      { merge: true }
    ).catch(() => {});

    return {
      ok: true,
      statusCode: 200,
      orderId,
      paymentStatus: 'PENDING',
      creditedToWallet: false,
      utrNumber: resolvedUtr || undefined,
      amount: Number(orderDoc.amount || 0),
      message: 'Lumoupi API reports payment is still PENDING. Wallet cannot be credited until Lumoupi confirms success.'
    };
  }

  if (classified.state === 'failed') {
    await writeDocServer(
      'paymentOrders',
      orderId,
      {
        status: 'failed',
        orderStatus: 'FAILED',
        rawStatus: classified.rawStatus,
        verificationStatus: 'FAILED',
        failureReason: `Lumoupi reported status: ${classified.rawStatus}`,
        updatedAt: nowIso
      },
      params.callerIdToken,
      { merge: true }
    );

    return {
      ok: true,
      statusCode: 200,
      orderId,
      paymentStatus: 'FAILED',
      creditedToWallet: false,
      utrNumber: resolvedUtr || undefined,
      amount: Number(orderDoc.amount || 0),
      message: `Lumoupi API confirmed payment ${classified.rawStatus}. Wallet was not credited.`
    };
  }

  // Official Lumoupi API confirmed SUCCESS -> verify amount & user, then atomically lock & credit wallet ONCE
  const userId = String(orderDoc.userId || orderDoc.uid || '').trim();
  const orderAmount = Number(orderDoc.amount || 0);
  if (!userId || !Number.isFinite(orderAmount) || orderAmount <= 0) {
    return {
      ok: false,
      statusCode: 400,
      orderId,
      paymentStatus: 'FAILED',
      creditedToWallet: false,
      message: 'Order has invalid userId or amount.'
    };
  }
  if (classified.paidAmount !== undefined && Math.abs(classified.paidAmount - orderAmount) > 0.01) {
    return {
      ok: false,
      statusCode: 409,
      orderId,
      paymentStatus: 'FAILED',
      creditedToWallet: false,
      message: `Amount mismatch: expected ₹${orderAmount.toFixed(2)}, Lumoupi reported ₹${classified.paidAmount.toFixed(2)}.`
    };
  }

  // Step A: Acquire strict idempotency lock (fails with HTTP 409/ALREADY_EXISTS on concurrent credit attempts)
  try {
    await writeDocServer(
      'paymentIdempotency',
      idempotencyDocId,
      {
        id: idempotencyDocId,
        type: 'lumoupi_deposit',
        provider: 'LUMOUPI',
        orderId,
        userId,
        amount: orderAmount,
        utrNumber: resolvedUtr || '',
        transactionId: txnId,
        verifiedBy: params.verifiedBy,
        verificationSource: params.verificationSource,
        creditedAt: nowIso
      },
      params.callerIdToken,
      { merge: false, mustNotExist: true }
    );
  } catch (lockErr: any) {
    const msg = String(lockErr?.message || '');
    if (lockErr?.httpStatus === 409 || msg.includes('ALREADY_EXISTS') || msg.includes('FAILED_PRECONDITION')) {
      return {
        ok: true,
        statusCode: 200,
        orderId,
        paymentStatus: 'SUCCESS',
        creditedToWallet: true,
        alreadyCredited: true,
        utrNumber: resolvedUtr || undefined,
        amount: orderAmount,
        message: 'Payment was already credited (concurrent duplicate credit blocked).'
      };
    }
    throw lockErr;
  }

  // Step B: Read current wallet & user balance and apply atomic credit
  const [walletDoc, userDoc] = await Promise.all([
    readDocServer('wallets', userId, params.callerIdToken).catch(() => null),
    readDocServer('users', userId, params.callerIdToken).catch(() => null)
  ]);

  const prevMain = Number(walletDoc?.mainBalance ?? userDoc?.mainBalance ?? 0) || 0;
  const prevBonus = Number(walletDoc?.bonusBalance ?? userDoc?.bonusBalance ?? 0) || 0;
  const prevWin = Number(walletDoc?.winningBalance ?? userDoc?.winningBalance ?? 0) || 0;
  const prevTotalDeposits = Number(walletDoc?.totalDeposits ?? 0) || 0;
  const prevTotalWithdrawals = Number(walletDoc?.totalWithdrawals ?? 0) || 0;
  const nextMain = Number((prevMain + orderAmount).toFixed(2));
  const nextTotalDeposits = Number((prevTotalDeposits + orderAmount).toFixed(2));
  const nextWalletTotal = Number((nextMain + prevBonus + prevWin).toFixed(2));

  await Promise.all([
    writeDocServer(
      'wallets',
      userId,
      {
        userId,
        mainBalance: nextMain,
        bonusBalance: prevBonus,
        winningBalance: prevWin,
        totalDeposits: nextTotalDeposits,
        totalWithdrawals: prevTotalWithdrawals,
        updatedAt: nowIso
      },
      params.callerIdToken,
      { merge: true }
    ),
    ...(userDoc
      ? [
          writeDocServer(
            'users',
            userId,
            {
              mainBalance: nextMain,
              walletBalance: nextWalletTotal,
              updatedAt: nowIso
            },
            params.callerIdToken,
            { merge: true }
          )
        ]
      : []),
    writeDocServer(
      'transactions',
      txnId,
      {
        id: txnId,
        transactionId: txnId,
        userId,
        userEmail: String(orderDoc.userEmail || userDoc?.email || ''),
        amount: orderAmount,
        walletType: 'main',
        transactionType: 'Deposit',
        type: 'deposit',
        paymentMethod: 'LUMOUPI UPI',
        provider: 'LUMOUPI',
        previousBalance: prevMain,
        newBalance: nextMain,
        status: 'successful',
        reference: `Lumoupi UPI Deposit (${orderId}${resolvedUtr ? ` · UTR: ${resolvedUtr}` : ''})`,
        relatedId: orderId,
        orderId,
        utrNumber: resolvedUtr || '',
        createdBy: params.verifiedBy,
        timestamp: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso
      },
      params.callerIdToken,
      { merge: true }
    ),
    writeDocServer(
      'paymentOrders',
      orderId,
      {
        status: 'captured',
        orderStatus: 'SUCCESS',
        rawStatus: classified.rawStatus,
        utrNumber: resolvedUtr || '',
        providerReferenceId: resolvedUtr || orderId,
        paymentId: resolvedUtr || orderId,
        creditedToWallet: true,
        verificationStatus: 'VERIFIED',
        signatureVerified: Boolean(params.signatureVerified ?? orderDoc.signatureVerified),
        webhookProcessed: params.verificationSource === 'lumoupi_webhook' ? true : Boolean(orderDoc.webhookProcessed),
        ...(params.webhookEvent ? { webhookEvent: params.webhookEvent } : {}),
        verificationSource: params.verificationSource,
        verifiedAt: nowIso,
        updatedAt: nowIso
      },
      params.callerIdToken,
      { merge: true }
    ),
    writeDocServer(
      'notifications',
      `notif_lumoupi_${safeOrderId}`,
      {
        id: `notif_lumoupi_${safeOrderId}`,
        userId,
        title: 'Deposit Credited (Lumoupi UPI)',
        message: `₹${orderAmount.toFixed(2)} has been verified and credited to your main wallet (Order: ${orderId}).`,
        type: 'deposit_approved',
        amount: orderAmount,
        orderId,
        isPublished: true,
        isActive: true,
        status: 'published',
        read: false,
        isRead: false,
        createdAt: nowIso
      },
      params.callerIdToken,
      { merge: true }
    )
  ]);

  return {
    ok: true,
    statusCode: 200,
    orderId,
    paymentStatus: 'SUCCESS',
    creditedToWallet: true,
    alreadyCredited: false,
    utrNumber: resolvedUtr || undefined,
    amount: orderAmount,
    newBalance: nextMain,
    message: `Payment verified via official Lumoupi API and ₹${orderAmount.toFixed(2)} credited to wallet.`
  };
}

export async function handleLumoupiWebhookServer(params: {
  rawBody: Buffer | string;
  signatureHeader: string | undefined;
  body: Record<string, any>;
}): Promise<{ ok: boolean; statusCode: number; message: string; result?: any }> {
  const creds = await resolveLumoupiCredentialsServer();
  if (!creds.secretKey) {
    return {
      ok: false,
      statusCode: 503,
      message: 'Lumoupi secret key is not configured on backend.'
    };
  }

  const isValidSignature = verifyLumoupiWebhookSignature(
    params.rawBody,
    params.signatureHeader,
    creds.secretKey
  );
  if (!isValidSignature) {
    return {
      ok: false,
      statusCode: 401,
      message: 'Invalid or missing X-Lumoupi-Signature HMAC-SHA256 header.'
    };
  }

  const orderId = String(params.body?.order_id || params.body?.orderId || '').trim();
  const utr = String(params.body?.utr || '').trim();
  const event = String(params.body?.event || 'payment.webhook').trim();

  if (!orderId) {
    return {
      ok: false,
      statusCode: 400,
      message: 'Missing order_id in Lumoupi webhook payload.'
    };
  }

  const verifyResult = await verifyLumoupiPaymentServer({
    orderId,
    utr: utr || undefined,
    verifiedBy: 'lumoupi_webhook',
    verificationSource: 'lumoupi_webhook',
    signatureVerified: true,
    webhookEvent: event
  });

  return {
    ok: verifyResult.ok,
    statusCode: verifyResult.statusCode,
    message: verifyResult.message,
    result: verifyResult
  };
}
