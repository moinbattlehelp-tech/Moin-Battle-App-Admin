import zlib from 'zlib';
import jsQR from 'jsqr';
import { initializeApp as initAdminApp, getApps as getAdminApps, getApp as getAdminApp } from 'firebase-admin/app';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  ActivePaymentGateway,
  ManualUpiSettings,
  PaymentGatewayControlState
} from '../types';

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

export const DEFAULT_SUPPORT_EMAIL = 'moinbattlehelp@gmail.com';
export const DEFAULT_MANUAL_UPI_CONFIG: ManualUpiSettings = {
  upiId: 'md5510@ptyes',
  upiName: 'MOIN BATTLE ESPORTS',
  accountName: 'MOIN BATTLE ESPORTS',
  merchantName: 'MOIN BATTLE ESPORTS',
  qrCodeUrl: '',
  paymentInstructions:
    'Scan the QR code or pay to the UPI ID. After successful payment, enter the 12-digit UTR/Reference number and upload your payment screenshot.',
  instructions:
    'Scan the QR code or pay to the UPI ID. After successful payment, enter the 12-digit UTR/Reference number and upload your payment screenshot.',
  supportEmail: DEFAULT_SUPPORT_EMAIL,
  supportContact: DEFAULT_SUPPORT_EMAIL,
  minDeposit: 100,
  maxDeposit: 10000,
  enableManualDeposit: true,
  enabled: true,
  manualUpiEnabled: true,
  activePaymentGateway: 'manual_upi'
};

export function parseActivePaymentGateway(raw: unknown): ActivePaymentGateway | null {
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

function sanitizeIdSegment(raw: string): string {
  return String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
}

function decodePngBase64ToQrPayloadServer(dataUrl: string): string | null {
  try {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return null;
    const png = Buffer.from(dataUrl.slice(commaIdx + 1), 'base64');
    if (png.length < 32 || png[0] !== 0x89 || png[1] !== 0x50 || png[2] !== 0x4e || png[3] !== 0x47) {
      return null;
    }

    let pos = 8;
    const idatChunks: Buffer[] = [];
    let width = 0;
    let height = 0;
    let bitDepth = 0;
    let colorType = 0;

    while (pos + 8 <= png.length) {
      const length = png.readUInt32BE(pos);
      const ctype = png.slice(pos + 4, pos + 8).toString('ascii');
      const cdata = png.slice(pos + 8, pos + 8 + length);
      pos += 12 + length;

      if (ctype === 'IHDR' && cdata.length >= 10) {
        width = cdata.readUInt32BE(0);
        height = cdata.readUInt32BE(4);
        bitDepth = cdata[8];
        colorType = cdata[9];
      } else if (ctype === 'IDAT') {
        idatChunks.push(cdata);
      } else if (ctype === 'IEND') {
        break;
      }
    }

    if (width <= 0 || height <= 0 || bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
      return null;
    }

    const raw = zlib.inflateSync(Buffer.concat(idatChunks));
    const bpp = colorType === 6 ? 4 : 3;
    const stride = width * bpp;
    const rgba = new Uint8ClampedArray(width * height * 4);
    const prevRow = new Uint8Array(stride);
    let idx = 0;

    for (let y = 0; y < height; y++) {
      const ftype = raw[idx++];
      const row = new Uint8Array(stride);
      for (let i = 0; i < stride; i++) {
        row[i] = raw[idx++] || 0;
      }

      if (ftype === 1) {
        for (let i = bpp; i < stride; i++) {
          row[i] = (row[i] + row[i - bpp]) & 0xff;
        }
      } else if (ftype === 2) {
        for (let i = 0; i < stride; i++) {
          row[i] = (row[i] + prevRow[i]) & 0xff;
        }
      } else if (ftype === 3) {
        for (let i = 0; i < stride; i++) {
          const a = i >= bpp ? row[i - bpp] : 0;
          const b = prevRow[i];
          row[i] = (row[i] + ((a + b) >> 1)) & 0xff;
        }
      } else if (ftype === 4) {
        for (let i = 0; i < stride; i++) {
          const a = i >= bpp ? row[i - bpp] : 0;
          const b = prevRow[i];
          const c = i >= bpp ? prevRow[i - bpp] : 0;
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          row[i] = (row[i] + pr) & 0xff;
        }
      }

      prevRow.set(row);

      if (bpp === 4) {
        rgba.set(row, y * width * 4);
      } else {
        for (let x = 0; x < width; x++) {
          const dst = (y * width + x) * 4;
          rgba[dst] = row[x * 3];
          rgba[dst + 1] = row[x * 3 + 1];
          rgba[dst + 2] = row[x * 3 + 2];
          rgba[dst + 3] = 255;
        }
      }
    }

    const decoded = jsQR(rgba, width, height, { inversionAttempts: 'attemptBoth' });
    return decoded && decoded.data ? decoded.data.trim() : null;
  } catch {
    return null;
  }
}

export function normalizeQrCodeUrlToHttpsServer(
  rawQrCodeUrl: string,
  upiId?: string,
  accountName?: string
): string {
  const trimmed = String(rawQrCodeUrl || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('https://')) return trimmed;

  if (trimmed.startsWith('data:image/')) {
    const decodedPayload = decodePngBase64ToQrPayloadServer(trimmed);
    const payload =
      decodedPayload ||
      (upiId && upiId.trim()
        ? `upi://pay?pa=${encodeURIComponent(upiId.trim())}&pn=${encodeURIComponent(
            (accountName || 'MOIN BATTLE ESPORTS').trim()
          )}&cu=INR`
        : '');
    if (payload) {
      return `https://api.qrserver.com/v1/create-qr-code/?size=400x400&format=png&margin=16&data=${encodeURIComponent(
        payload
      )}`;
    }
  }

  return '';
}

export function isSafeQrCodeValue(
  raw: unknown,
  fallbackUpiId?: string,
  fallbackAccountName?: string
): { valid: boolean; value: string; error?: string } {
  if (raw === undefined || raw === null) {
    return { valid: true, value: '' };
  }
  const value = String(raw).trim();
  if (!value) {
    return { valid: true, value: '' };
  }

  // Block dangerous schemes and SVG/HTML/JS/executable content
  const lower = value.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.includes('image/svg') ||
    lower.includes('text/html') ||
    lower.includes('application/javascript') ||
    lower.includes('text/javascript') ||
    lower.includes('<svg') ||
    lower.includes('<script')
  ) {
    return {
      valid: false,
      value: '',
      error: 'Blocked QR image format. Only PNG, JPG/JPEG, or WEBP images are permitted.'
    };
  }

  // Convert raster data URLs (PNG / JPEG / WEBP) to an HTTPS QR download URL so the User App always receives https://
  if (lower.startsWith('data:')) {
    const dataUrlRegex = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i;
    if (!dataUrlRegex.test(value)) {
      return {
        valid: false,
        value: '',
        error: 'Uploaded QR image must be a valid PNG, JPG/JPEG, or WEBP image.'
      };
    }
    if (value.length > 750_000) {
      return {
        valid: false,
        value: '',
        error: 'QR code image is too large after encoding. Please upload a smaller PNG/JPG/WEBP file.'
      };
    }
    const httpsConverted = normalizeQrCodeUrlToHttpsServer(value, fallbackUpiId, fallbackAccountName);
    if (!httpsConverted || !httpsConverted.startsWith('https://')) {
      return {
        valid: false,
        value: '',
        error: 'Could not generate a valid HTTPS download URL for the uploaded QR image.'
      };
    }
    return { valid: true, value: httpsConverted };
  }

  // Allow safe HTTPS image URLs (rejecting .svg/.html/.js/.exe paths)
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:') {
      return {
        valid: false,
        value: '',
        error: 'QR Code URL must be a valid HTTPS download URL (starting with https://).'
      };
    }
    const pathnameLower = parsed.pathname.toLowerCase();
    if (/\.(svg|svgz|html|htm|js|mjs|cjs|exe|msi|bat|sh|php|jsp|asp|aspx)$/i.test(pathnameLower)) {
      return {
        valid: false,
        value: '',
        error: 'Unsupported QR Code file extension. Only PNG, JPG/JPEG, and WEBP are allowed.'
      };
    }
    if (value.length > 2048) {
      return { valid: false, value: '', error: 'QR Code URL exceeds maximum allowed length.' };
    }
    return { valid: true, value };
  } catch {
    return {
      valid: false,
      value: '',
      error: 'QR Code must be a valid https:// download URL.'
    };
  }
}

