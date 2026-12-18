import crypto from 'crypto';
import { initializeApp as initAdminApp, getApps as getAdminApps, getApp as getAdminApp } from 'firebase-admin/app';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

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

export interface GatewayRuntimeDeps {
  fetchFn?: typeof fetch;
  readDoc?: (col: string, id: string, callerIdToken?: string) => Promise<Record<string, any> | null>;
  writeDoc?: (
    col: string,
    id: string,
    data: Record<string, unknown>,
    callerIdToken?: string,
    options?: { merge?: boolean; mustNotExist?: boolean }
  ) => Promise<void>;
}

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

export function createGatewayError(
  message: string,
  errorCode = 'GATEWAY_ERROR',
  httpStatus = 400
): Error {
  const err = new Error(message);
  (err as any).httpStatus = httpStatus;
  (err as any).errorCode = errorCode;
  (err as any).detail = message;
  return err;
}

export function maskGatewaySecret(secret: string): string {
  const trimmed = String(secret || '').trim();
  if (!trimmed) return '';
  if (trimmed.length <= 6) return '••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function sanitizeIdSegment(raw: string): string {
  return String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
}

export function validateSafeGatewayRedirectUrl(raw: unknown): string {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:') {
      throw createGatewayError('Redirect / Callback URL must use https://.', 'INVALID_REDIRECT_URL', 400);
    }
    if (value.length > 512) {
      throw createGatewayError('Redirect / Callback URL must be 512 characters or fewer.', 'INVALID_REDIRECT_URL', 400);
    }
    return value;
  } catch (err) {
    if ((err as any)?.errorCode === 'INVALID_REDIRECT_URL') throw err;
    throw createGatewayError('Redirect / Callback URL must be a valid https:// URL.', 'INVALID_REDIRECT_URL', 400);
  }
}

export function sanitizeCustomerMobile(raw: unknown): string {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length === 10) return digits;
  if (digits.length > 10 && digits.startsWith('91')) return digits.slice(2, 12);
  if (digits.length >= 10) return digits.slice(-10);
  return '9999999999';
}

