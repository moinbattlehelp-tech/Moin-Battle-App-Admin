import crypto from 'crypto';
import { initializeApp, getApps, getApp, cert, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getMessaging, type Messaging } from 'firebase-admin/messaging';
import firebaseConfig from '../../firebase-applet-config.json';

export type AdminCredentialsMode = 'service_account' | 'adc_only' | 'adc_fallback_after_cert_error';

export type AdminCredentialSource =
  | 'env_separate'
  | 'env_service_account_json'
  | 'none';

export interface ParsedServiceAccountResult {
  ok: boolean;
  source: AdminCredentialSource;
  projectId: string;
  clientEmail?: string;
  privateKey?: string;
  reason?: string;
  warning?: string;
}

const PROJECT_ID_RE = /^[a-z0-9][a-z0-9-]{4,28}[a-z0-9]$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function stripWrappingQuotesAndComma(raw: string): string {
  let value = raw.trim().replace(/,+$/, '').trim();
  for (let i = 0; i < 2; i += 1) {
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1).trim();
    }
  }
  return value;
}

/**
 * Safely normalizes PEM private keys from environment variables / JSON configs.
 * Handles escaped newlines, double-escaped newlines, CRLF, wrapping quotes,
 * trailing JSON commas, and single-line space-collapsed PEM bodies.
 */
export function normalizePrivateKey(rawKey?: string): string {
  if (!rawKey) return '';
  let key = stripWrappingQuotesAndComma(String(rawKey));
  if (!key) return '';

  // Handle URL-encoded newlines (%0A / %0D) if accidentally pasted encoded
  if (!key.includes('\n') && /%0[aAdD]/.test(key)) {
    try {
      key = decodeURIComponent(key);
    } catch {
      // keep raw value if not valid percent-encoding
    }
  }

  key = key
    .replace(/\\\\r\\\\n/g, '\n')
    .replace(/\\r\\n/g, '\n')
    .replace(/\\\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\\\r/g, '\n')
    .replace(/\\r/g, '\n')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\\u003d/gi, '=')
    .trim();

  // Reconstruct canonical PEM framing if spaces replaced newlines
  const pemMatch = key.match(
    /-----BEGIN (RSA PRIVATE KEY|PRIVATE KEY)-----([\s\S]*?)-----END \1-----/
  );
  if (pemMatch) {
    const label = pemMatch[1];
    const body = pemMatch[2].replace(/\s+/g, '');
    if (body.length > 0 && /^[A-Za-z0-9+/=]+$/.test(body)) {
      const lines = body.match(/.{1,64}/g) || [];
      return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
    }
  }

  return key;
}

function validatePrivateKeyPem(privateKey: string): { ok: boolean; reason?: string } {
  if (!privateKey) {
    return { ok: false, reason: 'missing_private_key' };
  }
  if (!/-----BEGIN (?:RSA )?PRIVATE KEY-----/.test(privateKey)) {
    return { ok: false, reason: 'missing_pem_begin_header' };
  }
  if (!/-----END (?:RSA )?PRIVATE KEY-----/.test(privateKey)) {
    return { ok: false, reason: 'missing_pem_end_header' };
  }
  try {
    const keyObj = crypto.createPrivateKey({ key: privateKey, format: 'pem' });
    if (keyObj.type !== 'private') {
      return { ok: false, reason: 'not_a_private_key' };
    }
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('unsupported') || msg.includes('bad base64')) {
      return { ok: false, reason: 'invalid_pem_body' };
    }
    return { ok: false, reason: 'private_key_crypto_parse_failed' };
  }
}

function parseServiceAccountJsonEnv(rawEnv?: string): {
  ok: boolean;
  data?: { projectId?: string; clientEmail?: string; privateKey?: string };
  reason?: string;
} {
  const raw = String(rawEnv || '').trim();
  if (!raw) return { ok: false, reason: 'missing_service_account_json' };

  const tryParseJson = (text: string): Record<string, any> | null => {
    try {
      let parsed: unknown = JSON.parse(text);
      // Handle double-encoded JSON string
      if (typeof parsed === 'string') {
        parsed = JSON.parse(parsed);
      }
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, any>;
      }
      return null;
    } catch {
      return null;
    }
  };

  let parsed = tryParseJson(raw);

  // Try outer-quote stripped form
  if (!parsed) {
    const stripped = stripWrappingQuotesAndComma(raw);
    if (stripped !== raw) {
      parsed = tryParseJson(stripped);
    }
  }

  // Try Base64-decoded JSON (common for Vercel/CI secret env vars)
  if (!parsed && /^[A-Za-z0-9+/=\s_-]+$/.test(raw) && raw.replace(/\s+/g, '').length >= 64) {
    try {
      const normalizedB64 = raw.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
      const decoded = Buffer.from(normalizedB64, 'base64').toString('utf8').trim();
      if (decoded.startsWith('{')) {
        parsed = tryParseJson(decoded);
      }
    } catch {
      // ignore invalid base64
    }
  }

  // Try escaping raw newlines accidentally pasted inside JSON string literals
  if (!parsed && raw.includes('{') && /[\r\n]/.test(raw)) {
    let inString = false;
    let escaped = false;
    let fixed = '';
    for (let i = 0; i < raw.length; i += 1) {
      const ch = raw[i];
      if (inString) {
        if (escaped) {
          fixed += ch;
          escaped = false;
        } else if (ch === '\\') {
          fixed += ch;
          escaped = true;
        } else if (ch === '"') {
          fixed += ch;
          inString = false;
        } else if (ch === '\r') {
          if (raw[i + 1] === '\n') i += 1;
          fixed += '\\n';
        } else if (ch === '\n') {
          fixed += '\\n';
        } else {
          fixed += ch;
        }
      } else {
        fixed += ch;
        if (ch === '"') {
          inString = true;
        }
      }
    }
    parsed = tryParseJson(fixed);
  }

  if (!parsed) {
    return { ok: false, reason: 'invalid_service_account_json' };
  }

  const projectId = String(parsed.project_id || parsed.projectId || '').trim();
  const clientEmail = String(parsed.client_email || parsed.clientEmail || '').trim();
  const privateKey = String(parsed.private_key || parsed.privateKey || '');

  return {
    ok: true,
    data: { projectId, clientEmail, privateKey }
  };
}

