import crypto from 'crypto';
import { onRequest } from 'firebase-functions/v2/https';
import { setGlobalOptions } from 'firebase-functions/v2';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

// Pin all Cloud Functions to region asia-south1 for existing Firebase project: moinbattle
setGlobalOptions({ region: 'asia-south1', maxInstances: 20 });

initializeApp();
const db = getFirestore();
const auth = getAuth();

// Official Lumoupi API Base URL (https://lumoupi.online/api-docs)
// IMPORTANT: Never use https://api.lumoupi.online (SSL error).
const LUMOUPI_API_BASE_URL = 'https://lumoupi.online/api/v1';

interface LumoupiCreds {
  publicKey: string;
  secretKey: string;
}

async function getLumoupiCredentials(): Promise<LumoupiCreds> {
  const snap = await db.collection('paymentSettingsSecrets').doc('lumoupi').get();
  const data = snap.exists ? snap.data() || {} : {};
  return {
    publicKey: String(data.publicKey || process.env.LUMOUPI_PUBLIC_KEY || '').trim(),
    secretKey: String(data.secretKey || process.env.LUMOUPI_SECRET_KEY || '').trim()
  };
}

function verifyHmacSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  secretKey: string
): boolean {
  if (!rawBody || !signatureHeader || !secretKey) return false;
  const cleaned = signatureHeader.trim();
  const providedHex = cleaned.toLowerCase().startsWith('sha256=')
    ? cleaned.slice(7).trim().toLowerCase()
    : cleaned.toLowerCase();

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

async function callLumoupiApi(
  path: string,
  options?: { method?: 'GET' | 'POST'; body?: Record<string, unknown> }
): Promise<{ ok: boolean; status: number; json: any }> {
  const safePath = path.startsWith('/') ? path : `/${path}`;
  const url = new URL(`${LUMOUPI_API_BASE_URL}${safePath}`);
  if (url.origin !== 'https://lumoupi.online' || !url.pathname.startsWith('/api/v1/')) {
    throw new Error('Blocked invalid Lumoupi API URL.');
  }

  const resp = await fetch(url.toString(), {
    method: options?.method || 'GET',
    headers: {
      Accept: 'application/json',
      ...(options?.body ? { 'Content-Type': 'application/json' } : {})
    },
    body: options?.body ? JSON.stringify(options.body) : undefined
  });

  const text = await resp.text().catch(() => '');
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { ok: resp.ok, status: resp.status, json };
}

function classifyStatus(raw: any): { state: 'success' | 'failed' | 'pending'; rawStatus: string; utr?: string; paidAmount?: number } {
  const result = raw?.result || raw?.data || raw || {};
  const statusStr = String(
    result?.payment_status || result?.order_status || result?.status || raw?.payment_status || raw?.status || 'pending'
  )
    .trim()
    .toLowerCase();
  const utr = String(result?.utr || raw?.utr || '').trim() || undefined;
  const amt = Number(result?.amount ?? raw?.amount);
  const paidAmount = Number.isFinite(amt) && amt > 0 ? amt : undefined;

  if (['success', 'successful', 'paid', 'completed', 'captured', 'verified'].includes(statusStr)) {
    return { state: 'success', rawStatus: statusStr.toUpperCase(), utr, paidAmount };
  }
  if (['failed', 'failure', 'expired', 'cancelled', 'canceled', 'rejected'].includes(statusStr)) {
    return { state: 'failed', rawStatus: statusStr.toUpperCase(), utr, paidAmount };
  }
  return { state: 'pending', rawStatus: statusStr.toUpperCase() || 'PENDING', utr, paidAmount };
}

async function verifyAndCreditOrder(params: {
  orderId: string;
  utr?: string;
  verifiedBy: string;
  source: 'lumoupi_api_verify' | 'lumoupi_webhook';
  signatureVerified?: boolean;
  webhookEvent?: string;
}) {
  const orderRef = db.collection('paymentOrders').doc(params.orderId);
  const orderSnap = await orderRef.get();
  if (!orderSnap.exists) {
    return { ok: false, statusCode: 404, message: 'Order not found.' };
  }
  const orderData = orderSnap.data() || {};

  if (params.utr) {
    await callLumoupiApi('/verify', {
      method: 'POST',
      body: { order_id: params.orderId, utr: params.utr }
    }).catch(() => null);
  }

  const statusResp = await callLumoupiApi(`/status?order_id=${encodeURIComponent(params.orderId)}`);
  if (!statusResp.json) {
    return { ok: false, statusCode: 502, message: 'Unable to reach Lumoupi status API.' };
  }

  const classified = classifyStatus(statusResp.json);
  const nowIso = new Date().toISOString();
  const resolvedUtr = classified.utr || params.utr || String(orderData.utrNumber || '');

  if (classified.state === 'pending') {
    await orderRef.set({ rawStatus: classified.rawStatus, updatedAt: nowIso }, { merge: true });
    return { ok: true, statusCode: 200, paymentStatus: 'PENDING', creditedToWallet: false, message: 'Payment still pending.' };
  }

  if (classified.state === 'failed') {
    await orderRef.set(
      {
        status: 'failed',
        orderStatus: 'FAILED',
        rawStatus: classified.rawStatus,
        verificationStatus: 'FAILED',
        updatedAt: nowIso
      },
      { merge: true }
    );
    return { ok: true, statusCode: 200, paymentStatus: 'FAILED', creditedToWallet: false, message: 'Payment failed.' };
  }

  const userId = String(orderData.userId || '').trim();
  const amount = Number(orderData.amount || 0);
  if (!userId || !Number.isFinite(amount) || amount <= 0) {
    return { ok: false, statusCode: 400, message: 'Invalid order userId or amount.' };
  }
  if (classified.paidAmount !== undefined && Math.abs(classified.paidAmount - amount) > 0.01) {
    return { ok: false, statusCode: 409, message: 'Amount mismatch with Lumoupi API.' };
  }

  const safeId = params.orderId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
  const lockRef = db.collection('paymentIdempotency').doc(`lumoupi_${safeId}`);
  const walletRef = db.collection('wallets').doc(userId);
  const userRef = db.collection('users').doc(userId);
  const txnId = String(orderData.internalTxnId || `txn_lumoupi_${safeId}`);
  const txnRef = db.collection('transactions').doc(txnId);
  const notifRef = db.collection('notifications').doc(`notif_lumoupi_${safeId}`);

  const txResult = await db.runTransaction(async (tx) => {
    const [lockSnap, walletSnap, userSnap] = await Promise.all([
      tx.get(lockRef),
      tx.get(walletRef),
      tx.get(userRef)
    ]);

    if (lockSnap.exists) {
      return { alreadyCredited: true, newBalance: Number(walletSnap.data()?.mainBalance || 0) };
    }

    const walletData = walletSnap.exists ? walletSnap.data() || {} : {};
    const userData = userSnap.exists ? userSnap.data() || {} : null;

    const prevMain = Number(walletData.mainBalance ?? userData?.mainBalance ?? 0) || 0;
    const prevBonus = Number(walletData.bonusBalance ?? userData?.bonusBalance ?? 0) || 0;
    const prevWin = Number(walletData.winningBalance ?? userData?.winningBalance ?? 0) || 0;
    const prevTotalDeposits = Number(walletData.totalDeposits ?? 0) || 0;
    const nextMain = Number((prevMain + amount).toFixed(2));

    tx.create(lockRef, {
      id: `lumoupi_${safeId}`,
      type: 'lumoupi_deposit',
      provider: 'LUMOUPI',
      orderId: params.orderId,
      userId,
      amount,
      utrNumber: resolvedUtr,
      transactionId: txnId,
      verifiedBy: params.verifiedBy,
      verificationSource: params.source,
      creditedAt: nowIso
    });

    tx.set(
      walletRef,
      {
        userId,
        mainBalance: nextMain,
        bonusBalance: prevBonus,
        winningBalance: prevWin,
        totalDeposits: Number((prevTotalDeposits + amount).toFixed(2)),
        totalWithdrawals: Number(walletData.totalWithdrawals ?? 0) || 0,
        updatedAt: nowIso
      },
      { merge: true }
    );

    if (userData) {
      tx.set(
        userRef,
        {
          mainBalance: nextMain,
          walletBalance: Number((nextMain + prevBonus + prevWin).toFixed(2)),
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
        userEmail: String(orderData.userEmail || userData?.email || ''),
        amount,
        walletType: 'main',
        transactionType: 'Deposit',
        type: 'deposit',
        paymentMethod: 'LUMOUPI UPI',
        provider: 'LUMOUPI',
        previousBalance: prevMain,
        newBalance: nextMain,
        status: 'successful',
        reference: `Lumoupi UPI Deposit (${params.orderId}${resolvedUtr ? ` · UTR: ${resolvedUtr}` : ''})`,
        relatedId: params.orderId,
        orderId: params.orderId,
        utrNumber: resolvedUtr,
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
        status: 'captured',
        orderStatus: 'SUCCESS',
        rawStatus: classified.rawStatus,
        utrNumber: resolvedUtr,
        providerReferenceId: resolvedUtr || params.orderId,
        creditedToWallet: true,
        verificationStatus: 'VERIFIED',
        signatureVerified: Boolean(params.signatureVerified ?? orderData.signatureVerified),
        webhookProcessed: params.source === 'lumoupi_webhook' ? true : Boolean(orderData.webhookProcessed),
        ...(params.webhookEvent ? { webhookEvent: params.webhookEvent } : {}),
        verificationSource: params.source,
        verifiedAt: nowIso,
        updatedAt: nowIso
      },
      { merge: true }
    );

    tx.set(
      notifRef,
      {
        id: `notif_lumoupi_${safeId}`,
        userId,
        title: 'Deposit Credited (Lumoupi UPI)',
        message: `₹${amount.toFixed(2)} has been verified and credited to your main wallet (Order: ${params.orderId}).`,
        type: 'deposit_approved',
        amount,
        orderId: params.orderId,
        isPublished: true,
        isActive: true,
        status: 'published',
        read: false,
        isRead: false,
        createdAt: nowIso
      },
      { merge: true }
    );

    return { alreadyCredited: false, newBalance: nextMain };
  });

  return {
    ok: true,
    statusCode: 200,
    orderId: params.orderId,
    paymentStatus: 'SUCCESS',
    creditedToWallet: true,
    alreadyCredited: txResult.alreadyCredited,
    newBalance: txResult.newBalance,
    utrNumber: resolvedUtr || undefined,
    message: txResult.alreadyCredited
      ? 'Payment was already credited (duplicate credit prevented).'
      : `Payment verified and ₹${amount.toFixed(2)} credited to wallet.`
  };
}

/**
 * 1. Create Lumoupi UPI Payment Order (region: asia-south1)
 * POST https://asia-south1-moinbattle.cloudfunctions.net/createLumoupiOrder
 */
export const createLumoupiOrder = onRequest({ region: 'asia-south1', cors: true }, async (req: any, res: any) => {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, message: 'Method not allowed' });
    return;
  }

  const authHeader = String(req.headers.authorization || '');
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ ok: false, message: 'Firebase ID token is required.' });
    return;
  }

  let decoded;
  try {
    decoded = await auth.verifyIdToken(token);
  } catch {
    res.status(401).json({ ok: false, message: 'Invalid Firebase ID token.' });
    return;
  }

  const amount = Number(req.body?.amount);
  const mobile = String(req.body?.customerMobile || req.body?.phone || '9999999999')
    .replace(/[^\d]/g, '')
    .slice(-10) || '9999999999';

  const [publicSnap, globalSnap, creds] = await Promise.all([
    db.collection('paymentSettings').doc('lumoupi').get(),
    db.collection('appSettings').doc('global').get(),
    getLumoupiCredentials()
  ]);

  const activeGateway = String(globalSnap.data()?.activePaymentGateway || '');
  if (activeGateway !== 'lumoupi') {
    res.status(400).json({ ok: false, message: 'Lumoupi UPI Gateway is not currently active.' });
    return;
  }

  const minDeposit = Number(publicSnap.data()?.minDeposit ?? 50);
  const maxDeposit = Number(publicSnap.data()?.maxDeposit ?? 50000);
  if (!Number.isFinite(amount) || amount < minDeposit || amount > maxDeposit) {
    res.status(400).json({ ok: false, message: `Deposit amount must be between ₹${minDeposit} and ₹${maxDeposit}.` });
    return;
  }
  if (!creds.publicKey || !creds.secretKey) {
    res.status(503).json({ ok: false, message: 'Lumoupi credentials are not configured.' });
    return;
  }

  const orderId = `MOIN${Date.now()}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const internalTxnId = `txn_lumoupi_${orderId}`;
  const redirectUrl = String(publicSnap.data()?.redirectUrl || 'https://moinbattle.web.app/deposit-success');

  const apiResp = await callLumoupiApi('/pay', {
    method: 'POST',
    body: {
      public_key: creds.publicKey,
      secret_key: creds.secretKey,
      amount: amount.toFixed(2),
      order_id: orderId,
      customer_mobile: mobile,
      redirect_url: redirectUrl
    }
  });

  const paymentUrl = String(apiResp.json?.result?.payment_url || apiResp.json?.payment_url || '').trim();
  if (!apiResp.ok || String(apiResp.json?.status || '').toLowerCase() !== 'success' || !paymentUrl) {
    res.status(502).json({
      ok: false,
      message: String(apiResp.json?.message || 'Lumoupi payment creation failed.')
    });
    return;
  }

  const nowIso = new Date().toISOString();
  await db.collection('paymentOrders').doc(orderId).set({
    id: orderId,
    orderId,
    internalTxnId,
    transactionId: internalTxnId,
    userId: decoded.uid,
    userEmail: String(decoded.email || ''),
    userName: String(req.body?.userName || decoded.name || ''),
    customerMobile: mobile,
    provider: 'LUMOUPI',
    gatewayName: 'Lumoupi UPI',
    paymentMethod: 'LUMOUPI UPI',
    amount: Number(amount.toFixed(2)),
    currency: 'INR',
    paymentUrl,
    status: 'created',
    orderStatus: 'PENDING',
    rawStatus: 'PENDING',
    creditedToWallet: false,
    verificationStatus: 'UNVERIFIED',
    signatureVerified: false,
    webhookProcessed: false,
    createdAt: nowIso,
    updatedAt: nowIso
  });

  res.status(200).json({
    ok: true,
    orderId,
    internalTxnId,
    paymentUrl,
    amount: Number(amount.toFixed(2)),
    status: 'pending'
  });
});

/**
 * 2. Official Lumoupi Payment Status Verification (region: asia-south1)
 * POST https://asia-south1-moinbattle.cloudfunctions.net/verifyLumoupiPayment
 */
export const verifyLumoupiPayment = onRequest({ region: 'asia-south1', cors: true }, async (req: any, res: any) => {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, message: 'Method not allowed' });
    return;
  }

  const authHeader = String(req.headers.authorization || '');
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ ok: false, message: 'Firebase ID token is required.' });
    return;
  }

  let decoded;
  try {
    decoded = await auth.verifyIdToken(token);
  } catch {
    res.status(401).json({ ok: false, message: 'Invalid Firebase ID token.' });
    return;
  }

  const orderId = String(req.body?.orderId || req.body?.order_id || '').trim();
  const utr = String(req.body?.utr || '').trim();
  if (!orderId) {
    res.status(400).json({ ok: false, message: 'orderId is required.' });
    return;
  }

  const result = await verifyAndCreditOrder({
    orderId,
    utr: utr || undefined,
    verifiedBy: decoded.email || decoded.uid,
    source: 'lumoupi_api_verify'
  });

  res.status(result.statusCode).json(result);
});

/**
 * 3. Lumoupi Webhook Handler with HMAC-SHA256 X-Lumoupi-Signature Verification (region: asia-south1)
 * POST https://asia-south1-moinbattle.cloudfunctions.net/lumoupiWebhook
 */
export const lumoupiWebhook = onRequest({ region: 'asia-south1' }, async (req: any, res: any) => {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, message: 'Method not allowed' });
    return;
  }

  const creds = await getLumoupiCredentials();
  if (!creds.secretKey) {
    res.status(503).json({ ok: false, message: 'Lumoupi secret key is not configured.' });
    return;
  }

  const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}), 'utf8');
  const signature = String(req.headers['x-lumoupi-signature'] || '').trim();
  if (!verifyHmacSignature(rawBody, signature, creds.secretKey)) {
    res.status(401).json({ ok: false, message: 'Invalid X-Lumoupi-Signature header.' });
    return;
  }

  const orderId = String(req.body?.order_id || req.body?.orderId || '').trim();
  const utr = String(req.body?.utr || '').trim();
  const event = String(req.body?.event || 'payment.success').trim();

  if (!orderId) {
    res.status(400).json({ ok: false, message: 'Missing order_id.' });
    return;
  }

  const result = await verifyAndCreditOrder({
    orderId,
    utr: utr || undefined,
    verifiedBy: 'lumoupi_webhook',
    source: 'lumoupi_webhook',
    signatureVerified: true,
    webhookEvent: event
  });

  res.status(result.statusCode).json(result);
});