export function timingSafeEqualHex(providedHex: string, expectedHex: string): boolean {
  const a = String(providedHex || '').trim().toLowerCase();
  const b = String(expectedHex || '').trim().toLowerCase();
  if (!a || !b || a.length !== b.length || !/^[a-f0-9]+$/.test(a) || !/^[a-f0-9]+$/.test(b)) {
    return false;
  }
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

export function timingSafeEqualBase64(provided: string, expected: string): boolean {
  const a = String(provided || '').trim();
  const b = String(expected || '').trim();
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

export async function readDocGatewayServer(
  col: string,
  id: string,
  callerIdToken?: string,
  deps?: GatewayRuntimeDeps
): Promise<Record<string, any> | null> {
  if (deps?.readDoc) {
    return await deps.readDoc(col, id, callerIdToken);
  }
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
  const resp = await (deps?.fetchFn || fetch)(url, { headers });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    throw new Error(`Firestore read failed for ${col}/${id} (HTTP ${resp.status}).`);
  }
  const json = await resp.json();
  return fromFirestoreDoc(json);
}

export async function writeDocGatewayServer(
  col: string,
  id: string,
  data: Record<string, unknown>,
  callerIdToken?: string,
  options?: { merge?: boolean; mustNotExist?: boolean },
  deps?: GatewayRuntimeDeps
): Promise<void> {
  if (deps?.writeDoc) {
    return await deps.writeDoc(col, id, data, callerIdToken, options);
  }
  const cleanData: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) cleanData[k] = v;
  }

  if (!callerIdToken && !adminSdkDisabled) {
    try {
      const ref = adminDb.collection(col).doc(id);
      if (options?.mustNotExist) {
        await ref.create(cleanData);
      } else {
        await ref.set(cleanData, { merge: options?.merge ?? true });
      }
      return;
    } catch (err: any) {
      if (!isAdminSdkAuthError(err)) throw err;
    }
  }

  if (!callerIdToken) {
    throw createGatewayError(
      'Server database write unavailable without Firebase Admin credentials or verified bearer token.',
      'ADMIN_CREDENTIALS_MISSING',
      500
    );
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

  const resp = await (deps?.fetchFn || fetch)(url, {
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
    const err = new Error(`Firestore write failed for ${col}/${id} (HTTP ${resp.status}): ${text.slice(0, 300)}`);
    (err as any).httpStatus = resp.status;
    throw err;
  }
}

export async function creditGatewayOrderAtomically(params: {
  provider: 'PAYU' | 'RAZORPAY' | 'CASHFREE';
  gatewayName: string;
  orderId: string;
  orderDoc: Record<string, any>;
  providerReferenceId: string;
  verifiedBy: string;
  verificationSource: string;
  rawStatus: string;
  signatureVerified: boolean;
  webhookProcessed?: boolean;
  webhookEvent?: string;
  extraOrderFields?: Record<string, unknown>;
  callerIdToken?: string;
  deps?: GatewayRuntimeDeps;
}): Promise<{
  ok: boolean;
  statusCode: number;
  orderId: string;
  paymentStatus: 'SUCCESS';
  creditedToWallet: boolean;
  alreadyCredited: boolean;
  providerReferenceId: string;
  amount: number;
  newBalance?: number;
  message: string;
}> {
  const { orderId, orderDoc, provider, gatewayName, providerReferenceId } = params;
  const userId = String(orderDoc.userId || orderDoc.uid || '').trim();
  const orderAmount = Number(orderDoc.amount || 0);
  if (!userId || !Number.isFinite(orderAmount) || orderAmount <= 0) {
    throw createGatewayError('Order has invalid userId or amount.', 'INVALID_ORDER', 400);
  }

  const safeOrderId = sanitizeIdSegment(orderId);
  const providerPrefix = provider.toLowerCase();
  const lockId = `${providerPrefix}_${safeOrderId}`;
  const txnId = String(orderDoc.internalTxnId || orderDoc.transactionId || `txn_${providerPrefix}_${safeOrderId}`);
  const notifId = `notif_${providerPrefix}_${safeOrderId}`;
  const nowIso = new Date().toISOString();

  // Fast idempotency check
  const existingLock = await readDocGatewayServer(
    'paymentIdempotency',
    lockId,
    params.callerIdToken,
    params.deps
  ).catch(() => null);

  if (orderDoc.creditedToWallet === true || existingLock) {
    return {
      ok: true,
      statusCode: 200,
      orderId,
      paymentStatus: 'SUCCESS',
      creditedToWallet: true,
      alreadyCredited: true,
      providerReferenceId: String(orderDoc.providerReferenceId || providerReferenceId || orderId),
      amount: orderAmount,
      message: `${gatewayName} payment was already verified and credited to wallet (duplicate credit prevented).`
    };
  }

  // Acquire strict atomic transaction via Admin SDK when available and no custom mock deps injected
  if (!params.callerIdToken && !adminSdkDisabled && !params.deps?.writeDoc && !params.deps?.readDoc) {
    try {
      const txResult = await adminDb.runTransaction(async (tx) => {
        const lockRef = adminDb.collection('paymentIdempotency').doc(lockId);
        const walletRef = adminDb.collection('wallets').doc(userId);
        const userRef = adminDb.collection('users').doc(userId);
        const orderRef = adminDb.collection('paymentOrders').doc(orderId);
        const txnRef = adminDb.collection('transactions').doc(txnId);
        const notifRef = adminDb.collection('notifications').doc(notifId);
        const auditRef = adminDb.collection('auditLogs').doc(`audit_${lockId}`);

        const [lockSnap, walletSnap, userSnap, freshOrderSnap] = await Promise.all([
          tx.get(lockRef),
          tx.get(walletRef),
          tx.get(userRef),
          tx.get(orderRef)
        ]);

        if (lockSnap.exists || freshOrderSnap.data()?.creditedToWallet === true) {
          return {
            alreadyCredited: true,
            newBalance: Number(walletSnap.data()?.mainBalance || 0)
          };
        }

        const walletData = walletSnap.exists ? walletSnap.data() || {} : {};
        const userData = userSnap.exists ? userSnap.data() || {} : null;

        const prevMain = Number(walletData.mainBalance ?? userData?.mainBalance ?? 0) || 0;
        const prevBonus = Number(walletData.bonusBalance ?? userData?.bonusBalance ?? 0) || 0;
        const prevWin = Number(walletData.winningBalance ?? userData?.winningBalance ?? 0) || 0;
        const prevTotalDeposits = Number(walletData.totalDeposits ?? 0) || 0;
        const prevTotalWithdrawals = Number(walletData.totalWithdrawals ?? 0) || 0;
        const nextMain = Number((prevMain + orderAmount).toFixed(2));
        const nextTotalDeposits = Number((prevTotalDeposits + orderAmount).toFixed(2));
        const nextWalletTotal = Number((nextMain + prevBonus + prevWin).toFixed(2));

        tx.create(lockRef, {
          id: lockId,
          type: `${providerPrefix}_deposit`,
          provider,
          gatewayName,
          orderId,
          userId,
          amount: orderAmount,
          providerReferenceId,
          transactionId: txnId,
          verifiedBy: params.verifiedBy,
          verificationSource: params.verificationSource,
          creditedAt: nowIso
        });

        tx.set(
          walletRef,
          {
            userId,
            mainBalance: nextMain,
            bonusBalance: prevBonus,
            winningBalance: prevWin,
            totalDeposits: nextTotalDeposits,
            totalWithdrawals: prevTotalWithdrawals,
            updatedAt: nowIso
          },
          { merge: true }
        );

        if (userData) {
          tx.set(
            userRef,
            {
              mainBalance: nextMain,
              walletBalance: nextWalletTotal,
              updatedAt: nowIso
            },
            { merge: true }
          );
        }

        tx.set(
          txnRef,
          {
            id: txnId,
            transactionId: txnId,
            userId,
            userEmail: String(orderDoc.userEmail || userData?.email || ''),
            amount: orderAmount,
            walletType: 'main',
            transactionType: 'Deposit',
            type: 'deposit',
            paymentMethod: provider,
            provider,
            gatewayName,
            previousBalance: prevMain,
            newBalance: nextMain,
            status: 'successful',
            reference: `${gatewayName} Deposit (${orderId} · Ref: ${providerReferenceId})`,
            relatedId: orderId,
            orderId,
            providerReferenceId,
            createdBy: params.verifiedBy,
            timestamp: nowIso,
            createdAt: nowIso,
            updatedAt: nowIso
          },
          { merge: true }
        );

        tx.set(
          orderRef,
          {
            ...(params.extraOrderFields || {}),
            status: 'captured',
            orderStatus: 'SUCCESS',
            rawStatus: params.rawStatus,
            providerReferenceId,
            paymentId: providerReferenceId,
            creditedToWallet: true,
            verificationStatus: 'VERIFIED',
            signatureVerified: params.signatureVerified,
            webhookProcessed: Boolean(params.webhookProcessed ?? orderDoc.webhookProcessed),
            ...(params.webhookEvent ? { webhookEvent: params.webhookEvent } : {}),
            verificationSource: params.verificationSource,
            verifiedAt: nowIso,
            updatedAt: nowIso
          },
          { merge: true }
        );

        tx.set(
          notifRef,
          {
            id: notifId,
            userId,
            title: 'Deposit Successful',
            message: `₹${orderAmount.toFixed(2)} added to your Main Wallet via ${gatewayName} (Order: ${orderId}).`,
            type: 'deposit_approved',
            amount: orderAmount,
            orderId,
            createdAt: nowIso,
            isRead: false
          },
          { merge: true }
        );

        tx.set(
          auditRef,
          {
            id: `audit_${lockId}`,
            action: `${provider}_PAYMENT_CREDITED`,
            targetCollection: 'paymentOrders',
            targetId: orderId,
            adminUid: params.verifiedBy,
            details: `${gatewayName} verified ₹${orderAmount.toFixed(2)} for user ${userId} (source: ${params.verificationSource})`,
            timestamp: nowIso
          },
          { merge: true }
        );

        return { alreadyCredited: false, newBalance: nextMain };
      });

      return {
        ok: true,
        statusCode: 200,
        orderId,
        paymentStatus: 'SUCCESS',
        creditedToWallet: true,
        alreadyCredited: txResult.alreadyCredited,
        providerReferenceId,
        amount: orderAmount,
        newBalance: txResult.newBalance,
        message: txResult.alreadyCredited
          ? `${gatewayName} payment was already credited to wallet.`
          : `₹${orderAmount.toFixed(2)} verified via ${gatewayName} and credited to Main Wallet.`
      };
    } catch (err: any) {
      if (!isAdminSdkAuthError(err)) throw err;
    }
  }

  // Fallback (REST API or Injectable In-Memory Store for Tests): strict precondition lock before writes
  try {
    await writeDocGatewayServer(
      'paymentIdempotency',
      lockId,
      {
        id: lockId,
        type: `${providerPrefix}_deposit`,
        provider,
        gatewayName,
        orderId,
        userId,
        amount: orderAmount,
        providerReferenceId,
        transactionId: txnId,
        verifiedBy: params.verifiedBy,
        verificationSource: params.verificationSource,
        creditedAt: nowIso
      },
      params.callerIdToken,
      { merge: false, mustNotExist: true },
      params.deps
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
        providerReferenceId,
        amount: orderAmount,
        message: `${gatewayName} payment was already credited (concurrent duplicate credit blocked).`
      };
    }
    throw lockErr;
  }

  const [walletDoc, userDoc] = await Promise.all([
    readDocGatewayServer('wallets', userId, params.callerIdToken, params.deps).catch(() => null),
    readDocGatewayServer('users', userId, params.callerIdToken, params.deps).catch(() => null)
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
    writeDocGatewayServer(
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
      { merge: true },
      params.deps
    ),
    ...(userDoc
      ? [
          writeDocGatewayServer(
            'users',
            userId,
            {
              mainBalance: nextMain,
              walletBalance: nextWalletTotal,
              updatedAt: nowIso
            },
            params.callerIdToken,
            { merge: true },
            params.deps
          )
        ]
      : []),
    writeDocGatewayServer(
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
        paymentMethod: provider,
        provider,
        gatewayName,
        previousBalance: prevMain,
        newBalance: nextMain,
        status: 'successful',
        reference: `${gatewayName} Deposit (${orderId} · Ref: ${providerReferenceId})`,
        relatedId: orderId,
        orderId,
        providerReferenceId,
        createdBy: params.verifiedBy,
        timestamp: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso
      },
      params.callerIdToken,
      { merge: true },
      params.deps
    ),
    writeDocGatewayServer(
      'paymentOrders',
      orderId,
      {
        ...(params.extraOrderFields || {}),
        status: 'captured',
        orderStatus: 'SUCCESS',
        rawStatus: params.rawStatus,
        providerReferenceId,
        paymentId: providerReferenceId,
        creditedToWallet: true,
        verificationStatus: 'VERIFIED',
        signatureVerified: params.signatureVerified,
        webhookProcessed: Boolean(params.webhookProcessed ?? orderDoc.webhookProcessed),
        ...(params.webhookEvent ? { webhookEvent: params.webhookEvent } : {}),
        verificationSource: params.verificationSource,
        verifiedAt: nowIso,
        updatedAt: nowIso
      },
      params.callerIdToken,
      { merge: true },
      params.deps
    ),
    writeDocGatewayServer(
      'notifications',
      notifId,
      {
        id: notifId,
        userId,
        title: 'Deposit Successful',
        message: `₹${orderAmount.toFixed(2)} added to your Main Wallet via ${gatewayName} (Order: ${orderId}).`,
        type: 'deposit_approved',
        amount: orderAmount,
        orderId,
        createdAt: nowIso,
        isRead: false
      },
      params.callerIdToken,
      { merge: true },
      params.deps
    ),
    writeDocGatewayServer(
      'auditLogs',
      `audit_${lockId}`,
      {
        id: `audit_${lockId}`,
        action: `${provider}_PAYMENT_CREDITED`,
        targetCollection: 'paymentOrders',
        targetId: orderId,
        adminUid: params.verifiedBy,
        details: `${gatewayName} verified ₹${orderAmount.toFixed(2)} for user ${userId} (source: ${params.verificationSource})`,
        timestamp: nowIso
      },
      params.callerIdToken,
      { merge: true },
      params.deps
    )
  ]);

  return {
    ok: true,
    statusCode: 200,
    orderId,
    paymentStatus: 'SUCCESS',
    creditedToWallet: true,
    alreadyCredited: false,
    providerReferenceId,
    amount: orderAmount,
    newBalance: nextMain,
    message: `₹${orderAmount.toFixed(2)} verified via ${gatewayName} and credited to Main Wallet.`
  };
}
