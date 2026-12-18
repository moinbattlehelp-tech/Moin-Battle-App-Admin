import { collection, onSnapshot } from 'firebase/firestore';
import { auth, db } from '../firebase/config';
import {
  LumoupiConnectionStatus,
  LumoupiSettings,
  PaymentOrder,
  PaymentOrderStatus
} from '../types';
import { logAdminAction } from './adminService';
import { buildAdminApiHeaders, notifyTwoStepSessionExpired } from './adminSessionClient';

export const DEFAULT_LUMOUPI_SETTINGS: LumoupiSettings = {
  enabled: false,
  lumoupiEnabled: false,
  activePaymentGateway: 'manual_upi',
  merchantId: '',
  publicKey: '',
  hasSecretKey: false,
  secretKeyMasked: '',
  redirectUrl: '',
  apiBaseUrl: 'https://lumoupi.online/api/v1',
  minDeposit: 50,
  maxDeposit: 50000,
  connectionStatus: 'untested'
};

async function getAdminBearerToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Admin session not authenticated. Please sign in again.');
  }
  return await user.getIdToken();
}

export async function fetchLumoupiSettings(): Promise<LumoupiSettings> {
  const token = await getAdminBearerToken();
  const resp = await fetch('/api/payments/lumoupi/config', {
    credentials: 'include',
    headers: buildAdminApiHeaders(token)
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    if (resp.status === 403 && data?.errorCode === 'TWO_STEP_SESSION_REQUIRED') {
      notifyTwoStepSessionExpired();
    }
    throw new Error(data?.message || `Failed to load Lumoupi configuration (HTTP ${resp.status}).`);
  }
  return {
    ...DEFAULT_LUMOUPI_SETTINGS,
    ...data
  };
}

export async function saveLumoupiSettings(input: {
  merchantId: string;
  publicKey: string;
  secretKey?: string;
  redirectUrl?: string;
  minDeposit: number;
  maxDeposit: number;
  enabled?: boolean;
}): Promise<LumoupiSettings> {
  const token = await getAdminBearerToken();
  const resp = await fetch('/api/payments/lumoupi/config', {
    method: 'POST',
    credentials: 'include',
    headers: buildAdminApiHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(input)
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    if (resp.status === 403 && data?.errorCode === 'TWO_STEP_SESSION_REQUIRED') {
      notifyTwoStepSessionExpired();
    }
    throw new Error(data?.message || `Failed to save Lumoupi configuration (HTTP ${resp.status}).`);
  }

  await logAdminAction(
    'UPDATE_LUMOUPI_GATEWAY_CONFIG',
    'paymentSettings',
    'lumoupi',
    `Updated Lumoupi UPI gateway config (Min: ₹${data.minDeposit}, Max: ₹${data.maxDeposit}, Enabled: ${Boolean(data.enabled)})`
  ).catch(() => {});

  return {
    ...DEFAULT_LUMOUPI_SETTINGS,
    ...data
  };
}

export async function testLumoupiConnection(input: {
  publicKey?: string;
  secretKey?: string;
}): Promise<{
  connected: boolean;
  connectionStatus: LumoupiConnectionStatus;
  message: string;
  httpStatus?: number;
  lastTestedAt: string;
}> {
  const token = await getAdminBearerToken();
  const resp = await fetch('/api/payments/lumoupi/test', {
    method: 'POST',
    credentials: 'include',
    headers: buildAdminApiHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(input)
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok && resp.status !== 200) {
    if (resp.status === 403 && data?.errorCode === 'TWO_STEP_SESSION_REQUIRED') {
      notifyTwoStepSessionExpired();
    }
    throw new Error(data?.message || `Lumoupi API connection test failed (HTTP ${resp.status}).`);
  }
  return {
    connected: Boolean(data.connected),
    connectionStatus: data.connectionStatus === 'connected' ? 'connected' : 'error',
    message: String(data.message || ''),
    httpStatus: typeof data.httpStatus === 'number' ? data.httpStatus : undefined,
    lastTestedAt: String(data.lastTestedAt || new Date().toISOString())
  };
}

export async function verifyLumoupiOrderViaApi(params: {
  orderId: string;
  utr?: string;
}): Promise<{
  ok: boolean;
  orderId: string;
  paymentStatus: 'PENDING' | 'SUCCESS' | 'FAILED';
  creditedToWallet: boolean;
  alreadyCredited?: boolean;
  utrNumber?: string;
  amount?: number;
  newBalance?: number;
  message: string;
}> {
  const token = await getAdminBearerToken();
  const resp = await fetch('/api/payments/lumoupi/verify', {
    method: 'POST',
    credentials: 'include',
    headers: buildAdminApiHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(params)
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    if (resp.status === 403 && data?.errorCode === 'TWO_STEP_SESSION_REQUIRED') {
      notifyTwoStepSessionExpired();
    }
    throw new Error(data?.message || `Lumoupi verification failed (HTTP ${resp.status}).`);
  }

  await logAdminAction(
    'VERIFY_LUMOUPI_PAYMENT',
    'paymentOrders',
    params.orderId,
    `Official Lumoupi API verification for ${params.orderId}: status=${data.paymentStatus}, credited=${Boolean(data.creditedToWallet)}`
  ).catch(() => {});

  return data;
}

function mapRawPaymentOrder(id: string, raw: Record<string, any>): PaymentOrder {
  const rawOrderStatus = String(
    raw.orderStatus || raw.rawStatus || raw.status || 'PENDING'
  ).toUpperCase();

  let mappedStatus: PaymentOrder['status'] = 'created';
  let orderStatus: PaymentOrderStatus = 'PENDING';
  if (['RECONCILED', 'VERIFIED', 'CAPTURED', 'PAID', 'SUCCESS', 'SUCCESSFUL', 'COMPLETED'].includes(rawOrderStatus)) {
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
  const resolvedProvider = rawProvider || 'MANUAL_UPI';
  const orderId = String(raw.orderId || raw.order_id || id);
  const providerRefId =
    raw.providerReferenceId ||
    raw.payuMihpayId ||
    raw.razorpayPaymentId ||
    raw.cfOrderId ||
    raw.utrNumber ||
    raw.utr ||
    raw.paymentId ||
    raw.txn_id
      ? String(
          raw.providerReferenceId ||
            raw.payuMihpayId ||
            raw.razorpayPaymentId ||
            raw.cfOrderId ||
            raw.utrNumber ||
            raw.utr ||
            raw.paymentId ||
            raw.txn_id
        )
      : undefined;

  const gatewayLabel = raw.gatewayName
    ? String(raw.gatewayName)
    : resolvedProvider === 'LUMOUPI'
    ? 'Lumoupi UPI'
    : resolvedProvider === 'PAYU'
    ? 'PayU'
    : resolvedProvider === 'RAZORPAY'
    ? 'Razorpay'
    : resolvedProvider === 'CASHFREE'
    ? 'Cashfree'
    : 'Manual UPI';

  const paymentMethodLabel = String(
    raw.paymentMethod ||
      (resolvedProvider === 'LUMOUPI'
        ? 'LUMOUPI UPI'
        : resolvedProvider === 'PAYU'
        ? 'PAYU'
        : resolvedProvider === 'RAZORPAY'
        ? 'RAZORPAY'
        : resolvedProvider === 'CASHFREE'
        ? 'CASHFREE'
        : 'MANUAL UPI')
  );

  return {
    id,
    internalTxnId: String(raw.internalTxnId || raw.transactionId || raw.txnId || id),
    userId: String(raw.userId || raw.uid || raw.customerUid || ''),
    userEmail: String(raw.userEmail || raw.email || raw.customerEmail || ''),
    userName: raw.userName || raw.customerName ? String(raw.userName || raw.customerName) : undefined,
    freeFireName: raw.freeFireName || raw.ffName ? String(raw.freeFireName || raw.ffName) : undefined,
    freeFireUid: raw.freeFireUid || raw.ffUid ? String(raw.freeFireUid || raw.ffUid) : undefined,
    provider: resolvedProvider,
    gatewayName: gatewayLabel,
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
    paymentMethod: paymentMethodLabel,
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
}

export function subscribeToPaymentOrders(
  onUpdate: (orders: PaymentOrder[]) => void,
  onError?: (err: unknown) => void
): () => void {
  return onSnapshot(
    collection(db, 'paymentOrders'),
    (snap) => {
      const items = snap.docs
        .map((d) => mapRawPaymentOrder(d.id, d.data() || {}))
        .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      onUpdate(items);
    },
    (err) => onError?.(err)
  );
}
