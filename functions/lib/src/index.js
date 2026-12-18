"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.verifyPaymentOrder = exports.createPaymentOrder = exports.cashfreeWebhook = exports.verifyCashfreePayment = exports.createCashfreeOrder = exports.razorpayWebhook = exports.verifyRazorpayPayment = exports.createRazorpayOrder = exports.payuWebhook = exports.verifyPayuPayment = exports.createPayuOrder = exports.lumoupiWebhook = exports.verifyLumoupiPayment = exports.createLumoupiOrder = void 0;
const crypto_1 = __importDefault(require("crypto"));
const https_1 = require("firebase-functions/v2/https");
const v2_1 = require("firebase-functions/v2");
const app_1 = require("firebase-admin/app");
const auth_1 = require("firebase-admin/auth");
const firestore_1 = require("firebase-admin/firestore");
// Pin all Cloud Functions to region asia-south1 for existing Firebase project: moinbattle
(0, v2_1.setGlobalOptions)({ region: 'asia-south1', maxInstances: 20 });
(0, app_1.initializeApp)();
const db = (0, firestore_1.getFirestore)();
const auth = (0, auth_1.getAuth)();
// Official Lumoupi API Base URL (https://lumoupi.online/api-docs)
// IMPORTANT: Never use https://api.lumoupi.online (SSL error).
const LUMOUPI_API_BASE_URL = 'https://lumoupi.online/api/v1';
async function getLumoupiCredentials() {
    const snap = await db.collection('paymentSettingsSecrets').doc('lumoupi').get();
    const data = snap.exists ? snap.data() || {} : {};
    return {
        publicKey: String(data.publicKey || process.env.LUMOUPI_PUBLIC_KEY || '').trim(),
        secretKey: String(data.secretKey || process.env.LUMOUPI_SECRET_KEY || '').trim()
    };
}
function verifyHmacSignature(rawBody, signatureHeader, secretKey) {
    if (!rawBody || !signatureHeader || !secretKey)
        return false;
    const cleaned = signatureHeader.trim();
    const providedHex = cleaned.toLowerCase().startsWith('sha256=')
        ? cleaned.slice(7).trim().toLowerCase()
        : cleaned.toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(providedHex))
        return false;
    const expectedHex = crypto_1.default
        .createHmac('sha256', secretKey)
        .update(typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody)
        .digest('hex')
        .toLowerCase();
    try {
        return crypto_1.default.timingSafeEqual(Buffer.from(providedHex, 'hex'), Buffer.from(expectedHex, 'hex'));
    }
    catch {
        return false;
    }
}
async function callLumoupiApi(path, options) {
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
    let json = null;
    try {
        json = text ? JSON.parse(text) : null;
    }
    catch {
        json = null;
    }
    return { ok: resp.ok, status: resp.status, json };
}
function classifyStatus(raw) {
    const result = raw?.result || raw?.data || raw || {};
    const statusStr = String(result?.payment_status || result?.order_status || result?.status || raw?.payment_status || raw?.status || 'pending')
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
async function verifyAndCreditOrder(params) {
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
        await orderRef.set({
            status: 'failed',
            orderStatus: 'FAILED',
            rawStatus: classified.rawStatus,
            verificationStatus: 'FAILED',
            updatedAt: nowIso
        }, { merge: true });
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
        tx.set(walletRef, {
            userId,
            mainBalance: nextMain,
            bonusBalance: prevBonus,
            winningBalance: prevWin,
            totalDeposits: Number((prevTotalDeposits + amount).toFixed(2)),
            totalWithdrawals: Number(walletData.totalWithdrawals ?? 0) || 0,
            updatedAt: nowIso
        }, { merge: true });
        if (userData) {
            tx.set(userRef, {
                mainBalance: nextMain,
                walletBalance: Number((nextMain + prevBonus + prevWin).toFixed(2)),
                updatedAt: nowIso
            }, { merge: true });
        }
        tx.set(txnRef, {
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
        }, { merge: true });
        tx.set(orderRef, {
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
        }, { merge: true });
        tx.set(notifRef, {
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
        }, { merge: true });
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
exports.createLumoupiOrder = (0, https_1.onRequest)({ region: 'asia-south1', cors: true }, async (req, res) => {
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
    }
    catch {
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
    const orderId = `MOIN${Date.now()}${crypto_1.default.randomBytes(3).toString('hex').toUpperCase()}`;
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
exports.verifyLumoupiPayment = (0, https_1.onRequest)({ region: 'asia-south1', cors: true }, async (req, res) => {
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
    }
    catch {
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
exports.lumoupiWebhook = (0, https_1.onRequest)({ region: 'asia-south1' }, async (req, res) => {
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
// ============================================================================
// MULTI-GATEWAY HELPERS FOR PAYU, RAZORPAY & CASHFREE (region: asia-south1)
// ============================================================================
const RAZORPAY_API_BASE = 'https://api.razorpay.com/v1';
const CASHFREE_API_VER = '2023-08-01';
function timingSafeHexEqual(aRaw, bRaw) {
    const a = String(aRaw || '').trim().toLowerCase();
    const b = String(bRaw || '').trim().toLowerCase();
    if (!a || !b || a.length !== b.length || !/^[a-f0-9]+$/.test(a) || !/^[a-f0-9]+$/.test(b)) {
        return false;
    }
    try {
        return crypto_1.default.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
    }
    catch {
        return false;
    }
}
function timingSafeBase64Equal(aRaw, bRaw) {
    const a = String(aRaw || '').trim();
    const b = String(bRaw || '').trim();
    if (!a || !b || a.length !== b.length)
        return false;
    try {
        return crypto_1.default.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
    }
    catch {
        return false;
    }
}
function safeRedirectHttps(raw) {
    const v = String(raw ?? '').trim();
    if (!v)
        return '';
    try {
        const u = new URL(v);
        return u.protocol === 'https:' ? v : '';
    }
    catch {
        return '';
    }
}
function sanitizePhone(raw) {
    const digits = String(raw ?? '').replace(/\D/g, '');
    if (digits.length === 10)
        return digits;
    if (digits.length > 10 && digits.startsWith('91'))
        return digits.slice(2, 12);
    if (digits.length >= 10)
        return digits.slice(-10);
    return '9999999999';
}
async function authenticateUserToken(req, res) {
    const authHeader = String(req.headers.authorization || '');
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
        res.status(401).json({ ok: false, message: 'Firebase ID token is required.' });
        return null;
    }
    try {
        const decoded = await auth.verifyIdToken(token);
        if (decoded.firebase?.sign_in_provider === 'anonymous') {
            res.status(403).json({ ok: false, message: 'Anonymous accounts cannot initiate payments.' });
            return null;
        }
        return decoded;
    }
    catch {
        res.status(401).json({ ok: false, message: 'Invalid Firebase ID token.' });
        return null;
    }
}
async function creditGatewayOrderTransaction(params) {
    const userId = String(params.orderData.userId || params.orderData.uid || '').trim();
    const amount = Number(params.orderData.amount || 0);
    if (!userId || !Number.isFinite(amount) || amount <= 0) {
        return { ok: false, statusCode: 400, message: 'Invalid order userId or amount.' };
    }
    const safeId = params.orderId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
    const prefix = params.provider.toLowerCase();
    const lockId = `${prefix}_${safeId}`;
    const lockRef = db.collection('paymentIdempotency').doc(lockId);
    const walletRef = db.collection('wallets').doc(userId);
    const userRef = db.collection('users').doc(userId);
    const orderRef = db.collection('paymentOrders').doc(params.orderId);
    const txnId = String(params.orderData.internalTxnId || `txn_${prefix}_${safeId}`);
    const txnRef = db.collection('transactions').doc(txnId);
    const notifRef = db.collection('notifications').doc(`notif_${lockId}`);
    const auditRef = db.collection('auditLogs').doc(`audit_${lockId}`);
    const nowIso = new Date().toISOString();
    const txResult = await db.runTransaction(async (tx) => {
        const [lockSnap, walletSnap, userSnap, freshOrderSnap] = await Promise.all([
            tx.get(lockRef),
            tx.get(walletRef),
            tx.get(userRef),
            tx.get(orderRef)
        ]);
        if (lockSnap.exists || freshOrderSnap.data()?.creditedToWallet === true) {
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
            id: lockId,
            type: `${prefix}_deposit`,
            provider: params.provider,
            gatewayName: params.gatewayName,
            orderId: params.orderId,
            userId,
            amount,
            providerReferenceId: params.providerReferenceId,
            transactionId: txnId,
            verifiedBy: params.verifiedBy,
            verificationSource: params.source,
            creditedAt: nowIso
        });
        tx.set(walletRef, {
            userId,
            mainBalance: nextMain,
            bonusBalance: prevBonus,
            winningBalance: prevWin,
            totalDeposits: Number((prevTotalDeposits + amount).toFixed(2)),
            totalWithdrawals: Number(walletData.totalWithdrawals ?? 0) || 0,
            updatedAt: nowIso
        }, { merge: true });
        if (userData) {
            tx.set(userRef, {
                mainBalance: nextMain,
                walletBalance: Number((nextMain + prevBonus + prevWin).toFixed(2)),
                updatedAt: nowIso
            }, { merge: true });
        }
        tx.set(txnRef, {
            id: txnId,
            transactionId: txnId,
            userId,
            userEmail: String(params.orderData.userEmail || userData?.email || ''),
            amount,
            walletType: 'main',
            transactionType: 'Deposit',
            type: 'deposit',
            paymentMethod: params.provider,
            provider: params.provider,
            gatewayName: params.gatewayName,
            previousBalance: prevMain,
            newBalance: nextMain,
            status: 'successful',
            reference: `${params.gatewayName} Deposit (${params.orderId} · Ref: ${params.providerReferenceId})`,
            relatedId: params.orderId,
            orderId: params.orderId,
            providerReferenceId: params.providerReferenceId,
            createdBy: params.verifiedBy,
            timestamp: nowIso,
            createdAt: nowIso,
            updatedAt: nowIso
        }, { merge: true });
        tx.set(orderRef, {
            ...(params.extraOrderFields || {}),
            status: 'captured',
            orderStatus: 'SUCCESS',
            rawStatus: params.rawStatus,
            providerReferenceId: params.providerReferenceId,
            paymentId: params.providerReferenceId,
            creditedToWallet: true,
            verificationStatus: 'VERIFIED',
            signatureVerified: params.signatureVerified,
            webhookProcessed: params.source.includes('webhook') || Boolean(params.orderData.webhookProcessed),
            ...(params.webhookEvent ? { webhookEvent: params.webhookEvent } : {}),
            verificationSource: params.source,
            verifiedAt: nowIso,
            updatedAt: nowIso
        }, { merge: true });
        tx.set(notifRef, {
            id: `notif_${lockId}`,
            userId,
            title: `Deposit Credited (${params.gatewayName})`,
            message: `₹${amount.toFixed(2)} has been verified and credited to your main wallet (Order: ${params.orderId}).`,
            type: 'deposit_approved',
            amount,
            orderId: params.orderId,
            isRead: false,
            createdAt: nowIso
        }, { merge: true });
        tx.set(auditRef, {
            id: `audit_${lockId}`,
            action: `${params.provider}_PAYMENT_CREDITED`,
            targetCollection: 'paymentOrders',
            targetId: params.orderId,
            adminUid: params.verifiedBy,
            details: `${params.gatewayName} credited ₹${amount.toFixed(2)} to ${userId} (${params.source})`,
            timestamp: nowIso
        }, { merge: true });
        return { alreadyCredited: false, newBalance: nextMain };
    });
    return {
        ok: true,
        statusCode: 200,
        orderId: params.orderId,
        paymentStatus: 'SUCCESS',
        creditedToWallet: true,
        alreadyCredited: txResult.alreadyCredited,
        providerReferenceId: params.providerReferenceId,
        amount,
        newBalance: txResult.newBalance,
        message: txResult.alreadyCredited
            ? `${params.gatewayName} payment was already credited (duplicate credit prevented).`
            : `Payment verified via ${params.gatewayName} and ₹${amount.toFixed(2)} credited to wallet.`
    };
}
// ----------------- PAYU HELPERS & CLOUD FUNCTIONS (asia-south1) -----------------
async function getPayuCredentials() {
    const [secSnap, pubSnap] = await Promise.all([
        db.collection('paymentSettingsSecrets').doc('payu').get(),
        db.collection('paymentSettings').doc('payu').get()
    ]);
    const sec = secSnap.exists ? secSnap.data() || {} : {};
    const pub = pubSnap.exists ? pubSnap.data() || {} : {};
    const envRaw = String(sec.environment || pub.environment || process.env.PAYU_ENVIRONMENT || 'sandbox').toLowerCase();
    const environment = envRaw === 'production' ? 'production' : 'sandbox';
    return {
        environment,
        merchantKey: String(sec.merchantKey || pub.merchantKey || process.env.PAYU_MERCHANT_KEY || '').trim(),
        salt: String(sec.salt || sec.secretKey || process.env.PAYU_SALT || '').trim(),
        minDeposit: Number(pub.minDeposit ?? 50),
        maxDeposit: Number(pub.maxDeposit ?? 50000),
        redirectUrl: String(pub.redirectUrl || process.env.PAYU_REDIRECT_URL || '')
    };
}
function getPayuUrls(environment) {
    return environment === 'production'
        ? { checkout: 'https://secure.payu.in/_payment', verify: 'https://info.payu.in/merchant/postservice.php?form=2' }
        : { checkout: 'https://test.payu.in/_payment', verify: 'https://test.payu.in/merchant/postservice.php?form=2' };
}
function payuForwardHash(p) {
    const seq = [
        p.key, p.txnid, p.amount, p.productinfo, p.firstname, p.email,
        p.udf1 || '', p.udf2 || '', '', '', '', '', '', '', '', '', p.salt
    ].join('|');
    return crypto_1.default.createHash('sha512').update(seq, 'utf8').digest('hex').toLowerCase();
}
function verifyPayuCallbackHash(p, salt, key) {
    const provided = String(p.hash || '').trim();
    if (!provided)
        return false;
    const base = [
        salt,
        String(p.status || ''),
        '', '', '', '', '',
        String(p.udf5 || ''),
        String(p.udf4 || ''),
        String(p.udf3 || ''),
        String(p.udf2 || ''),
        String(p.udf1 || ''),
        String(p.email || ''),
        String(p.firstname || ''),
        String(p.productinfo || ''),
        String(p.amount || ''),
        String(p.txnid || ''),
        String(p.key || key)
    ];
    const extra = String(p.additionalCharges || '').trim();
    const seq = extra ? `${extra}|${base.join('|')}` : base.join('|');
    const expected = crypto_1.default.createHash('sha512').update(seq, 'utf8').digest('hex').toLowerCase();
    return timingSafeHexEqual(provided, expected);
}
async function createPayuOrderInternal(params) {
    const [globalSnap, creds] = await Promise.all([
        db.collection('appSettings').doc('global').get(),
        getPayuCredentials()
    ]);
    if (String(globalSnap.data()?.activePaymentGateway || '') !== 'payu') {
        return { ok: false, statusCode: 400, message: 'PayU gateway is not currently active.' };
    }
    if (!Number.isFinite(params.amount) || params.amount < creds.minDeposit || params.amount > creds.maxDeposit) {
        return { ok: false, statusCode: 400, message: `Deposit amount must be between ₹${creds.minDeposit} and ₹${creds.maxDeposit}.` };
    }
    if (!creds.merchantKey || !creds.salt) {
        return { ok: false, statusCode: 503, message: 'PayU credentials are not configured.' };
    }
    const orderId = `PAYU_${Date.now()}_${crypto_1.default.randomBytes(4).toString('hex').toUpperCase()}`;
    const internalTxnId = `txn_payu_${orderId}`;
    const amountFormatted = params.amount.toFixed(2);
    const firstname = (params.name || 'MoinPlayer').replace(/[|]/g, '').slice(0, 60) || 'MoinPlayer';
    const email = (params.email || `${params.uid}@moinbattle.app`).slice(0, 80);
    const productinfo = 'Moin Battle Wallet Deposit';
    const cbUrl = safeRedirectHttps(params.redirectUrl) || creds.redirectUrl || 'https://asia-south1-moinbattle.cloudfunctions.net/payuWebhook';
    const hash = payuForwardHash({
        key: creds.merchantKey, txnid: orderId, amount: amountFormatted, productinfo,
        firstname, email, udf1: params.uid, udf2: internalTxnId, salt: creds.salt
    });
    const urls = getPayuUrls(creds.environment);
    const nowIso = new Date().toISOString();
    await db.collection('paymentOrders').doc(orderId).set({
        id: orderId, orderId, payuTxnId: orderId, internalTxnId, transactionId: internalTxnId,
        userId: params.uid, userEmail: email, userName: firstname, customerMobile: params.mobile,
        provider: 'PAYU', gatewayName: 'PayU', paymentMethod: 'PAYU', environment: creds.environment,
        amount: Number(params.amount.toFixed(2)), currency: 'INR', paymentUrl: urls.checkout,
        status: 'created', orderStatus: 'PENDING', rawStatus: 'PENDING',
        creditedToWallet: false, verificationStatus: 'UNVERIFIED',
        signatureVerified: false, webhookProcessed: false, createdAt: nowIso, updatedAt: nowIso
    });
    return {
        ok: true,
        statusCode: 200,
        provider: 'PAYU',
        orderId,
        internalTxnId,
        paymentUrl: urls.checkout,
        checkoutMethod: 'POST_FORM',
        checkoutFields: {
            key: creds.merchantKey, txnid: orderId, amount: amountFormatted, productinfo,
            firstname, email, phone: params.mobile, surl: cbUrl, furl: cbUrl,
            udf1: params.uid, udf2: internalTxnId, udf3: '', udf4: '', udf5: '', hash
        },
        amount: Number(params.amount.toFixed(2))
    };
}
async function verifyPayuInternal(params) {
    const orderRef = db.collection('paymentOrders').doc(params.orderId);
    const orderSnap = await orderRef.get();
    if (!orderSnap.exists) {
        return { ok: false, statusCode: 404, message: 'PayU order not found.' };
    }
    const orderData = orderSnap.data() || {};
    const creds = await getPayuCredentials();
    if (!creds.merchantKey || !creds.salt) {
        return { ok: false, statusCode: 503, message: 'PayU credentials not configured.' };
    }
    let hashVerified = false;
    if (params.callbackPayload && Object.keys(params.callbackPayload).length > 0) {
        if (!verifyPayuCallbackHash(params.callbackPayload, creds.salt, creds.merchantKey)) {
            return { ok: false, statusCode: 401, message: 'Invalid PayU SHA-512 reverse hash.' };
        }
        hashVerified = true;
    }
    const env = orderData.environment === 'production' || orderData.environment === 'sandbox'
        ? orderData.environment : creds.environment;
    const urls = getPayuUrls(env);
    const cmdHash = crypto_1.default.createHash('sha512')
        .update(`${creds.merchantKey}|verify_payment|${params.orderId}|${creds.salt}`, 'utf8')
        .digest('hex').toLowerCase();
    const resp = await fetch(urls.verify, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({ key: creds.merchantKey, command: 'verify_payment', var1: params.orderId, hash: cmdHash }).toString()
    });
    const json = await resp.json().catch(() => null);
    const detail = json?.transaction_details?.[params.orderId];
    if (!detail || Number(json?.status) === 0) {
        return { ok: true, statusCode: 200, orderId: params.orderId, paymentStatus: 'PENDING', creditedToWallet: false, message: 'PayU payment still pending.' };
    }
    const st = String(detail.status || '').toLowerCase();
    const mihpayid = String(detail.mihpayid || params.orderId).trim();
    const paidAmount = Number(detail.transaction_amount ?? detail.amt ?? 0);
    const expectedAmount = Number(orderData.amount || 0);
    const nowIso = new Date().toISOString();
    if (['usercancelled', 'cancelled', 'dropped', 'failure', 'failed'].includes(st)) {
        const isCancel = ['usercancelled', 'cancelled', 'dropped'].includes(st);
        await orderRef.set({
            status: 'failed', orderStatus: isCancel ? 'CANCELLED' : 'FAILED',
            rawStatus: st.toUpperCase(), verificationStatus: 'FAILED', updatedAt: nowIso
        }, { merge: true });
        return { ok: true, statusCode: 200, orderId: params.orderId, paymentStatus: isCancel ? 'CANCELLED' : 'FAILED', creditedToWallet: false, message: `PayU payment ${st}.` };
    }
    if (st !== 'success' && st !== 'captured') {
        return { ok: true, statusCode: 200, orderId: params.orderId, paymentStatus: 'PENDING', creditedToWallet: false, message: 'PayU payment still pending.' };
    }
    if (!Number.isFinite(paidAmount) || Math.abs(paidAmount - expectedAmount) > 0.01) {
        return { ok: false, statusCode: 409, message: 'PayU amount mismatch.' };
    }
    return await creditGatewayOrderTransaction({
        provider: 'PAYU',
        gatewayName: 'PayU',
        orderId: params.orderId,
        orderData,
        providerReferenceId: mihpayid,
        verifiedBy: params.verifiedBy,
        source: params.source,
        rawStatus: st.toUpperCase(),
        signatureVerified: hashVerified || Boolean(orderData.signatureVerified),
        webhookEvent: params.source,
        extraOrderFields: { payuTxnId: params.orderId, payuMihpayId: mihpayid }
    });
}
exports.createPayuOrder = (0, https_1.onRequest)({ region: 'asia-south1', cors: true }, async (req, res) => {
    if (req.method !== 'POST') {
        res.status(405).json({ ok: false, message: 'Method not allowed' });
        return;
    }
    const decoded = await authenticateUserToken(req, res);
    if (!decoded)
        return;
    const result = await createPayuOrderInternal({
        uid: decoded.uid,
        email: String(decoded.email || req.body?.userEmail || ''),
        name: String(req.body?.userName || decoded.name || ''),
        amount: Number(req.body?.amount),
        mobile: sanitizePhone(req.body?.customerMobile || req.body?.phone),
        redirectUrl: req.body?.redirectUrl
    });
    res.status(result.statusCode).json(result);
});
exports.verifyPayuPayment = (0, https_1.onRequest)({ region: 'asia-south1', cors: true }, async (req, res) => {
    if (req.method !== 'POST') {
        res.status(405).json({ ok: false, message: 'Method not allowed' });
        return;
    }
    const decoded = await authenticateUserToken(req, res);
    if (!decoded)
        return;
    const orderId = String(req.body?.orderId || req.body?.txnid || '').trim();
    if (!orderId) {
        res.status(400).json({ ok: false, message: 'orderId is required.' });
        return;
    }
    const result = await verifyPayuInternal({
        orderId,
        verifiedBy: decoded.email || decoded.uid,
        source: 'payu_verify_api',
        callbackPayload: req.body?.callbackPayload
    });
    res.status(result.statusCode).json(result);
});
exports.payuWebhook = (0, https_1.onRequest)({ region: 'asia-south1' }, async (req, res) => {
    if (req.method !== 'POST') {
        res.status(405).json({ ok: false, message: 'Method not allowed' });
        return;
    }
    const orderId = String(req.body?.txnid || req.body?.merchantTransactionId || '').trim();
    if (!orderId) {
        res.status(400).json({ ok: false, message: 'Missing txnid.' });
        return;
    }
    const result = await verifyPayuInternal({
        orderId,
        verifiedBy: 'payu_webhook',
        source: 'payu_webhook',
        callbackPayload: req.body || {}
    });
    res.status(result.statusCode).json(result);
});
// ----------------- RAZORPAY HELPERS & CLOUD FUNCTIONS (asia-south1) -----------------
async function getRazorpayCredentials() {
    const [secSnap, pubSnap] = await Promise.all([
        db.collection('paymentSettingsSecrets').doc('razorpay').get(),
        db.collection('paymentSettings').doc('razorpay').get()
    ]);
    const sec = secSnap.exists ? secSnap.data() || {} : {};
    const pub = pubSnap.exists ? pubSnap.data() || {} : {};
    const keyId = String(sec.keyId || pub.keyId || process.env.RAZORPAY_KEY_ID || '').trim();
    return {
        environment: keyId.startsWith('rzp_live_') ? 'production' : String(sec.environment || pub.environment || 'sandbox'),
        keyId,
        keySecret: String(sec.keySecret || sec.secretKey || process.env.RAZORPAY_KEY_SECRET || '').trim(),
        webhookSecret: String(sec.webhookSecret || process.env.RAZORPAY_WEBHOOK_SECRET || '').trim(),
        minDeposit: Number(pub.minDeposit ?? 50),
        maxDeposit: Number(pub.maxDeposit ?? 50000)
    };
}
async function createRazorpayOrderInternal(params) {
    const [globalSnap, creds] = await Promise.all([
        db.collection('appSettings').doc('global').get(),
        getRazorpayCredentials()
    ]);
    if (String(globalSnap.data()?.activePaymentGateway || '') !== 'razorpay') {
        return { ok: false, statusCode: 400, message: 'Razorpay gateway is not currently active.' };
    }
    if (!Number.isFinite(params.amount) || params.amount < creds.minDeposit || params.amount > creds.maxDeposit) {
        return { ok: false, statusCode: 400, message: `Deposit amount must be between ₹${creds.minDeposit} and ₹${creds.maxDeposit}.` };
    }
    if (!creds.keyId || !creds.keySecret) {
        return { ok: false, statusCode: 503, message: 'Razorpay credentials are not configured.' };
    }
    const orderId = `RZP_${Date.now()}_${crypto_1.default.randomBytes(4).toString('hex').toUpperCase()}`;
    const internalTxnId = `txn_razorpay_${orderId}`;
    const amountPaise = Math.round(params.amount * 100);
    const basic = Buffer.from(`${creds.keyId}:${creds.keySecret}`, 'utf8').toString('base64');
    const resp = await fetch(`${RAZORPAY_API_BASE}/orders`, {
        method: 'POST',
        headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ amount: amountPaise, currency: 'INR', receipt: orderId, notes: { orderId, userId: params.uid, internalTxnId } })
    });
    const json = await resp.json().catch(() => null);
    const razorpayOrderId = String(json?.id || '').trim();
    if (!resp.ok || !razorpayOrderId) {
        return { ok: false, statusCode: 502, message: String(json?.error?.description || 'Razorpay order creation failed.') };
    }
    const nowIso = new Date().toISOString();
    await db.collection('paymentOrders').doc(orderId).set({
        id: orderId, orderId, razorpayOrderId, internalTxnId, transactionId: internalTxnId,
        userId: params.uid, userEmail: params.email, userName: params.name, customerMobile: params.mobile,
        provider: 'RAZORPAY', gatewayName: 'Razorpay', paymentMethod: 'RAZORPAY', environment: creds.environment,
        amount: Number((amountPaise / 100).toFixed(2)), amountPaise, currency: 'INR',
        status: 'created', orderStatus: 'PENDING', rawStatus: 'CREATED',
        creditedToWallet: false, verificationStatus: 'UNVERIFIED',
        signatureVerified: false, webhookProcessed: false, createdAt: nowIso, updatedAt: nowIso
    });
    return {
        ok: true, statusCode: 200, provider: 'RAZORPAY', orderId, razorpayOrderId,
        keyId: creds.keyId, amount: Number((amountPaise / 100).toFixed(2)), amountPaise, currency: 'INR', internalTxnId
    };
}
async function verifyRazorpayInternal(params) {
    const orderRef = db.collection('paymentOrders').doc(params.orderId);
    const orderSnap = await orderRef.get();
    if (!orderSnap.exists)
        return { ok: false, statusCode: 404, message: 'Razorpay order not found.' };
    const orderData = orderSnap.data() || {};
    const creds = await getRazorpayCredentials();
    if (!creds.keyId || !creds.keySecret)
        return { ok: false, statusCode: 503, message: 'Razorpay credentials not configured.' };
    const expectedRpOrderId = String(orderData.razorpayOrderId || params.razorpayOrderId || '').trim();
    let signatureVerified = Boolean(params.signatureVerified);
    if (params.razorpaySignature || (params.razorpayPaymentId && !params.source.includes('webhook'))) {
        if (!params.razorpaySignature || !params.razorpayPaymentId) {
            return { ok: false, statusCode: 401, message: 'Incomplete Razorpay signature.' };
        }
        const expectedSig = crypto_1.default
            .createHmac('sha256', creds.keySecret)
            .update(`${expectedRpOrderId}|${params.razorpayPaymentId}`, 'utf8')
            .digest('hex').toLowerCase();
        if (!timingSafeHexEqual(params.razorpaySignature, expectedSig)) {
            return { ok: false, statusCode: 401, message: 'Invalid Razorpay signature.' };
        }
        signatureVerified = true;
    }
    const basic = Buffer.from(`${creds.keyId}:${creds.keySecret}`, 'utf8').toString('base64');
    let payEntity = null;
    if (params.razorpayPaymentId) {
        const r = await fetch(`${RAZORPAY_API_BASE}/payments/${encodeURIComponent(params.razorpayPaymentId)}`, {
            headers: { Authorization: `Basic ${basic}`, Accept: 'application/json' }
        });
        if (r.ok)
            payEntity = await r.json();
    }
    else {
        const r = await fetch(`${RAZORPAY_API_BASE}/orders/${encodeURIComponent(expectedRpOrderId)}/payments`, {
            headers: { Authorization: `Basic ${basic}`, Accept: 'application/json' }
        });
        if (r.ok) {
            const listJson = await r.json();
            const items = Array.isArray(listJson?.items) ? listJson.items : [];
            payEntity = items.find((p) => p.status === 'captured') || items[0] || null;
        }
    }
    if (!payEntity) {
        return { ok: true, statusCode: 200, orderId: params.orderId, paymentStatus: 'PENDING', creditedToWallet: false, message: 'Payment pending on Razorpay.' };
    }
    if (String(payEntity.order_id || expectedRpOrderId) !== expectedRpOrderId) {
        return { ok: false, statusCode: 409, message: 'Razorpay order ID mismatch.' };
    }
    const st = String(payEntity.status || '').toLowerCase();
    const rpPayId = String(payEntity.id || params.razorpayPaymentId || '').trim();
    const nowIso = new Date().toISOString();
    if (st === 'failed') {
        await orderRef.set({ status: 'failed', orderStatus: 'FAILED', rawStatus: 'FAILED', verificationStatus: 'FAILED', updatedAt: nowIso }, { merge: true });
        return { ok: true, statusCode: 200, orderId: params.orderId, paymentStatus: 'FAILED', creditedToWallet: false, message: 'Razorpay payment failed.' };
    }
    if (st !== 'captured') {
        return { ok: true, statusCode: 200, orderId: params.orderId, paymentStatus: 'PENDING', creditedToWallet: false, message: 'Razorpay payment not captured yet.' };
    }
    const expectedPaise = Math.round(Number(orderData.amount || 0) * 100);
    if (Number(payEntity.amount || 0) !== expectedPaise) {
        return { ok: false, statusCode: 409, message: 'Razorpay payment amount mismatch.' };
    }
    return await creditGatewayOrderTransaction({
        provider: 'RAZORPAY',
        gatewayName: 'Razorpay',
        orderId: params.orderId,
        orderData,
        providerReferenceId: rpPayId || expectedRpOrderId,
        verifiedBy: params.verifiedBy,
        source: params.source,
        rawStatus: 'CAPTURED',
        signatureVerified,
        webhookEvent: params.webhookEvent,
        extraOrderFields: { razorpayOrderId: expectedRpOrderId, razorpayPaymentId: rpPayId }
    });
}
exports.createRazorpayOrder = (0, https_1.onRequest)({ region: 'asia-south1', cors: true }, async (req, res) => {
    if (req.method !== 'POST') {
        res.status(405).json({ ok: false, message: 'Method not allowed' });
        return;
    }
    const decoded = await authenticateUserToken(req, res);
    if (!decoded)
        return;
    const result = await createRazorpayOrderInternal({
        uid: decoded.uid,
        email: String(decoded.email || ''),
        name: String(req.body?.userName || decoded.name || ''),
        amount: Number(req.body?.amount),
        mobile: sanitizePhone(req.body?.customerMobile || req.body?.phone)
    });
    res.status(result.statusCode).json(result);
});
exports.verifyRazorpayPayment = (0, https_1.onRequest)({ region: 'asia-south1', cors: true }, async (req, res) => {
    if (req.method !== 'POST') {
        res.status(405).json({ ok: false, message: 'Method not allowed' });
        return;
    }
    const decoded = await authenticateUserToken(req, res);
    if (!decoded)
        return;
    const orderId = String(req.body?.orderId || '').trim();
    if (!orderId) {
        res.status(400).json({ ok: false, message: 'orderId is required.' });
        return;
    }
    const result = await verifyRazorpayInternal({
        orderId,
        razorpayOrderId: req.body?.razorpayOrderId || req.body?.razorpay_order_id,
        razorpayPaymentId: req.body?.razorpayPaymentId || req.body?.razorpay_payment_id,
        razorpaySignature: req.body?.razorpaySignature || req.body?.razorpay_signature,
        verifiedBy: decoded.email || decoded.uid,
        source: 'razorpay_api_verify'
    });
    res.status(result.statusCode).json(result);
});
exports.razorpayWebhook = (0, https_1.onRequest)({ region: 'asia-south1' }, async (req, res) => {
    if (req.method !== 'POST') {
        res.status(405).json({ ok: false, message: 'Method not allowed' });
        return;
    }
    const creds = await getRazorpayCredentials();
    const secret = creds.webhookSecret || creds.keySecret;
    if (!secret) {
        res.status(503).json({ ok: false, message: 'Razorpay webhook secret not configured.' });
        return;
    }
    const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}), 'utf8');
    const signature = String(req.headers['x-razorpay-signature'] || '').trim();
    const expected = crypto_1.default.createHmac('sha256', secret).update(rawBody).digest('hex').toLowerCase();
    if (!timingSafeHexEqual(signature, expected)) {
        res.status(401).json({ ok: false, message: 'Invalid X-Razorpay-Signature.' });
        return;
    }
    const paymentEntity = req.body?.payload?.payment?.entity || {};
    const orderEntity = req.body?.payload?.order?.entity || {};
    const orderId = String(paymentEntity?.notes?.orderId || orderEntity?.receipt || '').trim();
    if (!orderId) {
        res.status(400).json({ ok: false, message: 'Missing receipt orderId.' });
        return;
    }
    const result = await verifyRazorpayInternal({
        orderId,
        razorpayOrderId: String(paymentEntity?.order_id || orderEntity?.id || '').trim() || undefined,
        razorpayPaymentId: String(paymentEntity?.id || '').trim() || undefined,
        verifiedBy: 'razorpay_webhook',
        source: 'razorpay_webhook',
        signatureVerified: true,
        webhookEvent: String(req.body?.event || 'payment.captured')
    });
    res.status(result.statusCode).json(result);
});
// ----------------- CASHFREE HELPERS & CLOUD FUNCTIONS (asia-south1) -----------------
async function getCashfreeCredentials() {
    const [secSnap, pubSnap] = await Promise.all([
        db.collection('paymentSettingsSecrets').doc('cashfree').get(),
        db.collection('paymentSettings').doc('cashfree').get()
    ]);
    const sec = secSnap.exists ? secSnap.data() || {} : {};
    const pub = pubSnap.exists ? pubSnap.data() || {} : {};
    const envRaw = String(sec.environment || pub.environment || process.env.CASHFREE_ENVIRONMENT || 'sandbox').toLowerCase();
    return {
        environment: envRaw === 'production' ? 'production' : 'sandbox',
        appId: String(sec.appId || pub.appId || process.env.CASHFREE_APP_ID || '').trim(),
        secretKey: String(sec.secretKey || process.env.CASHFREE_SECRET_KEY || '').trim(),
        webhookSecret: String(sec.webhookSecret || process.env.CASHFREE_WEBHOOK_SECRET || '').trim(),
        minDeposit: Number(pub.minDeposit ?? 50),
        maxDeposit: Number(pub.maxDeposit ?? 50000),
        redirectUrl: String(pub.redirectUrl || process.env.CASHFREE_REDIRECT_URL || '')
    };
}
function getCashfreeUrls(environment) {
    return environment === 'production'
        ? { api: 'https://api.cashfree.com/pg', checkout: 'https://payments.cashfree.com/order/#' }
        : { api: 'https://sandbox.cashfree.com/pg', checkout: 'https://payments-test.cashfree.com/order/#' };
}
async function createCashfreeOrderInternal(params) {
    const [globalSnap, creds] = await Promise.all([
        db.collection('appSettings').doc('global').get(),
        getCashfreeCredentials()
    ]);
    if (String(globalSnap.data()?.activePaymentGateway || '') !== 'cashfree') {
        return { ok: false, statusCode: 400, message: 'Cashfree gateway is not currently active.' };
    }
    if (!Number.isFinite(params.amount) || params.amount < creds.minDeposit || params.amount > creds.maxDeposit) {
        return { ok: false, statusCode: 400, message: `Deposit amount must be between ₹${creds.minDeposit} and ₹${creds.maxDeposit}.` };
    }
    if (!creds.appId || !creds.secretKey) {
        return { ok: false, statusCode: 503, message: 'Cashfree credentials are not configured.' };
    }
    const orderId = `CF_${Date.now()}_${crypto_1.default.randomBytes(4).toString('hex').toUpperCase()}`;
    const internalTxnId = `txn_cashfree_${orderId}`;
    const urls = getCashfreeUrls(creds.environment);
    const returnUrl = safeRedirectHttps(params.redirectUrl) || creds.redirectUrl || 'https://moinbattle.web.app/deposit-status?order_id={order_id}';
    const resp = await fetch(`${urls.api}/orders`, {
        method: 'POST',
        headers: {
            'x-client-id': creds.appId,
            'x-client-secret': creds.secretKey,
            'x-api-version': CASHFREE_API_VER,
            'Content-Type': 'application/json',
            Accept: 'application/json'
        },
        body: JSON.stringify({
            order_id: orderId,
            order_amount: Number(params.amount.toFixed(2)),
            order_currency: 'INR',
            customer_details: {
                customer_id: params.uid,
                customer_phone: params.mobile,
                ...(params.email ? { customer_email: params.email } : {}),
                ...(params.name ? { customer_name: params.name } : {})
            },
            order_meta: { return_url: returnUrl }
        })
    });
    const json = await resp.json().catch(() => null);
    const paymentSessionId = String(json?.payment_session_id || '').trim();
    const cfOrderId = String(json?.cf_order_id || '').trim();
    if (!resp.ok || !paymentSessionId) {
        return { ok: false, statusCode: 502, message: String(json?.message || 'Cashfree session creation failed.') };
    }
    const paymentUrl = `${urls.checkout}${encodeURIComponent(paymentSessionId)}`;
    const nowIso = new Date().toISOString();
    await db.collection('paymentOrders').doc(orderId).set({
        id: orderId, orderId, cfOrderId, paymentSessionId, internalTxnId, transactionId: internalTxnId,
        userId: params.uid, userEmail: params.email, userName: params.name, customerMobile: params.mobile,
        provider: 'CASHFREE', gatewayName: 'Cashfree', paymentMethod: 'CASHFREE', environment: creds.environment,
        amount: Number(params.amount.toFixed(2)), currency: 'INR', paymentUrl,
        status: 'created', orderStatus: 'PENDING', rawStatus: String(json?.order_status || 'ACTIVE').toUpperCase(),
        creditedToWallet: false, verificationStatus: 'UNVERIFIED',
        signatureVerified: false, webhookProcessed: false, createdAt: nowIso, updatedAt: nowIso
    });
    return {
        ok: true, statusCode: 200, provider: 'CASHFREE', orderId, cfOrderId,
        paymentSessionId, paymentUrl, amount: Number(params.amount.toFixed(2)), currency: 'INR', internalTxnId
    };
}
async function verifyCashfreeInternal(params) {
    const orderRef = db.collection('paymentOrders').doc(params.orderId);
    const orderSnap = await orderRef.get();
    if (!orderSnap.exists)
        return { ok: false, statusCode: 404, message: 'Cashfree order not found.' };
    const orderData = orderSnap.data() || {};
    const creds = await getCashfreeCredentials();
    if (!creds.appId || !creds.secretKey)
        return { ok: false, statusCode: 503, message: 'Cashfree credentials not configured.' };
    const env = orderData.environment === 'production' || orderData.environment === 'sandbox'
        ? orderData.environment : creds.environment;
    const urls = getCashfreeUrls(env);
    const headers = {
        'x-client-id': creds.appId,
        'x-client-secret': creds.secretKey,
        'x-api-version': CASHFREE_API_VER,
        Accept: 'application/json'
    };
    const [oRes, pRes] = await Promise.all([
        fetch(`${urls.api}/orders/${encodeURIComponent(params.orderId)}`, { headers }),
        fetch(`${urls.api}/orders/${encodeURIComponent(params.orderId)}/payments`, { headers }).catch(() => null)
    ]);
    const cfOrder = await oRes.json().catch(() => null);
    const cfPayments = pRes && pRes.ok ? (await pRes.json().catch(() => [])) : [];
    if (!oRes.ok || !cfOrder) {
        return { ok: false, statusCode: 502, message: 'Unable to verify Cashfree order.' };
    }
    const successPayment = Array.isArray(cfPayments)
        ? cfPayments.find((p) => String(p.payment_status || '').toUpperCase() === 'SUCCESS') : null;
    const st = String(cfOrder.order_status || 'ACTIVE').toUpperCase();
    const cfAmt = Number(cfOrder.order_amount ?? successPayment?.payment_amount ?? 0);
    const expectedAmt = Number(orderData.amount || 0);
    const nowIso = new Date().toISOString();
    if (st === 'PAID' || successPayment) {
        if (!Number.isFinite(cfAmt) || Math.abs(cfAmt - expectedAmt) > 0.01) {
            return { ok: false, statusCode: 409, message: 'Cashfree amount mismatch.' };
        }
        const cfRef = String(successPayment?.cf_payment_id || cfOrder.cf_order_id || params.orderId);
        return await creditGatewayOrderTransaction({
            provider: 'CASHFREE',
            gatewayName: 'Cashfree',
            orderId: params.orderId,
            orderData,
            providerReferenceId: cfRef,
            verifiedBy: params.verifiedBy,
            source: params.source,
            rawStatus: 'PAID',
            signatureVerified: Boolean(params.signatureVerified),
            webhookEvent: params.webhookEvent,
            extraOrderFields: { cfOrderId: String(cfOrder.cf_order_id || ''), cfPaymentId: cfRef }
        });
    }
    if (['EXPIRED', 'TERMINATED', 'CANCELLED', 'USER_DROPPED', 'FAILED'].includes(st)) {
        const isCancel = ['CANCELLED', 'USER_DROPPED'].includes(st);
        await orderRef.set({ status: 'failed', orderStatus: isCancel ? 'CANCELLED' : 'FAILED', rawStatus: st, verificationStatus: 'FAILED', updatedAt: nowIso }, { merge: true });
        return { ok: true, statusCode: 200, orderId: params.orderId, paymentStatus: isCancel ? 'CANCELLED' : 'FAILED', creditedToWallet: false, message: `Cashfree order ${st}.` };
    }
    return { ok: true, statusCode: 200, orderId: params.orderId, paymentStatus: 'PENDING', creditedToWallet: false, message: 'Cashfree payment pending.' };
}
exports.createCashfreeOrder = (0, https_1.onRequest)({ region: 'asia-south1', cors: true }, async (req, res) => {
    if (req.method !== 'POST') {
        res.status(405).json({ ok: false, message: 'Method not allowed' });
        return;
    }
    const decoded = await authenticateUserToken(req, res);
    if (!decoded)
        return;
    const result = await createCashfreeOrderInternal({
        uid: decoded.uid,
        email: String(decoded.email || ''),
        name: String(req.body?.userName || decoded.name || ''),
        amount: Number(req.body?.amount),
        mobile: sanitizePhone(req.body?.customerMobile || req.body?.phone),
        redirectUrl: req.body?.redirectUrl
    });
    res.status(result.statusCode).json(result);
});
exports.verifyCashfreePayment = (0, https_1.onRequest)({ region: 'asia-south1', cors: true }, async (req, res) => {
    if (req.method !== 'POST') {
        res.status(405).json({ ok: false, message: 'Method not allowed' });
        return;
    }
    const decoded = await authenticateUserToken(req, res);
    if (!decoded)
        return;
    const orderId = String(req.body?.orderId || req.body?.order_id || '').trim();
    if (!orderId) {
        res.status(400).json({ ok: false, message: 'orderId is required.' });
        return;
    }
    const result = await verifyCashfreeInternal({
        orderId,
        verifiedBy: decoded.email || decoded.uid,
        source: 'cashfree_api_verify'
    });
    res.status(result.statusCode).json(result);
});
exports.cashfreeWebhook = (0, https_1.onRequest)({ region: 'asia-south1' }, async (req, res) => {
    if (req.method !== 'POST') {
        res.status(405).json({ ok: false, message: 'Method not allowed' });
        return;
    }
    const creds = await getCashfreeCredentials();
    const secret = creds.secretKey || creds.webhookSecret;
    if (!secret) {
        res.status(503).json({ ok: false, message: 'Cashfree secret not configured.' });
        return;
    }
    const rawBody = req.rawBody ? Buffer.from(req.rawBody).toString('utf8') : JSON.stringify(req.body || {});
    const ts = String(req.headers['x-webhook-timestamp'] || '').trim();
    const sig = String(req.headers['x-webhook-signature'] || '').trim();
    const expectedPrimary = crypto_1.default.createHmac('sha256', creds.secretKey || secret).update(`${ts}${rawBody}`, 'utf8').digest('base64');
    const expectedAlt = creds.webhookSecret
        ? crypto_1.default.createHmac('sha256', creds.webhookSecret).update(`${ts}${rawBody}`, 'utf8').digest('base64')
        : '';
    if (!timingSafeBase64Equal(sig, expectedPrimary) && !(expectedAlt && timingSafeBase64Equal(sig, expectedAlt))) {
        res.status(401).json({ ok: false, message: 'Invalid Cashfree webhook signature.' });
        return;
    }
    const orderId = String(req.body?.data?.order?.order_id || req.body?.order_id || '').trim();
    if (!orderId) {
        res.status(400).json({ ok: false, message: 'Missing order_id.' });
        return;
    }
    const result = await verifyCashfreeInternal({
        orderId,
        verifiedBy: 'cashfree_webhook',
        source: 'cashfree_webhook',
        signatureVerified: true,
        webhookEvent: String(req.body?.type || 'cashfree_webhook')
    });
    res.status(result.statusCode).json(result);
});
// ----------------- UNIFIED USER APP DEPOSIT FUNCTIONS (asia-south1) -----------------
exports.createPaymentOrder = (0, https_1.onRequest)({ region: 'asia-south1', cors: true }, async (req, res) => {
    if (req.method !== 'POST') {
        res.status(405).json({ ok: false, message: 'Method not allowed' });
        return;
    }
    const decoded = await authenticateUserToken(req, res);
    if (!decoded)
        return;
    const globalSnap = await db.collection('appSettings').doc('global').get();
    const active = String(globalSnap.data()?.activePaymentGateway || 'manual_upi').trim().toLowerCase();
    const amount = Number(req.body?.amount);
    const mobile = sanitizePhone(req.body?.customerMobile || req.body?.phone);
    const name = String(req.body?.userName || decoded.name || '');
    const email = String(decoded.email || '');
    if (active === 'payu') {
        const r = await createPayuOrderInternal({ uid: decoded.uid, email, name, amount, mobile, redirectUrl: req.body?.redirectUrl });
        res.status(r.statusCode).json(r);
        return;
    }
    if (active === 'razorpay') {
        const r = await createRazorpayOrderInternal({ uid: decoded.uid, email, name, amount, mobile });
        res.status(r.statusCode).json(r);
        return;
    }
    if (active === 'cashfree') {
        const r = await createCashfreeOrderInternal({ uid: decoded.uid, email, name, amount, mobile, redirectUrl: req.body?.redirectUrl });
        res.status(r.statusCode).json(r);
        return;
    }
    if (active === 'lumoupi') {
        const [publicSnap, creds] = await Promise.all([db.collection('paymentSettings').doc('lumoupi').get(), getLumoupiCredentials()]);
        const minDeposit = Number(publicSnap.data()?.minDeposit ?? 50);
        const maxDeposit = Number(publicSnap.data()?.maxDeposit ?? 50000);
        if (!Number.isFinite(amount) || amount < minDeposit || amount > maxDeposit) {
            res.status(400).json({ ok: false, message: `Deposit amount must be between ₹${minDeposit} and ₹${maxDeposit}.` });
            return;
        }
        const orderId = `MOIN${Date.now()}${crypto_1.default.randomBytes(3).toString('hex').toUpperCase()}`;
        const internalTxnId = `txn_lumoupi_${orderId}`;
        const redirectUrl = String(publicSnap.data()?.redirectUrl || 'https://moinbattle.web.app/deposit-success');
        const apiResp = await callLumoupiApi('/pay', {
            method: 'POST',
            body: { public_key: creds.publicKey, secret_key: creds.secretKey, amount: amount.toFixed(2), order_id: orderId, customer_mobile: mobile, redirect_url: redirectUrl }
        });
        const paymentUrl = String(apiResp.json?.result?.payment_url || apiResp.json?.payment_url || '').trim();
        if (!apiResp.ok || !paymentUrl) {
            res.status(502).json({ ok: false, message: String(apiResp.json?.message || 'Lumoupi payment creation failed.') });
            return;
        }
        const nowIso = new Date().toISOString();
        await db.collection('paymentOrders').doc(orderId).set({
            id: orderId, orderId, internalTxnId, transactionId: internalTxnId,
            userId: decoded.uid, userEmail: email, userName: name, customerMobile: mobile,
            provider: 'LUMOUPI', gatewayName: 'Lumoupi UPI', paymentMethod: 'LUMOUPI UPI',
            amount: Number(amount.toFixed(2)), currency: 'INR', paymentUrl,
            status: 'created', orderStatus: 'PENDING', rawStatus: 'PENDING',
            creditedToWallet: false, verificationStatus: 'UNVERIFIED', signatureVerified: false, webhookProcessed: false,
            createdAt: nowIso, updatedAt: nowIso
        });
        res.status(200).json({ ok: true, provider: 'LUMOUPI', orderId, internalTxnId, paymentUrl, amount: Number(amount.toFixed(2)), status: 'pending' });
        return;
    }
    res.status(400).json({ ok: false, message: `Active gateway is "${active}".` });
});
exports.verifyPaymentOrder = (0, https_1.onRequest)({ region: 'asia-south1', cors: true }, async (req, res) => {
    if (req.method !== 'POST') {
        res.status(405).json({ ok: false, message: 'Method not allowed' });
        return;
    }
    const decoded = await authenticateUserToken(req, res);
    if (!decoded)
        return;
    const orderId = String(req.body?.orderId || req.body?.order_id || req.body?.txnid || '').trim();
    if (!orderId) {
        res.status(400).json({ ok: false, message: 'orderId is required.' });
        return;
    }
    const snap = await db.collection('paymentOrders').doc(orderId).get();
    if (!snap.exists) {
        res.status(404).json({ ok: false, message: 'Order not found.' });
        return;
    }
    const data = snap.data() || {};
    if (String(data.userId || '') !== decoded.uid) {
        res.status(403).json({ ok: false, message: 'Cannot verify another user order.' });
        return;
    }
    const provider = String(data.provider || '').toUpperCase().trim();
    if (provider === 'PAYU') {
        const r = await verifyPayuInternal({ orderId, verifiedBy: decoded.email || decoded.uid, source: 'payu_verify_api', callbackPayload: req.body?.callbackPayload });
        res.status(r.statusCode).json(r);
        return;
    }
    if (provider === 'RAZORPAY') {
        const r = await verifyRazorpayInternal({
            orderId,
            razorpayOrderId: req.body?.razorpayOrderId || req.body?.razorpay_order_id,
            razorpayPaymentId: req.body?.razorpayPaymentId || req.body?.razorpay_payment_id,
            razorpaySignature: req.body?.razorpaySignature || req.body?.razorpay_signature,
            verifiedBy: decoded.email || decoded.uid,
            source: 'razorpay_api_verify'
        });
        res.status(r.statusCode).json(r);
        return;
    }
    if (provider === 'CASHFREE') {
        const r = await verifyCashfreeInternal({ orderId, verifiedBy: decoded.email || decoded.uid, source: 'cashfree_api_verify' });
        res.status(r.statusCode).json(r);
        return;
    }
    const r = await verifyAndCreditOrder({ orderId, utr: req.body?.utr, verifiedBy: decoded.email || decoded.uid, source: 'lumoupi_api_verify' });
    res.status(r.statusCode).json(r);
});
//# sourceMappingURL=index.js.map