// ----------------- FIRESTORE REST FALLBACK HELPERS -----------------
// Used when Firebase Admin ADC lacks IAM in preview runtime AND a verified caller Firebase ID token is present.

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
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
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
    const fields = val.mapValue?.fields || {};
    for (const [k, v] of Object.entries(fields)) {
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
    if (v !== undefined) {
      fields[k] = toFirestoreValue(v);
    }
  }
  return fields;
}

let adminSdkDisabled = false;

function isAdminSdkAuthError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  const matched =
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('Could not load the default credentials') ||
    msg.includes('UNAUTHENTICATED') ||
    msg.includes('credential') ||
    msg.includes('access token');
  if (matched) {
    adminSdkDisabled = true;
  }
  return matched;
}

async function readDocServer(
  col: string,
  id: string,
  callerIdToken?: string,
  transactionToken?: string
): Promise<Record<string, any> | null> {
  if (!transactionToken && !callerIdToken && !adminSdkDisabled) {
    try {
      const snap = await adminDb.collection(col).doc(id).get();
      return snap.exists ? (snap.data() || null) : null;
    } catch (err) {
      if (!isAdminSdkAuthError(err)) {
        throw err;
      }
    }
  }

  const qs = transactionToken ? `?transaction=${encodeURIComponent(transactionToken)}` : '';
  const url = `${FIRESTORE_REST_BASE}/${encodeURIComponent(col)}/${encodeURIComponent(id)}${qs}`;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (callerIdToken) {
    headers.Authorization = `Bearer ${callerIdToken}`;
  }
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

async function writeDocMergeServer(
  col: string,
  id: string,
  data: Record<string, unknown>,
  callerIdToken?: string
): Promise<void> {
  const cleanData: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) cleanData[k] = v;
  }

  if (callerIdToken) {
    await writeDocRest(col, id, cleanData, callerIdToken, { merge: true });
    return;
  }

  if (!adminSdkDisabled) {
    try {
      await adminDb.collection(col).doc(id).set(cleanData, { merge: true });
      return;
    } catch (err) {
      if (!isAdminSdkAuthError(err)) {
        throw err;
      }
    }
  }
  throw new Error(`Firestore write requires an authenticated caller ID token for ${col}/${id}.`);
}

interface RestBatchWriteOp {
  col: string;
  id: string;
  data: Record<string, unknown>;
  merge?: boolean;
  mustNotExist?: boolean;
}

async function restExecuteBatchWrites(
  callerIdToken: string,
  writes: RestBatchWriteOp[]
): Promise<void> {
  // Execute precondition writes (mustNotExist: true) first for strict idempotency before mutating balances
  const guardWrites = writes.filter((w) => w.mustNotExist === true);
  const regularWrites = writes.filter((w) => w.mustNotExist !== true);

  for (const w of guardWrites) {
    await writeDocRest(w.col, w.id, w.data, callerIdToken, {
      merge: w.merge ?? false,
      mustNotExist: true
    });
  }
  if (regularWrites.length > 0) {
    await Promise.all(
      regularWrites.map((w) =>
        writeDocRest(w.col, w.id, w.data, callerIdToken, {
          merge: w.merge ?? true,
          mustNotExist: false
        })
      )
    );
  }
}

// ----------------- MANUAL UPI CONFIGURATION & ACTIVE GATEWAY -----------------

function resolveActiveGatewayFromDocs(
  globalDoc: Record<string, any> | null,
  manualSettingsDoc: Record<string, any> | null,
  gatewayDoc: Record<string, any> | null,
  configDoc: Record<string, any> | null,
  legacyManualDoc: Record<string, any> | null,
  lumoupiSettingsDoc?: Record<string, any> | null,
  payuSettingsDoc?: Record<string, any> | null,
  razorpaySettingsDoc?: Record<string, any> | null,
  cashfreeSettingsDoc?: Record<string, any> | null
): ActivePaymentGateway {
  const fromGlobal = parseActivePaymentGateway(globalDoc?.activePaymentGateway);
  if (fromGlobal) return fromGlobal;

  const fromGateway = parseActivePaymentGateway(gatewayDoc?.activePaymentGateway);
  if (fromGateway) return fromGateway;

  if (lumoupiSettingsDoc?.enabled === true) return 'lumoupi';
  if (payuSettingsDoc?.enabled === true) return 'payu';
  if (razorpaySettingsDoc?.enabled === true) return 'razorpay';
  if (cashfreeSettingsDoc?.enabled === true) return 'cashfree';

  if (typeof manualSettingsDoc?.enabled === 'boolean') {
    return manualSettingsDoc.enabled ? 'manual_upi' : 'none';
  }
  if (typeof manualSettingsDoc?.enableManualDeposit === 'boolean') {
    return manualSettingsDoc.enableManualDeposit ? 'manual_upi' : 'none';
  }

  const fromConfig = parseActivePaymentGateway(configDoc?.activePaymentGateway);
  if (fromConfig) return fromConfig;

  if (typeof legacyManualDoc?.enableManualDeposit === 'boolean') {
    return legacyManualDoc.enableManualDeposit ? 'manual_upi' : 'none';
  }
  if (typeof configDoc?.enableManualDeposit === 'boolean') {
    return configDoc.enableManualDeposit ? 'manual_upi' : 'none';
  }

  return 'manual_upi';
}

export async function getPaymentGatewayStateServer(
  callerIdToken?: string
): Promise<PaymentGatewayControlState> {
  const [
    globalDoc,
    manualSettingsDoc,
    lumoupiSettingsDoc,
    payuSettingsDoc,
    razorpaySettingsDoc,
    cashfreeSettingsDoc,
    gatewayDoc,
    configDoc,
    legacyManualDoc
  ] = await Promise.all([
    readDocServer('appSettings', 'global', callerIdToken).catch(() => null),
    readDocServer('paymentSettings', 'manualUpi', callerIdToken).catch(() => null),
    readDocServer('paymentSettings', 'lumoupi', callerIdToken).catch(() => null),
    readDocServer('paymentSettings', 'payu', callerIdToken).catch(() => null),
    readDocServer('paymentSettings', 'razorpay', callerIdToken).catch(() => null),
    readDocServer('paymentSettings', 'cashfree', callerIdToken).catch(() => null),
    readDocServer('appSettings', 'paymentGateway', callerIdToken).catch(() => null),
    readDocServer('appSettings', 'config', callerIdToken).catch(() => null),
    readDocServer('settings', 'manual_upi', callerIdToken).catch(() => null)
  ]);

  const activePaymentGateway = resolveActiveGatewayFromDocs(
    globalDoc,
    manualSettingsDoc,
    gatewayDoc,
    configDoc,
    legacyManualDoc,
    lumoupiSettingsDoc,
    payuSettingsDoc,
    razorpaySettingsDoc,
    cashfreeSettingsDoc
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
      manualSettingsDoc?.updatedAt ||
      lumoupiSettingsDoc?.updatedAt ||
      payuSettingsDoc?.updatedAt ||
      razorpaySettingsDoc?.updatedAt ||
      cashfreeSettingsDoc?.updatedAt ||
      gatewayDoc?.updatedAt ||
      configDoc?.updatedAt ||
      undefined,
    updatedBy:
      globalDoc?.updatedBy ||
      manualSettingsDoc?.updatedBy ||
      lumoupiSettingsDoc?.updatedBy ||
      payuSettingsDoc?.updatedBy ||
      razorpaySettingsDoc?.updatedBy ||
      cashfreeSettingsDoc?.updatedBy ||
      gatewayDoc?.updatedBy ||
      configDoc?.updatedBy ||
      undefined
  };
}

