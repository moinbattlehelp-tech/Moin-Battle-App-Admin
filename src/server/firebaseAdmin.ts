import { initializeApp, getApps, getApp, cert, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getMessaging, type Messaging } from 'firebase-admin/messaging';
import firebaseConfig from '../../firebase-applet-config.json';

export type AdminCredentialsMode = 'service_account' | 'adc_only' | 'adc_fallback_after_cert_error';

function normalizePrivateKey(rawKey?: string): string {
  if (!rawKey) return '';
  let key = rawKey.trim();
  if (
    (key.startsWith('"') && key.endsWith('"')) ||
    (key.startsWith("'") && key.endsWith("'"))
  ) {
    key = key.slice(1, -1);
  }
  return key.replace(/\\n/g, '\n');
}

let cachedApp: App | null = null;
let cachedCredentialsMode: AdminCredentialsMode = 'adc_only';
let cachedInitWarning: string | null = null;
let cachedProjectId: string =
  (process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || firebaseConfig.projectId || 'moinbattle').trim();

function buildSharedAdminApp(): App {
  if (cachedApp) return cachedApp;

  const existingApps = getApps();
  if (existingApps.length > 0) {
    cachedApp = getApp();
    return cachedApp;
  }

  const rawEnvProjectId = (process.env.FIREBASE_PROJECT_ID || '').trim();
  const rawEnvClientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
  const rawEnvPrivateKey = normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY);

  let projectId =
    rawEnvProjectId || (process.env.GOOGLE_CLOUD_PROJECT || firebaseConfig.projectId || 'moinbattle').trim();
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
      cachedInitWarning = 'FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON.';
      console.warn('[MOIN BATTLE] FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON; using projectId-only initialization.');
    }
  }

  cachedProjectId = projectId || 'moinbattle';

  if (projectId && clientEmail && privateKey) {
    if (!privateKey.includes('BEGIN PRIVATE KEY')) {
      cachedInitWarning = 'FIREBASE_PRIVATE_KEY does not contain a valid PEM BEGIN PRIVATE KEY header.';
      console.warn('[MOIN BATTLE] Warning:', cachedInitWarning);
    }
    try {
      cachedApp = initializeApp({
        projectId: cachedProjectId,
        credential: cert({
          projectId: cachedProjectId,
          clientEmail,
          privateKey
        })
      });
      cachedCredentialsMode = 'service_account';
      return cachedApp;
    } catch (certErr) {
      cachedInitWarning =
        certErr instanceof Error ? `cert_init_failed: ${certErr.name}` : 'cert_init_failed';
      console.error(
        '[MOIN BATTLE] Failed to initialize Firebase Admin with service account cert; falling back to projectId-only app for verifyIdToken:',
        certErr instanceof Error ? certErr.message : String(certErr)
      );
      cachedApp = initializeApp({ projectId: cachedProjectId });
      cachedCredentialsMode = 'adc_fallback_after_cert_error';
      return cachedApp;
    }
  }

  const missing: string[] = [];
  if (!rawEnvProjectId) missing.push('FIREBASE_PROJECT_ID');
  if (!rawEnvClientEmail) missing.push('FIREBASE_CLIENT_EMAIL');
  if (!rawEnvPrivateKey) missing.push('FIREBASE_PRIVATE_KEY');
  if (missing.length > 0 && !rawServiceAccountJson) {
    console.warn(
      `[MOIN BATTLE] Firebase Admin startup check: Missing ${missing.join(', ')}. Using projectId-only app (sufficient for verifyIdToken).`
    );
  }

  cachedApp = initializeApp({ projectId: cachedProjectId });
  cachedCredentialsMode = 'adc_only';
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
    hasAdminSessionSecret: sessionSecret.length >= 32,
    adminSessionSecretConfigured: sessionSecret.length > 0,
    twoStepEnvConfigured: hasTwoStepEnv,
    ...(cachedInitWarning ? { adminInitWarning: cachedInitWarning } : {})
  };
}