/**
 * Pure, testable credential resolver that never exposes secrets and never mixes
 * mismatched client_email / private_key values across different credential sources.
 */
export function resolveFirebaseAdminCredentials(
  env: NodeJS.ProcessEnv = process.env,
  fallbackProjectId: string = firebaseConfig.projectId || 'moinbattle'
): ParsedServiceAccountResult {
  const envProjectId = String(env.FIREBASE_PROJECT_ID || env.GOOGLE_CLOUD_PROJECT || '').trim();
  const resolvedFallbackProject = (envProjectId || fallbackProjectId || 'moinbattle').trim();

  const sepClientEmail = stripWrappingQuotesAndComma(String(env.FIREBASE_CLIENT_EMAIL || ''));
  const sepPrivateKeyRaw = String(env.FIREBASE_PRIVATE_KEY || '');
  const hasAnySeparate = Boolean(sepClientEmail || sepPrivateKeyRaw.trim());
  const hasServiceAccountJson = Boolean(String(env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim());

  const validateTriplet = (
    source: Exclude<AdminCredentialSource, 'none'>,
    candidateProjectId: string,
    candidateEmail: string,
    candidateRawKey: string
  ): ParsedServiceAccountResult => {
    const projectId = candidateProjectId.trim();
    const clientEmail = stripWrappingQuotesAndComma(candidateEmail);
    const privateKey = normalizePrivateKey(candidateRawKey);

    if (!projectId || !PROJECT_ID_RE.test(projectId)) {
      return {
        ok: false,
        source,
        projectId: resolvedFallbackProject,
        reason: 'invalid_project_id',
        warning: 'FIREBASE_PROJECT_ID format is invalid (expected lowercase project ID).'
      };
    }
    if (!clientEmail || !EMAIL_RE.test(clientEmail)) {
      return {
        ok: false,
        source,
        projectId,
        reason: 'invalid_client_email',
        warning: 'Service account client_email is missing or not a valid email address.'
      };
    }
    const keyCheck = validatePrivateKeyPem(privateKey);
    if (!keyCheck.ok) {
      return {
        ok: false,
        source,
        projectId,
        reason: keyCheck.reason || 'invalid_private_key',
        warning: `Service account private key validation failed (${keyCheck.reason || 'invalid_private_key'}).`
      };
    }
    return {
      ok: true,
      source,
      projectId,
      clientEmail,
      privateKey
    };
  };

  let sepFailure: ParsedServiceAccountResult | null = null;
  let jsonFailure: ParsedServiceAccountResult | null = null;

  // 1. Prefer a complete, valid FIREBASE_SERVICE_ACCOUNT_JSON triplet if present
  if (hasServiceAccountJson) {
    const parsedJson = parseServiceAccountJsonEnv(env.FIREBASE_SERVICE_ACCOUNT_JSON);
    if (parsedJson.ok && parsedJson.data) {
      const checked = validateTriplet(
        'env_service_account_json',
        parsedJson.data.projectId || resolvedFallbackProject,
        parsedJson.data.clientEmail || '',
        parsedJson.data.privateKey || ''
      );
      if (checked.ok) {
        return checked;
      }
      jsonFailure = checked;
    } else {
      jsonFailure = {
        ok: false,
        source: 'env_service_account_json',
        projectId: resolvedFallbackProject,
        reason: parsedJson.reason || 'invalid_service_account_json',
        warning: 'FIREBASE_SERVICE_ACCOUNT_JSON could not be parsed as valid JSON service account credentials.'
      };
    }
  }

  // 2. Otherwise check complete separate FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY pair
  if (hasAnySeparate) {
    if (sepClientEmail && sepPrivateKeyRaw.trim()) {
      const checked = validateTriplet(
        'env_separate',
        resolvedFallbackProject,
        sepClientEmail,
        sepPrivateKeyRaw
      );
      if (checked.ok) {
        return checked;
      }
      sepFailure = checked;
    } else {
      sepFailure = {
        ok: false,
        source: 'env_separate',
        projectId: resolvedFallbackProject,
        reason: sepClientEmail ? 'missing_private_key' : 'missing_client_email',
        warning: sepClientEmail
          ? 'FIREBASE_CLIENT_EMAIL is set but FIREBASE_PRIVATE_KEY is missing.'
          : 'FIREBASE_PRIVATE_KEY is set but FIREBASE_CLIENT_EMAIL is missing.'
      };
    }
  }

  if (jsonFailure) return jsonFailure;
  if (sepFailure) return sepFailure;

  return {
    ok: false,
    source: 'none',
    projectId: resolvedFallbackProject,
    reason: 'missing_env_vars',
    warning: 'Missing FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY.'
  };
}

let cachedApp: App | null = null;
let cachedCredentialsMode: AdminCredentialsMode = 'adc_only';
let cachedCredentialSource: AdminCredentialSource = 'none';
let cachedCredentialReason: string | null = null;
let cachedInitWarning: string | null = null;
let cachedProjectId: string =
  (process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || firebaseConfig.projectId || 'moinbattle').trim();

function buildSharedAdminApp(): App {
  if (cachedApp) return cachedApp;

  const existingApps = getApps();
  if (existingApps.length > 0) {
    cachedApp = getApp();
    if (!cachedProjectId && cachedApp.options?.projectId) {
      cachedProjectId = String(cachedApp.options.projectId);
    }
    return cachedApp;
  }

  const resolved = resolveFirebaseAdminCredentials(
    process.env,
    firebaseConfig.projectId || 'moinbattle'
  );
  cachedProjectId = resolved.projectId || 'moinbattle';
  cachedCredentialSource = resolved.source;

  if (resolved.ok && resolved.clientEmail && resolved.privateKey) {
    try {
      cachedApp = initializeApp({
        projectId: cachedProjectId,
        credential: cert({
          projectId: cachedProjectId,
          clientEmail: resolved.clientEmail,
          privateKey: resolved.privateKey
        })
      });
      cachedCredentialsMode = 'service_account';
      cachedCredentialReason = null;
      cachedInitWarning = null;
      return cachedApp;
    } catch (certErr) {
      const errName = certErr instanceof Error ? certErr.name : 'Error';
      cachedCredentialReason = 'cert_init_failed';
      cachedInitWarning = `cert_init_failed: ${errName}`;
      console.error(
        `[MOIN BATTLE] Firebase Admin cert() initialization failed (source: ${resolved.source}, error: ${errName}); falling back to projectId-only app for verifyIdToken.`
      );
      cachedApp = initializeApp({ projectId: cachedProjectId });
      cachedCredentialsMode = 'adc_fallback_after_cert_error';
      return cachedApp;
    }
  }

  cachedCredentialReason = resolved.reason || 'missing_env_vars';
  cachedInitWarning = resolved.warning || null;

  if (resolved.source === 'none') {
    console.warn(
      `[MOIN BATTLE] Firebase Admin startup check: ${resolved.warning} Using projectId-only app (sufficient for verifyIdToken).`
    );
    cachedCredentialsMode = 'adc_only';
  } else {
    console.warn(
      `[MOIN BATTLE] Firebase Admin credential validation failed (source: ${resolved.source}, reason: ${cachedCredentialReason}). Using projectId-only app (sufficient for verifyIdToken).`
    );
    cachedCredentialsMode = 'adc_fallback_after_cert_error';
  }

  cachedApp = initializeApp({ projectId: cachedProjectId });
  return cachedApp;
}

export const configuredFirestoreDbId =
  firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== '(default)'
    ? firebaseConfig.firestoreDatabaseId
    : undefined;

export function getSharedAdminApp(): App {
  return buildSharedAdminApp();
}

export function getSharedAdminFirestore(): Firestore {
  const app = buildSharedAdminApp();
  return configuredFirestoreDbId ? getFirestore(app, configuredFirestoreDbId) : getFirestore(app);
}

export function getSharedAdminAuth(): Auth {
  return getAuth(buildSharedAdminApp());
}

export function getSharedAdminMessaging(): Messaging {
  return getMessaging(buildSharedAdminApp());
}

export function getAdminRuntimeDiagnostics() {
  const sessionSecret = String(process.env.ADMIN_SESSION_SECRET || '').trim();
  const hasTwoStepEnv = Boolean(String(process.env.ADMIN_TWO_STEP_CODE || '').trim());
  const isVercel = Boolean(process.env.VERCEL);

  return {
    nodeVersion: process.version,
    runtime: isVercel ? 'vercel-serverless' : 'node-server',
    firebaseProjectId: cachedProjectId,
    adminCredentialsMode: cachedCredentialsMode,
    adminCredentialSource: cachedCredentialSource,
    ...(cachedCredentialReason ? { adminCredentialReason: cachedCredentialReason } : {}),
    hasAdminSessionSecret: sessionSecret.length >= 32,
    adminSessionSecretConfigured: sessionSecret.length > 0,
    twoStepEnvConfigured: hasTwoStepEnv,
    ...(cachedInitWarning ? { adminInitWarning: cachedInitWarning } : {})
  };
}