export async function getManualUpiServerConfig(
  callerIdToken?: string
): Promise<ManualUpiSettings & PaymentGatewayControlState> {
  const [manualSettingsDoc, globalDoc, gatewayDoc, configDoc, legacyManualDoc] = await Promise.all([
    readDocServer('paymentSettings', 'manualUpi', callerIdToken).catch(() => null),
    readDocServer('appSettings', 'global', callerIdToken).catch(() => null),
    readDocServer('appSettings', 'paymentGateway', callerIdToken).catch(() => null),
    readDocServer('appSettings', 'config', callerIdToken).catch(() => null),
    readDocServer('settings', 'manual_upi', callerIdToken).catch(() => null)
  ]);

  const activePaymentGateway = resolveActiveGatewayFromDocs(
    globalDoc,
    manualSettingsDoc,
    gatewayDoc,
    configDoc,
    legacyManualDoc
  );
  const manualUpiEnabled = activePaymentGateway === 'manual_upi';

  const upiId = String(
    manualSettingsDoc?.upiId ??
      globalDoc?.upiId ??
      legacyManualDoc?.upiId ??
      configDoc?.upiId ??
      DEFAULT_MANUAL_UPI_CONFIG.upiId
  );
  const upiName = String(
    manualSettingsDoc?.merchantName ??
      manualSettingsDoc?.accountName ??
      manualSettingsDoc?.upiName ??
      globalDoc?.merchantName ??
      globalDoc?.accountName ??
      globalDoc?.upiName ??
      legacyManualDoc?.upiName ??
      configDoc?.upiName ??
      DEFAULT_MANUAL_UPI_CONFIG.upiName
  );
  const rawQrCodeUrl = String(
    manualSettingsDoc?.qrCodeUrl ??
      manualSettingsDoc?.qrImageUrl ??
      manualSettingsDoc?.upiQrUrl ??
      globalDoc?.qrCodeUrl ??
      legacyManualDoc?.qrCodeUrl ??
      configDoc?.qrCodeUrl ??
      ''
  );
  const qrCodeUrl = normalizeQrCodeUrlToHttpsServer(rawQrCodeUrl, upiId, upiName);

  const paymentInstructions = String(
    manualSettingsDoc?.paymentInstructions ??
      manualSettingsDoc?.instructions ??
      globalDoc?.paymentInstructions ??
      globalDoc?.instructions ??
      legacyManualDoc?.paymentInstructions ??
      configDoc?.paymentInstructions ??
      DEFAULT_MANUAL_UPI_CONFIG.paymentInstructions
  );
  const supportEmail = String(
    manualSettingsDoc?.supportEmail ??
      manualSettingsDoc?.supportContact ??
      globalDoc?.supportEmail ??
      globalDoc?.supportContact ??
      legacyManualDoc?.supportEmail ??
      configDoc?.supportEmail ??
      DEFAULT_SUPPORT_EMAIL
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
      manualSettingsDoc?.minDeposit,
      globalDoc?.minDeposit,
      legacyManualDoc?.minDeposit,
      configDoc?.minDeposit
    ],
    DEFAULT_MANUAL_UPI_CONFIG.minDeposit
  );
  const maxDeposit = resolvePositiveLimit(
    [
      manualSettingsDoc?.maxDeposit,
      globalDoc?.maxDeposit,
      legacyManualDoc?.maxDeposit,
      configDoc?.maxDeposit
    ],
    DEFAULT_MANUAL_UPI_CONFIG.maxDeposit
  );

  const rawQrImages = Array.isArray(manualSettingsDoc?.qrImages)
    ? manualSettingsDoc.qrImages
    : Array.isArray(globalDoc?.qrImages)
    ? globalDoc.qrImages
    : undefined;
  const qrImages = Array.isArray(rawQrImages)
    ? rawQrImages
        .map((u: unknown) => String(u ?? '').trim())
        .filter((u: string) => u.startsWith('https://'))
        .slice(0, 10)
    : undefined;

  const nowVerifyIso = new Date().toISOString();

  return {
    upiId,
    upiName,
    accountName: upiName,
    merchantName: upiName,
    qrCodeUrl,
    qrImageUrl: qrCodeUrl,
    upiQrUrl: qrCodeUrl,
    ...(qrImages !== undefined ? { qrImages } : {}),
    paymentInstructions,
    instructions: paymentInstructions,
    supportEmail,
    supportContact: supportEmail,
    minDeposit,
    maxDeposit,
    enabled: manualUpiEnabled,
    enableManualDeposit: manualUpiEnabled,
    activePaymentGateway,
    manualUpiEnabled,
    updatedAt:
      manualSettingsDoc?.updatedAt ||
      globalDoc?.updatedAt ||
      gatewayDoc?.updatedAt ||
      legacyManualDoc?.updatedAt ||
      nowVerifyIso,
    updatedBy:
      manualSettingsDoc?.updatedBy ||
      globalDoc?.updatedBy ||
      gatewayDoc?.updatedBy ||
      legacyManualDoc?.updatedBy,
    syncDiagnostics: {
      projectId: firebaseConfig.projectId,
      databaseId: FIRESTORE_DATABASE_ID,
      verifiedPaths: ['paymentSettings/manualUpi', 'appSettings/global'],
      manualUpiDocExists: Boolean(manualSettingsDoc),
      globalDocExists: Boolean(globalDoc),
      qrUrlIsHttps: Boolean(qrCodeUrl && qrCodeUrl.startsWith('https://')),
      lastVerifiedAt: nowVerifyIso,
      savedMinDeposit: minDeposit,
      savedMaxDeposit: maxDeposit,
      lastError: null
    }
  };
}

export async function setActivePaymentGatewayServer(
  targetGateway: ActivePaymentGateway,
  updatedBy: string,
  callerIdToken?: string
): Promise<PaymentGatewayControlState> {
  const validTarget = parseActivePaymentGateway(targetGateway);
  if (!validTarget) {
    throw createValidationError(
      'Invalid payment gateway value. Allowed: "manual_upi", "lumoupi", "payu", "razorpay", "cashfree", or "none".',
      'INVALID_GATEWAY'
    );
  }

  // Verify gateway readiness before activating online gateways (unconfigured or failed gateways cannot become active)
  if (validTarget === 'lumoupi' || validTarget === 'payu' || validTarget === 'razorpay' || validTarget === 'cashfree') {
    const [settingsDoc, secretDoc] = await Promise.all([
      readDocServer('paymentSettings', validTarget, callerIdToken).catch(() => null),
      readDocServer('paymentSettingsSecrets', validTarget, callerIdToken).catch(() => null)
    ]);

    const hasCredentials =
      Boolean(settingsDoc?.hasCredentials) ||
      Boolean(
        validTarget === 'lumoupi'
          ? secretDoc?.publicKey && secretDoc?.secretKey
          : validTarget === 'payu'
          ? secretDoc?.merchantKey && secretDoc?.salt
          : validTarget === 'razorpay'
          ? secretDoc?.keyId && secretDoc?.keySecret
          : secretDoc?.appId && secretDoc?.secretKey
      );

    if (!hasCredentials) {
      const label =
        validTarget === 'lumoupi'
          ? 'Lumoupi UPI'
          : validTarget === 'payu'
          ? 'PayU'
          : validTarget === 'razorpay'
          ? 'Razorpay'
          : 'Cashfree';
      throw createValidationError(
        `${label} is not configured yet. Save valid API credentials before activating it.`,
        'GATEWAY_NOT_CONFIGURED'
      );
    }

    if (String(settingsDoc?.connectionStatus || '').toLowerCase() === 'error') {
      const label =
        validTarget === 'lumoupi'
          ? 'Lumoupi UPI'
          : validTarget === 'payu'
          ? 'PayU'
          : validTarget === 'razorpay'
          ? 'Razorpay'
          : 'Cashfree';
      throw createValidationError(
        `${label} last API connection test failed. Fix credentials and pass "Test API Connection" before activating.`,
        'GATEWAY_CONNECTION_FAILED'
      );
    }
  }

  const nowIso = new Date().toISOString();
  const manualUpiEnabled = validTarget === 'manual_upi';
  const lumoupiEnabled = validTarget === 'lumoupi';
  const payuEnabled = validTarget === 'payu';
  const razorpayEnabled = validTarget === 'razorpay';
  const cashfreeEnabled = validTarget === 'cashfree';

  const paymentMethodLabel =
    lumoupiEnabled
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

  const manualSettingsPayload = {
    enabled: manualUpiEnabled,
    enableManualDeposit: manualUpiEnabled,
    manualUpiEnabled,
    activePaymentGateway: validTarget,
    updatedAt: nowIso,
    updatedBy
  };

  const lumoupiSettingsPayload = {
    enabled: lumoupiEnabled,
    lumoupiEnabled,
    activePaymentGateway: validTarget,
    updatedAt: nowIso,
    updatedBy
  };

  const payuSettingsPayload = {
    enabled: payuEnabled,
    payuEnabled,
    activePaymentGateway: validTarget,
    updatedAt: nowIso,
    updatedBy
  };

  const razorpaySettingsPayload = {
    enabled: razorpayEnabled,
    razorpayEnabled,
    activePaymentGateway: validTarget,
    updatedAt: nowIso,
    updatedBy
  };

  const cashfreeSettingsPayload = {
    enabled: cashfreeEnabled,
    cashfreeEnabled,
    activePaymentGateway: validTarget,
    updatedAt: nowIso,
    updatedBy
  };

  const gatewayMirrorPayload = {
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

  const configMirrorPayload = {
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

  const legacyManualPayload = {
    activePaymentGateway: validTarget,
    enabled: manualUpiEnabled,
    enableManualDeposit: manualUpiEnabled,
    manualUpiEnabled,
    updatedAt: nowIso,
    updatedBy
  };

  if (callerIdToken) {
    await restExecuteBatchWrites(callerIdToken, [
      { col: 'appSettings', id: 'global', data: globalPayload, merge: true },
      { col: 'paymentSettings', id: 'manualUpi', data: manualSettingsPayload, merge: true },
      { col: 'paymentSettings', id: 'lumoupi', data: lumoupiSettingsPayload, merge: true },
      { col: 'paymentSettings', id: 'payu', data: payuSettingsPayload, merge: true },
      { col: 'paymentSettings', id: 'razorpay', data: razorpaySettingsPayload, merge: true },
      { col: 'paymentSettings', id: 'cashfree', data: cashfreeSettingsPayload, merge: true },
      { col: 'appSettings', id: 'paymentGateway', data: gatewayMirrorPayload, merge: true },
      { col: 'appSettings', id: 'config', data: configMirrorPayload, merge: true },
      { col: 'settings', id: 'manual_upi', data: legacyManualPayload, merge: true }
    ]);
  } else {
    await adminDb.runTransaction(async (tx) => {
      const globalRef = adminDb.collection('appSettings').doc('global');
      const manualSettingsRef = adminDb.collection('paymentSettings').doc('manualUpi');
      const lumoupiSettingsRef = adminDb.collection('paymentSettings').doc('lumoupi');
      const payuSettingsRef = adminDb.collection('paymentSettings').doc('payu');
      const razorpaySettingsRef = adminDb.collection('paymentSettings').doc('razorpay');
      const cashfreeSettingsRef = adminDb.collection('paymentSettings').doc('cashfree');
      const gatewayRef = adminDb.collection('appSettings').doc('paymentGateway');
      const configRef = adminDb.collection('appSettings').doc('config');
      const legacyManualRef = adminDb.collection('settings').doc('manual_upi');

      await Promise.all([
        tx.get(globalRef),
        tx.get(manualSettingsRef),
        tx.get(lumoupiSettingsRef),
        tx.get(payuSettingsRef),
        tx.get(razorpaySettingsRef),
        tx.get(cashfreeSettingsRef),
        tx.get(gatewayRef),
        tx.get(configRef),
        tx.get(legacyManualRef)
      ]);

      tx.set(globalRef, globalPayload, { merge: true });
      tx.set(manualSettingsRef, manualSettingsPayload, { merge: true });
      tx.set(lumoupiSettingsRef, lumoupiSettingsPayload, { merge: true });
      tx.set(payuSettingsRef, payuSettingsPayload, { merge: true });
      tx.set(razorpaySettingsRef, razorpaySettingsPayload, { merge: true });
      tx.set(cashfreeSettingsRef, cashfreeSettingsPayload, { merge: true });
      tx.set(gatewayRef, gatewayMirrorPayload, { merge: true });
      tx.set(configRef, configMirrorPayload, { merge: true });
      tx.set(legacyManualRef, legacyManualPayload, { merge: true });
    });
  }

  // Post-write read-back verification from Firestore
  const [verifiedGlobal, verifiedManual, verifiedLumoupi] = await Promise.all([
    readDocServer('appSettings', 'global', callerIdToken).catch(() => null),
    readDocServer('paymentSettings', 'manualUpi', callerIdToken).catch(() => null),
    readDocServer('paymentSettings', 'lumoupi', callerIdToken).catch(() => null)
  ]);

  if (
    !verifiedGlobal ||
    !verifiedManual ||
    !verifiedLumoupi ||
    verifiedGlobal.activePaymentGateway !== validTarget ||
    verifiedManual.enabled !== manualUpiEnabled ||
    verifiedLumoupi.enabled !== lumoupiEnabled
  ) {
    throw new Error(
      'Firestore read-back verification failed for paymentSettings/* and appSettings/global.'
    );
  }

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
}

function createValidationError(message: string, errorCode = 'VALIDATION_ERROR'): Error {
  const err = new Error(message);
  (err as any).httpStatus = 400;
  (err as any).errorCode = errorCode;
  (err as any).detail = message;
  return err;
}

export function parseStrictPositiveDepositLimit(raw: unknown, fieldLabel: string): number {
  if (raw === undefined || raw === null || raw === '') {
    throw createValidationError(`${fieldLabel} is required and must be a positive whole number.`);
  }
  if (typeof raw === 'boolean' || typeof raw === 'object') {
    throw createValidationError(`${fieldLabel} must be a valid positive whole number.`);
  }
  const str = typeof raw === 'string' ? raw.trim() : String(raw);
  if (!str) {
    throw createValidationError(`${fieldLabel} is required and must be a positive whole number.`);
  }
  const parsed = Number(str);
  if (!Number.isFinite(parsed)) {
    throw createValidationError(`${fieldLabel} must be a valid number.`);
  }
  if (!Number.isInteger(parsed)) {
    throw createValidationError(
      `${fieldLabel} must be a whole number (e.g., ₹20, ₹50, ₹100, ₹200, ₹500). Decimals are not allowed.`
    );
  }
  if (parsed < 1) {
    throw createValidationError(
      `${fieldLabel} must be at least ₹1. Zero and negative values are not allowed.`
    );
  }
  if (parsed > 10000000) {
    throw createValidationError(`${fieldLabel} cannot exceed ₹1,00,00,000.`);
  }
  return parsed;
}

export async function saveManualUpiServerConfig(
  input: Partial<ManualUpiSettings>,
  updatedBy: string,
  callerIdToken?: string
): Promise<ManualUpiSettings & PaymentGatewayControlState> {
  const upiId = String(input.upiId ?? '').trim();
  const upiName = String(
    input.merchantName ?? input.accountName ?? input.upiName ?? ''
  ).trim();
  const paymentInstructions = String(
    input.paymentInstructions ?? input.instructions ?? ''
  ).trim();
  const supportEmail = String(
    input.supportEmail ?? input.supportContact ?? DEFAULT_SUPPORT_EMAIL
  ).trim();

  if (!upiId || upiId.length > 120) {
    throw createValidationError('Valid UPI ID / VPA is required (max 120 characters).');
  }
  if (!upiName || upiName.length > 120) {
    throw createValidationError('Account / Merchant Name is required (max 120 characters).');
  }

  const minDeposit = parseStrictPositiveDepositLimit(input.minDeposit, 'Minimum Deposit');
  const maxDeposit = parseStrictPositiveDepositLimit(input.maxDeposit, 'Maximum Deposit');

  if (minDeposit > maxDeposit) {
    throw createValidationError(
      `Minimum Deposit (₹${minDeposit}) cannot be greater than Maximum Deposit (₹${maxDeposit}).`
    );
  }
  if (paymentInstructions.length > 2000) {
    throw createValidationError('Payment instructions must be 2000 characters or fewer.');
  }
  if (supportEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supportEmail)) {
    throw createValidationError('Support Email must be a valid email address.');
  }

  const qrCheck = isSafeQrCodeValue(input.qrCodeUrl, upiId, upiName);
  if (!qrCheck.valid) {
    throw createValidationError(qrCheck.error || 'Invalid QR Code image.');
  }
  const qrCodeUrl = qrCheck.value;

  const hasQrImagesInput = Array.isArray(input.qrImages);
  const sanitizedQrImages = hasQrImagesInput
    ? input.qrImages!
        .map((u) => String(u ?? '').trim())
        .filter((u) => u.startsWith('https://'))
        .slice(0, 10)
    : undefined;

  const requestedEnabled =
    typeof input.enabled === 'boolean'
      ? input.enabled
      : typeof input.enableManualDeposit === 'boolean'
      ? input.enableManualDeposit
      : undefined;

  const currentState = await getPaymentGatewayStateServer(callerIdToken);
  let nextActive: ActivePaymentGateway;
  if (requestedEnabled === true) {
    nextActive = 'manual_upi';
  } else if (requestedEnabled === false) {
    // Preserve any other online gateway if it is currently selected when editing Manual UPI settings
    nextActive =
      currentState.activePaymentGateway !== 'manual_upi'
        ? currentState.activePaymentGateway
        : 'none';
  } else {
    nextActive = currentState.activePaymentGateway;
  }

  const manualUpiEnabled = nextActive === 'manual_upi';
  const nowIso = new Date().toISOString();
  const resolvedSupport = supportEmail || DEFAULT_SUPPORT_EMAIL;

  const manualSettingsPayload: Record<string, unknown> = {
    enabled: manualUpiEnabled,
    enableManualDeposit: manualUpiEnabled,
    manualUpiEnabled,
    activePaymentGateway: nextActive,
    paymentMethod: 'MANUAL UPI',
    upiId,
    upiName,
    accountName: upiName,
    merchantName: upiName,
    qrCodeUrl,
    qrImageUrl: qrCodeUrl,
    upiQrUrl: qrCodeUrl,
    ...(sanitizedQrImages !== undefined ? { qrImages: sanitizedQrImages } : {}),
    minDeposit,
    maxDeposit,
    paymentInstructions,
    instructions: paymentInstructions,
    supportEmail: resolvedSupport,
    supportContact: resolvedSupport,
    updatedAt: nowIso,
    updatedBy
  };

  const globalPayload: Record<string, unknown> = {
    activePaymentGateway: nextActive,
    manualUpiEnabled,
    enabled: manualUpiEnabled,
    enableManualDeposit: manualUpiEnabled,
    paymentMethod: 'MANUAL UPI',
    upiId,
    upiName,
    accountName: upiName,
    merchantName: upiName,
    qrCodeUrl,
    qrImageUrl: qrCodeUrl,
    upiQrUrl: qrCodeUrl,
    ...(sanitizedQrImages !== undefined ? { qrImages: sanitizedQrImages } : {}),
    minDeposit,
    maxDeposit,
    paymentInstructions,
    instructions: paymentInstructions,
    supportEmail: resolvedSupport,
    supportContact: resolvedSupport,
    updatedAt: nowIso,
    updatedBy
  };

  const gatewayMirrorPayload = {
    activePaymentGateway: nextActive,
    manualUpiEnabled,
    enabled: manualUpiEnabled,
    enableManualDeposit: manualUpiEnabled,
    updatedAt: nowIso,
    updatedBy
  };

  const configMirrorPayload: Record<string, unknown> = {
    upiId,
    upiName,
    accountName: upiName,
    merchantName: upiName,
    qrCodeUrl,
    qrImageUrl: qrCodeUrl,
    upiQrUrl: qrCodeUrl,
    ...(sanitizedQrImages !== undefined ? { qrImages: sanitizedQrImages } : {}),
    paymentInstructions,
    instructions: paymentInstructions,
    supportEmail: resolvedSupport,
    supportContact: resolvedSupport,
    minDeposit,
    maxDeposit,
    activePaymentGateway: nextActive,
    enableManualDeposit: manualUpiEnabled,
    manualUpiEnabled,
    enabled: manualUpiEnabled,
    updatedAt: nowIso,
    updatedBy
  };

  const legacyManualPayload = {
    ...manualSettingsPayload
  };

  if (callerIdToken) {
    await restExecuteBatchWrites(callerIdToken, [
      { col: 'paymentSettings', id: 'manualUpi', data: manualSettingsPayload, merge: true },
      { col: 'appSettings', id: 'global', data: globalPayload, merge: true },
      { col: 'appSettings', id: 'paymentGateway', data: gatewayMirrorPayload, merge: true },
      { col: 'appSettings', id: 'config', data: configMirrorPayload, merge: true },
      { col: 'settings', id: 'manual_upi', data: legacyManualPayload, merge: true }
    ]);
  } else {
    await adminDb.runTransaction(async (tx) => {
      const manualSettingsRef = adminDb.collection('paymentSettings').doc('manualUpi');
      const globalRef = adminDb.collection('appSettings').doc('global');
      const gatewayRef = adminDb.collection('appSettings').doc('paymentGateway');
      const configRef = adminDb.collection('appSettings').doc('config');
      const legacyManualRef = adminDb.collection('settings').doc('manual_upi');

      await Promise.all([
        tx.get(manualSettingsRef),
        tx.get(globalRef),
        tx.get(gatewayRef),
        tx.get(configRef),
        tx.get(legacyManualRef)
      ]);

      tx.set(manualSettingsRef, manualSettingsPayload, { merge: true });
      tx.set(globalRef, globalPayload, { merge: true });
      tx.set(gatewayRef, gatewayMirrorPayload, { merge: true });
      tx.set(configRef, configMirrorPayload, { merge: true });
      tx.set(legacyManualRef, legacyManualPayload, { merge: true });
    });
  }

  // Post-write server read-back verification to guarantee Firestore persistence across BOTH primary docs
  const [verifiedManual, verifiedGlobal] = await Promise.all([
    readDocServer('paymentSettings', 'manualUpi', callerIdToken).catch(() => null),
    readDocServer('appSettings', 'global', callerIdToken).catch(() => null)
  ]);

  const mismatches: string[] = [];
  if (!verifiedManual) {
    mismatches.push('paymentSettings/manualUpi not readable after write');
  } else {
    if (verifiedManual.upiId !== upiId) mismatches.push('paymentSettings/manualUpi.upiId mismatch');
    if (verifiedManual.qrCodeUrl !== qrCodeUrl) mismatches.push('paymentSettings/manualUpi.qrCodeUrl mismatch');
    if (verifiedManual.enabled !== manualUpiEnabled) mismatches.push('paymentSettings/manualUpi.enabled mismatch');
    if (Number(verifiedManual.minDeposit) !== minDeposit) {
      mismatches.push(`paymentSettings/manualUpi.minDeposit expected ${minDeposit}, got ${verifiedManual.minDeposit}`);
    }
    if (Number(verifiedManual.maxDeposit) !== maxDeposit) {
      mismatches.push(`paymentSettings/manualUpi.maxDeposit expected ${maxDeposit}, got ${verifiedManual.maxDeposit}`);
    }
  }

  if (!verifiedGlobal) {
    mismatches.push('appSettings/global not readable after write');
  } else {
    if (verifiedGlobal.activePaymentGateway !== nextActive) {
      mismatches.push(`appSettings/global.activePaymentGateway expected ${nextActive}, got ${verifiedGlobal.activePaymentGateway}`);
    }
    if (Number(verifiedGlobal.minDeposit) !== minDeposit) {
      mismatches.push(`appSettings/global.minDeposit expected ${minDeposit}, got ${verifiedGlobal.minDeposit}`);
    }
    if (Number(verifiedGlobal.maxDeposit) !== maxDeposit) {
      mismatches.push(`appSettings/global.maxDeposit expected ${maxDeposit}, got ${verifiedGlobal.maxDeposit}`);
    }
  }

  if (mismatches.length > 0) {
    const verifyErr = new Error(
      `Firestore read-back verification failed: ${mismatches.join('; ')}`
    );
    (verifyErr as any).httpStatus = 502;
    (verifyErr as any).errorCode = 'FIRESTORE_VERIFICATION_FAILED';
    (verifyErr as any).detail = mismatches.join('; ');
    throw verifyErr;
  }

  const persistedQrImages = Array.isArray(verifiedManual?.qrImages)
    ? verifiedManual.qrImages
        .map((u: unknown) => String(u ?? '').trim())
        .filter((u: string) => u.startsWith('https://'))
    : sanitizedQrImages;

  const verifiedMinDeposit = Number(verifiedManual?.minDeposit ?? minDeposit);
  const verifiedMaxDeposit = Number(verifiedManual?.maxDeposit ?? maxDeposit);

  return {
    upiId,
    upiName,
    accountName: upiName,
    merchantName: upiName,
    qrCodeUrl,
    qrImageUrl: qrCodeUrl,
    upiQrUrl: qrCodeUrl,
    ...(persistedQrImages !== undefined ? { qrImages: persistedQrImages } : {}),
    paymentInstructions,
    instructions: paymentInstructions,
    supportEmail: resolvedSupport,
    supportContact: resolvedSupport,
    minDeposit: verifiedMinDeposit,
    maxDeposit: verifiedMaxDeposit,
    enabled: manualUpiEnabled,
    enableManualDeposit: manualUpiEnabled,
    activePaymentGateway: nextActive,
    manualUpiEnabled,
    updatedAt: nowIso,
    updatedBy,
    syncDiagnostics: {
      projectId: firebaseConfig.projectId,
      databaseId: FIRESTORE_DATABASE_ID,
      verifiedPaths: ['paymentSettings/manualUpi', 'appSettings/global'],
      manualUpiDocExists: true,
      globalDocExists: true,
      qrUrlIsHttps: Boolean(qrCodeUrl && qrCodeUrl.startsWith('https://')),
      lastVerifiedAt: nowIso,
      savedMinDeposit: verifiedMinDeposit,
      savedMaxDeposit: verifiedMaxDeposit,
      lastError: null
    }
  };
}

// ----------------- SERVER-AUTHORITATIVE ATOMIC DEPOSIT APPROVAL & REJECTION -----------------

const DEPOSIT_COLLECTIONS = [
  'deposits',
  'depositRequests',
  'deposit_requests',
  'manualDeposits',
  'upi_deposits',
  'wallet_deposits'
] as const;

async function findDepositDocFastServer(
  depositId: string,
  callerIdToken?: string
): Promise<{ rawData: Record<string, any> | null; targetCollection: string }> {
  // Check primary 'deposits' collection first (covers 99% of deposits in 1 single request)
  const primary = await readDocServer('deposits', depositId, callerIdToken);
  if (primary) {
    return { rawData: primary, targetCollection: 'deposits' };
  }
  // Check alias collections in parallel if not in primary collection
  const aliasCols = DEPOSIT_COLLECTIONS.slice(1);
  const aliasResults = await Promise.all(
    aliasCols.map(async (col) => ({
      col,
      docData: await readDocServer(col, depositId, callerIdToken).catch(() => null)
    }))
  );
  const found = aliasResults.find((r) => r.docData !== null);
  if (found && found.docData) {
    return { rawData: found.docData, targetCollection: found.col };
  }
  return { rawData: null, targetCollection: 'deposits' };
}

function normalizeStatusString(raw: Record<string, any>): 'pending' | 'approved' | 'rejected' {
  const s = String(
    raw.status || raw.approvalStatus || raw.paymentStatus || raw.payment_status || raw.state || 'pending'
  )
    .trim()
    .toLowerCase();
  if (['approved', 'verified', 'success', 'successful', 'completed', 'credited', 'paid'].includes(s)) {
    return 'approved';
  }
  if (['rejected', 'declined', 'failed', 'cancelled', 'canceled'].includes(s)) {
    return 'rejected';
  }
  return 'pending';
}

function extractDepositUserId(raw: Record<string, any>): string {
  return String(
    raw.userId || raw.uid || raw.playerUid || raw.playerId || raw.customerUid || ''
  ).trim();
}

function extractDepositAmount(raw: Record<string, any>): number {
  const n = Number(raw.amount ?? raw.depositAmount ?? raw.deposit_amount ?? raw.orderAmount ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function extractDepositUtr(raw: Record<string, any>): string {
  return String(
    raw.utrNumber || raw.utr || raw.utr_number || raw.referenceId || raw.providerReferenceId || '—'
  ).trim();
}

export interface DepositActionResult {
  ok: boolean;
  success: boolean;
  statusCode: number;
  alreadyProcessed?: boolean;
  depositId: string;
  collection?: string;
  userId?: string;
  utrNumber?: string;
  transactionId?: string;
  amount?: number;
  previousBalance?: number;
  newBalance?: number;
  creditedAt?: string;
  updatedAt?: string;
  status?: 'APPROVED' | 'REJECTED';
  message: string;
}

export async function approveManualUpiDepositServer(params: {
  depositId: string;
  adminUid: string;
  adminEmail: string;
  adminRemark?: string;
  callerIdToken?: string;
}): Promise<DepositActionResult> {
  const depositId = String(params.depositId || '').trim();
  if (!depositId || depositId.length > 128) {
    return { ok: false, success: false, statusCode: 400, depositId, message: 'Invalid deposit ID.' };
  }

  const safeId = sanitizeIdSegment(depositId);
  const txnId = `txn_dep_${safeId}`;
  const notifId = `notif_dep_app_${safeId}`;
  const cleanRemark = String(params.adminRemark || '').trim().slice(0, 300);
  const nowIso = new Date().toISOString();

  let targetCollection: string = 'deposits';
  let targetUserId = '';
  let depositAmount = 0;
  let depositUtr = '—';
  let previousBalance = 0;
  let newBalance = 0;
  let txnRecord: Record<string, any> | null = null;
  let prevRawStatus = 'pending';
  const normalizeUtrLockId = (rawUtr: string): string | null => {
    const cleaned = String(rawUtr || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    if (!cleaned || cleaned.length < 6 || cleaned === 'PENDINGPAYMENT') return null;
    return `utr_${cleaned.slice(0, 64)}`;
  };

  const evaluateDepositAndBuildWrites = (
    rawData: Record<string, any> | null,
    existingTxn: Record<string, any> | null,
    walletData: Record<string, any> | null
  ): { error?: DepositActionResult; walletPayload?: Record<string, unknown>; txnPayload?: Record<string, unknown>; depositUpdate?: Record<string, unknown>; notifPayload?: Record<string, unknown> } => {
    if (!rawData) {
      return {
        error: { ok: false, success: false, statusCode: 404, depositId, message: 'Deposit record not found.' }
      };
    }

    const normalizedStatus = normalizeStatusString(rawData);
    const alreadyCredited =
      rawData.balanceCredited === true ||
      rawData.balance_credited === true ||
      String(rawData.approvalStatus || '').toUpperCase() === 'APPROVED' ||
      normalizedStatus === 'approved' ||
      Boolean(existingTxn);

    if (alreadyCredited) {
      return {
        error: {
          ok: false,
          success: false,
          statusCode: 409,
          alreadyProcessed: true,
          depositId,
          message: 'Deposit has already been processed.'
        }
      };
    }

    if (normalizedStatus !== 'pending') {
      return {
        error: {
          ok: false,
          success: false,
          statusCode: 409,
          alreadyProcessed: true,
          depositId,
          message: 'Deposit has already been processed.'
        }
      };
    }

    const userId = extractDepositUserId(rawData);
    if (!userId || userId === '—') {
      return {
        error: {
          ok: false,
          success: false,
          statusCode: 400,
          depositId,
          message: 'Deposit does not belong to a valid user account.'
        }
      };
    }

    const amount = extractDepositAmount(rawData);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) {
      return {
        error: {
          ok: false,
          success: false,
          statusCode: 400,
          depositId,
          message: 'Invalid deposit amount.'
        }
      };
    }

    const utr = extractDepositUtr(rawData);
    const prevBal = Number(walletData?.mainBalance ?? 0) || 0;
    const nextBal = Number((prevBal + amount).toFixed(2));
    const prevTotalDeposits = Number(walletData?.totalDeposits ?? 0) || 0;

    targetUserId = userId;
    depositAmount = amount;
    depositUtr = utr;
    previousBalance = prevBal;
    newBalance = nextBal;
    prevRawStatus = String(rawData.status || 'pending');

    const walletPayload: Record<string, unknown> = {
      userId,
      mainBalance: nextBal,
      bonusBalance: Number(walletData?.bonusBalance ?? 0) || 0,
      winningBalance: Number(walletData?.winningBalance ?? 0) || 0,
      totalDeposits: Number((prevTotalDeposits + amount).toFixed(2)),
      totalWithdrawals: Number(walletData?.totalWithdrawals ?? 0) || 0,
      updatedAt: nowIso
    };

    const userEmail = String(rawData.userEmail || rawData.email || rawData.customerEmail || '');
    const txnPayload: Record<string, unknown> = {
      id: txnId,
      transactionId: txnId,
      userId,
      userEmail: userEmail && userEmail !== '—' ? userEmail : '',
      amount,
      walletType: 'main',
      transactionType: 'Deposit',
      type: 'deposit',
      paymentMethod: 'MANUAL UPI',
      source: 'manual_upi',
      previousBalance: prevBal,
      newBalance: nextBal,
      status: 'successful',
      reference: utr,
      relatedId: depositId,
      approvedBy: params.adminUid,
      approvedByEmail: params.adminEmail,
      adminRemark: cleanRemark || 'Approved by Admin (Manual UPI)',
      createdBy: params.adminUid,
      creditedAt: nowIso,
      createdAt: nowIso,
      timestamp: nowIso
    };
    txnRecord = txnPayload;

    const depositUpdate: Record<string, unknown> = {
      status: 'approved',
      approvalStatus: 'APPROVED',
      paymentMethod: 'MANUAL UPI',
      balanceCredited: true,
      transactionId: txnId,
      providerReferenceId: utr,
      verificationSource: `Manual UPI Admin Verified (${params.adminEmail || params.adminUid})`,
      approvedBy: params.adminUid,
      approvedByEmail: params.adminEmail,
      processedBy: params.adminUid,
      reviewedBy: params.adminEmail || params.adminUid,
      approvedAt: nowIso,
      creditedAt: nowIso,
      verifiedAt: nowIso,
      processedAt: nowIso,
      reviewedAt: nowIso,
      adminRemark: cleanRemark || 'Approved by Admin',
      updatedAt: nowIso
    };
    if (rawData.paymentStatus !== undefined) depositUpdate.paymentStatus = 'approved';
    if (rawData.payment_status !== undefined) depositUpdate.payment_status = 'approved';
    if (rawData.state !== undefined) depositUpdate.state = 'approved';
    if (rawData.isApproved !== undefined) depositUpdate.isApproved = true;

    const notifPayload: Record<string, unknown> = {
      id: notifId,
      userId,
      title: 'Deposit Approved',
      message: `Your Manual UPI deposit of ₹${amount} (UTR: ${utr}) has been approved and credited to your Main Balance.${cleanRemark ? ` Remark: ${cleanRemark}` : ''}`,
      type: 'deposit_approved',
      amount,
      utrNumber: utr,
      depositId,
      transactionId: txnId,
      adminRemark: cleanRemark || 'Approved by Admin',
      createdAt: nowIso,
      isRead: false
    };

    return { walletPayload, txnPayload, depositUpdate, notifPayload };
  };

  if (params.callerIdToken) {
    try {
      const [depLookup, existingTxn] = await Promise.all([
        findDepositDocFastServer(depositId, params.callerIdToken),
        readDocServer('transactions', txnId, params.callerIdToken)
      ]);
      const rawData = depLookup.rawData;
      targetCollection = depLookup.targetCollection;

      const userId = rawData ? extractDepositUserId(rawData) : '';
      const walletData =
        userId && userId !== '—'
          ? await readDocServer('wallets', userId, params.callerIdToken)
          : null;

      if (userId && userId !== '—' && !walletData) {
        const [userDoc, profileDoc] = await Promise.all([
          readDocServer('users', userId, params.callerIdToken).catch(() => null),
          readDocServer('profiles', userId, params.callerIdToken).catch(() => null)
        ]);
        if (!userDoc && !profileDoc) {
          return {
            ok: false,
            success: false,
            statusCode: 400,
            depositId,
            message: 'Deposit user account does not exist.'
          };
        }
      }

      const built = evaluateDepositAndBuildWrites(rawData, existingTxn, walletData);
      if (built.error) {
        return built.error;
      }

      const utrLockId = normalizeUtrLockId(depositUtr);
      let existingUtrLockForSameDeposit = false;
      if (utrLockId) {
        const existingUtrLock = await readDocServer('paymentIdempotency', utrLockId, params.callerIdToken).catch(() => null);
        if (existingUtrLock) {
          if (String(existingUtrLock.depositId || '') !== depositId) {
            return {
              ok: false,
              success: false,
              statusCode: 409,
              alreadyProcessed: true,
              depositId,
              message: `Duplicate UTR detected (${depositUtr}). This UTR was already approved on deposit ${existingUtrLock.depositId || 'another request'}.`
            };
          }
          existingUtrLockForSameDeposit = true;
        }
      }

      const ops: RestBatchWriteOp[] = [];
      if (utrLockId && !existingUtrLockForSameDeposit) {
        try {
          await writeDocRest(
            'paymentIdempotency',
            utrLockId,
            {
              id: utrLockId,
              type: 'deposit_utr',
              utrNumber: depositUtr,
              depositId,
              userId: targetUserId,
              amount: depositAmount,
              approvedBy: params.adminUid,
              createdAt: nowIso
            },
            params.callerIdToken,
            { merge: false, mustNotExist: true }
          );
        } catch (utrErr: any) {
          const utrMsg = utrErr instanceof Error ? utrErr.message : String(utrErr || '');
          const isPermissionDenied =
            utrErr?.httpStatus === 403 ||
            utrErr?.errorCode === 'PERMISSION_DENIED' ||
            utrErr?.errorCode === 'FIRESTORE_PERMISSION_DENIED' ||
            utrMsg.includes('PERMISSION_DENIED');
          if (!isPermissionDenied) {
            throw utrErr;
          }
          console.warn(
            `[ManualUPI Approve] paymentIdempotency/${utrLockId} write denied by live Firestore rules; continuing with deterministic transaction idempotency (${txnId}).`
          );
        }
      }
      if (built.txnPayload) {
        ops.push({
          col: 'transactions',
          id: txnId,
          data: built.txnPayload,
          merge: false,
          mustNotExist: true
        });
      }
      if (built.walletPayload) {
        ops.push({ col: 'wallets', id: targetUserId, data: built.walletPayload, merge: true });
      }
      if (built.depositUpdate) {
        ops.push({ col: targetCollection, id: depositId, data: built.depositUpdate, merge: true });
      }
      if (built.notifPayload) {
        ops.push({ col: 'notifications', id: notifId, data: built.notifPayload, merge: true });
      }

      await restExecuteBatchWrites(params.callerIdToken, ops);
    } catch (restErr: any) {
      const restMsg = restErr instanceof Error ? restErr.message : String(restErr || '');
      if (
        restErr?.httpStatus === 409 ||
        (restErr?.httpStatus === 400 &&
          (restMsg.includes('ALREADY_EXISTS') || restMsg.includes('FAILED_PRECONDITION'))) ||
        restMsg.includes('ALREADY_EXISTS') ||
        restMsg.includes('ABORTED')
      ) {
        return {
          ok: false,
          success: false,
          statusCode: 409,
          alreadyProcessed: true,
          depositId,
          message: 'Deposit has already been processed.'
        };
      }
      throw restErr;
    }
  } else {
    const txOutcome = await adminDb.runTransaction(async (tx) => {
      let activeRef = adminDb.collection('deposits').doc(depositId);
      let depSnap = await tx.get(activeRef);
      if (!depSnap.exists) {
        for (const col of DEPOSIT_COLLECTIONS.slice(1)) {
          const altRef = adminDb.collection(col).doc(depositId);
          const altSnap = await tx.get(altRef);
          if (altSnap.exists) {
            activeRef = altRef;
            depSnap = altSnap;
            targetCollection = col;
            break;
          }
        }
      }

      const rawData = depSnap.exists ? (depSnap.data() || null) : null;
      const txnRef = adminDb.collection('transactions').doc(txnId);
      const existingTxnSnap = await tx.get(txnRef);
      const userId = rawData ? extractDepositUserId(rawData) : '';
      const walletRef = userId && userId !== '—' ? adminDb.collection('wallets').doc(userId) : null;
      const walletSnap = walletRef ? await tx.get(walletRef) : null;

      if (userId && userId !== '—') {
        const userSnap = await tx.get(adminDb.collection('users').doc(userId));
        if (!userSnap.exists && !walletSnap?.exists) {
          const profileSnap = await tx.get(adminDb.collection('profiles').doc(userId));
          if (!profileSnap.exists) {
            return {
              ok: false,
              success: false,
              statusCode: 400,
              depositId,
              message: 'Deposit user account does not exist.'
            } as DepositActionResult;
          }
        }
      }

      const rawUtr = rawData ? extractDepositUtr(rawData) : '';
      const utrLockId = normalizeUtrLockId(rawUtr);
      const utrLockRef = utrLockId ? adminDb.collection('paymentIdempotency').doc(utrLockId) : null;
      const utrLockSnap = utrLockRef ? await tx.get(utrLockRef) : null;

      if (utrLockSnap?.exists && String(utrLockSnap.data()?.depositId || '') !== depositId) {
        return {
          ok: false,
          success: false,
          statusCode: 409,
          alreadyProcessed: true,
          depositId,
          message: `Duplicate UTR detected (${rawUtr}). This UTR has already been approved and credited.`
        } as DepositActionResult;
      }

      const built = evaluateDepositAndBuildWrites(
        rawData,
        existingTxnSnap.exists ? (existingTxnSnap.data() || {}) : null,
        walletSnap?.exists ? (walletSnap.data() || null) : null
      );

      if (built.error) {
        return built.error;
      }

      if (utrLockRef) {
        tx.create(utrLockRef, {
          id: utrLockId,
          type: 'deposit_utr',
          utrNumber: depositUtr,
          depositId,
          userId: targetUserId,
          amount: depositAmount,
          approvedBy: params.adminUid,
          createdAt: nowIso
        });
      }
      if (walletRef && built.walletPayload && built.txnPayload) {
        tx.set(walletRef, built.walletPayload, { merge: true });
        tx.create(txnRef, built.txnPayload);
      }
      if (built.depositUpdate) {
        tx.set(activeRef, built.depositUpdate, { merge: true });
      }
      if (built.notifPayload) {
        tx.set(adminDb.collection('notifications').doc(notifId), built.notifPayload, { merge: true });
      }

      return null;
    });

    if (txOutcome) {
      return txOutcome;
    }
  }

  // Non-blocking post-commit mirror syncs + immutable audit log (returns response immediately)
  const auditId = `aud_dep_app_${Date.now()}_${safeId.slice(0, 12)}`;
  const bgTasks: Promise<unknown>[] = [];
  if (targetUserId) {
    bgTasks.push(
      writeDocMergeServer(
        'users',
        targetUserId,
        { mainBalance: newBalance, updatedAt: nowIso },
        params.callerIdToken
      ).catch(() => {})
    );
  }
  if (txnRecord) {
    bgTasks.push(
      writeDocMergeServer('walletTransactions', txnId, txnRecord, params.callerIdToken).catch(() => {}),
      writeDocMergeServer('wallet_transactions', txnId, txnRecord, params.callerIdToken).catch(() => {})
    );
  }
  bgTasks.push(
    writeDocMergeServer(
      'auditLogs',
      auditId,
      {
        id: auditId,
        auditId,
        adminUid: params.adminUid,
        adminEmail: params.adminEmail,
        actionType: 'APPROVE_DEPOSIT',
        targetCollection,
        targetRecordId: depositId,
        reason: `Approved Manual UPI ₹${depositAmount} (UTR: ${depositUtr}) for user ${targetUserId}${cleanRemark ? ` — ${cleanRemark}` : ''}`,
        previousValues: { status: prevRawStatus, mainBalance: previousBalance },
        updatedValues: {
          status: 'approved',
          approvalStatus: 'APPROVED',
          balanceCredited: true,
          approvedBy: params.adminUid,
          creditedAt: nowIso,
          newBalance,
          transactionId: txnId
        },
        timestamp: nowIso
      },
      params.callerIdToken
    ).catch(() => {})
  );
  void Promise.all(bgTasks);

  return {
    ok: true,
    success: true,
    statusCode: 200,
    depositId,
    collection: targetCollection,
    userId: targetUserId,
    utrNumber: depositUtr,
    transactionId: txnId,
    amount: depositAmount,
    previousBalance,
    newBalance,
    creditedAt: nowIso,
    updatedAt: nowIso,
    status: 'APPROVED',
    message: `Deposit approved and ₹${depositAmount} credited to user's Main Balance.`
  };
}

export async function rejectManualUpiDepositServer(params: {
  depositId: string;
  adminUid: string;
  adminEmail: string;
  rejectionReason: string;
  callerIdToken?: string;
}): Promise<DepositActionResult> {
  const depositId = String(params.depositId || '').trim();
  const cleanReason = String(params.rejectionReason || '').trim().slice(0, 500);

  if (!depositId || depositId.length > 128) {
    return { ok: false, success: false, statusCode: 400, depositId, message: 'Invalid deposit ID.' };
  }
  if (!cleanReason) {
    return { ok: false, success: false, statusCode: 400, depositId, message: 'Rejection reason is required.' };
  }

  const safeId = sanitizeIdSegment(depositId);
  const notifId = `notif_dep_rej_${safeId}`;
  const nowIso = new Date().toISOString();

  let targetCollection: string = 'deposits';
  let targetUserId = '';
  let depositAmount = 0;
  let depositUtr = '—';
  let prevRawStatus = 'pending';

  const evaluateReject = (
    rawData: Record<string, any> | null
  ): { error?: DepositActionResult; depositUpdate?: Record<string, unknown>; notifPayload?: Record<string, unknown> } => {
    if (!rawData) {
      return {
        error: { ok: false, success: false, statusCode: 404, depositId, message: 'Deposit record not found.' }
      };
    }

    const normalizedStatus = normalizeStatusString(rawData);
    if (
      rawData.balanceCredited === true ||
      rawData.balance_credited === true ||
      normalizedStatus === 'approved' ||
      normalizedStatus === 'rejected'
    ) {
      return {
        error: {
          ok: false,
          success: false,
          statusCode: 409,
          alreadyProcessed: true,
          depositId,
          message: 'Deposit has already been processed.'
        }
      };
    }

    targetUserId = extractDepositUserId(rawData);
    depositAmount = extractDepositAmount(rawData);
    depositUtr = extractDepositUtr(rawData);
    prevRawStatus = String(rawData.status || 'pending');

    const depositUpdate: Record<string, unknown> = {
      status: 'rejected',
      approvalStatus: 'REJECTED',
      paymentMethod: 'MANUAL UPI',
      balanceCredited: false,
      rejectionReason: cleanReason,
      rejectReason: cleanReason,
      rejection_reason: cleanReason,
      adminRemark: cleanReason,
      processedBy: params.adminUid,
      rejectedBy: params.adminUid,
      rejectedByEmail: params.adminEmail,
      reviewedBy: params.adminEmail || params.adminUid,
      rejectedAt: nowIso,
      processedAt: nowIso,
      reviewedAt: nowIso,
      updatedAt: nowIso
    };
    if (rawData.paymentStatus !== undefined) depositUpdate.paymentStatus = 'rejected';
    if (rawData.payment_status !== undefined) depositUpdate.payment_status = 'rejected';
    if (rawData.state !== undefined) depositUpdate.state = 'rejected';
    if (rawData.reason !== undefined) depositUpdate.reason = cleanReason;
    if (rawData.isApproved !== undefined) depositUpdate.isApproved = false;

    const notifPayload =
      targetUserId && targetUserId !== '—'
        ? {
            id: notifId,
            userId: targetUserId,
            title: 'Deposit Rejected',
            message: `Your Manual UPI deposit request of ₹${depositAmount} (UTR: ${depositUtr}) was rejected. Reason: ${cleanReason}`,
            type: 'deposit_rejected',
            amount: depositAmount,
            utrNumber: depositUtr,
            depositId,
            rejectionReason: cleanReason,
            adminRemark: cleanReason,
            createdAt: nowIso,
            isRead: false
          }
        : undefined;

    return { depositUpdate, notifPayload };
  };

  if (params.callerIdToken) {
    const depLookup = await findDepositDocFastServer(depositId, params.callerIdToken);
    const rawData = depLookup.rawData;
    targetCollection = depLookup.targetCollection;

    const built = evaluateReject(rawData);
    if (built.error) {
      return built.error;
    }

    const ops: RestBatchWriteOp[] = [];
    if (built.depositUpdate) {
      ops.push({ col: targetCollection, id: depositId, data: built.depositUpdate, merge: true });
    }
    if (built.notifPayload) {
      ops.push({ col: 'notifications', id: notifId, data: built.notifPayload, merge: true });
    }

    await restExecuteBatchWrites(params.callerIdToken, ops);
  } else {
    const txOutcome = await adminDb.runTransaction(async (tx) => {
      let activeRef = adminDb.collection('deposits').doc(depositId);
      let depSnap = await tx.get(activeRef);
      if (!depSnap.exists) {
        for (const col of DEPOSIT_COLLECTIONS.slice(1)) {
          const altRef = adminDb.collection(col).doc(depositId);
          const altSnap = await tx.get(altRef);
          if (altSnap.exists) {
            activeRef = altRef;
            depSnap = altSnap;
            targetCollection = col;
            break;
          }
        }
      }

      const rawData = depSnap.exists ? (depSnap.data() || null) : null;
      const built = evaluateReject(rawData);
      if (built.error) return built.error;

      if (built.depositUpdate) {
        tx.set(activeRef, built.depositUpdate, { merge: true });
      }
      if (built.notifPayload) {
        tx.set(adminDb.collection('notifications').doc(notifId), built.notifPayload, { merge: true });
      }
      return null;
    });

    if (txOutcome) {
      return txOutcome;
    }
  }

  // Non-blocking audit log write
  const auditId = `aud_dep_rej_${Date.now()}_${safeId.slice(0, 12)}`;
  void writeDocMergeServer(
    'auditLogs',
    auditId,
    {
      id: auditId,
      auditId,
      adminUid: params.adminUid,
      adminEmail: params.adminEmail,
      actionType: 'REJECT_DEPOSIT',
      targetCollection,
      targetRecordId: depositId,
      reason: `Rejected Manual UPI deposit (UTR: ${depositUtr}): ${cleanReason}`,
      previousValues: { status: prevRawStatus },
      updatedValues: {
        status: 'rejected',
        approvalStatus: 'REJECTED',
        balanceCredited: false,
        rejectionReason: cleanReason,
        processedBy: params.adminUid,
        updatedAt: nowIso
      },
      timestamp: nowIso
    },
    params.callerIdToken
  ).catch(() => {});

  return {
    ok: true,
    success: true,
    statusCode: 200,
    depositId,
    collection: targetCollection,
    userId: targetUserId,
    utrNumber: depositUtr,
    amount: depositAmount,
    updatedAt: nowIso,
    status: 'REJECTED',
    message: 'Deposit rejected. Wallet was not credited and rejection reason was sent to the user.'
  };
}
